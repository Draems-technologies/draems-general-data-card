import {SaxesParser} from 'saxes'
import CFB from 'cfb'
import {requireSafe,portion,zipEntries,MiB} from './archives.mjs'
import {identify,yearOfDate} from './observations.mjs'
import {tableProfile} from './tables.mjs'
import {wordCount} from './documents.mjs'

const classic=new Set(['doc','rtf'])
const modern=new Set(['docx','docm','dotx','dotm','xlsx','xlsm','xltx','xltm','pptx','pptm','ppsx','potx','odt','ods','odp','ott'])
export const isOffice=s=>classic.has(s)||modern.has(s)
const decoder=new TextDecoder('utf-8',{fatal:true})
function legacyWord(bytes){
 requireSafe([208,207,17,224,161,177,26,225].every((v,i)=>bytes[i]===v))
 const cfb=CFB.read(bytes,{type:'array'})
 const stream=name=>{
  const b=CFB.find(cfb,name)?.content
  requireSafe(b?.length)
  return Uint8Array.from(b)
 }
 const word=stream('WordDocument'),fib=new DataView(word.buffer)
 requireSafe(fib.getUint16(0,true)===0xa5ec)
 const flags=fib.getUint16(10,true)
 requireSafe(!(flags&0x8100),'encrypted')
 const table=stream(flags&512?'1Table':'0Table'),v=new DataView(table.buffer)
 let pos=fib.getUint32(418,true)
 const end=pos+fib.getUint32(422,true)
 requireSafe(end<=table.length&&pos<end)
 while(table[pos]===1)pos+=3+v.getUint16(pos+1,true)
 requireSafe(table[pos]===2)
 const bytesUsed=v.getUint32(pos+1,true),n=(bytesUsed-4)/12
 pos+=5
 requireSafe(Number.isInteger(n)&&n>=1&&n<=100000&&pos+bytesUsed<=end)
 let text=''
 for(let i=0;i<n&&text.length<200000;i++){
  const length=v.getUint32(pos+(i+1)*4,true)-v.getUint32(pos+i*4,true)
  const offset=v.getUint32(pos+4*(n+1)+i*8+2,true),compressed=!!(offset&0x40000000)
  const start=(offset&0x3fffffff)/(compressed?2:1),stop=start+length*(compressed?1:2)
  requireSafe(length>=0&&stop<=word.length)
  text+=new TextDecoder(compressed?'windows-1252':'utf-16le').decode(word.subarray(start,Math.min(stop,start+400000)))
 }
 return text.slice(0,200000)
}
function richText(b){
 const s=new TextDecoder('windows-1252').decode(b)
 requireSafe(/^\{\\rtf\d/.test(s))
 return s.replace(/\\'[a-fA-F0-9]{2}/g,x=>String.fromCharCode(parseInt(x.slice(2),16)))
  .replace(/\\u(-?\d{1,6})\??/g,(_,n)=>String.fromCharCode(+n&65535))
  .replace(/\\[a-z]+-?\d* ?|[{}]|\\[^\s]/gi,' ')
}
function parseXml(bytes,open,text,close){
 const parser=new SaxesParser({xmlns:false})
 let depth=0
 parser.on('doctype',()=>requireSafe(false,'unsupported'))
 parser.on('opentag',tag=>{requireSafe(++depth<=128,'limited');open(tag.name.split(':').at(-1),tag.attributes,depth)})
 parser.on('text',text);parser.on('cdata',text)
 parser.on('closetag',tag=>{close(tag.name.split(':').at(-1),depth);depth--})
 parser.write(decoder.decode(bytes)).close()
}
const numberOfColumn=ref=>{
 let n=0
 for(const c of (ref||'').match(/^[A-Z]+/)?.[0]||'')n=n*26+c.charCodeAt(0)-64
 return n-1
}
export async function inspectOffice(file,s,path,ctx){
 const doc={metrics:{}},m=doc.metrics
 if(classic.has(s)){
  requireSafe(file.size<=32*MiB,'limited')
  const bytes=await portion(file)
  const sample=s==='doc'?legacyWord(bytes):richText(bytes)
  m.legacyDocs=1;m.documentWords=wordCount(sample)
  identify(doc,sample);return doc
 }
 const entries=new Map()
 const od=s.startsWith('o'),xlsx=s.startsWith('xl'),ppt=s.startsWith('pp')||s==='potx'
 const target=od?/^content\.xml$/:xlsx?/^xl\/worksheets\/sheet\d+\.xml$/:ppt?/^ppt\/slides\/slide\d+\.xml$/:/^word\/document\.xml$/
 for await(const e of zipEntries(file,12000)){
  if(!target.test(e.name)&&!['meta.xml','docProps/core.xml','xl/sharedStrings.xml'].includes(e.name))continue
  requireSafe(!entries.has(e.name))
  entries.set(e.name,e)
 }
 let available=64*MiB,year=0,sample='',found=0
 async function part(entry){const data=await entry.read(available);available-=data.length;return data}
 const core=entries.get(od?'meta.xml':'docProps/core.xml')
 if(core){
  let capture=false
  parseXml(await part(core),n=>{capture=['created','creation-date'].includes(n)},v=>{if(capture)year=yearOfDate(v)},()=>{capture=false})
 }
 const strings=[]
 if(xlsx&&entries.has('xl/sharedStrings.xml')){
  let value='',active=false
  parseXml(await part(entries.get('xl/sharedStrings.xml')),n=>{if(n==='si')value='';active=n==='t'},v=>{if(active)value+=v},n=>{
   if(n==='si'){requireSafe(strings.length<500000,'limited');strings.push(value)}
   if(n==='t')active=false
  })
 }
 const table=xlsx||s==='ods'?tableProfile(ctx,path,doc):null
 const inc=k=>m[k]=(m[k]||0)+1
 for(const [name,entry] of entries){
  if(!target.test(name))continue
  found++
  let row=[],col=-1,value='',type='',capture=0,par=0
  if(xlsx){inc('sheets');table.start()}
  if(ppt)inc('slides')
  parseXml(await part(entry),(n,attrs,depth)=>{
   if(depth===1)requireSafe(n===(xlsx?'worksheet':od?'document-content':ppt?'sld':'document'))
   if(table){
    if(n==='table'){inc('sheets');table.start()}
    if(n==='row'||n==='table-row'){inc('sheetRows');row=[];col=-1}
    if(n==='c'||n==='table-cell'){
     inc('cells')
     col=attrs.r?numberOfColumn(attrs.r):col+1
     requireSafe(col>=0&&col<16384,'limited')
     type=attrs.t;value=attrs['office:date-value']||attrs['office:value']||''
     if(attrs['table:formula'])inc('formulas')
    }
    if(n==='f')inc('formulas')
    if(n==='v'||n==='t'||n==='p')capture=depth
   }else{
    if(n==='p'){inc('paragraphs');par=depth}
    if(n==='tbl'||n==='table')inc('wordTables')
    if(n==='page'&&s==='odp')inc('slides')
    if(n==='t')capture=depth
   }
  },str=>{
   if(table){if(capture)value+=str}
   else if(capture||od&&par){
    if(sample.length<10000)sample+=str.slice(0,10000-sample.length)+' '
    m.documentWords=(m.documentWords||0)+wordCount(str)
   }
  },(n,depth)=>{
   if(capture===depth)capture=0
   if(par===depth)par=0
   if(table&&(n==='c'||n==='table-cell')){
    if(type==='s'){requireSafe(/^\d+$/.test(value)&&+value<strings.length);value=strings[+value]}
    row[col]=value
   }
   if(table&&(n==='row'||n==='table-row'))table.row(row,true)
  })
 }
 requireSafe(found>0)
 if(table){m.workbooks=1;table.finish()}
 else{if(!ppt&&s!=='odp')m.documents=1;identify(doc,sample)}
 if(year)doc.year=year
 if(od)m.openDocuments=1
 return doc
}
