// Header aliases identify field roles. Values never enter the result.
const aliases={
 withId:'id recordid caseid casenumber ticketid ticketnumber projectid dealid opportunityid orderid ordernumber invoiceid invoicenumber transactionid shipmentid leadid jobid quoteid',
 withRelated:'parentid parentcaseid parentticketid customerid accountid contactid companyid organisationid organizationid relatedid relatedrecordid relatedcaseid salesorderid',
 withTime:'date timestamp created createdat createddate updated updatedat updateddate modifiedat lastmodifieddate closedat closeddate closedate resolvedat paidat shippedat completedat orderdate invoicedate activitydate eventtime',
 withState:'status state stage stagename orderstatus ticketstatus casestatus paymentstatus dealstage',
 withOutcome:'outcome result resolution resolutioncode decision finalstatus closedreason closereason reasonlost iswon isclosed paidamount completedat resolvedat paidat shippedat'
}
const fields=Object.entries(aliases).map(([field,words])=>[field,new Set(words.split(' '))])
function roles(header){
 if(typeof header!=='string'||header.length>96)return []
 const key=header.toLowerCase().replace(/[\s_-]+/g,'')
 return fields.filter(([,set])=>set.has(key)).map(([field])=>field)
}
function account(out,found){
 const inc=key=>out[key]=(out[key]||0)+1
 inc('businessRows')
 for(const field of found)inc(field)
 if(found.has('withId')&&found.has('withTime')&&found.has('withOutcome'))inc('traceRows')
}
const relevant=keys=>keys.has('withId')&&(keys.has('withState')||keys.has('withOutcome')||keys.has('withRelated'))
export function businessColumns(){
 const byIndex=new Map(),header=new Set(),found=new Set(),out={}
 return {
  cell(row,col,occupied,label){
   if(row===0){
    const matches=roles(label)
    if(matches.length){byIndex.set(col,matches);for(const field of matches)header.add(field)}
   }else if(occupied&&byIndex.has(col))for(const field of byIndex.get(col))found.add(field)
  },
  row(row){if(row>0&&relevant(header))account(out,found);found.clear()},
  result:()=>out
 }
}
export function businessObjects(records){
 const list=Array.isArray(records)?records:records?.records??records?.results??records?.data
 const out={}
 if(!Array.isArray(list))return out
 for(const record of list){
  if(!record||typeof record!=='object'||Array.isArray(record))continue
  const headers=new Set(),found=new Set()
  for(const [key,value] of Object.entries(record)){
   for(const role of roles(key)){
    headers.add(role)
    if((typeof value==='string'&&value.trim())||typeof value==='number'||typeof value==='boolean')found.add(role)
   }
  }
  if(relevant(headers))account(out,found)
 }
 return out
}
