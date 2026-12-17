import {fieldKey,normalTerm,systemRoles,workflowPresets} from '../src/workflows.mjs'
import {createCaseMatcher} from './cases.mjs'
import {francAll} from 'franc-min'
import {portion,MiB,requireSafe} from './archives.mjs'

const dictionaries={
 eng:'the and with from that for this are have our will were was you which not their your been an to of in is on by',deu:'der die das den dem mit und für ist sind von auf eine ein im zu des nicht sich wir',
 spa:'los las con del para una que por esta este como son en la el una se de un',fra:'les des pour dans avec une est sur et qui nous par du au de la le en',
 ita:'della dei per che con una nel alla gli sono come delle non il la di',por:'para dos das uma com que por como são não nos da do em as os',
 nld:'het een van met voor zijn niet dat wordt bij deze en op',pol:'jest oraz dla się przez jako nie tym lub przy',ron:'pentru care din este sunt sau prin de la cu si',tur:'bir ile için ve bu olan olarak daha',swe:'och för som att den med till det av har',rus:'для что это как при или из по на от и в не'
}
const scriptTags=[['jpn',/[\p{Script=Hiragana}\p{Script=Katakana}]/u],['kor',/\p{Script=Hangul}/u],['cmn',/\p{Script=Han}/u],['ara',/\p{Script=Arabic}/u],['hin',/\p{Script=Devanagari}/u],['ell',/\p{Script=Greek}/u],['heb',/\p{Script=Hebrew}/u]]
export function language(text){
 const s=text.slice(0,10000).toLowerCase(),letters=s.match(/\p{L}/gu)?.length||0
 if(!letters)return 'empty'
 if(letters<60)return 'short'
 const [best,second]=francAll(s)
 if(!best||best[0]==='und')return 'uncertain'
 const tag=best[0]
 if(scriptTags.some(([code,rx])=>tag===code&&rx.test(s)))return tag
 const words=new Set(s.match(/\p{L}+/gu))
 if(dictionaries[tag]?.split(' ').filter(x=>words.has(x)).length>=3&&(!second||best[1]-second[1]>.03))return tag
 return 'uncertain'
}
const latest=new Date().getUTCFullYear()
export function yearOfDate(s){
 if(typeof s!=='string')return 0
 const v=s.trim(),m=v.match(/^(\d{4})-([01]\d)-([0-3]\d)(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/i)
 if(!m)return 0
 const y=+m[1],day=v.slice(0,10)
 if(y<1900||y>latest||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)return 0
 return y
}
export function identify(d,text,year=0){
 if(text!=null){
  const s=text.slice(0,10000)
  d.language=language(s)
  d.chars=s.length
  d.words=(s.match(/[\p{L}\p{N}]+/gu)||[]).length
 }
 if(Number.isInteger(year)&&year>=1900&&year<=latest)d.year=year
}
export async function* blocks(file,width=MiB){
 for(let pos=0;pos<file.size;pos+=width)yield await portion(file,pos,Math.min(file.size,pos+width))
}
export async function* byteLines(file,max=64*MiB){
 let tail=[],length=0
 function flush(){
  const data=length>max?null:new Uint8Array(length)
  let p=0
  if(data)for(const b of tail){data.set(b,p);p+=b.length}
  tail=[];length=0
  return data
 }
 for await(const b of blocks(file)){
  let start=0
  while(start<b.length){
   const end=b.indexOf(10,start),stop=end<0?b.length:end+1
   length+=stop-start
   if(length<=max)tail.push(b.subarray(start,stop))
   if(end>=0)yield flush()
   start=stop
  }
 }
 if(length)yield flush()
}
const alias=s=>s.split(',').map(fieldKey).filter(Boolean)
export const includesTerm=(text,tokens)=>tokens.some(t=>t&&(' '+text+' ').includes(' '+t+' '))
const present=v=>typeof v==='string'||typeof v==='number'||typeof v==='boolean'?String(v).trim():''
const usable=v=>!!v&&!/^(?:n\/?a|unknown|none|null|undefined|[-?]+|not available|not applicable)$/i.test(v)
export function makeMapping(rules,path,opaque){
 if(rules.workflow==='off')return null
 const terms=rules.stages.map(s=>s.split(',').map(normalTerm))
 const source=normalTerm(path.split('!/').at(-1))
 const paths=rules.systems.filter(s=>includesTerm(source,s.match.split(',').map(normalTerm)))
 const systemKeys=['system','sourcesystem','source','systemname']
 const maps=rules.systems.map(s=>({
  role:systemRoles.indexOf(s.system),terms:s.match.split(',').map(normalTerm),
  keys:[s.anchor,...s.links].map(alias),date:alias(s.date),stage:alias(s.stage),result:alias(s.result)
 }))
 const ids=new Map(),rows=[]
 let overflow=0,unmapped=0,invalid=0
 function accept(row){
  const named=systemKeys.map(k=>normalTerm(present(row[k]))).filter(Boolean)
  const options=maps.filter((m,i)=>named.length?named.some(x=>m.terms.includes(x)):paths.includes(rules.systems[i]))
  if(options.length!==1||named.length&&paths.length&&paths.some(p=>systemRoles.indexOf(p.system)!==options[0].role)){unmapped++;return}
  const map=options[0]
  if(rows.length>=rules.maxRows){overflow++;return}
  const keys=[],stages=[]
  let anchor
  for(let i=0;i<map.keys.length;i++){
   const values=new Set(map.keys[i].map(k=>row[k]).filter(v=>!(typeof v==='number'&&!Number.isSafeInteger(v))).map(present).filter(usable))
   if(values.size>1){invalid++;return}
   if(!values.size)continue
   const ref=[...values][0]
   if(ref.length>256){invalid++;return}
   const normalized=i+'|'+ref
   if(ids.size>10000)ids.clear()
   if(!ids.has(normalized))ids.set(normalized,opaque('ref',normalized))
   const key=ids.get(normalized)
   keys.push(key)
   if(!i)anchor=key
  }
  const dated=map.date.some(k=>yearOfDate(present(row[k]))>0)
  const outcome=map.result.some(k=>usable(present(row[k]))&&!/^(pending|open|in progress|unknown|tbd)$/i.test(present(row[k])))
  const values=map.stage.map(k=>normalTerm(present(row[k]))).filter(Boolean)
  for(let i=0;i<terms.length;i++)if(terms[i].some(t=>values.includes(t)))stages.push(i)
  rows.push({system:map.role,keys,anchor,stages,dated,outcome})
 }
 return {accept,finish:()=>({rows,overflow,unmapped,invalid})}
}
export function caseSummary(rules){
 if(rules.workflow==='off')return null
 const matcher=createCaseMatcher({minSystems:rules.minSystems,stageCount:rules.stages.length,maxRows:rules.maxRows})
 const folders=new Map(),active=new Set(),terms=rules.stages.map(s=>s.split(',').map(normalTerm))
 let overflow=0,unmapped=0,invalid=0
 function folder(path){
  const parts=path.toLowerCase().split('!/').at(-1).split('/')
  if(parts.length<=rules.depth)return
  const prefix=path.slice(0,path.lastIndexOf('!/')+1)+'/'+parts.slice(0,rules.depth).join('/')
  const rest=normalTerm(parts.slice(rules.depth).join('/'))
  const hit=folders.get(prefix)??new Set()
  terms.forEach((v,i)=>{if(includesTerm(rest,v))hit.add(i)})
  folders.set(prefix,hit)
 }
 function add(data){
  if(!data)return
  overflow+=data.overflow;unmapped+=data.unmapped;invalid+=data.invalid
  for(const row of data.rows){matcher.add(row);active.add(row.system)}
 }
 return {folder,add,finish(incomplete){
  const counts=matcher.finish()
  counts.links.pairs=counts.links.pairs.map(({a,b,cases})=>({first:systemRoles[a],second:systemRoles[b],cases}))
  counts.presetStages=rules.workflow!=='custom'&&JSON.stringify(rules.stages)===JSON.stringify(workflowPresets[rules.workflow].stages)
  counts.overflow+=overflow
  const partial=!!(counts.overflow||incomplete||invalid||unmapped)
  if(counts.overflow)counts.complete=0
  const folderHits=terms.map(()=>0)
  let allStages=0
  for(const hit of folders.values()){
   if(hit.size===terms.length)allStages++
   for(const i of hit)folderHits[i]++
  }
  return {...counts,unmapped,invalid,partial,workflow:rules.workflow,minSystems:rules.minSystems,systems:active.size,folderDepth:rules.depth,folders:folders.size,allStages,folderHits}
 }}
}
export function cleanObject(row){
 const o=Object.create(null)
 for(const [k,v] of Object.entries(row)){
  if(k.length>128)continue
  const key=fieldKey(k)
  if(!key)continue
  requireSafe(!Object.hasOwn(o,key))
  o[key]=v
 }
 return o
}
