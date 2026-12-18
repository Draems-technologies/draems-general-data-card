"""Draems scan handoff. Run with Python 3.12 from the verified inventory folder.
This launcher reads only the approved plan, not an entire intake or company profile.
"""
import argparse
import base64
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import uuid
from zipfile import ZipFile, ZIP_DEFLATED

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from native_publish import publish_new
VERSION='3.0.0'
EDITION=json.loads((HERE/'collection.json').read_text(encoding='utf-8'))['edition']
SOURCES=re.compile(r'(B(?:0[1-9]|1[0-5])|S0[1-6])(?:-[2-9]|-[1-9]\d)?')
MEMBERS=('inventory.jsonl','folders.jsonl','spec.json','profile.json','Format overview.json')
SPECIFIC={
 'general':'Which related records, messages or attachments were omitted by the export?',
 'cad':'Does the selection include source designs, drawings, exported copies or a mix?',
 'lab':'Which approved record classes and documentation are in this de-identified export?',
 'gaming':'Which builds and session records are present, including failed or incomplete sessions?'
}
class Invalid(ValueError):
    pass
def check(ok,message):
    if not ok:
        raise Invalid(message)
def read_request(encoded):
    check(re.fullmatch(r'[A-Za-z0-9_-]{20,8192}',encoded),'Use the complete request from the questionnaire.')
    raw=json.loads(base64.urlsafe_b64decode(encoded+'='*(-len(encoded)%4)))
    check(isinstance(raw,dict) and set(raw)=={'schema','archive','request','edition','roots','included'}
          and raw['schema']=='draems.scan-request/2' and raw['edition']==EDITION,
          'The questionnaire and scanner editions differ. Copy the current prompt.')
    for field in ('archive','request'):
        check(str(uuid.UUID(raw[field]))==raw[field],'Check the archive and request codes.')
    roots,inside=raw['roots'],raw['included']
    check(type(roots) is list and type(inside) is list and roots and len(roots)+len(inside)<=100,
          'Choose between 1 and 100 non-overlapping sources.')
    known=set()
    for entry in roots+inside:
        check(isinstance(entry,list) and len(entry)==2 and all(type(v) is str for v in entry),'Check the system list.')
        key,mode=entry
        check(SOURCES.fullmatch(key) and key not in known,'Use each system code once.')
        known.add(key)
    check(all(mode in ('full','part') for _,mode in roots) and all(parent in dict(roots) for _,parent in inside),
          'Check which scan contains each included source.')
    return raw

def mail(root,req):
    return root.split('-')[0]=='B01' or any(a.split('-')[0]=='B01' and b==root for a,b in req['included'])

def questions(req):
    # These are technical details of this particular export. Do not repeat
    # the organisation, history or rights questions already in the intake.
    return {'edition':EDITION,'before_access':[
        'Which approved local directory represents each system code, and where should the new result ZIP go?',
        'Are any mailboxes missing from your plan? If yes, add their providers and roles under Email in the questionnaire and generate a new request first.',
        'Are you authorised to review these directories and have you excluded protected health information and regulated payment card data?'
        +(' Confirm that this Bio selection is de-identified and approved.' if EDITION=='lab' else ''),
        'May the scanner read eligible contents locally for checksums and document counts, including temporary archive expansion?'],
        'per_system':{key:{
          'extent':'Does this folder cover the full eligible source or only part of it? Answer full or part.',
          'export':'How was this exact folder or export prepared? Include its cutoff date or limits, if known.',
          'contents':SPECIFIC[EDITION],
          **({'mail':'Which generic mailbox roles and providers are represented, and are attachments included? Omit addresses and names.'} if mail(key,req) else {})}
          for key,_ in req['roots']},
        'declaration_format':{'authorized':False,'excludedRegulated':False,'readApproved':False,
          **({'deidentified':False} if EDITION=='lab' else {}),
          'sources':{key:{'path':'','extent':'','export':'','contents':'',**({'mail':''} if mail(key,req) else {})} for key,_ in req['roots']}}}

def validate(req,data,target):
    q=questions(req)
    template=q['declaration_format']
    check(isinstance(data,dict) and set(data)==set(template) and all(data[k] is True for k in template if k!='sources'),
          'Obtain explicit permission and confirm exclusions before scanning.')
    records=data['sources']
    check(type(records) is dict and set(records)==set(template['sources']),'Match the requested system codes.')
    sources={}
    replies={}
    # Validate every answer before any stat or listing of a source.
    for key in template['sources']:
        row=records[key]
        check(type(row) is dict and set(row)==set(template['sources'][key]) and
              all(type(v) is str and v.strip() for v in row.values()),'Complete the technical answers for '+key+'.')
        check(row['extent'] in ('full','part'),'Choose full or part for '+key+'.')
        check(row['extent']==dict(req['roots'])[key],
              'The coverage differs from your questionnaire for '+key+'. Correct the selection or update the source plan before scanning.')
        answers={k:v.strip() for k,v in row.items() if k!='path'}
        for value in answers.values():
            check(len(value)<=720 and not re.search(r'[\0-\x1f\x7f]|(?:https?|file)://|[^\s]+@[^\s]+|(?:^|\s)(?:[/~\\]|[A-Za-z]:[\\/])|(?:\b(?:token|secret|password)\s*[:=])',value,re.I),
                  'Use a short description without names, paths, links or credentials for '+key+'.')
        check(Path(row['path']).is_absolute(),'Use an absolute local path for '+key+'.')
        sources[key]=Path(row['path'])
        replies[key]=answers
    check(target.is_absolute() and '..' not in target.parts and target.suffix.lower()=='.zip',
          'Choose a new ZIP in an existing local directory outside the selected folders.')
    import stat
    def no_links(path,label):
        # Reject the source itself and linked ancestors before dispatching.
        # Use only the approved source code in errors, never a private path.
        check('..' not in path.parts,'Select the '+label+' directly, without parent path components.')
        try:
            for part in reversed([path,*path.parents]):
                info=part.stat(follow_symlinks=False)
                check(stat.S_ISDIR(info.st_mode) and not getattr(info,'st_file_attributes',0)&0x400,
                      'Choose an actual directory for the '+label+', without aliases, junctions or symbolic links.')
            return path.resolve(strict=True)
        except FileNotFoundError:
            raise Invalid('The '+label+' does not exist. Check the location or reconnect the drive.') from None
        except NotADirectoryError:
            raise Invalid('The '+label+' must be a directory.') from None
        except PermissionError:
            raise Invalid('Access to the '+label+' was denied. Check folder permissions.') from None
        except OSError:
            raise Invalid('The '+label+' could not be opened. Check the location and drive.') from None
    out=no_links(target.parent,'output folder')
    check(not target.is_symlink() and not target.exists(),'Choose a new ZIP name in the output folder. An existing file cannot be replaced.')
    for k,value in list(sources.items()):
        r=no_links(value,'source folder for '+k)
        check(r!=Path(r.anchor) and not out.is_relative_to(r) and not HERE.is_relative_to(r)
              and not r.is_relative_to(HERE) and not out.is_relative_to(HERE),
              'Keep the scanner and output folder separate from the files. Check '+k+'.')
        sources[k]=r
    for i,r in enumerate(sources.values()):
        for other in list(sources.values())[:i]:
            check(not r.is_relative_to(other) and not other.is_relative_to(r)
                  and not r.samefile(other),'Two selections overlap. Declare the nested source as included in its parent.')
    return sources,replies

def clean_bytes(value):
    return (json.dumps(value,ensure_ascii=True,sort_keys=True,indent=2)+'\n').encode()

def measure(source,target,handoff,allow_lookup,binding):
    """Run one reader. Never export the temporary table of on-disk digests."""
    import multiprocessing
    import sqlite3
    import signal
    from contextlib import closing
    multiprocessing.freeze_support()
    sys.path.insert(0,str(HERE))
    import engine
    sys.addaudithook(engine.offline_guard)
    signal.signal(signal.SIGTERM,engine.stop)
    def aggregate(pairs,entries):
        from native_book import describe
        # A local, short-lived index joins checked contents. Only aggregate
        # counts and bytes by source, safe extension and category leave it.
        stored=0
        buckets={}
        code=target.stem
        with closing(sqlite3.connect(handoff)) as db,db:
            db.execute('CREATE TABLE IF NOT EXISTS hashes(d BLOB PRIMARY KEY, size INTEGER, first_source TEXT, first_type TEXT, last_source TEXT, n INTEGER) WITHOUT ROWID')
            db.execute('CREATE TABLE IF NOT EXISTS allocation(source TEXT, ext TEXT, category TEXT, treatment TEXT, earlier TEXT, earlier_type TEXT, files INTEGER, amount INTEGER)')
            for entry,(digest,size) in zip(entries,pairs,strict=True):
                ext,category,_=describe(entry)
                prior=original=''
                if not digest:
                    treatment='unchecked'
                else:
                    stored+=size
                    key=bytes.fromhex(digest)
                    old=db.execute('SELECT size,first_source,first_type,last_source FROM hashes WHERE d=?',(key,)).fetchone()
                    if old is None:
                        treatment='distinct'
                        db.execute('INSERT INTO hashes VALUES(?,?,?,?,?,1)',(key,size,code,ext,code))
                    else:
                        check(old[0]==size,'A checked size changed. Please rescan.')
                        if old[3]==code:
                            treatment='within'
                        else:
                            treatment='across'
                            prior,original=old[1:3]
                        db.execute('UPDATE hashes SET last_source=?,n=n+1 WHERE d=?',(code,key))
                group=buckets.setdefault((code,ext,category,treatment,prior,original),[0,0])
                group[0]+=1
                group[1]+=size
            db.executemany('INSERT INTO allocation VALUES(?,?,?,?,?,?,?,?)',((*k,*v) for k,v in sorted(buckets.items())))
            db.execute('CREATE TABLE IF NOT EXISTS contributions(source TEXT PRIMARY KEY, checked_bytes INTEGER) WITHOUT ROWID')
            db.execute('INSERT INTO contributions VALUES(?,?)',(target.stem,stored))
        # Only the opted-in, local guided window can request these names.
        # This pipe is private to the launcher. No names go in an export or log.
        if allow_lookup:
            for i in range(0,len(entries),300):
                engine.emit('ownerLookup',rows=[None if e.credential else e.rel for e in entries[i:i+300]])
    engine.run(source,target,2,False,aggregate,binding=binding)

def global_counts(path,files,size,within):
    import sqlite3
    from contextlib import closing
    with closing(sqlite3.connect(path)) as db:
        distinct,unique_bytes,hashed,checked_bytes=db.execute(
            'SELECT COUNT(*),COALESCE(SUM(size),0),COALESCE(SUM(n),0),COALESCE(SUM(n*size),0) FROM hashes').fetchone()
        amounts={key:{'distinct':0,'distinct_bytes':0,'checked_bytes':value}
                 for key,value in db.execute('SELECT source,checked_bytes FROM contributions')}
        for key,n,value in db.execute('SELECT first_source,COUNT(*),SUM(size) FROM hashes GROUP BY first_source'):
            amounts[key].update(distinct=n,distinct_bytes=value)
        rows=db.execute('SELECT source,ext,category,treatment,earlier,earlier_type,files,amount FROM allocation ORDER BY rowid').fetchall()
        check(sum(r[6] for r in rows)==files and sum(r[7] for r in rows)==size and
              sum(r[6] for r in rows if r[3]=='distinct')==distinct and
              sum(r[7] for r in rows if r[3]=='distinct')==unique_bytes and
              sum(r[6] for r in rows if r[3]=='within')==within,
              'Content allocation differs from the measured totals. No result was saved.')
    check(distinct<=hashed<=files and unique_bytes<=checked_bytes<=size and within<=hashed-distinct,
          'The combined content counts did not reconcile. Please rescan.')
    return {'files':files,'bytes':size,'hashed':hashed,'checked_bytes':checked_bytes,
            'distinct':distinct,'distinct_bytes':unique_bytes,'unchecked':files-hashed,
            'within_copies':within,'across_copies':hashed-distinct-within},amounts,rows
def package(req,sources,replies,output,notify=None,stop=None,review=None,lookup=None):
    # All source processing happens in a separate, isolated reader process.
    # No names or file digests are relayed through the progress log.
    run_id=str(uuid.uuid4())
    reviewed={}
    manifest={'schema':'draems.return/3','run':run_id,'version':VERSION,'plan':req,
              'created':datetime.now(timezone.utc).isoformat(timespec='seconds'),'parts':{}}
    with tempfile.TemporaryDirectory(prefix='.draems-build-',dir=output.parent) as temp, \
            tempfile.TemporaryDirectory(prefix='draems-local-') as scratch:
        index=Path(scratch).resolve()/'combined.sqlite'
        files=size=within=0
        tmp=Path(temp)
        result=tmp/'result.zip'
        with ZipFile(result,'x',ZIP_DEFLATED,compresslevel=5) as z:
            def add(name,data):
                z.writestr(name,data)
                manifest['parts'][name]={'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}
            add('answers.json',clean_bytes({'schema':'draems.follow-up/2','sources':replies}))
            for code,source in sources.items():
                check(not stop or not stop.is_set(),'Cancelled. No partial ZIP was saved.')
                target=tmp/(code+'.zip')
                if not notify:
                    print('Checking '+code,flush=True)
                binding='/'.join([run_id,req['archive'],req['request'],EDITION,code,manifest['parts']['answers.json']['sha256']])
                worker=subprocess.Popen([sys.executable,'-I','-B',str(HERE/'scanner.py'),'--measure-local',str(source),str(target),str(index),
                                         'window' if lookup else 'no-lookup',binding],
                    stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,stdin=subprocess.DEVNULL,encoding='utf-8',cwd=HERE)
                last={}
                try:
                    for line in worker.stdout:
                        event=json.loads(line)
                        if event['phase']=='ownerLookup':
                            if lookup:
                                lookup(code,event['rows'])
                            continue
                        if event['phase'] in ('listing','reading','verifying','records','ready'):
                            progress={'source':code,**{k:v for k,v in event.items() if k in ('phase','files','bytes','done','incomplete','unchecked')}}
                            if notify:
                                notify(progress)
                            else:
                                print(json.dumps(progress),flush=True)
                        if stop and stop.is_set():
                            raise Invalid('Cancelled. No partial ZIP was saved.')
                        last=event
                    status=worker.wait()
                finally:
                    if worker.poll() is None:
                        worker.terminate()
                        worker.wait()
                check(status==0 and last.get('phase')=='ready',
                      code+' could not be measured. Check permissions, free space and the chosen folder. No incomplete bundle was saved.')
                with ZipFile(target) as batch:
                    check(tuple(batch.namelist())==MEMBERS,'The scanner did not return every report.')
                    summary=json.loads(batch.read(MEMBERS[-1]))
                    files+=summary['totals']['held_files']
                    size+=summary['totals']['held_bytes']
                    within+=summary['on_disk_checks']['copies']
                    c=summary['coverage']
                    years=[r['year'] for r in summary['by_year'] if str(r['year']).isdigit()]
                    reviewed[code]={'files':summary['totals']['held_files'],'bytes':summary['totals']['held_bytes'],
                                    'from':min(years) if years else None,'to':max(years) if years else None,
                                    'gaps':bool(c['status']=='Incomplete listing' or c['unhashed'] or c['excluded_hidden']
                                                or c['links'] or c['excluded_folders'] or c['skipped_archives']
                                                or c['excluded_members'] or c['partial_archives'] or c['unchecked_members'])}
                    for name in MEMBERS:
                        key=code+'/'+name
                        if name.endswith('.jsonl'):
                            # Bound the working set, including for large collections.
                            digest=hashlib.sha256()
                            payload_size=0
                            with batch.open(name) as part, z.open(key,'w') as stream:
                                for block in iter(lambda:part.read(1024*1024),b''):
                                    digest.update(block)
                                    payload_size+=len(block)
                                    stream.write(block)
                            manifest['parts'][key]={'bytes':payload_size,'sha256':digest.hexdigest()}
                        else:
                            add(key,batch.read(name))
                target.unlink()
            manifest['on_disk'],manifest['contributions'],groups=global_counts(index,files,size,within)
            add('content.json',clean_bytes({'schema':'draems.content/1',
                'columns':['source','extension','category','treatment','first_source','first_extension','files','bytes'],
                'rows':groups}))
            z.writestr('manifest.json',clean_bytes(manifest))
        # Refuse oversize archives before offering a ZIP the questionnaire cannot read.
        with ZipFile(result) as checked:
            mib=1024**2
            limit='The selection exceeds the questionnaire limit. Split it into smaller assessments.'
            check(size<=9007199254740991,limit)
            check(result.stat().st_size<=512*mib,limit)
            check(sum(x.file_size for x in checked.infolist())<=650*mib,limit)
            for x in checked.infolist():
                cap=1 if x.filename=='manifest.json' else 384 if x.filename.endswith('.jsonl') else 24
                check(x.file_size<=cap*mib,limit)
            check(not checked.testzip(),'The ZIP could not be verified.')
        if review:
            check(review(reviewed),'Selection discarded. Choose the correct folders and scan again.')
        check(not stop or not stop.is_set(),'Cancelled. No partial ZIP was saved.')
        publish_new(result,output)
    print('Draems report ready. In step 3 of the same questionnaire, select the original ZIP saved by the scanner. Do not unzip or re-compress it.')

def main():
    os.umask(0o077)
    cli=argparse.ArgumentParser(description='Draems Inventory '+VERSION+' / '+EDITION)
    cli.add_argument('--request',required=True)
    cli.add_argument('--questions',action='store_true')
    cli.add_argument('--start',action='store_true',help='Open the guided form on this computer.')
    cli.add_argument('--no-browser',action='store_true',help='Print the local address instead of launching a browser.')
    cli.add_argument('--answers',type=Path)
    cli.add_argument('--output',type=Path)
    args=cli.parse_args()
    try:
        req=read_request(args.request)
        if args.start:
            sys.path.insert(0,str(HERE))
            from guided import serve
            return serve(req,questions(req),validate,package,Invalid,args.no_browser)
        if args.questions:
            print(clean_bytes(questions(req)).decode())
            return 0
        check(args.answers and args.output,'Use --questions first, then supply approved --answers and --output.')
        check(args.answers.is_file() and args.answers.stat().st_size<=512000,'Use the small local answer file.')
        answers=json.loads(args.answers.read_text(encoding='utf-8-sig'))
        sources,replies=validate(req,answers,args.output)
        package(req,sources,replies,args.output)
        return 0
    except Invalid as exc:
        print(str(exc),file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        print('Cancelled. No partial ZIP was published.',file=sys.stderr)
        return 3
    except (OSError,ValueError,TypeError,KeyError,AttributeError,RuntimeError,subprocess.SubprocessError):
        print('The request or selection could not be processed. Check your current prompt, approved folders and new output location.',file=sys.stderr)
        return 2

if __name__=='__main__':
    # Private worker dispatch. The parent creates and owns both output paths.
    if len(sys.argv)==7 and sys.argv[1]=='--measure-local':
        os.umask(0o077)
        source,target,index=map(Path,sys.argv[2:5])
        if (not target.parent.name.startswith('.draems-build-') or index.name!='combined.sqlite'
                or not index.parent.name.startswith('draems-local-') or index.is_symlink()):
            sys.exit(2)
        measure(source,target,index,sys.argv[5]=='window' and not sys.stdout.isatty(),sys.argv[6])
    else:
        sys.exit(main())
