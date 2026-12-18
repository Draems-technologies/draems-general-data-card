import {stageLabel} from '../src/workflows.mjs'
import {PDFDocument,StandardFonts,rgb} from 'pdf-lib'
// Receives only a reconstructed public card and its numeric evidence profile.
export async function makeReport(card,profile,labels,groups,title='General companies',selection){
 const pdf=await PDFDocument.create()
 pdf.setTitle(title+' - '+card.code)
 pdf.setAuthor('Draems')
 const normal=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold),serif=await pdf.embedFont(StandardFonts.TimesRoman)
 const ink=rgb(.10,.12,.19),grey=rgb(.31,.36,.45),accent=rgb(.21,.26,.64),rule=rgb(.86,.88,.92),pale=rgb(.94,.95,.99)
 const fmt=n=>typeof n==='number'?n.toLocaleString('en-US'):String(n??'Unknown')
 const clean=str=>fmt(str).replace(/[–—]/g,'-').replace(/’/g,"'").replace(/[^\x20-\x7e\u00a0-\u00ff]/g,' ')
 let page,y,part
 const line=(n,color=rule)=>page.drawLine({start:{x:44,y:n},end:{x:551,y:n},thickness:.6,color})
 const put=(v,x,top,size,font=normal,color=ink)=>page.drawText(clean(v),{x,y:top,size,font,color})
 const wrap=(v,width,size,font)=>{
  const lines=[]
  let s=''
  for(const word of clean(v).split(/\s+/)){
   const next=s?s+' '+word:word
   if(font.widthOfTextAtSize(next,size)<=width)s=next
   else{if(s)lines.push(s);s=word}
  }
  if(s)lines.push(s)
  return lines
 }
 function next(){
  page=pdf.addPage([595,842]);y=753
  put('Draems',44,792,20,serif)
  put(part,180,795,9,bold,accent)
  put(card.code,462,795,9,bold,grey)
  line(779);line(47)
  put(card.example?'SYNTHETIC EXAMPLE   /   For demonstration only':title.toUpperCase()+'   /   Review before sharing',44,29,8,bold,grey)
 }
 const need=n=>{if(y-n<53)next()}
 function section(title){need(60);y-=12;put(title,44,y,17,serif);y-=19}
 function paragraph(text){
  const lines=wrap(text,498,10,normal)
  need(lines.length*14+6)
  for(const s of lines){put(s,44,y,10,normal,grey);y-=14}
  y-=5
 }
 function row(key,value){
  const left=wrap(key,262,9.5,normal),right=wrap(value,220,9.5,bold)
  const h=Math.max(left.length,right.length,1)*12+9
  need(h)
  left.forEach((v,i)=>put(v,44,y-12*i,9.5,normal,grey))
  right.forEach((v,i)=>put(v,315,y-12*i,9.5,bold))
  y-=h;line(y+12)
 }
 const inv=card.inventory,r=inv?.inspection,e=r?.evidence,c=e?.cases,imported=inv?.cadReport??inv?.scanner
 const m=r?.metrics??{},game=card.profile==='gaming',software=card.profile==='software'
 part='01    /    DATA CARD';next()
 put(card.example?'Synthetic company example':title,44,y-12,30,serif);y-=39
 paragraph([card.answers.sector,card.answers.orgRecordMix,card.answers.scope||inv?.scope,inv?.source].filter(Boolean).join('   /   ')||'Self-reported collection')
 const third=software&&m.distinctRequests?['Matched changes',fmt(m.matchedChains||0)+' of '+fmt(m.distinctRequests)]:
  c?[game?'Complete sessions':'Complete cases',c.cases&&!c.overflow?fmt(c.complete)+' of '+fmt(c.cases):c.overflow?'Withheld':'No matches']:
  imported&&card.profile==='cad'?['DWG and DXF',imported.drawings]:card.profile==='cad'&&m.projects?['Project folders',m.projects]:
  ['Formats',inv?.formats?.length]
 const standalone=!!(selection&&inv?.universal)
 const cells=[['Files on disk',inv?.files],standalone&&r?[r.digest.unhashed?'Distinct checked files':'Distinct on disk',r.digest.looseUnique]:
  r||imported?['Distinct incl. members',r?.digest?.unique??imported?.unique]:['Bytes on disk',inv?.bytes],third]
 page.drawRectangle({x:44,y:y-58,width:507,height:66,color:pale})
 cells.forEach(([label,n],i)=>{put(label,55+i*168,y-12,9,bold,accent);put(n,55+i*168,y-40,17,serif)})
 y-=80
 if(standalone){
  // There are no provider answers in a one-button scan. Summarise the
  // measurements directly and keep the survey prompts in the intake flow.
  const u=inv.universal,d=r?.digest,a=r?.archives,q=u.cadIndex,t=selection.folders
  paragraph(selection.note)
  section('Files on disk')
  if(d)row('Total size in bytes',inv.bytes)
  row('Selected locations',u.roots.length)
  row('Folders listed, including selected roots',t.unknown?'Unknown for a file list':t.listed)
  row('Observed folder denials',t.unknown?(t.denied?'At least '+fmt(t.denied):'Unknown for a file list'):t.denied)
  row('Protected files counted without reading',t.protectedFiles)
  if(d){
   row('Files checked by SHA-256',fmt(d.loose)+' of '+fmt(inv.files))
   row('Exact copies among checked files',d.loose-d.looseUnique)
   row('Bytes in these copies',d.looseBytes-d.looseUniqueBytes)
  }else paragraph('Only file metadata was inventoried. Duplicate checks and archive inspection were not completed.')
  if(q&&(q.models||q.drawingFiles||q.locks||q.parts||q.assemblies)){
   section('Engineering files')
   row('3D models and exchange files',q.models)
   row('Drawings, including DWG and DXF',q.drawingFiles)
   if(q.parts+q.assemblies+q.drawings)row('SolidWorks parts / assemblies / drawings',[q.parts,q.assemblies,q.drawings].map(fmt).join(' / '))
   paragraph('These counts use filename extensions. They exclude likely locks and backups. Geometry and assembly links remain unverified.')
  }
  if(r?.mode==='full'&&a.seen){
   section('Archive contents')
   row('Fully read / partial / unopened archives',[a.opened-a.partial,a.partial,a.skipped].map(fmt).join(' / '))
   row('Members counted separately / expanded bytes',fmt(a.members)+' / '+fmt(a.bytes))
   row('Distinct contents across disk and members',d.unique)
  }
  section('Before sharing')
  paragraph('Confirm the selection, privacy exclusions and rights to share. The Excel inventory replaces names with IDs. File sizes, dates and folder relationships can still identify a project.')
 }else paragraph('File counts describe the selected material. Distinct content counts include successfully read archive members. Confirm permissions separately before sharing.')
 if(imported){
  section(inv.scanner?'Draems scanner':'Engineering report')
  row('Archive members / bytes',fmt(imported.members)+' / '+fmt(imported.memberBytes))
  row('Hashed / files including members',fmt(imported.hashed)+' / '+fmt(imported.files))
  row('Opened / partly read archives',fmt(imported.opened)+' / '+fmt(imported.partial))
  row('Unextracted members',imported.omitted)
  if(inv.scanner){
   row('Unopened archives',imported.unopened)
   row('Unreadable / time-limited files',fmt(imported.unreadable)+' / '+fmt(imported.limited))
  }
  if(card.profile==='cad')paragraph('The original dedicated CAD measure counts DWG and DXF occurrences. The full format register is in the original engineering report.')
 }
 if(c){
  section(card.profile==='gaming'?'Game session coverage':'Business case coverage')
  row('Workflow',c.workflow+' / '+c.minSystems+' required systems')
  row(game?'Sessions linked across systems':'Cases linked across systems',c.overflow?'Withheld':c.crossSystem)
  if(c.links&&!c.overflow){
   row('Mapped rows in linked cases',fmt(c.links.matchedRows)+' of '+fmt(c.rows))
   for(const p of c.links.pairs)row((game?'Sessions in ':'Cases in ')+p.first+' and '+p.second,p.cases)
   if(c.links.pairs.length>1)paragraph('A case can span several system pairs. Pair counts overlap.')
  }
  row('Ambiguous primary IDs',c.ambiguous)
  row('Missing a stage / missing a result',fmt(c.missingStage)+' / '+fmt(c.missingOutcome))
  row('Missing a date / too few systems',fmt(c.missingDate)+' / '+fmt(c.missingSystem))
  row('Unmapped rows / invalid rows / no key',fmt(c.unmapped)+' / '+fmt(c.invalid)+' / '+fmt(c.unkeyed))
  row('Groups without a primary ID',c.unanchored)
  c.stageHits.forEach((v,i)=>row(stageLabel(c,i)+(game?' / sessions':' / cases'),v))
  paragraph(c.overflow?'Matching exceeded the row limit. Complete totals withheld.':(c.partial?'Partial coverage. ':'')+'Complete requires all stages, a date, an explicit outcome, and enough distinct systems for a single primary ID. Missing conditions may overlap.')
 }
 if(!standalone){
  section('Reported volumes')
  if(!card.volumes.length)paragraph('No separate record volumes were supplied.')
  for(const v of card.volumes)row(v.source+' / '+v.unit,fmt(v.count)+' - '+v.basis)
  if(card.estimates?.files!=null)row('Estimated file count',card.estimates.files)
  if(card.estimates?.amount!=null)row('Estimated storage',card.estimates.amount+' '+card.estimates.unit)
  section('Points to check')
  if(!card.review.length)paragraph('No additional checks were raised by the supplied answers.')
  for(const s of card.review)paragraph('- '+s)
 }
 for(const group of groups){
  const answered=group.fields.filter(f=>card.answers[f.key])
  if(!answered.length)continue
  section(group.title+' / provider answers')
  for(const f of answered)row(f.label,card.answers[f.key])
 }
 part='02    /    TECHNICAL SPECIFICATION';next()
 put('Selection and coverage',44,y-10,26,serif);y-=38
 if(inv){
  paragraph(inv.scope+' / '+inv.source+' / '+inv.asOf+' UTC. '+inv.basis)
  row('Selected files / bytes',fmt(inv.files)+' / '+fmt(inv.bytes))
  row(inv.universal?'Observed exclusions and access issues':'Excluded or inaccessible entries',inv.skipped)
  if(r){
   for(const [k,v] of [['Hashed on disk',r.digest.loose],['Unhashed on disk',r.digest.unhashed],['Archive members',r.archives.members],['Expanded bytes',r.archives.bytes],['Exact copies across disk and archives',r.digest.duplicates],['Documents examined',r.documents.analysed],['Documents above limits',r.documents.limited],['Failed document reads',r.documents.failed],['Partial / unopened archives',r.archives.partial+' / '+r.archives.skipped]])row(k,v)
   for(const [key,n] of Object.entries(r.reasons))if(n)row('Inspection exception / '+key,n)
   section('Measured and inferred activity')
   for(const [k,label] of Object.entries(labels))if(r.metrics[k])row(label,r.metrics[k])
  }
  if(e){
   section('Languages and content years')
   for(const [k,n] of Object.entries(e.languages))row('Text units / '+k,n)
   for(const [year,n] of Object.entries(e.years))row(year,n)
   for(const [k,n] of Object.entries(e.sources))row('Date source / '+k,n)
   if(e.messageDates?.count){row('Earliest dated message in UTC',e.messageDates.first);row('Latest dated message in UTC',e.messageDates.last)}
   for(const b of e.mailboxes){
    section('Mailbox '+(b.slot||'default')+' / '+b.owner+' direction')
    row('Distinct messages / extra copies',b.messages+' / '+b.repeated)
    row('Sent / received / unknown',b.sent+' / '+b.received+' / '+b.unknown)
    row('Incomplete messages / blocked attachments',(b.cut+b.broken)+' / '+b.blocked)
   }
  }
  section('On-disk formats')
  for(const v of inv.formats)row(v.suffix+' / '+v.category,fmt(v.files)+(v.files===1?' file, ':' files, ')+fmt(v.bytes)+' bytes')
  if(r?.formats.length){
   section('Hashed format coverage')
   paragraph('Counts show loose files, archive members and distinct contents in that order. Distinct content may appear under several formats.')
   for(const v of r.formats)row(v.suffix,[v.loose,v.members,v.distinct].map(fmt).join(' / '))
  }
  if(e){
   section('Document coverage by format')
   paragraph('Analysed / repeat copies / failed / limited. Evenly spaced sampling applies to loose document formats above '+fmt(e.limits.sample)+' candidates. All eligible delimited records and mail streams are attempted.')
   for(const v of e.byFormat)row(v.suffix,[v.analysed,v.copies,v.failed,v.limited].map(fmt).join(' / '))
  }
 }else paragraph('No selection was scanned.')
 section('Methods and denominators')
 for(const [key,v] of Object.entries(profile.metrics)){
  need(86)
  const value=typeof v.value==='object'&&v.value!==null?'See breakdown':v.unit==='fraction'&&v.value!=null?(v.value*100).toFixed(1)+'%':fmt(v.value)
  row(key.replaceAll('_',' '),value+' / '+v.basis)
  paragraph(v.method+'. Denominator '+fmt(v.denominator)+'.')
 }
 const pages=pdf.getPages()
 pages.forEach((p,i)=>{page=p;put((i+1)+' / '+pages.length,516,29,8,bold,grey)})
 return pdf.save()
}
