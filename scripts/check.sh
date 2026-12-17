#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 .github/repo_guard.py
cd skills/draems-general-data-card
npm ci --ignore-scripts --no-audit --no-fund --prefer-offline
npm run build
git diff --exit-code --quiet -- assets/index.html || { echo 'The offline page differs from the checked-in build.' >&2; exit 1; }
npm test
