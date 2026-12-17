import {JSONParser} from '@streamparser/json'
import {blocks,byteLines,makeMapping,cleanObject,identify} from './observations.mjs'
import {fieldKey} from '../src/workflows.mjs'
import {MiB,requireSafe,portion} from './archives.mjs'
import {businessColumns,businessObjects} from './records.mjs'
import {repositoryEvidence} from './repository.mjs'
const decode=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes)
export function sumInto(target,counts){
 for(const [k,v] of Object.entries(counts))if(v>0)target[k]=k==='columns'?Math.max(target[k]||0,v):(target[k]||0)+v
}
export function tableProfile(ctx,path,doc){
 const mapping=makeMapping(ctx.rules,path,ctx.opaque)
 let sample='',width=0,columns,header,count=0
 const m=doc.metrics
 function start(){
  if(columns)sumInto(m,columns.result())
  columns=businessColumns();header=null;count=0
 }
 start()
 function row(values,spreadsheet=false){
  if(!values.some(v=>String(v??'').trim())&&values.length<=1)return
  requireSafe(values.length<=16384,'limited')
  if(sample.length<10000)sample+=values.join(' ').slice(0,10000-sample.length)+'\n'
  if(!spreadsheet){
   m.rows=(m.rows||0)+1
   m.columns=Math.max(m.columns||0,values.length)
   if(header&&values.length!==width)m.unevenRows=(m.unevenRows||0)+1
  }
  if(!header){
   header=Array.from(values,v=>fieldKey(String(v??'').slice(0,128)))
   width=header.length
   if(mapping){
    const labels=header.filter(Boolean)
    requireSafe(new Set(labels).size===labels.length)
   }
  }else m.dataRows=(m.dataRows||0)+1
  const obj=mapping&&count?Object.create(null):null
  for(let i=0;i<values.length;i++){
   const val=values[i]??'',occupied=typeof val==='string'?!!val.trim():true
   if(!occupied&&!spreadsheet)m.emptyCells=(m.emptyCells||0)+1
   columns.cell(count,i,occupied,count?'':header[i])
   if(obj&&header[i])obj[header[i]]=val
  }
  if(obj)mapping.accept(obj)
  columns.row(count++)
 }
 function finish(){
  sumInto(m,columns.result())
  if(mapping)doc.links=mapping.finish()
  identify(doc,sample)
 }
 return {row,start,finish}
}
async function readDelimited(file,suffix,table){
 const decoder=new TextDecoder('utf-8',{fatal:true})
 let delimiter=suffix==='tsv'||suffix==='tab'?'\t':''
 let quoted=false,afterQuote=false,cr=false,cell='',row=[],size=0
 function emit(){row.push(cell);cell='';afterQuote=false;requireSafe(row.length<=16384,'limited')}
 function end(){emit();table.row(row);row=[];size=0}
 function consume(text){
  if(!delimiter){
   const header=text.split(/[\r\n]/,1)[0].slice(0,8192)
   delimiter=header.includes(';')&&!header.includes(',')?';':','
  }
  for(const ch of text){
   if(cr){cr=false;if(ch==='\n')continue}
   requireSafe(++size<=8*MiB,'limited')
   if(quoted){
    if(ch==='"'){quoted=false;afterQuote=true}
    else cell+=ch
   }else if(ch===delimiter)emit()
   else if(ch==='\r'||ch==='\n'){end();cr=ch==='\r'}
   else if(ch==='"'&&afterQuote){quoted=true;afterQuote=false;cell+='"'}
   else if(ch==='"'&&!cell){quoted=true}
   else if(afterQuote)requireSafe(!ch.trim())
   else cell+=ch
  }
 }
 for await(const b of blocks(file))consume(decoder.decode(b,{stream:true}))
 consume(decoder.decode())
 requireSafe(!quoted)
 if(row.length||cell||afterQuote)end()
}
export async function inspectTable(file,suffix,path,ctx,key){
 const doc={metrics:{}},m=doc.metrics
 if(['csv','tsv','tab'].includes(suffix)){
  const t=tableProfile(ctx,path,doc)
  await readDelimited(file,suffix,t)
  requireSafe(m.rows>0)
  t.finish();m.tables=1
  return doc
 }
 const repository=repositoryEvidence('local-'+key)
 const mapping=makeMapping(ctx.rules,path,ctx.opaque)
 let sample='',count=0
 function json(value){
  count++
  if(!value||typeof value!=='object')return
  const repo=repository.read(value,path)
  if(Object.keys(repo).length){sumInto(m,repo);return}
  if(/(?:^|\/)(?:package-lock|npm-shrinkwrap)\.json$/i.test(path)){m.lockFiles=1;return}
  const nested=value.records??value.results??value.data
  const list=Array.isArray(nested)?nested:[value]
  sumInto(m,businessObjects(list))
  for(const entry of list){
   if(!entry||typeof entry!=='object'||Array.isArray(entry))continue
   if(sample.length<10000)sample+=Object.values(entry).filter(v=>typeof v==='string').join(' ').slice(0,10000-sample.length)+'\n'
   if(mapping)mapping.accept(cleanObject(entry))
  }
 }
 if(['jsonl','jsonlines','ndjson'].includes(suffix)){
  for await(const b of byteLines(file,16*MiB)){
   requireSafe(b,'limited')
   const line=decode(b).trim()
   if(line)json(JSON.parse(line))
  }
 }else{
  const header=new TextDecoder().decode(await portion(file,0,Math.min(file.size,4096))).trimStart()
  if(header.startsWith('[')){
   const parser=new JSONParser({paths:['$.*'],keepStack:false,stringBufferSize:65536})
   parser.onValue=({value})=>json(value)
   for await(const b of blocks(file))parser.write(b)
   if(!parser.isEnded)parser.end()
   requireSafe(parser.isEnded)
  }else{
   requireSafe(file.size<=64*MiB,'limited')
   json(JSON.parse(decode(await portion(file))))
  }
 }
 m.jsonRecords=count
 if(mapping)doc.links=mapping.finish()
 doc.repo=repository.snapshot(ctx.opaque)
 identify(doc,sample)
 return doc
}
