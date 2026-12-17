// Plan split sets using only the explicitly selected paths.
export function volumeSets(entries){
 const groups=new Map(),index=new Map(),roles=new Map()
 for(const e of entries)index.set(e.path,e)
 for(const e of entries){
  let match=e.path.match(/^(.+)\.(\d{3,5})$/i),kind='number',n=match?+match[2]:0,base=match?.[1]
  if(!match||/\.(?:prt|asm|drw|lay|mfg)$/i.test(base)){
   if((match=e.path.match(/^(.+)\.z(\d{2,4})$/i))){kind='zip';base=match[1]+'.zip';n=+match[2]}
   else if((match=e.path.match(/^(.+)\.part(\d+)\.rar$/i))){kind='parts';base=match[1]+'.rar';n=+match[2]}
   else if((match=e.path.match(/^(.+)\.r(\d{2,4})$/i))){kind='rar';base=match[1]+'.rar';n=+match[2]+2}
   else continue
  }
  const key=kind+'|'+base
  if(!groups.has(key))groups.set(key,{kind,base,parts:[]})
  groups.get(key).parts.push([n,e])
 }
 for(const {kind,base,parts} of groups.values()){
  if(kind==='number'&&parts.length<2&&!/\.(?:zip|tar|7z|rar|gz)$/i.test(base))continue
  parts.sort((a,b)=>a[0]-b[0])
  const primary=index.get(base)||index.get(base.replace(/\.[^.]+$/,s=>s.toUpperCase()))
  if(kind==='zip'&&primary)parts.push([parts.length+1,primary])
  if(kind==='rar'&&primary)parts.unshift([1,primary])
  const group=parts.map(p=>p[1])
  const missing=(['zip','rar'].includes(kind)&&!primary)||parts.some(([n],i)=>n!==i+1)
  group.forEach((entry,i)=>roles.set(entry,{kind,base,group,missing,leader:i===0}))
 }
 return roles
}
export async function together(group,kind,fn){
 const opened=[],offsets=[]
 let total=0
 try{
  for(const entry of group){
   offsets.push(total)
   const f=await entry.open()
   opened.push(f)
   if(f.size!==entry.size)throw Error('Changed input')
   total+=f.size
  }
  const combined={size:total,disks:kind==='zip'?offsets:null,slice(start,end){
   return {async arrayBuffer(){
    const buf=new Uint8Array(end-start)
    for(let i=0;i<opened.length;i++){
     const a=Math.max(start,offsets[i]),b=Math.min(end,offsets[i]+opened[i].size)
     if(a<b)buf.set(new Uint8Array(await opened[i].slice(a-offsets[i],b-offsets[i]).arrayBuffer()),a-start)
    }
    return buf.buffer
   }}
  }}
  return await fn(combined,opened)
 }finally{for(const f of opened)await f.close?.()}
}
export async function signature(file){
 const bytes=new Uint8Array(await file.slice(0,Math.min(file.size,520)).arrayBuffer())
 const start=(...seq)=>seq.every((v,i)=>bytes[i]===v)
 if(start(80,75,3,4)||start(80,75,5,6)||start(80,75,7,8))return 'zip'
 if(start(55,122,188,175,39,28))return '7z'
 if(start(82,97,114,33,26,7))return 'rar'
 if(start(31,139,8))return 'gz'
 if(start(77,83,67,70))return 'cab'
 if(start(96,234))return 'arj'
 if(String.fromCharCode(...bytes.slice(257,262))==='ustar')return 'tar'
 return ''
}
