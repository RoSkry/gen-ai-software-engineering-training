#!/usr/bin/env bash
# One-command demo (macOS, Linux, Git Bash): installs dependencies on the first run, starts the
# app on port 3000 and imports the three sample files, so the UI opens with 100 tickets.
#
#   bash demo/run.sh                # http://localhost:3000
#   PORT=4000 bash demo/run.sh      # another port
#
# The app runs in the foreground: press Ctrl+C to stop it. Data is in memory, so the next run
# starts empty and imports the samples again.
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${PORT:-3000}"
BASE="http://localhost:$PORT"

for tool in node npm curl; do
  command -v "$tool" >/dev/null || { echo "error: $tool is required but was not found" >&2; exit 1; }
done
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' \
  || { echo "error: Node.js 22 or newer is required (found $(node -v))" >&2; exit 1; }

if [ ! -d node_modules ]; then
  echo "First run: installing dependencies..."
  npm install
fi

if curl -s -m 2 "$BASE/health" >/dev/null 2>&1; then
  echo "error: something already answers at $BASE. Stop it first, or use another port: PORT=4000 bash demo/run.sh" >&2
  exit 1
fi

import_samples() {
  local tries=0
  until curl -s -m 2 "$BASE/health" >/dev/null 2>&1; do
    tries=$((tries + 1))
    if [ "$tries" -ge 60 ]; then echo "error: the app did not start within 60 s; samples not imported" >&2; return 1; fi
    sleep 1
  done
  echo "Importing the sample files..."
  local file status total
  for file in sample_tickets.csv sample_tickets.json sample_tickets.xml; do
    status=$(curl -s -o /dev/null -w '%{http_code}' -F "file=@tests/fixtures/$file" "$BASE/tickets/import")
    echo "  $file -> HTTP $status"
  done
  total=$(curl -s -D - -o /dev/null "$BASE/tickets" | tr -d '\r' | awk -F': ' 'tolower($1) == "x-total-count" { print $2 }')
  echo "Ready: ${total:-?} tickets. Open $BASE in your browser. Press Ctrl+C to stop."
}

import_samples &
PORT="$PORT" exec npm start
