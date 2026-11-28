#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
plugin_root="$(pwd -P)"

if [[ ! -e upstream/.git ]]; then
  git submodule update --init -- upstream
fi
upstream_commit="$(git -C upstream rev-parse HEAD)"

mkdir -p "$plugin_root/.build"
build_parent="$(cd "$plugin_root/.build" && pwd -P)"
build_root="$(mktemp -d "$build_parent/clew.XXXXXX")"
trap 'rm -rf -- "$build_root"' EXIT

clew_source="$build_root/clew"
package_stage="$build_root/package"
mkdir -p "$clew_source" "$package_stage"
git -C upstream archive "$upstream_commit" backend contracts desktop/requirements.txt frontend \
  | tar -xf - -C "$clew_source"
if ! GIT_CEILING_DIRECTORIES="$build_root" git -C "$clew_source" apply --whitespace=nowarn "$plugin_root/patches/clew-dsh.patch"; then
  printf 'The DSH patch does not apply to Clew %s. See “Update Clew upstream” in README.md.\n' "$upstream_commit" >&2
  exit 1
fi

uv venv --python 3.12 "$build_root/venv"
build_python="$build_root/venv/bin/python"
uv pip install --python "$build_python" "$clew_source/backend" -r "$clew_source/desktop/requirements.txt"
(
  cd "$clew_source/frontend"
  npm ci
  npm run typecheck
  VITE_DSH=1 VITE_API_BASE=/api/clew npm run build -- --base=/api/clew/ --outDir "$package_stage/web" --emptyOutDir
)
"$build_python" -m PyInstaller --noconfirm --onedir --name ClewBackend \
  --distpath "$package_stage/runtime" --workpath "$build_root/pyinstaller" --specpath "$build_root" \
  --paths "$clew_source/backend" --add-data "$clew_source/contracts:contracts" \
  --collect-all uvicorn "$clew_source/backend/desktop_entry.py"

cp "$plugin_root/"{client.js,cordis.patch.yml,index.js,model.js,package.json,README.md,LICENSE} "$package_stage/"
npm pack "$package_stage" --pack-destination "$plugin_root"
