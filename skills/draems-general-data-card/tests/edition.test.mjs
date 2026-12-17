import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {collect} from '../scripts/inventory.mjs'

const edition='general'
const example=new URL('../assets/examples/files.synthetic.json',import.meta.url)

async function fixture(t) {
 const temp=await mkdtemp(join(tmpdir(),'draems-'+edition+'-'))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const source=join(temp,'sample')
 await mkdir(source)
 const inputs=JSON.parse(await readFile(example,'utf8'))
 for(const [name,value] of Object.entries(inputs))await writeFile(join(source,name),Buffer.from(value))
 return {source,inputs,output:join(temp,'result.json')}
}

test('Full analysis of the synthetic general export returns the expected aggregate',async t=>{
 const {source,inputs,output}=await fixture(t)
 const result=await collect(edition,source,output,'--full')
 const saved=JSON.parse(await readFile(output,'utf8'))
 assert.equal(saved.profile,edition)
 assert.equal(result.files,Object.keys(inputs).length)
 for(const [key,value] of Object.entries({"businessRows": 2, "withId": 2, "withTime": 2})){
  assert.equal(saved.inventory.inspection.metrics[key],value,key)
 }
 for(const filename of Object.keys(inputs))assert(!JSON.stringify(saved).includes(filename))
})

test('Metadata preserves the input folder and an existing report',async t=>{
 const {source,inputs,output}=await fixture(t)
 await assert.rejects(collect(edition,source,join(source,'result.json')),/outside/)
 const result=await collect(edition,source,output)
 assert.equal(result.files,Object.keys(inputs).length)
 assert(!result.inspection)
 const before=await readFile(output)
 await assert.rejects(collect(edition,source,output),{code:'EEXIST'})
 assert.deepEqual(await readFile(output),before)
})
