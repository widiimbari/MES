// Run once on a private restored planning-to-delivery demo, after applying all migrations.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";

const origin = new URL(process.argv[2]);
assert.equal(origin.hostname, "127.0.0.1");
assert.ok(origin.port && origin.port !== "47131");

async function api(path, body, status = 200, key = randomUUID()) {
    const response = await fetch(new URL("/api/v1/" + path, origin), body ? {
        method: "POST", headers: {"Content-Type":"application/json","Idempotency-Key":key},
        body: JSON.stringify(body)
    } : {});
    const data = await response.json();
    assert.equal(response.status, status, path + " " + JSON.stringify(data));
    return data;
}

const model = await api("engineering/meter-specification?work_order=WO-DEMO-E2E");
const meter = await api("engineering/meters/" + model.id);
const source = meter.routes.find(route => route.code === "DEMO-E2E" && route.revision === 1);
const historical = await api("engineering/routes/" + source.id);
const oldUnbound = meter.routes.find(route => route.code === "DEMO-1P-ROUTE");
const options = await api("registers/order-options?q=DEMO-1P-ROUTE");
assert.equal(options.total, 0);
const rejectedWO = await api("planning/work-orders", {order_no:"QA-" + randomUUID(),
    quantity:1,model_revision_id:model.id,route_version_id:oldUnbound.id,identity_series:"DEMO-E2E"}, 409);
assert.equal(rejectedWO.error, "REQUIRED_STEP_STATION_MISSING");

const {id} = await api("engineering/routes/draft", {model_id:model.id,base:source.id});
const read = () => api("engineering/routes/" + id);
const edit = async (action, fields, status = 200) =>
    api("engineering/routes/edit",{action,route:id,version:(await read()).edit_version,...fields},status);
const draft = await read();
const first = draft.steps[0];
const master = await api("registers/processes?q=PRC-01");
const added = master.items.find(row => row.cells[0] === "PRC-01");
await edit("add", {process:Number(added.id)});
assert.equal((await edit("release", {}, 409)).error, "REQUIRED_STEP_STATION_MISSING");
const invalid = await read();
assert.equal(invalid.status, "Draft");
const unbound = invalid.steps.find(s => s.process === "PRC-01");
await api("records/actions",{source:"routes",action:"delete",id:String(unbound.id),version:String(invalid.edit_version)});
await edit("configure", {step:first.id,position:20,control:first.flow_control,required:first.required_for_completion,
    recipe:first.recipe_version_id,procedure:first.step_settings.procedure ?? "",software:first.step_settings.function_software ?? ""});
const release = {action:"release",route:id,version:(await read()).edit_version};
const key = randomUUID();
assert.deepEqual(await api("engineering/routes/edit",release,200,key), await api("engineering/routes/edit",release,200,key));
assert.equal((await edit("release",{},409)).error, "ROUTE_VERSION_CONFLICT");

const wo = "QA-" + randomUUID();
await api("planning/work-orders",{order_no:wo,quantity:1,model_revision_id:model.id,route_version_id:id,identity_series:"DEMO-E2E"});
const released = await read();
const register = await api("registers/wo-routes?wo=" + wo);
assert.deepEqual(register.items.map(row => row.cells[2]),released.steps.map(s => s.position));
assert.deepEqual(await api("engineering/routes/" + source.id),historical);
console.log("PASS legacy WO refusal and picker, incomplete release, draft removal, reorder, idempotent release, immutable revision and WO order");
