// Use two isolated QA origins (write, read-only) with the synthetic demo fixture.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";

const [write, readOnly] = process.argv.slice(2).map(v => new URL(v));
for (const origin of [write,readOnly]) {
    assert.equal(origin.hostname,"127.0.0.1");
    assert.ok(origin.port && !["47131","47140"].includes(origin.port));
}
async function api(path, body, status=200, key=randomUUID(), origin=write) {
    const res=await fetch(new URL("/api/v1/engineering/"+path,origin),body && {
        method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":key},body:JSON.stringify(body)
    });
    const result=await res.json();
    assert.equal(res.status,status,JSON.stringify(result));
    return result;
}
const lists="choice-lists", familyPath="product-families/ELECTRICITY_METER";
const code="QA-"+randomUUID().slice(0,8);
const meter={code,model:"Synthetic choice-list meter",english_name:"Choice-list meter",category_code:"210001",pcb:"0002",family:"ELECTRICITY_METER",phases:1,profile:"STS",specification:"",
    ratings:{wiring:"1P2W",connection:"DIRECT",standard:"QA",base_current_a:5,max_current_a:60,
        voltage_ln_v:230,frequency_hz:50,pulse_per_kwh:1000,active_class:"1",sgc:"001234"}};
const historical=await api("meter-specification?work_order=WO-DEMO-E2E");
const old=await api("meters",{...meter,ratings:{...meter.ratings,pln_code:"00LEGACY"}});
await api("model-revisions/"+old.id+"/release",{bom_version:(await api("meters/"+old.id)).bom_version,bom:[{material:"SEAL",per_meter:1}]});
const oldSpec=(await api("meters/"+old.id)).spec;
const create={action:"create",name:"Synthetic code list",items:["001","01"]};
await api(lists,create,403,randomUUID(),readOnly);
await api(lists,{...create,items:[1]},422);
assert.equal((await api(lists,{...create,items:["00","00"]},409)).error,"DUPLICATE_CHOICE_ITEM");
const retry=randomUUID(), first=await api(lists,create,200,retry);
assert.deepEqual(await api(lists,create,200,retry),first);
const second=await api(lists,{action:"create",name:"Synthetic finish",items:["Red","Blue"]});
async function field(key, list, kind="text", expected=200) {
    const family=await api(familyPath);
    const prior=family.fields.find(f=>f.key===key);
    return api("product-master",{action:"field",code:family.code,version:family.version,
        field:{label:key,kind,required:false,...prior,key,choice_list_id:list}},expected);
}
await field("pln_code",first.id);
await field("qa_finish",second.id,"choice");
await field("wiring",first.id,"choice",422);
await field("base_current_a",first.id,"number",422);
await field("brand","QA_UNKNOWN","text",404);
assert.equal((await api(lists,{action:"archive",id:first.id,version:1},409)).error,"CHOICE_LIST_IN_USE");
const save=(pln,finish,base,status=200)=>api("meters",{...meter,code:base?meter.code:code+"-N",
    ...(base && {base:base.id,previous:base.spec}),ratings:{...meter.ratings,pln_code:pln},extra:{qa_finish:finish}},status);
const revised=await save("00LEGACY","Red",{id:old.id,spec:oldSpec});
assert.notEqual(revised.id,old.id);
const revise=async(pln,finish)=>save(pln,finish,await api("meters/"+revised.id));
await revise("001","Blue");
await revise("01","Red");
await save("00LEGACY","Red",null,422);
await save("01","Green",null,422);
await save("01","  ",null,422);
await api(lists,{id:first.id,version:1,action:"add_item",value:"0003"});
await api(lists,{id:first.id,version:1,action:"rename",name:"stale"},409);
await api(lists,{id:first.id,version:2,action:"add_item",value:"0003"},409);
const created=await save("0003","Blue");
const fresh=await api("meters/"+created.id);
assert.equal(fresh.spec.pln_code,"0003");
assert.equal(fresh.spec.qa_finish,"Blue");
await api(lists,{id:first.id,version:2,action:"remove_item",value:"01"});
await revise("01","Blue"); // Existing draft keeps its own removed value.
assert.equal((await api("meters/"+revised.id)).spec.pln_code,"01");
await save("01","Blue",null,422);
assert.deepEqual((await api("meters/"+old.id)).spec,oldSpec);
assert.deepEqual(await api("meter-specification?work_order=WO-DEMO-E2E"),historical);
const remaining=await api(lists,undefined,200,undefined,readOnly);
assert.deepEqual(remaining.find(l=>l.id===first.id).items,["001","0003"]);
await field("pln_code",null);
await api(lists,{id:first.id,version:3,action:"archive"});
assert.ok(!(await api(lists)).some(l=>l.id===first.id));
assert.equal((await api("meters/"+created.id)).spec.pln_code,"0003");
console.log("PASS two shared lists, core/custom fields, exact strings, add/edit/release history, removal, archive, permissions, duplicate, bad type, stale version and replay");

const dcuPath = "product-families/DCU";
const interfaceField = family => family.fields.find(f => f.key === "meter_interface");
async function setInterface(changes, origin=write, status=200) {
    const family = await api(dcuPath);
    const field = {required:false, ...interfaceField(family), ...changes};
    return api("product-master", {action:"field",code:"DCU",version:family.version,field}, status, randomUUID(), origin);
}
const dcuFamily = await api(dcuPath);
const inline = interfaceField(dcuFamily).options;
assert.deepEqual(inline, ["RS-485", "PLC", "RF"]);
await setInterface({choice_list_id:second.id}, readOnly, 403);
assert.deepEqual(await api(dcuPath), dcuFamily);
await setInterface({choice_list_id:second.id, options:inline});
assert.deepEqual(interfaceField(await api(dcuPath)).options, inline);
await setInterface({choice_list_id:second.id, options:[]}); // Older client linking a field.
const linked = interfaceField(await api(dcuPath));
assert.equal(linked.choice_list_id, second.id);
assert.deepEqual(linked.options, inline);
const dcu = {code:code+"-D", model:"Synthetic DCU", english_name:"Synthetic DCU", category_code:"210003", pcb:"0002", family:"DCU", specification:""};
const meterWith = (device, value, base) => ({...device, extra:{meter_interface:value},
    ...(base && {base:base.id,previous:base.spec})});
await api("meters", meterWith(dcu, inline[2]), 422); // Linked list remains authoritative.
await setInterface({choice_list_id:null, options:linked.options});
const restored = interfaceField(await api(dcuPath));
assert.deepEqual(restored.options, inline);
assert.equal(restored.choice_list_id, undefined);
const radio = await api("meters", meterWith(dcu, inline[2]));
await api("model-revisions/"+radio.id+"/release", {bom_version:(await api("meters/"+radio.id)).bom_version,bom:[{material:"SEAL",per_meter:1}]});
const released = await api("meters/"+radio.id);
assert.equal(released.spec.meter_interface, "RF");
await setInterface({options:["0003"]});
const next = await api("meters", meterWith(dcu, "RF", released));
assert.notEqual(next.id, released.id);
const current = await api("meters/"+next.id);
assert.equal(current.spec.meter_interface, "RF");
await api("meters", meterWith(dcu, "RF", current)); // Unchanged stale value on the new draft.
await api("meters", meterWith(dcu, "PLC", current), 422);
assert.deepEqual((await api("meters/"+next.id)).spec, current.spec);
const freshDcu = {...dcu,code:code+"-F"};
await api("meters", meterWith(freshDcu, "RF"), 422);
const activeDcu = await api("meters", meterWith(freshDcu, "0003"));
assert.equal((await api("meters/"+activeDcu.id)).spec.meter_interface, "0003");
assert.deepEqual((await api("meters/"+released.id)).spec, released.spec);
assert.deepEqual(await api("meter-specification?work_order=WO-DEMO-E2E"), historical);
console.log("PASS DCU link/reload/unlink, third option RF, unchanged stale value on released base and draft, reject other/new stale values, 0003, 403, historical spec and WO");

