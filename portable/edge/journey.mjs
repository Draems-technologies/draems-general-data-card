// The service address arrives on stdin. Never put it in a command, trace,
// screenshot, error message or artifact. Only the generated fixture is opened.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import {readFile,mkdir,readdir,writeFile,utimes} from 'node:fs/promises'
import {dirname,join,resolve,relative} from 'node:path'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import puppeteer from 'puppeteer-core'

const folder=resolve(process.argv[2])
const edition=process.argv[3]||'general'
const method=process.argv[4]||'typed'
assert.ok(['general','cad','lab','gaming'].includes(edition))
assert.ok(['typed','native'].includes(method))
const fromDialog=method==='native'
const sample=JSON.parse(await readFile(new URL(edition==='general'?'sample.json':'sample-'+edition+'.json',import.meta.url)))
const draft=sample.draft
const downloads=join(folder,'browser')
const inputs=join(folder,'fixture')
assert.equal(edition,draft.edition)
const output=fromDialog?process.env.DRAEMS_ZIP:join(folder,'scanner')
const sourcePath=id=>fromDialog?process.env['DRAEMS_'+id]:join(inputs,id)
const dialogs=[]
const result=join(folder,'checked')
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const win=process.platform==='win32'
const artifact=JSON.parse(await readFile(join(process.env.DRAEMS_BUILD_ROOT||folder,'Verification',win?'Windows package.json':'Mac package.json')))
const stats={files:0,bytes:0}
let stage='fixture',browser,tab,guide
const at=label=>{stage=label;console.log(label)}
const limit=90000
async function fixture(){
 for(const dir of [inputs,downloads])await mkdir(dir)
 if(fromDialog){
  assert.ok(win)
  for(const name of [output,sourcePath('B04'),sourcePath('B01')])assert.deepEqual(await readdir(name),[])
 }else await mkdir(output)
 for(const tool of draft.tools.filter(tool=>tool.coverage!=='inside')){
  const source=sample.sources[tool.id]
  assert.match(tool.id,/^B0[14]$/)
  let amount=0
  for(const item of source.files){
   assert.match(item.name,/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+$/)
   const file=join(sourcePath(tool.id),item.name)
   assert.ok(!relative(sourcePath(tool.id),file).startsWith('..'))
   await mkdir(dirname(file),{recursive:true})
   const data=item.base64?Buffer.from(item.base64,'base64'):Buffer.from(item.text,'utf8')
   await writeFile(file,data,{flag:'wx'})
   const when=new Date(item.mtime)
   await utimes(file,when,when)
   amount+=data.length
  }
  assert.equal(Number(tool.count),source.files.length)
  assert.equal(Number(tool.size),amount)
  stats.bytes+=amount
  stats.files+=source.files.length
 }
 assert.equal(stats.files,Number(draft.answers.files))
 assert.equal(stats.bytes,Number(draft.answers.totalSize))
 // Two intentional errors must be corrected against the new native scan.
 draft.answers.files=String(stats.files+1)
 draft.answers.totalSize=String(stats.bytes+100)
 await writeFile(join(inputs,'questionnaire.json'),JSON.stringify(draft),{flag:'wx'})
}
async function hit(page,label){
 const handle=await page.waitForFunction(text=>[...document.querySelectorAll('button')].find(
  b=>b.textContent===text&&!b.disabled&&!b.closest('[hidden]')&&b.getClientRects().length),{timeout:limit},label)
 await handle.asElement().click()
 await handle.dispose()
}
async function pick(label,file){
 const waiter=tab.waitForFileChooser({timeout:15000}).catch(()=>null)
 await hit(tab,label)
 const chooser=await waiter
 if(chooser)await chooser.accept([file])
 else await (await tab.waitForSelector('input[type=file]')).uploadFile(file)
}
async function title(page,label){
 await page.waitForFunction(text=>document.querySelector('h1')?.textContent===text,{timeout:limit},label)
}
async function fill(page,selector,value){
 await page.waitForSelector(selector,{visible:true,timeout:limit})
 await page.$eval(selector,(el,text)=>{
  el.value=text
  el.dispatchEvent(new Event('input',{bubbles:true}))
  el.dispatchEvent(new Event('change',{bubbles:true}))
  if(el.value!==text)throw Error('Value was not retained')
 },value)
}
async function folderDialog(id,expected,action){
 at('Checking Windows picker '+id+' '+action)
 const current=()=>guide.$eval('#folder',el=>el.value)
 const before=await current()
 const received=guide.waitForResponse(r=>new URL(r.url()).pathname==='/pick'&&r.request().method()==='POST',
  {timeout:51000}).catch(()=>null)
 await hit(guide,'Choose…')
 const exe=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
 const driver=fileURLToPath(new URL('picker.ps1',import.meta.url))
 const options=['-NoLogo','-NoProfile','-NonInteractive','-STA','-File',driver,
   '-Launcher',process.env.DRAEMS_LAUNCHER,'-Action',action,'-Folder',expected]
 let event
 try{
  event=await promisify(execFile)(exe,options,{timeout:49000,windowsHide:true})
 }catch(err){
  const detail=/Picker failed at [a-z ]+ \([A-Za-z]+\), interactive=(?:True|False)/i.exec(err.stderr||'')
  console.error(detail?.[0]||'Native driver failed before returning a result')
  throw Error('Native picker failed')
 }
 assert.equal(event.stdout.trim(),'native-'+action)
 const response=await received
 assert.equal(response?.status(),200)
 const returned=await response.json()
 const cancelled=action==='cancel'
 assert.equal(returned.path,cancelled?'':expected)
 await guide.waitForFunction(()=>!document.querySelector('.pair button').disabled,{timeout:5000})
 assert.equal(await current(),cancelled?before:expected)
 dialogs.push({folder:id,action,driver:'Windows UI Automation',http:200,exact_response:true,field_verified:true})
 console.log('Verified native folder dialog',id,action)
}
async function chooseFolder(id,path){
 if(!fromDialog)return fill(guide,'#folder',path)
 await folderDialog(id,path,'confirm')
 // Cancellation must preserve both the visible field and the in-memory answer.
 if(id==='B04')await folderDialog(id,path,'cancel')
}
async function onlyZip(dir){
 const until=Date.now()+limit
 while(Date.now()<until){
  const all=await readdir(dir)
  if(all.length===1&&all[0].endsWith('.zip')){
   const file=join(dir,all[0])
   const data=await readFile(file).catch(()=>null)
   if(data?.length>22&&data.readUInt32LE(0)===0x04034b50){
    const last=data.lastIndexOf(Buffer.from('504b0506','hex'))
    if(last>0&&last+22<=data.length&&last+22+data.readUInt16LE(last+20)===data.length)return {file,data}
   }
  }
  await delay(100)
 }
 throw Error('Expected one completed ZIP')
}
async function run(){
 await fixture()
 const launch=readFileSync(0,'utf8').trim()
 assert.match(launch,/^http:\/\/127\.0\.0\.1:\d+\/#session=[\w-]{43}$/)
 const start=new URL(launch)
 at('Opening the private local page')
 const windows={executablePath:process.env.DRAEMS_EDGE,headless:true,
  downloadBehavior:{policy:'allow',downloadPath:downloads},args:['--disable-background-networking','--no-first-run','--disable-sync','--disable-extensions']}
 // Local rehearsal can use an isolated Firefox profile. CI requires Edge.
 const firefox={browser:'firefox',executablePath:process.env.DRAEMS_FIREFOX,headless:true,
  extraPrefsFirefox:{'browser.download.folderList':2,'browser.download.dir':downloads,'browser.download.useDownloadDir':true,
   'browser.helperApps.neverAsk.saveToDisk':'application/zip,application/octet-stream',
   'datareporting.policy.dataSubmissionEnabled':false,'toolkit.telemetry.enabled':false}}
 if(win)assert.ok(windows.executablePath?.toLowerCase().endsWith('\\msedge.exe'))
 else assert.ok(firefox.executablePath)
 browser=await puppeteer.launch(win?windows:firefox)
 tab=await browser.newPage()
 tab.setDefaultTimeout(limit)
 const network=[]
 const observe=page=>page.on('request',req=>{
  if(/^https?:/.test(req.url())&&new URL(req.url()).hostname!=='127.0.0.1')network.push(true)
 })
 observe(tab)
 await tab.goto(launch,{waitUntil:'load'})
 const agent=await tab.evaluate(()=>navigator.userAgent)
 if(win)assert.match(agent,/\bEdg\/[\d.]+/)
 await tab.waitForFunction(()=>!location.hash)
 at('Restoring a complete draft')
 await pick('Open draft',join(inputs,'questionnaire.json'))
 await title(tab,'Choose the scanner ZIP')
 await hit(tab,'Back to scan')
 at('Starting the bundled native scanner')
 const popup=browser.waitForTarget(t=>t.type()==='page'&&t!==tab.target()&&
  /^http:\/\/127\.0\.0\.1:\d+\//.test(t.url())&&new URL(t.url()).origin!==start.origin,{timeout:limit})
 await hit(tab,'Start local scanner')
 guide=await (await popup).page()
 observe(guide)
 await title(guide,'Review access')
 // Pairing asynchronously replaces the form. Wait for the named sources
 // before retaining any element handles from the permission screen.
 at('Matching both source names in the newly paired setup window')
 await guide.waitForFunction(names=>{
  const table=document.querySelector('.readout')?.textContent||''
  return names.every(n=>table.includes(n))
 },{timeout:20000},draft.tools.filter(t=>t.coverage!=='inside').map(t=>t.name))
 at('Confirming permissions on the synthetic sources')
 const gates=await guide.$$('input[type=checkbox][required]')
 assert.equal(gates.length,edition==='lab'?4:3)
 if(edition==='lab')assert.match(await guide.$eval('main',el=>el.textContent),/de-identified/)
 for(const [index,gate] of gates.entries()){
  at('Confirming permission '+(index+1))
  await gate.click()
  assert.ok(await gate.evaluate(el=>el.checked))
 }
 await guide.select('#mail-review','no')
 await hit(guide,'Continue')
 for(const [id,extent] of draft.run.plan.roots){
  at('Entering the fixture folder and source answers for '+id)
  await guide.waitForSelector('#extent',{visible:true,timeout:limit})
  assert.ok((await guide.$eval('h1',e=>e.textContent)).includes(id))
  const a=sample.sources[id]
  await chooseFolder(id,sourcePath(id))
  await fill(guide,'#export',a.export)
  await fill(guide,'#contents',a.contents)
  if(a.mail)await fill(guide,'#mail',a.mail)
  await fill(guide,'#extent',extent)
  await hit(guide,'Continue')
 }
 at('Measuring the records and approving the return ZIP')
 await title(guide,'Save the return ZIP')
 await chooseFolder('ZIP',output)
 await hit(guide,'Run inventory')
 await hit(guide,'Confirm and save ZIP')
 await title(guide,'Return to the questionnaire')
 const returned=await onlyZip(output)
 await guide.close()
 guide=null
 await tab.bringToFront()
 at('Importing the untouched scanner return')
 await title(tab,'Choose the scanner ZIP')
 await pick('Choose return ZIP',returned.file)
 await title(tab,'Reconcile the inventory')
 at('Correcting both quantities against the native measurements')
 const state=()=>tab.$eval('.reviewbox h2',e=>e.textContent)
 for(let n=0;n<2;n++){
  const before=await state()
  assert.equal(parseInt(before,10),2-n)
  at('Applying measured value '+(n+1))
  await hit(tab,'Use measured value')
  await tab.waitForFunction(old=>document.querySelector('.reviewbox h2')?.textContent!==old,{timeout:10000,polling:50},before)
 }
 assert.match(await state(),/Required checks passed/)
 at('Proceeding after the local checks pass')
 await tab.evaluate(()=>document.querySelectorAll('details').forEach(e=>{e.open=true}))
 await hit(tab,'Continue with local checks only')
 await title(tab,'Confirm your report')
 at('Downloading the final report')
 await tab.click('#reviewed')
 await hit(tab,'Download report')
 await title(tab,'Report ready')
 const report=await onlyZip(downloads)
 assert.equal(network.length,0)
 await mkdir(result)
 const proof={synthetic:true,edition:draft.edition,platform:process.platform,method,dialogs,permissions:gates.length,paired:true,
  image:win?process.env.ImageOS||'local':null,image_version:win?process.env.ImageVersion||null:null,
  engine:win?'Microsoft Edge':'Firefox rehearsal',version:agent.match(/(?:Edg|Firefox)\/([\d.]+)/)?.[1],
  package_sha256:artifact.zip_sha256,manifest_sha256:artifact.manifest_sha256??null,measurements:stats,
  corrections:2,scanner_return_sha256:digest(returned.data),report_sha256:digest(report.data),external_page_requests:network.length}
 await writeFile(join(result,'report.zip'),report.data,{flag:'wx'})
 await writeFile(join(result,'journey.json'),JSON.stringify(proof,null,2)+'\n',{flag:'wx'})
 console.log('Report generated',stats.files,'files',stats.bytes,'bytes',proof.report_sha256)
}
try{await run()}catch(error){
 // Page URLs contain local pairing codes. Avoid stack traces and request logs.
 console.error('Journey stopped at',stage,error.name)
 for(const page of [tab,guide])if(page)try{
  const state=await page.evaluate(()=>[document.querySelector('h1')?.textContent,
   document.querySelector('.reviewbox h2')?.textContent,
   ...[...document.querySelectorAll('button')].filter(e=>e.getClientRects().length).map(b=>b.textContent)])
  console.error(JSON.stringify(state).replace(/[\w-]{32,}/g,'[redacted]').slice(0,320))
 }catch{}
 process.exitCode=1
}finally{await browser?.close()}
