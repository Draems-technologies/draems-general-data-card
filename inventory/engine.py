"""Draems native inventory. One explicit selection, no network service, one local ZIP."""
import argparse
from contextlib import contextmanager
import json
import multiprocessing
import os
from pathlib import Path
import re
import signal
import socket
import stat
import sys
import tempfile
import zipfile

def offline_guard(event,args):
    # This layer covers Python socket calls in the reader and its worker
    # processes. Local multiprocessing still uses pipes or UNIX sockets.
    if event=='socket.__new__' and args[1] in (socket.AF_INET,socket.AF_INET6):
        raise PermissionError('Network sockets are disabled in this reader.')
    if event in ('socket.getaddrinfo','socket.gethostbyname','socket.gethostbyaddr'):
        raise PermissionError('Network lookups are disabled in this reader.')


if __name__ == '__main__':
    sys.addaudithook(offline_guard)
    multiprocessing.freeze_support()

if not getattr(sys,'frozen',False):
    sys.path[:0] = [str(Path(__file__).parent),str(Path(__file__).parent/'scripts')]

import formatspec
import profiler
from edition import summarize
from native_walk import Listing,observe_formats,offline
from native_publish import publish_new
from native_book import read_checks,formats_for,write_inventory,require

FILES=('Draems Data Card.pdf','Inventory.xlsx','spec.json','profile.json','Format overview.json')


RECORDS=('inventory.jsonl','folders.jsonl','spec.json','profile.json','Format overview.json')


class Problem(Exception):
    pass


def emit(phase,**values):
    print(json.dumps(dict(phase=phase,**values),ensure_ascii=True),flush=True)


class Progress:
    """The native progress stream contains only counts and timing."""
    def write(self,line):
        match=re.search(r'\[spec\] ([\d,]+) of ([\d,]+) files',line)
        if match:
            a,b=(int(x.replace(',','')) for x in match.groups())
            emit('reading',done=a,files=b)
    def flush(self):
        pass


def tools(source):
    # The native reader can use an existing local 7-Zip. Do not execute a
    # program from the chosen tree, a shell shim or an arbitrary PATH entry.
    if sys.platform=='darwin':
        trusted={'bsdtar':'/usr/bin/tar'} if Path('/usr/bin/tar').is_file() else {}
        for brew in (Path('/opt/homebrew'),Path('/usr/local')):
            for program,formula in (('7zz','7zip'),('7z','p7zip')):
                try:
                    path=(brew/'bin'/program).resolve(strict=True)
                    if not path.is_relative_to(brew/'Cellar'/formula):
                        continue
                    if formula=='p7zip':
                        path=(path.parents[1]/'lib/p7zip/7z').resolve(strict=True)
                    if (not path.is_relative_to(brew/'Cellar'/formula) or path.is_relative_to(source)
                            or path.stat().st_mode & stat.S_IWOTH or not path.is_file() or not os.access(path,os.X_OK)):
                        continue
                    trusted.setdefault(program,str(path))
                except (OSError,ValueError,RuntimeError):
                    continue
        return trusted
    if os.name=='nt':
        root=Path(os.environ.get('SystemRoot',r'C:\Windows'))
        tar=root/'System32/tar.exe'
        return {'bsdtar':str(tar)} if tar.is_file() else {}
    return formatspec.spec_archives.probe_tools(search_path='/usr/bin:/bin')


def destination(source,target):
    # Reject overlap before creating any file or directory.
    try:
        roots,_=profiler.prepare_roots([str(source)],str(target.parent))
        if not roots[0].is_dir() or roots[0]==Path(roots[0].anchor):
            raise Problem('Choose a project folder.')
        if offline(roots[0].stat(follow_symlinks=False)):
            raise Problem('The selected folder is online only. Make it available offline first.')
    except (OSError,ValueError) as e:
        raise Problem('Choose a readable project folder and a separate output folder without links.') from e
    if target.suffix.lower()!='.zip' or target.exists() or target.is_symlink():
        raise Problem('Choose a new ZIP name outside the selected folder.')
    target.parent.mkdir(parents=True,mode=0o700,exist_ok=True)
    return roots[0]


def publish(folder,target,files=FILES):
    # Stage and verify beside the report before committing the new name.
    fd,tmp=tempfile.mkstemp(prefix='.draems-',suffix='.partial',dir=target.parent)
    try:
        with os.fdopen(fd,'wb') as stream:
            with zipfile.ZipFile(stream,'w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
                for name in files:
                    z.write(folder/name,name,zipfile.ZIP_STORED if name.endswith('.xlsx') else zipfile.ZIP_DEFLATED)
            stream.flush()
            os.fsync(stream.fileno())
        with zipfile.ZipFile(tmp) as z:
            require(tuple(z.namelist())==files and z.testzip() is None)
        publish_new(tmp,target)
    finally:
        Path(tmp).unlink(missing_ok=True)


@contextmanager
def scratch(temp_root):
    prior=tempfile.tempdir
    with tempfile.TemporaryDirectory(prefix='draems-inventory-',dir=temp_root) as tmp:
        # Keep streaming workbook XML and any document scratch files together.
        tempfile.tempdir=tmp
        try:
            yield Path(tmp)
        finally:
            tempfile.tempdir=prior


def run(source,target,workers,show_issues,checked_files=None,*,binding=None):
    root=destination(source,target)
    raw=[str(root)]
    seen=set()
    def issue(reason,relative):
        if show_issues and len(seen)<30 and (reason,relative) not in seen:
            seen.add((reason,relative))
            display=''.join(c if c.isprintable() else ' ' for c in relative)
            emit('localIssue',message=reason,location=display[:240] or 'Selected folder')
    listing=Listing(emit,issue)
    state={}
    temp_root=Path(tempfile.gettempdir()).resolve()
    if root==temp_root or root in temp_root.parents:
        raise Problem('Choose a folder separate from temporary system storage.')
    with scratch(temp_root) as folder:
        def walk(roots):
            entries,stats=listing.scan(roots)
            if not entries:
                if stats['unreadable_entries'] or stats['unreadable_folders']:
                    raise Problem('No files could be measured. One or more locations were inaccessible.')
                raise Problem('No eligible files were found in this folder. Check hidden and protected exclusions.')
            emit('reading',files=len(entries),done=0,bytes=listing.bytes)
            return entries,stats

        def profile(roots,entries,stats,spec,db):
            emit('profiling',files=len(entries))
            data=profiler.profile(raw,folder,walked=(roots,entries,stats),totals=spec['totals'],workers=workers)
            mail={k:dict(files=0,messages=0,partial=0,unread=0) for k in ('eml','mbox','implicit_mbox')}
            mail['unparsed']={}
            state['checks']=read_checks(db,entries,issue,mail)
            if any(mail[k]['files'] for k in ('eml','mbox','implicit_mbox')) or mail['unparsed']:
                mail['messages']=sum(mail[k]['messages'] for k in ('eml','mbox','implicit_mbox'))
                state['mail_counts']=mail
            if checked_files is not None:
                # Optional local-only aggregation across disjoint sources.
                # Preserve the workbook's order, even when workers finish out
                # of order. Unchecked files stay in the gross inventory.
                hashes={i:json.loads(body).get('sha') for i,body in db.execute('SELECT id,result FROM files')}
                checked_files(((hashes.pop(e.id),e.size) for e in entries),entries)
                require(not hashes)
            changes=listing.verify(roots)
            state['changes']=changes
            spec['draems']=summarize(entries,data['generated_at'])
            if changes:
                def mark_partial(obj):
                    if isinstance(obj,dict):
                        if 'enumeration_complete' in obj:
                            obj['enumeration_complete']=False
                        for child in obj.values():
                            mark_partial(child)
                    elif isinstance(obj,list):
                        for child in obj:
                            mark_partial(child)
                mark_partial(data)
                data['limitations'].append('A second listing differed. Review the initial counts and scan a stable selection again.')
                (folder/'profile.json').write_text(json.dumps(data,ensure_ascii=True,indent=2)+'\n',encoding='utf-8')
            require((data['inventory']['files'],data['inventory']['bytes'])==(len(entries),listing.bytes))

        with observe_formats() as formats:
            spec=formatspec.run_spec(raw,folder,workers=workers,tools=tools(root),walked=profile,walker=walk,log=Progress())
            total=spec['totals']
            require(total['held_files']==len(listing.entries) and total['held_bytes']==listing.bytes)
            fmt=formats_for(spec,formats)
        changes,stats=state['changes'],listing.stats
        checks,content=state['checks']
        m=spec['methodology']
        arch=m['archives']
        denied=sum(s=='Access denied' for s in listing.folders.values())
        folder_errors=sum(s in ('Online only','Listing incomplete') for s in listing.folders.values())
        listed=sum(s in ('Listed','Empty') for s in listing.folders.values())
        require(denied+folder_errors+listed==len(listing.folders))
        require(m['unreadable_folders']==stats['unreadable_folders'])
        require(content['hashed']<=total['hashed_files']<=content['hashed']+total['files']-total['held_files'])
        require(total['unique_contents']>=content['unique'])
        unchecked_members=(total['files']-total['held_files'])-(total['hashed_files']-content['hashed'])
        require(0<=unchecked_members<=total['files']-total['held_files'])
        require(content['unchecked']>=stats['protected']+stats['offline'])
        require(listing.recheck is not None)
        require(changes or (listing.recheck['files'],listing.recheck['bytes'])==(total['held_files'],total['held_bytes']))
        incomplete=bool(denied or folder_errors or stats['unreadable_entries'] or changes)
        status='Incomplete listing' if incomplete else 'Visible entries listed'
        coverage=dict(status=status,source='Native selected folder',independent_inventory=False,
                      unreported_omissions='unknown',second_listing='listdir+lstat',recheck=listing.recheck,
                      listed_folders=listed,denied_folders=denied,
                      listing_errors=folder_errors,file_errors=stats['unreadable_entries'],
                      excluded_hidden=stats['hidden_entries'],excluded_folders=stats['credential_folders'],
                      protected_metadata_only=stats['protected'],offline=stats['offline'],links=stats['symlinks'],
                      special_files=stats['special_files'],changes=dict(changes),unhashed=content['unchecked'],
                      partial_archives=arch['partly_readable'],skipped_archives=sum(arch['not_opened'].values()),
                      excluded_members=arch['members_not_extracted'],unchecked_members=unchecked_members)
        info=dict(schema='draems.format-overview/1',mode='full',as_of=spec['draems']['asOf'],taxonomy='Draems Inventory 2.0',
                  totals=total,parts=spec['parts'],coverage=coverage,archive_checks=arch,on_disk_checks=content,formats=fmt)
        if 'mail_counts' in state:
            info['mail_counts']=spec['mail_counts']=state['mail_counts']
        formats_on_disk=write_inventory(folder/(RECORDS[0] if binding else FILES[1]),listing,info,checks,emit,binding)
        require({str(r['year']):(r['files'],r['bytes']) for r in spec['draems']['years']}==
                {r['year']:(r['files'],r['bytes']) for r in info['by_year']})
        # Preserve compatible specification fields for pre-existing readers.
        # Only the universal adapter may re-use these counts across editions.
        spec['draems']['desktop']=dict(schema='draems.desktop/1',formats=formats_on_disk,
            folders=info['folders']['subfolders'],empty=info['folders']['empty'],denied=denied,
            folderErrors=folder_errors,unavailable=stats['unreadable_entries'],changes=sum(changes.values()),
            unchecked=content['unchecked'],distinct=content['unique'],protected=stats['protected'],
            offline=stats['offline'],models=info['design']['models'],drawings=info['design']['drawings'])
        (folder/'spec.json').write_text(json.dumps(spec,ensure_ascii=True,indent=2)+'\n',encoding='utf-8')
        (folder/FILES[4]).write_text(json.dumps(info,ensure_ascii=True,indent=2)+'\n',encoding='utf-8')
        if binding:
            publish(folder,target,RECORDS)
        else:
            import native_pdf
            emit('rendering')
            native_pdf.render(folder/'profile.json',folder/'spec.json',info,folder/FILES[0])
            require((folder/FILES[0]).read_bytes().startswith(b'%PDF-'))
            publish(folder,target)
        result=dict(files=total['held_files'],bytes=total['held_bytes'],models=info['design']['models'],
                    drawings=info['design']['drawings'],copies=content['copies'],distinct=content['unique'],
                    members=total['files']-total['held_files'],folders=len(listing.folders)-1,
                    incomplete=incomplete,denied=denied,folderErrors=folder_errors,changed=sum(changes.values()),
                    unavailable=stats['unreadable_entries'],unchecked=content['unchecked'],protected=stats['protected'],
                    excluded=stats['hidden_entries']+stats['credential_folders']+stats['symlinks']+stats['special_files'],
                    offline=stats['offline'],uncheckedMembers=unchecked_members,
                    archiveIssues=arch['partly_readable']+sum(arch['not_opened'].values()))
    emit('ready',**result)


def stop(signum,frame):
    raise KeyboardInterrupt()


def main():
    os.umask(0o077)
    signal.signal(signal.SIGTERM,stop)
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--workers',type=int,choices=range(1,9),default=2)
    parser.add_argument('--local-issue-display',action='store_true',help='Show up to 30 issue paths on this device only.')
    args=parser.parse_args()
    try:
        run(args.source.absolute(),args.output.absolute(),args.workers,args.local_issue_display)
        return 0
    except (KeyboardInterrupt,formatspec.SpecInterrupted):
        emit('cancelled')
        return 3
    except Problem as problem:
        emit('error',message=str(problem))
        return 2
    except Exception:
        if not getattr(sys,'frozen',False) and os.environ.get('DRAEMS_SYNTHETIC_DEBUG')=='1':
            raise
        emit('error',message='Could not finish the report. Check folder access, free disk space and the output location.')
        return 1


if __name__=='__main__':
    sys.exit(main())
