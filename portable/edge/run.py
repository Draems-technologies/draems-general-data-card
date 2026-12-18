"""Launch the extracted seller command and keep its private URL off disk."""
import argparse
from contextlib import ExitStack
import hashlib
import shutil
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


def run(folder, command, package, edition="general", method="typed", extra=None):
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
            subprocess.run(['node', str(HERE/'journey.mjs'), str(folder), edition, method],
                           input=line.strip(), env={**os.environ, **(extra or {}), 'DRAEMS_LAUNCHER':str(service.pid)},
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


def validate(folder, edition="general", method="typed"):
    checked = folder/'checked'
    report = checked/'report.zip'
    proof = json.loads((checked/'journey.json').read_bytes())
    if not proof['synthetic'] or proof['report_sha256'] != hashlib.sha256(report.read_bytes()).hexdigest():
        raise ValueError('Missing report proof.')
    if proof['edition'] != edition or proof['method'] != method or proof['external_page_requests'] != 0:
        raise ValueError('Wrong case or external access.')
    required = [('B04','confirm'), ('B04','cancel'), ('B01','confirm'), ('ZIP','confirm')] if method=='native' else []
    if [(t['folder'],t['action']) for t in proof['dialogs']] != required:
        raise ValueError('Unexpected dialog sequence.')
    if any(not (t['field_verified'] and t['exact_response'] and t['http']==200) for t in proof['dialogs']):
        raise ValueError('Picker failed.')
    if proof['permissions'] != (4 if edition=='lab' else 3):
        raise ValueError('Missing confirmation.')
    with ZipFile(report) as z:
        if z.testzip() is not None:
            raise ValueError('Broken final ZIP.')
        record = json.loads(z.read('Draems assessment.json'))
        scan = json.loads(z.read('Source reports/manifest.json'))
        if scan['plan']['edition'] != edition or scan['schema'] != 'draems.return/3' or scan['version'] != '3.0.0':
            raise ValueError('Wrong scanner.')
        total = size = 0
        for source, _ in scan['plan']['roots']:
            prefix = 'Source reports/'+source+'/'
            if any(name.startswith(prefix) and not name.endswith(('.json','.jsonl')) for name in z.namelist()):
                raise ValueError('Expected structured scan records.')
            entries = z.read(prefix+'inventory.jsonl').splitlines()
            folders = z.read(prefix+'folders.jsonl').splitlines()
            if json.loads(entries[0])[0] != 'draems.inventory/1' or json.loads(folders[0])[0] != 'draems.folders/1':
                raise ValueError('Missing record headers.')
            qty = [len(entries)-1, sum(json.loads(entry)[5] for entry in entries[1:])]
            if json.loads(folders[1])[6:8] != qty:
                raise ValueError('The root folder disagrees with the file inventory.')
            total += qty[0]
            size += qty[1]
        if (total, size) != (proof['measurements']['files'], proof['measurements']['bytes']):
            raise ValueError('The row totals disagree with the independent fixture.')
        if record['model_review'] != 'Not run':
            raise ValueError('Only local checks are expected.')
        data = record['observations']
        if any(data[k] != proof['measurements'][k] for k in ('files', 'bytes')):
            raise ValueError('The measured quantities disagree with the fixture.')
        if not {'Draems assessment.pdf', 'Draems inventory.xlsx', 'Draems intake.json', 'SHA256SUMS'}.issubset(z.namelist()):
            raise ValueError('Incomplete documents.')
        for part in z.namelist():
            if part.lower().endswith(('.json', '.jsonl', '.txt')):
                text = z.read(part).lower()
                if any(marker in text for marker in (b'/users/', b'/private/tmp/', b'\\\\users\\\\', b'\\\\runneradmin\\\\', b'#session=')):
                    raise ValueError('Local details must not enter the upload.')
    print('Synthetic report and fixture quantities confirmed.')


if __name__ == '__main__':
    if not __debug__ or sys.platform != 'win32':
        raise RuntimeError('Run the Windows package with assertions enabled.')
    cli = argparse.ArgumentParser()
    cli.add_argument('folder', type=Path)
    cli.add_argument('--method',choices=('typed','native'),default='typed')
    cli.add_argument('--edition',choices=('general','cad','lab','gaming','all'),default='all')
    args=cli.parse_args()
    folder=args.folder.absolute()
    package = folder/'Assessment élève'/'Draems'
    inspect(package)
    command = [str(Path(os.environ['SystemRoot'])/'System32/cmd.exe'), '/d', '/c', 'call', 'Start Draems.cmd', '--no-open']
    editions=('general','cad','lab','gaming') if args.edition=='all' else [args.edition]
    desktop=None
    if args.method=='native':
        if os.environ.get('RUNNER_ENVIRONMENT')!='github-hosted':
            raise RuntimeError('The temporary desktop fixture requires a disposable GitHub-hosted runner.')
        ps=Path(os.environ['SystemRoot'])/'System32/WindowsPowerShell/v1.0/powershell.exe'
        cmd='[Console]::OutputEncoding=[Text.Encoding]::UTF8;[Console]::Write([Environment]::GetFolderPath("DesktopDirectory","Create"))'
        raw=subprocess.check_output([str(ps),'-NoProfile','-NonInteractive','-Command',cmd],encoding='utf-8-sig')
        desktop=Path(raw)
        if not desktop.is_absolute() or not desktop.is_dir():
            raise ValueError('No desktop directory.')
    for edition in editions:
        print('Checking',edition,args.method,flush=True)
        name=edition+'-'+args.method
        test=folder/name
        test.mkdir()
        extra={'DRAEMS_BUILD_ROOT':str(folder)}
        with ExitStack() as cleanup:
            if desktop:
                for key in ['B04','B01','ZIP']:
                    path=desktop/('Draems '+key+' é'+os.urandom(6).hex())
                    path.mkdir()
                    cleanup.callback(shutil.rmtree,path)
                    extra['DRAEMS_'+key]=str(path)
            run(test,command,package,edition,args.method,extra)
            validate(test,edition,args.method)
            safe=folder/'checked'/name
            safe.mkdir(parents=True)
            for part in ('report.zip','journey.json'):
                shutil.copyfile(test/'checked'/part,safe/part)
    inspect(package)
