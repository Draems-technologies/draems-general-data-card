import test from 'node:test'
import assert from 'node:assert/strict'
import {realpathSync,readFileSync,writeFileSync,mkdirSync,rmSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {readCard,formatMap,scannerFacts} from '../scripts/src/engine.mjs'
import {generalProfile as profile,generalReview as review} from '../scripts/src/general.mjs'

test('the scanner and offline edition classify the same formats',()=>{
 const table=JSON.parse(readFileSync(new URL('../references/formats.json',import.meta.url)))
 assert.deepEqual(Object.fromEntries(formatMap(profile)),table)
})

test('the Python report opens offline, without free text, paths or source names',{skip:!process.env.DRAEMS_PYTHON},async t=>{
 const dir=mkdtempSync(join(realpathSync(tmpdir()),'scanner test '))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const source=join(dir,'private-source'),output=join(dir,'report')
 mkdirSync(source)
 execFileSync(process.env.DRAEMS_PYTHON,['-I','-c',
  'import sys, zipfile; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr("confidential.txt","duplicate"); z.close()',
  join(source,'confidential.zip')])
 writeFileSync(join(source,'confidential.txt'),'duplicate')
 writeFileSync(join(source,'private.customersuffix'),'different')
 const script=fileURLToPath(new URL('../scripts/datacard.py',import.meta.url))
 execFileSync(process.env.DRAEMS_PYTHON,['-I','-B',script,'run','--source',source,'--output',output,'--workers','1'],{timeout:120000})
 const raw=JSON.parse(readFileSync(join(output,'spec.json')))
 raw.answers={secret:'confidential'}
 raw.draems.formats[0].note='confidential'
 const open=data=>readCard(profile,review,data)
 const card=open(raw),i=card.inventory
 assert.equal(i.files,3)
 assert.equal(i.scanner.files,4)
 assert.equal(i.scanner.members,1)
 assert.equal(i.scanner.unique,3)
 assert(i.formats.some(f=>f.suffix==='Other'))
 assert.equal(i.scanner.drawings,profile.id==='cad'?0:undefined)
 assert.deepEqual(open(card),card)
 assert(scannerFacts(i.scanner).some(([label,v])=>label==='Exact copies'&&v==='1'))
 assert.doesNotMatch(JSON.stringify(card),/private-source|confidential|customersuffix/)
 for(const change of [r=>r.draems.profile='other',r=>r.totals.held_files++,r=>r.totals.hashed_files=-1,
   r=>r.draems.formats[0].suffix='customersuffix',r=>r.draems.years[0].bytes++,r=>r.parts.archive_contents.files++]){
  const copy=structuredClone(raw)
  change(copy)
  assert.throws(()=>open(copy))
 }
 const edited=structuredClone(card)
 edited.inventory.scanner.members++
 assert.throws(()=>open(edited))
})
