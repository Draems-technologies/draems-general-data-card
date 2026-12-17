// An optional, wholly synthetic example. Only the files constructed here are read.
import {mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {writeReports} from './general.mjs'
import {collect} from './inventory.mjs'
import {cardSpec} from './src/engine.mjs'
import {generalProfile,generalReview} from './src/general.mjs'
import {examples,repositoryFiles,zip,page} from './test-data.mjs'

const output=new URL('../assets/examples/',import.meta.url)
const temp=await mkdtemp(join(tmpdir(),'example-card-'))
try{
 const {word,book,msg}=await examples()
 const records=repositoryFiles()
 const cases=records['cases.csv']
 delete records['cases.csv']
 const archive=await zip({
  ...records,
  'support/case.eml':msg,
  'support/report.docx':word,
  'support/log.xlsx':book,
  'support/guide.pdf':page(),
  'CRM/cases.csv':cases,
  'ERP/updates.csv':'case_id,stage,date\n10,created,2026-01-01\n10,assigned,2026-01-01\n11,assigned,2026-01-02\n',
  'src/example.py':'# An illustrative source file only\n',
  'src/.github/workflows/test.yml':'name: Example\n',
  'src/package-lock.json':'{"lockfileVersion":3}',
  'library.zip':await zip({'CRM/copy.csv':cases,'notice.txt':'Synthetic example only.'})
 })
 await mkdir(output,{recursive:true})
 const folder=join(temp,'selected')
 await mkdir(folder)
 await writeFile(join(folder,'Example.zip'),archive)
 const inventory=await collect('general',folder,join(temp,'inventory.json'),'--full',{rules:{workflow:'support'}})
 inventory.scope='Examples only'
 const spec=cardSpec(generalProfile,generalReview,{
  example:true,code:'ORG-0000DE01',years:{from:2026,to:2026},inventory,
  answers:{
   orgRecordMix:'Code plus business records',sector:'Software',scope:'Examples only',origin:'Our organisation',language:'English',
   orgUnit:'Reviewed code change',orgLinking:'Shared ID in one system',orgFiles:'Partly organised',orgSystems:'Separate exports',
   orgHost:'GitHub',orgRepo:'Source and tracker exports',orgTrace:'Issue to pull request',orgBusinessLink:'Manual matching',orgWorkflow:'Varies by item',
   orgOutcome:'For some items',orgHistory:'Some past versions',orgTesting:'Passing and failing tests',orgRebuild:'Setup recorded but untested',orgContext:'Sometimes',
   orgSource:'Earlier exports only',orgDuplicates:'Known but still mixed in',orgExport:'Partial export tested',orgPortable:'Links only',orgRefresh:'Weekly',orgUpdates:'Possible but untested',
   orgCodeRights:'Mixed or unresolved',orgSecrets:'Review pending',rights:'Further approval needed',onward:'Unknown',personal:'Review pending',redaction:'Unreviewed',delivery:'Controlled workspace',sample:'Examples only'
  },
  volumes:[{source:'GitHub',unit:'Pull or merge requests',count:2,basis:'Reported count'},{source:'Helpdesk',unit:'Support tickets',count:2,basis:'Reported count'}]
 })
 await writeFile(new URL('Example.zip',output),archive)
 await writeReports(fileURLToPath(output),spec,true)
 console.log('Synthetic General example ·',spec.inventory.inspection.metrics.matchedChains,'matched requests,',spec.inventory.inspection.digest.duplicates,'duplicate copies')
}finally{await rm(temp,{recursive:true,force:true})}
