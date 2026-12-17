# Check the Git index. Local dependencies and user exports stay out of packages.
from pathlib import Path
from subprocess import check_output
import re
from urllib.parse import unquote

toplevel = Path(__file__).resolve().parents[1]
entries = check_output(['git', 'ls-files', '-s', '-z'], cwd=toplevel).decode().split('\x00')
for entry in filter(None, entries):
    data, name = entry.split('\t', 1)
    if data.split()[0] not in ('100644', '100755'):
        raise SystemExit('Unexpected link or submodule in ' + name)
    path = Path(name)
    if set(path.parts) & {'node_modules', '.local', '.venv', 'reports', 'dist', '__pycache__'}:
        raise SystemExit('Unwanted directory in ' + name)
    if path.name.startswith('.env') or '.private.' in name or path.name in {'inventory.json', 'profile.json', 'spec.json', 'answers.json'} or path.suffix in {'.pem', '.key', '.sqlite', '.log', '.db'}:
        raise SystemExit('Unexpected private file in ' + name)
    if path.suffix == '.md':
        text = (toplevel / name).read_text()
        for ref in re.findall(r'\]\(([^)]+)\)', text):
            if ref.startswith(('https://', 'http://', '#', 'mailto:')):
                continue
            target = unquote(ref.split('#', 1)[0].strip('<>'))
            if not (toplevel / path.parent / target).exists():
                raise SystemExit('Broken documentation link in ' + name + ' to ' + target)
print('Checked tracked files and local documentation links.')
