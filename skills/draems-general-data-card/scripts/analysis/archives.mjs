// Read members in memory only. Names are used for routing and safety checks.
// Never join a member name to a local path, run a file, or return a member name.
import {ArchiveReader,libarchiveWasm} from 'libarchive-wasm'
export const MiB=1048576
export const bounds={depth:3,member:64*MiB,container:96*MiB,unpacked:1024*MiB,ratio:200,entries:100000,central:16*MiB,document:24*MiB,perFormat:1000}
export function privatePath(path){
 const bits=path.replaceAll('\\','/').split('/')
 return bits.some(n=>/^(?:\.(?!github$|gitlab$|gitlab-ci\.ya?ml$|circleci$)|__MACOSX$|thumbs\.db$|id_(?:rsa|dsa|ecdsa|ed25519)|(?:client[_-]?secret|secrets?|credentials?|passwords?|passwd|tokens?|private[_-]?keys?|api[_-]?keys?|keystore|cookies?|auth)(?:[.\-_]|$))/i.test(n)||/\.(?:pem|pfx|p12|key|kdbx?|keystore|jks|gpg|pgp|ppk|ovpn|der|crt|cer|asc|mobileprovision)$/i.test(n))
}
export function safeMember(name){
 if(!name||name.length>4096||/^(?:[/\\]|[a-z]:)|[\x00-\x1f]/i.test(name))return false
 return !name.split(/[/\\]/).includes('..')
}
export function fault(code){return Object.assign(Error(code),{reason:code})}
export function requireSafe(ok,kind='damaged'){if(!ok)throw fault(kind)}
export async function portion(file,start=0,end=file.size){
 requireSafe(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&end>=start&&end<=file.size)
 requireSafe(typeof file.slice==='function')
 let data
 try{data=new Uint8Array(await file.slice(start,end).arrayBuffer())}
 catch{throw fault('unreadable')}
 requireSafe(data.length===end-start,'unreadable')
 return data
}
// Use bounded chunks for decompression and XML parsing. A byte-backed member
// needs no Blob or worker file I/O. Give callers of arrayBuffer an independent
// allocation so a transfer (for example to the PDF reader) cannot detach the ZIP.
function byteStream(bytes){
 let cursor=0
 return new ReadableStream({pull(controller){
  if(cursor===bytes.length){controller.close();return}
  const end=Math.min(cursor+65536,bytes.length)
  controller.enqueue(bytes.subarray(cursor,end))
  cursor=end
 }})
}
export function byteFile(bytes){
 return {size:bytes.byteLength,slice(start=0,end=bytes.byteLength){
  const part=bytes.subarray(start,end)
  return {size:part.byteLength,arrayBuffer:async()=>new Uint8Array(part).buffer,stream:()=>byteStream(part)}
 }}
}
const crcTable=Uint32Array.from({length:256},(_,x)=>{
 for(let j=0;j<8;j++)x=(x&1)?(x>>>1)^0xedb88320:x>>>1
 return x>>>0
})
function crc32(data){
 let crc=0xffffffff
 for(let i=0;i<data.length;i++)crc=crcTable[(crc^data[i])&255]^(crc>>>8)
 return (~crc)>>>0
}
async function expand(bytes,format,cap){
 const reader=byteStream(bytes).pipeThrough(new DecompressionStream(format)).getReader()
 const chunks=[]
 let size=0
 try{
  while(true){
   const {done,value}=await reader.read()
   if(done)break
   size+=value.length
   requireSafe(size<=cap,'limited')
   chunks.push(value)
  }
 }finally{await reader.cancel().catch(()=>{})}
 const data=new Uint8Array(size)
 let offset=0
 for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length}
 return data
}
const view=data=>new DataView(data.buffer,data.byteOffset,data.byteLength)
const u16=(v,p)=>v.getUint16(p,true)
const u32=(v,p)=>v.getUint32(p,true)
const u64=(v,p)=>{const n=Number(v.getBigUint64(p,true));requireSafe(Number.isSafeInteger(n),'limited');return n}
// Only the staff reader accepts Finder's transport envelope. Check both ZIP
// directories and every descriptor, including the records we will discard.
function transportExtra(bytes){
 const d=view(bytes),seen=new Set()
 for(let i=0;i<bytes.length;){
  requireSafe(i+4<=bytes.length)
  const tag=u16(d,i),n=u16(d,i+2)
  // Timestamps and Unix ownership only. No path overrides or link targets.
  requireSafe([0x5855,0x5455,0x7855,0x7875,0x000a].includes(tag)&&!seen.has(tag)&&n<=64)
  seen.add(tag);i+=4+n
  requireSafe(i<=bytes.length)
 }
}
async function transportRecord(file,local,pos,raw,flags,method,crc,packed,length){
 const record=view(await portion(file,local,local+30))
 requireSafe(u32(record,0)===0x04034b50&&u16(record,6)===flags&&u16(record,8)===method&&u16(record,26)===raw.length)
 const extra=u16(record,28),offset=local+30+raw.length+extra,descriptor=!!(flags&8)
 requireSafe(extra<=512&&offset+packed<=pos)
 const header=await portion(file,local+30,offset)
 requireSafe(raw.every((b,i)=>b===header[i]))
 transportExtra(header.subarray(raw.length))
 const values=[u32(record,14),u32(record,18),u32(record,22)]
 requireSafe(values.every((n,i)=>n===[crc,packed,length][i])||(descriptor&&values.every(n=>n===0)))
 let end=offset+packed
 if(descriptor){
  const marker=view(await portion(file,end,Math.min(end+16,pos)))
  const start=u32(marker,0)===0x08074b50?4:0
  requireSafe(u32(marker,start)===crc&&u32(marker,start+4)===packed&&u32(marker,start+8)===length)
  end+=start+12
 }
 return {offset,end}
}
export async function* zipEntries(file,limit=bounds.entries,ratio=bounds.ratio,strict=false){
 const tail=await portion(file,Math.max(0,file.size-65557)),v=view(tail)
 let e=tail.length-22
 while(e>=0&&(u32(v,e)!==0x06054b50||e+22+u16(v,e+20)!==tail.length))e--
 requireSafe(e>=0)
 const disks=file.disks||[0]
 requireSafe(u16(v,e+4)===disks.length-1&&u16(v,e+6)<disks.length&&(file.disks||u16(v,e+8)===u16(v,e+10)),'unsupported')
 let count=u16(v,e+10),size=u32(v,e+12),pos=u32(v,e+16)
 if(count===65535||size===0xffffffff||pos===0xffffffff){
  requireSafe(!file.disks,'unsupported')
  const loc=file.size-tail.length+e-20,locator=view(await portion(file,loc,loc+20))
  requireSafe(u32(locator,0)===0x07064b50&&u32(locator,16)===1,'unsupported')
  const off=u64(locator,8),z=view(await portion(file,off,off+56))
  requireSafe(u32(z,0)===0x06064b50&&u64(z,24)===u64(z,32))
  count=u64(z,32);size=u64(z,40);pos=u64(z,48)
 }
 requireSafe(count<=limit&&size<=bounds.central,'limited')
 pos+=disks[u16(v,e+6)]
 const central=await portion(file,pos,pos+size),c=view(central)
 let p=0,nextLocal=0
 if(strict)requireSafe(!file.disks&&u16(v,e+20)===0&&pos+size===file.size-22)
 for(let i=0;i<count;i++){
  requireSafe(u32(c,p)===0x02014b50)
  const flags=u16(c,p+8),method=u16(c,p+10),crc=u32(c,p+16),attr=u32(c,p+38)
  const nameLength=u16(c,p+28),extLength=u16(c,p+30),comment=u16(c,p+32)
  let packed=u32(c,p+20),length=u32(c,p+24),local=u32(c,p+42)
  const n=p+46,end=n+nameLength+extLength
  requireSafe(end+comment<=size&&nameLength<=4096,'limited')
  if([length,packed,local].includes(0xffffffff)){
   let k=n+nameLength
   while(k+4<=end&&u16(c,k)!==1)k+=4+u16(c,k+2)
   requireSafe(k+4<=end)
   const z=new DataView(c.buffer,c.byteOffset+k+4,u16(c,k+2))
   let j=0
   if(length===0xffffffff){length=u64(z,j);j+=8}
   if(packed===0xffffffff){packed=u64(z,j);j+=8}
   if(local===0xffffffff)local=u64(z,j)
  }
  requireSafe(u16(c,p+34)<disks.length,'unsupported')
  local+=disks[u16(c,p+34)]
  const raw=central.subarray(n,n+nameLength)
  const name=new TextDecoder().decode(raw).replaceAll('\\','/').replace(/^(?:\.\/)+/,'')
  p=end+comment
  const mode=(attr>>>16)&0xf000
  const descriptor=strict==='streamed-workbook',transport=strict==='final-report'
  const directory=name.endsWith('/')
  let verified
  if(transport){
   requireSafe(local===nextLocal&&comment===0&&extLength<=512)
   requireSafe(name===new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(raw)&&safeMember(name))
   requireSafe(!/[:\\\x7f]/.test(name)&&!name.split('/').slice(0,directory?-1:undefined).some(s=>!s||s==='.'||s==='..'))
   requireSafe((flags&~0x080e)===0&&(method===0||method===8)&&(!mode||mode===(directory?0x4000:0x8000)))
   requireSafe(!(attr&0x10)||directory)
   requireSafe(!directory||(!length&&!crc&&packed<=16))
   transportExtra(central.subarray(n+nameLength,end))
   verified=await transportRecord(file,local,pos,raw,flags,method,crc,packed,length)
   nextLocal=verified.end
  }else if(strict){
   requireSafe(name===new TextDecoder('utf-8',{fatal:true}).decode(raw)&&safeMember(name)&&!name.endsWith('/')&&mode!==0x4000)
   requireSafe((descriptor?flags===12&&method===8:(flags&~0x800)===0)&&local===nextLocal&&comment===0&&extLength===0)
   nextLocal=local+30+nameLength+packed+(descriptor?16:0)
   if(descriptor){
    // The workbook writer streams deflated parts with signed data descriptors.
    // Verify their actual CRC and sizes against the central directory.
    const tail=view(await portion(file,nextLocal-16,nextLocal))
    requireSafe(u32(tail,0)===0x08074b50&&u32(tail,4)===crc&&u32(tail,8)===packed&&u32(tail,12)===length)
   }
  }
  if(!transport&&(directory||mode===0x4000))continue
  const reason=mode&&mode!==0x8000&&!directory?'blocked':flags&1?'encrypted':![0,8].includes(method)?'unsupported':null
  async function offsetFor(max){
   if(reason)throw fault(reason)
   requireSafe(length<=max&&packed<=max+65536&&length<=Math.max(1,packed)*ratio,'limited')
   if(verified)return verified.offset
   const record=view(await portion(file,local,local+30))
   requireSafe(u32(record,0)===0x04034b50&&u16(record,8)===method&&u16(record,26)===nameLength&&!(u16(record,6)&1))
   if(strict)requireSafe(u16(record,6)===flags&&u16(record,28)===0&&u32(record,14)===(descriptor?0:crc)&&u32(record,18)===(descriptor?0:packed)&&u32(record,22)===(descriptor?0:length))
   const localName=await portion(file,local+30,local+30+nameLength)
   requireSafe(raw.every((b,j)=>b===localName[j]))
   const offset=local+30+nameLength+u16(record,28)
   requireSafe(offset+packed<=pos)
   return offset
  }
  yield {name,length,method,reason,directory,async *chunks(max){
   const offset=await offsetFor(max)
   let stream=file.slice(offset,offset+packed).stream(),checksum=0xffffffff,received=0
   if(method===8)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'))
   const reader=stream.getReader()
   try{
    for(;;){
     const {value,done}=await reader.read()
     if(done)break
     received+=value.length
     requireSafe(received<=length,'limited')
     for(const b of value)checksum=crcTable[(checksum^b)&255]^(checksum>>>8)
     yield value
    }
   }finally{await reader.cancel().catch(()=>{})}
   requireSafe(received===length&&((~checksum)>>>0)===crc)
  },async read(max){
   const offset=await offsetFor(max)
   const data=await portion(file,offset,offset+packed)
   const out=method===0?data:await expand(data,'deflate-raw',length)
   requireSafe(out.length===length&&crc32(out)===crc)
   return out
  }}
 }
 if(strict)requireSafe(p===size&&nextLocal===pos)
}
let library
async function* otherEntries(file,wasm,remaining){
 requireSafe(file.size<=bounds.container,'limited')
 const data=await portion(file)
 const m=await (library??=libarchiveWasm({wasmBinary:wasm(),print(){},printErr(){}}))
 const ptr=m.module._malloc(data.length)
 requireSafe(ptr,'limited')
 let handle
 try{
  m.module.HEAPU8.set(data,ptr)
  handle=m.read_new_memory(ptr,data.length)
  const reader=Object.assign(Object.create(ArchiveReader.prototype),{libarchive:m,archive:handle,pointer:ptr})
  let found=0
  for(;;){
   const entry=reader.nextEntryPointer()
   if(!entry)break
   requireSafe(++found<=remaining,'limited')
   const type=reader.getEntryFiletype(entry)
   if(type==='Directory'){reader.skipData();continue}
   const name=String(reader.getEntryPathname(entry)||'').replace(/^(?:\.\/)+/,'')
   const length=reader.getEntrySize(entry)
   const reason=type!=='File'||reader.getHardlinkTarget(entry)||reader.getSymlinkTarget(entry)?'blocked':reader.isEntryEncrypted(entry)?'encrypted':null
   let read=false
   yield {name,length,reason,async read(max){
    if(reason)throw fault(reason)
    requireSafe(Number.isSafeInteger(length)&&length>=0&&length<=max,'limited')
    const block=65536,buf=m.module._malloc(block)
    requireSafe(buf,'limited')
    try{
     const result=new Uint8Array(length)
     let used=0
     for(;;){
      const size=m.read_data(handle,buf,block)
      if(!size)break
      requireSafe(size>0&&used+size<=length,'damaged')
      result.set(m.module.HEAPU8.subarray(buf,buf+size),used)
      used+=size
     }
     requireSafe(used===length);read=true
     return result
    }finally{m.module._free(buf)}
   }}
   if(!read)reader.skipData()
  }
  requireSafe(found>0&&!m.error_string(handle))
 }finally{if(handle)m.read_free(handle);m.module._free(ptr)}
}
export async function* archiveEntries(file,name,wasm,left,ratio=bounds.ratio){
 if(/\.(?:zip|zipx|ifczip|f3z|jar|war)$/i.test(name)){yield* zipEntries(file,left,ratio);return}
 if(/\.(?:zst|lz4)$/i.test(name))throw fault('unsupported')
 if(/\.gz$/i.test(name)&&!/\.tar\.gz$/i.test(name)){
  const member=name.replace(/^.*[/\\]/,'').slice(0,-3)
  yield {name:member,async read(max){
   requireSafe(file.size<=bounds.container,'limited')
   return expand(await portion(file),'gzip',Math.min(max,file.size*ratio))
  }}
  return
 }
 yield* otherEntries(file,wasm,left)
}
