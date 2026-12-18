"""Launch the extracted seller command and keep its private URL off disk."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import threading
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from verify import inspect


def run(folder, command, package):
    with subprocess.Popen(command, cwd=package, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace') as service:
        deadline = threading.Timer(45, service.terminate)
        deadline.start()
        try:
            for line in service.stdout:
                if line.startswith('http://127.0.0.1:'):
                    break
                if 'Draems could not start.' in line:
                    raise RuntimeError('The seller launcher failed.')
            else:
                raise RuntimeError('No private page was created.')
            deadline.cancel()
            if not re.fullmatch(r'http://127\.0\.0\.1:\d+/#session=[\w-]{43}', line.strip()):
                raise RuntimeError('Unexpected local launch address.')
            subprocess.run(['node', str(HERE/'journey.mjs'), str(folder)], input=line.strip(),
                           text=True, encoding='ascii', check=True, timeout=480)
        finally:
            deadline.cancel()
            if service.poll() is None:
                if sys.platform == 'win32':
                    try:
                        service.stdin.write('\n')
                        service.stdin.flush()
                        service.wait(timeout=12)
                    except (OSError, subprocess.TimeoutExpired):
                        service.terminate()
                else:
                    service.terminate()


def validate(folder):
    checked = folder/'checked'
    report = checked/'report.zip'
    proof = json.loads((checked/'journey.json').read_bytes())
    if not proof['synthetic'] or proof['report_sha256'] != hashlib.sha256(report.read_bytes()).hexdigest():
        raise ValueError('Missing report proof.')
    with ZipFile(report) as z:
        if z.testzip() is not None:
            raise ValueError('Broken final ZIP.')
        record = json.loads(z.read('Draems assessment.json'))
        if record['model_review'] != 'Not run':
            raise ValueError('Only local checks are expected.')
        data = record['observations']
        if any(data[k] != proof['measurements'][k] for k in ('files', 'bytes')):
            raise ValueError('The measured quantities disagree with the fixture.')
        if not {'Draems assessment.pdf', 'Draems inventory.xlsx', 'Draems intake.json', 'SHA256SUMS'}.issubset(z.namelist()):
            raise ValueError('Incomplete documents.')
        for part in z.namelist():
            if part.lower().endswith(('.json', '.txt')):
                text = z.read(part).lower()
                if any(marker in text for marker in (b'/users/', b'/private/tmp/', b'\\\\users\\\\', b'\\\\runneradmin\\\\', b'#session=')):
                    raise ValueError('Local details must not enter the upload.')
    print('Synthetic report and fixture quantities confirmed.')


if __name__ == '__main__':
    if not __debug__ or sys.platform != 'win32':
        raise RuntimeError('Run the Windows package with assertions enabled.')
    folder = Path(sys.argv[1]).absolute()
    package = folder/'Assessment élève'/'Draems'
    inspect(package)
    command = [str(Path(os.environ['SystemRoot'])/'System32/cmd.exe'), '/d', '/c', 'call', 'Start Draems.cmd', '--no-open']
    run(folder, command, package)
    validate(folder)
    inspect(package)
