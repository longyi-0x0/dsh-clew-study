#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
plugin_root="$PWD"
uv venv --python 3.12 .build-venv
uv pip install --python .build-venv/bin/python ./upstream/backend -r ./upstream/desktop/requirements.txt
(
  cd upstream/frontend
  npm ci
  npm run typecheck
  VITE_DSH=1 VITE_API_BASE=/api/clew npm run build -- --base=/api/clew/ --outDir "$plugin_root/web" --emptyOutDir
)
.build-venv/bin/python -m PyInstaller --noconfirm --onedir --name ClewBackend \
  --distpath "$plugin_root/runtime" --workpath "$plugin_root/.build" --specpath "$plugin_root/.build" \
  --paths "$plugin_root/upstream/backend" --add-data "$plugin_root/upstream/contracts:contracts" \
  --collect-all uvicorn "$plugin_root/upstream/backend/desktop_entry.py"
npm pack
