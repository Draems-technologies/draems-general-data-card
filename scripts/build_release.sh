#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
name=draems-general-data-card
py="${PYTHON:-python3}"
git diff --quiet HEAD -- "skills/$name" scripts inventory || { echo 'Commit the release inputs first.' >&2; exit 1; }
"$py" .github/repo_guard.py
version=$(node -p "require('./skills/$name/package.json').version")
archive="$name-v$version.tar.gz"
mkdir -p dist
git archive --format=tar --mtime="$(git show -s --format=%cI HEAD)" --prefix="$name/" "HEAD:skills/$name" | gzip -n -9 > "dist/$archive"
"$py" scripts/package_release.py "$name" "dist/$archive"
