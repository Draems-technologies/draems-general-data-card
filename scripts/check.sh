#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
py="${PYTHON:-python3}"
"$py" .github/repo_guard.py
if [[ "${RUNNER_OS:-}" == Windows ]]; then
  "$py" -I -B portable/verify.py
fi
if [[ -z "${DRAEMS_PYTHON:-}" ]]; then
  "$py" -m venv .venv
  DRAEMS_PYTHON="$PWD/.venv/bin/python"
  if [[ -f .venv/Scripts/python.exe ]]; then DRAEMS_PYTHON="$PWD/.venv/Scripts/python.exe"; fi
  "$DRAEMS_PYTHON" -m pip install -r skills/draems-general-data-card/scripts/requirements.txt
fi
"$DRAEMS_PYTHON" -I -B inventory/check.py
cd skills/draems-general-data-card
DRAEMS_PYTHON=$("$DRAEMS_PYTHON" -c 'import sys; print(sys.executable,end="")')
export DRAEMS_PYTHON PYTHONUTF8=1
npm ci --ignore-scripts --no-audit --no-fund --prefer-offline
npm run build
git diff --exit-code --quiet -- assets/index.html || { echo 'The offline page differs from the checked-in build.' >&2; exit 1; }
npm test
"$DRAEMS_PYTHON" -B -m unittest discover -s tests -p 'test_*.py' -v
