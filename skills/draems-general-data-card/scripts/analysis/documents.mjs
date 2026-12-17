import {SaxesParser} from 'saxes'
import {zipEntries,portion,MiB,bounds,privatePath,safeMember,requireSafe} from './archives.mjs'
const utf8=new TextDecoder('utf-8',{fatal:true})
export const wordCount=str=>str.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length||0
const officeFormats=new Set(['docx','docm','xlsx','xlsm','pptx','pptm'])
const tableFormats=new Set(['csv','tsv','csv.gz','tsv.gz'])
const jsonFormats=new Set(['json','jsonl','ndjson'])
export function canInspect(suffix,plugin,filename){
 return suffix==='pdf'||officeFormats.has(suffix)||tableFormats.has(suffix)||jsonFormats.has(suffix)||plugin.matches(suffix,filename)
}
export function csvShape(text,delimiter,columnsProfile){
 // Count fields without retaining their values. Quoted newlines stay in their row.
 let columns=0,rows=0,unevenRows=0,emptyCells=0,base=0,width=0
 let quoted=false,cell=false,started=false,closed=false,nonblank=false
 let label=''
 const field=()=>{
  columnsProfile?.cell(rows,width,cell,label)
  label='';width++;if(!cell)emptyCells++;cell=started=closed=false
 }
 const row=()=>{
  if(nonblank||width||started){
   field();columnsProfile?.row(rows);rows++;base||=width
   if(base!==width)unevenRows++
   columns=Math.max(columns,width)
  }
  label='';width=0;nonblank=cell=started=closed=false
 }
 for(let i=0;i<text.length;i++){
  const c=text[i]
  if(columnsProfile&&!rows&&label.length<=96&&c!=='"'&&(quoted||c!==delimiter&&c!=='\r'&&c!=='\n'))label+=c
  if(quoted){
   if(c==='"'){if(text[i+1]==='"'){i++;cell=true}else{quoted=false;closed=true}}
   else if(c.trim())cell=true
  }else if(c===delimiter){field();nonblank=true}
  else if(c==='\r'||c==='\n'){row();if(c==='\r'&&text[i+1]==='\n')i++}
  else if(c==='"'&&!started){quoted=started=nonblank=true}
  else if(c.trim()){requireSafe(!closed);cell=started=nonblank=true}
 }
 requireSafe(!quoted);row()
 requireSafe(rows>0)
 return {tables:1,rows,columns,unevenRows,emptyCells,...columnsProfile?.result()}
}
async function office(file,type,lab){
 const word=type.startsWith('doc'),sheet=type.startsWith('xls')
 const path=word?/^word\/document\.xml$/:sheet?/^xl\/worksheets\/sheet\d+\.xml$/:/^ppt\/slides\/slide\d+\.xml$/
 const seen=new Set(),out={}
 const add=(k,n=1)=>{out[k]=(out[k]||0)+n}
 let available=32*MiB
 for await(const e of zipEntries(file,12000)){
  if(!path.test(e.name))continue
  requireSafe(!seen.has(e.name)&&safeMember(e.name)&&!privatePath(e.name))
  seen.add(e.name)
  const data=await e.read(available);available-=data.length
  const parser=new SaxesParser({xmlns:false})
  let depth=0,textLevel=0
  parser.on('doctype',()=>requireSafe(false,'unsupported'))
  parser.on('opentag',tag=>{
   const name=tag.name.split(':').at(-1)
   requireSafe(++depth<=128,'limited')
   if(depth===1)requireSafe(name===(word?'document':sheet?'worksheet':'sld'))
   if(sheet){
    if(name==='row')add('sheetRows')
    if(name==='c')add('cells')
    if(name==='f')add('formulas')
   }else{
    if(name==='p')add('paragraphs')
    if(name==='tbl')add('wordTables')
    if(name==='t')textLevel=depth
   }
  })
  parser.on('closetag',()=>{if(depth===textLevel)textLevel=0;depth--})
  if(!lab)parser.on('text',s=>{if(textLevel)add('documentWords',wordCount(s))})
  parser.write(utf8.decode(data)).close()
  add(word?'documents':sheet?'sheets':'slides')
 }
 requireSafe(seen.size>0)
 if(sheet)add('workbooks')
 return out
}
export async function inspectDocument(file,suffix,filename,plugin,profile,pdf){
 if(suffix==='pdf'){
  requireSafe(file.size<=bounds.document,'limited')
  return pdf(await portion(file),profile.id)
 }
 if(officeFormats.has(suffix))return office(file,suffix,profile.id==='lab')
 if(plugin.binary?.includes(suffix))return plugin.readBinary(file,suffix)
 requireSafe(file.size<=(plugin.small?.includes(suffix)?2:8)*MiB,'limited')
 const text=utf8.decode(await portion(file))
 requireSafe(text.length&&!text.includes('\0'))
 if(tableFormats.has(suffix)){
  const first=text.split(/[\n\r]/,1)[0].slice(0,2000)
  return csvShape(text,suffix.startsWith('tsv')?'\t':(first.includes(';')&&!first.includes(',')?';':','),plugin.columns?.())
 }
 if(jsonFormats.has(suffix)){
  const records=suffix==='json'?JSON.parse(text):text.split(/\r?\n/).filter(s=>s.trim()).map(s=>JSON.parse(s))
  const list=Array.isArray(records)?records:[records]
  return {jsonRecords:list.length,...plugin.json?.(records,filename)}
 }
 const result=plugin.text?.(suffix,text,filename)
 requireSafe(result)
 return result
}
