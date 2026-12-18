"""End-to-end Windows check. Only temporary, fictional exports are opened."""
import base64
import hashlib
import json
from pathlib import Path
import shutil
import sys
import tempfile
import uuid
from zipfile import ZipFile

ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT))
from assemble import build,RELEASES
from contract import verify

def case(folder,kind):
    folder.mkdir()
    drive=folder/'Records'
    mail=folder/'Messages'
    drive.mkdir()
    mail.mkdir()
    shared=b'Confirmed by the operations team.\n'
    (drive/'case-note.txt').write_bytes(shared)
    (drive/'time series.csv').write_bytes(b'ticket,year\n1,2024\n2,2025\n')
    (mail/'response.eml').write_bytes(b'From: team@example.invalid\r\nSubject: Completion\r\n\r\nThe service is ready.\r\n')
    (mail/'case-note.txt').write_bytes(shared)
    plan=dict(schema='draems.scan-request/2',archive=str(uuid.uuid4()),request=str(uuid.uuid4()),edition=kind,
              roots=[['B04','full'],['B01','full']],included=[])
    encoded=base64.urlsafe_b64encode(json.dumps(plan,separators=(',',':')).encode()).decode().rstrip('=')
    (folder/'plan.txt').write_text(encoded,encoding='ascii')
    records=[p for d in (drive,mail) for p in d.iterdir()]
    draft=dict(id=plan['archive'],edition=kind,run=dict(id=plan['request']),
               answers=dict(files=str(len(records)),totalSize=str(sum(p.stat().st_size for p in records))))
    sources={'B04':dict(path=str(drive),extent='full',export='Local export',contents='Fictional records and registration notes'),
             'B01':dict(path=str(mail),extent='full',export='Local export',contents='Fictional correspondence',
                        mail='Operations team, internal mail server. Includes confirmations.')}
    answer=dict(authorized=True,excludedRegulated=True,readApproved=True,sources=sources)
    if kind=='lab':
        answer['deidentified']=True
    for name,value in [('input',answer),('draft',draft)]:
        (folder/(name+'.json')).write_text(json.dumps(value),encoding='ascii')

def inspect(package):
    count=0
    for line in (package/'SHA256SUMS').read_text(encoding='utf-8').splitlines():
        expected,name=line.split('  ',1)
        assert hashlib.sha256((package/name).read_bytes()).hexdigest()==expected
        count+=1
    assert count+1==sum(p.is_file() for p in package.rglob('*'))

def main():
    if not __debug__ or sys.platform!='win32':
        raise RuntimeError('Run the Windows check with assertions enabled.')
    with tempfile.TemporaryDirectory(prefix='draems-qa-') as name:
        work=Path(name).resolve()
        dest=work/'package'
        # Exercise only the service in this test. The browser build has a separate
        # test suite. Its two page files are excluded from the engine digest.
        prepared=work/'build'
        prepared.mkdir()
        for filename in ['runtime.json','releases.json','service.py','Start Draems.cmd']:
            shutil.copyfile(ROOT/filename,prepared/filename)
        page='DRAEMS /archive-start\n'+'\n'.join(item['sha256'] for item in RELEASES.values())
        (prepared/'assessment.html').write_bytes(page.encode())
        import assemble
        assemble.ROOT=prepared
        build(dest,work/'cache')
        launch=work/'Archive checks é'
        with ZipFile(dest/'Draems Assessment for Windows.zip') as archive:
            archive.extractall(launch)
        package=launch/'Draems'
        inspect(package)
        for kind in RELEASES:
            fixture=work/kind
            case(fixture,kind)
            verify(package,fixture,work/(kind+' results'),False,True)
            inspect(package)
        print('Draems Windows verified all four editions.',flush=True)

if __name__=='__main__':
    main()
