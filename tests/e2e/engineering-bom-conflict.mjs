// Build apps/portal first, then run from MES: node tests/e2e/engineering-bom-conflict.mjs
import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

const assets = process.env.MES_PORTAL_DIST ?? fileURLToPath(new URL("../../apps/portal/dist/", import.meta.url));
const browserCache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(browserCache)) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = browserCache;
}

const model = {
    id: 7, code: "QA-BOM", name: "Synthetic draft", revision: 2,
    status: "Draft", spec: {product_family: "DCU"}, routes: [],
    bom_version: "v1", bom: [{material: "SEAL", per_meter: 0.1234, scrap_pct: 0}],
};
const updated = {
    ...model, bom_version: "v2", bom: [{material: "SEAL", per_meter: 0.7891, scrap_pct: 0}],
};
const releasePath = "/api/v1/engineering/model-revisions/7/release";
const modelPath = "/api/v1/engineering/meters/7";
const releasePosts = [];
const actions = [];
let initialModel = model;
let firstResponse;
let recoveryReads = 0;
let released = null;
let beginRetry, finishRetry;
let retryAllowed;
let initialHold = false;

const server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://localhost").pathname;
    function json(status, data) {
        response.writeHead(status, {"Content-Type":"application/json", "Cache-Control":"no-store"});
        response.end(JSON.stringify(data));
    }
    if (path === "/api/v1/session/permissions") return json(200, ["engineering.release"]);
    if (path === releasePath && request.method === "POST") {
        actions.push("POST release");
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        releasePosts.push(payload);
        if (releasePosts.length === 1) return json(409, {error:firstResponse.error ?? "BOM_VERSION_CONFLICT"});
        released = {...updated, status:"Released", bom:payload.bom};
        return json(200, {id:7});
    }
    if (path === modelPath && request.method === "GET") {
        actions.push("GET model");
        if (released) return json(200, released);
        if (!releasePosts.length) {
            if (initialHold && actions.length >= 2) {
                beginRetry();
                await retryAllowed;
            }
            return json(200, initialModel);
        }
        recoveryReads++;
        if (recoveryReads <= 2) return json(firstResponse.status, firstResponse.body);
        if (recoveryReads === 3) {
            beginRetry();
            await retryAllowed;
        }
        const review = new URL(request.url, "http://localhost").searchParams.get("bom_review") === "true";
        const recoveredBody = firstResponse.recovered ?? updated;
        return json(200, review ? {...recoveredBody, bom_write_pending:false} : recoveredBody);
    }
    if (path.startsWith("/api/")) return json(200, {items:[]});
    const filename = {"/":"index.html", "/portal.js":"portal.js", "/portal.css":"portal.css"}[path];
    if (!filename) return json(404, {});
    try {
        const mime = {"/":"text/html", "/portal.js":"text/javascript", "/portal.css":"text/css"}[path];
        const bytes = await readFile(join(assets, filename));
        response.writeHead(200, {"Content-Type":mime});
        response.end(bytes);
    } catch {
        json(503, {error:"Build apps/portal first"});
    }
});

let browser;
try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const {chromium} = await import("playwright");
    browser = await chromium.launch({channel:process.env.MES_BROWSER_CHANNEL});
    const initialPage = await browser.newPage();
    try { await checkMissingInitialVersion(initialPage); }
    finally { await initialPage.close(); }
    const failures = [];
    for (const first of [
        {name:"same token", status:200, body:{...updated, bom_version:"v1"}},
        {name:"missing token", status:200, body:{...updated, bom_version:undefined}},
        {name:"failed read", status:503, body:{error:"DATABASE_UNAVAILABLE"}},
        {name:"busy, lock check absent", error:"BOM_WRITE_BUSY", status:200, body:updated},
        {name:"busy, lock check indeterminate", error:"BOM_WRITE_BUSY", status:200, body:{...model, bom_write_pending:null}},
        {name:"busy, missing token", error:"BOM_WRITE_BUSY", status:200, body:{...updated, bom_write_pending:false, bom_version:undefined}},
        {name:"busy, rollback confirms original token", error:"BOM_WRITE_BUSY", status:200, body:{...model, bom_write_pending:true}, recovered:model, expectedVersion:"v1", expectedServerQty:/0\.1234/},
    ]) {
        const page = await browser.newPage();
        try {
            await checkRecovery(page, first);
        } catch (error) {
            failures.push(new Error(first.name, {cause:error}));
        } finally {
            finishRetry?.();
            await page.close();
        }
    }
    if (failures.length) throw new AggregateError(failures, "BOM recovery failed");
} finally {
    finishRetry?.();
    if (browser) await browser.close();
    server.closeAllConnections();
    server.close();
}

async function checkMissingInitialVersion(page) {
    for (const moveFocus of [false, true]) {
        actions.length = 0;
        releasePosts.length = 0;
        initialHold = true;
        const retryStarted = new Promise(resolve => { beginRetry = resolve; });
        retryAllowed = new Promise(resolve => { finishRetry = resolve; });
        initialModel = {...model, bom_version:undefined};
        await page.goto(`http://127.0.0.1:${server.address().port}/#engineering/models/meter-types?revision=7`);
        const review = page.getByRole("button", {name:"Release model and BOM", exact:true});
        const retry = page.getByRole("button", {name:"Retry", exact:true});
        await retry.waitFor();
        assert.equal(await review.isDisabled(), true);
        const quantity = page.locator('.eng-bom-row input[step="0.0001"]');
        const scrap = page.locator('.eng-bom-row input[step="0.01"]');
        await quantity.fill("0.4321");
        initialModel = model;
        await retry.focus();
        const recovered = page.waitForResponse(response => new URL(response.url()).pathname === modelPath && response.status() === 200);
        await page.keyboard.press("Enter");
        await Promise.race([retryStarted, recovered.then(() => { throw new Error("Expected held initial retry"); })]);
        assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Retry",
            "Initial Retry must retain focus during held GET");
        assert.equal(await retry.getAttribute("aria-disabled"), "true");
        assert.equal(await retry.getAttribute("aria-busy"), "true");
        await page.keyboard.press("Enter");
        if (moveFocus) {
            await page.keyboard.press("Shift+Tab");
            assert.ok(await scrap.evaluate(input => input === document.activeElement));
        }
        assert.deepEqual(actions, ["GET model", "GET model"]);
        finishRetry();
        await recovered;
        await retry.waitFor({state:"hidden"});
        const focusTarget = moveFocus ? scrap : review;
        assert.ok(await focusTarget.evaluate(el => el === document.activeElement),
            "Initial recovery must focus Release button only if operator stayed on Retry, else respect voluntary navigation");
        assert.equal(await quantity.inputValue(), "0.4321");
        if (!moveFocus) {
            await page.keyboard.press("Enter");
            assert.match(await page.getByRole("dialog").innerText(), /0\.4321/);
        }
        assert.deepEqual(actions, ["GET model", "GET model"]);
        assert.deepEqual(releasePosts, []);
        initialHold = false;
        await page.goto("about:blank");
    }
    console.log("PASS initial snapshot without token retains focus during held Retry, blocks duplicate Enter, restores focus or respects Shift+Tab, and retains draft");
}

async function checkRecovery(page, first) {
    firstResponse = first;
    released = null;
    releasePosts.length = 0;
    actions.length = 0;
    recoveryReads = 0;
    const retryStarted = new Promise(resolve => { beginRetry = resolve; });
    retryAllowed = new Promise(resolve => { finishRetry = resolve; });
    page.setDefaultTimeout(6500);
    const unexpectedWrites = [];
    page.on("request", request => {
        if (request.method() !== "GET" && !(request.method() === "POST" && new URL(request.url()).pathname === releasePath)) {
            unexpectedWrites.push([request.method(), request.url()]);
        }
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/#engineering/models/meter-types?revision=7`);
    const quantity = page.locator('.eng-bom-row input[step="0.0001"]');
    const scrap = page.locator('.eng-bom-row input[step="0.01"]');
    const review = page.getByRole("button", {name:"Release model and BOM", exact:true});
    const dialog = page.getByRole("dialog");
    const confirm = dialog.getByRole("button", {name:"Confirm release", exact:true});
    assert.equal(await quantity.inputValue(), "0.1234");
    await quantity.fill("0.4321");
    await scrap.fill("1.25");
    await review.press("Enter");
    assert.match(await dialog.innerText(), /0\.4321/);
    const draft = [{material:"SEAL", per_meter:0.4321, scrap_pct:1.25}];
    const retry = page.getByRole("button", {name:"Retry", exact:true});
    const expectedActions = ["GET model", "POST release"];
    // Both the automatic GET and the first manual retry return an unusable snapshot.
    for (const action of [confirm, retry]) {
        const reload = page.waitForResponse(response =>
            new URL(response.url()).pathname === modelPath && response.status() === first.status);
        await action.press("Enter");
        await reload;
        expectedActions.push("GET model");
        assert.deepEqual(actions, expectedActions);
        assert.deepEqual(releasePosts, [{bom_version:"v1", bom:draft}]);
        await Promise.race([retry.waitFor(), page.locator('button[aria-haspopup="dialog"]:enabled')
            .filter({hasText:"Release model and BOM"}).waitFor()]);
        assert.equal(await review.isDisabled(), true, `${first.name}: release unlocked without a new BOM version`);
        assert.equal(await quantity.inputValue(), "0.4321");
        assert.equal(await scrap.inputValue(), "1.25");
        assert.equal(await dialog.count(), 0);
        if (action === retry) {
            await page.waitForFunction(() => {
                const button = document.activeElement;
                return button?.tagName === "BUTTON" && button.textContent.trim() === "Retry" &&
                    button.getAttribute("aria-disabled") !== "true";
            }, undefined, {timeout:1500});
        }
    }
    const freshRead = page.waitForResponse(response =>
        new URL(response.url()).pathname === modelPath && response.status() === 200);
    let reachedRetry = false;
    for (let i = 0; i < 80; i++) {
        await page.keyboard.press("Tab");
        if (await retry.evaluate(button => button === document.activeElement)) {
            reachedRetry = true;
            break;
        }
    }
    assert.ok(reachedRetry, "Retry must be reachable by Tab");
    await page.keyboard.press("Enter");
    await Promise.race([retryStarted, freshRead.then(() => { throw new Error("Expected a held retry"); })]);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Retry",
        "Retry must retain focus during the held GET");
    assert.equal(await retry.getAttribute("aria-disabled"), "true");
    await page.keyboard.press("Enter");
    const moveFocus = first.name === "missing token";
    if (moveFocus) {
        await page.keyboard.press("Shift+Tab");
        assert.ok(await scrap.evaluate(input => input === document.activeElement));
    }
    assert.equal(await review.isDisabled(), true, "Release must stay locked while retrying");
    expectedActions.push("GET model");
    assert.deepEqual(actions, expectedActions);
    finishRetry();
    await freshRead;
    await review.waitFor();
    const expectedQtyPattern = first.expectedServerQty ?? /0\.7891/;
    await page.getByText(new RegExp("Current BOM stored on server.*" + expectedQtyPattern.source)).waitFor();
    const focusTarget = moveFocus ? scrap : page.getByRole("alert").filter({hasText:"Current BOM stored on server"});
    assert.ok(await focusTarget.evaluate(element => element === document.activeElement),
        "A fresh snapshot must preserve the operator's focus or focus the updated comparison");
    assert.equal(await quantity.inputValue(), "0.4321");
    assert.equal(await scrap.inputValue(), "1.25");
    assert.equal(releasePosts.length, 1, "The fresh version must not automatically release");
    assert.equal(await dialog.count(), 0, "The operator must reopen the review");
    await review.press("Enter");
    assert.match(await dialog.innerText(), /0\.4321/);
    assert.equal(releasePosts.length, 1, "Review must not submit before confirmation");
    const successfulRelease = page.waitForResponse(response =>
        new URL(response.url()).pathname === releasePath && response.status() === 200);
    await confirm.press("Enter");
    await successfulRelease;
    await page.getByRole("table", {name:"BOM", exact:true}).waitFor();
    const expectedVersion = first.expectedVersion ?? "v2";
    assert.deepEqual(releasePosts, [{bom_version:"v1", bom:draft}, {bom_version:expectedVersion, bom:draft}]);
    assert.deepEqual(actions, [...expectedActions, "POST release", "GET model"]);
    assert.deepEqual(unexpectedWrites, []);
    console.log(`PASS BOM 409 → ${first.status} (${first.name}) → GET ${expectedVersion} → explicit release. Quantity 0.4321 and scrap 1.25 retained.`);
}
