// Run seed-legacy at 0017, reproduce at 0019, then verify after the fix on the same private API.
// node model-choice-legacy-tab.mjs <phase> <QA origin> <fixture.json>
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile, writeFile} from "node:fs/promises";

const [phase, address, fixture] = process.argv.slice(2);
const origin = new URL(address);
assert.equal(origin.hostname, "127.0.0.1");
assert.ok(origin.port && !["47131", "47140"].includes(origin.port));
assert.ok(["seed-legacy", "reproduce", "verify"].includes(phase) && fixture);

async function api(path, body, status = 200) {
    const response = await fetch(new URL("/api/v1/engineering/" + path, origin), body && {
        method: "POST", headers: {"Content-Type": "application/json", "Idempotency-Key": randomUUID()},
        body: JSON.stringify(body)
    });
    const data = await response.json();
    assert.equal(response.status, status, path + ": " + JSON.stringify(data));
    if (status === 422) assert.equal(data.error, "INVALID_PRODUCT_VALUE");
    return data;
}

const meter = id => api("meters/" + id);
const tab = "\t";
if (phase === "seed-legacy") {
    const suffix = randomUUID().slice(0, 8).toUpperCase();
    const family = "QA_TAB_" + suffix;
    const device = {code: "QA-" + suffix, model: "Tab regression", family, specification: ""};
    let {version} = await api("product-master", {action: "create", code: family, name: family});
    for (const key of ["finish", "clear_me", "alternate"]) {
        ({version} = await api("product-master", {action: "field", code: family, version,
            field: {key, label: key, kind: "choice", required: false, options: [tab, "Blue"]}}));
    }
    const {id} = await api("meters", {...device, extra: {finish: tab, clear_me: tab}});
    await api("model-revisions/" + id + "/release", {bom_version:(await api("meters/"+id)).bom_version,bom: [{material: "SEAL", per_meter: 1}]});
    const released = await meter(id);
    assert.equal(released.status, "Released");
    assert.equal(released.spec.finish, tab);
    assert.equal(released.spec.clear_me, tab);
    assert.ok(!("alternate" in released.spec));
    await writeFile(fixture, JSON.stringify({device, released}), {flag: "wx"});
    console.log("PASS 0017 released optional inline tab fixture");
} else {
    const {device, released:seeded} = JSON.parse(await readFile(fixture, "utf8"));
    const save = (base, extra, note, status, previous = base.spec) => api("meters", {
        ...device, base: base.id, previous, specification: note, extra
    }, status);
    const released = await meter(seeded.id);
    // A newer binary may expose more keys. Each field from the old revision must survive exactly.
    for (const [key, value] of Object.entries(seeded)) assert.deepEqual(released[key], value, key);
    if (phase === "reproduce") {
        await save(released, {finish: tab}, "unrelated edit", 422);
        console.log("PASS reproduced 0019 rejection of an unchanged source tab");
    } else {
        // Both choice catalogs still contain a tab. Only this server revision and key own it.
        const identity = Object.hasOwn(released, "pcb") ? {english_name:"Tab fixture", category_code:"210003", pcb:"0002"} : {};
        await api("meters", {...device, ...identity, code: device.code + "-NEW",
            previous: released.spec, extra: {finish: tab}}, 422);
        await save(released, {finish: "\t\t"}, "different whitespace", 422);
        await save(released, {finish: tab, alternate: tab}, "copied tab", 422, {...released.spec, alternate: tab});
        const untouched = {finish: tab, clear_me: tab};
        const child = await save(released, untouched, "unrelated edit");
        assert.notEqual(child.id, released.id);
        let draft = await meter(child.id);
        assert.equal(draft.status, "Draft");
        assert.equal(draft.revision, released.revision + 1);
        assert.equal(draft.spec.note, "unrelated edit");
        assert.equal(draft.spec.finish, tab);
        assert.equal(draft.spec.clear_me, tab);
        assert.equal((await save(draft, untouched, "second edit")).id, draft.id);
        draft = await meter(child.id);
        assert.equal(draft.spec.note, "second edit");
        assert.equal(draft.spec.finish, tab);
        assert.equal(draft.spec.clear_me, tab);
        await save(draft, {finish: "Blue"}, "replace finish and clear second tab");
        draft = await meter(child.id);
        assert.equal(draft.spec.finish, "Blue");
        assert.ok(!("clear_me" in draft.spec));
        await save(draft, {}, "clear optional choice");
        draft = await meter(child.id);
        assert.ok(!("finish" in draft.spec));
        await save(draft, {finish: tab}, "cannot restore removed tab", 422, {...draft.spec, finish: tab});
        assert.deepEqual(await meter(child.id), draft);
        console.log("PASS reloaded tab after release-to-draft and draft edit, new/cross-field/spoofed tabs rejected, explicit change and clear");
    }
    assert.deepEqual(await meter(released.id), released);
}
