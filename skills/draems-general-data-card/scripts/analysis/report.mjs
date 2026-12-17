// Public output is reconstructed from counters and profile-owned keys.
// No user-supplied strings, paths, digests, exceptions, or excerpts are carried over.
export const shapeMetrics={
 pdfs:'PDFs opened',pdfPages:'PDF pages declared',tables:'Delimited tables',rows:'Table rows including headers',columns:'Maximum columns in one table',unevenRows:'Rows with a different width',emptyCells:'Empty table cells',workbooks:'Workbooks',sheets:'Worksheets',sheetRows:'Stored worksheet rows',cells:'Stored spreadsheet cells',formulas:'Formula cells',documents:'Word documents',paragraphs:'Document paragraphs',wordTables:'Document tables',slides:'Presentation slides',jsonRecords:'Top-level JSON records'
}
export const textMetrics={
 pdfChecked:'PDF pages inspected',textPages:'PDF pages with embedded text',noTextPages:'PDF pages without detected text',partialPDFs:'PDFs above the page limit',pdfWords:'Words in embedded PDF text',documentWords:'Words in office text'
}
export const reasonLabels={blocked:'Protected or unsafe entries',limited:'Size, depth or count limits',encrypted:'Encrypted entries',unsupported:'Unsupported archives or methods',damaged:'Unreadable or malformed inputs'}
export function metricLabels(profile){
 return {...shapeMetrics,...(profile.id==='lab'?{}:textMetrics),...profile.metrics}
}
export function readInspection(profile,raw,inventory){
 const ensure=ok=>{if(!ok)throw Error('The content scan is inconsistent with this inventory. Repeat the scan or choose the matching file.')}
 const num=n=>{ensure(Number.isSafeInteger(n)&&n>=0);return n}
 const pick=(obj,keys)=>Object.fromEntries(keys.map(k=>[k,num(obj?.[k])]))
 ensure(raw?.version===1&&raw.profile===profile.id&&['hash','full'].includes(raw.mode))
 const digest=pick(raw.digest,['files','bytes','unique','uniqueBytes','looseUnique','looseUniqueBytes'])
 const archives=pick(raw.archives,['seen','opened','skipped','members','bytes','excluded','partial'])
 const documents=pick(raw.documents,['eligible','analysed','skipped','copies','limited','failed'])
 const reasons=pick(raw.reasons,Object.keys(reasonLabels))
 const labels=metricLabels(profile),metrics={}
 for(const [k,v] of Object.entries(raw.metrics||{})){
  ensure(Object.hasOwn(labels,k))
  if(num(v))metrics[k]=v
 }
 const formats=[],seen=new Set(),orig=new Map(inventory.formats.map(r=>[r.suffix,r]))
 const known=new Set(['Other','No suffix',...Object.values(profile.formats).flat(),...profile.containers])
 ensure(Array.isArray(raw.formats)&&raw.formats.length<=known.size)
 for(const x of raw.formats){
  const suffix=x.suffix
  ensure(known.has(suffix)&&!seen.has(suffix));seen.add(suffix)
  const r=pick(x,['loose','looseBytes','members','memberBytes','distinct'])
  ensure(r.loose<=(orig.get(suffix)?.files||0)&&r.looseBytes<=(orig.get(suffix)?.bytes||0))
  ensure((r.loose||!r.looseBytes)&&(r.members||!r.memberBytes)&&r.distinct>0&&r.distinct<=r.loose+r.members)
  formats.push({suffix,...r})
 }
 const sum=key=>num(formats.reduce((n,r)=>n+r[key],0))
 const loose=sum('loose'),looseBytes=sum('looseBytes')
 ensure(loose+archives.members===digest.files&&looseBytes+archives.bytes===digest.bytes)
 ensure(archives.members===sum('members')&&archives.bytes===sum('memberBytes'))
 ensure(digest.unique<=digest.files&&digest.uniqueBytes<=digest.bytes&&digest.unique<=sum('distinct'))
 ensure(formats.every(row=>row.distinct<=digest.unique))
 ensure(digest.unique!==digest.files||digest.uniqueBytes===digest.bytes)
 ensure(digest.looseUnique!==loose||digest.looseUniqueBytes===looseBytes)
 ensure(!archives.members||archives.opened>0)
 ensure(!archives.excluded||archives.partial>0)
 ensure(digest.looseUnique<=loose&&digest.looseUniqueBytes<=looseBytes&&digest.looseUnique<=digest.unique&&digest.looseUniqueBytes<=digest.uniqueBytes)
 ensure(digest.unique-digest.looseUnique<=archives.members&&digest.uniqueBytes-digest.looseUniqueBytes<=archives.bytes)
 ensure((!digest.files||digest.unique)&&(!loose||digest.looseUnique))
 ensure(archives.opened+archives.skipped===archives.seen&&archives.partial<=archives.opened&&archives.seen<=digest.files)
 ensure(documents.eligible===documents.analysed+documents.copies+documents.skipped&&documents.skipped===documents.limited+documents.failed&&documents.eligible+archives.seen<=digest.files)
 ensure(documents.analysed||!Object.keys(metrics).length||profile.id==='cad'&&raw.mode==='full'&&digest.files>0)
 ensure((metrics.textPages||0)+(metrics.noTextPages||0)===(metrics.pdfChecked||0)&&(metrics.pdfChecked||0)<=(metrics.pdfPages||0))
 const cap=(keys,limit)=>ensure(keys.split(' ').every(k=>(metrics[k]||0)<=(limit||0)))
 cap('merged linkedRequests distinctRequests',metrics.pullRequests)
 cap('matchedIssues matchedReviews matchedCI',metrics.distinctRequests)
 cap('matchedChains',Math.min(metrics.matchedIssues||0,metrics.matchedReviews||0,metrics.matchedCI||0))
 cap('withId withRelated withState withTime withOutcome',metrics.businessRows)
 cap('traceRows',Math.min(metrics.withId||0,metrics.withTime||0,metrics.withOutcome||0))
 cap('testFiles',metrics.sourceFiles)
 cap('replies',metrics.messages)
 ensure((metrics.passedRuns||0)+(metrics.failedRuns||0)<=(metrics.runs||0)+(metrics.checks||0))
 ensure(raw.mode==='full'||!(archives.seen||archives.members||archives.excluded||documents.eligible||Object.keys(metrics).length))
 const result={version:1,profile:profile.id,mode:raw.mode,algorithm:'SHA-256',digest:{...digest,loose,looseBytes,unhashed:inventory.files-loose,duplicates:digest.files-digest.unique,duplicateBytes:digest.bytes-digest.uniqueBytes,newInArchives:digest.unique-digest.looseUnique,newBytesInArchives:digest.uniqueBytes-digest.looseUniqueBytes},archives,documents,reasons,formats,metrics}
 if(raw.evidence!=null){
  ensure(raw.mode==='full'&&profile.readEvidence)
  result.evidence=profile.readEvidence(raw.evidence,{ensure,num,pick,seen,documents,metrics,archives})
 }
 return result
}
export function inspectionNotes(report){
 if(!report)return []
 const {digest:d,archives:a,documents:t}=report
 const notes=[]
 if(d.unhashed)notes.push(d.unhashed.toLocaleString('en-US')+' files on disk were not hashed. Unique counts cover only the bytes read.')
 if(a.skipped||a.partial||a.excluded)notes.push('Archive coverage is incomplete. Some containers or members could not be included.')
 if(report.mode==='full'&&d.files>a.seen&&!t.eligible)notes.push('The selected files were hashed but no supported documents were identified. Check the format breakdown.')
 if(t.skipped||report.metrics.partialPDFs)notes.push('Some document content was skipped. The metrics describe the portion examined.')
 return notes
}
