import {build,buildSync} from 'esbuild'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const here=fileURLToPath(new URL('.',import.meta.url))
const read=path=>readFileSync(new URL(path,import.meta.url))
const asset=path=>read('../../node_modules/'+path).toString('base64')
const libraries={
 pdf:asset('pdfjs-dist/build/pdf.min.mjs'),pdfWorker:asset('pdfjs-dist/build/pdf.worker.min.mjs'),
 wasm:asset('libarchive-wasm/dist/libarchive.wasm')
}
// PostalMime 4.2.1 combines Uint8Array chunks by round-tripping them through
// a Blob. WebKit disallows that read in workers of saved pages. Change only
// those two browser decoders. Do not patch globals or the installed library.
export const mailBytes={
 name:'mail-byte-assembly',
 setup(build){
  build.onLoad({filter:/[/\\]postal-mime[/\\]dist[/\\]esm[/\\](chunk-writer|pass-through-decoder)\.js$/},args=>{
   const code=readFileSync(args.path,'utf8')
   const original="return blobToArrayBuffer(new Blob(this.chunks, { type: 'application/octet-stream' }));"
   if(code.split(original).length!==2)throw Error('Recheck the pinned MIME decoder before building a saved reader.')
   const contents=code.replace(original,`
    const bytes=new Uint8Array(this.chunks.reduce((n,chunk)=>n+chunk.byteLength,0))
    let offset=0
    for(const chunk of this.chunks){
     bytes.set(new Uint8Array(chunk.buffer,chunk.byteOffset,chunk.byteLength),offset)
     offset+=chunk.byteLength
    }
    return Promise.resolve(bytes.buffer)`)
   return {contents,loader:'js'}
  })
 }
}
export async function buildReader(id){
 if(!['general','cad','lab','gaming','software'].includes(id))throw Error('Missing profile')
 const entry=read('worker.mjs').toString().replace("import {profile,domain} from 'edition'",
  'import {'+id+'Profile as profile} from "../src/'+id+'.mjs";import {domain} from "./'+id+'.mjs"')
 const result=await build({stdin:{contents:entry,resolveDir:here,sourcefile:'reader.mjs'},write:false,bundle:true,metafile:true,plugins:[mailBytes],
  external:['fs','path','crypto'],target:'es2022',platform:'browser',format:'iife',minify:true,legalComments:'inline'})
 for(const key of Object.keys(result.metafile.inputs)){
  if((['cad','lab'].includes(id)&&/(?:^|\/)(?:general|business|records|repository|cases|general-scan|tables|observations|office|mailbox|workflows|extended-formats)\.mjs$/.test(key))||(id!=='lab'&&/(?:^|\/)lab\.mjs$/.test(key))||(id!=='cad'&&/(?:^|\/)cad\.mjs$/.test(key)))throw Error('Wrong edition '+key)
 }
 const reader=Buffer.from(result.outputFiles[0].contents).toString('base64')
 const extras={}
 if(['general','gaming','software'].includes(id)){
  const built=buildSync({entryPoints:[here+'pdf-report.mjs'],bundle:true,format:'esm',target:'es2022',platform:'browser',minify:true,write:false,legalComments:'inline'})
  extras.report=Buffer.from(built.outputFiles[0].contents).toString('base64')
 }
 return 'const localAssets='+JSON.stringify({...libraries,reader,...extras})+'\n'
}
