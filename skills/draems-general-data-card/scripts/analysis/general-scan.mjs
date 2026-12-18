// An individual item yields replayable local evidence. Only the aggregate passes readInventory.
import {hmac} from 'fast-sha256'
import {makeRules} from '../src/workflows.mjs'
import {formatMap,formatKey,localInventory,readInventory} from '../src/engine.mjs'
import {archiveEntries,MiB,portion,privatePath,safeMember,requireSafe,byteFile} from './archives.mjs'
import {reasonLabels} from './report.mjs'
import {inspectDocument} from './documents.mjs'
import {inspectOffice,isOffice} from './office.mjs'
import {inspectTable,sumInto} from './tables.mjs'
import {repositoryEvidence} from './repository.mjs'
import {readMailbox,mailboxTotals} from './mailbox.mjs'
import {blocks,identify,caseSummary} from './observations.mjs'
import {signature,together,volumeSets} from './volumes.mjs'

const tables=new Set(['csv','tab','tsv','json','jsonl','jsonlines','ndjson'])
const mail=new Set(['eml','mbox','emlx','mbx'])
const text=new Set(['txt','md','html','htm','xhtml'])
const zeros=fields=>Object.fromEntries(fields.split(' ').map(k=>[k,0]))
const label=e=>Object.hasOwn(reasonLabels,e?.reason)?e.reason:'damaged'
const fileName=path=>path.split('/').at(-1)
const encoder=new TextEncoder()
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')
const order=(a,b)=>a.path<b.path?-1:a.path>b.path?1:0
const add=(m,key)=>m[key]=(m[key]||0)+1
function samplePlan(entries,limit,suffix,supported){
 const groups=new Map(),skip=new Set()
 for(const entry of entries){
  const ext=suffix(entry.path)
  if(!supported(ext,entry.path)||mail.has(ext)||tables.has(ext))continue
  if(!groups.has(ext))groups.set(ext,[])
  groups.get(ext).push(entry)
 }
 for(const group of groups.values()){
  if(group.length<=limit)continue
  group.sort(order)
  const selected=new Set()
  for(let i=0;i<limit;i++)selected.add(Math.floor((i+.5)*group.length/limit))
  group.forEach((v,i)=>{if(!selected.has(i))skip.add(v)})
 }
 return skip
}
export function generalScan(profile,options){
 const {hash,domain,wasm,pdf,progress=()=>{},source='Browser selection',cache,external,execute}=options
 const rules=makeRules(options.rules??(profile.id==='gaming'?{workflow:'gaming'}:{}))
 const salt=options.salt??crypto.getRandomValues(new Uint8Array(32))
 const formats=formatMap(profile),plugin=domain(profile),meta=localInventory(profile,source)
 const suffix=path=>formatKey(formats,fileName(path))
 const protectedName=p=>!safeMember(p)||privatePath(p)||formats.get(suffix(p))==='Restricted formats'
 const opaque=(name,value)=>hex(hmac(salt,encoder.encode(name+'\0'+value)).subarray(0,16))
 function digest(bytes){const h=hash();try{h.update(bytes);return h.digest()}finally{h.clean?.()}}
 const ctx={rules,opaque,digest,protectedName}
 const supported=(s,p)=>tables.has(s)||mail.has(s)||text.has(s)||s==='pdf'||isOffice(s)||plugin.matches(s,p)
 const container=s=>['Archive containers','Additional archives'].includes(formats.get(s))||s.endsWith('.gz')||s==='tar.lz'||s==='tar.lzma'
 const stats={held:0,bytes:0,members:0}
 const tick=()=>progress(stats.held,stats.bytes,stats.members)
 const d=zeros('files bytes unique uniqueBytes looseUnique looseUniqueBytes')
 const a=zeros('seen opened skipped members bytes excluded partial')
 const t=zeros('eligible analysed skipped copies limited failed')
 const reasons=Object.fromEntries(Object.keys(reasonLabels).map(k=>[k,0]))
 const seen=new Map(),kinds=new Map(),analysed=new Set(),m={},byFormat=new Map()
 const tracking=caseSummary(rules),inbox=mailboxTotals(),repository=repositoryEvidence()
 const languages={},years={},sources=zeros('document mail modified unavailable'),sample=zeros('units characters words withText')
 const extra=zeros('multiPartSets orphanVolumes sampledOut')
 const modified={first:null,last:null},mailYears={},fallbackDates=new Map()
 const messageDates={first:null,last:null,count:0}
 function fact(doc,type,mtime){
  if(doc.language){
   sample.units++;sample.characters+=doc.chars;sample.words+=doc.words
   if(doc.words)sample.withText++
   add(languages,doc.language)
  }
  if(doc.year){
   add(years,doc.year);sources[type]++
   if(type==='mail'){
    add(mailYears,doc.year)
    if(doc.utc){
     messageDates.count++
     if(!messageDates.first||doc.utc<messageDates.first)messageDates.first=doc.utc
     if(!messageDates.last||doc.utc>messageDates.last)messageDates.last=doc.utc
    }
   }
  }else if(mtime&&mtime>0&&new Date(mtime).getUTCFullYear()>=1900&&mtime<=Date.now()+86400000){
   sources.modified++;add(years,new Date(mtime).getUTCFullYear())
  }else sources.unavailable++
 }
 async function document(file,s,path,key){
  const doc={metrics:{}}
  if(mail.has(s))doc.mail=await readMailbox(file,s,path,ctx)
  else if(tables.has(s))return inspectTable(file,s,path,ctx,key)
  else if(isOffice(s))return inspectOffice(file,s,path,ctx)
  else if(s==='pdf'){
   requireSafe(file.size<=50*MiB,'limited')
   const {sampleText,createdYear,...metrics}=await pdf(await portion(file),'general',true)
   doc.metrics=metrics;identify(doc,sampleText||'',createdYear)
  }else if(text.has(s)){
   let sample=new TextDecoder().decode(await portion(file,0,Math.min(file.size,2*MiB)))
   requireSafe(!sample.includes('\0'))
   if(['html','htm','xhtml'].includes(s)){
    sample=sample.replace(/<[^>]{0,1024}>/g,' ')
    doc.metrics.htmlPages=1
   }else doc.metrics.plainWords=sample.match(/[\p{L}\p{N}]+/gu)?.length||0
   if(file.size>2*MiB)doc.metrics.partialText=1
   identify(doc,sample)
  }else doc.metrics=await inspectDocument(file,s,path,plugin,profile,pdf)
  return doc
 }
 async function fingerprint(file){
  const h=hash()
  try{
   for await(const b of blocks(file,2*MiB)){h.update(b);stats.bytes+=b.length;tick()}
   return h.digest()
  }finally{h.clean?.()}
 }
 async function unpack(node,file,name,level,budget,parts=null){
  node.archive=true;node.children=[];node.excluded=[]
  if(level>=rules.maxDepth||budget.left<=0||budget.bytes>=rules.maxExpanded){node.error='limited';return}
  let local=0
  try{
   const useExternal=external&&(parts||/\.(?:tar|tar\.gz|tgz|rar|arj|cab|7z|lz[ha]|z|bz2|xz|zst|lz4)$/i.test(name)||file.size>96*MiB&&!/\.(?:zipx?|jar|war)$/i.test(name))
   let entries=useExternal?external(file,name,parts,rules):archiveEntries(file,name,wasm,budget.left,rules.ratio)
   let plan=null
   if(!useExternal&&/\.(?:zipx?|jar|war|ifczip|f3z)$/i.test(name)){
    const listed=[]
    for await(const entry of entries){entry.path=entry.name;listed.push(entry)}
    plan=samplePlan(listed.filter(e=>!e.reason&&!protectedName(e.path)),rules.sample,suffix,supported)
    entries=listed
   }
   for await(const entry of entries){
    requireSafe(budget.left>0,'limited');budget.left--
    node.opened=true
    const path=entry.name?.replaceAll('\\','/')
    try{
     if(entry.reason)throw {reason:entry.reason}
     if(!path||protectedName(path))throw {reason:'blocked'}
     const cap=Math.min(rules.maxMember,rules.maxExpanded-budget.bytes,file.size*rules.ratio-local)
     requireSafe(cap>=0&&(entry.length==null||entry.length<=cap),'limited')
     const data=await entry.read(cap)
     requireSafe(data.length<=cap,'limited')
     budget.bytes+=data.length;local+=data.length
     stats.members++;tick()
     const full=name+'!/'+path
     const ext=suffix(full)
     const count=add(budget.kinds,ext)
     const skip=plan?plan.has(entry):count>rules.sample&&!mail.has(ext)&&!tables.has(ext)
     const child=await inspect(byteFile(data),full,level+1,budget,skip)
     node.children.push(child)
    }catch(error){node.excluded.push(label(error))}
   }
   node.opened=true
  }catch(error){node.error=label(error)}
 }
 async function inspect(file,path,level,budget,skip,role){
  const s=suffix(path)
  const node={path,suffix:s,size:file.size,key:await fingerprint(file)}
  if(role){
   if(role.missing){node.orphan=true;node.archive=true;node.error='unsupported'}
   else if(role.leader){
    node.multipart=true
    try{
     await together(role.group,role.kind,async(combined,parts)=>{
      const kind=await signature(combined)
      if(!kind&&!container(suffix(role.base)))throw {reason:'unsupported'}
      const title=container(suffix(role.base))?role.base:role.base+'.'+kind
      if(['rar','parts'].includes(role.kind)&&!external)throw {reason:'unsupported'}
      await unpack(node,combined,title,level,budget,['rar','parts'].includes(role.kind)?{kind:role.kind,parts}:null)
     })
    }catch(e){node.archive=true;node.error=label(e)}
   }
   return node
  }
  const magic=s==='Other'||s==='No suffix'?await signature(file):''
  if(container(s)||magic)await unpack(node,file,magic?path+'.'+magic:path,level,budget)
  else if(supported(s,path)){
   node.eligible=true
   if(skip){node.error='limited';node.sampledOut=true}
   else try{node.doc=await document(file,s,path,node.key)}
   catch(error){node.error=label(error)}
  }
  return node
 }
 function apply(node,member=false,mtime=0){
  const {key,size,suffix:s,path,doc}=node
  if(!kinds.has(s))kinds.set(s,{suffix:s,loose:0,looseBytes:0,members:0,memberBytes:0,hashes:new Set()})
  const k=kinds.get(s)
  k.hashes.add(key)
  if(member){k.members++;k.memberBytes+=size;a.members++;a.bytes+=size}
  else{k.loose++;k.looseBytes+=size}
  d.files++;d.bytes+=size
  if(!seen.has(key)){d.unique++;d.uniqueBytes+=size;seen.set(key,false)}
  if(!member&&!seen.get(key)){d.looseUnique++;d.looseUniqueBytes+=size;seen.set(key,true)}
  inbox.track(key,member)
  if(node.archive){
   a.seen++
   if(node.multipart)extra.multiPartSets++
   if(node.orphan)extra.orphanVolumes++
   if(node.error)reasons[node.error]++
   if(!node.opened){a.skipped++;return}
   a.opened++
   if(node.error||node.excluded.length||node.children.some(c=>c.archive&&c.error))a.partial++
   for(const error of node.excluded){a.excluded++;reasons[error]++}
   inbox.group(node.children.filter(c=>!c.archive).map(c=>c.key))
   for(const child of node.children)apply(child,true)
   return
  }
  tracking?.folder(path)
  if(!node.eligible)return
  t.eligible++
  if(!byFormat.has(s))byFormat.set(s,{suffix:s,...zeros('analysed copies failed limited sampledOut')})
  const report=byFormat.get(s),id=key+':'+s+(doc?.mail?':'+doc.mail.box:'')
  if(doc&&!doc.mail&&!doc.year){
   const valid=mtime&&mtime>0&&new Date(mtime).getUTCFullYear()>=1900&&mtime<=Date.now()+86400000
   fallbackDates.set(id,Math.min(fallbackDates.get(id)??Infinity,valid?mtime:Infinity))
  }
  if(analysed.has(id)){t.copies++;report.copies++;return}
  if(!doc){
   t.skipped++;reasons[node.error||'damaged']++
   if(node.error==='limited'){t.limited++;report.limited++}
   else{t.failed++;report.failed++}
   if(node.sampledOut){report.sampledOut++;extra.sampledOut++}
   return
  }
  analysed.add(id);t.analysed++;report.analysed++
  sumInto(m,doc.metrics)
  if(doc.mail)inbox.add(doc.mail)
  else fact(doc,'document',0)
  if(doc.repo)repository.merge(doc.repo)
  if(doc.links)tracking?.add(doc.links)
 }
 async function process(entry,skip=false,role){
  const {path,size,mtime,open}=entry
  if(protectedName(path)||role?.group.some(e=>protectedName(e.path)))return {error:'blocked'}
  let file
  try{
   const cached=cache?.get(entry,skip,role)
   if(cached)return cached
   if(execute){
    const result=await execute(entry,skip,role)
    if(result.key)cache?.put(entry,skip,role,result)
    return result
   }
   const budget={bytes:0,left:100000,kinds:Object.create(null)}
   file=await open()
   requireSafe(file.size===size)
   const result=await inspect(file,path,0,budget,skip,role)
   cache?.put(entry,skip,role,result)
   return result
  }catch(e){if(e?.fatal||cache&&e?.code?.startsWith('ERR_SQLITE'))throw e;return {error:label(e)}}
  finally{await file?.close?.()}
 }
 function commit(entry,result){
  meta.add(fileName(entry.path),entry.size,entry.mtime)
  if(entry.mtime>0&&Number.isFinite(new Date(entry.mtime).getTime())){
   const date=new Date(entry.mtime).toISOString().slice(0,10)
   if(!modified.first||date<modified.first)modified.first=date
   if(!modified.last||date>modified.last)modified.last=date
  }
  options.onResult?.(entry,result)
  if(result.key)apply(result,false,entry.mtime)
  else reasons[result.error]++
  stats.held++;tick()
 }
 return {processFile:process,skip(){meta.skip()},async add(path,size,mtime,open){
  if(!Number.isSafeInteger(size)||size<0){meta.skip();return}
  const entry={path:path.replaceAll('\\','/'),size,mtime,open}
  commit(entry,await process(entry))
 },async batch(entries){
  const plan=samplePlan(entries.filter(e=>!protectedName(e.path)),rules.sample,suffix,supported)
  const roles=volumeSets(entries)
  const workers=Math.max(1,Math.min(16,options.workers||1))
  for(let i=0;i<entries.length;i+=workers){
   const group=entries.slice(i,i+workers)
   const results=await Promise.all(group.map(e=>process(e,plan.has(e),roles.get(e))))
   group.forEach((e,j)=>commit(e,results[j]))
  }
 },finish(){
  const inventory=meta.finish()
  for(const stamp of fallbackDates.values())if(Number.isFinite(stamp)){
   sources.unavailable--;sources.modified++;add(years,new Date(stamp).getUTCFullYear())
  }
  const mb=inbox.finish(fact)
  sumInto(m,mb.metrics);sumInto(m,repository.finish())
  const cases=tracking?.finish(t.skipped||inventory.files>d.files-a.members||inventory.skipped||a.partial||a.skipped)||null
  const evidence={version:1,sample,years,mailYears,messageDates,sources,modified,languages,cases,mailboxes:mb.mailboxes,extra,
   limits:{sample:rules.sample,maxRows:rules.maxRows,maxDepth:rules.maxDepth,maxExpanded:rules.maxExpanded,maxMember:rules.maxMember,ratio:rules.ratio},
   byFormat:[...byFormat.values()].sort((x,y)=>x.suffix.localeCompare(y.suffix))}
  const list=Array.from(kinds.values(),({hashes,...row})=>({...row,distinct:hashes.size})).sort((x,y)=>(y.loose+y.members)-(x.loose+x.members)||x.suffix.localeCompare(y.suffix))
  const inspection={version:1,profile:profile.id,mode:'full',digest:d,archives:a,documents:t,reasons,formats:list,metrics:m,evidence}
  return readInventory(profile,{...inventory,inspection})
 }}
}
