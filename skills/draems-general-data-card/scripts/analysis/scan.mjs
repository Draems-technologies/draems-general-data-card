import {localInventory,readInventory,formatMap,formatKey} from '../src/engine.mjs'
import {archiveEntries,bounds,privatePath,safeMember,requireSafe,portion,MiB,byteFile} from './archives.mjs'
import {canInspect,inspectDocument} from './documents.mjs'
import {reasonLabels} from './report.mjs'

const zeros=fields=>Object.fromEntries(fields.split(' ').map(k=>[k,0]))
const label=e=>Object.hasOwn(reasonLabels,e?.reason)?e.reason:'damaged'
export function scanInventory(profile,options={}){
 const {mode='metadata',source='Browser selection',hash,wasm,pdf,domain,progress=()=>{}}=options
 requireSafe(['metadata','hash','full'].includes(mode))
 if(mode==='full'&&domain?.createScan)return domain.createScan(profile,options)
 const meta=localInventory(profile,source),formats=formatMap(profile)
 const plugin=mode==='full'?domain(profile):null
 const digest=zeros('files bytes unique uniqueBytes looseUnique looseUniqueBytes')
 const archives=zeros('seen opened skipped members bytes excluded partial')
 const documents=zeros('eligible analysed skipped copies limited failed')
 const reasons=Object.fromEntries(Object.keys(reasonLabels).map(k=>[k,0]))
 const seen=new Map(),rows=new Map(),metrics={},analysed=new Set(),perType=new Map()
 let left=bounds.entries,expanded=0,bytesRead=0,held=0
 function addMetrics(values){
  for(const [k,n] of Object.entries(values||{}))if(n>0)metrics[k]=k==='columns'?Math.max(metrics[k]||0,n):(metrics[k]||0)+n
 }
 function track(suffix,size,key,member){
  if(!rows.has(suffix))rows.set(suffix,{suffix,loose:0,looseBytes:0,members:0,memberBytes:0,hashes:new Set()})
  const row=rows.get(suffix)
  row.hashes.add(key)
  if(member){row.members++;row.memberBytes+=size;archives.members++;archives.bytes+=size}
  else{row.loose++;row.looseBytes+=size}
  digest.files++;digest.bytes+=size
  if(!seen.has(key)){digest.unique++;digest.uniqueBytes+=size;seen.set(key,false)}
  if(!member&&!seen.get(key)){
   seen.set(key,true);digest.looseUnique++;digest.looseUniqueBytes+=size
  }
 }
 async function fingerprint(file){
  const h=hash()
  try{
   for(let p=0;p<file.size;p+=2*MiB){
    const block=await portion(file,p,Math.min(file.size,p+2*MiB))
    h.update(block);bytesRead+=block.length
    progress(held,bytesRead,archives.members)
   }
   return h.digest()
  }finally{h.clean?.()}
 }
 async function archive(file,path,level){
  archives.seen++
  if(level>=bounds.depth||left<=0||expanded>=bounds.unpacked){
   archives.skipped++;reasons.limited++;return
  }
  let partial=false,opened=false,containerBytes=0
  const prefix=path+'!/'
  try{
   for await(const entry of archiveEntries(file,path,wasm,left)){
    requireSafe(left>0,'limited')
    left--
    opened=true
    const name=entry.name?.replaceAll('\\','/')
    const cap=Math.min(bounds.member,bounds.unpacked-expanded,Math.max(1,file.size)*bounds.ratio-containerBytes)
    try{
     if(entry.reason)throw {reason:entry.reason}
     if(!safeMember(name)||privatePath(name))throw {reason:'blocked'}
     requireSafe(cap>=0&&(entry.length==null||entry.length<=cap),'limited')
     const data=await entry.read(cap)
     expanded+=data.length;containerBytes+=data.length
     await inspect(byteFile(data),prefix+name,level+1)
    }catch(error){reasons[label(error)]++;archives.excluded++;partial=true}
   }
   opened=true
  }catch(error){reasons[label(error)]++;partial=true}
  if(opened){archives.opened++;if(partial)archives.partial++}
  else archives.skipped++
 }
 async function inspect(file,path,level){
  const filename=path.split('/').at(-1)
  const suffix=formatKey(formats,filename),key=await fingerprint(file)
  track(suffix,file.size,key,level>0)
  if(!plugin)return
  plugin.observe?.(path,suffix,key)
  if(formats.get(suffix)==='Archive containers'||['ifczip','f3z','csv.gz','tsv.gz'].includes(suffix)){
   await archive(file,path,level)
   return
  }
  if(!canInspect(suffix,plugin,path))return
  documents.eligible++
  const keyType=key+':'+suffix
  if(analysed.has(keyType)){documents.copies++;return}
  if((perType.get(suffix)||0)>=bounds.perFormat){
   reasons.limited++;documents.skipped++;documents.limited++;return
  }
  perType.set(suffix,(perType.get(suffix)||0)+1)
  try{
   const values=await inspectDocument(file,suffix,path,plugin,profile,pdf)
   addMetrics(values);analysed.add(keyType);documents.analysed++
  }catch(e){
   const reason=label(e)
   documents.skipped++;reasons[reason]++
   if(reason==='limited')documents.limited++
   else documents.failed++
  }
 }
 return {
  skip(){meta.skip()},
  async add(path,size,mtime,open){
   path=path.replaceAll('\\','/')
   meta.add(path.split('/').at(-1),size,mtime)
   held++;progress(held,bytesRead,archives.members)
   if(mode==='metadata'||!Number.isSafeInteger(size)||size<0)return
   if(!safeMember(path)||privatePath(path)||formats.get(formatKey(formats,path.split('/').at(-1)))==='Restricted formats'){reasons.blocked++;return}
   let file
   try{
    file=await open()
    requireSafe(file.size===size)
    await inspect(file,path,0)
   }catch(error){reasons[label(error)]++}
   finally{await file?.close?.()}
  },
  finish(){
   const inventory=meta.finish()
   if(mode==='metadata')return inventory
   addMetrics(plugin?.finish?.())
   const list=Array.from(rows.values(),({hashes,...row})=>({...row,distinct:hashes.size})).sort((a,b)=>(b.loose+b.members)-(a.loose+a.members)||a.suffix.localeCompare(b.suffix))
   const inspection={version:1,profile:profile.id,mode,digest,archives,documents,reasons,formats:list,metrics}
   return readInventory(profile,{...inventory,inspection})
  }
 }
}
