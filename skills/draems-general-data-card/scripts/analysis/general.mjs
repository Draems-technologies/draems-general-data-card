import {repositoryEvidence} from './repository.mjs'
import {businessColumns,businessObjects} from './records.mjs'
import {businessSignals} from './business.mjs'
import {generalScan} from './general-scan.mjs'
domain.createScan=generalScan
const small=['txt','md','eml','mbox','ics','html','htm']
const dependency=/(?:^|\/)(?:node_modules|vendor|third[_-]party|site-packages|venv|Pods)\//i
const generated=/(?:^|\/)(?:dist|coverage|build|generated)\/|[.-](?:min|bundle|generated)\.[a-z0-9]+$/i
const test=/(?:^|\/)(?:__tests__|tests?|specs?|testdata)\/|(?:^|\/)test_|[._-](?:spec|test)\.\w+$|Test\.(?:java|kt|cs)$/
const ci=/(?:^|\/)(?:\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.ya?ml|\.circleci\/config\.ya?ml|Jenkinsfile|azure-pipelines\.ya?ml)$/i
const lock=/(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|uv\.lock|cargo\.lock|composer\.lock|gemfile\.lock|go\.sum)$/i
const licence=/(?:^|\/)(?:LICEN[CS]E|COPYING|NOTICE)(?:\.[a-z0-9]+)?$/i
export function domain(profile){
 const code=new Set(profile.formats['Source and notebooks'])
 const repository=repositoryEvidence()
 return {small,columns:businessColumns,finish:repository.finish,
  json(records,name){
   if(lock.test(name))return {lockFiles:1}
   const history=repository.read(records,name)
   return Object.keys(history).length?history:businessObjects(records)
  },
  matches:(suffix,name)=>small.includes(suffix)||code.has(suffix)||ci.test(name)||lock.test(name)||licence.test(name),
  text(suffix,text,name){
   if(code.has(suffix)&&dependency.test(name))return {dependencySources:1}
   if(code.has(suffix)&&generated.test(name))return {generatedSources:1}
   if(ci.test(name))return {ciFiles:1}
   if(lock.test(name))return {lockFiles:1}
   if(licence.test(name))return {licenceFiles:1}
   if(suffix==='ipynb'){
    const book=JSON.parse(text)
    if(!Array.isArray(book.cells))return
    return {notebooks:1,codeCells:book.cells.filter(c=>c?.cell_type==='code').length}
   }
   if(code.has(suffix))return {sourceFiles:1,sourceLines:text.split(/\r\n?|\n/).reduce((n,line)=>n+Number(!!line.trim()),0),testFiles:Number(test.test(name))}
   return businessSignals(suffix==='htm'?'html':suffix,text)
  }
 }
}
