// Artificial test files only. Nothing here is taken from a partner.
import JSZip from 'jszip'
import {gzipSync} from 'node:zlib'
export async function zip(entries){
 const pack=new JSZip()
 for(const [name,value] of Object.entries(entries))pack.file(name,value,{createFolders:false,date:new Date('2026-01-01T00:00:00Z')})
 return pack.generateAsync({type:'nodebuffer',compression:'DEFLATE'})
}
export function page(text=true){
 const stream=text?'BT /F1 14 Tf 50 700 Td (Synthetic undisclosed example) Tj ET':'100 100 200 200 re S'
 let pdf='%PDF-1.4\n',index=[]
 for(const obj of ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream']){
  index.push(pdf.length)
  pdf+=index.length+' 0 obj\n'+obj+'\nendobj\n'
 }
 const xref=pdf.length
 return pdf+'xref\n0 6\n0000000000 65535 f \n'+index.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n'
}
export async function examples(){
 const table='Name,Number,Group\n"Private\nExample",5,One\nPrivate,8,\n',doc='Unlisted sample record'
 const book=await zip({'xl/worksheets/sheet1.xml':'<worksheet><sheetData><row><c><v>Example</v></c><c><f>2+2</f></c></row></sheetData></worksheet>'})
 const word=await zip({'word/document.xml':'<w:document xmlns:w="urn:test"><w:body><w:p><w:r><w:t>'+doc+'</w:t></w:r></w:p><w:tbl/></w:body></w:document>'})
 const msg='From: Unlisted <nobody@example.invalid>\nSubject: Private\nReferences: <x>\nContent-Type: multipart/mixed; boundary="m"\n\n--m\nContent-Disposition: attachment;\n filename="Never-shared.txt"\n\nBody\n--m--\n'
 const exportData={issues:[{number:8,title:'Private'}],pull_requests:[{number:19,title:'Unlisted',merged_at:'2025-01-01',body:'Closes #8'}],reviews:[{state:'APPROVED'}],commits:[{sha:'abcdeff1234'}],workflow_runs:[{status:'completed'}],check_runs:[{status:'queued'}]}
 const nested=await zip({'raw.csv':table,'work.docx':word,'mail.eml':msg,'book.xlsx':book,'history.json':JSON.stringify(exportData),'product/src/example.py':'def placeholder():\n    return 3\n','product/tests/test_one.py':'# An empty test\n','product/.github/workflows/test.yml':'name: Demo\n','product/.git/config':'Private','product/package-lock.json':'{"lockfileVersion":3}','product/LICENCE':'Unlisted licence','product/.env':'Private','hidden.key':'Never open'})
 const bundle=await zip({'batch.zip':nested,'drawing.pdf':page(false),'report.pdf':page(),'raw.csv.gz':gzipSync(table),'file.csv':table})
 return {bundle,table,book,word,msg,nested,exportData}
}

export function repositoryFiles(){
 const sha='8c13a2eb'.repeat(5)
 const scope='example/inventory'
 const api='https://api.github.com/repos/'+scope
 return {
  'issues.json':JSON.stringify([{url:api+'/issues/8',number:8,title:'Unlisted case'}]),
  'pulls.json':JSON.stringify([{url:api+'/pulls/19',number:19,head:{sha},base:{repo:{full_name:scope}},body:'Closes #8',merged:true}]),
  'reviews.jsonl':JSON.stringify({pull_request_url:api+'/pulls/19',state:'APPROVED'}),
  'runs.json':JSON.stringify({repository:scope,workflow_runs:[{head_sha:sha,status:'completed',conclusion:'success'}],check_runs:[{head_sha:sha,status:'completed',conclusion:'failure'}]}),
  'unrelated.json':JSON.stringify({repository:'example/different',pull_requests:[{number:19,head:{sha},body:'Closes #8'}]}),
  'cases.csv':'ticket_id,status,updated_at,customer_id,resolution\n10,closed,2026-01-01,18,private-fixture-outcome\n11,open,2026-01-01,23,\n',
  'test_one.py':'# synthetic test only'
 }
}
