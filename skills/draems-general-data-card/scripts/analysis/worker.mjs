import {Hash} from 'fast-sha256'
import {scanInventory} from './scan.mjs'
import {privatePath} from './archives.mjs'
import {workerFiles} from './file-access.mjs'
import {profile,domain} from 'edition'
const hex=Array.from({length:256},(_,i)=>i.toString(16).padStart(2,'0'))
let resolvePdf
self.onmessage=async({data})=>{
 if(data.type==='pdfResult'){resolvePdf?.(data);return}
 const {mode,wasmBytes,port}=data
 let last=0
 try{
  const files=workerFiles(data.files,port)
  const scan=scanInventory(profile,{mode,domain,rules:data.rules,wasm:()=>wasmBytes,
   hash(){
    const hash=new Hash()
    return {update:bytes=>hash.update(bytes),digest:()=>Array.from(hash.digest(),b=>hex[b]).join(''),clean:()=>hash.clean()}
   },
   pdf:bytes=>new Promise((resolve,reject)=>{
    resolvePdf=value=>{resolvePdf=null;if(value.reason)reject(value);else resolve(value.metrics)}
    self.postMessage({type:'pdf',bytes},[bytes.buffer])
   }),
   progress(held,bytes,members){
    const now=Date.now()
    if(now-last>150){last=now;self.postMessage({type:'progress',held,bytes,members})}
   }
  })
  const entries=[]
  for(const {file,relative} of files){
   // Some browsers drop webkitRelativePath on structured clone.
   const path=privatePath(relative)?relative:relative.split('/').slice(1).join('/')||file.name
   if(scan.batch)entries.push({path,size:file.size,mtime:file.lastModified,open:()=>file})
   else await scan.add(path,file.size,file.lastModified,()=>file)
  }
  if(scan.batch)await scan.batch(entries)
  self.postMessage({type:'complete',inventory:scan.finish()})
 }catch{self.postMessage({type:'error'})}
 finally{port?.close()}
}
