import PostalMime from 'postal-mime'
import {byteLines,language,yearOfDate,includesTerm} from './observations.mjs'
import {normalTerm} from '../src/workflows.mjs'
import {MiB,portion,requireSafe} from './archives.mjs'
const messageLimit=64*MiB,encoder=new TextEncoder(),decoder=new TextDecoder()
const cap=200000
const cleanAddress=s=>String(s||'').trim().toLowerCase()
export async function readMailbox(file,suffix,path,ctx){
 const {opaque,digest,rules}=ctx
 const match=rules.mailboxes.map((row,i)=>includesTerm(normalTerm(path),row.match.split(',').map(normalTerm))?i:-1).filter(n=>n>=0)
 // Unassigned mailboxes are isolated whenever explicit mailbox mappings exist.
 const box=match.length===1?match[0]+1:0
 const messages=[]
 let cut=0,broken=0,protectedParts=0
 const account=box&&rules.mailboxes[box-1].address
 const address=s=>cleanAddress(s)?opaque('address',cleanAddress(s)):''
 async function consume(data){
  if(!data||data.length>messageLimit||messages.length>=cap){cut++;return}
  try{
   const m=await PostalMime.parse(data,{maxNestingDepth:32,maxHeadersSize:512*1024})
   requireSafe(m.headers.some(h=>/^(message-id|date|subject|from|received|to|mime-version)$/.test(h.key)))
   const header=k=>m.headers.find(h=>h.key===k)?.value||''
   const text=(m.text||m.html?.slice(0,100000).replace(/<[^>]{0,1000}>/g,' ')||'').slice(0,10000)
   const bodies=[]
   for(const body of [m.text,m.html]){
    if(!body)continue
    for(const s of new Set([body,body.trimEnd(),body.trimEnd()+'\n',body.trimEnd()+'\r\n']))bodies.push(digest(encoder.encode(s)))
   }
   const attachments=[]
   for(const a of m.attachments){
    if(ctx.protectedName(a.filename||'attachment.bin')){protectedParts++;continue}
    const bytes=new Uint8Array(a.content)
    attachments.push({key:digest(bytes),size:bytes.length})
   }
   const mid=String(m.messageId||'').trim()
   const id=mid?opaque('mid',mid):opaque('fallback',JSON.stringify([header('date'),header('from'),m.subject||'',m.text||m.html||'',attachments.map(a=>a.key)]))
   const originals=[...(m.to||[]),...(m.cc||[])].slice(0,100).map(o=>address(o.address)).filter(Boolean)
   const year=yearOfDate(m.date)
   const utc=year&&/(?:[+-]\d{2}:?\d{2}|\b(?:UTC|GMT))\s*(?:\([^()]*\))?$/i.test(header('date'))&&Number.isFinite(Date.parse(m.date))?new Date(m.date).toISOString():null
   messages.push({id,from:address(m.from?.address),to:[...new Set(originals)],reply:!!(m.inReplyTo||m.references),year,utc,language:language(text),chars:text.length,words:(text.match(/[\p{L}\p{N}]+/gu)||[]).length,attachments,bodies})
  }catch{broken++}
 }
 if(suffix==='eml'||suffix==='emlx'){
  requireSafe(file.size<=messageLimit,'limited')
  let b=await portion(file)
  if(suffix==='emlx'){
   const i=b.indexOf(10),len=Number(decoder.decode(b.subarray(0,i)))
   requireSafe(i>0&&i<16&&Number.isInteger(len)&&len>0&&i+1+len<=b.length)
   b=b.subarray(i+1,i+1+len)
  }
  await consume(b)
 }else{
  let chunks=[],length=0,begun=false
  async function flush(){
   if(!begun)return
   if(length>messageLimit)cut++
   else{
    const whole=new Uint8Array(length)
    let offset=0
    for(const c of chunks){whole.set(c,offset);offset+=c.length}
    await consume(whole)
   }
   length=0;chunks=[]
  }
  for await(const line of byteLines(file,messageLimit)){
   if(line&&line[0]===70&&/^From \S{1,320} .{0,180}\d{4}\b/.test(decoder.decode(line.subarray(0,512)))){
    await flush();begun=true
   }else if(begun){
    length+=line?.length??messageLimit+1
    if(length<=messageLimit)chunks.push(line)
   }
  }
  requireSafe(begun)
  await flush()
 }
 requireSafe(messages.length+cut>0)
 return {box,owner:address(account),messages,cut,broken,protectedParts,mbox:suffix==='mbox'||suffix==='mbx',unmapped:!!(rules.mailboxes.length&&!box)}
}
export function mailboxTotals(){
 const stores=new Map(),attachments=new Map(),bodies=new Set(),loose=new Set(),packed=new Set(),archiveGroups=[]
 let declarations=0,unassigned=0
 function add(mail){
  if(!mail)return
  let box=stores.get(mail.box)
  if(!box){
   box={slot:mail.box,owner:mail.owner,seen:new Map(),eml:new Set(),exports:[],cut:0,broken:0,blocked:0,attempted:0}
   stores.set(mail.box,box)
  }
  box.cut+=mail.cut;box.broken+=mail.broken;box.blocked+=mail.protectedParts
  if(mail.unmapped)unassigned++
  box.attempted+=mail.messages.length
  const ids=new Set()
  for(const m of mail.messages){
   if(!mail.mbox)box.eml.add(m.id)
   ids.add(m.id)
   if(!box.seen.has(m.id))box.seen.set(m.id,m)
  }
  if(mail.mbox)box.exports.push(ids)
 }
 function track(key,member){(member?packed:loose).add(key)}
 function group(hashes){if(hashes.length)archiveGroups.push(hashes)}
 function finish(textStats){
  const out=[],metrics={}
  if(!stores.size)return {mailboxes:out,metrics}
  for(const box of [...stores.values()].sort((a,b)=>a.slot-b.slot)){
   const count=new Map(),known=new Set(box.eml)
   let sent=0,received=0,unknown=0,alternatives=0
   for(const m of box.seen.values())for(const k of m.to)count.set(k,(count.get(k)||0)+1)
   const candidates=[...count].sort((a,b)=>b[1]-a[1])
   const owner=box.owner||(candidates[0]?.[1]>1&&candidates[0][1]>(candidates[1]?.[1]||0)?candidates[0][0]:'')
   for(const m of box.seen.values()){
    if(owner&&m.from===owner)sent++
    else if(owner&&m.to.includes(owner))received++
    else unknown++
    if(m.reply)metrics.replies=(metrics.replies||0)+1
    textStats(m,'mail')
    for(const a of m.attachments){attachments.set(a.key,a.size);declarations++}
    for(const k of m.bodies)bodies.add(k)
   }
   for(const ids of box.exports){
    let overlap=0
    for(const k of ids)if(known.has(k))overlap++
    if(overlap&&overlap/ids.size>=.95)alternatives++
    for(const k of ids)known.add(k)
   }
   const messages=box.seen.size
   out.push({slot:box.slot,owner:box.owner?'declared':owner?'inferred':'unknown',messages,sent,received,unknown,repeated:box.attempted-messages,alternatives,cut:box.cut,broken:box.broken,blocked:box.blocked})
   metrics.messages=(metrics.messages||0)+messages
   metrics.repeatedMessages=(metrics.repeatedMessages||0)+box.attempted-messages
   metrics.partialMail=(metrics.partialMail||0)+box.cut+box.broken
  }
  const matches=k=>loose.has(k)||packed.has(k)
  return {mailboxes:out,metrics:{...metrics,unassignedMail:unassigned,attachments:declarations,uniqueAttachments:attachments.size,
   attachmentBytes:[...attachments.values()].reduce((a,b)=>a+b,0),
   savedAttachments:[...attachments.keys()].filter(matches).length,
   savedBodies:[...bodies].filter(matches).length,
   alternativeMailArchives:archiveGroups.filter(ks=>ks.filter(k=>attachments.has(k)||bodies.has(k)).length/ks.length>=.95).length}}
 }
 return {track,group,add,finish}
}
