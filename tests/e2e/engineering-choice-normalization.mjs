// Seed a private 0017 database, upgrade it, then verify with the same fixture file.
// node engineering-choice-normalization.mjs <seed-legacy|verify> <QA origin> <fixture.json>
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile, writeFile} from "node:fs/promises";

const [phase, address, fixture] = process.argv.slice(2);
const origin = new URL(address);
assert.equal(origin.hostname, "127.0.0.1");
assert.ok(origin.port && !["47131", "47140"].includes(origin.port));
assert.ok(["seed-legacy", "verify"].includes(phase) && fixture);

async function api(path, body, status = 200) {
    const response = await fetch(new URL("/api/v1/engineering/" + path, origin), body && {
        method: "POST", headers: {"Content-Type": "application/json", "Idempotency-Key": randomUUID()},
        body: JSON.stringify(body)
    });
    const data = await response.json();
    assert.equal(response.status, status, path + ": " + JSON.stringify(data));
    return data;
}

const plain = "QA  Blue", padded = "\tQA  Blue\t", leadingZero = "0007";
const legacy = [plain, padded, leadingZero];
const family = code => api("product-families/" + code);
const list = async id => (await api("choice-lists")).find(row => row.id === id);
const field = (code, version, key, options, source, status = 200) => api("product-master", {
    code, version, action: "field", field: {key, label: key, kind: "choice", required: false,
        options, choice_list_id: source}
}, status);

if (phase === "seed-legacy") {
    const suffix = randomUUID().slice(0, 8).toUpperCase();
    const code = "QA_CHOICES_" + suffix;
    const {id} = await api("choice-lists", {action: "create", name: code, items: legacy});
    await api("product-master", {action: "create", code, name: code});
    await field(code, 1, "linked", [], id);
    await field(code, 2, "inline", legacy, null);
    const device = {code: "QA-" + suffix, model: "Synthetic choice history", family: code, specification: ""};
    const model = await api("meters", {...device, extra: {linked: padded, inline: padded}});
    await api("model-revisions/" + model.id + "/release", {bom_version:(await api("meters/"+model.id)).bom_version,bom: [{material: "SEAL", per_meter: 1}]});
    const historical = await api("meters/" + model.id);
    assert.equal(historical.spec.linked, padded);
    assert.equal(historical.spec.inline, padded);
    await writeFile(fixture, JSON.stringify({code, id, device, modelId: model.id, historical}), {flag: "wx"});
    console.log("PASS seeded exact legacy pairs and released model on pre-upgrade API");
} else {
    const {code, id, device, modelId, historical:seeded} = JSON.parse(await readFile(fixture, "utf8"));
    const woPath = "meter-specification?work_order=WO-DEMO-E2E";
    const historicWO = await api(woPath);
    const duplicate = await api("choice-lists", {action:"create", name:"Duplicate", items:[" 00127 ", "00127"]}, 409);
    assert.equal(duplicate.error, "DUPLICATE_CHOICE_ITEM");
    const original = await list(id);
    assert.deepEqual(original.items, legacy);
    const before = await family(code);
    const inline = catalog => catalog.fields.find(f => f.key === "inline").options;
    assert.deepEqual(inline(before), legacy);
    const historical = await api("meters/" + modelId);
    // A newer binary may expose more keys. Each field from the old revision must survive exactly.
    for (const [key, value] of Object.entries(seeded)) assert.deepEqual(historical[key], value, key);

    const change = (action, value, version, status = 200) =>
        api("choice-lists", {action, value, version, id}, status);
    assert.equal((await change("add_item", "\t", original.version, 422)).error, "INVALID_CHOICE_LIST");
    assert.equal((await field(code, before.version, "inline", ["\t"], null, 422)).error, "INVALID_PRODUCT_FIELD");
    assert.equal((await change("add_item", " " + plain, original.version, 409)).error, "DUPLICATE_CHOICE_ITEM");
    await field(code, before.version, "inline", ["New", "\tNew  "], null, 422);
    assert.deepEqual(await list(id), original);
    assert.deepEqual(await family(code), before);

    // Opposite removals detect both comparison by trimmed key and rewriting the survivor.
    await change("remove_item", padded, original.version);
    assert.deepEqual((await list(id)).items, [plain, leadingZero]);
    await field(code, before.version, "inline", [padded, leadingZero], null);
    assert.deepEqual(inline(await family(code)), [padded, leadingZero]);
    assert.deepEqual(await api("meters/" + modelId), historical);

    // Only the padded inline spelling survives. A fresh model accepts either representation.
    const identity = Object.hasOwn(historical, "pcb") ? {english_name:"Choice fixture", category_code:"210003", pcb:"0002"} : {};
    const newDevice = {...device, ...identity};
    const modelWith = (suffix, linked, inline) => ({...newDevice, code:device.code+suffix, extra:{linked,inline}});
    const canonical = await api("meters", modelWith("-KEY", padded, plain));
    const canonicalSpec = (await api("meters/"+canonical.id)).spec;
    assert.equal(canonicalSpec.linked, plain);
    assert.equal(canonicalSpec.inline, plain);
    const newItems = ["\tQA  Amber  ", " 0008\t"];
    const clean = ["QA  Amber", "0008"];
    const created = await api("choice-lists", {action: "create", name: "Clean options", items: newItems});
    assert.deepEqual((await list(created.id)).items, clean);
    await field(code, (await family(code)).version, "inline", newItems, null);
    assert.deepEqual(inline(await family(code)), clean);
    await change("add_item", " 0008\t", (await list(id)).version);
    assert.deepEqual((await list(id)).items, [plain, leadingZero, "0008"]);
    const saved = await api("meters", {...newDevice, code: device.code + "-NEW", extra: {linked: plain, inline: "0008"}});
    const {spec} = await api("meters/" + saved.id);
    assert.equal(spec.linked, plain);
    assert.equal(spec.inline, "0008");
    assert.deepEqual(await api("meters/" + modelId), historical);
    await change("remove_item", plain, (await list(id)).version);
    const withdrawn = {linked:plain, inline:plain};
    const child = await api("meters", {...device,base:modelId,previous:historical.spec,extra:withdrawn});
    const childSpec = (await api("meters/"+child.id)).spec;
    assert.equal(childSpec.linked, padded);
    assert.equal(childSpec.inline, padded);
    await api("meters", modelWith("-BAD", plain, "0008"), 422);
    await api("meters", {...device,base:child.id,previous:childSpec,extra:{...withdrawn,linked:"other stale"}}, 422);
    assert.deepEqual(await api("meters/"+modelId), historical);

    const codes = await api("choice-lists", {action:"create",name:"PLN test",items:[" 00127 "]});
    assert.deepEqual((await list(codes.id)).items, ["00127"]);
    const modify = (value, version, status=200) =>
        api("choice-lists",{action:"add_item",id:codes.id,value,version},status);
    await modify(" 00127 ",1,409);
    await modify("\t",1,422);
    await modify(" 00777 ",1);
    assert.deepEqual((await list(codes.id)).items, ["00127","00777"]);
    const electricity = await family("ELECTRICITY_METER");
    await api("product-master",{code:electricity.code,version:electricity.version,action:"field",field:{
        ...electricity.fields.find(f=>f.key==="pln_code"),required:false,choice_list_id:codes.id
    }});
    const rating = {wiring:"1P2W",connection:"DIRECT",standard:"QA",base_current_a:5,max_current_a:60,
        voltage_ln_v:230,frequency_hz:50,pulse_per_kwh:1000,active_class:"1",pln_code:"\t00777 "};
    const electricityModel = await api("meters",{code:device.code+"-PLN",model:"QA electricity",
        english_name:"QA electricity",category_code:"210001",pcb:"0002",family:electricity.code,phases:1,profile:"STS",specification:"",ratings:rating});
    assert.equal((await api("meters/"+electricityModel.id)).spec.pln_code,"00777");
    assert.deepEqual(await api(woPath), historicWO);
    console.log("PASS linked/inline blank rejection, duplicate/version rollback, exact legacy removal, historical model, internal spaces and leading zeros");
}
