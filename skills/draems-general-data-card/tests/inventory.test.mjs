import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {collect} from '../scripts/inventory.mjs'
test('Local inventory counts duplicate files without disclosing their names',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'card-test-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const root=join(dir,'fixture')
 await mkdir(root)
 for(const name of ['alpha-private.txt','beta-private.txt'])await writeFile(join(root,name),'Synthetic fixture')
 const result=await collect('general',root,join(dir,'inventory.json'),'--full')
 assert.equal(result.files,2)
 assert.equal(result.inspection.digest.duplicates,1)
 assert(!JSON.stringify(result).includes('alpha-private'))
})
