import {realpath,opendir,lstat,writeFile,open} from 'node:fs/promises'
import {constants,readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {basename,dirname,join,parse,relative,resolve,isAbsolute,sep} from 'node:path'
import {privatePath} from './analysis/archives.mjs'
import {pathToFileURL} from 'node:url'
import {schema} from './src/engine.mjs'
import {scanInventory} from './analysis/scan.mjs'
import {pdfMetrics} from './analysis/pdf.mjs'
import {editions} from './editions.mjs'
const kinds=editions.map(e=>e[0])
const usage='Use node inventory.mjs <'+kinds.join('|')+'> <folder> <output.json> [--hash|--full]'
// Open only after the profile's exclusion checks. Read through one descriptor
// and reject a file that has been replaced since enumeration.
export async function openSource(path,st){
 const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
 async function check(){
  const actual=await fd.stat()
  if(!actual.isFile()||actual.ino!==st.ino||actual.dev!==st.dev||actual.size!==st.size||actual.mtimeMs!==st.mtimeMs)throw Error('File changed.')
 }
 try{await check()}catch(err){await fd.close();throw err}
 return {size:st.size,close:()=>fd.close(),slice(start,end){
  return {async arrayBuffer(){
   const out=new Uint8Array(end-start)
   let n=0
   while(n<out.length){
    const read=await fd.read(out,n,out.length-n,start+n)
    if(!read.bytesRead)throw Error('File changed.')
    n+=read.bytesRead
   }
   await check()
   return out.buffer
  }}
 }}
}
export async function collect(id,folder,destination,flag='',options={}){
 if(!kinds.includes(id)||!folder||!destination||!['','--hash','--full'].includes(flag))throw Error(usage)
 const profile=(await import('./src/'+id+'.mjs'))[id+'Profile']
 const root=await realpath(folder)
 const parent=await realpath(dirname(resolve(destination)))
 const offset=relative(root,parent)
 if(!offset||!(offset==='..'||offset.startsWith('..'+sep)||isAbsolute(offset)))throw Error('Choose an output file outside the selected folder.')
 if(root===parse(root).root||(await lstat(folder)).isSymbolicLink()||!(await lstat(root)).isDirectory())throw Error('Choose a specific directory, not a drive root or symbolic link.')
 const mode=flag.slice(2)||'metadata'
 if(mode!=='metadata'&&privatePath(basename(root)))throw Error('Choose a folder outside protected locations.')
 const domain=mode==='full'?(await import('./analysis/'+id+'.mjs')).domain:null
 const counter=scanInventory(profile,{...options,mode,source:'Local directory walk',domain,
  hash(){const hash=createHash('sha256');return {update:b=>hash.update(b),digest:()=>hash.digest('hex')}},
  wasm:()=>readFileSync(new URL('../node_modules/libarchive-wasm/dist/libarchive.wasm',import.meta.url)),
  pdf:async(data,profile,collect)=>pdfMetrics(await import('pdfjs-dist/legacy/build/pdf.mjs'),data,profile,collect)
 })
 const entries=[]
 async function walk(dir,top=false){
  let handle
  try{handle=await opendir(dir)}catch{if(top)throw Error('The selected folder could not be opened.');counter.skip();return}
  try{
   for await (const item of handle){
    const config=['general','software','gaming'].includes(id)&&/^\.(github|gitlab|circleci|gitlab-ci\.ya?ml)$/i.test(item.name)
    if(item.name.startsWith('.')&&!config||item.isSymbolicLink()){counter.skip();continue}
    const path=join(dir,item.name)
    let st
    try{st=await lstat(path)}catch{counter.skip();continue}
    if(st.isDirectory())await walk(path)
    else if(st.isFile()){
     const key=relative(root,path).split(sep).join('/')
     if(counter.batch)entries.push({path:key,size:st.size,mtime:st.mtimeMs,st,open:()=>openSource(path,st)})
     else await counter.add(key,st.size,st.mtimeMs,()=>openSource(path,st))
    }
    else counter.skip()
   }
  }catch(error){
   if(!error.code)throw error
   counter.skip()
  }
 }
 await walk(root,true)
 if(counter.batch)await counter.batch(entries.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0))
 const inventory=counter.finish()
 await writeFile(destination,JSON.stringify({schema,profile:id,inventory},null,2)+'\n',{flag:'wx',mode:0o600})
 return inventory
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 try{
  if(![5,6].includes(process.argv.length))throw Error(usage)
  const data=await collect(...process.argv.slice(2))
  console.log(data.files+' file occurrences, '+data.bytes+' bytes, '+data.skipped+' skipped entries or directories.')
  if(data.inspection){
   const {digest:d,archives:a,documents:t}=data.inspection
   console.log(d.loose+' files hashed on disk, '+d.unhashed+' unhashed, '+a.members+' archive members read, '+d.unique+' distinct contents, '+d.duplicates+' exact repeats, '+t.analysed+' documents examined.')
   if(a.skipped||a.partial||t.skipped)console.log('Partial inspection. Check coverage in the card.')
  }
 }catch(error){
  console.error(error.code==='EEXIST'?'Output exists. Choose a new file.':error.message===usage||error.message?.startsWith('Choose ')?error.message:'Cannot finish the inventory. Check the source, dependencies and output permissions.')
  process.exitCode=1
 }
}
