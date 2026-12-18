"""A short-lived, loopback-only setup window. The actual reader runs separately."""
import hmac
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import threading
import time
import webbrowser

def choose_folder():
    # Static, absolute system commands only. No submitted path enters a command.
    if sys.platform=='darwin':
        command=['/usr/bin/osascript','-e','POSIX path of (choose folder with prompt "Choose a folder for Draems")']
    elif sys.platform=='win32':
        exe=Path(os.environ['SystemRoot'])/'System32/WindowsPowerShell/v1.0/powershell.exe'
        command=[str(exe),'-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',
                 'Add-Type -AssemblyName System.Windows.Forms; [Console]::OutputEncoding = [Text.Encoding]::UTF8; '
                 '$p=New-Object Windows.Forms.FolderBrowserDialog; if($p.ShowDialog() -eq "OK"){[Console]::Write($p.SelectedPath)}']
    elif Path('/usr/bin/zenity').is_file():
        command=['/usr/bin/zenity','--file-selection','--directory','--title=Choose a folder for Draems']
    else:
        return None
    try:
        p=subprocess.run(command,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,stdin=subprocess.DEVNULL,
                         encoding='utf-8',timeout=300,check=False)
        return p.stdout.rstrip('\n\r') if not p.returncode else ''
    except (OSError,ValueError,subprocess.TimeoutExpired):
        return None

def serve(req,questions,validate,package,invalid,no_browser):
    token=secrets.token_urlsafe(32)
    stop=threading.Event()
    accepted=threading.Event()
    lock=threading.Lock()
    dialog=threading.Lock()
    status={'state':'waiting'}
    names={}
    def private_lookup(key,rows):
        names.setdefault(key,[]).extend(rows)
    context={'questions':questions,'plan':req}
    html=(Path(__file__).parent/'guided.html').read_bytes()
    expiry=[time.monotonic()+3600]
    def report(event):
        with lock:
            status['progress']=event
    def review(rows):
        with lock:
            status.update(state='review',measurements=rows)
        end=time.monotonic()+3600
        while not stop.is_set() and time.monotonic()<end:
            if accepted.wait(0.5):
                return True
        return False
    def run(data):
        try:
            if type(data.get('out')) is not str:
                raise invalid('Choose the output folder.')
            output=Path(data['out'])/('Draems scan '+req['request'][:8]+' '+secrets.token_hex(3)+'.zip')
            sources,replies=validate(req,data.get('answers'),output)
            names.clear()
            package(req,sources,replies,output,report,stop,review,private_lookup if data.get('lookup') is True else None)
            with lock:
                status.update(state='ready',name=output.name,lookup=bool(names))
                expiry[0]=time.monotonic()+(900 if names else 180)
        except Exception as e:
            names.clear()
            message=str(e) if isinstance(e,invalid) else 'Check the selected folders, free space and scanner setup. No report was completed.'
            with lock:
                status.update(state='waiting',error=message)
                expiry[0]=time.monotonic()+3600
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):
            pass
        def setup(self):
            super().setup()
            self.connection.settimeout(10)
        def reply(self,code,body=None):
            page=isinstance(body,bytes)
            payload=body if page else json.dumps(body).encode()
            self.send_response(code)
            self.send_header('Content-Type',('text/html' if page else 'application/json')+'; charset=utf-8')
            self.send_header('Content-Length',str(len(payload)))
            self.send_header('Cache-Control','no-store')
            self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('Referrer-Policy','no-referrer')
            self.send_header('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
            self.end_headers()
            try:
                self.wfile.write(payload)
            except (BrokenPipeError,ConnectionResetError):
                pass
        def do_GET(self):
            if self.path=='/' and self.headers.get('Host')==host:
                return self.reply(200,html)
            self.reply(404)
        def do_POST(self):
            if (self.headers.get('Host')!=host or self.headers.get('Origin')!=origin
                or self.headers.get('Content-Type')!='application/json'
                or not hmac.compare_digest(token.encode(),self.headers.get('X-Draems','').encode())):
                return self.reply(403)
            try:
                length=int(self.headers.get('Content-Length','0'))
                if not 0<length<=512000 or self.headers.get('Transfer-Encoding'):
                    raise ValueError()
                data=json.loads(self.rfile.read(length))
                if not isinstance(data,dict):
                    raise ValueError()
            except (ValueError,RecursionError):
                return self.reply(400)
            if self.path=='/plan':
                return self.reply(200,context)
            if self.path=='/pick':
                if status['state']!='waiting' or not dialog.acquire(blocking=False):
                    return self.reply(409)
                try:
                    return self.reply(200,{'path':choose_folder()})
                finally:
                    dialog.release()
            with lock:
                if self.path=='/lookup':
                    if status['state']!='ready' or not names:
                        return self.reply(409)
                    key=data.get('key')
                    n=data.get('row')
                    if type(key) is not str or key not in names or type(n) is not int or not 1<=n<=len(names[key]):
                        return self.reply(200,{'name':None})
                    return self.reply(200,{'name':names[key][n-1]})
                if self.path=='/start':
                    if status['state']!='waiting':
                        return self.reply(409)
                    status.clear()
                    status['state']='running'
                    stop.clear()
                    accepted.clear()
                    threading.Thread(target=run,args=(data,),daemon=False).start()
                elif self.path=='/confirm':
                    if status['state']!='review':
                        return self.reply(409)
                    status.update(state='running')
                    accepted.set()
                elif self.path=='/cancel':
                    stop.set()
                    if status['state']=='review':
                        status.update(state='running')
                elif self.path=='/close':
                    if status['state'] not in ('running','review'):
                        names.clear()
                        # The main thread can exit as soon as the deadline passes.
                        # Finish the HTTP response before releasing the listener.
                        try:
                            self.reply(200,{'state':'closed'})
                            self.wfile.flush()
                        finally:
                            expiry[0]=0
                        return
                elif self.path!='/status':
                    return self.reply(404)
                return self.reply(200,dict(status))
    with ThreadingHTTPServer(('127.0.0.1',0),Handler) as server:
        server.timeout=0.5
        host='127.0.0.1:'+str(server.server_port)
        origin='http://'+host
        url=origin+'/#'+token
        if no_browser:
            print('Open this one-time address on this computer only. Keep it private.',flush=True)
            print(url,flush=True)
        else:
            try:
                if not webbrowser.open(url,new=2):
                    print('Open a private local terminal and use --no-browser to obtain the one-time address.',flush=True)
                    return 2
            except (OSError,webbrowser.Error):
                return 2
            print('Finish setup in the browser window on this computer.',flush=True)
        try:
            while time.monotonic()<expiry[0] or status['state'] in ('running','review'):
                server.handle_request()
        finally:
            stop.set()
    return int(status['state']!='ready')
