import {readFileSync,writeFileSync} from 'node:fs'
import {buildReader} from './analysis/bundle.mjs'
import {readCard} from './src/engine.mjs'
import {editions,standalone} from './editions.mjs'

const home=new URL('.',import.meta.url)
const read=f=>readFileSync(new URL(f,home),'utf8')
const url=(f,type='font/woff2')=>'data:'+type+';base64,'+readFileSync(new URL('../assets/brand/'+f,home)).toString('base64')
const icon=url('halo.svg','image/svg+xml')
const licenses=[
 ...['Inter','Newsreader'].map(name=>read('../assets/brand/'+name+'-LICENSE.txt')),
 read('NOTICE.txt'),...['pdfjs-dist','fast-sha256','xmlchars'].map(name=>name+'\n'+read('../node_modules/'+name+'/LICENSE'))
].join('\n\n').replaceAll('--','- -')
const css=read('src/card.css').replace(/font:([\w-]+)\)/g,(_,name)=>url(name+'.woff2')+')')
const common=[read('analysis/report.mjs'),read('src/engine.mjs').replace(/^import .*report\.mjs'$/m,''),read('analysis/pdf.mjs')].join('\n')
const app=[read('src/app.js'),read('analysis/file-access.mjs'),read('src/content.js'),"show(location.hash==='#scan'?4:0,false)"].join('\n')
const generalNotices=()=>'franc-min 6.2.0, copyright Titus Wormer and contributors. MIT licence as reproduced below for n-gram.\nFormat register modified by Draems under Apache 2.0. See NOTICE.txt. CAD excluded, groups changed and business formats added.\n'+['Format-LICENSE.txt',...['postal-mime/LICENSE.txt','pdf-lib/LICENSE.md','@streamparser/json/LICENSE','cfb/LICENSE','crc-32/LICENSE','n-gram/license','trigram-utils/license','@pdf-lib/upng/LICENSE','@pdf-lib/standard-fonts/LICENSE.md','tslib/LICENSE.txt','pako/LICENSE'].map(n=>'../node_modules/'+n)].map(file=>file+'\n'+read(file)).join('\n\n').replaceAll('--','- -')
const additional=()=>['extended-formats','workflows','evidence'].map(f=>read('src/'+f+'.mjs').replace(/^import .*$/gm,'')).join('\n')
for(const [id,title,file] of editions){
 if(process.argv.includes('--general')&&id!=='general')continue
 if(process.argv.includes('--digital')&&['cad','lab'].includes(id))continue
 const digital=['general','software','gaming'].includes(id)
 const {generalProfile,generalReview}=id==='general'?await import('./src/general.mjs'):{}
 const demo=id==='general'?readCard(generalProfile,generalReview,JSON.parse(read('../assets/examples/Example%20spec.json'))):null
 if(demo&&(!demo.example||demo.inventory?.scope!=='Examples only'))throw Error('Use only the synthetic company example.')
 const script=[await buildReader(id),common,digital?additional():'',['gaming','software'].includes(id)?read('src/general.mjs').replace(/^import .*$/gm,''):'',read('src/'+id+'.mjs').replace(/^import .*$/gm,''),`const profile={...${id}Profile,reportPDF:${digital}},review=${id}Review,exampleCard=${JSON.stringify(demo)}`,app.replace('show(location.hash',()=> (digital?read('src/general-ui.js')+'\n':'')+'show(location.hash')].join('\n')
  .replace(/^export \{.*\}$/gm,'').replace(/^export /gm,'')
 // Parse the compiled scope as well as the individual modules.
 new Function(script)
 const html=`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob: 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'">
<meta name="referrer" content="no-referrer"><link rel="icon" href="${icon}">
<title>${title} · Draems Data Card</title><style>${css}</style></head>
<body class="${id}"><header><div class="brand"><img src="${icon}" alt="">Draems<span>Data Card</span></div>
<div class="actions"><button type="button" class="quiet" data-cmd="open">Open card</button><button type="button" class="light" data-cmd="save">Save draft</button><details class="fileMenu"><summary aria-label="More actions">•••</summary><div><button data-cmd="to:0">Start page</button><button data-cmd="to:4">Inspect files</button><button data-cmd="to:6">Review card</button><button data-cmd="reset">New card</button></div></details></div></header>
<div id="scanStatus"><div id="status" role="status" hidden></div><button id="stopScan" type="button" class="light" hidden>Cancel scan</button></div>
<div id="layout"><main><noscript>Open in a browser with JavaScript enabled.</noscript></main></div>
<input type="file" id="open" accept=".json" hidden><input type="file" id="inventory" accept=".json" hidden><input type="file" id="folder" webkitdirectory multiple hidden><input type="file" id="files" multiple hidden>
<div id="print"></div>
<!-- Embedded typeface licences
${licenses}
${digital?generalNotices():''}
-->
<script type="module">${script.replace(/<\/script/gi,'<\\/script')}</script></body></html>`
 writeFileSync(new URL(standalone?'../assets/index.html':file+' Data Card.html',home),html)
 console.log(file,Buffer.byteLength(html),'bytes')
}
