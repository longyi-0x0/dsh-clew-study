import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { constants, createReadStream } from 'node:fs'
import { access, mkdir, stat } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { homedir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { generate, models } from './model.js'

export const name = 'clew-study-workspace'
export const inject = ['llm', 'connection']

const root = fileURLToPath(new URL('.', import.meta.url))
const prefix = '/api/clew'
const dist = resolve(root, 'web')
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.ttf': 'font/ttf', '.json': 'application/json',
}

function error(res, status, detail) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify({ detail }))
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 32 * 1024 * 1024) throw new Error('The learning conversation exceeds the model request size limit.')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function modelServer(ctx, token) {
  return createServer(async (req, res) => {
    const abort = new AbortController()
    res.once('close', () => abort.abort())
    try {
      if (req.headers['x-clew-session'] !== token) return error(res, 403, 'Forbidden')
      if (req.method === 'GET' && req.url === '/models') {
        const catalog = await models(ctx.llm)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(catalog))
      } else if (req.method === 'POST' && req.url === '/generate') {
        await generate(ctx.llm, ctx.get("web"), await readJson(req), res, abort.signal)
        res.end()
      } else {
        error(res, 404, 'Not found')
      }
    } catch (failure) {
      if (res.destroyed) return
      if (!res.headersSent) error(res, 502, String(failure.message ?? failure))
      else res.end(JSON.stringify({ type: 'error', message: String(failure.message ?? failure) }) + '\n')
    }
  })
}

async function startBackend(ctx, url, token, dataDir, control) {
  const executable = join(root, 'runtime', 'ClewBackend', process.platform === 'win32' ? 'ClewBackend.exe' : 'ClewBackend')
  await access(executable, constants.X_OK)
  control.signal.throwIfAborted()
  await mkdir(dataDir, { recursive: true, mode: 0o700 })
  control.signal.throwIfAborted()
  const child = spawn(executable, [], {
    env: {
      ...process.env, KG_DESKTOP_TOKEN: token, KG_DSH_MODEL_URL: url,
      KG_DB_PATH: join(dataDir, 'knowledge_graph.sqlite3'), KG_FRONTEND_ORIGIN: 'dsh://clew',
      KG_DEBUG_LOG_DIR: join(dataDir, 'logs'),
    },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  child.stdin.on('error', () => {})
  child.stderr.on('data', chunk => ctx.logger.warn(chunk.toString().trim().slice(0, 1500)))
  const close = () => {
    child.stdin.end()
    const kill = setTimeout(() => child.kill(), 4000)
    kill.unref()
    child.once('exit', () => clearTimeout(kill))
  }
  control.signal.addEventListener('abort', close, { once: true })
  try {
    return await new Promise((resolvePort, reject) => {
      const lines = createInterface({ input: child.stdout })
      const deadline = setTimeout(() => reject(new Error('Clew backend did not start.')), 25000)
      const settle = callback => value => {
        clearTimeout(deadline)
        lines.close()
        callback(value)
      }
      child.once('error', settle(reject))
      child.once('exit', code => settle(reject)(new Error('Clew backend exited (' + code + ').')))
      lines.on('line', line => {
        try {
          const ready = JSON.parse(line)
          if (ready.event === 'ready' && Number.isInteger(ready.port)) settle(resolvePort)(ready.port)
        } catch { /* Ignore diagnostic output before readiness. */ }
      })
    })
  } catch (failure) {
    close()
    throw failure
  }
}

function proxy(req, res, port, path, token) {
  const headers = { 'x-clew-session': token }
  for (const name of ['content-type', 'content-length', 'accept', 'accept-language']) {
    if (req.headers[name] !== undefined) headers[name] = req.headers[name]
  }
  const upstream = request({ hostname: '127.0.0.1', port, method: req.method, path, headers }, reply => {
    const outgoing = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
    for (const name of ['content-type', 'content-length', 'content-disposition']) {
      if (reply.headers[name] !== undefined) outgoing[name] = reply.headers[name]
    }
    res.writeHead(reply.statusCode ?? 502, outgoing)
    reply.on('error', () => res.destroy())
    reply.pipe(res)
  })
  upstream.on('error', () => {
    if (!res.headersSent && !res.destroyed) error(res, 502, 'Clew backend is unavailable.')
    else res.destroy()
  })
  res.once('close', () => upstream.destroy())
  req.pipe(upstream)
  return new Promise(resolve => res.once('close', resolve))
}

async function staticFile(req, res, path) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return error(res, 405, 'Method not allowed')
  const target = resolve(dist, '.' + (path === '/' || path === '' ? '/index.html' : path))
  if (!target.startsWith(dist + sep)) return error(res, 404, 'Not found')
  const info = await stat(target).catch(() => null)
  if (!info?.isFile()) return error(res, 404, 'Not found')
  res.writeHead(200, {
    'Content-Type': mime[extname(target)] ?? 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': path.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'no-cache',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
  })
  if (req.method === 'HEAD') res.end()
  else createReadStream(target).on('error', () => res.destroy()).pipe(res)
}

export function apply(ctx, config = {}) {
  const dataDir = config.dataDir || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'clew')
  const token = randomBytes(32).toString('hex')
  const control = new AbortController()
  const server = modelServer(ctx, token)
  server.listen(0, '127.0.0.1')
  let backend
  const backendPort = () => {
    if (!backend) {
      backend = (async () => {
        if (!server.address()) await once(server, 'listening', { signal: control.signal })
        return startBackend(ctx, 'http://127.0.0.1:' + server.address().port, token, dataDir, control)
      })().catch(failure => { backend = undefined; throw failure })
    }
    return backend
  }
  ctx.effect(() => () => {
    control.abort()
    server.closeAllConnections()
    server.close()
  })
  ctx.on('connection/request', async (req, res, next) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname !== prefix && !url.pathname.startsWith(prefix + '/')) return await next()
    try {
      const path = decodeURIComponent(url.pathname.slice(prefix.length))
      if (path.split('/').some(part => part === '..' || part === '.') || /[\\\x00]/.test(path)) {
        return error(res, 404, 'Not found')
      }
      if (path.startsWith('/api/v1/') || path.startsWith('/contracts/')) {
        if (path.startsWith('/api/v1/chatgpt/') && path !== '/api/v1/chatgpt/account') return error(res, 404, 'Not found')
        await proxy(req, res, await backendPort(), url.pathname.slice(prefix.length) + url.search, token)
      } else {
        await staticFile(req, res, path)
      }
    } catch (failure) {
      ctx.logger.warn(String(failure.message ?? failure))
      if (!res.headersSent) error(res, 503, 'Clew is unavailable.')
      else res.destroy()
    }
  })
}
