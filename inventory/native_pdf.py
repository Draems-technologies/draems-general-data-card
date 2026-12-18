"""The desktop Data Card. Native validations, typeset tables, no images or charts."""
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase.pdfmetrics import stringWidth, registerFont, getRegisteredFontNames
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

import report
import spec_report
import spec_taxonomy as T
from native_book import require

INK='#111416'
DIM='#4F555A'
LINE='#C4C8CB'
PALE='#F1F2F3'
W,H=A4
MARGIN=38
WIDTH=W-2*MARGIN
BOTTOM=H-62
BODY='InventoryRegular'
MEDIUM='InventorySemibold'
NUMBER='Mono'
CATS={
    T.DOCUMENTS:'Text documents',T.SCANNED:'Scanned documents',T.SPREADSHEETS:'Spreadsheets',
    T.PRESENTATIONS:'Presentations',T.CAD:'CAD and engineering',T.PHOTOS:'Images',T.AUDIO_VIDEO:'Audio and video',
    T.EMAIL:'Email and mailboxes',T.ESIGNED:'Signed documents',T.ARCHIVES:'Archives',T.STRUCTURED:'Structured data',
    T.CREDENTIALS:'Credentials and keys',T.SYSTEM:'System and temporary files',T.SOURCE:'Source code and web files',
    T.PROGRAMS:'Programs and installers',T.OTHER:'Other formats'
}


def value(x):
    if x is None:
        return 'Not measured'
    return format(x,',d') if isinstance(x,int) else str(x)


def wrap(text,font,size,width):
    """Wrap words without discarding text. Split a long format label if needed."""
    lines=[]
    line=''
    for word in text.split():
        trial=line+' '+word if line else word
        if stringWidth(trial,font,size)<=width:
            line=trial
            continue
        if line:
            lines.append(line)
        line=word
        while stringWidth(line,font,size)>width:
            n=len(line)-1
            while n and stringWidth(line[:n],font,size)>width:
                n-=1
            require(n>0)
            lines.append(line[:n])
            line=line[n:]
    return lines+[line] if line else lines


class DataCard:
    """Lay out before writing. Repeat table headings on any continuation page."""
    def __init__(self,stamp,header="DATA CARD",footer="Selected folder   /   Local inventory"):
        self.header=header
        self.footer=footer
        self.pages=[]
        self.outline=[]
        self.stamp=stamp
        for font,filename in [(BODY,'Regular.ttf'),(MEDIUM,'Semibold.ttf')]:
            if font not in getRegisteredFontNames():
                registerFont(TTFont(font,str(report.ASSETS/'fonts/Inventory'/filename)))
        self.title=''

    def text(self,x,y,label,font=BODY,size=9,color=INK,right=False):
        label=report._plain(str(label),font)
        width=stringWidth(label,font,size)
        x=x-width if right else x
        require(x>=MARGIN-0.01 and x+width<=W-MARGIN+0.01 and y<H-20)
        self.pages[-1].append(('text',x,H-y,label,font,size,color))

    def line(self,y,color=LINE,weight=0.45):
        self.pages[-1].append(('line',H-y,color,weight))

    def page(self,title,subtitle='',continued=False):
        self.title=title
        self.pages.append([])
        self.outline.append(title)
        self.text(MARGIN,37,'DRAEMS',MEDIUM,9)
        self.text(MARGIN+54,37,'/    '+self.header,MEDIUM,8,DIM)
        self.text(W-MARGIN,37,self.stamp,NUMBER,8,DIM,True)
        self.line(48,INK,.7)
        self.text(MARGIN,80,title+('   /   continued' if continued else ''),MEDIUM,18.5)
        self.y=90
        if subtitle:
            self.note(subtitle)
        self.y+=9

    def note(self,text):
        for row in wrap(text,BODY,8.35,WIDTH):
            self.text(MARGIN,self.y+8,row,BODY,8.35,DIM)
            self.y+=11.5

    def prepare_row(self,row,widths,align,header,small):
        cells=[]
        for j,(item,width) in enumerate(zip(row,widths,strict=True)):
            numeric=isinstance(item,int)
            size=7.65 if header else (7.95 if small else 8.5)
            font=MEDIUM if header else NUMBER if numeric else BODY
            if numeric:
                size-=.20
            label=value(item)
            if numeric or align[j]=='R':
                while size>7 and stringWidth(label,font,size)>width-12:
                    size-=.15
            lines=wrap(label,font,size,width-12)
            if numeric:
                require(len(lines)==1)
            cells.append((font,size,lines))
        nlines=max(len(c[-1]) for c in cells)
        return (16.1 if small else 19.3)+max(0,nlines-1)*11,cells

    def row(self,widths,align,prepared,header=False,total=False):
        height,cells=prepared
        if header:
            self.pages[-1].append(('fill',H-self.y-height,height))
        if total:
            self.line(self.y,INK,.52)
        x=MARGIN
        for width,(font,size,lines),direction in zip(widths,cells,align,strict=True):
            right=direction=='R'
            tx=x+width-6 if right else x+6
            ty=self.y+(height-11*(len(lines)-1))/2+size*.33
            for i,line in enumerate(lines):
                self.text(tx,ty+i*11,line,MEDIUM if total and font==BODY else font,size,INK,right)
            x+=width
        self.y+=height
        self.line(self.y)

    def table(self,title,header,rows,weights,align,foot='',small=False,total=False):
        rows=list(rows)
        if not rows:
            return
        widths=[WIDTH*n/sum(weights) for n in weights]
        require(len(header)==len(widths)==len(align))
        head=self.prepare_row(header,widths,align,True,small)
        body=[self.prepare_row(r,widths,align,False,small) for r in rows]
        notes=wrap(foot,BODY,8.35,WIDTH)
        reserve=(len(notes)*12+6) if notes else 0
        start=0
        while start<len(body):
            minimum=min(3,len(body)-start)
            need=25+head[0]+sum(h for h,_ in body[start:start+minimum])
            if start+minimum==len(body):
                need+=reserve
            remaining=sum(h for h,_ in body[start:])+25+head[0]+reserve
            if self.y+need>BOTTOM or (remaining<300 and self.y+remaining>BOTTOM):
                self.page(self.title,continued=True)
            self.text(MARGIN,self.y+12,title.upper()+('  /  CONTINUED' if start else ''),MEDIUM,9.2)
            self.y+=20
            self.row(widths,align,head,header=True)
            first=start
            while start<len(body):
                final=start==len(body)-1
                height=body[start][0]
                if self.y+height+(reserve if final else 0)>BOTTOM:
                    break
                if len(body)-start==2 and start>first and self.y+height+body[-1][0]+reserve>BOTTOM:
                    break
                self.row(widths,align,body[start],total=total and final)
                start+=1
            require(start>first)
            if start<len(body):
                self.page(self.title,continued=True)
        if notes:
            self.y+=5
            self.note(foot)
        self.y+=15 if small else 17

    def finish(self,target):
        output=Canvas(str(target),pagesize=A4,pageCompression=1)
        output.setTitle('Draems '+self.header.title())
        output.setCreator('Draems Inventory')
        output.setAuthor('Draems')
        output.setSubject(getattr(self,'subject','Selected folder inventory and data format specification'))
        output.setProducer('Draems')
        for n,page in enumerate(self.pages,1):
            output.bookmarkPage('page-'+str(n))
            output.addOutlineEntry(self.outline[n-1],'page-'+str(n))
            for kind,*params in page:
                if kind=='text':
                    x,y,label,font,size,color=params
                    output.setFillColor(HexColor(color))
                    output.setFont(font,size)
                    output.drawString(x,y,label)
                elif kind=='fill':
                    y,height=params
                    output.setFillColor(HexColor(PALE))
                    output.rect(MARGIN,y,WIDTH,height,fill=1,stroke=0)
                else:
                    y,color,line=params
                    output.setStrokeColor(HexColor(color))
                    output.setLineWidth(line)
                    output.line(MARGIN,y,W-MARGIN,y)
            output.setLineWidth(.55)
            output.setStrokeColor(HexColor(LINE))
            output.line(MARGIN,45,W-MARGIN,45)
            output.setFont(BODY,7.8)
            output.setFillColor(HexColor(DIM))
            output.drawString(MARGIN,28,self.footer)
            output.setFont(NUMBER,8)
            output.drawRightString(W-MARGIN,28,f'{n:02d} / {len(self.pages):02d}')
            output.showPage()
        output.save()
        return len(self.pages)


def first_page(doc,spec,profile,info):
    t=spec['totals']
    disk=info['on_disk_checks']
    cov=info['coverage']
    folders=info['folders']
    used=spec['methodology']
    changes=sum(cov['changes'].values())
    problems=cov['denied_folders']+cov['listing_errors']+cov['file_errors']+changes
    member_hashes=t['hashed_files']-disk['hashed']
    members=t['files']-t['held_files']
    member_bytes=t['bytes']-t['held_bytes']
    unchecked=members-member_hashes
    require(0<=unchecked<=members)
    if problems or not profile['scope']['enumeration_complete']:
        status='INCOMPLETE INVENTORY   /   Access problems or changes affected this selection. See the counts below.'
    elif any(cov.get(k) for k in ('excluded_hidden','excluded_folders','links','special_files')):
        status='LIMITED COVERAGE   /   Some entries were excluded. Review the counts and access limits below.'
    elif disk['unchecked'] or cov['partial_archives'] or cov['skipped_archives'] or cov.get('excluded_members') or unchecked:
        status='LIMITED CONTENT CHECKS   /   The visible listing was stable. Some contents could not be checked.'
    else:
        status='SELECTED FOLDER   /   No metadata changes were detected between the two listings.'
    doc.page('File inventory',status)
    doc.note('The provider ran the scan. Measurements are not authenticated.')
    if info.get('mail_counts'):
        mail=info['mail_counts']
        if mail['messages']:
            doc.note(f"EML and mbox files contain {mail['messages']:,} message occurrences, including repeats.")
        else:
            doc.note('Message totals are unavailable for this selection.')
        if any(mail[k]['partial'] or mail[k]['unread'] for k in ('eml','mbox','implicit_mbox')):
            doc.note('Partial reading. Some files or messages could not be fully read.')
        if mail['unparsed']:
            doc.note(', '.join(k.upper() for k in sorted(mail['unparsed']))+'. Each counts as one file. Messages inside are not counted.')
    doc.table('Selected files',['Location','Files','Bytes','Checked','Unchecked'],[
        ['On disk',t['held_files'],t['held_bytes'],disk['hashed'],disk['unchecked']],
        ['Inside archives',members,member_bytes,member_hashes,unchecked],
        ['Combined',t['files'],t['bytes'],t['hashed_files'],t['files']-t['hashed_files']]],
        [143,79,132,82,83],'LRRRR',
        'On-disk bytes measure file lengths. The combined row adds expanded archive members and does not measure storage.',total=True)
    doc.table('Content comparison',['Scope','SHA-256 checks','Distinct contents','Extra copies'],[
        ['Files on disk',disk['hashed'],disk['unique'],disk['copies']],
        ['Including archive members',t['hashed_files'],t['unique_contents'],t['hashed_files']-t['unique_contents']]],
        [194,108,116,101],'LRRR','Only successfully hashed files enter this comparison. Identical empty files share one checksum.')
    doc.table('Folder access',['Listing','Count','Interpretation'],[
        ['Subfolders encountered',folders['subfolders'],'Excludes the selected folder itself.'],
        ['Empty folders',folders['empty'],'No entries were visible.'],
        ['Denied folders',cov['denied_folders'],'The file count inside each denied folder is unknown.'],
        ['Other folder errors',cov['listing_errors'],'Includes offline and partially listed folders.'],
        ['Entries without metadata',cov['file_errors'],'Could not establish a file size or type.'],
        ['Changes on second listing',changes,'Added, missing or changed files and folder states.']],
        [162,78,279],'LRL')
    doc.table('Exclusions and limits',['Handling','Count','Handling','Count'],[
        ['Hidden entries excluded',cov['excluded_hidden'],'Protected folders excluded',cov['excluded_folders']],
        ['Links excluded',cov['links'],'Special files excluded',cov['special_files']],
        ['Protected files counted only',cov['protected_metadata_only'],'Online-only files counted only',cov['offline']],
        ['Read errors',used['unreadable_files'],'File time limits reached',used['time_limited_files']],
        ['Partly read archives',cov['partial_archives'],'Unopened archives',cov['skipped_archives']]],
        [183,75,186,75],'LRLR',
        'The operating system may hide entries. This report covers the selected folder. It cannot certify the entire device.')


def categories(doc,spec,info):
    t=spec['totals']
    arc=spec['methodology']['archives']
    limits=spec['methodology']['limits']
    rows=[]
    for r in sorted(spec['categories'],key=lambda x:(-x['bytes'],x['name'])):
        rows.append([CATS[r['name']],r['files']-r['archive_files'],r['bytes']-r['archive_bytes'],
                     r['archive_files'],r['archive_bytes']])
    rollup=[sum(r[i] for r in rows) for i in range(1,5)]
    require(rollup==[t['held_files'],t['held_bytes'],t['files']-t['held_files'],t['bytes']-t['held_bytes']])
    doc.page('File categories','Draems classification. Each file and archive member has one primary category.')
    doc.table('Category totals',['Category','On disk','Bytes on disk','Members','Member bytes'],rows+[['Total',*rollup]],
              [146,65,123,65,120],'LRRRR',
              'A container counts once on disk. Member columns measure the files listed inside archives, including nested archives.',
              small=True,total=True)
    doc.table('Archive inspection',['Measurement','Count','Measurement','Count'],[
        ['Opened',arc['opened'],'Partly read',arc['partly_readable']],
        ['Unopened',sum(arc['not_opened'].values()),'Time limits reached',arc['time_limited']],
        ['Members not extracted',arc['members_not_extracted'],'Hidden members excluded',arc['hidden_members']],
        ['Links excluded',arc['links_skipped'],'Unpaired volumes',arc['orphan_volumes']]],
        [184,74,187,74],'LRLR',
        f"Native expansion limits are {limits['max_archive_bytes']:,} bytes, a {limits['max_archive_ratio']:,}x ratio and {limits['max_depth']} levels. Partial archives are included in opened archives.",small=True)
    reasons=sorted(arc['not_opened'].items(),key=lambda x:(-x[1],x[0]))
    if reasons:
        table=[[k.partition(':')[0].upper(),k.partition(':')[2].capitalize(),v] for k,v in reasons[:5]]
        if reasons[5:]:
            table.append(['Other','Additional reasons in spec.json',sum(x[1] for x in reasons[5:])])
        doc.table('Unopened archives',['Type','Reason','Count'],table,[110,318,91],'LLR',small=True)
    else:
        doc.table('Identification',['Classification','Files','Basis'],[
            ['No suffix',sum(x['files'] for x in spec['draems']['desktop']['formats'] if x['suffix']=='No suffix'),
             'File names without a final extension.'],
            ['Zero bytes',info['zero_bytes'],'An empty file still counts as a file on disk.'],
            ['Protected names',info['coverage']['protected_metadata_only'],'Metadata only. No checksum or document parsing.']],
            [146,74,299],'LRL',small=True)


def format_table(doc,spec,info):
    formats=info['formats']
    if len(formats)>9 or doc.y+len(formats)*18>635:
        doc.page('File formats','Ranked by combined bytes. The File formats sheet lists every observed format and category pair.')
    rows=[]
    native_head=spec['formats']
    require([(r['ext'],r['category'],r['files'],r['bytes']) for r in native_head]==
            [(r['format'],r['group'],r['held_files']+r['archive_files'],r['held_bytes']+r['archive_bytes'])
             for r in formats[:len(native_head)]])
    for row in formats[:len(native_head)]:
        label={'(no extension)':'No suffix','(other / irregular extension)':'Other'}.get(row['format'],row['format'])
        rows.append([label,CATS[row['group']],row['held_files'],row['archive_files'],row['held_bytes']+row['archive_bytes']])
    rest=formats[len(native_head):]
    if rest:
        rows.append(['Remainder',f"{len(rest):,} additional "+('row' if len(rest)==1 else 'rows'),sum(x['held_files'] for x in rest),
                     sum(x['archive_files'] for x in rest),sum(x['held_bytes']+x['archive_bytes'] for x in rest)])
    t=spec['totals']
    doc.table('Format totals',['Format','Category','On disk','Members','Combined bytes'],
              rows+[['Total','',t['held_files'],t['files']-t['held_files'],t['bytes']]],
              [99,160,63,68,129],'LLRRR',
              'A suffix can occur in several categories. Unknown suffixes are grouped to keep private identifiers out of the report.',
              small=True,total=True)


def chronology(doc,spec,info):
    design=info['design']
    codes=info['name_estimates']
    t=spec['totals']
    have_design=design['models']+design['drawings']>0 or 'cad' in spec or 'drawings' in spec
    by_year=info['by_year']
    heading='Engineering and dates' if have_design else 'File dates and names'
    if doc.y>400 or len(by_year)>10:
        doc.page(heading,'Design counts use file names and metadata. The two date columns use separate definitions.')
    if have_design:
        signal=[[x['name'],x['models'],x['drawings'],x['bytes']] for x in info['by_category'] if x['models'] or x['drawings']]
        if signal:
            doc.table('Design files on disk',['Type','Models','Drawings','Bytes'],
                      signal+[['Total',design['models'],design['drawings'],sum(x[3] for x in signal)]],
                      [205,84,86,144],'LRRR',
                      'Extensions indicate possible design files. PRT, ASM and OBJ have multiple uses. These counts exclude lock files and do not verify geometry.',
                      small=True,total=True)
        if 'cad' in spec:
            c=spec['cad']
            doc.table('DWG and DXF occurrences',['On disk','Inside archives','In email','Total'],
                      [[c['file_archive'],c['archives'],c['mail'],c['total']]],[130,130,130,129],'RRRR',
                      'Counts include the native reader’s matches, even when a name suggests a lock file.',small=True)
        if 'drawings' in spec:
            d=spec['drawings']
            doc.table('Estimated drawing sheets',['Candidate files','Engineering','Schematics','Total sheets'],
                      [[d['files'],d['engineering'],d['schematics'],d['sheets']]],[130,130,130,129],'RRRR',
                      'The reader estimates sheets in documents and images. A file can contain multiple sheets.',small=True)
    estimates=[['Distinct name and size pairs',codes['name_size'],'Case-insensitive, excluding protected names.'],
               ['Labeled codes',codes['codes'],'Explicit project, PRJ or job labels with digits.']]
    if have_design:
        estimates+=[['Model name and size pairs',codes['model_name_size'],'An estimate of variety, without comparing content.'],
                    ['Codes with models',codes['with_models'],'At least one model associated with the code.'],
                    ['Codes with models and drawings',codes['with_both'],'Both file types associated with the same code.']]
    doc.table('Name-based estimates',['Measurement','Count','Basis'],estimates,[175,72,272],'LRL',small=True)
    native=spec.get('years',{})
    original={str(r['year']):r for r in native.get('rows',[])}
    if 'unreliable' in native:
        original['Unknown']=native['unreliable']
    excel={r['year']:r for r in by_year}
    data=[]
    for year in sorted(set(original)|set(excel)):
        a,b=original.get(year,{}),excel.get(year,{})
        data.append([year,a.get('files',0),a.get('bytes',0),a.get('messages',0),b.get('files',0),b.get('bytes',0)])
    # Preserve the full native time span without filling whole pages with
    # consecutive zero years. The JSON retains all individual native years.
    packed=[]
    first=last=None
    for row in data+[None]:
        if row and row[0].isdigit() and not any(row[1:]):
            first=first or row[0]
            last=row[0]
            continue
        if first:
            packed.append([first if first==last else first+'-'+last,0,0,0,0,0])
            first=last=None
        if row:
            packed.append(row)
    data=packed
    totals=[sum(row[k] for row in data) for k in range(1,6)]
    require(totals[-2:]==[t['held_files'],t['held_bytes']])
    doc.table('Year comparison',['Year','Report files','Report bytes','Messages','Excel files','Excel bytes'],
              data+[['Total',*totals]],[63,68,124,70,70,124],'LRRRRR',
              'Report years may use document or email dates. Excel uses UTC modification time and withholds protected dates. Unknown includes dates outside each method’s range.',
              small=True,total=True)


def profile_tables(doc,spec,profile):
    data=profile['extraction']
    metrics=profile['metrics']
    scope=profile['scope']
    limits=scope['limits']
    def m(key):
        return metrics[key]['value']
    if not data['attempted'] and not spec.get('languages') and not spec.get('mailboxes'):
        if doc.y>660:
            return
        doc.table('Document profile',['Measurement','Files','Basis'],[
                  ['Attempted',0,'No supported files entered the document sample.'],
                  ['On-disk files',spec['totals']['held_files'],'The inventory includes files outside the document sample.']],
                  [142,79,298],'LRL',
                  'File metadata does not establish licensing rights. Confirm the scope and permissions with the owner.')
        return
    doc.page('Document profile','The native reader samples supported documents by extension. These results describe the attempted sample.')
    doc.table('Sample coverage',['Measurement','Files','Basis'],[
        ['Attempted',data['attempted'],'Files selected for document analysis.'],
        ['Processed',data['succeeded'],'Successful document or table reads.'],
        ['Text extracted',m('files_with_extracted_text'),'At least one non-whitespace character.'],
        ['Extraction errors',data['errors'],'The reader could not process the sampled file.']],
        [142,79,298],'LRL')
    doc.table('Sample output',['Measurement','Result','Measurement','Result'],[
        ['Rows read',m('rows_processed'),'Rows in known totals',m('rows_known_total')],
        ['PDF pages read',m('pdf_pages_processed'),'Pages in known totals',m('pdf_pages_known_total')],
        ['PDF pages without text',m('pdf_no_text_pages'),'Unclassified PDFs',spec['methodology']['unchecked_pdfs']['files']],
        ['Characters retained',m('extracted_characters'),'Words retained',m('extracted_words')]],
        [154,105,154,106],'LRLR',
        'Known totals cover documents with available metadata. Unclassified PDFs refer to the full specification.',
        small=True)
    lang=spec.get('languages')
    if lang:
        rows=[(r['name'],r) for r in lang['rows']]
        rows+=[(label,lang[k]) for k,label in [('other','Other languages'),('none','Undetermined'),('total','Total')] if k in lang]
        doc.table('Language estimates in the specification',['Language','Files','Bytes','Messages'],
                  [[name,x['files'],x['bytes'],x['messages']] for name,x in rows],[180,91,145,103],'LRRR',
                  'Language detection uses eligible files and messages from the full scan. This population differs from the document sample.',
                  small=True,total=True)
    if spec.get('mailboxes'):
        doc.table('Mailboxes',['Mailbox','Files','Bytes','Messages'],
                  [[f'Mailbox {i}',x['files'],x['bytes'],x['messages']] for i,x in enumerate(spec['mailboxes'],1)],
                  [181,90,145,103],'LRRR',small=True)
    doc.table('Document reader limits',['Per selection or file','Limit','Per selection or file','Limit'],[
        ['Files per selection',limits['max_sample_files'],'Bytes per file',limits['max_file_bytes']],
        ['Rows per table',limits['max_rows'],'Pages per PDF',limits['max_pages']],
        ['Characters per file',limits['max_characters'],'Parser seconds',str(limits['parser_seconds'])]],
        [154,105,154,106],'LRLR',small=True)
    doc.table('Reading the results',['Evidence','Interpretation'],[
        ['Scope','Folder access is limited to entries visible to the current account. A second listing is a change check.'],
        ['Counts','A file can correspond to several records. A design may need several linked files.'],
        ['Permissions','The owner must establish authorization to license or transfer these files.'],
        ['Local workbook','Names are replaced by IDs. Dates, sizes and folder structure can still identify a project.']],
        [134,385],'LL',small=True)


def reconciliation(doc,spec,info,profile):
    t=spec['totals']
    cov=info['coverage']
    recheck=cov['recheck']
    archive=spec['parts'].get('archive_contents',{})
    methods=spec['methodology']['archives']
    files=sum(x['files'] for x in info['by_category'])
    sizes=sum(x['bytes'] for x in info['by_category'])
    require((files,sizes)==(t['held_files'],t['held_bytes']))
    doc.page('Reconciliation','Draems Inventory 2.0    /    Format specification 1.0')
    doc.table('Count basis',['Source','Files','Bytes'],[
        ['All files including archive members',t['files'],t['bytes']],
        ['Archive members',archive.get('files',0),archive.get('bytes',0)],
        ['Data Card on disk',t['held_files'],t['held_bytes']],
        ['Excel file index',files,sizes],
        ['Second directory listing',recheck['files'],recheck['bytes']],
        ['Excel less Data Card on disk',files-t['held_files'],sizes-t['held_bytes']]],
        [268,102,149],'LRR',
        'The Data Card and Excel share the first listing. The second pass uses another directory API under the same permissions. An inaccessible location may be invisible to both.',total=True)
    if 'archives' in spec:
        rows=[[CATS[r['name']],r['files'],r['bytes'],r['new_files'],r['new_bytes']] for r in spec['archives']['categories']]
        rows+=[['Total',archive['files'],archive['bytes'],archive['new_files'],archive['new_bytes']]]
        doc.table('Archive contents',['File category','Members','Bytes','New files','New bytes'],rows,
                  [148,64,118,71,118],'LRRRR',
                  'New files count non-container members without a known earlier match. Some listed members lack a checksum. The count is an estimate.',
                  small=True,total=True)
    status=profile['extraction']['status_counts']
    labels=[(k.replace('_',' ').capitalize(),v) for k,v in sorted(status.items()) if v]
    if not profile['extraction']['attempted']:
        labels.insert(0,('Sample files attempted',0))
    if labels:
        if len(labels)%2:
            labels.append(('',''))
        doc.table('Document reader status',['Result','Count','Result','Count'],
                  [[*labels[i],*labels[i+1]] for i in range(0,len(labels),2)],
                  [170,89,171,89],'LRLR',
                  'Status counts can include excluded directory entries. Unsupported documents remain in the file inventory.',
                  small=True)
    doc.table('Measurement rules',['Field','Definition'],[
        ['Reader availability',', '.join(methods.get('tools_available',[])) or 'Built-in readers only.'],
        ['Files on disk','Regular files in the selected tree. Each directory entry counts once, including hard links.'],
        ['Checksums','SHA-256 over accessible file contents. Protected and recognized offline entries are counted by metadata only.'],
        ['Categories','File formats uses the Data Card categories. All Files uses the expanded Draems register for individual files.'],
        ['Dates','By Year groups file modification times in UTC. Business dates and authorship remain unverified.'],
        ['Evidence','The PDF summarizes measurements. The complete specification and sampled profile accompany it in JSON.']],
        [134,385],'LL',small=True)


def render(profile_path,spec_path,info,target):
    # Apply the same selection and specification checks as the reference reader.
    p=report._load(profile_path)
    spec=report._load(spec_path)
    report._validate(p,{})
    spec_report.validate(spec)
    report._same_selection(p,spec)
    require(spec['totals']==info['totals'])
    report._fonts()
    doc=DataCard(p['generated_at'][:10]+'   '+p['generated_at'][11:16]+' UTC')
    # Bind this PDF to its companion evidence. This verifies consistency, not authorship.
    import hashlib
    pair=hashlib.sha256()
    for path in (spec_path,profile_path,profile_path.parent/'Inventory.xlsx',profile_path.parent/'Format overview.json'):
        with path.open('rb') as stream:
            pair.update(hashlib.file_digest(stream,'sha256').digest())
    doc.subject='Draems evidence '+pair.hexdigest()
    first_page(doc,spec,p,info)
    categories(doc,spec,info)
    format_table(doc,spec,info)
    chronology(doc,spec,info)
    profile_tables(doc,spec,p)
    reconciliation(doc,spec,info,p)
    return doc.finish(target)
