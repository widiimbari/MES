// Run on a private planning-to-delivery fixture. Pass write and read-only QA origins.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";

const [write, readonly] = process.argv.slice(2).map(s => new URL(s));
for (const origin of [write, readonly]) {
    assert.equal(origin.hostname,"127.0.0.1");
    assert.ok(origin.port && !["47131","47140"].includes(origin.port));
}
const api = async (path,body,status=200,key=randomUUID(),origin=write) => {
    const response = await fetch(new URL("/api/v1/" + path, origin), body ? {
        method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":key},
        body:JSON.stringify(body)
    } : {});
    const result = await response.json();
    assert.equal(response.status,status,path+" "+JSON.stringify(result));
    return result;
};
const qa = "QA-" + randomUUID().slice(0,8);
const savedWO = () => api("registers/wo-routes?wo=WO-DEMO-E2E");
const historical = await savedWO();
const {id:model} = await api("engineering/meters",{code:qa,model:"Synthetic Engineering meter",english_name:"Engineering fixture",category_code:"210001",pcb:"0002",phases:1,profile:"STS",specification:"",
    ratings:{wiring:"1P2W",connection:"DIRECT",standard:"Synthetic QA",base_current_a:5,max_current_a:60,
        voltage_ln_v:230,frequency_hz:50,pulse_per_kwh:1000,active_class:"1",sgc:"001234"}});
await api("engineering/model-revisions/"+model+"/release",{bom_version:(await api("engineering/meters/"+model)).bom_version,bom:[{material:"SEAL",per_meter:1,scrap_pct:0}]});
const {id:route} = await api("engineering/routes/draft",{model_id:model,code:qa});
const commands = "engineering/routes/edit";
const read = () => api("engineering/routes/"+route);
const options = await api("engineering/station-options");
const profile = options.profiles.find(p => options.stations.some(s => s.id === p.station_id));
assert.ok(profile);
const processRow = (await api("registers/processes?q=PRC-01")).items.find(row=>row.cells[0]==="PRC-01");
await api(commands,{route,action:"add",version:0,process:Number(processRow.id)});
const step = (await read()).steps[0].id;
const bind = {route,version:1,action:"bind",step,station:profile.station_id,profile:profile.id};
assert.equal((await api(commands,{route,version:1,action:"release"},409)).error,"REQUIRED_STEP_STATION_MISSING");
await api(commands,bind,403,randomUUID(),readonly);
await api(commands,{...bind,step:historical.items[0].id.split("/")[1]},404);
assert.equal((await api(commands,{...bind,profile:-1},409)).error,"STEP_OPERATION_PROFILE_NOT_RELEASED");
const replay = randomUUID();
assert.deepEqual(await api(commands,bind,200,replay), await api(commands,bind,200,replay));
let current = await read();
assert.equal(current.edit_version,2);
assert.ok(current.steps[0].stations.some(b=>b.active && b.operation_profile_id===profile.id));
assert.equal((await api(commands,bind,409)).error,"ROUTE_VERSION_CONFLICT");
await api(commands,{route,version:2,action:"unbind",step,station:profile.station_id});
assert.ok(!(await read()).steps[0].stations.some(b=>b.active));
const parallel = await Promise.all([0,1].map(async () => {
    const r=await fetch(new URL("/api/v1/"+commands,write),{method:"POST",
        headers:{"Content-Type":"application/json","Idempotency-Key":randomUUID()},body:JSON.stringify({...bind,version:3})});
    return r.status;
}));
assert.deepEqual(parallel.sort(),[200,409]);
await api(commands,{route,version:4,action:"release"});
await api(commands,{route,version:4,action:"unbind",step,station:profile.station_id},409);

const namespaces = await api("engineering/serial-namespaces");
const serial = namespaces.find(n=>n.family==="STS");
const other = namespaces.find(n=>n.family!=="STS");
assert.ok(serial && other);
const series = {code:qa,model_revision_id:model,serial_namespace:serial.namespace,barcode_prefix:qa+"-",
    digits:4,first_base:"0001",last_base:"0004"};
const provision = "engineering/identity-series";
await api(provision,series,403,randomUUID(),readonly);
assert.equal((await api(provision,{...series,serial_namespace:other.namespace},409)).error,"IDENTITY_NAMESPACE_UNAVAILABLE");
assert.equal((await api(provision,{...series,last_base:"0"},422)).error,"INVALID_IDENTITY_SERIES");
const once = randomUUID();
assert.deepEqual(await api(provision,series,200,once), await api(provision,series,200,once));
assert.equal((await api(provision,{...series,code:qa+"-overlap"},409)).error,"IDENTITY_BARCODE_RANGE_CONFLICT");
const choices = await api("registers/order-options?q="+qa);
assert.ok(choices.items.some(r=>r.cells[2]===qa && Number(r.cells[3])===model && Number(r.cells[4])===route));
const order = await api("planning/work-orders",{order_no:qa,model_revision_id:model,route_version_id:route,
    identity_series:qa,quantity:2});
assert.equal(order.quantity,2);
assert.deepEqual(await savedWO(),historical);
assert.equal((await api("registers/wo-routes?wo="+qa)).items[0].cells[3],"PRC-01");
console.log("PASS model -> empty route -> bind/unbind -> release -> identity series -> Planning -> WO, conflict, permissions, retry and historical WO");
