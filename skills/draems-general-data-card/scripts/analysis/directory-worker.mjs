import {workerData,parentPort} from 'node:worker_threads'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {generalScan} from './general-scan.mjs'
import {generalProfile} from '../src/general.mjs'
import {openSource} from '../inventory.mjs'
import {domain} from './general.mjs'
import {localArchives} from './native-archives.mjs'
import {pdfMetrics} from './pdf.mjs'
const wasm=()=>readFileSync(new URL('../../node_modules/libarchive-wasm/dist/libarchive.wasm',import.meta.url))
const scan=generalScan(generalProfile,{...workerData,domain,wasm,
 external:localArchives({...workerData,wasm}),
 hash(){const h=createHash('sha256');return {update:b=>h.update(b),digest:()=>h.digest('hex')}},
 pdf:async(bytes,id,collect)=>pdfMetrics(await import('pdfjs-dist/legacy/build/pdf.mjs'),bytes,id,collect)
})
const prepare=entry=>({...entry,open:()=>openSource(entry.absolute,entry.st)})
parentPort.on('message',async({entry,skip,role})=>{
 if(role)role.group=role.group.map(prepare)
 parentPort.postMessage(await scan.processFile(prepare(entry),skip,role))
})
