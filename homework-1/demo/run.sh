#!/usr/bin/env bash
# Starts the Banking Transactions API with demo data (demo/sample-data.json).
# Usage: demo/run.sh            (from anywhere)
#        PORT=4000 demo/run.sh  (custom port)
set -euo pipefail

cd "$(dirname "$0")/.."

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install Node.js 22 or newer: https://nodejs.org" >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Node.js 22 or newer is required (found $(node --version))." >&2
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "Installing dependencies..."
  npm install --no-audit --no-fund
fi

export SEED=true
export PORT="${PORT:-3000}"
echo "Starting API on http://localhost:${PORT} with demo data (Ctrl+C to stop)"
exec node src/server.js
