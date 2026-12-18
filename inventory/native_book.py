"""Write private inventory records or a standalone workbook from one scan. Never re-read input files."""
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
import json
import re
import unicodedata
import sys
import zipfile

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from spec_taxonomy import raw_extension

HERE=Path(getattr(sys,'_MEIPASS',Path(__file__).parent))
LABELS=json.loads((HERE/'registry.json').read_bytes())
MAX_ROWS=1048575
GIB=1 << 30


def require(condition):
    if not condition:
        raise ValueError('Different native report totals. No export was published.')


def describe(entry):
    if entry.credential:
        return 'Other','Protected file',''
    name=entry.name.lower()
    key=raw_extension(name)
    if getattr(entry,'inferred_mbox',False):
        return 'mbox (no suffix)','Email',''
    if key=='olm':
        return key,'Email',''
    if name=='dockerfile' and name in LABELS:
        key=name
    elif name.count('.')>=2 and name.rsplit('.',2)[-2]+'.'+name.rsplit('.',1)[-1] in LABELS:
        key='.'.join(name.rsplit('.',2)[-2:])
    if not key:
        key='No suffix'
    elif key not in LABELS:
        key='Other'
    label=LABELS[key]
    if name.startswith('~$') or name.endswith('~'):
        return key,'Lock / temp files (~$)',''
    return key,label['category'],label['role']


def modified(entry):
    if entry.mtime_ns<=0 or entry.credential:
        return None
    try:
        dt=datetime.fromtimestamp(entry.mtime_ns//1_000_000_000,timezone.utc).replace(tzinfo=None)
        return dt if dt.year>=1900 else dt.strftime('%Y-%m-%d %H:%M:%S')
    except (OSError,ValueError,OverflowError):
        return None


# Explicitly marked codes only. The matched strings never enter a report.
# A folder level, a date or an arbitrary part number is not a project ID.
PROJECT=re.compile(r'(?<![a-z0-9])(?:project|job|prj|proje|proyecto|projet|auftrag)'
                   r'(?:[ _-]+(?:no|code|id|nr))?[ _#:.=-]*([a-z]{0,5}[-_]?\d{3,12})'
                   r'(?![a-z0-9])',re.ASCII | re.IGNORECASE)


def project_codes(value):
    return {match.group(1).lower().replace('_','-') for match in PROJECT.finditer(value)}


def identity(i, width=6):
    return 'F'+str(i).zfill(width)


def data_group():
    return [0,0,0,0]


def rollup(group, size, role):
    group[0]+=1
    group[1]+=size
    group[2]+=role=='model'
    group[3]+=role=='drawing'


def metrics(group):
    return [group[0],group[1]/GIB,group[2],group[3]]


def read_checks(connection,entries,on_issue,mail=None):
    # Read the completed results before the native engine closes its temporary database.
    records,groups={},{}
    mail_facts={}
    for identifier,size,body in connection.execute('SELECT id,size,result FROM files'):
        data=json.loads(body)
        records[identifier]=(size,data.get('status','ok'),data.get('sha'))
        if mail is not None and (data.get('mail') or data.get('mbox') or data.get('inferred_mbox')):
            box=data.get('mbox') or {}
            mail_facts[identifier]=(bool(data.get('inferred_mbox')),box.get('count',0),
                                     bool(data.get('mail')),box.get('cut',0)+box.get('partial',0))
    require(len(records)==len(entries))
    rows=[]
    counts=Counter()
    for i,entry in enumerate(entries,1):
        size,state,digest=records.pop(entry.id)
        require(size==entry.size)
        if mail is not None and not entry.credential:
            inferred,n,loose,partial=mail_facts.pop(entry.id,(False,0,False,0))
            entry.inferred_mbox=inferred
            ext='mbox' if inferred else raw_extension(entry.name)
            if ext in ('eml','mbox'):
                row=mail['implicit_mbox' if inferred else ext]
                row['files']+=1
                count=int(loose) if ext=='eml' else n
                row['messages']+=count
                row['partial']+=partial
                if not count or state!='ok' or not digest:
                    row['unread']+=1
            elif ext in ('pst','ost','olm','emlx','msg','mbx','nsf'):
                mail['unparsed'][ext]=mail['unparsed'].get(ext,0)+1
        if entry.credential or entry.offline:
            require(not digest and state in ('protected','offline'))
        if digest:
            require(len(digest)==64 and len(bytes.fromhex(digest))==32)
            rep,expected=groups.setdefault(digest,(i,size))
            require(size==expected)
            counts[rep]+=1
        else:
            rep=None
            if state not in ('protected','offline'):
                on_issue('File not checked',entry.rel)
        rows.append((state,rep))
    require(not records)
    statuses={'changed':'Changed during scan','offline':'Online only','protected':'Protected name',
              'io_error':'Read failed','timeout':'Time limit','crashed':'Parser stopped','error':'Read failed'}
    width=max(6,len(str(len(entries))))
    def lines():
        for i,(state,rep) in enumerate(rows,1):
            if rep is None:
                yield [identity(i,width),statuses.get(state,'Unchecked'),None,'Unchecked']
                continue
            group='Exact copy' if i!=rep else 'Representative' if counts[rep]>1 else 'Only occurrence'
            status='SHA-256 computed' if state=='ok' else 'SHA-256 computed, analysis limited'
            yield [identity(i,width),status,identity(rep,width),group]
    return lines,{'hashed':sum(counts.values()),'unique':len(counts),'unchecked':len(entries)-sum(counts.values()),
                  'copies':sum(counts.values())-len(counts)}


class Writer:
    ink='111416'
    rule='C4C8CB'
    def __init__(self):
        self.book=Workbook(write_only=True)
        self.book.properties.creator='Draems'
        self.book.properties.lastModifiedBy='Draems'
        self.book.properties.title='Local file inventory'
        self.styles={}
        self.divider=Border(bottom=Side(style='thin',color=self.rule))
        for name,color,fill,bold,size in [('title',self.ink,'FFFFFF',True,17),('head',self.ink,'F1F2F3',True,10),
                                          ('sub',self.ink,'F1F2F3',True,10),('note','4F555A','FFFFFF',False,10)]:
            self.styles[name]=(Font(name='Arial',size=size,bold=bold,color=color),
                               PatternFill('solid',fgColor=fill))
        self.align=Alignment(vertical='center',wrap_text=True)

    def sheet(self,title,widths,freeze='A2'):
        ws=self.book.create_sheet(title)
        ws.sheet_view.showGridLines=False
        ws.sheet_properties.pageSetUpPr.fitToPage=True
        ws.sheet_properties.tabColor=self.rule
        ws.sheet_format.defaultRowHeight=17
        ws.print_title_rows="1:1" if title!="Summary" else None
        ws.page_setup.orientation='landscape'
        ws.page_setup.fitToWidth=1
        ws.page_setup.fitToHeight=0
        ws.freeze_panes=freeze
        for i,width in enumerate(widths,1):
            ws.column_dimensions[get_column_letter(i)].width=width
        return ws

    def add(self,ws,values,style=None,gib=-1,date=-1,wrap=False):
        result=[]
        for i,value in enumerate(values):
            if value is None:
                result.append(None)
                continue
            # The only strings permitted here are generated IDs, registry
            # labels, worksheet text and dates. Never emit cell formulas.
            if isinstance(value,str):
                if (re.match(r'^[ \u00a0\ufeff\u200b]*[=+\-@\t\r\n]',value)
                        and not re.fullmatch(r'[+-]?(?:\d+(?:\.\d*)?|\.\d+)',value)):
                    value="'"+value
                require(len(value)<=32767)
            if not style and i not in (gib,date) and not wrap and isinstance(value,str):
                result.append(value)
                continue
            cell=WriteOnlyCell(ws,value)
            if style:
                cell.font,cell.fill=self.styles[style]
                cell.border=self.divider
            if wrap or style:
                cell.alignment=self.align
            if isinstance(value,datetime):
                cell.number_format='yyyy-mm-dd hh:mm:ss'
            elif isinstance(value,(int,float)):
                if i==gib:
                    cell.number_format='#,##0.000' if value>=0.001 else '0.000000000' if value else '0'
                elif isinstance(value,int) and value>=10**15:
                    # Excel's numeric engine retains only 15 significant digits.
                    cell.value=str(value)
                    cell.number_format='@'
                    cell.alignment=Alignment(horizontal='right')
                else:
                    cell.number_format='#,##0'
            result.append(cell)
        ws.append(result)

    def table(self,title,header,rows,widths,gib=-1,date=-1,notes=False):
        ws=None
        def close(n):
            ws.auto_filter.ref='A1:'+get_column_letter(len(header))+str(n+1)
        n=0
        page=1
        for values in rows:
            if ws is None or n>=MAX_ROWS:
                if ws is not None:
                    close(n)
                    page+=1
                ws=self.sheet(title if page==1 else title+' '+str(page),widths,'B2')
                ws.row_dimensions[1].height=30
                self.add(ws,header,'head')
                n=0
            n+=1
            if notes:
                ws.row_dimensions[n+1].height=33
            self.add(ws,values,gib=gib,date=date,wrap=notes)
        if ws is None:
            ws=self.sheet(title,widths,'B2')
            ws.row_dimensions[1].height=30
            self.add(ws,header,'head')
        close(n)


def formats_for(spec,observed):
    total=spec['totals']
    require(len(observed)==len(spec['all_formats']))
    out=[]
    for row in spec['all_formats']:
        key=row['ext'],row['category']
        require(key in observed)
        n,size,inside,expanded,distinct,hashed=observed[key]
        require((n+inside,size+expanded,inside)==(row['files'],row['bytes'],row['archive_files']))
        out.append(dict(format=key[0],group=key[1],held_files=n,held_bytes=size,
                        archive_files=inside,archive_bytes=expanded,unique=len(distinct)))
    require(sum(v[5] for v in observed.values())==total['hashed_files'])
    require(len(set().union(*(v[4] for v in observed.values())))==total['unique_contents'])
    for k in ('held_files','held_bytes'):
        require(sum(x[k] for x in out)==total[k])
    require(total['held_files']+sum(x['archive_files'] for x in out)==total['files'])
    require(total['held_bytes']+sum(x['archive_bytes'] for x in out)==total['bytes'])
    return out


def write_inventory(path, listing, overview, checks, emit, binding=None):
    entries=listing.entries
    total=overview['totals']
    coverage=overview['coverage']
    content=overview['on_disk_checks']
    width=max(6,len(str(len(entries))))
    by_folder=defaultdict(data_group)
    years,categories,types=defaultdict(data_group),defaultdict(data_group),defaultdict(data_group)
    names,model_names=set(),set()
    codes=defaultdict(set)
    empty_files=0
    unknown_types={}
    unknown_by_file={}
    name_data=overview.get('mode')!='metadata-replay'
    root_files=data_group()
    items=[]
    for i,entry in enumerate(entries,1):
        key,category,role=describe(entry)
        dt=modified(entry)
        parent=entry.rel.rpartition('/')[0]
        if entry.size==0:
            empty_files+=1
        if key=='Other' and not entry.credential:
            unknown=raw_extension(entry.name)
            if unknown:
                unknown_by_file[i]=unknown_types.setdefault(unknown,'Type '+str(len(unknown_types)+1).zfill(4))
        require(parent in listing.folders)
        items.append((identity(i,width),parent,key,category,entry.size,dt,role))
        year=str(dt)[:4] if dt and (not name_data or str(dt)[:4]<=overview['as_of'][:4]) else 'Unknown'
        for g in (by_folder[parent],years[year],categories[category],types[key]):
            rollup(g,entry.size,role)
        if not parent:
            rollup(root_files,entry.size,role)
        if not entry.credential and name_data:
            for code in project_codes(entry.rel):
                codes[code].add(role)
            name_size=unicodedata.normalize('NFC',entry.name).casefold(),entry.size
            names.add(name_size)
            if role=='model':
                model_names.add(name_size)
    # Each child contributes once to its parent, deepest first.
    direct={p:tuple(by_folder[p][:2]) for p in listing.folders}
    require(sum(v[0] for v in direct.values())==len(entries))
    children=defaultdict(list)
    for folder in sorted((p for p in listing.folders if p),key=lambda p:(-p.count('/'),p)):
        parent=folder.rpartition('/')[0]
        require(parent in listing.folders)
        children[parent].append(folder)
        for k,value in enumerate(by_folder[folder]):
            by_folder[parent][k]+=value
    root=by_folder['']
    require((root[0],root[1])==(total['held_files'],total['held_bytes']))
    require(sum(x[0] for x in years.values())==root[0] and sum(x[1] for x in years.values())==root[1])
    require(sum(bool(r[-1]) for r in items)==root[2]+root[3])
    require(content['unique']+content['copies']+content['unchecked']==root[0])
    ids={'':'(root)'}
    ordered=[]
    stack=['']
    while stack:
        folder=stack.pop()
        ordered.append(folder)
        subs=sorted(children[folder],key=lambda p:(-by_folder[p][0],p))
        for j,sub in enumerate(subs,1):
            label=ids[folder]+'/'+str(j).zfill(4) if folder else 'Folder '+str(j).zfill(3)
            ids[sub]=label if len(label)<=84 else 'Directory '+str(len(ids)).zfill(8)
        stack.extend(reversed(subs))
    require(len(ids)==len(listing.folders))
    # A missing listing is an unknown quantity. Zero is reserved for folders
    # that were actually listed. Expose lower bounds for affected ancestors.
    denied_paths={p for p,state in listing.folders.items() if state in ('Access denied','Online only')}
    unavailable_labels={ids[p] for p in denied_paths}
    lower_bounds=set()
    for path_key,state in listing.folders.items():
        if state not in ('Listed','Empty'):
            while path_key:
                path_key=path_key.rpartition('/')[0]
                lower_bounds.add(path_key)
    def folder_rows():
        for f in ordered:
            state=listing.folders[f]
            unavailable=f in denied_paths
            if f in lower_bounds and state=='Listed':
                state='Incomplete below'
            values=['Unknown']*4 if unavailable else metrics(by_folder[f])
            own=['Unknown']*2 if unavailable else direct[f]
            yield [ids[f],1+f.count('/') if f else 0,*values,state,*own,ids[f.rpartition('/')[0]] if f else None]
    overview['design']={'models':root[2],'drawings':root[3],'by_extension':True}
    overview['folders']={'subfolders':len(ids)-1,'empty':sum(x=='Empty' for x in listing.folders.values())}
    overview['modification_year_groups']=len(years)
    overview['name_estimates']={'name_size':len(names) if name_data else None,
                                 'model_name_size':len(model_names) if name_data else None,
                                 'codes':len(codes) if name_data else None,
                                 'with_models':sum('model' in x for x in codes.values()) if name_data else None,
                                 'with_both':sum({'model','drawing'}<=x for x in codes.values()) if name_data else None}
    overview['zero_bytes']=empty_files
    overview['unregistered_types']=len(unknown_types)
    overview['by_category']=[dict(name=k,files=v[0],bytes=v[1],models=v[2],drawings=v[3])
                             for k,v in sorted(categories.items(),key=lambda x:(-x[1][0],x[0]))]
    overview['by_year']=[dict(year=k,files=v[0],bytes=v[1],models=v[2],drawings=v[3]) for k,v in sorted(years.items())]
    require(sum(v[0] for v in categories.values())==root[0] and sum(v[1] for v in categories.values())==root[1])
    # Assessment 3 sends typed, path-free records to the browser. The older
    # standalone desktop tool still uses the workbook writer below.
    if binding is not None:
        emit('records',files=root[0],bytes=root[1],folders=len(ids),models=root[2],drawings=root[3])
        def line(stream,row):
            stream.write(json.dumps(row,ensure_ascii=False,allow_nan=False,separators=(',',':'))+'\n')
        with path.open('x',encoding='utf-8',newline='\n') as stream:
            line(stream,['draems.inventory/1',binding,
                         ['id','folder','extension','category','role','bytes','modified_utc',
                          'check','group','treatment','unknown_type']])
            for i,(item,check) in enumerate(zip(items,checks(),strict=True),1):
                fid,parent,key,category,size,dt,role=item
                require(check[0]==fid and 0<=size<=9007199254740991)
                stamp=dt.isoformat(timespec='seconds')+'Z' if dt else None
                line(stream,[fid,ids[parent],key,category,role,size,stamp,*check[1:],unknown_by_file.get(i)])
        with path.with_name('folders.jsonl').open('x',encoding='utf-8',newline='\n') as stream:
            line(stream,['draems.folders/1',binding,
                         ['id','parent','depth','listing','direct_files','direct_bytes',
                          'files','bytes','models','drawings']])
            for f in ordered:
                state=listing.folders[f]
                if f in lower_bounds and state=='Listed':
                    state='Incomplete below'
                nums=[None]*6 if f in denied_paths else [*direct[f],*by_folder[f]]
                line(stream,[ids[f],ids[f.rpartition('/')[0]] if f else None,
                             f.count('/')+1 if f else 0,state,*nums])
        return [dict(suffix=k,files=v[0],bytes=v[1]) for k,v in sorted(types.items())]
    emit('workbook',files=root[0],bytes=root[1],folders=len(ids),models=root[2],drawings=root[3])
    def file_rows(only_design):
        for fid,parent,key,category,size,dt,role in items:
            if not only_design or role:
                yield [fid,ids[parent.partition('/')[0]] if parent else '(files in root folder)',ids[parent],key,category,size,dt]
    groups=['Files','Size (GiB)','3D files','Drawings']
    top=[(ids[k],by_folder[k]) for k in children['']]
    if root_files[0]:
        top.append(('(files in root folder)',root_files))
    book=Writer()
    summary=book.sheet('Summary',[57,24,22,18,18],'B4')
    summary.row_dimensions[1].height=34
    summary.row_dimensions[2].height=34
    summary.merged_cells.add('A1:E1')
    summary.merged_cells.add('A2:E2')
    book.add(summary,['Draems file inventory'],'title')
    note=coverage['status']+'  /  '+overview['as_of']+' UTC     ·     The provider ran the scan. Measurements are not authenticated.'
    book.add(summary,[note],'note')
    book.add(summary,['On disk','Value','','',''],'head')
    names_info=overview['name_estimates']
    summary_data=[
        ('Files',root[0]),('Subfolders encountered',len(ids)-1),('Total size (GiB)',root[1]/GIB),
        ('CAD and 3D model files',root[2]),('Engineering drawings including DWG and DXF',root[3]),
        ('Distinct name and size pairs (estimate)',names_info['name_size']),('Model name and size pairs (estimate)',names_info['model_name_size']),
        ('Distinct contents among checked files',content['unique']),('Duplicate copies among checked files',content['copies']),
        ('Files on disk without a checksum',content['unchecked']),('Bytes on disk',root[1]),
        ('Files inside archives',total['files']-root[0]),('Expanded bytes inside archives',total['bytes']-root[1]),
        ('Top-level folders with models and drawings',sum(bool(v[2] and v[3]) for k,v in top if k!='(files in root folder)')),
        ('Explicit project or job codes in paths',names_info['codes']),
        ('Codes associated with models',names_info['with_models']),('Codes with models and drawings',names_info['with_both']),
        ('Zero-byte files',empty_files),('Distinct unregistered suffixes',len(unknown_types))]
    for i,(k,v) in enumerate(summary_data):
        book.add(summary,[k,v if v is not None else 'Unavailable'],gib=1 if i==2 else -1)
    # Keep every top-level directory. Continue on a new summary tab if a
    # very wide tree reaches Excel's physical row limit.
    summary_rows=3+len(summary_data)
    if coverage.get('recheck'):
        check={k:'Unavailable' if v is None else v for k,v in coverage['recheck'].items()}
        count_rows=[
            ['Count basis','Files','Bytes','Subfolders',''],
            ['Data Card on disk',total['held_files'],total['held_bytes'],len(ids)-1],
            ['All Files worksheet',root[0],root[1],len(ids)-1],
            ['Workbook less Data Card on disk',root[0]-total['held_files'],root[1]-total['held_bytes']],
            ['Second directory listing',check['files'],check['bytes'],check['subfolders']],
            ['Archive members, separate',total['files']-root[0],total['bytes']-root[1]]]
        for j,line in enumerate(count_rows):
            book.add(summary,line,'sub' if not j else None)
        summary_rows+=len(count_rows)
    summary_page=1
    for title,rows in [('By category',categories.items()),('By extension',types.items()),('Top-level folders',top)]:
        for index,(k,v) in enumerate(sorted(rows,key=lambda x:(-x[1][0],x[0]))):
            if summary_rows+(2 if index==0 else 1)>MAX_ROWS+1:
                summary_page+=1
                summary=book.sheet('Summary '+str(summary_page),[58,24,22,18,18],'B2')
                summary_rows=0
            if index==0 or summary_rows==0:
                book.add(summary,[title,*groups],'sub')
                summary_rows+=1
            absent=title=='Top-level folders' and k in unavailable_labels
            book.add(summary,[k,*(['Unknown']*4 if absent else metrics(v))],gib=2)
            summary_rows+=1
    header=['File ID','Top-level folder','Folder ID','Ext','Category','Size (bytes)','Modified']
    widths=[16,29,53,22,40,22,24]
    book.table('3D Files',header,file_rows(True),widths,date=6)
    book.table('Folders',['Folder ID (recursive totals)','Depth',*groups,'Listing','Direct files','Direct bytes','Parent ID'],
               folder_rows(),
               [54,12,16,22,18,18,29,17,23,54],gib=3)
    book.table('All Files',header,file_rows(False),widths,date=6)
    book.table('By Year',['Last-modified year',*groups],([k,*metrics(v)] for k,v in sorted(years.items())),
               [26,16,22,18,18],gib=2)
    book.table('File formats',['Format','File group','On disk','Bytes on disk','Inside archives','Expanded bytes','Distinct contents'],
               ([f[k] for k in ('format','group','held_files','held_bytes','archive_files','archive_bytes','unique')]
                for f in overview['formats']),[35,80,16,22,21,22,22])
    a=overview['archive_checks']
    facts=[['On-disk files',root[0]],['On-disk bytes',root[1]],['Folder coverage',coverage['status']],
           ['Folders listed, including the root',coverage['listed_folders']],['Empty folders',overview['folders']['empty']],
           ['Denied folders',coverage['denied_folders']],['Other folder errors',coverage['listing_errors']],
           ['Unreadable entries',coverage['file_errors']],['Hidden entries excluded',coverage['excluded_hidden']],
           ['Protected folders excluded',coverage['excluded_folders']],['Links excluded',coverage['links']],
           ['Special files excluded',coverage['special_files']],['Protected files counted only',coverage['protected_metadata_only']],
           ['Online-only files counted only',coverage['offline']],['Files without a checksum',content['unchecked']],
           ['Disk files and members hashed',total['hashed_files']],['Distinct contents including members',total['unique_contents']],
           ['Archives opened',a['opened']],['Partial archives',a['partly_readable']],['Unopened archives',sum(a['not_opened'].values())],
           ['Members not extracted',a['members_not_extracted']],['Archive members without checksums',coverage.get('unchecked_members',0)],
           ['Entries changed on recheck',sum(coverage['changes'].values())],
           ['Reader','Draems Inventory 2.0. The File formats tab uses native categories.'],
           ['Selection','The operating system can hide entries. Denied folders have unknown contents. Totals reflect the original listing.'],
           ['Year basis','By Year uses modification time. Native specification years can include email dates.'],
           ['Files','Disk counts include unknown types and zero-byte files. Archive members are separate. Folder rows include descendants.'],
           ['3D Files','Models and drawings are identified by extension. Lock and backup names are kept in All Files.'],
           ['Name and size estimates','Case-insensitive. Protected names are excluded. Compare SHA-256 for exact copies.'],
           ['Content groups','A group ID refers to its first matching file. Unchecked files have no group. Format-level distinct counts can overlap.'],
           ['Project codes','Explicit project, PRJ or job labels with 3 to 12 digits. Counts are estimates. Unlabeled codes are omitted.'],
           ['Unregistered suffixes','Type IDs group unknown extensions without exposing the suffix. They are local to this workbook.'],
           ['Ambiguous names','PRT, ASM and OBJ have multiple uses. Model counts are estimates by extension, without geometry validation.'],
           ['Zero-byte files','All empty files share the same SHA-256. A match does not establish a duplicate design.'],
           ['Folder totals','Sum Direct files once. Recursive totals overlap. Incomplete below means the visible total is a lower bound.'],
           ['Dates','Years use UTC. Protected, unavailable and future timestamps have no assigned year.'],
           ['Privacy','IDs replace names and paths. File sizes, dates and folder structure can still identify a project.']]
    if coverage.get('recheck') and coverage['recheck']['files'] is None:
        facts.insert(3,['Second listing','Unavailable. The report retains the original listing and marks the inventory incomplete.'])
    if 'mail_counts' in overview:
        mail=overview['mail_counts']
        facts.append(['Message occurrences',mail['messages'] or 'Unavailable'])
        facts.append(['Mail basis','One parsed EML or one mbox message per occurrence. Includes repeats. No messages inside archives.'])
        if any(mail[k]['partial'] or mail[k]['unread'] for k in ('eml','mbox','implicit_mbox')):
            facts.append(['Mail coverage','Partial. Some files or messages could not be fully read.'])
        if mail['implicit_mbox']['files']:
            facts.append(['Mailboxes without a suffix',mail['implicit_mbox']['files']])
        if mail['unparsed']:
            facts.append(['Unparsed mail formats',', '.join(k.upper() for k in sorted(mail['unparsed']))+'. Each counts as one file. Messages inside are not counted.'])
    book.table('Scan checks',['Measurement','Result'],facts,[54,92],notes=True)
    def check_rows():
        n=0
        for n,row in enumerate(checks(),1):
            require(row[0]==identity(n,width))
            yield [*row,unknown_by_file.get(n),'Empty' if not entries[n-1].size else None]
        require(n==len(entries))
    book.table('File checks',['File ID','Content check','Content group ID','Within group','Unregistered type ID','Empty file'],
               check_rows(),[17,43,23,26,26,16])
    book.book.save(path)
    with zipfile.ZipFile(path) as workbook:
        require(workbook.testzip() is None)
    return [dict(suffix=k,files=v[0],bytes=v[1]) for k,v in sorted(types.items())]
