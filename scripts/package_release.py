"""Produce the portal kit and agent archive checksums from the same committed tree."""
from pathlib import Path, PurePosixPath
from hashlib import sha256
import sys
import subprocess
import tarfile
import zipfile

name, archive = sys.argv[1], Path(sys.argv[2])
kit = archive.with_name(name.removesuffix('-data-card') + '.zip')
required = {'SKILL.md', 'agents/openai.yaml', 'package-lock.json', 'scripts/inventory.mjs',
            'scripts/datacard.py', 'scripts/edition.py', 'scripts/requirements.txt', 'LICENSE.txt',
            'NOTICE.txt', 'references/formats.json', 'references/measurements.md',
            'tests/edition.test.mjs', 'tests/bridge.test.mjs', 'tests/smoke_partner_flow.py', 'assets/index.html'}
files = {}
with tarfile.open(archive, 'r:gz') as tar:
    for m in tar:
        path = PurePosixPath(m.name)
        if path.parts[0] != name or '..' in path.parts or not (m.isfile() or m.isdir()):
            raise SystemExit('Unsafe member')
        if m.isfile():
            files[str(path.relative_to(name))] = tar.extractfile(m).read()
if missing := required - files.keys():
    raise SystemExit(f'Missing skill files {missing}')
if len([p for p in files if p.startswith('tests/test_') and p.endswith('.py')]) < 25:
    raise SystemExit('Missing scanner tests')
if 'index.html' in files:
    raise SystemExit('Duplicate offline app')
files['index.html'] = files.pop('assets/index.html')
for path in ('SKILL.md', 'NOTICE.txt', 'references/measurements.md', 'scripts/build.mjs'):
    files[path] = files[path].replace(b'assets/index.html', b'index.html')
files['README.md'] = (b'# Draems Data Card\n\nExtract the complete folder first. Open **index.html** to use the offline reader. '
                      b'See [the guide](references/measurements.md) for the local Python scanner, '
                      b'file access, report review and industry tools. Only select approved data. '
                      b'Review each output before sharing. Keep private files and caches local.\n')
with zipfile.ZipFile(kit, 'w') as dst:
    for path in sorted(files):
        entry = zipfile.ZipInfo(path, date_time=(2026, 1, 1, 0, 0, 0))
        entry.create_system = 3
        entry.external_attr = 0o100644 << 16
        dst.writestr(entry, files[path], compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
with zipfile.ZipFile(kit) as dst:
    if set(dst.namelist()) != files.keys() or any(dst.read(f) != data for f, data in files.items()):
        raise SystemExit('Release archive differs from the committed files')
repository = archive.with_name(name.removesuffix('-data-card') + '-inventory.zip')
subprocess.run(['git', 'archive', '--format=zip', '-9', '--prefix=' + name + '/', '-o', str(repository), 'HEAD'], check=True)
with zipfile.ZipFile(repository) as z:
    expected_files = {name + '/' + f for f in subprocess.check_output(['git', 'ls-tree', '-r', '--name-only', 'HEAD']).decode().splitlines()}
    if z.testzip() or {f.filename for f in z.infolist() if not f.is_dir()} != expected_files:
        raise SystemExit('Repository ZIP differs from the committed file list')
    if name + '/inventory/start.py' not in z.namelist():
        raise SystemExit('Missing setup script')
sums = ''.join(f'{sha256(f.read_bytes()).hexdigest()}  {f.name}\n' for f in (archive, kit, repository))
archive.with_name('SHA256SUMS').write_bytes(sums.encode('ascii'))
print(sums, end='')
