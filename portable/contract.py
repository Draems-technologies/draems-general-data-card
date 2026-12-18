"""Exercise the published local inventory server with fictional data, via HTTP only."""
import argparse
import base64
import copy
import http.client
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from urllib.parse import urlparse
from zipfile import ZipFile

def packaged_start(launch,plan):
    p=urlparse(launch)
    assert p.hostname=='127.0.0.1' and p.port
    origin='http://'+p.netloc
    token=p.fragment.removeprefix('session=')
    assert p.fragment.startswith('session=') and len(token)==43 and not p.query
    expected=json.loads(base64.urlsafe_b64decode(plan+'='*(-len(plan)%4)))
    def call(path,body=None,expect=200,**changes):
        conn=http.client.HTTPConnection('127.0.0.1',p.port,timeout=40)
        h={'Host':p.netloc,'Origin':origin,'Content-Type':'application/json'}
        if body is not None:h['X-Draems-Review']=token
        h.update(changes)
        conn.request('POST' if body is not None else 'GET','/'+path,json.dumps(body) if body is not None else None,h)
        r=conn.getresponse()
        data=r.read()
        assert r.status==expect,(path,r.status,expect)
        assert r.getheader('Cache-Control')=='no-store'
        conn.close()
        return json.loads(data) if path else data
    assert call('archive-service',expect=403)=={}
    call('archive-service',expect=403,**{'X-Draems-Review':'invalid'})
    call('archive-service',expect=403,**{'X-Draems-Review':token,'Origin':'https://invalid.example'})
    info=call('archive-service',**{'X-Draems-Review':token})
    assert info['api']=='draems.assessment/2' and info['included'] and info['canLaunch'] and 'token' not in info
    assert token not in json.dumps(info)
    page=call('')
    assert b'DRAEMS' in page and token.encode() not in page
    call('archive-start',expected,403,Host='invalid.example')
    call('archive-start',expected,403,Origin='https://invalid.example')
    call('archive-start',expected,403,**{'X-Draems-Review':'invalid'})
    call('archive-start',expected,403,**{'Content-Type':'text/plain'})
    call('archive-start',dict(expected,url='https://invalid.example'),400)
    call('archive-start',dict(expected,edition='other'),400)
    call('archive-start',dict(expected,roots=[['B01','full'],['B01','full']]),400)
    url=call('archive-start',expected)['url']
    assert call('archive-start',expected)['url']==url
    call('archive-start',dict(expected,archive='f'*8+'-0000-4000-8000-'+'f'*12),409)
    return urlparse(url)

def verify(scanner,fixture,out,setup,packaged=False):
    out.mkdir(mode=0o700,parents=True,exist_ok=False)
    plan=(fixture/'plan.txt').read_text()
    answers=json.loads((fixture/'input.json').read_text())
    draft=json.loads((fixture/'draft.json').read_text())
    cmd=[sys.executable,'-I','-B',str(scanner/('start.py' if setup else 'scanner.py')),'--request',plan,'--no-browser']
    if not setup:cmd.append('--start')
    win=packaged and sys.platform=='win32'
    if win:
        cmd=[str(Path(os.environ['SystemRoot'])/'System32/cmd.exe'),'/d','/c','call','Start Draems.cmd','--no-open']
    elif packaged:
        cmd=[str(scanner/'Contents/MacOS/DraemsAssessment'),'--no-open']
    with subprocess.Popen(cmd,stdin=subprocess.PIPE if win else None,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,
                          encoding='utf-8',errors='replace',cwd=scanner if win else out) as job:
        try:
            url=None
            for line in job.stdout:
                if line.startswith('http://127.0.0.1:'):
                    url=packaged_start(line.strip(),plan) if packaged else urlparse(line.strip())
                    break
                if win and 'Draems could not start.' in line:
                    job.stdin.write('\n')
                    job.stdin.flush()
                    raise AssertionError('The Windows window did not start.')
            assert url and url.port and len(url.fragment)>32, 'No private local form'
            origin='http://'+url.netloc
            def call(path,body=None,expect=200,**changes):
                conn=http.client.HTTPConnection('127.0.0.1',url.port,timeout=10)
                h={'Host':url.netloc,'Origin':origin,'X-Draems':url.fragment,'Content-Type':'application/json'}
                h.update(changes)
                conn.request('POST' if body is not None else 'GET','/'+path,json.dumps(body) if body is not None else None,h)
                r=conn.getresponse()
                data=r.read()
                assert r.status==expect,(path,r.status,expect)
                assert r.getheader('Cache-Control')=='no-store'
                conn.close()
                return json.loads(data) if path else data
            def wait_for(*states):
                deadline=time.monotonic()+120
                while time.monotonic()<deadline:
                    v=call('status',{})
                    if v['state'] in states:return v
                    if v.get('error'):raise AssertionError(v['error'])
                    time.sleep(.08)
                raise TimeoutError(states)
            page=call('')
            assert b'DRAEMS' in page and url.fragment.encode() not in page
            call('plan',{},403,Host='invalid.example')
            call('plan',{},403,Origin='https://invalid.example')
            call('plan',{},403,**{'X-Draems':'missing'})
            call('plan',{},403,**{'Content-Type':'text/plain'})
            call('confirm',{},409)
            call('lookup',{},409)
            context=call('plan',{})
            assert context['plan']['archive']==draft['id']
            assert context['plan']['request']==draft['run']['id']
            assert context['plan']['edition']==draft['edition']
            blank=context['questions']['declaration_format']
            assert all(v is False for k,v in blank.items() if k!='sources')
            assert 'mail' in blank['sources']['B01'] and 'mail' not in blank['sources']['B04']
            assert ('deidentified' in blank)==(draft['edition']=='lab')
            def start(a):
                call('start',{'answers':a,'out':str(out),'lookup':True})
            for name in (k for k in blank if k!='sources'):
                start(dict(answers,**{name:False}))
                assert wait_for('waiting')['error'] and not list(out.glob('*.zip'))
            bad=copy.deepcopy(answers)
            bad['sources']['B01']['mail']=''
            start(bad)
            assert wait_for('waiting')['error'] and not list(out.glob('*.zip'))
            start(answers)
            call('start',{},409)
            m=wait_for('review')['measurements']
            assert sum(v['files'] for v in m.values())==int(draft['answers']['files'])
            assert sum(v['bytes'] for v in m.values())==int(draft['answers']['totalSize'])
            assert not list(out.glob('*.zip'))
            call('cancel',{})
            assert wait_for('waiting')['error'] and not list(out.glob('*.zip'))
            start(answers)
            assert wait_for('review')['measurements']==m
            call('confirm',{})
            ready=wait_for('ready')
            assert ready['lookup']
            resolved=0
            for k,info in m.items():
                root=Path(answers['sources'][k]['path'])
                names={call('lookup',{'key':k,'row':i})['name'] for i in range(1,info['files']+1)}
                expected={p.relative_to(root).as_posix() for p in root.rglob('*') if p.is_file()}
                assert names==expected,(len(names),len(expected))
                assert call('lookup',{'key':k,'row':0})['name'] is None
                resolved+=len(names)
            result=out/ready['name']
            assert result.exists() and len(list(out.glob('*.zip')))==1
            def inspect(z):
                for file in z.namelist():
                    raw=z.read(file)
                    if file.endswith('.xlsx'):
                        with ZipFile(BytesIO(raw)) as xlsx:inspect(xlsx)
                    assert not any(v in raw for v in (str(fixture).encode(),b'case-note.txt',b'response.eml',url.fragment.encode()))
            with ZipFile(result) as z:
                assert not z.testzip()
                inspect(z)
                manifest=json.loads(z.read('manifest.json'))
                assert len(z.namelist())==(12 if manifest['version']=='2.0.0' else 13)
                if manifest['version']!='2.0.0':
                    rows=json.loads(z.read('content.json'))['rows']
                    assert sum(row[6] for row in rows if row[3]=='across')==1
                    assert sum(row[7] for row in rows)==manifest['on_disk']['bytes']
                assert manifest['on_disk']['across_copies']==1
            assert call('close',{})=={'state':'closed'}
            if win:
                job.stdin.write('\n')
                job.stdin.flush()
            elif packaged:job.terminate()
            assert job.wait(timeout=15)==0
            result.rename(out/'return.zip')
            record={'edition':draft['edition'],'setup':setup,'source_count':len(m),'verified_lookups':resolved,'verified_files':manifest['on_disk']['files'],'verified_bytes':manifest['on_disk']['bytes'],'missing_permissions':'blocked','missing_mail_details':'blocked','origin_host_token_type':'blocked','cancel_and_retry':'passed','confirmed_before_save':True,'paths_in_output':False,'shutdown':'passed'}
            if packaged:record['runtime']='Bundled '+('Windows' if win else 'Mac')+' app with verified releases'
            (out/'checks.json').write_text(json.dumps(record,indent=2)+'\n')
            print(record)
        finally:
            if job.poll() is None:
                if win:
                    try:
                        job.stdin.write('\n')
                        job.stdin.flush()
                        job.wait(timeout=12)
                    except (OSError,subprocess.TimeoutExpired):
                        job.terminate()
                else:job.terminate()

if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('scanner',type=Path)
    cli.add_argument('fixture',type=Path)
    cli.add_argument('output',type=Path)
    cli.add_argument('--setup',action='store_true')
    cli.add_argument('--packaged',action='store_true')
    a=cli.parse_args()
    verify(a.scanner.resolve(),a.fixture.resolve(),a.output.resolve(),a.setup,a.packaged)
