#!/bin/sh
# Builds the optional private forensic engine when it is installed locally at
# ./forensic-engine/ (never committed). No-op for everyone else.
set -eu

if [ -f forensic-engine/package.json ]; then
  echo "[build-engine-if-present] building forensic engine"
  cd forensic-engine
  npm install --no-audit --no-fund
  npm run build
else
  echo "[build-engine-if-present] no forensic engine installed; skipping"
fi
