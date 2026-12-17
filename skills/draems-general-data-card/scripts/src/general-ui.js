
let localPlan=profile.id==='gaming'?{workflow:'gaming'}:{}
function resetPlan(){localPlan=profile.id==='gaming'?{workflow:'gaming'}:{}}
function planInput(key,title,value,numeric=false){
 return `<label>${esc(title)}<input data-rule="${key}" autocomplete="off" ${numeric?'type="number" min="1" step="1"':'type="text"'} value="${esc(localPlan[key]??value)}"></label>`
}
function planArea(key,title,value,rows){
 return `<label>${esc(title)}<textarea data-rule="${key}" autocomplete="off" rows="${rows}" spellcheck="false">${esc(localPlan[key]??value)}</textarea></label>`
}
function planPanel(){
 const current=localPlan.workflow||'off',preset=makeRules({workflow:current})
 const optionList=Object.entries(workflowPresets).filter(([id])=>profile.id==='gaming'?['gaming','off','custom'].includes(id):id!=='gaming').map(([id,v])=>`<option value="${id}" ${current===id?'selected':''}>${esc(v.title)}</option>`).join('')
 return `<div class="plan" id="companyPlan" ${scanMode==='full'?'':'hidden'}>
 <label class="chooseWorkflow"><span>Match records across systems<small>Choose the kind of case to follow.</small></span><select data-rule="workflow">${optionList}</select></label>
 ${current==='off'?'':`<p>Each complete case needs one clear primary ID, the required systems, every stage, a date and a result. Only exact ID matches count.</p>
 <details><summary>Fields and matching rules</summary><div class="ruleGrid">${planInput('anchor','Primary ID columns',preset.anchor)}${planInput('minSystems','Minimum source systems',preset.minSystems,true)}</div>
 ${planArea('stageLines','Required stages · one per line, comma-separated alternatives',preset.stages.join('\n'),3)}
 <p>Map source files and join fields</p>
 <p>Use one line per system. Match a keyword in the file path or in the system column. For example, “CRM | sales | id | purchase_id” maps the sales export’s id to the primary case and purchase_id to reference 1.</p>
 ${planArea('mapping','System | keywords | primary ID | reference 1 | reference 2 | reference 3',preset.systems.map(s=>s.system+' | '+s.match).join('\n'),7)}
 <small>Leave the optional columns blank to use the shared defaults. Match the same type of reference in each position. Available systems include ${esc(systemRoles.join(', '))}.</small>
 ${planInput('refs','Shared reference fields · separate positions with |',preset.links.join(' | '))}
 ${planInput('stage','Stage fields',preset.stage)}${planInput('date','Date fields · YYYY-MM-DD or ISO timestamp',preset.date)}${planInput('result','Result fields',preset.result)}
 ${planInput('depth','Folder level used to check stage names',preset.depth,true)}
 <small>Folder keywords give a separate estimate. They never complete a case.</small></details>`}
 <details><summary>Mailboxes and scan limits</summary>
 <p>For more than one mailbox, add a line per account. A folder keyword groups EML and MBOX exports. An optional owner address helps classify sent and received messages.</p>
 ${planArea('mail','Folder keyword | owner address (optional)','',2)}
 <small>Without a mapping the selection is treated as one mailbox. Direction is estimated only when a frequent recipient stands out.</small>
 <div class="ruleGrid">${planInput('sample','Documents sampled per format',preset.sample,true)}${planInput('maxRows','Case matching row limit',preset.maxRows,true)}${planInput('maxDepth','Archive levels',preset.maxDepth,true)}${planInput('maxExpanded','Expansion per archive in bytes',preset.maxExpanded,true)}${planInput('maxMember','Bytes per member',preset.maxMember,true)}${planInput('ratio','Expansion ratio',preset.ratio,true)}</div>
 </details>
 <small>Rules apply to the next scan. Keywords, field names and addresses are kept in this tab only. Saved cards keep aggregate results.</small>
 </div>`
}
function getPlan(){
 const l=localPlan,out={workflow:l.workflow||'off'}
 for(const key of ['minSystems','depth','sample','maxRows','maxDepth','maxExpanded','maxMember','ratio'])if(l[key]!=null)out[key]=Number(l[key])
 const lines=v=>v.split(/\n/).map(x=>x.trim()).filter(Boolean)
 const parts=v=>v.split('|').map(s=>s.trim())
 if(out.workflow!=='off'){
  for(const key of ['anchor','stage','date','result'])if(l[key]!=null)out[key]=l[key]
  if(l.refs!=null)out.links=parts(l.refs)
  if(l.stageLines!=null)out.stages=lines(l.stageLines)
  if(l.mapping!=null)out.systems=lines(l.mapping).map(line=>{
   const [system,match,anchor,...links]=parts(line)
   return {system,match,...(anchor?{anchor}:{}),...(links.length?{links}:{})}
  })
 }
 if(l.mail)out.mailboxes=lines(l.mail).map(line=>{const [match,address]=parts(line);return {match,address}})
 return makeRules(out)
}
$('main').addEventListener('input',event=>{
 const rule=event.target.dataset.rule
 if(rule&&rule!=='workflow')localPlan[rule]=event.target.value
})
$('main').addEventListener('change',event=>{
 if(event.target.dataset.rule==='workflow'){
  localPlan.workflow=event.target.value
  for(const k of ['anchor','refs','stageLines','mapping','stage','date','result','minSystems'])delete localPlan[k]
  $('#companyPlan').outerHTML=planPanel()
  $('#companyPlan select').focus({preventScroll:true})
 }
})
function advancedReport(r){
 const e=r.evidence
 if(!e)return ''
 const c=e.cases,fmtPair=(n,total)=>fmt(n)+' of '+fmt(total)
 const row=(k,v)=>`<div class="fact"><dt>${esc(k)}</dt><dd>${esc(typeof v==='number'?fmt(v):v)}</dd></div>`
 const stats=items=>'<dl>'+items.map(([k,v])=>row(k,v)).join('')+'</dl>'
 const section=(title,body,note)=>`<h2>${esc(title)}</h2>${body}<small>${esc(note)}</small>`
 let html=''
 if(c){
  const show=n=>c.overflow?'Withheld':c.cases?fmtPair(n,c.cases):'No case IDs'
  const facts=[[profile.id==='gaming'?'Complete sessions':'Complete cases',show(c.complete)],['Linked across systems',show(c.crossSystem)],['Distinct source systems',c.systems],['Ambiguous case IDs',c.ambiguous],['Missing a required stage',c.missingStage],['Missing an outcome',c.missingOutcome],['Missing a valid date',c.missingDate],['Too few systems',c.missingSystem],['Rows without keys',c.unkeyed],['Reference groups without a case',c.unanchored],['Unmapped rows',c.unmapped],['Conflicting fields',c.invalid],['Rows above limit',c.overflow]]
  const bars=c.stageHits.map((v,i)=>`<div class="stageLine"><span>${esc(stageLabel(c,i))}</span><progress aria-label="Cases at stage ${i+1}" max="${c.cases||1}" value="${v}"></progress><span>${fmtPair(v,c.cases)}</span></div>`).join('')
  html+=section(profile.id==='gaming'?'Game session coverage':'Business case coverage',`<p>${esc(workflowPresets[c.workflow].title)} · ${c.minSystems} required systems · ${c.stageHits.length} stages${c.partial?' · Partial coverage':''}</p>${bars}${stats(facts)}`,'Each complete case has one primary ID, the required systems and stages, a valid date and a recorded result. Ambiguous IDs stay in the denominator. Missing conditions can overlap. Evidence of a result can include a failure. Event order is unverified.')
  if(c.links&&!c.overflow){
   const links=c.links
   html+=section('Records linked across systems',stats([['Rows in linked cases',fmtPair(links.matchedRows,c.rows)],['Rows with conflicting case IDs',links.ambiguousRows],['Rows with references only',links.unanchoredRows],...links.pairs.map(p=>[p.first+' and '+p.second,fmtPair(p.cases,c.cases)+' cases'])]),'Rows are counted within mapped exports. One case can span several system pairs. Pair counts overlap.')
  }
  if(c.folders)html+=section('Workflow clues in folders',stats([['Folders containing all stage terms',fmtPair(c.allStages,c.folders)],...c.folderHits.map((v,i)=>['Stage '+(i+1)+' folder matches',v])]),'Folder level '+c.folderDepth+'. These clues are separate from matched records.')
 }
 for(const b of e.mailboxes)html+=section(b.slot?'Mailbox '+b.slot:'Default mailbox',stats([['Distinct messages',b.messages],['Extra message copies',b.repeated],['Sent',b.sent],['Received',b.received],['Unknown direction',b.unknown],['Overlapping mailbox exports',b.alternatives],['Incomplete messages',b.cut+b.broken],['Protected attachments',b.blocked]]),'Owner identity '+b.owner+'. Only counts are retained in the report.')
 if(e.sample.units){
  const lang=Object.entries(e.languages).sort((a,b)=>b[1]-a[1]).map(([code,n])=>[languageNames[code],n])
  const metric=evidenceProfile({profile:profile.id,inventory:{inspection:r}}).metrics.english_document_share
  html+=section('Language and text coverage',stats([['Estimated English share',metric.value==null?'Unknown':(metric.value*100).toFixed(1)+'% of '+fmt(metric.denominator)+' attempts'],...lang,['Sampled characters',e.sample.characters],['Sampled words',e.sample.words]]),'Local language estimates use up to 10,000 characters per document or unique message. Unknown and failed attempts remain in the denominator.')
 }
 if(Object.values(e.sources).some(Boolean))html+=section('Dates in the collection',stats([...Object.entries(e.years),['Office or PDF creation dates',e.sources.document],['Message dates',e.sources.mail],['File date fallbacks',e.sources.modified],['No usable date',e.sources.unavailable]]),'Document dates and message headers take priority. File modification dates can reflect copying or export.')
 const table=e.byFormat.map(v=>`<tr><td>${esc(v.suffix)}</td><td>${fmt(v.analysed)}</td><td>${fmt(v.copies)}</td><td>${fmt(v.limited)}</td><td>${fmt(v.failed)}</td></tr>`).join('')
 html+=`<details class="technical"><summary>Coverage by format</summary><div class="wideTable"><table><thead><tr><th>Format</th><th>Read</th><th>Copies</th><th>Limited</th><th>Failed</th></tr></thead><tbody>${table}</tbody></table></div>${stats([['Documents outside sample',e.extra.sampledOut],['Multipart sets',e.extra.multiPartSets],['Orphan volumes',e.extra.orphanVolumes]])}</details>`
 return html
}
async function technicalDownload(type){
 const spec=asSpec(),evidence=evidenceProfile(spec)
 const a=document.createElement('a')
 let moduleURL
 try{
  if(type==='profile'){
   a.download='profile.json';a.href=URL.createObjectURL(new Blob([JSON.stringify(evidence,null,2)+'\n'],{type:'application/json'}))
  }else{
   say('Preparing the local PDF…')
   moduleURL=scriptURL('report')
   const lib=await import(moduleURL)
   const data=await lib.makeReport(spec,evidence,metricLabels(profile),cardGroups(profile,spec.answers),profile.title)
   a.download=profile.title+' Data Card.pdf';a.href=URL.createObjectURL(new Blob([data],{type:'application/pdf'}))
  }
  document.body.append(a);a.click();a.remove()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  say('Check your downloads for '+a.download+'. Review the report before sharing.')
 }finally{if(moduleURL)URL.revokeObjectURL(moduleURL)}
}
