"""Assemble the portable Windows x64 assessment from exact public inputs.

The build machine can be Windows or macOS. This script never runs a downloaded
binary. The separate Windows test exercises the assembled folder.
"""
import argparse
import hashlib
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
from tarfile import open as tar_open
import urllib.request
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT=Path(__file__).resolve().parent
RUNTIME=json.loads((ROOT/'runtime.json').read_text(encoding='utf-8'))
RELEASES=json.loads((ROOT/'releases.json').read_text(encoding='utf-8'))

def digest(data):
    return hashlib.sha256(data).hexdigest()

def require(ok,what):
    if not ok:
        raise ValueError(what)

class HTTPS(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,url):
        require(url.startswith('https://'),'Use HTTPS for all downloads.')
        return super().redirect_request(req,fp,code,msg,headers,url)

def source(manifest,cache):
    sha=manifest['sha256']
    require(re.fullmatch(r'[a-f0-9]{64}',sha),'Invalid digest')
    path=cache/sha
    if path.exists():
        data=path.read_bytes()
    else:
        url=manifest['url']
        require(url.startswith(('https://github.com/Draems-technologies/','https://files.pythonhosted.org/','https://github.com/astral-sh/python-build-standalone/releases/download/')),'Unknown host')
        request=urllib.request.Request(url,headers={'User-Agent':'Draems-Package-Builder/2.2'})
        with urllib.request.build_opener(HTTPS()).open(request,timeout=120) as conn:
            data=conn.read(48*1024*1024)
    require(digest(data)==sha,'Download failed integrity check.')
    if not path.exists():
        path.write_bytes(data)
    return data

def relative(name):
    parts=PurePosixPath(name).parts
    require(parts and not name.startswith('/') and '\\' not in name and ':' not in name and '..' not in parts,'Unsafe member')
    require(all(p==p.rstrip(' .') for p in parts),'Unexpected path ending')
    return parts

def build(dest,cache):
    dest.mkdir(parents=True,exist_ok=False)
    cache.mkdir(parents=True,exist_ok=True)
    package=dest/'Draems'
    support=package/'Support'
    python=support/'Python'
    python.mkdir(parents=True)
    seen=set()
    def write(base,name,data):
        path=base.joinpath(*relative(name))
        key=path.relative_to(package).as_posix().casefold()
        require(key not in seen,'Duplicate output '+key)
        seen.add(key)
        path.parent.mkdir(parents=True,exist_ok=True)
        path.write_bytes(data)
    with tar_open(fileobj=BytesIO(source(RUNTIME['runtime.tar.gz'],cache)),mode='r:gz') as archive:
        for record in archive:
            if record.isdir():
                continue
            parts=relative(record.name)
            require(record.isfile() and parts[0]=='python','Unexpected runtime package')
            name='/'.join(parts[1:])
            if parts[1] not in ('DLLs','Lib','BUILD','LICENSE.txt','python.exe','python312.dll','python3.dll','vcruntime140.dll','vcruntime140_1.dll'):
                continue
            if set(parts)&{'site-packages','__pycache__','test','tests','ensurepip','tkinter','idlelib','turtledemo'}:
                continue
            if name.endswith(('.pyc','.pyo')) or name.startswith(('DLLs/_tkinter','DLLs/tk8','DLLs/tcl8')):
                continue
            write(python,name,archive.extractfile(record).read())
    for name,item in RUNTIME.items():
        if name=='runtime.tar.gz':
            continue
        require(name.endswith(('-win_amd64.whl','-none-any.whl')),'Incompatible Python wheel')
        with ZipFile(BytesIO(source(item,cache))) as wheel:
            for r in wheel.infolist():
                if r.is_dir():
                    continue
                require(not stat.S_ISLNK(r.external_attr>>16) and not r.filename.endswith('.pth') and '.data/' not in r.filename,'Unexpected install hook')
                write(python/'Lib/site-packages',r.filename,wheel.read(r))
    require(sorted(RELEASES)==['cad','gaming','general','lab'],'Expected four editions')
    for kind,manifest in RELEASES.items():
        data=source(manifest,cache)
        with ZipFile(BytesIO(data)) as archive:
            top=manifest['repository']+'/inventory/'
            require(top+'scanner.py' in archive.namelist() and archive.testzip() is None,'Invalid release')
        write(support,'Kits/'+kind+'.zip',data)
    page=(ROOT/'assessment.html').read_bytes()
    require(b'DRAEMS' in page and b'/archive-start' in page and b'/intake/api/' not in page,'Use the desktop questionnaire')
    for item in RELEASES.values():
        require(item['sha256'].encode() in page,'Questionnaire and packages disagree.')
    write(support,'assessment.sha256',(digest(page)+'\n').encode())
    write(package,'Draems assessment.html',page)
    for name in ['releases.json','service.py','runtime.json']:
        write(support,name,(ROOT/name).read_bytes())
    write(package,'Start Draems.cmd',(ROOT/'Start Draems.cmd').read_text(encoding='ascii').replace('\n','\r\n').encode('ascii'))
    require((python/'python.exe').read_bytes()[:2]==b'MZ','Missing Windows interpreter')
    require((python/'LICENSE.txt').is_file(),'Missing runtime licence')
    require(len(list((python/'Lib/site-packages').glob('*.dist-info')))==10,'Incomplete reader dependencies')
    names=sorted((p for p in package.rglob('*') if p.is_file()),key=lambda p:p.relative_to(package).as_posix())
    index=''.join(digest(p.read_bytes())+'  '+p.relative_to(package).as_posix()+'\n' for p in names).encode()
    runtime_index=b''.join(line for line in index.splitlines(keepends=True)
                            if line.split(b'  ',1)[1].strip() not in {b'Draems assessment.html',b'Support/assessment.sha256'})
    write(package,'SHA256SUMS',index)
    archive=dest/'Draems Assessment for Windows.zip'
    with ZipFile(archive,'w',compression=ZIP_DEFLATED) as z:
        for path in names+[package/'SHA256SUMS']:
            info=ZipInfo(path.relative_to(dest).as_posix(),(2026,12,18,0,0,0))
            info.create_system=0
            info.external_attr=0x20
            z.writestr(info,path.read_bytes(),compress_type=ZIP_DEFLATED,compresslevel=5)
    with ZipFile(archive) as z:
        require(z.testzip() is None and len(z.namelist())==len(names)+1,'Incomplete Windows ZIP')
    receipt=dict(architecture='Windows x64',runtime='CPython 3.12.16',external_runtime_for_scanning=False,
        developer_signed=False,files=len(names),longest_path=max(len(p.relative_to(dest).as_posix()) for p in names),
        manifest_sha256=digest(index),engine_sha256=digest(runtime_index),zip_sha256=digest(archive.read_bytes()),html_sha256=digest(page),
        scanners={kind:j['sha256'] for kind,j in RELEASES.items()})
    (dest/'Build.json').write_bytes((json.dumps(receipt,indent=2)+'\n').encode())
    print('Engine SHA256',receipt['engine_sha256'])
    print('Package manifest',receipt['manifest_sha256'])
    print('ZIP',receipt['zip_sha256'])
    return receipt

if __name__=='__main__':
    args=argparse.ArgumentParser()
    args.add_argument('dest',type=Path)
    args.add_argument('cache',type=Path)
    a=args.parse_args()
    build(a.dest.resolve(),a.cache.resolve())
