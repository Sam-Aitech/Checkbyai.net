#!/bin/bash
set -euo pipefail
# Schema changes need a separate, reviewed migration.
npm ci --no-audit --no-fund
npm run check
npm run build
