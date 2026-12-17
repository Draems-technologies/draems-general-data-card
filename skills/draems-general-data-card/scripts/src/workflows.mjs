// Rules are local scan inputs. Only the preset, thresholds and numeric coverage leave the worker.
export const workflowPresets={
 off:{title:'No case matching',stages:[],anchor:'',links:[]},
 support:{title:'Support cases',anchor:'case_id,ticket_id,case_number,ticket_number',links:['order_id','issue_id','invoice_id'],
  stages:['open,opened,created,new,reported','assigned,in progress,investigating,worked,escalated','closed,resolved,completed']},
 orders:{title:'Orders and fulfilment',anchor:'order_id,sales_order_id,order_number',links:['quote_id','invoice_id','shipment_id'],
  stages:['order,ordered,created,confirmed','shipped,delivered,fulfilled','paid,settled,refunded']},
 sales:{title:'Sales opportunities',anchor:'deal_id,opportunity_id',links:['quote_id','order_id','contract_id'],
  stages:['lead,new,created,qualified','proposal,quote,quoted,negotiation','won,lost,closed won,closed lost']},
 gaming:{title:'Game sessions',anchor:'session_id,match_id',links:['replay_id','round_ref','trace_id'],stages:['started,start,session start,match start,spawn','action,play,move,playing,input,tick','end,ended,session end,match end,finished,completed']},
 custom:{title:'Custom workflow',anchor:'case_id',links:['order_id','invoice_id','issue_id'],stages:['created','worked','closed']}
}
export const systemRoles=['CRM','ERP','Helpdesk','Billing','Warehouse','GitHub','Shop','Operations','System A','System B','System C','System D','Game client','Game server','Telemetry','QA']
export function stageLabel(c,i){
 const terms={gaming:['Start','Play','End'],support:['Opened','In progress','Closed'],orders:['Ordered','Fulfilled','Settled'],sales:['Lead','Proposal','Decision']}
 return c.presetStages&&terms[c.workflow]?.[i]||'Stage '+(i+1)
}
export const standardSystems=[
 ['CRM','crm,salesforce,hubspot'],['ERP','erp,sap,netsuite'],['Helpdesk','support,helpdesk,zendesk,freshdesk'],
 ['Billing','billing,accounting,stripe'],['Warehouse','warehouse,fulfilment,fulfillment'],['GitHub','github,gitlab'],['Shop','shop,shopify'],['Operations','operations']
].map(([system,match])=>({system,match}))
export const gameSystems=[['Game client','client,unity,unreal'],['Game server','server,backend'],['Telemetry','telemetry,events,gameplay,sessions,matches,logs'],['QA','qa,playtest']].map(([system,match])=>({system,match}))
export function makeRules(raw={}){
 const workflow=raw.workflow??'off'
 const check=(v,t)=>{if(!v)throw Error(t)}
 check(Object.hasOwn(workflowPresets,workflow),'Select a workflow to measure.')
 const base=workflowPresets[workflow]
 const number=(v,min,max)=>{check(Number.isSafeInteger(v)&&v>=min&&v<=max,'Check the numeric scan limits.');return v}
 const words=v=>{check(typeof v==='string'&&v.length<=512&&!/[\x00-\x1f]/.test(v),'Use short comma-separated field names or stage terms.');return v.trim()}
 const stages=raw.stages??base.stages,systems=raw.systems??(workflow==='gaming'?gameSystems:standardSystems)
 check(Array.isArray(stages)&&stages.length<=8&&(!workflow||workflow==='off'||stages.length>0),'Use one to eight stages.')
 check(Array.isArray(systems)&&systems.length<=32,'Use up to 32 source mappings.')
 const list=stages.map(words)
 const tokens=list.flatMap(s=>s.split(',').map(normalTerm))
 check(!tokens.includes('')&&new Set(tokens).size===tokens.length,'Use a different, non-empty term for each stage.')
 const columns=(row,defaultRow)=>{
  const links=row.links??defaultRow.links
  check(Array.isArray(links)&&links.length<=3,'Use up to three secondary key fields.')
  const anchor=words(row.anchor??defaultRow.anchor)
  const ids=[anchor,...links.map(words)].flatMap(v=>v.split(',').map(fieldKey).filter(Boolean))
  check(new Set(ids).size===ids.length,'Each ID field must have a single role.')
  check(workflow==='off'||!ids.some(n=>/^(customer|account|client|contact|company|person|user|player|organisation|organization)(id|number|key)?$|^(email|name|phone)$/.test(n)),'Use a case, transaction or reference ID. People and account IDs can connect unrelated cases.')
  return {anchor,links:links.map(words),stage:words(row.stage??defaultRow.stage),date:words(row.date??defaultRow.date),result:words(row.result??defaultRow.result)}
 }
 const fields=columns(raw,{...base,stage:'stage,status,state,event,action,stage_name,event_type,event_name',date:'date,created,created_at,created_date,updated_at,updated_date,resolved_at,closed_at,paid_at,activity_date,timestamp,event_time,order_date',result:'outcome,result,match_result,session_result,resolution,decision,final_status,closed_reason,is_won,paid_at,resolved_at,shipped_at'})
 check(workflow==='off'||fields.anchor,'Choose a primary case ID field.')
 const mapped=systems.map(s=>{
  check(systemRoles.includes(s.system)&&words(s.match),'Each source needs a system and folder or file keyword.')
  return {system:s.system,match:words(s.match),...columns(s,fields)}
 })
 const minSystems=number(raw.minSystems??(workflow==='gaming'?1:2),1,16)
 check(workflow==='off'||new Set(mapped.map(r=>r.system)).size>=minSystems,'Add a source mapping for every required system.')
 const mailboxes=raw.mailboxes??[]
 check(Array.isArray(mailboxes)&&mailboxes.length<=32&&mailboxes.every(m=>m&&words(m.match)&&words(m.address||'').length<=250),'Check the local mailbox rules.')
 return {workflow,stages:list,systems:mapped,minSystems,...fields,
  mailboxes:mailboxes.map(m=>({match:words(m.match),address:words(m.address||'')})),
  depth:number(raw.depth??1,1,10),maxRows:number(raw.maxRows??1000000,1,5000000),
  sample:number(raw.sample??1000,1,1000000),maxDepth:number(raw.maxDepth??5,1,10),
  maxExpanded:number(raw.maxExpanded??20000000000,1024,100000000000),
  maxMember:number(raw.maxMember??134217728,1024,536870912),ratio:number(raw.ratio??200,1,500)}
}
export function normalTerm(s){return String(s??'').toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^\p{L}\d]+/gu,' ').trim()}
export function fieldKey(s){return normalTerm(s).replaceAll(' ','')}
