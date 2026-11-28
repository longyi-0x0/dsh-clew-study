import { randomUUID } from 'node:crypto'
import { once } from 'node:events'

export async function models(llm) {
  const providers = llm.listProviders()
  const catalogs = await Promise.allSettled(providers.map(provider => llm.listModels(provider.id)))
  return catalogs.flatMap((catalog, index) => {
    if (catalog.status !== 'fulfilled') return []
    const provider = providers[index]
    return catalog.value.map(model => ({
      id: JSON.stringify([provider.id, model.id]),
      slug: JSON.stringify([provider.id, model.id]),
      display_name: providers.length === 1 ? model.name : model.name + ' · ' + provider.name,
      description: model.description,
    }))
  })
}

function messagesFor(items, provider, model) {
  const messages = []
  const text = value => ({ type: 'text', text: value })
  const appendAssistant = block => {
    if (messages.at(-1)?.role !== 'assistant') {
      messages.push({ id: randomUUID(), role: 'assistant', source: { kind: 'model', provider, model }, content: [] })
    }
    messages.at(-1).content.push(block)
  }
  for (const item of items) {
    switch (item.type) {
      case 'web_search_call':
        appendAssistant({ type: 'tool-call', id: item.call_id, name: 'web_search', arguments: item.arguments })
        messages.push({ id: randomUUID(), role: 'tool', toolCallId: item.call_id, isError: item.is_error === true,
          source: { kind: 'tool', callId: item.call_id }, content: [text(item.result)] })
        break
      case 'function_call':
        appendAssistant({ type: 'tool-call', id: item.call_id, name: item.name, arguments: item.arguments })
        break
      case 'function_call_output':
        messages.push({ id: randomUUID(), role: 'tool', toolCallId: item.call_id, isError: false,
          source: { kind: 'tool', callId: item.call_id }, content: [text(item.output)] })
        break
      case 'dsh_reasoning':
        if (item.model === JSON.stringify([provider, model])) {
          appendAssistant({ type: 'reasoning', text: item.text })
        }
        break
      case 'message':
      case undefined: {
        const value = typeof item.content === 'string' ? item.content : (item.content ?? []).map(part => part.text ?? '').join('\n')
        if (!value) break
        if (item.role === 'assistant') appendAssistant(text(value))
        else messages.push({ role: 'user', content: [text(value)] })
        break
      }
    }
  }
  return messages
}

export async function generate(llm, web, payload, response, signal) {
  const [provider, model] = JSON.parse(payload.model)
  const tools = payload.tools.filter(tool => tool.type === 'function').map(({ name, description, parameters }) => ({
    name, description, parameters,
  }))
  const searchEnabled = payload.tools.some(tool => tool.type === 'web_search')
  if (searchEnabled && web && await web.searchReady(provider)) {
    tools.push({
      name: 'web_search', description: 'Find relevant learning resources and verify current information.',
      parameters: { type: 'object', required: ['query'], properties: { query: { type: 'string' } } },
    })
  }
  const output = []
  const items = new Map()
  const itemId = index => {
    if (!items.has(index)) items.set(index, randomUUID())
    return items.get(index)
  }
  async function write(event) {
    signal.throwIfAborted()
    if (!response.write(JSON.stringify(event) + '\n')) {
      await once(response, 'drain', { signal })
    }
  }
  response.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' })
  const opts = { provider, model, system: payload.instructions, messages: messagesFor(payload.input, provider, model), tools, signal }
  if (payload.reasoning?.effort) {
    const metadata = await llm.resolveModelInfo(provider, model, signal)
    if (metadata.reasoning?.efforts?.some(effort => effort.id === payload.reasoning.effort)) {
      opts.reasoningEffort = payload.reasoning.effort
    }
  }
  let done = false
  for await (const chunk of llm.stream(opts)) {
    if (chunk.type === 'text-delta') {
      await write({ type: 'response.output_text.delta', item_id: itemId(chunk.index), delta: chunk.text })
    } else if (chunk.type === 'block-end') {
      const { block, index } = chunk
      if (block.type === 'text') {
        output.push({ type: 'message', id: itemId(index), role: 'assistant', content: [{ type: 'output_text', text: block.text }] })
      } else if (block.type === 'tool-call') {
        if (block.name === 'web_search' && searchEnabled && web) {
          let result
          let isError = false
          try {
            const query = JSON.parse(block.arguments).query
            if (typeof query !== 'string' || !query.trim() || query.length > 1000) throw new Error('A search query is required.')
            result = await web.search({ query: query.trim(), maxResults: 8, llmProvider: provider }, signal)
          } catch (error) {
            signal.throwIfAborted()
            isError = true
            result = { error: error.message }
          }
          output.push({ type: 'web_search_call', call_id: block.id, arguments: block.arguments,
            is_error: isError, result: JSON.stringify(result) })
        } else {
          output.push({ type: 'function_call', call_id: block.id, name: block.name, arguments: block.arguments })
        }
      } else if (block.type === 'reasoning' && block.text) {
        output.push({ type: 'dsh_reasoning', text: block.text, model: payload.model })
      }
    } else if (chunk.type === 'finish') {
      const { reason } = chunk
      if (reason.kind === 'error' || reason.kind === 'aborted') throw new Error(reason.failure?.message ?? reason.kind)
      if (reason.kind === 'max-tokens' && !output.some(item => item.type === 'message')) {
        throw new Error('The model reached its output limit before completing the response.')
      }
      done = true
    }
  }
  if (!done) throw new Error('DeepSeek Harness did not finish the model stream.')
  await write({ type: 'complete', output })
}
