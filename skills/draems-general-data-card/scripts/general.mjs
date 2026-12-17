// Optional, offline General directory scanner for repeated or multi-source exports.
import {Worker} from 'node:worker_threads'
import {DatabaseSync} from 'node:sqlite'
import {serialize,deserialize} from 'node:v8'
import {availableParallelism} from 'node:os'
import {createHash,randomBytes} from 'node:crypto'
import {parseArgs} from 'node:util'
import {realpath,opendir,lstat,mkdir,mkdtemp,readFile,writeFile,rename,rm,chmod,open} from 'node:fs/promises'
import {constants} from 'node:fs'
import {basename,dirname,join,parse,relative,resolve,isAbsolute,sep} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {privatePath} from './analysis/archives.mjs'
import {generalScan} from './analysis/general-scan.mjs'
import {domain} from './analysis/general.mjs'
import {metricLabels} from './analysis/report.mjs'
import {generalProfile,generalReview} from './src/general.mjs'
import {makeRules} from './src/workflows.mjs'
import {evidenceProfile} from './src/evidence.mjs'
import {makeReport} from './analysis/pdf-report.mjs'
import {cardSpec,cardGroups,readCard} from './src/engine.mjs'

const usage='node general.mjs --source DIR [--source DIR] --output DIR [--rules rules.json] [--answers spec.json] [--workers 1..16] [--fresh]'
function check(ok,msg){if(!ok)throw Object.assign(Error(msg),{show:true})}
const json=v=>JSON.stringify(v,null,2)+'\n'
const hex=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const writable={flag:'wx',mode:0o600}
function inside(parent,path){
 const rel=relative(parent,path)
 return !rel||rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel)
}
async function canonical(path){
 const abs=resolve(path)
 try{return await realpath(abs)}catch(e){
  if(e.code!=='ENOENT'||dirname(abs)===abs)throw e
  return join(await canonical(dirname(abs)),basename(abs))
 }
}
async function enumerate(roots){
 let skipped=0
 const entries=[]
 async function walk(dir,root){
  let handle
  try{handle=await opendir(dir)}catch(e){if(dir===root)throw e;skipped++;return}
  for await(const item of handle){
   if(item.isSymbolicLink()||item.name.startsWith('.')&&!/^\.(github|gitlab|circleci|gitlab-ci\.ya?ml)$/i.test(item.name)){skipped++;continue}
   const absolute=join(dir,item.name)
   let st
   try{st=await lstat(absolute)}catch{skipped++;continue}
   if(st.isDirectory()&&!privatePath(item.name))await walk(absolute,root)
   else if(st.isFile()){
    const path=[...(roots.length>1?[basename(root)]:[]),relative(root,absolute).split(sep).join('/')].join('/')
    const {size,mtimeMs,ctimeMs,ino,dev}=st
    entries.push({path,absolute,size,mtime:mtimeMs,st:{size,mtimeMs,ctimeMs,ino,dev}})
   }else skipped++
  }
 }
 for(const root of roots)await walk(root,root)
 entries.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
 return {entries,skipped}
}
function workerPool(workerData){
 const pool=[]
 function execute(entry,skip,role){
  let thread=pool.find(t=>!t.current)
  if(!thread){
   const worker=new Worker(new URL('./analysis/directory-worker.mjs',import.meta.url),{workerData,execArgv:[]})
   thread={worker,current:null}
   pool.push(thread)
   const fail=()=>{thread.dead=true;thread.current?.reject(Object.assign(Error('Worker stopped.'),{fatal:true}))}
   worker.on('error',fail).on('exit',fail)
   worker.on('message',result=>{thread.current.resolve(result);thread.current=null})
  }
  if(thread.dead)throw Object.assign(Error('Worker stopped.'),{fatal:true})
  return new Promise((resolve,reject)=>{
   thread.current={resolve,reject}
   try{thread.worker.postMessage({entry,skip,role})}catch(e){reject(Object.assign(e,{fatal:true}))}
  })
 }
 return {execute,close:()=>Promise.all(pool.map(t=>t.worker.terminate()))}
}
function reusable(node){
 if(!node.key||node.error&&!node.sampledOut||node.excluded?.length)return false
 if(node.doc?.mail?.cut||node.doc?.mail?.broken||node.doc?.links?.overflow)return false
 return !node.children||node.children.every(reusable)
}
// Node's POSIX mode bits do not describe Windows file access. Create an
// owner-only inheritable ACL before the first checkpoint. Never rewrite an
// existing directory's permissions. Fail closed if its ACL is unsuitable.
async function protectPrivate(path,created){
 if(process.platform!=='win32')return chmod(path,0o700)
 const shell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
 const program=`
$ErrorActionPreference = 'Stop'
$root = $env:DRAEMS_CHECKPOINT_DIR
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$directory = Get-Item -LiteralPath $root -Force
if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link' }
if ($env:DRAEMS_NEW_CHECKPOINT -eq 'yes') {
  $acl = [IO.Directory]::GetAccessControl($root)
  $acl.SetAccessRuleProtection($true, $false)
  $rule = [System.Security.AccessControl.FileSystemAccessRule]::new(
      $user, 'FullControl', 'ObjectInherit, ContainerInherit', 'None', 'Allow')
  $acl.SetAccessRule($rule)
  [IO.Directory]::SetAccessControl($root, $acl)
}
$acl = [IO.Directory]::GetAccessControl($root)
if (-not $acl.AreAccessRulesProtected) { throw 'Inherited private directory' }
function Assert-CheckpointAccess($security, $isFolder) {
  $rules = @($security.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]))
  if ($rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $user.Value -or
      $rules[0].AccessControlType -ne 'Allow' -or $rules[0].FileSystemRights -ne 'FullControl') {
    throw 'Unexpected checkpoint permissions'
  }
  if ($isFolder -and ([int]$rules[0].InheritanceFlags -ne 3 -or [int]$rules[0].PropagationFlags -ne 0)) {
    throw 'Missing inheritance'
  }
}
Assert-CheckpointAccess $acl $true
foreach ($name in 'run.sqlite','cache.sqlite') {
  $file = [IO.Path]::Combine($root, $name)
  if (Test-Path -LiteralPath $file) {
    if ([IO.File]::GetAttributes($file) -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link' }
    Assert-CheckpointAccess ([IO.File]::GetAccessControl($file)) $false
  }
}
`
 const result=spawnSync(shell,['-NoProfile','-NonInteractive','-Command',program],{
  env:{...process.env,DRAEMS_CHECKPOINT_DIR:path,DRAEMS_NEW_CHECKPOINT:created?'yes':'no'},
  windowsHide:true,timeout:30000,stdio:'ignore'
 })
 check(result.status===0,'Cannot verify private cache permissions. Choose a new local Windows report folder with access controls enabled.')
}
async function openPrivate(path){
 const file=await open(path,constants.O_RDWR|constants.O_CREAT|constants.O_NOFOLLOW|constants.O_NONBLOCK,0o600)
 try{
  const stat=await file.stat()
  check(stat.isFile()&&stat.nlink===1,'Choose a separate output directory.')
  if(process.platform!=='win32')await file.chmod(0o600)
 }finally{await file.close()}
 return new DatabaseSync(path)
}
export async function writeReports(folder,card,example=false){
 const profile=evidenceProfile(card)
 const pdf=await makeReport(card,profile,metricLabels(generalProfile),cardGroups(generalProfile,card.answers))
 const save=(file,data)=>writeFile(join(folder,file),data,example?{}:writable)
 const prefix=example?'Example ':''
 await save(prefix+'spec.json',json(card))
 await save(prefix+'profile.json',json(profile))
 await save('General Companies Data Card.pdf',pdf)
}
export async function runGeneral({sources,output,rules:input,answers,fresh=false,workers=Math.min(4,availableParallelism()),onCheckpoint}){
 check(sources?.length&&output&&Number.isInteger(workers)&&workers>=1&&workers<=16,usage)
 const rules=makeRules(input)
 const supplied=answers?readCard(generalProfile,generalReview,answers):{}
 check(!supplied.example,'Use a real General spec for answers. Example cards are separate.')
 const roots=[]
 for(const source of sources){
  const root=await realpath(source)
  check(root!==parse(root).root&&(await lstat(source)).isDirectory()&&!privatePath(basename(root)),'Choose a specific directory outside protected locations, without a symbolic link.')
  check(roots.every(p=>!inside(p,root)&&!inside(root,p)&&basename(root)!==basename(p)),'Choose separate sources with distinct folder names.')
  roots.push(root)
 }
 const out=await canonical(output)
 check(roots.every(p=>!inside(p,out)&&!inside(out,p)),'Choose a separate output directory outside all sources.')
 await mkdir(output,{mode:0o700,recursive:true})
 check((await lstat(output)).isDirectory()&&await realpath(output)===out,'Choose an output directory without a symbolic link.')
 const scratch=join(out,'private')
 const created=await mkdir(scratch,{mode:0o700,recursive:true})
 check((await lstat(scratch)).isDirectory()&&await realpath(scratch)===scratch,'Choose an output directory without a symbolic link.')
 await protectPrivate(scratch,created)
 const lock=await openPrivate(join(scratch,'run.sqlite'))
 let db,pool,staging
 try{
  lock.exec('BEGIN EXCLUSIVE')
  db=await openPrivate(join(scratch,'cache.sqlite'))
  db.exec('CREATE TABLE IF NOT EXISTS settings (id TEXT PRIMARY KEY,value BLOB); CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY,stamp TEXT NOT NULL,packet BLOB NOT NULL)')
  db.prepare('INSERT OR IGNORE INTO settings VALUES (?,?)').run('salt',randomBytes(32))
  const salt=db.prepare('SELECT value FROM settings WHERE id=?').get('salt').value
  const binary=['7zz','7z'].find(name=>spawnSync(name,['i'],{stdio:'ignore',timeout:5000}).status===0)
  const version=hex(['general-2.0.2',rules,binary??null,process.versions.node,new Date().getUTCFullYear()])
  const {entries,skipped}=await enumerate(roots)
  const get=db.prepare('SELECT packet FROM files WHERE path=? AND stamp=?')
  const put=db.prepare('INSERT OR REPLACE INTO files VALUES (?,?,?)')
  const remove=db.prepare('DELETE FROM files WHERE path=?')
  const stamp=(entry,skip,role)=>hex([version,entry.path,entry.st,skip,role?.kind,role?.missing,role?.group.map(e=>[e.absolute,e.st])])
  let hits=0
  const cache={
   get(entry,skip,role){
    if(fresh)return
    const saved=get.get(entry.absolute,stamp(entry,skip,role))
    if(saved){
     const result=deserialize(saved.packet)
     hits++;entry.cached=true
     return result
    }
   },
   put(entry,skip,role,result){
    if(reusable(result))put.run(entry.absolute,stamp(entry,skip,role),serialize(result))
    else remove.run(entry.absolute)
   }
  }
  pool=workerPool({rules,salt,binary,scratch})
  const manifest=[]
  const scan=generalScan(generalProfile,{domain,rules,salt,cache,workers,source:'Local directory walk',execute:pool.execute,onResult(entry,result){
   manifest.push({file:entry.absolute,bytes:entry.size,modified:entry.mtime,sha256:result.key??null,cached:!!entry.cached,status:result.sampledOut?'sampled out':result.error||(!reusable(result)?'partial':'read')})
   onCheckpoint?.(manifest.length,entries.length,hits)
  }})
  for(let i=0;i<skipped;i++)scan.skip()
  await scan.batch(entries)
  const inventory=scan.finish()
  const card=cardSpec(generalProfile,generalReview,{volumes:[],code:'ORG-'+randomBytes(4).toString('hex').toUpperCase(),...supplied,inventory})
  staging=await mkdtemp(join(scratch,'building-'))
  await writeReports(staging,card)
  const id=new Date().toISOString().replaceAll(/[:.]/g,'-')+'-'+randomBytes(3).toString('hex')
  const folder=join(out,'report-'+id)
  const path=join(scratch,id+'-manifest.private.json')
  await writeFile(path,json({code:card.code,version,skipped,hits,entries:manifest}),writable)
  await rename(staging,folder)
  staging=null
  return {folder,manifest:path,hits,card}
 }finally{
  await pool?.close()
  db?.close();lock.close()
  if(staging)await rm(staging,{recursive:true,force:true})
 }
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 try{
  const {values:v}=parseArgs({options:{source:{type:'string',multiple:true},output:{type:'string'},rules:{type:'string'},answers:{type:'string'},workers:{type:'string'},fresh:{type:'boolean'},help:{type:'boolean'}}})
  if(v.help)console.log(usage)
  else{
   async function load(path){
    if(!path)return
    const stat=await lstat(path)
    check(stat.isFile()&&stat.size<=8*1048576,'Use a local rules or answers file under 8 MiB.')
    return JSON.parse(await readFile(path,'utf8'))
   }
   const result=await runGeneral({sources:v.source,output:v.output,workers:v.workers?Number(v.workers):undefined,fresh:v.fresh,rules:await load(v.rules),answers:await load(v.answers),
    onCheckpoint(n,total,hits){if(n%250===0||n===total)console.error(n+' of '+total+' files, '+hits+' reused.')}})
   const i=result.card.inventory.inspection,c=i.evidence.cases
   console.log(i.digest.loose+' files hashed, '+i.digest.unhashed+' unhashed, '+i.archives.members+' archive members, '+i.documents.analysed+' documents examined.')
   if(c)console.log(c.crossSystem+' linked across systems, '+(c.overflow?'completion withheld':c.complete+' complete')+' of '+c.cases+' case IDs'+(c.partial?' (partial coverage).':'.'))
   console.log('Reports in '+result.folder+'\nKeep the private directory local.')
  }
 }catch(e){console.error(e.show?e.message:'Could not finish. Check sources, scan rules, dependencies and output access. Use --help for options.');process.exitCode=1}
}
