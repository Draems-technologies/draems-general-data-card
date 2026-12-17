// Read exported records only. Repository keys and references are transient.
// The same issue number in two repositories is never sufficient for a join.
const groups=['issues','pull_requests','pullRequests','pulls','merge_requests','commits','reviews','workflow_runs','check_runs','comments','releases']
const list=x=>Array.isArray(x)?x:Array.isArray(x?.nodes)?x.nodes:[]
const repoName=x=>{
 const value=x?.nameWithOwner??x?.full_name??x
 return typeof value==='string'&&/^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(value)?value.toLowerCase():''
}
const urlParts=str=>typeof str==='string'?str.slice(0,512).match(/^https?:\/\/(?:api\.)?github\.com\/(?:repos\/)?([\w.-]+\/[\w.-]+)(?:\/(issues|pulls?|commits|reviews|actions|check-runs)\/([^/?#]+))?/i):null
const fullSha=v=>typeof v==='string'&&/^(?:[\da-f]{40}|[\da-f]{64})$/i.test(v)?v.toLowerCase():''
const number=n=>typeof n==='number'||typeof n==='string'?(/^[1-9]\d{0,14}$/.test(n)?String(n):''):''
const ref=(scope,n)=>scope&&number(n)?scope+'#'+n:''
const shaRef=(scope,v)=>scope&&fullSha(v)?scope+'@'+fullSha(v):''
export function repositoryEvidence(localScope){
 const issues=new Set(),reviewed=new Set(),results=new Set(),changes=new Map()
 let documents=0,keys=0,limited=false
 // Bound temporary memory independently of the size of the selected folder.
 function keep(set,id){
  if(!id||set.has(id))return
  if(keys>=250000){limited=true;return}
  keys++;set.add(id)
 }
 function read(records,name){
  const out={},inc=k=>out[k]=(out[k]||0)+1
  const root=records?.data?.repository??records
  const scope=repoName(root?.repository)||repoName(root?.nameWithOwner)||localScope||'file-'+(++documents)
  const path=name.replace(/\\/g,'/').toLowerCase()
  function visit(key,x,parentScope,parentChange=''){
   if(!x||typeof x!=='object')return
   const url=urlParts(x.url)||urlParts(x.html_url)
   const reviewURL=urlParts(x.pull_request_url)
   const owner=repoName(x.base?.repo)||repoName(x.repository)||repoName(urlParts(x.repository_url)?.[1])||repoName(reviewURL?.[1])||repoName(url?.[1])||parentScope
   const id=ref(owner,x.number??x.iid)
   const isPull=key==='pull_requests'||key==='pullRequests'||key==='pulls'||key==='merge_requests'||x.pull_request||x.head&&x.base||x.source_branch&&x.target_branch||x.headRefOid||x.__typename==='PullRequest'||/^pulls?$/.test(url?.[2])||!key&&/(^|\/)(pulls|pull_requests|merge_requests)\.(?:jsonl?|ndjson)$/.test(path)
   const check=key==='check_runs'||x.check_suite||url?.[2]==='check-runs'
   const run=key==='workflow_runs'||x.workflow_id||url?.[2]==='actions'&&url?.[3]==='runs'
   if((key==='commits'||x.commit||url?.[2]==='commits'||/(^|\/)commits\.(?:jsonl?|ndjson)$/.test(path))&&/^[a-f0-9]{7,64}$/i.test(x.sha??x.oid??x.id??'')){
    inc('commits')
   }else if((check||run)&&(x.status||x.conclusion)){
    inc(check?'checks':'runs')
    const outcome=typeof x.conclusion==='string'?x.conclusion.toLowerCase():''
    if(outcome==='success'||outcome==='failure'){
     inc(outcome==='success'?'passedRuns':'failedRuns')
     keep(results,shaRef(owner,x.head_sha??x.headSha))
    }
   }else if((key==='reviews'||x.pull_request_url||url?.[2]==='reviews'||/\/reviews\/\d+/.test(x.url)||/(^|\/)reviews\.(?:jsonl?|ndjson)$/.test(path))&&x.state){
    inc('reviews')
    if(/^(?:approved|changes_requested|commented|dismissed)$/i.test(x.state)){
     keep(reviewed,parentChange||ref(owner,x.pull_request_number??x.pullRequest?.number??reviewURL?.[3]??(url?.[2]==='pulls'?url[3]:null)))
    }
   }else if((key==='comments'||x.issue_url||x.pull_request_url)&&typeof x.body==='string')inc('comments')
   else if(key==='releases'&&x.tag_name)inc('releases')
   else if(id&&isPull){
    inc('pullRequests')
    if(x.merged===true||x.merged_at||x.mergedAt||x.pull_request?.merged_at||/^(merged)$/i.test(x.state))inc('merged')
    const head=shaRef(owner,x.head?.sha??x.headRefOid??x.head_sha)
    const refs=new Set()
    function add(target){
     if(!target||target===id||refs.has(target))return
     if(refs.size>=100){limited=true;return}
     keep(refs,target)
    }
    for(const entry of list(x.closingIssuesReferences))add(ref(repoName(entry?.repository)||owner,entry?.number))
    if(typeof x.body==='string'){
     for(const m of x.body.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+(?:([\w.-]+\/[\w.-]+))?#(\d+)\b/gi))add(ref(repoName(m[1])||owner,m[2]))
    }
    if(refs.size)inc('linkedRequests')
    if(!changes.has(id)&&keys<250000){changes.set(id,{refs,head});keys++}
    else if(changes.has(id)){
     const prev=changes.get(id)
     for(const target of refs)prev.refs.add(target)
     if(!prev.head)prev.head=head
     else if(head&&prev.head!==head)prev.conflict=true
    }else limited=true
    for(const item of list(x.reviews))visit('reviews',item,owner,id)
    for(const item of list(x.commits))visit('commits',item,owner,id)
   }else if(id&&typeof x.title==='string'&&(key==='issues'||x.repository_url||url?.[2]==='issues'||x.__typename==='Issue'||/(^|\/)issues\.(?:jsonl?|ndjson)$/.test(path))){
    inc('issues');keep(issues,id)
   }
  }
  const buckets=groups.filter(k=>list(root?.[k]).length)
  if(root?.number||root?.iid)visit('',root,scope)
  else if(buckets.length)for(const key of buckets)for(const entry of list(root[key]))visit(key,entry,scope)
  else if(Array.isArray(root))for(const entry of root)visit('',entry,scope)
  else visit('',root,scope)
  return out
 }
 function finish(){
  const m={distinctRequests:changes.size,matchedIssues:0,matchedReviews:0,matchedCI:0,matchedChains:0,joinLimits:Number(limited)}
  for(const [id,x] of changes){
   const issue=Array.from(x.refs).some(k=>issues.has(k))
   const review=reviewed.has(id),ci=!x.conflict&&results.has(x.head)
   if(issue)m.matchedIssues++
   if(review)m.matchedReviews++
   if(ci)m.matchedCI++
   if(issue&&review&&ci)m.matchedChains++
  }
  return m
 }
 // Save only opaque, replayable join keys in the optional private scan cache.
 function snapshot(opaque){
  const tag=k=>opaque('repo',k)
  return {issues:[...issues].map(tag),reviews:[...reviewed].map(tag),results:[...results].map(tag),limited,
   changes:[...changes].map(([id,x])=>[tag(id),[...x.refs].map(tag),x.head?tag(x.head):'',!!x.conflict])}
 }
 function merge(s){
  limited||=s.limited
  for(const [set,ids] of [[issues,s.issues],[reviewed,s.reviews],[results,s.results]])for(const key of ids)keep(set,key)
  for(const [id,refs,head,conflict] of s.changes){
   if(!changes.has(id)&&keys>=250000){limited=true;continue}
   if(!changes.has(id)){keys++;changes.set(id,{refs:new Set(),head,conflict})}
   const x=changes.get(id)
   for(const k of refs)keep(x.refs,k)
   if(conflict||head&&x.head&&head!==x.head)x.conflict=true
   x.head||=head
  }
 }
 return {read,finish,snapshot,merge}
}
