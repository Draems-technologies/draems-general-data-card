// PDF.js receives only local bytes. Never render, follow links, open attachments,
// execute document actions, or emit parser diagnostics. For general only, a
// bounded text sample may pass to the local language worker before aggregation.
export async function pdfMetrics(lib,data,profile,collect=false){
 const job=lib.getDocument({data,verbosity:0,isEvalSupported:false,useWorkerFetch:false,useWasm:false,useSystemFonts:false,disableFontFace:true,disableAutoFetch:true,disableStream:true,disableRange:true,maxImageSize:4000000,stopAtErrors:true})
 let timer
 const timedOut=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('limited'),{reason:'limited'})),20000)})
 async function inspect(){
  const doc=await job.promise
  const out={pdfs:1,pdfPages:doc.numPages}
  if(profile==='lab')return out
  if(profile==='general'&&collect){
   out.sampleText=''
   const metadata=await doc.getMetadata().catch(()=>null)
   out.createdYear=Number(metadata?.info?.CreationDate?.match(/^(?:D:)?(\d{4})/)?.[1]||0)
  }
  const max=Math.min(50,doc.numPages)
  if(doc.numPages>max)out.partialPDFs=1
  const inc=(k,n=1)=>{out[k]=(out[k]||0)+n}
  let textBudget=4*1024*1024
  for(let i=1;i<=max;i++){
   const page=await doc.getPage(i)
   const reader=page.streamTextContent().getReader()
   let text=false,words=0
   try{
    while(true){
     const chunk=await reader.read()
     if(chunk.done)break
     for(const item of chunk.value.items){
      if(!item.str)continue
      if(out.sampleText!=null&&out.sampleText.length<10000)out.sampleText+=(item.str+' ').slice(0,10000-out.sampleText.length)
      textBudget-=item.str.length
      if(textBudget<0)throw Object.assign(Error('limited'),{reason:'limited'})
      if(item.str.trim())text=true
      words+=item.str.match(/[\p{L}\p{N}]+/gu)?.length||0
     }
    }
   }finally{await reader.cancel().catch(()=>{});page.cleanup()}
   inc('pdfChecked');inc(text?'textPages':'noTextPages');inc('pdfWords',words)
   if(profile==='cad'){
    const box=page.getViewport({scale:1})
    const [w,h]=[box.width,box.height].map(n=>n*25.4/72).sort((a,b)=>a-b)
    const size=[[841,1189],[594,841],[420,594],[297,420],[210,297]].findIndex(([x,y])=>Math.abs(x-w)<=5&&Math.abs(y-h)<=5)
    inc(size<0?'otherSheets':'a'+size)
   }
  }
  return out
 }
 try{return await Promise.race([inspect(),timedOut])}
 catch(e){throw Object.assign(Error('Unreadable PDF'),{reason:e?.name==='PasswordException'?'encrypted':e?.reason==='limited'?'limited':'damaged'})}
 finally{clearTimeout(timer);await job.destroy().catch(()=>{})}
}
