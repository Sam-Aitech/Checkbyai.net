#!/bin/sh
# Starts the Node app, plus an optional co-located private forensic engine.
#
# Usage: sh scripts/start-with-engine.sh [npm-script]   (default: start)
#
# The engine is NOT part of this repository. Operators who run one install it
# at ./forensic-engine/ (kept out of git, e.g. via .git/info/exclude) and set
# FORENSIC_ENGINE_API_KEY plus FORENSIC_ENGINE_URL=http://127.0.0.1:<port>.
# When the folder or the key is absent, only the app starts and CoS checks use
# the built-in open-source baseline (leave FORENSIC_ENGINE_URL unset then).
set -eu

ENGINE_ENTRY="forensic-engine/dist/server.js"
ENGINE_PORT="${FORENSIC_ENGINE_PORT:-8090}"

if [ -f "$ENGINE_ENTRY" ] && [ -n "${FORENSIC_ENGINE_API_KEY:-}" ]; then
  # Loopback only. Restart on crash so a single failure cannot leave CoS
  # checks broken until the next deploy.
  (
    while true; do
      HOST=127.0.0.1 PORT="$ENGINE_PORT" NODE_ENV=production node "$ENGINE_ENTRY" \
        || echo "[start-with-engine] forensic engine exited ($?); restarting in 2s" >&2
      sleep 2
    done
  ) &
  echo "[start-with-engine] forensic engine supervisor started on 127.0.0.1:$ENGINE_PORT"
fi

exec npm run "${1:-start}"
