// Optional local readers used by the directory scanner. No member is ever extracted by name to disk.
import {createGunzip} from 'node:zlib'
import {Readable,Transform} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {createWriteStream} from 'node:fs'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import tar from 'tar-stream'
import {blocks} from './observations.mjs'
import {archiveEntries,requireSafe,MiB,safeMember,fault} from './archives.mjs'
const run=promisify(execFile)
async function* tarFiles(file,gzip,rules){
 const extract=tar.extract()
 let left=Math.min(rules.maxExpanded,file.size*rules.ratio)+64*MiB,failed
 const guard=new Transform({transform(chunk,_,cb){
  left-=chunk.length
  cb(left<0?fault('limited'):null,chunk)
 }})
 const done=pipeline(Readable.from(blocks(file)),...(gzip?[createGunzip()]:[]),guard,extract).catch(e=>{failed=e})
 try{
  let count=0
  for await(const stream of extract){
   requireSafe(++count<=100000,'limited')
   const header=stream.header
   const name=header.name.replace(/^(?:\.\/)+/,'')
   const length=header.size
   let used=false
   if(header.type!=='directory')yield {name,length,reason:header.type==='file'?null:'blocked',async read(max){
    requireSafe(Number.isSafeInteger(length)&&length>=0&&length<=max,'limited')
    used=true
    const bytes=Buffer.alloc(length)
    let n=0
    for await(const chunk of stream){n+=chunk.length;requireSafe(n<=length);bytes.set(chunk,n-chunk.length)}
    requireSafe(n===length)
    return bytes
   }}
   if(!used)stream.resume()
  }
  await done
  if(failed)throw failed
  requireSafe(count>0)
 }finally{if(!extract.destroyed)extract.destroy();await done}
}
async function seven(binary,args,maxBuffer){
 try{
  const {stdout}=await run(binary,args,{encoding:'buffer',timeout:120000,maxBuffer,windowsHide:true})
  return stdout
 }catch(err){
  if(err.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER'||err.killed)throw fault('limited')
  if(/password|encrypted/i.test(String(err.stderr)))throw fault('encrypted')
  throw fault('damaged')
 }
}
export function localArchives({binary,scratch,wasm}){
 return async function* external(file,name,parts,rules){
  if(/\.(tar|tar\.gz|tgz)$/i.test(name)){yield* tarFiles(file,!/\.tar$/i.test(name),rules);return}
  if(!binary){
   if(parts)throw fault('unsupported')
   yield* archiveEntries(file,name,wasm,100000,rules.ratio)
   return
  }
  // 7-Zip needs a seekable input. Copy only explicitly selected volumes into a private directory.
  const temp=await mkdtemp(join(scratch,'volume-'))
  try{
   const files=parts?.parts||[file]
   let first
   for(const [i,source] of files.entries()){
    const ext=parts?.kind==='parts'?'.part'+String(i+1).padStart(3,'0')+'.rar':parts?.kind==='rar'?(i?'.r'+String(i-1).padStart(2,'0'):'.rar'):name.match(/\.[a-z0-9]{1,10}$/i)?.[0]||'.bin'
    const path=join(temp,'archive'+ext)
    first??=path
    await pipeline(Readable.from(blocks(source)),createWriteStream(path,{mode:0o600,flags:'wx'}))
   }
   const flags=['-bd','-p-','-sccUTF-8','-spd','--',first]
   const list=String(await seven(binary,['l','-ba','-slt',...flags],16*MiB)).trimEnd().split(/\r?\n\r?\n+/)
   requireSafe(list.length<=100000,'limited')
   const names=new Set()
   for(const section of list){
    const attrs=new Map()
    for(const line of section.split(/\r?\n/)){
     const cut=line.indexOf(' = ')
     requireSafe(cut>0)
     const key=line.slice(0,cut)
     requireSafe(!attrs.has(key))
     attrs.set(key,line.slice(cut+3))
    }
    const raw=attrs.get('Path'),size=attrs.get('Size')
    if(attrs.get('Folder')==='+'||attrs.get('Attributes')?.startsWith('D'))continue
    requireSafe(raw&&/^\d+$/.test(size)&&!names.has(raw))
    names.add(raw)
    const length=Number(size),name=raw.replace(/^(?:\.\/)+/,'')
    const blocked=!safeMember(raw)||/^[@-]/.test(raw)||attrs.has('Symbolic Link')||attrs.has('Hard Link')||/\bl[rwx-]{9}/.test(attrs.get('Attributes')||'')
    yield {name,length,reason:blocked?'blocked':attrs.get('Encrypted')==='+'?'encrypted':null,async read(max){
     requireSafe(length<=max,'limited')
     const bytes=await seven(binary,['x','-so','-y',...flags,raw],Math.max(65536,length))
     requireSafe(bytes.length===length)
     return bytes
    }}
   }
  }finally{await rm(temp,{recursive:true,force:true})}
 }
}
