import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
const [writer,reader]=process.argv.slice(2);
for(const url of [writer,reader]){
  if(new URL(url).hostname!=="127.0.0.1"||new URL(url).port==="47131")throw Error("Use two isolated local QA endpoints.");
}
async function api(path,body,expected=200,base=writer,key=randomUUID()){
  const response=await fetch(base+"/api/v1/"+path,body===undefined?{}:{method:"POST",
    headers:{"Content-Type":"application/json","Idempotency-Key":key},body:JSON.stringify(body)});
  const result=await response.json();assert.equal(response.status,expected,path+" "+JSON.stringify(result));return result;
}
const master="engineering/product-master",action="records/actions";
assert.ok((await api("session/permissions")).includes("engineering.delete"));
assert.deepEqual(await api("session/permissions",undefined,200,reader),[]);
const family={action:"create",name:"Fixture "+randomUUID()},key=randomUUID();
await api(master,family,403,reader);
const [one,retry,two]=await Promise.all([api(master,family,200,writer,key),api(master,family,200,writer,key),api(master,family)]);
assert.deepEqual(one,retry);assert.match(one.code,/^FAM_\d+$/);assert.notEqual(one.code,two.code);
const field=await api(master,{action:"field",code:one.code,version:1,field:{label:"Display",required:false,kind:"text"}});
assert.match(field.key,/^attr_\d+$/);
const model=await api("engineering/meters",{model:"Fixture",english_name:"Fixture",category_code:"210003",pcb:"0002",family:one.code,master_version:2,specification:"",extra:{[field.key]:"kept"}});
const detail=await api("engineering/meters/"+model.id);assert.match(detail.code,/^MDL_\d+$/);
await api(master,{action:"remove_field",code:one.code,version:2,key:field.key},403,reader);
await api(master,{action:"remove_field",code:one.code,version:2,key:field.key});
assert.equal((await api("engineering/meters/"+model.id)).spec[field.key],"kept");
assert.equal((await api("engineering/product-families/"+one.code)).fields.length,0);
await api(master,{action:"field",code:one.code,version:3,field:{key:field.key,label:"Reuse",kind:"text",required:false}},409);
await api(master,{action:"archive",code:one.code,version:3},409);
await api(master,{action:"archive",code:two.code,version:1});
assert.ok(!(await api("engineering/product-families")).some(f=>f.code===two.code));
const route=await api("engineering/routes/draft",{model_id:model.id});
assert.match((await api("engineering/routes/"+route.id)).code,/^RTE_\d+$/);
const processRow=(await api("registers/processes")).items[0];
let draft=await api("engineering/routes/"+route.id);
const add=()=>api("engineering/routes/edit",{route:route.id,version:draft.edit_version,action:"add",process:processRow.id});
await add();draft=await api("engineering/routes/"+route.id);
const stepId=draft.steps[0].id,step={source:"routes",id:String(stepId),version:String(draft.edit_version),action:"delete"};
await api(action,step,403,reader);await api(action,step);
draft=await api("engineering/routes/"+route.id);assert.equal(draft.steps.length,0);
await add();draft=await api("engineering/routes/"+route.id);assert.equal(draft.steps[0].id,stepId);
const material=(await api("registers/materials")).items[0].id;
await api("engineering/model-revisions/"+model.id+"/release",{bom_version:(await api("engineering/meters/"+model.id)).bom_version,bom:[{material,per_meter:1}]});
const revised=await api("engineering/meters",{model:"Fixture",code:detail.code,base:model.id,previous:detail.spec,family:one.code,master_version:3,specification:"",extra:{}});
const getBom=async()=>(await api("registers/bom?q="+detail.code)).items.find(r=>r.id===revised.id+"/"+material);
let line=await getBom();assert.ok(line?.version);
await api(action,{source:"bom",id:line.id,version:line.version,action:"edit",value:"2.5"});
line=await getBom();assert.equal(line.cells[3],2.5);
await api(action,{source:"bom",id:line.id,version:line.version,action:"delete"});assert.equal(await getBom(),undefined);
const config=(await api("registers/order-options?q=DEMO-E2E")).items.find(r=>r.cells[2]==="DEMO-E2E");assert.ok(config);
const wo=await api("planning/work-orders",{model_revision_id:config.cells[3],route_version_id:config.cells[4],identity_series:config.cells[2],quantity:1});
assert.match(wo.order_no,/^WO_\d+$/);
const mr=await api("planning/material-requests",{order_id:wo.id,production_date:"2026-12-01",target_qty:1});
assert.match(mr.request_no,/^MR_\d+$/);
async function row(source,id,q){return (await api("registers/"+source+"?q="+q)).items.find(r=>r.id===id);}
const w=await row("orders",wo.id,wo.order_no),m=await row("requests",mr.id,mr.request_no);
const update={source:"requests",id:mr.id,version:m.version,action:"edit",value:"2026-12-02"};
await api(action,update,403,reader);await api(action,update);await api(action,update,409);
const cancel={source:"orders",id:wo.id,version:w.version,action:"delete"};
await api(action,cancel,409);
await api(action,{...update,action:"delete",version:(await row("requests",mr.id,mr.request_no)).version});
await api("warehouse/material-requests/"+mr.id+"/approve",{},409);
await api(action,cancel,403,reader);await api(action,cancel);
assert.equal((await row("orders",wo.id,wo.order_no)).cells[3],"Cancelled");
assert.equal((await row("requests",mr.id,mr.request_no)).cells[4],"Cancelled");
await api(action,{...cancel,source:"audit"},422);
console.log("PASS automatic codes across six forms, concurrent replay, immutable snapshots, denied writes, stale edits, cancellation and archive.");
