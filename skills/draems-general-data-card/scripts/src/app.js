
const $=s=>document.querySelector(s)
const esc=x=>String(x??'').replace(/[<>"'&]/g,k=>({'<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','&':'&amp;'})[k])
const lab=profile.id==='lab'
const fmt=n=>n.toLocaleString('en-US')
const bytes=n=>n<1000?fmt(n)+' B':n<1e6?fmt(n/1e3)+' KB':n<1e9?fmt(n/1e6)+' MB':n<1e12?fmt(n/1e9)+' GB':fmt(n/1e12)+' TB'
const code=()=>({general:'ORG-',gaming:'GME-',software:'SWD-',lab:'LAB-',cad:'CAD-'}[profile.id])+crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8,'0').toUpperCase()
const empty=()=>({code:code(),answers:{},years:{},volumes:[],estimates:{},inventory:null})
let draft=empty(),step=0,dirty=false,scanning=false

const button=(id,label,style='')=>`<button type="button" class="${style}" data-cmd="${id}">${label}</button>`
const select=(key,items,value,name,placeholder='Choose an answer')=>`<select id="${key}" aria-label="${esc(name)}" ${value?'':'class="empty"'}>${placeholder?`<option value="">${placeholder}</option>`:''}${items.map(v=>`<option ${v===value?'selected':''} value="${esc(v)}">${esc(v)}</option>`).join('')}</select>`
const countInput=(key,value,name,placeholder='Count')=>`<input autocomplete="off" id="${key}" aria-label="${esc(name)}" value="${esc(value)}" placeholder="${placeholder}" inputmode="${key==='estimate-amount'?'decimal':'numeric'}" maxlength="24">`
const line=(key,label,control,hint)=>`<div class="line"><div><label for="${key}">${esc(label)}</label>${hint?`<small>${esc(hint)}</small>`:''}</div>${control}</div>`
function groups(){
 const [scope,links,history,extract,terms]=cardGroups(profile,draft.answers)
 // The first choice determines which detail questions are relevant.
 return [{...scope,fields:[links.fields[0],...scope.fields]},{...links,fields:links.fields.slice(1)},history,extract,null,terms,null]
}
let itemIndex=0,manual=false,returnToScan=false
function heading(title,body=''){
 return (draft.example?'<aside class="sampleNotice">Synthetic example</aside>':'')+`<div class="heading"><p class="eyebrow">${esc(profile.title)} · Data Card</p><h1 tabindex="-1">${esc(title)}</h1>${body?'<p>'+esc(body)+'</p>':''}</div>`
}
function welcome(){
 const icon=path=>'<svg width="26" height="26" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>'
 const option=(cmd,title,sub,art)=>`<button class="pathChoice" type="button" data-cmd="${cmd}">${icon(art)}<span><strong>${title}</strong><small>${sub}</small></span><i aria-hidden="true">→</i></button>`
 return `<div class="heading"><p class="eyebrow">Offline Data Card</p><h1 tabindex="-1">${esc(profile.title)}</h1><p>How would you like to describe your data?</p></div>`+
 option('manual','Answer questions','Use what you know. Estimates are fine.','M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2ZM8 9h8M8 13h5')+
 option('to:4','Inspect files','Check a folder or a few files on this device.','M2 5h8l2 3h10v12H2ZM7 16v-3m5 3v-5m5 5v-2')+
 (draft.inventory||Object.keys(draft.answers).length||draft.volumes.length||draft.estimates.files||draft.estimates.amount?button('to:6','Review current card →','quiet'):'')+
 (exampleCard&&!dirty&&!draft.example?'<div class="demoLink">'+button('example','View example report →','quiet')+'</div>':'')+
 '<small class="deviceOnly">Saved locally only when you choose. Nothing is sent.</small>'
}
function questionFields(){
 return groups().flatMap(g=>g?.fields||[]).flatMap((f,i)=>i===0?[f,{key:'period',label:'Which years are covered?',hint:'Use the years of the records. Leave unknown dates blank.'}]:[f])
}
function singleField(){
 const fields=questionFields()
 itemIndex=Math.min(itemIndex,fields.length-1)
 const f=fields[itemIndex]
 const control=f.key==='period'?`<div class="pair">${countInput('year-from',draft.years.from,'First year','From')}<span>–</span>${countInput('year-to',draft.years.to,'Last year','Through')}</div>`:select(f.key,f.options,draft.answers[f.key],f.label)
 return heading(f.label,f.hint||'')+`<div class="questionBar"><small>Question ${itemIndex+1} of ${fields.length}</small>${button('to:6','Review now','quiet')}</div>${control}`+
 (lab?'<small class="deviceOnly">Use approved aggregate figures. Omit identifiers and small groups.</small>':'')
}
function volumeRows(){
 return draft.volumes.map((r,i)=>{
  const labelling=' for row '+(i+1)
  return `<div class="volumeRow">${select('source-'+i,profile.sources,r.source,'Source'+labelling,'Source')}${select('unit-'+i,profile.units,r.unit,'Unit'+labelling,'Unit')}${countInput('count-'+i,r.count,'Count'+labelling)}${select('basis-'+i,countModes,r.basis,'Basis'+labelling,'')}<button data-cmd="remove:${i}" type="button" aria-label="Remove row ${i+1}">×</button></div>`
 }).join('')
}
function inventoryTable(inv,full){
 const rows=full?inv.formats:inv.categories
 const table=(values,first,key)=>`<table><thead><tr><th>${first}</th>${key==='suffix'?'<th>Category</th>':''}<th>Files</th><th>${full?'Bytes':'Size'}</th></tr></thead><tbody>${values.map(r=>`<tr><td>${esc(r[key])}</td>${key==='suffix'?'<td>'+esc(r.category)+'</td>':''}<td>${fmt(r.files)}</td><td>${full?fmt(r.bytes):bytes(r.bytes)}</td></tr>`).join('')}</tbody></table>`
 return `<p class="totals">${fmt(inv.files)} ${inv.files===1?'file':'files'} · ${bytes(inv.bytes)} · ${fmt(inv.skipped)} skipped</p><p>${esc(inv.scope)} · ${esc(inv.source)} · ${esc(inv.asOf)} UTC</p>`+(inv.scanner||inv.cadReport?'<dl>'+(inv.scanner?scannerFacts(inv.scanner):profile.reportFacts(inv.cadReport)).map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>').join('')+'</dl>':'')+table(rows,full?'Format':'Category',full?'suffix':'category')+(full?table(inv.years,'Modified','year'):'')+`<small>${esc(inv.basis)}</small>`+contentReport(inv.inspection,full)
}
function volumePage(){
 const {estimates:e,inventory:inv}=draft
 const header=manual?heading('How much data do you have?','Give an estimate or add counts by source.'):heading(inv?'Review your selection':'Choose your files',inv?'Confirm what this selection covers.':'Choose only material approved for local inspection.')
 return header+(manual?'':scanControls(inv))+(manual?'':'<details class="moreCounts"><summary>Add record counts or estimates</summary>')+`<section class="block">
  <h2>Record counts</h2>
  ${volumeRows()||'<p>Add a row for each known source and unit.</p>'}
  ${button('add','＋ Add a source','light')}</section>
 <section class="block"><h2>Archive estimates</h2><p>Optional. Keep rough totals separate from a file count.</p>
 <div class="est"><label>Files ${countInput('estimate-files',e.files,'Estimated files','File count')}</label><label>Storage <span class="pair">${countInput('estimate-amount',e.amount,'Estimated storage','Amount')}${select('estimate-unit',storageUnits,e.unit||'GB','Storage unit','')}</span></label></div></section>`+(manual?'':'</details>')
}
function summary(s){
 const {from,to}=s.years
 const period=from&&to?(from===to?from:from+'–'+to):from?'From '+from:to?'Through '+to:'Period unknown'
 const {estimates:e}=s
 const fields=groups().filter(Boolean)
 const detail=(label,value)=>`<div class="fact"><dt>${esc(label)}</dt><dd>${esc(value||'Unanswered')}</dd></div>`
 const counts=s.volumes.map(v=>detail(v.source+' · '+v.unit,fmt(v.count)+' · '+v.basis)).join('')
 const estimates=(e.files!=null?detail('Estimated files',fmt(e.files)):'')+(e.amount!=null?detail('Estimated storage',fmt(e.amount)+' '+e.unit):'')
 const findings=s.inventory?.inspection&&profile.highlights?.(s.inventory.inspection,fmt)
 const highlights=findings?.length?'<section class="summaryFigures" aria-label="Inspected selection">'+findings.map(([v,label])=>'<div><strong>'+esc(v)+'</strong><small>'+esc(label)+'</small></div>').join('')+'</section>':''
 const concerns=s.review.length?`<section class="block warnings"><h2>Points to check</h2><ul>${s.review.map(v=>`<li>${esc(v)}</li>`).join('')}</ul></section>`:''
 return `<article class="report"><p class="eyebrow">Draems &nbsp; / &nbsp; ${esc(profile.title)} &nbsp; / &nbsp; ${esc(s.code)}</p><h1 tabindex="-1">Data Card</h1>
 ${s.example?'<aside class="sampleNotice">Synthetic example · All records and questionnaire answers are illustrative.</aside>':''}
 <p class="period">Records · ${period} &nbsp; / &nbsp; ${s.unanswered.length} unanswered &nbsp; / &nbsp; ${s.unknown.length} unknown</p>
 ${highlights}
 <p>${esc(s.basis)}</p><div class="actions noPrint">${s.example?button('reset','Start a new card','primary'):''}${profile.reportPDF?button('pdf','Download PDF',s.example?'light':'primary')+button('profile','Save profile.json','light'):button('print','Print or save PDF',s.example?'light':'primary')}${button('save','Save spec.json','light')}${profile.reportPDF?button('print','Print','quiet'):''}</div>
 ${concerns}<section class="block"><h2>Volume</h2>${counts||estimates?'<dl>'+counts+estimates+'</dl>':s.inventory?'':'<p>No volumes reported.</p>'}
 ${s.inventory?inventoryTable(s.inventory,true):'<p>No file inventory attached.</p>'}</section>
 ${fields.map(g=>`<section class="block"><h2>${esc(g.title)}</h2><dl>${g.fields.map(f=>detail(f.label,s.answers[f.key])).join('')}</dl></section>`).join('')}
 <small>Data Card 1.0 · Aggregate answers only · Review before sharing. A saved card can be reopened in this edition.</small></article>`
}

const asSpec=()=>cardSpec(profile,review,draft)
function say(message='',error=false){
 const el=$('#status')
 el.hidden=!message
 el.textContent=message
 el.classList.toggle('error',error)
}
function show(next=step,focus=null){
 if(next===0){manual=false;itemIndex=0}
 const spec=next===6?asSpec():null
 step=next
 const main=$('main')
 $('.fileMenu').open=false
 main.innerHTML=step===6?summary(spec):step===4?volumePage():step===0?welcome():singleField()
 if(step===6){
  const blocks=main.querySelectorAll('article > .block')
  for(const block of blocks){
   const h=block.querySelector('h2')
   if(!h)continue
   const section=document.createElement('details'),label=document.createElement('summary')
   label.textContent=h.textContent;section.append(label);block.before(section);h.remove();section.append(block)
   if(block.classList.contains('warnings'))section.classList.add('reviewWarnings')
  }
 }else if(step===4&&focus&&typeof focus==='string'&&$('.moreCounts'))$('.moreCounts').open=true
 const back=button('back','← Back','quiet')
 if(step===1)main.insertAdjacentHTML('beforeend',`<footer>${back}${button('next','Continue →','primary')}</footer>`)
 if(step===4)main.insertAdjacentHTML('beforeend',`<footer>${back}${manual?button('inspect','Inspect files','quiet'):button('manual','Answer questions','quiet')}${button('to:6','Review card →','primary')}</footer>`)
 if(step===6)main.insertAdjacentHTML('beforeend',`<footer>${button('to:0','← Start page','quiet')}${button('manual','Edit answers','light')}</footer>`)
 const target=focus?document.getElementById(focus):null
 if(target)target.focus({preventScroll:true})
 else if(focus!==false){window.scrollTo(0,0);$('h1').focus({preventScroll:true})}
}
function change(e){
 if(e.target.name==='mode'){
  scanMode=e.target.value;$('#scopeNote').textContent=scanNotice()
  if($('#scanHint'))$('#scanHint').hidden=scanMode!=='full'
  if($('#companyPlan'))$('#companyPlan').hidden=scanMode!=='full'
  return
 }
 const {id,value}=e.target
 if(!id)return
 const [k,part]=id.split('-')
 dirty=true;say()
 if(k==='year')draft.years[part]=value.trim()
 else if(k==='estimate'){draft.estimates[part]=value.trim();draft.estimates.unit||='GB'}
 else if(k==='coverage'){draft.inventory.scope=value;show(step,id)}
 else if(['count','unit','source','basis'].includes(k))draft.volumes[+part][k]=value.trim()
 else if(groups().some(g=>g?.fields.some(f=>f.key===id))){
  draft.answers[id]=value
  // A branch change must not leave hidden answers in the exported card.
  const allowed=new Set(groups().flatMap(g=>g?.fields.map(f=>f.key)||[]))
  for(const key of Object.keys(draft.answers))if(!allowed.has(key))delete draft.answers[key]
  if(profile.branches.includes(id))show(step,id)
 }
 if(e.target.tagName==='SELECT')e.target.classList.toggle('empty',!value)
}
function save(){
 const json=JSON.stringify(asSpec(),null,2)+'\n'
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([json],{type:'application/json'}))
 a.download='spec.json';document.body.append(a);a.click();a.remove()
 setTimeout(()=>URL.revokeObjectURL(a.href),30000)
 dirty=false;say('Save the JSON file locally to resume this card. Check your downloads before closing.')
}
function action(cmd){
 const [key,arg]=cmd.split(':')
 if(scanning)return
 say()
 if(['back','next','to','manual','inspect'].includes(key)){
  asSpec()
  if(key==='to'||key==='inspect'){
   manual=false;itemIndex=0;show(key==='inspect'?4:+arg)
  }else if(key==='manual'){
   returnToScan=step===4&&!manual;manual=true;itemIndex=0;show(1)
  }else if(key==='back'){
   if(step===4&&manual){itemIndex=questionFields().length-1;show(1)}
   else if(step===1&&itemIndex>0){itemIndex--;show(1)}
   else{manual=false;show(step===1&&returnToScan?4:0)}
  }else if(step===1){
   if(++itemIndex<questionFields().length)show(1)
   else show(4)
  }
 }else if(key==='example'&&exampleCard){
  if(dirty&&!confirm('Replace your current answers with a synthetic example? Save your changes first if you need them.'))return
  resetPlan();draft=readCard(profile,review,exampleCard);scanMode='metadata';dirty=false;show(6)
 }else if(profile.reportPDF&&['pdf','profile'].includes(key)){
  technicalDownload(key).catch(()=>say('Could not generate the report. Review the card and try again or use Print.',true))
 }else if(key==='save')save()
 else if(key==='print')window.print()
 else if(['open','inventory','folder','files'].includes(key))$('#'+key).click()
 else if(key==='add'){
  if(draft.volumes.length>=100)throw Error('Use up to 100 rows per card.')
  draft.volumes.push({source:'',unit:'',count:'',basis:'Estimate'})
  show(step,'source-'+(draft.volumes.length-1))
 }else if(key==='remove'){
  draft.volumes.splice(Number(arg),1);dirty=true;show(step,false)
 }else if(key==='clear'){
  scanMode='metadata';draft.inventory=null;dirty=true;show(step,false)
 }else if(key==='reset'&&(!dirty||confirm('Start a new card? Save any changes you want to keep first.'))){
  if(profile.readEvidence)resetPlan()
  scanMode='metadata';draft=empty();dirty=false;show(0)
 }
}
async function loadFiles(input){
 if(!input.files.length||scanning)return
 const files=input.files,method=input.id
 scanning=true;$('#layout').inert=true;$('header').inert=true
 try{
  if(method==='open'){
   check(files[0].size<=1024*1024,'Choose a Data Card spec.json under 1 MB.')
   const next=readCard(profile,review,JSON.parse(await files[0].text()))
   if(dirty&&!confirm('Replace your current answers with the saved card?'))return
   if(profile.readEvidence)resetPlan()
   scanMode='metadata';draft=next;dirty=false;show(next.inventory?.scanner?4:0)
   say(next.inventory?.scanner?'Scanner report loaded. Review the file totals and confirm the selection scope.':'Card reopened. Any saved inventory is a snapshot of the earlier selection.')
  }else{
   if(draft.inventory&&!confirm('Replace the current file inventory?'))return
   let result
   if(method==='inventory'){
    check(files[0].size<=1024*1024,'Choose a local inventory.json under 1 MB.')
    const raw=JSON.parse(await files[0].text())
    check(raw.profile===profile.id&&raw.schema===schema,'Choose an inventory.json from this edition.')
    result=readInventory(profile,raw.inventory)
   }else if(scanMode!=='metadata'){
    result=await inspectFiles(files,scanMode)
   }else{
    const counter=localInventory(profile)
    for(let i=0;i<files.length;i++){
     if(i%3000===0){
      say('Counting file metadata · '+fmt(i)+' of '+fmt(files.length))
      await new Promise(resolve=>setTimeout(resolve,0))
     }
     const f=files[i]
     counter.add(f.name,f.size,f.lastModified)
    }
    result=counter.finish()
   }
   draft.inventory=result;dirty=true;show(4,false)
   say(fmt(result.files)+(result.files===1?' file included.':' files included.')+' Check the coverage below.')
  }
 }finally{
  input.value='';scanning=false;$('#layout').inert=false;$('header').inert=false
 }
}
$('main').addEventListener('input',e=>{if(e.target.tagName==='INPUT')change(e)})
$('main').addEventListener('change',e=>{if(e.target.tagName==='SELECT'||e.target.name==='mode')change(e)})
document.addEventListener('click',e=>{
 const button=e.target.closest('button[data-cmd]')
 if(button)try{action(button.dataset.cmd)}catch(ex){say(ex.message,true)}
})
for(const el of document.querySelectorAll('input[type="file"]'))el.addEventListener('change',()=>loadFiles(el).catch(e=>say(e instanceof SyntaxError?'That file is not valid JSON. Choose a saved card or inventory.':e.message,true)))
window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue=''}})
window.addEventListener('beforeprint',()=>{try{$('#print').innerHTML=summary(asSpec())}catch{$('#print').textContent='Check your entries before printing.'}})
window.addEventListener('afterprint',()=>{$('#print').replaceChildren()})
