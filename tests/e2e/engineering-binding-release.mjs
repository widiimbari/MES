// Run on a disposable copy of the planning-to-delivery seed, before creating DEMO-E2E r2.
// PGDATABASE must be stationqa. PGHOST and both service ports must be explicit loopback QA settings.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {randomUUID} from "node:crypto";

const origin = new URL(process.argv[2]);
const env = process.env;
assert.equal(origin.hostname, "127.0.0.1");
assert.ok(origin.port && !["47131", "47140"].includes(origin.port));
assert.equal(env.PGHOST, "127.0.0.1");
assert.equal(env.PGDATABASE, "stationqa");
assert.ok(Number(env.PGPORT) > 0 && !["5432", "47131", "47140"].includes(env.PGPORT));
const sql = statement => execFileSync("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1", "-c", statement], {encoding:"utf8"}).trim();
async function api(path, body, expected = 200) {
    const response = await fetch(new URL("/api/v1/" + path, origin), body && {
        method:"POST", headers:{"Content-Type":"application/json", "Idempotency-Key":randomUUID()},
        body:JSON.stringify(body)
    });
    const result = await response.json();
    assert.equal(response.status, expected, path + " " + JSON.stringify(result));
    return result;
}
const qa = "QA-STA-" + randomUUID();
const read = id => api("engineering/routes/" + id);
const snapshot = () => api("registers/wo-routes?wo=WO-DEMO-E2E");
const savedWO = await snapshot();
const {id:model} = await api("engineering/meter-specification?work_order=WO-DEMO-E2E");
const {routes} = await api("engineering/meters/" + model);
const original = routes.find(r => r.code === "DEMO-E2E" && r.revision === 1);
const savedRoute = await read(original.id);
const {id:empty} = await api("engineering/routes/draft", {model_id:model,code:qa});
// Confirm the HTTP server and psql share this exact disposable database before editing fixture status.
assert.equal(sql("select id from engineering.route_versions where code='" + qa + "'"), String(empty));
const {id:copy} = await api("engineering/routes/draft", {model_id:model,base:original.id});
const step = (await read(copy)).steps.find(s => s.process === "PRC-09");
const stored = step.stations.find(b => b.code === "BENCH-PRC-09");
const options = await api("engineering/station-options");
const alternative = options.profiles.find(p => p.station_id !== stored.station_id);
assert.ok(alternative);
async function edit(id, action, fields = {}, status = 200) {
    return api("engineering/routes/edit", {route:id,version:(await read(id)).edit_version,action,...fields}, status);
}
async function binding(route, stepId, station) {
    return (await read(route)).steps.find(s => s.id === stepId).stations.find(b => b.station_id === station);
}
function state(b) {
    return [b.binding_active, b.station_active, b.profile_status, b.active, b.release_blocker];
}
const missing = "REQUIRED_STEP_STATION_MISSING";
const profileBlock = "STEP_OPERATION_PROFILE_NOT_RELEASED";

const stationActive = value => sql("update mes.stations set active=" + value + " where id=" + stored.station_id);
assert.deepEqual(state(stored), [true,true,"Released",true,null]);
try {
    // Submit using the precise version displayed before a separate catalogue transaction.
    const reviewed = (await read(copy)).edit_version;
    stationActive(false);
    const refusal = await api("engineering/routes/edit", {route:copy,version:reviewed,action:"release"},409);
    assert.equal(refusal.error, missing);
    assert.deepEqual(state(await binding(copy,step.id,stored.station_id)), [true,false,"Released",false,null]);
    assert.equal((await read(copy)).status,"Draft");
    stationActive(true);
    assert.deepEqual(state(await binding(copy,step.id,stored.station_id)), [true,true,"Released",true,null]);
    stationActive(false);
    await edit(copy, "bind", {step:step.id,station:alternative.station_id,profile:alternative.id});
    assert.equal((await binding(copy,step.id,alternative.station_id)).active,true);
    await edit(copy, "release");
    assert.equal((await read(copy)).status,"Released");
    console.log("PASS stale review -> 409, refreshed inactive station, reactivation, inactive station + eligible alternative -> release");
} finally {
    stationActive(true);
}

await edit(empty, "add", {process:step.process_id});
const newStep = (await read(empty)).steps[0].id;
// Represent a previously stored binding to an unreleased profile. Normal API binding rejects such a pair.
const fixtureProfile = Number(sql("insert into engineering.station_operation_profiles(revision,code,operation_mode,execution_owner,content_sha256) values(1,'" + qa + "','MANUAL','AGENT_EXECUTED',sha256('QA')) returning id"));
sql("insert into engineering.step_station_bindings(route_step_id,station_id,operation_profile_id) values (" +
    [newStep,stored.station_id,fixtureProfile].join(",") + ")");
assert.deepEqual(state(await binding(empty,newStep,stored.station_id)), [true,true,"Draft",false,profileBlock]);
assert.equal((await edit(empty, "release", {}, 409)).error,missing);
await edit(empty, "bind", {step:newStep,station:alternative.station_id,profile:alternative.id});
assert.equal((await binding(empty,newStep,alternative.station_id)).active,true);
assert.equal((await edit(empty, "release", {}, 409)).error,profileBlock);
sql("update engineering.station_operation_profiles set status='Released' where id=" + fixtureProfile);
assert.deepEqual(state(await binding(empty,newStep,stored.station_id)),[true,true,"Released",true,null]);
sql("update engineering.station_operation_profiles set status='Retired' where id=" + fixtureProfile);
assert.deepEqual(state(await binding(empty,newStep,stored.station_id)),[true,true,"Retired",false,profileBlock]);
assert.equal((await edit(empty, "release", {}, 409)).error,profileBlock);
await edit(empty,"unbind",{step:newStep,station:stored.station_id});
assert.deepEqual(state(await binding(empty,newStep,stored.station_id)),[false,true,"Retired",false,null]);
await edit(empty,"release");
const eligible = await api("registers/order-options?q=" + qa);
const choice = eligible.items.find(row => Number(row.cells[4]) === empty);
assert.ok(choice);
const newWO = await api("planning/work-orders",{order_no:qa,model_revision_id:model,route_version_id:empty,
    identity_series:choice.cells[2],quantity:1});
assert.equal(newWO.quantity,1);
assert.equal((await api("registers/wo-routes?wo=" + qa)).items[0].cells[3],"PRC-09");
assert.deepEqual(await read(original.id),savedRoute);
assert.deepEqual(await snapshot(),savedWO);
console.log("PASS sole Draft -> 409 missing, mixed Draft/Retired -> 409 profile, restore, unbind, release -> new WO, historical WO and r1 unchanged");
