// Entirely synthetic General cases. No user folders, services or environment credentials.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,readFile,writeFile,rm,stat,mkdir,readdir,symlink,unlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {gzipSync} from 'node:zlib'
import CFB from 'cfb'
import tar from 'tar-stream'
import {zip} from '../scripts/test-data.mjs'
import {generalScan} from '../scripts/analysis/general-scan.mjs'
import {domain} from '../scripts/analysis/general.mjs'
import {generalProfile} from '../scripts/src/general.mjs'
import {formatMap,readInventory} from '../scripts/src/engine.mjs'
import {evidenceProfile} from '../scripts/src/evidence.mjs'
import {makeRules} from '../scripts/src/workflows.mjs'
import {runGeneral} from '../scripts/general.mjs'

async function scan(files,rules={}){
 const run=generalScan(generalProfile,{domain,rules,hash(){const h=createHash('sha256');return {update:b=>h.update(b),digest:()=>h.digest('hex')}}})
 await run.batch(Object.entries(files).map(([path,data])=>{
  const blob=new Blob([data])
  return {path,size:blob.size,mtime:Date.UTC(2020,0,1),open:()=>blob}
 }))
 return run.finish()
}
const rules={workflow:'support',systems:[
 {system:'CRM',match:'leads',anchor:'ref',links:['contract','bill']},
 {system:'ERP',match:'worklog',anchor:'case',links:['contract_no','invoice']},
 {system:'Billing',match:'payments',anchor:'case',links:['contract','bill_id']}
]}
const connected={
 'leads.csv':'ref,contract,stage,date,customer_id\nsecret123,XX,opened,2018-05-04,z\nsecret456,YY,created,2019-01-03,z\n',
 'worklog.jsonl':'{"contract_no":"XX","invoice":"bill4","stage":"assigned"}\n{"contract_no":"YY","stage":"worked"}\n',
 'payments.json':JSON.stringify([{bill_id:'bill4',stage:'closed',result:'refunded'}, {bill_id:'YY',stage:'closed',result:'ok'}])
}
test('Transitive private references join three systems, identical reference values in other slots remain separate',async()=>{
 for(const data of [connected,Object.fromEntries(Object.entries(connected).reverse())]){
  const i=await scan(data,rules),c=i.inspection.evidence.cases
  assert.deepEqual([c.cases,c.systems,c.crossSystem,c.complete,c.unanchored,c.missingStage,c.missingOutcome],[2,3,2,1,1,1,1])
  assert.deepEqual(c.stageHits,[2,2,1])
  assert.deepEqual([c.links.matchedRows,c.links.unanchoredRows,c.links.ambiguousRows],[5,1,0])
  assert.deepEqual(c.links.pairs.map(p=>[p.first,p.second,p.cases]),[['CRM','ERP',2],['CRM','Billing',1],['ERP','Billing',1]])
  assert.doesNotMatch(JSON.stringify(i),/secret123|secret456|bill4|leads|contract_no|refunded/)
  assert.equal(evidenceProfile({inventory:i}).metrics.complete_cases.denominator,2)
 }
})
test('Conflicting primary IDs invalidate both cases even after a complete chain is found',async()=>{
 const data={...connected,'leads2/leads.tsv':'ref\tcontract\tstage\notherID\tXX\tclosed\n'}
 const c=(await scan(data,rules)).inspection.evidence.cases
 assert.deepEqual([c.cases,c.ambiguous,c.crossSystem,c.complete],[3,2,1,0])
 assert.deepEqual([c.links.ambiguousRows,c.links.matchedRows],[4,2])
 assert.throws(()=>makeRules({workflow:'support',anchor:'customer_id'}))
 assert.throws(()=>makeRules({workflow:'support',links:['account_id']}))
 assert.throws(()=>makeRules({workflow:'support',stages:['new','NEW']}))
})
test('Multiple files from one system, absent outcomes, invalid dates, unmapped sources and folder terms are separate',async()=>{
 const data={'CRM/opened.csv':'ticket_id,date,stage\nA,2019-02-29,opened\nA,,assigned\n',
  'CRM/closed.csv':'ticket_id,result,stage\nA,pending,closed\n',
  'CRM/assigned.txt':'unrelated','another.csv':'ticket_id,stage\nA,closed\n',
  'ERP/extra.jsonl':'{"ticket_id":"B","case_id":"C"}\n{"ticket_id":null}'}
 const c=(await scan(data,{workflow:'support'})).inspection.evidence.cases
 assert.deepEqual([c.cases,c.complete,c.missingStage,c.missingDate,c.missingOutcome,c.missingSystem,c.unmapped,c.invalid,c.unkeyed,c.allStages],[1,0,0,1,1,1,1,1,1,1])
 assert.equal(c.partial,true)
 const clipped=await scan(connected,{...rules,maxRows:2})
 assert.ok(clipped.inspection.evidence.cases.overflow>0)
 assert.equal(evidenceProfile({inventory:clipped}).metrics.complete_cases.value,null)
 assert.equal((await scan(connected)).inspection.evidence.cases,null)
})
test('Streaming handles a CSV larger than 8 MiB plus a quoted newline at a chunk boundary',async()=>{
 const data='id,date,note\n'+('1,2019-01-01,"first\nsecond"\r\n').repeat(720000)
 const {metrics:m,documents:d}= (await scan({'history.csv':data})).inspection
 assert.deepEqual([m.rows,m.dataRows,m.columns,d.failed],[720001,720000,3,0])
})
test('Sampling is stable across file order, covers separated strata and does not cap CSV',async()=>{
 const files=Object.fromEntries(Array.from({length:10},(_,i)=>[i+'.txt','word '.repeat(i+1)]))
 const tables=Object.fromEntries(Array.from({length:1001},(_,i)=>[i+'.csv','id\n'+i]))
 const a=(await scan({...files,...tables},{sample:2})).inspection
 assert.deepEqual([a.metrics.plainWords,a.metrics.dataRows,a.evidence.extra.sampledOut],[11,1001,8])
 const b=(await scan({'ordered.zip':await zip(Object.fromEntries(Object.entries(files).reverse()))},{sample:2})).inspection
 assert.deepEqual([b.metrics.plainWords,b.evidence.extra.sampledOut],[11,8])
})
test('Multipart ZIP, orphaned volumes, nested archives, protected files and limits are visible',async()=>{
 const raw=await zip({'docs/terms.txt':'terms','docs/.env':'private'})
 const cut=Math.floor(raw.length/2)
 const a=(await scan({'archive.zip.001':raw.subarray(0,cut),'archive.zip.002':raw.subarray(cut),'lost.zip.002':raw})).inspection
 assert.deepEqual([a.evidence.extra.multiPartSets,a.evidence.extra.orphanVolumes,a.archives.members,a.archives.excluded,a.metrics.plainWords],[1,1,1,1,1])
 let nested=raw
 for(let i=0;i<4;i++)nested=await zip({'part.zip':nested})
 const b=(await scan({'bundle.zip':nested})).inspection
 assert.deepEqual([b.archives.opened,b.evidence.limits.maxExpanded,b.metrics.plainWords],[5,20000000000,1])
 const c=(await scan({'bundle.zip':nested},{maxDepth:4})).inspection
 assert.equal(c.archives.skipped,1)
})
const owner='desk@example.invalid'
const eml=(id,from,to,body)=>['From: '+from,'To: '+to,'Date: Fri, 1 Feb 2019 10:00:00 +0000','Message-ID: <'+id+'@example.invalid>','MIME-Version: 1.0','Subject: Example','Content-Type: multipart/mixed; boundary="m"','','--m','Content-Type: text/plain','',''+body,'--m','Content-Type: application/octet-stream','Content-Transfer-Encoding: base64','Content-Disposition: attachment; filename="confidential.txt"','','YWJj','--m--',''].join('\r\n')
const one=eml('first',owner,'one@example.invalid','Original body')
const two=eml('second','two@example.invalid',owner,'Other text')
const mbox=list=>list.map(m=>'From sender@example.invalid Fri Feb 1 10:00:00 2019\n'+m).join('')
test('EML, MBOX, alternate body exports and decoded attachments use separate de-duplication domains',async()=>{
 const inv=await scan({'desk/first.eml':one,'desk/first.mbox':mbox([one]),'desk/second.mbox':mbox([two]),'separate.txt':'abc',
  'mirror.zip':await zip({'letter.txt':'Original body','attached.txt':'abc'})},{mailboxes:[{match:'desk',address:owner}]})
 const {metrics:m,evidence:e}=inv.inspection
 assert.deepEqual([m.messages,m.repeatedMessages,m.attachments,m.uniqueAttachments,m.savedAttachments,m.attachmentBytes,m.alternativeMailArchives],[2,1,2,1,1,3,1])
 assert.deepEqual([e.mailboxes[0].sent,e.mailboxes[0].received,e.mailboxes[0].alternatives,e.mailYears[2019]],[1,1,1,2])
 assert.equal(e.messageDates.first,'2019-02-01T10:00:00.000Z')
 assert.equal(e.messageDates.count,2)
 assert.doesNotMatch(JSON.stringify(inv),/confidential|example.invalid|Original body|YWJj|desk\//)
})
test('Mailbox streaming passes the old 2 MiB cap, estimates direction and separates mapped mailboxes',async()=>{
 const large=eml('third','other@example.invalid',owner,'word '.repeat(450000))
 const i=await scan({'customer.mbox':mbox([two,large])})
 const mb=i.inspection.evidence.mailboxes[0]
 assert.deepEqual([mb.owner,mb.received,mb.unknown],['inferred',2,0])
 const j=await scan({'alpha/msg.eml':one,'beta/msg.eml':one},{mailboxes:[{match:'alpha',address:owner},{match:'beta',address:'one@example.invalid'}]})
 assert.deepEqual(j.inspection.evidence.mailboxes.map(b=>[b.sent,b.received]),[[1,0],[0,1]])
})


function oldWord(text){
 const cfb=CFB.utils.cfb_new(),word=Buffer.alloc(1024),table=Buffer.alloc(32)
 word.writeUInt16LE(0xa5ec,0)
 word.writeUInt32LE(21,422)
 word.write(text,512,'utf16le')
 table[0]=2;table.writeUInt32LE(16,1);table.writeUInt32LE(text.length,9);table.writeUInt32LE(512,15)
 CFB.utils.cfb_add(cfb,'WordDocument',word);CFB.utils.cfb_add(cfb,'0Table',table)
 return CFB.write(cfb,{type:'buffer'})
}
test('Legacy Word, RTF, OpenDocument, stored creation dates, script and word language estimates',async()=>{
 const english='This is the record of a customer order and the list of items that will be shipped to the address we have on file. The company will provide the documents for the customer.'
 const spanish='En la empresa se realizan las operaciones para que todos los clientes reciban sus pedidos con la mayor rapidez. Los datos que se incluyen en el documento corresponden a las ventas del mes.'
 const odt=await zip({'content.xml':'<office:document-content><text:p>'+spanish+'</text:p></office:document-content>','meta.xml':'<office:document-meta><meta:creation-date>2004-01-03T00:00:00Z</meta:creation-date></office:document-meta>'})
 const inv=await scan({'sample.rtf':'{\\rtf1 '+english+'}','summary.odt':odt,'letter.doc':oldWord('This is a small legacy Word document.'),'fake.doc':'not a word file'})
 const {metrics:m,evidence:e}=inv.inspection
 assert.deepEqual([m.legacyDocs,m.openDocuments,e.years[2004],e.languages.eng,e.languages.spa],[2,1,1,1,1])
 assert.equal(evidenceProfile({inventory:inv}).metrics.english_document_share.value,.25)
})
test('Excel shared strings and OpenDocument workbook cells join a case across two exports',async()=>{
 const book=await zip({'xl/sharedStrings.xml':'<sst>'+['ticket_id','status','date','X','created','2019-01-01','assigned'].map(s=>'<si><t>'+s+'</t></si>').join('')+'</sst>',
 'xl/worksheets/sheet1.xml':'<worksheet><sheetData>'+[[0,1,2],[3,4,5],[3,6]].map(row=>'<row>'+row.map(n=>'<c t="s"><v>'+n+'</v></c>').join('')+'</row>').join('')+'</sheetData></worksheet>'})
 const ods=await zip({'content.xml':'<office:document-content><table:table>'+[['ticket_id','stage','result'],['X','closed','refund']].map(row=>'<table:table-row>'+row.map(s=>'<table:table-cell><text:p>'+s+'</text:p></table:table-cell>').join('')+'</table:table-row>').join('')+'</table:table></office:document-content>'})
 const {metrics:m,evidence:e}=(await scan({'CRM/start.xlsx':book,'ERP/end.ods':ods},{workflow:'support'})).inspection
 assert.deepEqual([m.workbooks,m.dataRows,e.cases.cases,e.cases.complete],[2,3,1,1])
})
test('Imports reject fabricated or inconsistent aggregates, discard unknown fields and keep identifiers private',async()=>{
 const inv=await scan(connected,rules)
 const c=inv.inspection.evidence.cases
 c.confidential='no'
 assert.ok(!JSON.stringify(readInventory(generalProfile,inv)).includes('confidential'))
 c.complete=3
 assert.throws(()=>readInventory(generalProfile,inv))
 c.complete=1
 inv.inspection.evidence.languages['unknown-person@example.invalid']=0
 assert.throws(()=>readInventory(generalProfile,inv))
 assert.ok(formatMap(generalProfile).size>=1581)
})
async function directories(t){
 const base=await mkdtemp(join(tmpdir(),'general-directory-test-'))
 t.after(()=>rm(base,{recursive:true,force:true}))
 const source=join(base,'selection'),output=join(base,'output')
 await mkdir(source)
 return {base,source,output}
}
test('Resumable worker scanner keeps its private checkpoints separate and reruns additions, modifications and rule changes',async t=>{
 const {source,output}=await directories(t)
 const options={sources:[source],output,rules,workers:1}
 for(const [path,data] of Object.entries(connected))await writeFile(join(source,path),data)
 await symlink(join(source,'leads.csv'),join(source,'alias'))
 await assert.rejects(runGeneral({...options,output:join(source,'reports')}),/separate output/)
 await assert.rejects(runGeneral({...options,onCheckpoint(){throw Error('interrupt')}}),/interrupt/)
 assert.deepEqual(await readdir(output),['private'])
 const result=await runGeneral({...options,workers:2})
 assert.equal(result.hits,1)
 assert.equal(result.card.inventory.skipped,1)
 assert.equal(result.card.inventory.inspection.evidence.cases.complete,1)
 assert.deepEqual((await readdir(result.folder)).sort(),['General Companies Data Card.pdf','profile.json','spec.json'])
 if(process.platform==='win32'){
  const shell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const aclResult=spawnSync(shell,['-NoProfile','-NonInteractive','-Command',`
   $ErrorActionPreference = 'Stop'
   $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
   $folder = $env:DRAEMS_TEST_DIRECTORY
   $acl = Get-Acl -LiteralPath $folder
   if (-not $acl.AreAccessRulesProtected) { throw 'Directory still inherits access' }
   foreach ($target in @($folder, (Join-Path $folder 'cache.sqlite'), (Join-Path $folder 'run.sqlite'), $env:DRAEMS_TEST_MANIFEST)) {
    $permissions = (Get-Acl -LiteralPath $target).Access
    if (@($permissions).Count -ne 1) { throw 'Unexpected ACL size' }
    $entry = @($permissions)[0]
    if ($entry.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value -ne $me -or
        $entry.FileSystemRights -ne 'FullControl' -or $entry.AccessControlType -ne 'Allow') { throw 'Unexpected access' }
   }
  `],{env:{...process.env,DRAEMS_TEST_DIRECTORY:join(output,'private'),DRAEMS_TEST_MANIFEST:result.manifest},encoding:'utf8'})
  assert.equal(aclResult.status,0,aclResult.stderr)
 }else{
  assert.equal((await stat(join(output,'private'))).mode&0o777,0o700)
  assert.equal((await stat(join(output,'private','cache.sqlite'))).mode&0o777,0o600)
 }
 assert.match(await readFile(result.manifest,'utf8'),/leads.csv/)
 assert.doesNotMatch((await readFile(join(output,'private','cache.sqlite'))).toString('latin1'),/secret123|secret456|bill4|refunded/)
 const prof=await readFile(join(result.folder,'profile.json'),'utf8')
 assert.doesNotMatch(prof,/leads.csv|secret123|secret456|bill4|refunded/)
 assert.equal(JSON.parse(prof).metrics.complete_cases.value,1)
 assert.equal((await readFile(join(result.folder,'General Companies Data Card.pdf'))).subarray(0,5).toString(),'%PDF-')
 assert.equal((await runGeneral(options)).hits,3)
 await writeFile(join(source,'payments.json'),'[]')
 await writeFile(join(source,'more.txt'),'test')
 const modified=await runGeneral(options)
 assert.equal(modified.hits,2)
 assert.equal(modified.card.inventory.inspection.evidence.cases.complete,0)
 await unlink(join(source,'more.txt'))
 const reset=await runGeneral({...options,rules:{...rules,minSystems:3}})
 assert.equal(reset.hits,0)
 assert.equal(reset.card.inventory.files,3)
 assert.equal((await runGeneral({...options,fresh:true})).hits,0)
})
test('Multiple source roots provide system mapping, independent files and matching duplicate bytes',async t=>{
 const {source,base,output}=await directories(t)
 const crm=join(source,'CRM'),erp=join(base,'ERP')
 await mkdir(crm);await mkdir(erp)
 await writeFile(join(crm,'events.csv'),'ticket_id,stage,date\nXX,created,2019-05-01\nXX,assigned,2019-05-02')
 await writeFile(join(erp,'events.csv'),'ticket_id,stage,outcome\nXX,closed,refunded')
 for(const dir of [crm,erp])await writeFile(join(dir,'same.txt'),'same content')
 const r=await runGeneral({sources:[crm,erp],output,workers:3,rules:{workflow:'support'}})
 assert.equal(r.card.inventory.inspection.evidence.cases.complete,1)
 assert.equal(r.card.inventory.inspection.digest.duplicates,1)
})
test('Native streaming TAR, compressed TAR, link exclusions and private cleanup',async t=>{
 const {source,output}=await directories(t)
 const pack=tar.pack()
 pack.entry({name:'./summary.txt'},'one sample text')
 pack.entry({name:'./.env'},'private')
 pack.entry({name:'other',type:'symlink',linkname:'summary.txt'})
 pack.finalize()
 const chunks=[]
 for await(const b of pack)chunks.push(b)
 const data=Buffer.concat(chunks)
 await writeFile(join(source,'items.tar'),data)
 await writeFile(join(source,'items.tar.gz'),gzipSync(data))
 const {card}=await runGeneral({sources:[source],output,workers:2})
 const r=card.inventory.inspection
 assert.deepEqual([r.archives.opened,r.archives.excluded,r.archives.members,r.metrics.plainWords],[2,4,2,3])
})
test('Optional 7-Zip reads only named members into memory, cleans up staged input',async t=>{
 const {source,base,output}=await directories(t)
 const bin=['7zz','7z'].find(name=>spawnSync(name,['i'],{stdio:'ignore'}).status===0)
 if(!bin){t.skip('Optional 7-Zip binary is unavailable');return}
 await writeFile(join(base,'sample.txt'),'One short message')
 assert.equal(spawnSync(bin,['a',join(source,'history.7z'),'sample.txt'],{cwd:base}).status,0)
 const r=(await runGeneral({sources:[source],output})).card.inventory.inspection
 assert.deepEqual([r.archives.opened,r.archives.members,r.metrics.plainWords],[1,1,3])
 assert.ok(!(await readdir(join(output,'private'))).some(n=>n.startsWith('volume-')))
})
