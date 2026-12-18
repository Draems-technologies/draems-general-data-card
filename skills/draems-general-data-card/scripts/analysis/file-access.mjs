// Files stay on the page. A saved WebKit document cannot reliably read a
// Blob inside a worker, even when the worker created the Blob itself.
// A fresh port per job keeps a replacement selection separate from the last.
export function serveFileRanges(rows){
 const {port1,port2}=new MessageChannel()
 let closed=false
 const snapshots=new Map()
 const meta=({name,size,lastModified,type})=>({name,size,lastModified,type})
 const selected=rows.map(({file,handle,...row})=>({...row,file:meta(file),handle:!!handle}))
 port1.onmessage=async({data})=>{
  const {id,index,start,end,refresh}=data
  try{
   if(!Number.isSafeInteger(index)||index<0||index>=rows.length)throw Error()
   const row=rows[index]
   if(refresh){
    const current=await row.handle.getFile()
    if(closed)return
    snapshots.set(index,current)
    port1.postMessage({id,meta:meta(current)})
    return
   }
   const file=snapshots.get(index)||row.file
   if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end>file.size)throw Error()
   const bytes=await file.slice(start,end).arrayBuffer()
   if(bytes.byteLength!==end-start)throw Error()
   if(!closed)port1.postMessage({id,bytes},[bytes])
  }catch{
   // Paths and platform error details never leave the page.
   if(!closed)port1.postMessage({id,unreadable:true})
  }
 }
 return {port:port2,selected,close(){closed=true;port1.close();snapshots.clear()}}
}

export function workerFiles(selected,port){
 if(!port)return selected
 const pending=new Map()
 let sequence=0
 const failed=()=>Object.assign(Error('The selected file could not be read.'),{name:'NotReadableError'})
 port.onmessage=({data})=>{
  const task=pending.get(data.id)
  if(!task)return
  pending.delete(data.id)
  if(data.unreadable)task.reject(failed())
  else task.resolve(data)
 }
 port.onmessageerror=()=>{
  for(const task of pending.values())task.reject(failed())
  pending.clear()
 }
 const request=payload=>new Promise((resolve,reject)=>{
  const id=++sequence
  pending.set(id,{resolve,reject})
  try{port.postMessage({id,...payload})}
  catch{pending.delete(id);reject(failed())}
 })
 return selected.map(({file,handle,...row},index)=>{
  const source=meta=>({...meta,slice(start=0,end=meta.size){
   return {size:end-start,async arrayBuffer(){
    const {bytes}=await request({index,start,end})
    if(bytes?.byteLength!==end-start)throw failed()
    return bytes
   }}
  }})
  return {...row,file:source(file),handle:handle?{async getFile(){
   return source((await request({index,refresh:true})).meta)
  }}:undefined}
 })
}
