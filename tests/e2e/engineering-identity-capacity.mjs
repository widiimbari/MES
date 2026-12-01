// Run with a disposable planning-to-delivery database and its write API:
// node tests/e2e/engineering-identity-capacity.mjs http://127.0.0.1:<QA port>
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {randomUUID} from "node:crypto";

const origin = new URL(process.argv[2]);
assert.equal(origin.hostname, "127.0.0.1");
assert.ok(origin.port && !["47131", "47140"].includes(origin.port));
assert.equal(process.env.PGHOST, "127.0.0.1");
assert.equal(process.env.PGDATABASE, "stationqa");
assert.ok(Number(process.env.PGPORT) > 0 && !["5432","47131","47140"].includes(process.env.PGPORT));
const sql = query => execFileSync("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1", "-c", query], {encoding:"utf8"}).replaceAll("\r\n","\n").trim();
async function request(path, body, key = randomUUID()) {
    const response = await fetch(new URL("/api/v1/" + path, origin), body && {
        method:"POST", headers:{"Content-Type":"application/json", "Idempotency-Key":key},
        body:JSON.stringify(body)
    });
    return {status:response.status, data:await response.json()};
}
async function ok(path, body) {
    const {status,data} = await request(path,body);
    assert.equal(status,200,JSON.stringify(data));
    return data;
}

const tag = "QA-MAX-" + randomUUID().slice(0,8);
const model = Number(sql("select model_revision_id from engineering.identity_series where code='DEMO-3P'"));
const {id:route} = await ok("engineering/routes/draft", {code:tag,model_id:model});
assert.equal(sql("select id from engineering.route_versions where code='" + tag + "'"),String(route));
const processId = Number((await ok("registers/processes?q=PRC-01")).items.find(p=>p.cells[0]==="PRC-01").id);
const profile = (await ok("engineering/station-options")).profiles[0];
await ok("engineering/routes/edit", {route,version:0,action:"add",process:processId});
const step = (await ok("engineering/routes/" + route)).steps[0].id;
await ok("engineering/routes/edit", {route,version:1,action:"bind",step,station:profile.station_id,profile:profile.id});
await ok("engineering/routes/edit", {route,version:2,action:"release"});

const last = "9".repeat(30);
const exhausted = "1" + "0".repeat(30);
// A new NUMERIC_RANGE fixture lets both the serial and barcode reach the maximum on the same unit.
sql(`insert into engineering.serial_profiles(revision,base_width,code,family,algorithm,verification,evidence_ref,content_sha256)
    values (1,30,'${tag}','NON_STS','NUMERIC_RANGE','Verified','QA fixture',sha256('QA'));
    update engineering.serial_profiles set status='Released' where code='${tag}';
    insert into production.serial_counters(profile_id,namespace,next_base,last_base)
    select id,'${tag}',${last},${last} from engineering.serial_profiles where code='${tag}';`);
const provision = "engineering/identity-series";
const series = {code:tag,model_revision_id:model,serial_namespace:tag,barcode_prefix:tag+"-",digits:30,first_base:last,last_base:last};
const {code:active} = await ok(provision,series);
// Either description could generate the same barcode, including across differing prefix lengths.
const spareRange = {...series,code:tag+"-spare",barcode_prefix:tag+"-spare-",digits:4,first_base:"0001",last_base:"0002"};
const nested = {...spareRange,code:tag+"-nested",barcode_prefix:spareRange.barcode_prefix+"0",digits:3,first_base:"001",last_base:"002"};
const competitors = [spareRange,nested];
const outcomes = await Promise.all(competitors.map(s=>request(provision,s)));
assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,409]);
assert.equal(outcomes.find(r=>r.status===409).data.error,"IDENTITY_BARCODE_RANGE_CONFLICT");
const spare = outcomes.find(r=>r.status===200).data.code;

const otherCounters = () => sql(`select namespace,next_base::text from production.serial_counters where namespace<>'${tag}' order by namespace;
    select code,next_base::text from engineering.identity_series where code<>'${active}' order by code`);
const untouched = otherCounters();
const workOrders = "planning/work-orders";
const order = {order_no:tag,model_revision_id:model,route_version_id:route,identity_series:active,quantity:1};
const requests = [1,2].map(i=>({body:{...order,order_no:tag+"-"+i},key:randomUUID()}));
const results = await Promise.all(requests.map(r=>request(workOrders,r.body,r.key)));
assert.deepEqual(results.map(r=>r.status).sort(),[200,409],JSON.stringify(results));
assert.equal(results.find(r=>r.status===409).data.error,"BARCODE_RANGE_EXHAUSTED");
const winner = results.findIndex(r=>r.status===200);
assert.deepEqual(await request(workOrders,requests[winner].body,requests[winner].key),results[winner]);
assert.deepEqual(await request(workOrders,{...order,order_no:tag+"-again"}),
    {status:409,data:{error:"BARCODE_RANGE_EXHAUSTED"}});
assert.deepEqual(await request(workOrders,{...order,identity_series:spare,order_no:tag+"-serial"}),
    {status:409,data:{error:"SERIAL_RANGE_EXHAUSTED"}});
assert.equal(otherCounters(),untouched);
assert.equal(sql(`select next_base from engineering.identity_series where code='${active}';
    select next_base from production.serial_counters where namespace='${tag}'`),[exhausted,exhausted].join("\n"));
assert.equal(sql(`select u.primary_barcode,u.bound_serial from production.units u
    join planning.production_orders o on o.id=u.order_id where o.identity_series_code='${active}'`),series.barcode_prefix+last+"|"+last);
assert.equal(sql(`select count(*) from production.serial_allocations where namespace='${tag}';
    select count(*) from planning.production_orders where identity_series_code in ('${spare}','${active}')`),"1\n1");
console.log("PASS overlapping ranges serialized, last 30-digit barcode and serial allocated once, replay stable, exhaustion rolls back, other counters intact");
