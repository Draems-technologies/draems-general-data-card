#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
name=draems-general-data-card
git diff --quiet HEAD -- "skills/$name" scripts/portal.sha256 || { echo 'Commit the release inputs first.' >&2; exit 1; }
python3 .github/repo_guard.py
version=$(node -p "require('./skills/$name/package.json').version")
archive="$name-v$version.tar.gz"
mkdir -p dist
git archive --format=tar --mtime="$(git show -s --format=%cI HEAD)" --prefix="$name/" "HEAD:skills/$name" | gzip -n -9 > "dist/$archive"
python3 - "$name" "$archive" "$@" <<'END'
from pathlib import Path
from hashlib import sha256
from zipfile import ZipFile
from tarfile import open as taropen
from sys import argv

name, archive, *args = argv[1:]
dest = Path('dist')
files = [dest / archive]
with taropen(files[0], 'r:gz') as tar:
    members = tar.getmembers()
    if any(not m.name.startswith(name+'/') and m.name != name or not (m.isfile() or m.isdir()) or '..' in Path(m.name).parts for m in members):
        raise SystemExit('Invalid skill archive')
    for path in ['SKILL.md', 'agents/openai.yaml', 'package-lock.json', 'scripts/inventory.mjs', 'references/measurements.md', 'tests/edition.test.mjs', 'assets/index.html']:
        if not tar.getmember(name+'/'+path).isfile():
            raise SystemExit('Missing skill file: '+path)
    app = tar.extractfile(name+'/assets/index.html').read()
if args:
    if len(args)!=1:
        raise SystemExit('Expected one optional portal ZIP')
    digest, filename = Path('scripts/portal.sha256').read_text().split()
    portal = Path(args[0])
    if sha256(portal.read_bytes()).hexdigest()!=digest:
        raise SystemExit('Unexpected portal ZIP checksum')
    with ZipFile(portal) as src:
        if src.read('index.html') != app or src.testzip() is not None:
            raise SystemExit('Portal ZIP and skill differ')
    files.append(dest/filename)
    files[-1].write_bytes(portal.read_bytes())
(dest/'SHA256SUMS').write_text(''.join(f'{sha256(f.read_bytes()).hexdigest()}  {f.name}\n' for f in files))
print((dest/'SHA256SUMS').read_text(), end='')
END
