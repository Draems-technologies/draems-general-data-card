// Shared by the standalone pages and the optional inventory command.
// Every saved string comes from a field allowlist, or is a generated card code.
import {readInspection,inspectionNotes} from '../analysis/report.mjs'
const commonFormats={'Archive containers':['zip','rar','7z','tar','tar.gz','tar.bz2','tar.xz','gz','bz2','xz','tgz','tbz','tbz2','txz','zst','tar.zst','cab','jar','war']}
const schema='draems.data-card/1.0'
const countModes=['Reported count','Estimate']
const storageUnits=['MB','GB','TB','PB']
const scanSources=['Browser selection','Local directory walk']
const fileScopes=['Selected files only','Whole dataset reported','Subset reported','Examples only']
const option=(key,label,options,hint)=>({key,label,options:[...options,'Unknown'],hint})
export function cardGroups(profile,a={}){
 const lab=profile.id==='lab'
 const kind=lab?['Academic lab','Hospital or clinic','Commercial lab','Shared facility','Biobank or repository','Other organisation']:['Services','Manufacturing','Retail or distribution','Architecture','Engineering','Construction','Software','Media','Finance','Public sector','Other organisation']
 const scope={title:'Collection',fields:[
  option('sector',lab?'Type of organisation':'Main industry',kind),
  option('scope','How much can you describe?',['Whole dataset','Selected sources','Examples only'],'Use one scope for the answers and record counts.'),
  option('origin','Who created the records?',['Our organisation','Clients or collaborators','Third parties','Several sources']),
  option('language','Main language',['English','German','Spanish','French','Italian','Other language','Multiple languages','No language content'])
 ]}
 const access={title:'Permissions and safeguards',hint:'Record what has been established for the intended use. A card cannot grant permission.',fields:[
  option('rights','What is documented for commercial AI training?',['Explicit permission for this scope','Further approval needed','Research use only','Use excluded','Terms vary']),
  option('onward','May a licensed recipient share the data further?',['With documented conditions','Separate permission needed','No onward sharing','Terms vary']),
  option('personal','Are people identifiable?',['Identifying details present','Coded or indirectly identifiable','None identified','Review pending']),
  option('redaction','How far has privacy review progressed?',['Unreviewed','Exclusions planned','Partly reviewed','Reviewed for this scope','Help needed']),
  option('delivery','Which access route is under consideration?',['File transfer','Controlled workspace','On site only','API access','No external access']),
  option('sample','Is there a sample for review?',['No sample','Planned','Examples only','Reported representative','Whole dataset'],'No link, attachment or upload is needed.')
 ]}
 return [scope,...profile.groups.map(g=>({...g,fields:g.fields.filter(f=>!f.when||f.when(a))})),access]
}
export function formatMap(profile){
 const map=new Map()
 for(const [category,suffixes] of Object.entries({...commonFormats,...profile.formats})){
  for(const s of suffixes){
   if(map.has(s))throw Error('Repeated format '+s)
   map.set(s,category)
  }
 }
 map.set('Other','Unclassified')
 map.set('No suffix','Unclassified')
 return map
}
const integer=n=>Number.isSafeInteger(n)&&n>=0
const check=(condition,message='This file has an invalid or unsupported value.')=>{if(!condition)throw Error(message)}
const yearLimit=()=>new Date().getUTCFullYear()
const validYear=y=>Number.isInteger(y)&&y>=1800&&y<=yearLimit()
function increment(t,n,b){
 check(integer(n)&&integer(b)&&integer(t.files+n)&&integer(t.bytes+b),'Counts or bytes exceed the supported range.')
 t.files+=n;t.bytes+=b
}
function byPair(map,k,n,b){
 if(!map.has(k))map.set(k,{files:0,bytes:0})
 increment(map.get(k),n,b)
}
function pairs(map,label){
 return [...map].map(([k,v])=>({[label]:k,...v})).sort((a,b)=>b.bytes-a.bytes||b.files-a.files||String(a[label]).localeCompare(String(b[label])))
}
export function formatKey(formats,name){
 const normalized=String(name).toLowerCase().replace(/\.(prt|asm|drw|lay|mfg)\.\d+$/,'.$1')
 const parts=normalized.split('.')
 const compound=parts.length>=3?parts.slice(-2).join('.'):''
 const single=parts.length>=2?parts.at(-1):''
 if(normalized==='dockerfile'&&formats.has('dockerfile'))return 'dockerfile'
 return formats.has(compound)?compound:formats.has(single)?single:single?'Other':'No suffix'
}
export function localInventory(profile,source=scanSources[0]){
 const formats=formatMap(profile),byFormat=new Map(),byYear=new Map()
 let skipped=0
 return {
  skip(){skipped++},
  add(name,size,modified){
   if(!integer(size)){skipped++;return}
   const suffix=formatKey(formats,name)
   const year=typeof modified==='number'&&modified>0?new Date(modified).getUTCFullYear():null
   byPair(byFormat,suffix,1,size)
   byPair(byYear,validYear(year)?year:'Unknown',1,size)
  },
  finish(){
   return readInventory(profile,{source,asOf:new Date().toISOString().slice(0,10),scope:fileScopes[0],skipped,formats:pairs(byFormat,'suffix'),years:pairs(byYear,'year')})
  }
 }
}
// Scanner imports are rebuilt from numeric totals and the matching edition's
// format register. Never transport raw answers, source names or arbitrary keys.
const scannerSource='Draems scanner'
const scannerKeys=['files','bytes','members','memberBytes','hashed','unique','unreadable','limited','opened','partial','unopened','omitted']
const desktopFields='folders empty denied folderErrors unavailable changes unchecked distinct protected offline models drawings'.split(' ')
export const desktopGap=d=>!!(d&&(d.denied||d.folderErrors||d.unavailable||d.changes))
function scannerTotals(profile,raw,files,bytes){
 const summary={}
 check(raw?.profile===profile.id,'The report belongs to a different edition.')
 for(const key of profile.id==='cad'?[...scannerKeys,'drawings','mailDrawings']:scannerKeys){
  check(integer(raw[key]),'Invalid numeric report field.')
  summary[key]=raw[key]
 }
 const t=summary
 check(t.files===files+t.members&&t.bytes===bytes+t.memberBytes&&
       t.hashed<=t.files&&t.unique<=t.hashed&&(!t.hashed||t.unique>0)&&
       (!t.memberBytes||t.members>0)&&(profile.id!=='cad'||(t.mailDrawings<=t.drawings&&t.drawings-t.mailDrawings<=t.files))&&
       t.partial<=t.opened&&t.unreadable<=files&&t.limited<=files,
       'The scan totals do not reconcile.')
 if(raw.desktop!==undefined){
  const d={}
  check(raw.desktop?.schema==='draems.desktop/1','Choose a supported desktop report.')
  for(const key of desktopFields){
   check(integer(raw.desktop[key]),'Invalid desktop measurement.')
   d[key]=raw.desktop[key]
  }
  check(d.empty+d.denied+d.folderErrors<=d.folders+1&&d.models+d.drawings<=files&&
        d.distinct<=files-d.unchecked&&d.distinct<=t.unique&&d.protected+d.offline<=d.unchecked&&
        t.hashed>=files-d.unchecked&&t.hashed<=files-d.unchecked+t.members&&
        t.unique<=d.distinct+t.hashed-(files-d.unchecked)&&(files===d.unchecked||d.distinct>0),
        'Desktop checks do not reconcile with the scanner.')
  t.desktop={schema:'draems.desktop/1',...d}
 }
 return {profile:profile.id,...summary}
}
function importScan(profile,raw){
 const x=raw.draems,t=raw.totals,m=raw.methodology,a=m?.archives
 const desktop=x?.desktop
 check(x?.schema==='draems.archive/1.0'&&(desktop!==undefined?
       (x.profile==='general'||x.profile===profile.id)&&desktop?.schema==='draems.desktop/1':x.profile===profile.id),
       'Open the scanner report in the matching Draems edition.')
 check(m?.hash==='sha256'&&a&&t&&raw.parts&&a.not_opened&&typeof a.not_opened==='object'&&!Array.isArray(a.not_opened),
       'Choose a complete scanner specification.')
 const sum=list=>list.reduce((v,n)=>{check(integer(n)&&integer(v+n));return v+n},0)
 const skipped=sum([m.hidden_entries,m.credential_folders,m.symlinks,m.special_files,m.unreadable_folders])
 const members=raw.parts.archive_contents
 const scanner={profile:profile.id,files:t.files,bytes:t.bytes,members:members?.files??0,memberBytes:members?.bytes??0,
  hashed:t.hashed_files,unique:t.unique_contents,unreadable:m.unreadable_files,limited:m.time_limited_files,
  opened:a.opened,partial:a.partly_readable,unopened:sum(Object.values(a.not_opened)),omitted:a.members_not_extracted,
  drawings:Object.hasOwn(raw,'cad')?raw.cad?.total:0,mailDrawings:Object.hasOwn(raw,'cad')?raw.cad?.mail:0}
 const result=readInventory(profile,{source:scannerSource,scope:'Selected files only',skipped,
   asOf:x.asOf,formats:x.formats,years:x.years,scanner})
 check(result.files===t.held_files&&result.bytes===t.held_bytes,'The on-disk summary disagrees with the scan.')
 if(desktop){
  // Only a desktop export has a separate expanded disk table. The legacy
  // edition summary above must also validate before the expanded import.
  const expanded=readInventory(profile,{...result,formats:desktop.formats,scanner:{...scanner,desktop}})
  const d=expanded.scanner.desktop
  check(d.denied<=m.unreadable_folders&&m.unreadable_folders<=d.denied+d.folderErrors,
    'Desktop folder counts disagree with the native listing.')
  return expanded
 }
 return result
}
export function scannerFacts(t){
 const d=t.desktop
 return [['Files including archive members',t.files],['Archive members',t.members],['Bytes inside archives',t.memberBytes],
  ['Hashed, including members',t.hashed],['Distinct file contents',t.unique],['Exact copies',t.hashed-t.unique],
  ['Unreadable files',t.unreadable],['Time-limited files',t.limited],['Opened archives',t.opened],
  ['Partly read archives',t.partial],['Unopened archives',t.unopened],['Unextracted members',t.omitted],
  ...(t.profile==='cad'?[['DWG and DXF occurrences',t.drawings],['Of which in email',t.mailDrawings]]:[]),
  ...(d?[['Subfolders encountered',d.folders],['Empty folders',d.empty],['Denied folders',d.denied],['Other folder errors',d.folderErrors],
   ['Unreadable entries',d.unavailable],['Changes on second listing',d.changes],['3D models on disk',d.models],
   ['Drawings on disk',d.drawings],['Distinct checked files on disk',d.distinct],['Files without a checksum',d.unchecked],
   ['Protected files counted only',d.protected],['Online-only files counted only',d.offline]]:[])].map(([label,v])=>[label,v.toLocaleString('en-US')])
}
export function readInventory(profile,raw){
 check(raw&&(scanSources.includes(raw.source)||raw.source===scannerSource||profile.reportSource&&raw.source===profile.reportSource)&&fileScopes.includes(raw.scope)&&integer(raw.skipped),'Check the inventory method, coverage and skipped count.')
 check(typeof raw.asOf==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(raw.asOf)&&Number.isFinite(Date.parse(raw.asOf))&&new Date(raw.asOf).toISOString().slice(0,10)===raw.asOf,'Check the inventory date.')
 const known=formatMap(profile),categories=new Map()
 function clean(rows,label,max,allowed){
  check(Array.isArray(rows)&&rows.length<=max)
  const map=new Map(),total={files:0,bytes:0}
  for(const row of rows){
   const key=row[label]
   check(allowed(key)&&!map.has(key)&&row.files>0)
   increment(total,row.files,row.bytes);byPair(map,key,row.files,row.bytes)
   if(label==='suffix')byPair(categories,known.get(key),row.files,row.bytes)
  }
  return {...total,rows:pairs(map,label)}
 }
 const f=clean(raw.formats,'suffix',known.size,x=>known.has(x))
 const y=clean(raw.years,'year',300,x=>x==='Unknown'||validYear(x))
 check(f.files===y.files&&f.bytes===y.bytes,'The inventory totals by year and format disagree.')
 const result={source:raw.source,asOf:raw.asOf,scope:raw.scope,skipped:raw.skipped,files:f.files,bytes:f.bytes,
  formats:f.rows.map(r=>({...r,category:known.get(r.suffix)})),categories:pairs(categories,'category'),
  years:y.rows.sort((a,b)=>String(a.year).localeCompare(String(b.year))),
  basis:'File occurrences and bytes. UTC modification years. Containers count once. File contents, archive members and duplicate contents were not examined.'}
 if(raw.source===scannerSource){
  check(!raw.inspection&&!raw.cadReport)
  result.scanner=scannerTotals(profile,raw.scanner,f.files,f.bytes)
  check(result.scope!=='Whole dataset reported'||!desktopGap(result.scanner.desktop),
        'Use a subset when the desktop scanner reports access problems or changes.')
  result.basis='Draems scanner. Files, bytes and UTC modification years cover the on-disk selection. Hash totals include readable archive members. Business dates and permissions require separate confirmation.'
 }
 if(profile.reportSource&&raw.source===profile.reportSource){
  check(!raw.inspection&&y.rows.length===1&&y.rows[0].year==='Unknown')
  result.cadReport=profile.verifyReport(raw.cadReport,result.files,result.bytes)
  result.basis='Imported engineering report. File and byte counts cover the original selection. Archive members are counted separately. The date is the import date. Modified years are unavailable. Other includes formats without a separate on-disk byte count.'
 }
 if(raw.inspection){
  result.inspection=readInspection({...profile,containers:commonFormats['Archive containers']},raw.inspection,result)
  result.basis='On-disk occurrences and bytes, by UTC modification year. SHA-256 covers successful reads only. '+(result.inspection.mode==='full'?'Archive members are counted separately. Document figures cover examined content only.':'Archive contents and document structure were not examined.')
 }
 return result
}
export function toCount(value){
 const s=String(value).trim()
 check(/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$/.test(s)&&integer(Number(s.replaceAll(',',''))),'Enter a whole number of records, or leave the count blank.')
 return Number(s.replaceAll(',',''))
}
export function cardSpec(profile,review,raw){
 check(raw&&new RegExp('^'+({lab:'LAB',cad:'CAD',general:'ORG',software:'SWD',gaming:'GME'}[profile.id])+'-[0-9A-F]{8}$').test(raw.code),'The card code is invalid.')
 const a={},input=raw.answers||{}
 const groups=cardGroups(profile,input)
 for(const field of groups.flatMap(g=>g.fields)){
  const value=Object.hasOwn(input,field.key)?input[field.key]:null
  if(value!==undefined&&value!==null&&value!==''){
   check(field.options.includes(value),'Check the answer for “'+field.label+'”')
   a[field.key]=value
  }
 }
 const years={}
 for(const k of ['from','to']){
  const y=raw.years?.[k]
  if(y!==undefined&&y!==null&&y!==''){
   check(/^\d{4}$/.test(String(y))&&validYear(+y),'Use a four-digit year between 1800 and the current year.')
   years[k]=+y
  }
 }
 check(!years.from||!years.to||years.from<=years.to,'The first year must come before or match the last year.')
 const volumes=[],issues=[]
 check(Array.isArray(raw.volumes)&&raw.volumes.length<=100,'Use up to 100 rows per card.')
 for(const row of raw.volumes){
  if(row.count===''&&!row.source&&!row.unit)continue
  check(profile.sources.includes(row.source)&&profile.units.includes(row.unit)&&countModes.includes(row.basis)&&row.count!=='','Choose a source and unit and enter a count for each row, or remove the unfinished row.')
  const count=toCount(row.count)
  if(volumes.some(v=>v.source===row.source&&v.unit===row.unit))issues.push('Some units repeat within a source. Check whether those counts overlap.')
  volumes.push({source:row.source,unit:row.unit,count,basis:row.basis})
 }
 const estimates={}
 if(raw.estimates?.files!==''&&raw.estimates?.files!=null)estimates.files=toCount(raw.estimates.files)
 if(raw.estimates?.amount!==''&&raw.estimates?.amount!=null){
  const {amount,unit}=raw.estimates
  check(/^\d{1,12}(?:\.\d{1,6})?$/.test(String(amount))&&storageUnits.includes(unit),'Enter a storage estimate with a decimal point and a valid unit.')
  estimates.amount=+amount;estimates.unit=unit
 }
 const inventory=raw.inventory?readInventory(profile,raw.inventory):null
 issues.push(...inspectionNotes(inventory?.inspection))
 if(!volumes.length&&!inventory?.files&&!Object.keys(estimates).length)issues.push('Add a record count or a file inventory when available.')
 const scan=inventory?.scanner
 if(scan&&(scan.unreadable||scan.limited||scan.partial||scan.unopened||scan.omitted||scan.hashed<scan.files))
  issues.push('The scanner reported incomplete reads. Review archive coverage and hashing limits before sharing.')
 if(inventory?.skipped)issues.push('Some items were skipped. The inventory may be incomplete.')
 if(inventory&&inventory.scope==='Whole dataset reported'&&['Selected sources','Examples only'].includes(a.scope))issues.push('The file selection covers a wider scope than the card. Compare the counts separately.')
 if(a.scope==='Examples only'&&['Reported representative','Whole dataset'].includes(a.sample))issues.push('Check sample coverage against the wider dataset before claiming it is representative.')
 if(!years.from||!years.to)issues.push('The period covered by the records is incomplete.')
 if(!a.scope||a.scope==='Unknown')issues.push('Establish which sources these figures cover.')
 if(a.rights!=='Explicit permission for this scope')issues.push(a.rights==='Use excluded'?'AI training is reported as excluded. Keep these records out of a training offer.':'Commercial AI training rights remain unresolved or limited.')
 if(a.onward!=='With documented conditions')issues.push('Onward sharing is restricted or unconfirmed.')
 if(a.personal!=='None identified'||a.redaction!=='Reviewed for this scope')issues.push('Confirm privacy exclusions and review the proposed access method.')
 if(a.delivery==='No external access')issues.push('The current access terms do not allow external access.')
 const fields=groups.flatMap(g=>g.fields)
 return {schema,profile:profile.id,code:raw.code,...(raw.example===true?{example:true}:{}),years,answers:a,volumes,estimates,inventory,
  unanswered:fields.filter(f=>!a[f.key]).map(f=>f.key),unknown:fields.filter(f=>a[f.key]==='Unknown').map(f=>f.key),
  review:[...new Set([...issues,...review(a,volumes,inventory)])],
  basis:'Answers and record volumes are supplied by the respondent. Units and sources can overlap. No rights or transfer approval is verified.'}
}
export function readCard(profile,review,json){
 if(['draems.format-spec/1.0','tgdc-format-spec/1.0'].includes(json?.schema)&&Object.hasOwn(json,'draems')){
  const inventory=importScan(profile,json)
  const prefix={lab:'LAB',cad:'CAD',general:'ORG',software:'SWD',gaming:'GME'}[profile.id]
  const code=prefix+'-'+crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8,'0').toUpperCase()
  return cardSpec(profile,review,{code,inventory,volumes:[]})
 }
 if(profile.importReport&&json?.schema==='tgdc-format-spec/1.0'){
  const code='CAD-'+crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8,'0').toUpperCase()
  const inventory=profile.importReport(json,formatMap(profile))
  return cardSpec(profile,review,{code,inventory,volumes:[]})
 }
 check(json?.schema===schema&&json.profile===profile.id,'Open a spec.json from the same type and version of Data Card.')
 return cardSpec(profile,review,json)
}
export {countModes,fileScopes,storageUnits,schema}
