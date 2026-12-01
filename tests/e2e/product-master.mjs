import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";

const base=new URL(process.argv[2]);
if(base.hostname!=="127.0.0.1"||base.port==="47131")throw Error("Use an isolated QA database.");
async function api(path,body,expected=200,key=randomUUID()){
  const response=await fetch(new URL("/api/v1/engineering/"+path,base),body?{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":key},body:JSON.stringify(body)}:{});
  const result=await response.json();
  assert.equal(response.status,expected,JSON.stringify(result));
  return result;
}

const token=randomUUID().slice(0,8),code="QA_"+token.toUpperCase();
let family=await api("product-families/DCU");
const protocol=family.fields.find(f=>f.key==="protocol");
assert.equal(protocol.kind,"choice");
await api("product-master",{action:"field",code:"DCU",version:family.version,
  field:{...protocol,required:false,options:[...new Set([...protocol.options,"QA protocol"])]}});
family=await api("product-families/DCU");
assert.ok(family.fields.some(f=>f.key==="capacity"));
assert.ok(!family.fields.some(f=>f.key==="phases"||f.key==="serial_family"));
const product={code:"DCU-"+token,model:"QA DCU",english_name:"QA DCU",category_code:"210003",pcb:"0002",family:"DCU",master_version:family.version,specification:"",
  extra:{pln_code:"00127",meter_interface:"RS-485",protocol:"QA protocol",capacity:128}};
await api("meters",{...product,extra:{capacity:-1}},422);
await api("meters",{...product,extra:{meter_interface:"unknown"}},422);
await api("meters",{...product,extra:{phases:"1"}},422);
const dcu=await api("meters",product);
await api("model-revisions/"+dcu.id+"/release",{bom_version:(await api("meters/"+dcu.id)).bom_version,bom:[{material:"SEAL",per_meter:1}]});
const saved=await api("meter-specification?revision="+dcu.id);
assert.equal(saved.spec.pln_code,"00127");assert.equal(saved.spec.capacity,128);assert.equal(saved.spec.serial_family,undefined);
assert.equal(saved.spec.protocol,"QA protocol");

const key=randomUUID(),create={action:"create",code,name:"QA product family"};
assert.deepEqual(await api("product-master",create,200,key),await api("product-master",create,200,key));
const field={key:"link",label:"Uplink",kind:"choice",required:true,options:["Ethernet","LTE"]};
const configure={action:"field",code,version:1,field};
await api("product-master",configure);
await api("product-master",configure,409);
await api("product-master",{...configure,version:2,field:{...field,options:["LTE","LTE"]}},422);
const model={code:"DEVICE-"+token,model:"Configuration QA",english_name:"Configuration QA",category_code:"210006",pcb:"0002",family:code,master_version:2,specification:""};
await api("meters",{...model,extra:{}},422);
const draft=await api("meters",{...model,extra:{link:"Ethernet"}});
await api("model-revisions/"+draft.id+"/release",{bom_version:(await api("meters/"+draft.id)).bom_version,bom:[{material:"SEAL",per_meter:1}]});
await api("product-master",{...configure,version:2,field:{...field,label:"WAN",options:["LTE"]}});
await api("meters",{...model,extra:{link:"Ethernet"}},409);
await api("meters",{...model,master_version:3,extra:{link:"Ethernet"}},422);
const old=await api("meter-specification?revision="+draft.id);
assert.equal(old.spec.link,"Ethernet");assert.equal(old.spec.field_definitions[0].label,"Uplink");
const next=await api("meters",{...model,master_version:3,base:draft.id,previous:old.spec,extra:{link:"LTE"}});
assert.equal((await api("meters/"+next.id)).spec.field_definitions[0].label,"WAN");
const meter=await api("product-families/ELECTRICITY_METER"),phase=meter.fields.find(f=>f.key==="phases");
const config={action:"field",code:meter.code,version:meter.version,field:{...phase,options:["3"]}};
const before=(await api("meter-specification?work_order=WO-DEMO-E2E")).spec;
await api("product-master",config);
try{
  const payload={code:"KWH-"+token,model:"1P",english_name:"Single phase",category_code:"210001",pcb:"0002",family:meter.code,phases:1,profile:"STS",specification:"",
    ratings:{wiring:"1P2W",connection:"DIRECT",standard:"QA",base_current_a:5,max_current_a:60,voltage_ln_v:230,frequency_hz:50,pulse_per_kwh:1000,active_class:"1"}};
  await api("meters",payload,422);
  assert.deepEqual((await api("meter-specification?barcode=DEMO-E2E-0002")).spec,before);
}finally{await api("product-master",{...config,version:meter.version+1,field:phase});}
console.log("PASS family creation and replay, meter phase choices, DCU specifications, required and numeric fields, stale master, frozen model revisions and historical WO");
