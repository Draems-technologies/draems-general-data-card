
let scanMode='metadata',cancelAnalysis=null
const localBytes=key=>Uint8Array.fromBase64?Uint8Array.fromBase64(localAssets[key]):Uint8Array.from(atob(localAssets[key]),v=>v.charCodeAt(0))
const scriptURL=key=>URL.createObjectURL(new Blob([localBytes(key)],{type:'text/javascript'}))
function inspectFiles(files,mode){
 const rules=mode==='full'&&!!profile.readEvidence?getPlan():undefined
 const url=scriptURL('reader')
 let worker,active=true,pdfLib,pdfURL,workerURL,timer,access
 const stop=$('#stopScan')
 function finish(){
  active=false;access?.close();worker?.terminate();clearTimeout(timer);stop.hidden=true;cancelAnalysis=null
  for(const u of [url,pdfURL,workerURL])if(u)URL.revokeObjectURL(u)
 }
 return new Promise((resolve,reject)=>{
  const fail=()=>reject(Error('The scan could not finish. The previous inventory is unchanged. Try a smaller selection or the local inventory command.'))
  cancelAnalysis=()=>reject(Error('Scan cancelled. Your earlier inventory is unchanged.'))
  stop.hidden=false
  const heartbeat=()=>{clearTimeout(timer);timer=setTimeout(fail,90000)}
  heartbeat()
  worker=new Worker(url)
  worker.onerror=event=>{event.preventDefault();fail()}
  worker.onmessageerror=fail
  worker.onmessage=async({data})=>{
   if(!active)return
   heartbeat()
   if(data.type==='complete'){
    try{resolve(readInventory(profile,data.inventory))}catch{fail()}
   }else if(data.type==='progress'){
    say(`Reading locally · ${fmt(data.held)} of ${fmt(files.length)} files · ${bytes(data.bytes)} read · ${fmt(data.members)} members`)
   }else if(data.type==='pdf'){
    try{
     if(!pdfLib){
      pdfURL=scriptURL('pdf');workerURL=scriptURL('pdfWorker')
      pdfLib=await import(pdfURL)
      pdfLib.GlobalWorkerOptions.workerSrc=workerURL
     }
     if(!active)return
     const metrics=await pdfMetrics(pdfLib,data.bytes,profile.readEvidence?'general':profile.id,!!profile.readEvidence)
     if(active)worker.postMessage({type:'pdfResult',metrics})
    }catch(error){if(active)worker.postMessage({type:'pdfResult',reason:error.reason||'damaged'})}
   }else fail()
  }
  say('Starting local inspection…')
  const selected=Array.from(files,file=>({file,relative:file.webkitRelativePath||file.name}))
  if(location.protocol==='file:')access=serveFileRanges(selected)
  worker.postMessage({files:access?.selected||selected,port:access?.port,mode,rules,wasmBytes:mode==='full'?localBytes('wasm'):null},access?[access.port]:[])
 }).finally(finish)
}
function scanControls(inv){
 const choices=[
  ['metadata','File counts','Names, sizes and dates only'],
  ['hash','Find duplicates','Read bytes for SHA-256'],
  ['full','Full analysis','Also unpack and inspect documents']
 ]
 const options=choices.map(([value,title,hint])=>`<label class="mode"><input type="radio" name="mode" value="${value}" ${scanMode===value?'checked':''}><strong>${title}</strong><small>${hint}</small></label>`).join('')
 return `<section class="scanArea">
  <details class="scanSettings"><summary>Analysis options</summary>
  <fieldset class="modes" aria-label="Scan depth">${options}</fieldset>
  ${profile.scanHint?'<aside id="scanHint" '+(scanMode==='full'?'':'hidden')+'>'+esc(profile.scanHint(draft.answers))+'</aside>':''}
  ${profile.readEvidence?planPanel():''}
  ${button('inventory','Open inventory','quiet')}</details>
  <small id="scopeNote">${scanNotice()}</small>
  <div class="actions">${button('folder',inv?'Replace folder':'Choose folder',inv?'light':'primary')}${button('files','Choose files','quiet')}${inv?button('clear','Remove selection','quiet'):''}</div>
  ${inv?'<p class="totals">'+fmt(inv.files)+(inv.files===1?' file':' files')+' · '+bytes(inv.bytes)+'</p>'+line('coverage','Coverage',select('coverage',fileScopes,inv.scope,'Coverage',''))+'<details><summary>Measurement details</summary>'+inventoryTable(inv,false)+'</details>':''}
 </section>`
}
function scanNotice(){
 if(scanMode==='metadata')return 'File contents stay closed. Compressed archives count once.'
 if(scanMode==='hash')return 'Opens eligible files to identify exact copies. It does not expand containers. Exclude private and restricted files before starting.'
 const domain=lab?'Only choose data approved for local inspection. PDF page totals, workbook and table shape, and image signatures are counted. No text analysis of clinical narratives or sequence interpretation.':profile.id==='gaming'?'Checks session logs, actions and outcomes. Replay binaries are counted and hashed only.':profile.id==='software'?'Checks source files, tests, reviews and local repository exports. No code is run.':profile.id==='cad'?'Checks design signatures, project and revision clues, drawing page sizes and table structure. No CAD application is run.':'Checks office files, PDF text layers, mail, tables, code, notebooks and local GitHub exports. No sign-in, builds or scripts.'
 return domain+' Reads eligible bytes locally. Extracts supported archives in memory. Exclude sensitive material first.'
}
function contentReport(report,full){
 if(!report)return ''
 const {digest:d,archives:a,documents:t,metrics,reasons,formats}=report
 const labels=metricLabels(profile)
 const row=(k,v)=>`<div class="fact"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`
 const number=(k,n)=>row(k,fmt(n))
 const pairs=values=>values.map(([k,v])=>number(k,v)).join('')
 const scope=report.mode==='full'
 const counts=number('Hashed on disk',d.loose)+number('Unhashed on disk',d.unhashed)+number('Distinct contents on disk',d.looseUnique)+
  row('Exact repeats on disk',fmt(d.loose-d.looseUnique)+' · '+bytes(d.looseBytes-d.looseUniqueBytes))+
  (scope?row('Archive members read',fmt(a.members)+' · '+bytes(a.bytes))+row('New content inside archives',fmt(d.newInArchives)+' · '+bytes(d.newBytesInArchives))+row('Distinct across both',fmt(d.unique)+' · '+bytes(d.uniqueBytes))+row('Exact repeats across both',fmt(d.duplicates)+' · '+bytes(d.duplicateBytes)):'')
 const coverage=scope?number('Containers opened',a.opened)+number('Partly read containers',a.partial)+number('Unopened containers',a.skipped)+number('Members left out',a.excluded)+
  number('Files without a document reader',d.files-a.seen-t.eligible)+number('Documents analysed',t.analysed)+number('Repeat documents skipped',t.copies)+number('Documents above limits',t.limited)+number('Documents unreadable',t.failed):''
 const gaps=pairs(Object.entries(reasonLabels).filter(([key])=>reasons[key]).map(([key,title])=>[title,reasons[key]]))
 const used=new Set()
 const sections=(profile.evidenceGroups||[]).map(([title,keys,note])=>{
  const fields=keys.split(' ')
  fields.forEach(k=>used.add(k))
  if(!fields.some(k=>metrics[k]))return ''
  const always=fields.includes('matchedChains')||fields.includes('traceRows')
  const values=fields.filter(k=>metrics[k]||always&&k!=='joinLimits').map(k=>[labels[k],metrics[k]||0])
  return '<h2>'+esc(title)+'</h2><dl>'+pairs(values)+'</dl><small>'+esc(note)+'</small>'
 }).join('')
 const signals=pairs(Object.entries(labels).filter(([key])=>metrics[key]&&!used.has(key)).map(([key,title])=>[title,metrics[key]]))
 const table=`<table><thead><tr><th>Format</th><th>On disk</th><th>Inside</th><th>Distinct</th></tr></thead><tbody>${formats.map(r=>`<tr><td>${esc(r.suffix)}</td><td>${fmt(r.loose)}</td><td>${fmt(r.members)}</td><td>${fmt(r.distinct)}</td></tr>`).join('')}</tbody></table>`
 const note=profile.id==='cad'?'Folder and revision counts are clues. They cannot establish design compatibility, dependencies or release history.':lab?'Structure counts do not measure participants, specimens, consent or de-identification.':'Rows include headers. Document counts cover recognised structures and embedded text. No OCR is performed.'
 return `<div class="inspection"><h2>Content comparison</h2><p>SHA-256 · ${scope?'Full analysis':'Duplicate check'}</p><dl>${counts}</dl>
  <small>Only successfully hashed files count. Container bytes stay in the on-disk total. Expanded bytes are a separate view.</small>
  ${report.evidence?advancedReport(report):''}
  ${sections}
  ${signals?`<h2>${profile.id==='cad'?'Documents and projects':'Documents and tables'}</h2><dl>${signals}</dl><small>${note}</small>`:''}
  ${coverage||gaps?`<h2>Coverage</h2><dl>${coverage}${gaps}</dl>`:''}
  ${scope?'<small>'+(report.evidence?'One analysis per digest and format. Loose documents are sampled at evenly spaced positions above '+fmt(report.evidence.limits.sample)+' candidates per format. Tables and mail are streamed where supported.':'One analysis per content hash and format. Up to 1,000 files per format.')+' Counts cover only the portion inspected.</small>':''}
  ${formats.length?(full?'<h2>Hashed files by format</h2>'+table:`<details><summary>Hashed files by format</summary>${table}</details>`):''}
  <small>The same contents can occur in multiple formats. Distinct counts by format cannot be summed.</small></div>`
}
$('#stopScan').onclick=()=>cancelAnalysis?.()
