import {systemRoles} from './workflows.mjs'
// Public evidence is reconstructed from numeric counters, dates, and closed sets.
// Paths, identity hashes, source column names, workflow terms and addresses are private.
export const languageNames={eng:'English',deu:'German',spa:'Spanish',fra:'French',ita:'Italian',por:'Portuguese',nld:'Dutch',pol:'Polish',ron:'Romanian',tur:'Turkish',swe:'Swedish',rus:'Russian',jpn:'Japanese',kor:'Korean',cmn:'Chinese',ara:'Arabic',hin:'Hindi',ell:'Greek',heb:'Hebrew',short:'Too short to classify',empty:'No text',uncertain:'Language uncertain'}
export function readEvidence(e,{ensure,num,pick,seen,documents:t,metrics:m,archives:a}){
 ensure(e?.version===1)
 const take=(obj,names)=>pick(obj,names.split(' '))
 const total=obj=>Object.values(obj).reduce((a,b)=>a+b,0)
 const map=(v,ok)=>{
  ensure(v&&typeof v==='object'&&!Array.isArray(v))
  return Object.fromEntries(Object.entries(v).map(([k,n])=>{ensure(ok(k));return [k,num(n)]}))
 }
 const yearsOf=v=>map(v,k=>/^\d{4}$/.test(k)&&+k>=1900&&+k<=new Date().getUTCFullYear())
 const years=yearsOf(e.years),mailYears=yearsOf(e.mailYears)
 const languages=map(e.languages,k=>Object.hasOwn(languageNames,k))
 const sample=take(e.sample,'units characters words withText')
 const sources=take(e.sources,'document mail modified unavailable')
 ensure(total(languages)===sample.units&&sample.withText<=sample.units&&sample.characters<=sample.units*10000)
 ensure(total(years)===sources.document+sources.mail+sources.modified&&total(mailYears)===sources.mail)
 const date=v=>{ensure(v===null||typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v);return v}
 const modified={first:date(e.modified.first),last:date(e.modified.last)}
 ensure((modified.first===null)===(modified.last===null)&&modified.first<=modified.last)
 const utc=v=>{
  ensure(v===null||typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v)
  return v
 }
 const dates=e.messageDates??{first:null,last:null,count:0}
 const messageDates={first:utc(dates.first),last:utc(dates.last),count:num(dates.count)}
 ensure((!messageDates.count)===(messageDates.first===null)&&(!messageDates.count)===(messageDates.last===null)&&messageDates.first<=messageDates.last&&messageDates.count<=sources.mail)
 const extra=take(e.extra,'multiPartSets orphanVolumes sampledOut')
 ensure(extra.sampledOut<=t.limited&&extra.multiPartSets<=a.seen)
 const limits=take(e.limits,'sample maxRows maxDepth maxExpanded maxMember ratio')
 ensure(limits.sample>0&&limits.maxRows>0&&limits.maxDepth>0&&limits.maxExpanded>0&&limits.maxMember>0&&limits.ratio>0)
 const suffixes=new Set()
 ensure(Array.isArray(e.byFormat)&&e.byFormat.length<=seen.size)
 const byFormat=e.byFormat.map(r=>{
  ensure(seen.has(r.suffix)&&!suffixes.has(r.suffix));suffixes.add(r.suffix)
  const counts=take(r,'analysed copies failed limited sampledOut')
  ensure(counts.sampledOut<=counts.limited)
  return {suffix:r.suffix,...counts}
 })
 for(const key of ['analysed','copies','failed','limited','sampledOut'])ensure(byFormat.reduce((s,r)=>s+r[key],0)===(key==='sampledOut'?extra.sampledOut:t[key]))
 const slots=new Set()
 ensure(Array.isArray(e.mailboxes)&&e.mailboxes.length<=33)
 const mailboxes=e.mailboxes.map(r=>{
  const row=take(r,'slot messages sent received unknown repeated alternatives cut broken blocked')
  ensure(row.slot<=32&&!slots.has(row.slot)&&['unknown','declared','inferred'].includes(r.owner))
  slots.add(row.slot)
  ensure(row.sent+row.received+row.unknown===row.messages)
  return {...row,owner:r.owner}
 })
 ensure(mailboxes.reduce((n,r)=>n+r.messages,0)===(m.messages||0))
 ensure(mailboxes.reduce((n,r)=>n+r.repeated,0)===(m.repeatedMessages||0))
 ensure(mailboxes.reduce((n,r)=>n+r.cut+r.broken,0)===(m.partialMail||0))
 ensure(sources.mail<=(m.messages||0)&&Object.entries(mailYears).every(([k,n])=>years[k]>=n))
 ensure((m.savedAttachments||0)<=(m.uniqueAttachments||0)&&(m.uniqueAttachments||0)<=(m.attachments||0))
 let cases=null
 if(e.cases!==null){
  const c=e.cases
  const k=take(c,'rows unkeyed overflow cases ambiguous unanchored crossSystem complete missingSystem missingStage missingDate missingOutcome unmapped invalid minSystems systems folderDepth folders allStages')
  ensure(['support','orders','sales','custom','gaming'].includes(c.workflow)&&typeof c.partial==='boolean')
  ensure(k.minSystems>=1&&k.minSystems<=16&&k.folderDepth>=1&&k.folderDepth<=10&&k.systems<=16&&k.allStages<=k.folders)
  const available=k.cases-k.ambiguous
  ensure(k.unkeyed<=k.rows&&k.cases<=k.rows-k.unkeyed&&k.crossSystem<=available&&k.complete<=available&&k.rows<=limits.maxRows)
  ensure(k.minSystems===1||k.complete<=k.crossSystem)
  ensure(!k.overflow||c.partial&&k.complete===0)
  for(const key of ['missingSystem','missingStage','missingDate','missingOutcome'])ensure(k[key]+k.complete<=available)
  ensure(Array.isArray(c.stageHits)&&c.stageHits.length>=1&&c.stageHits.length<=8&&Array.isArray(c.folderHits)&&c.folderHits.length===c.stageHits.length)
  ensure(c.stageHits.every(n=>num(n)<=available&&n>=k.complete)&&c.folderHits.every(n=>num(n)<=k.folders&&n>=k.allStages))
  cases={...k,workflow:c.workflow,partial:c.partial,stageHits:[...c.stageHits],folderHits:[...c.folderHits],presetStages:c.presetStages===true}
  if(c.links){
   const links=take(c.links,'matchedRows unanchoredRows ambiguousRows'),seenPairs=new Set()
   ensure(links.matchedRows>=k.crossSystem*2&&links.unanchoredRows>=k.unanchored&&links.ambiguousRows>=k.ambiguous)
   ensure(total(links)+k.unkeyed<=k.rows)
   ensure(Array.isArray(c.links.pairs)&&c.links.pairs.length<=k.systems*(k.systems-1)/2)
   links.pairs=c.links.pairs.map(({first,second,cases})=>{
    ensure(systemRoles.includes(first)&&systemRoles.indexOf(second)>systemRoles.indexOf(first))
    const key=first+'/'+second
    ensure(!seenPairs.has(key)&&num(cases)>0&&cases<=k.crossSystem)
    seenPairs.add(key)
    return {first,second,cases}
   })
   ensure(links.pairs.reduce((n,p)=>n+p.cases,0)>=k.crossSystem)
   cases.links=links
  }
 }
 return {version:1,sample,years,mailYears,messageDates,sources,modified,languages,cases,mailboxes,extra,limits,byFormat}
}
export function evidenceProfile(card){
 const inv=card.inventory,r=inv?.inspection,m=r?.metrics??{},d=r?.digest,t=r?.documents,e=r?.evidence,c=e?.cases
 const metrics={}
 function record(key,value,unit,denominator,method,coverage,basis='measured'){
  metrics[key]={value:value??null,unit,denominator:denominator??null,basis,method,coverage}
 }
 const files=inv?.files,units=e?.sample.units
 const scope=inv?{selection:inv.scope,source:inv.source,skipped:inv.skipped,asOf:inv.asOf}:null
 const coverage=t?{...t,byFormat:'See extraction.byFormat'}:null
 record('selected_files',files,'files',files,'On-disk occurrences, including containers',scope)
 record('selected_bytes',inv?.bytes,'bytes',files,'File sizes on disk',scope)
 record('format_file_shares',files?Object.fromEntries(inv.formats.map(v=>[v.suffix,v.files/files])):null,'fraction by format',files,'File count per recognised suffix divided by selected files',scope)
 record('duplicate_files',d?.files?d.duplicates:null,'extra copies',d?.files,'SHA-256 over complete reads, including archive members in full mode',d?{unhashed:d.unhashed,archives:r.archives}:null)
 record('filesystem_mtime_bounds',e?.modified?.first?e.modified:null,'UTC dates',files,'Filesystem modification dates of selected files',scope)
 const attempted=r?.mode==='full'?t.analysed+t.failed+t.limited:null
 record('documents_processed',attempted==null?null:t.analysed,'documents',attempted,'Unique successful document reads by digest and suffix',coverage)
 record('files_with_extracted_text',units?e.sample.withText:null,'text units',units,'Readable non-empty text samples. Mail counted by unique message',coverage)
 for(const [key,field] of [['extracted_characters','characters'],['extracted_words','words']])record(key,units?e.sample[field]:null,field,units,'First 10,000 characters per sampled document or unique message',coverage)
 const parsedTables=(m.tables||0)+(m.workbooks||0)
 const parsedJSON=e?.byFormat.filter(x=>['json','jsonl','ndjson','jsonlines'].includes(x.suffix)).reduce((n,x)=>n+x.analysed,0)??0
 const rows=parsedTables+parsedJSON?(m.dataRows||0)+(m.jsonRecords||0):null
 for(const key of ['rows_processed','rows_known_total'])record(key,e?rows:null,'data rows',parsedTables+parsedJSON,'Complete parsed tables excluding first non-empty header per sheet, plus top-level JSON records. No extrapolation.',coverage)
 for(const [key,k] of [['pdf_pages_processed','pdfChecked'],['pdf_pages_known_total','pdfPages'],['pdf_no_text_pages','noTextPages']])record(key,m.pdfs?m[k]||0:null,'pages',k==='noTextPages'?m.pdfChecked:m.pdfs,k==='pdfPages'?'Declared by opened PDFs':'First 50 pages per examined PDF, embedded text only',coverage)
 const mailDates=e?.messageDates
 record('eml_content_date_bounds',mailDates?.count?{first:mailDates.first,last:mailDates.last}:null,'UTC timestamps',mailDates?.count,'Date headers with a time zone, once per distinct message per mailbox. Header times are unverified',e?.mailboxes||null)
 const classified=units-(e?.languages.short||0)-(e?.languages.empty||0)-(e?.languages.uncertain||0)
 const attemptedText=units+(t?.failed||0)+(t?.limited||0)+(m.partialMail||0)
 record('english_document_share',classified>0?(e.languages.eng||0)/attemptedText:null,'fraction',e?attemptedText:null,'Local trigram inference with word or script confirmation. Denominator includes unknown text units, processing failures and capped selections.',e?.languages??null,'inferred')
 record('cross_system_cases',c&&!c.overflow?c.crossSystem:null,'cases',c?.cases,'Unambiguous primary case IDs evidenced in at least two mapped systems',c,'rule-based')
 record('complete_cases',c&&!c.overflow?c.complete:null,'cases',c?.cases,'One anchor, required distinct systems and stages, valid activity date and explicit result. Ambiguous anchors remain in the denominator.',c,'rule-based')
 record('cross_system_rows',c&&!c.overflow?c.links?.matchedRows:null,'rows',c?.rows,'Mapped row occurrences in unambiguous cases spanning multiple source systems. Exact file copies count once.',c?.links??null,'rule-based')
 if(['cad','lab'].includes(card.profile)){
  for(const k of Object.keys(metrics))if(!['selected_files','selected_bytes','format_file_shares','duplicate_files','documents_processed','pdf_pages_known_total'].includes(k))delete metrics[k]
 }
 if(inv?.scanner){
  const a=inv.scanner
  record('duplicate_files',a.hashed-a.unique,'extra copies',a.hashed,'SHA-256 in the scanner report, including members',scope)
  if(a.profile==='cad')record('drawing_files',a.drawings,'DWG and DXF occurrences',null,'Includes email attachments, on-disk files and archive members',scope)
 }
 if(inv?.cadReport){
  const a=inv.cadReport
  record('duplicate_files',a.hashed-a.unique,'extra copies',a.hashed,'SHA-256 in the imported engineering report, including members',scope)
  record('drawing_files',a.drawings,'DWG and DXF occurrences',a.files,'Dedicated CAD indicator from the engineering report',scope)
 }
 return {schema:'draems.'+(card.profile||'general')+'-profile/2.0',...(inv?.scanner?{scanner:inv.scanner}:{}),...(inv?.cadReport?{cadReport:inv.cadReport}:{}),profile:card.profile,code:card.code,example:!!card.example,scope,metrics,extraction:e?{...t,byFormat:e.byFormat,limits:e.limits,reasons:r.reasons}:null,
  history:e?{years:e.years,dateSources:e.sources,mailYears:e.mailYears}:null,languageCounts:e?.languages??null,mailboxes:e?.mailboxes??null,caseCoverage:c??null,
  archiveCoverage:r?.archives??null,formatCounts:r?.formats??inv?.formats??[],additionalCounts:m,review:card.review,
  limitations:['Only the selected sources are covered.','Counts from different units overlap.','Stage evidence does not establish chronology, legal permission or a verified business outcome.']}
}
