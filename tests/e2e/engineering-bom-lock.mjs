// Use the Rust writer serving the built portal and the private seeded bomqa database.
// PGHOST, PGPORT, PGDATABASE and PGUSER must point psql to that same private database.
// node tests/e2e/engineering-bom-lock.mjs http://127.0.0.1:<private-port>
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {randomUUID} from "node:crypto";
import {once} from "node:events";
import {existsSync} from "node:fs";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";

const origin = new URL(process.argv[2]);
assert.equal(origin.hostname, "127.0.0.1");
assert.ok(origin.port && !["47131", "47140"].includes(origin.port));
assert.equal(process.env.PGHOST, "127.0.0.1");
assert.equal(process.env.PGDATABASE, "bomqa");
assert.ok(process.env.PGPORT && !["5432", "47141"].includes(process.env.PGPORT));
const cache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const {chromium} = await import("playwright");

async function api(path, body) {
    const response = await fetch(new URL("/api/v1/" + path, origin), body && {
        method: "POST", headers: {"Content-Type":"application/json", "Idempotency-Key":randomUUID()},
        body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data;
}

async function draftFixture() {
    const model = {
        code:"QA-LOCK-" + randomUUID().slice(0, 8), model:"QA BOM lock", phases:1, profile:"STS", specification:"",
        english_name:"QA BOM lock", category_code:"210001", pcb:"0002",
        ratings:{wiring:"1P2W", connection:"DIRECT", standard:"QA", base_current_a:5, max_current_a:60,
            voltage_ln_v:230, frequency_hz:50, pulse_per_kwh:1000, active_class:"1", sgc:"001234"},
    };
    const {id:base} = await api("engineering/meters", model);
    const source = await api("engineering/meters/" + base);
    await api("engineering/model-revisions/" + base + "/release", {
        bom_version:source.bom_version, bom:[{material:"SEAL", per_meter:0.1234, scrap_pct:0}],
    });
    const {id} = await api("engineering/meters", {...model, base, previous:source.spec});
    return {draft:await api("engineering/meters/" + id), history:await api("engineering/meters/" + base)};
}

// RETURNING signals that the competing transaction owns this fixture row.
async function withWriter(draft, outcome, whileLocked) {
    const child = spawn("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1", "-v", "id=" + draft.id, "-v", "code=" + draft.code],
        {stdio:["pipe", "pipe", "inherit"], windowsHide:true});
    const exit = once(child, "close");
    const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
    try {
        child.stdin.write(`BEGIN;
            SET LOCAL idle_in_transaction_session_timeout='60s';
            UPDATE engineering.bom_lines b SET per_meter=0.7891
              FROM engineering.model_revisions r JOIN engineering.product_models m ON m.id=r.model_id
             WHERE r.id=:'id'::integer AND m.code=:'code' AND r.status='Draft'
               AND b.model_revision_id=r.id AND b.material='SEAL' RETURNING 'LOCKED';
            \\echo DONE
`);
        assert.equal((await lines.next()).value, "LOCKED", "Expected one draft BOM line in the private fixture");
        await whileLocked();
        child.stdin.end(outcome === "commit" ? "COMMIT;\n" : "ROLLBACK;\n");
    } finally {
        if (!child.stdin.writableEnded) child.stdin.end("ROLLBACK;\n");
        assert.equal((await exit)[0], 0, "psql writer did not finish cleanly");
    }
}

async function checkRecovery(page, outcome) {
    const {draft, history} = await draftFixture();
    const modelPath = "/api/v1/engineering/meters/" + draft.id;
    const releasePath = "/api/v1/engineering/model-revisions/" + draft.id + "/release";
    const reviewPath = modelPath + "?bom_review=true";
    const trace = [];
    const posts = [];
    page.on("request", request => {
        const url = new URL(request.url());
        if (url.pathname === modelPath || request.method() !== "GET") {
            trace.push(request.method() + " " + url.pathname + url.search);
            if (request.method() === "POST") posts.push(request.postDataJSON());
        }
    });
    const responseAt = path => page.waitForResponse(response => new URL(response.url()).pathname === path);
    async function snapshotAfter(button, pending) {
        const [response] = await Promise.all([responseAt(modelPath), button.press("Enter")]);
        assert.equal(response.status(), 200);
        assert.equal(new URL(response.url()).searchParams.get("bom_review"), "true");
        const snapshot = await response.json();
        assert.equal(snapshot.bom_write_pending, pending);
        assert.equal(snapshot.status, "Draft");
        return snapshot;
    }
    await page.goto(new URL("/#engineering/models/meter-types?revision=" + draft.id, origin).href);
    const quantity = page.locator('.eng-bom-row input[step="0.0001"]');
    const scrap = page.locator('.eng-bom-row input[step="0.01"]');
    const review = page.getByRole("button", {name:"Release model and BOM", exact:true});
    const dialog = page.getByRole("dialog");
    const confirm = dialog.getByRole("button", {name:"Confirm release", exact:true});
    const retry = page.getByRole("button", {name:"Retry", exact:true});
    assert.equal(await quantity.inputValue(), "0.1234");
    await quantity.fill("0.4321");
    await scrap.fill("1.25");
    await review.press("Enter");
    const bom = [{material:"SEAL", per_meter:0.4321, scrap_pct:1.25}];
    const initial = {bom_version:draft.bom_version, bom};
    await withWriter(draft, outcome, async () => {
        const [denied, pending] = await Promise.all([responseAt(releasePath), snapshotAfter(confirm, true)]);
        assert.equal(denied.status(), 409);
        assert.equal((await denied.json()).error, "BOM_WRITE_BUSY");
        assert.equal(pending.bom_version, draft.bom_version);
        await retry.waitFor();
        assert.equal(await review.isDisabled(), true);
        assert.equal((await snapshotAfter(retry, true)).bom_version, draft.bom_version);
        await retry.waitFor();
        assert.equal(await review.isDisabled(), true);
        assert.equal(await dialog.count(), 0);
        assert.equal(await quantity.inputValue(), "0.4321");
        assert.equal(await scrap.inputValue(), "1.25");
        assert.deepEqual(posts, [initial]);
    });
    const recovered = await snapshotAfter(retry, false);
    assert.ok(recovered.bom_version);
    assert.equal(recovered.bom_version === draft.bom_version, outcome === "rollback");
    assert.equal(recovered.bom[0].per_meter, outcome === "rollback" ? 0.1234 : 0.7891);
    await retry.waitFor({state:"hidden"});
    assert.equal(await quantity.inputValue(), "0.4321");
    assert.equal(await scrap.inputValue(), "1.25");
    assert.equal(await dialog.count(), 0);
    await review.press("Enter");
    assert.match(await dialog.innerText(), /0\.4321/);
    assert.deepEqual(posts, [initial], "Review requires a separate confirmation");
    const [released] = await Promise.all([responseAt(releasePath), confirm.press("Enter")]);
    assert.equal(released.status(), 200);
    await page.getByRole("table", {name:"BOM", exact:true}).waitFor();
    assert.deepEqual(posts, [initial, {bom_version:recovered.bom_version, bom}]);
    assert.deepEqual(trace.slice(0, -1), ["GET " + modelPath, "POST " + releasePath, "GET " + reviewPath,
        "GET " + reviewPath, "GET " + reviewPath, "POST " + releasePath]);
    assert.ok(["GET " + modelPath, "GET " + reviewPath].includes(trace.at(-1)), "Refresh released model");
    const final = await api("engineering/meters/" + draft.id);
    assert.equal(final.status, "Released");
    assert.deepEqual(final.bom, [{...bom[0], model_revision_id:draft.id}]);
    assert.deepEqual(await api("engineering/meters/" + history.id), history);
    console.log(JSON.stringify({outcome, id:draft.id, initialToken:draft.bom_version, recoveredToken:recovered.bom_version,
        firstRelease:"409 BOM_WRITE_BUSY", reviewPending:[true,true,false], trace, posts, status:final.status, bom:final.bom}));
}

const woHistory = await api("registers/wo-routes?wo=WO-DEMO-E2E");
assert.ok(woHistory.items.some(row => row.cells[0] === "WO-DEMO-E2E"));
const browser = await chromium.launch({channel:process.env.MES_BROWSER_CHANNEL});
try {
    for (const outcome of ["rollback", "commit"]) {
        const page = await browser.newPage();
        page.setDefaultTimeout(10000);
        try { await checkRecovery(page, outcome); }
        finally { await page.close(); }
    }
} finally { await browser.close(); }
assert.deepEqual(await api("registers/wo-routes?wo=WO-DEMO-E2E"), woHistory);
console.log("PASS both browser recoveries and historical WO and model revisions");
