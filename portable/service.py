"""Local-only launch service for the packaged Draems assessment.
Use the release files embedded at build time. Accept only the questionnaire's
opaque scan plan. Never accept local paths, command arguments or download URLs.
"""
import base64
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import re
import secrets
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
from zipfile import ZipFile

HERE=Path(__file__).resolve().parent
RELEASES=json.loads((HERE/'releases.json').read_text(encoding='utf-8'))
ID=r'(?:B(?:0[1-9]|1[0-5])|S0[1-6])(?:-[2-9]|-[1-9]\d)?'
UUID=r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
LOCAL=r'http://127\.0\.0\.1:\d{1,5}/#[\w-]{43}'
WIN=sys.platform=='win32'
if WIN:
    # The Windows edition uses the explicit external review prompt. Scanning
    # requires only the bundled interpreter and the selected local release.
    system=Path(os.environ['SystemRoot'])
    ENV=dict(os.environ,PATH=os.pathsep.join(map(str,[Path(sys.executable).parent,system/'System32',system])))
    NODE=CLAUDE=None
else:
    ENV=dict(os.environ,PATH=str(Path.home()/'.local/bin')+':/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin')
    NODE=next((str(Path(p)/'node') for p in ['/opt/homebrew/bin','/usr/local/bin'] if os.access(Path(p)/'node',os.X_OK)),None)
    CLAUDE=next((Path(p)/'claude' for p in ENV['PATH'].split(':') if os.access(Path(p)/'claude',os.X_OK)),None)

def valid(p):
    if (type(p) is not dict or set(p)!={'schema','archive','request','edition','roots','included'}
       or p['schema']!='draems.scan-request/2' or type(p['edition']) is not str or p['edition'] not in RELEASES
       or any(type(p[k]) is not str or not re.fullmatch(UUID,p[k]) for k in ('archive','request'))
       or type(p['roots']) is not list or type(p['included']) is not list or not p['roots']
       or len(p['roots'])+len(p['included'])>100):
        return False
    seen,parents=set(),set()
    for part in ('roots','included'):
        for row in p[part]:
            if type(row) is not list or len(row)!=2 or not all(type(v) is str for v in row):
                return False
            code,mode=row
            if (not re.fullmatch(ID,code) or code in seen
                    or mode not in (('full','part') if part=='roots' else parents)):
                return False
            seen.add(code)
            if part=='roots':
                parents.add(code)
    return True

def extract(edition,folder):
    item=RELEASES[edition]
    root=item['repository']
    data=(HERE/'Kits'/(edition+'.zip')).read_bytes()
    if hashlib.sha256(data).hexdigest()!=item['sha256']:
        raise ValueError('Check the packaged scanner.')
    # The full release is retained. Extract only its native inventory directory.
    with ZipFile(io.BytesIO(data)) as z:
        names=set()
        for f in z.infolist():
            if not f.filename.startswith(root+'/inventory/'):
                continue
            if (f.filename in names or '..' in Path(f.filename).parts or '\\' in f.filename
                    or ':' in f.filename or stat.S_ISLNK(f.external_attr>>16)):
                raise ValueError('Invalid scanner directory.')
            names.add(f.filename)
            z.extract(f,folder)
    return Path(folder)/root/'inventory'

def interrupt(child):
    if child is None or child.poll() is not None:
        return
    try:
        if WIN:
            child.terminate()
        else:
            os.killpg(child.pid,signal.SIGINT)
    except ProcessLookupError:
        pass

class Window:
    def __init__(self):
        self.stopped=threading.Event()
        self.mutex=threading.Lock()
        self.child=self.review=None
        self.key=self.url=None
        self.worker=None

    def stop(self,*_):
        self.stopped.set()
        interrupt(self.child)
        interrupt(self.review)

    def start(self,p):
        key=base64.urlsafe_b64encode(json.dumps(p,separators=(',',':')).encode()).decode().rstrip('=')
        if self.child and self.child.poll() is None:
            if key==self.key and self.url:
                return self.url
            raise FileExistsError()
        if self.stopped.is_set():
            raise InterruptedError()
        directory=tempfile.TemporaryDirectory(prefix='draems-verified-')
        try:
            kit=extract(p['edition'],directory.name)
            args=[sys.executable,'-I','-B',str(kit/'scanner.py'),'--start','--no-browser','--request',key]
            child=subprocess.Popen(args,cwd=kit,env=ENV,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                                   text=True,encoding='utf-8',start_new_session=not WIN)
        except Exception:
            directory.cleanup()
            raise
        self.child,self.url,self.key=child,None,key
        def cleanup():
            child.wait()
            directory.cleanup()
        self.worker=threading.Thread(target=cleanup)
        self.worker.start()
        # A trusted, pinned scanner writes its local URL before doing any work.
        watchdog=threading.Timer(30,interrupt,(child,))
        try:
            watchdog.start()
            for line in child.stdout:
                if re.fullmatch(LOCAL,line.strip(),flags=re.ASCII):
                    self.url=line.strip()
                    return self.url
            raise RuntimeError('No setup window')
        finally:
            watchdog.cancel()
            if not self.url or self.stopped.is_set():
                interrupt(child)

    def check(self,raw):
        if not NODE or not CLAUDE or self.stopped.is_set():
            raise RuntimeError()
        # The same validator, redacted projection contract and fixed model as the web service.
        cmd=[NODE,str(HERE/'review.mjs')]
        with tempfile.TemporaryDirectory(prefix='draems-check-') as name, subprocess.Popen(
             cmd,cwd=name,env=ENV,start_new_session=True,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL) as child:
            self.review=child
            try:
                # The review command has its own ten-minute deadline. Allow
                # time for startup and cleanup before stopping its process group.
                result,_=child.communicate(raw,timeout=630)
                if child.returncode==3:
                    raise subprocess.TimeoutExpired(cmd,600)
                if child.returncode or len(result)>800000:
                    raise RuntimeError()
                return json.loads(result)
            except subprocess.TimeoutExpired:
                if child.poll() is None:
                    try:
                        os.killpg(child.pid,signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                raise
            except Exception:
                interrupt(child)
                raise
            finally:
                self.review=None

def main():
    os.umask(0o077)
    html=(HERE.parent/'Draems assessment.html').read_bytes()
    if hashlib.sha256(html).hexdigest()!=(HERE/'assessment.sha256').read_text().strip():
        raise ValueError('Check the packaged questionnaire.')
    session=Window()
    token=secrets.token_urlsafe(32)
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):
            pass
        def setup(self):
            super().setup()
            self.connection.settimeout(12)
        def reply(self,status,data=None):
            page=data is html
            body=html if page else json.dumps(data or {}).encode()
            self.send_response(status)
            self.send_header('Content-Type',('text/html' if page else 'application/json')+'; charset=utf-8')
            self.send_header('Content-Length',str(len(body)))
            self.send_header('Cache-Control','no-store')
            self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('Referrer-Policy','no-referrer')
            self.send_header('Content-Security-Policy',"frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
            self.send_header('Cross-Origin-Resource-Policy','same-origin')
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError,ConnectionResetError):
                pass
        def local(self):
            return self.headers.get('Host')==host and self.headers.get('Sec-Fetch-Site')!='cross-site'
        def paired(self):
            return (self.local() and self.headers.get('Origin',origin)==origin
                    and hmac.compare_digest(token.encode(),self.headers.get('X-Draems-Review','').encode()))
        def do_GET(self):
            if not self.local():
                return self.reply(403)
            if self.path=='/':
                return self.reply(200,html)
            if self.path=='/archive-service':
                if not self.paired():
                    return self.reply(403)
                return self.reply(200,dict(api='draems.assessment/2',available=bool(NODE and CLAUDE),canLaunch=True,included=True))
            return self.reply(404)
        def do_POST(self):
            if not self.paired() or self.headers.get('Origin')!=origin or self.headers.get('Content-Type')!='application/json':
                return self.reply(403)
            start=self.path=='/archive-start'
            if not start and self.path!='/archive-review':
                return self.reply(404)
            length=self.headers.get('Content-Length','')
            if not re.fullmatch('[0-9]{1,6}',length) or not 0<int(length)<=(8192 if start else 800000) or self.headers.get('Transfer-Encoding'):
                return self.reply(413)
            if not session.mutex.acquire(blocking=False):
                return self.reply(429,{'error':'Finish the current operation before continuing.'})
            try:
                raw=self.rfile.read(int(length))
                if start:
                    try:
                        plan=json.loads(raw)
                    except (ValueError,RecursionError):
                        plan=None
                    if not valid(plan):
                        return self.reply(400,{'error':'Complete the questionnaire before starting the scanner.'})
                    return self.reply(200,dict(url=session.start(plan)))
                return self.reply(200,session.check(raw))
            except FileExistsError:
                return self.reply(409,{'error':'Finish or close the open scanner before starting another request.'})
            except subprocess.TimeoutExpired:
                return self.reply(504,{'error':'The model review ran out of time. Retry, or choose Use another model for a separate review. Your answers are unchanged.'})
            except Exception:
                return self.reply(502,{'error':'Use the original Draems app or choose the scan prompt.' if start else 'The model could not finish this review. Retry or use the independent prompt option.'})
            finally:
                session.mutex.release()
    with ThreadingHTTPServer(('127.0.0.1',0),Handler) as server:
        server.timeout=.25
        host='127.0.0.1:'+str(server.server_port)
        origin='http://'+host
        for signum in (signal.SIGINT,signal.SIGTERM):
            signal.signal(signum,session.stop)
        launch=origin+'/#session='+token
        if not WIN or '--no-open' in sys.argv:
            print(launch,flush=True)
        if WIN:
            if '--no-open' not in sys.argv:
                try:
                    os.startfile(launch)
                except OSError:
                    print('Private launch link. Keep it on this device.\\n'+launch,flush=True)
            print('Keep this window open while you work. Save your draft and close the scanner before pressing Enter here to quit.',flush=True)
            def quit_on_enter():
                try:
                    input()
                except (OSError,EOFError):
                    return
                session.stop()
            threading.Thread(target=quit_on_enter,daemon=True).start()
        while not session.stopped.is_set():
            server.handle_request()
        if session.worker:
            session.worker.join(timeout=8)

if __name__=='__main__':
    main()
