// Run from the MES root: node --test tests/e2e/choice-list-dialog-conflicts.mjs
// MES_PORTAL_DIST can point to an isolated Vite build.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const assets = process.env.MES_PORTAL_DIST ?? fileURLToPath(new URL("../../apps/portal/dist/", import.meta.url));
const cache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const { chromium, expect } = await import("playwright/test");

const api = "/api/v1/engineering/choice-lists";
const a = { id: "QA_A", name: "Pilot colours", version: 3, items: [] };
const b = { id: "QA_B", name: "Production colours", version: 5, items: [] };
const control = { id: "QA_CONTROL", name: "Control list", version: 1, items: [] };
const latest = { ...a, name: "New server name", version: 7 };
const latestWithItem = { ...a, version: 4, items: ["PLN-ASYNC"] };
const draft = "Operator rename draft";
const updatedControl = { ...control, name: "Refreshed control", version: 2, items: ["Marker"] };

let browser;
let server;
let origin;
before(async () => {
  const files = new Map();
  for (const [path, filename, type] of [["/", "index.html", "text/html"], ["/portal.js", "portal.js", "text/javascript"], ["/portal.css", "portal.css", "text/css"]]) {
    files.set(path, { type, content: await readFile(join(assets, filename)) });
  }
  browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });
  server = createServer((req, res) => {
    const file = files.get(req.url);
    if (!file) { res.writeHead(404); return res.end(); }
    res.setHeader("Content-Type", file.type);
    res.end(file.content);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function openCatalog(t, afterRefresh, firstFailure, permissions = ["engineering.create", "engineering.edit", "engineering.delete"], options = {}) {
  const page = await browser.newPage();
  const requests = [];
  const errors = [];
  let lists = [b, a, control]; // If A disappears, the normal editor falls back to B.
  const gate = Promise.withResolvers();
  const mutationGate = Promise.withResolvers();
  let holdNextRead = false;
  let failNextRead = false;
  let catalogGets = 0;
  t.after(async () => { gate.resolve(); mutationGate.resolve(); await page.close(); });
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(30000);
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/v1/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const send = (json, status = 200) => route.fulfill({ status, json });
    if (path === "/api/v1/session/permissions") return send(permissions);
    if (path === "/api/v1/engineering/product-families") return send([{ code: "ELECTRICITY_METER", name: "Electricity Meter" }]);
    if (path.endsWith("/engineering/product-families/ELECTRICITY_METER")) return send({ code: "ELECTRICITY_METER", name: "Electricity Meter", version: 1, fields: [] });
    if (path !== api) return send({ units: [], items: [], registered: 0, runs: 0, passed: 0, failed: 0, refused: 0 });
    if (req.method() === "GET") {
      catalogGets++;
      if (failNextRead) {
        failNextRead = false;
        return send({}, 503);
      }
      if (holdNextRead) {
        holdNextRead = false;
        await gate.promise;
        lists = afterRefresh;
      }
      return send(lists);
    }

    const body = req.postDataJSON();
    requests.push(body);
    if (body.action === "archive" && firstFailure === "CHOICE_LIST_IN_USE")
      return send({ error: firstFailure }, 409);
    if (requests.length === 1 && firstFailure) {
      holdNextRead = true;
      if (firstFailure === 404) return send({ error: "CHOICE_LIST_NOT_FOUND" }, 404);
      failNextRead = true;
      return send({ error: "PRODUCT_MASTER_CHANGED" }, firstFailure);
    }
    if (body.action === "add_item" && options.holdAddResponse) await mutationGate.promise;
    if (body.action === "add_item") holdNextRead = true;
    if (body.action === "archive") lists = lists.filter(item => item.id !== body.id);
    if (body.action === "rename") lists = lists.map(item => item.id === body.id ? { ...item, name: body.name, version: item.version + 1 } : item);
    return send({ id: body.id });
  });
  await page.goto(origin + "/#engineering/models/product-master", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /^Choice list\b/ }).click();
  const select = item => page.getByRole("list").getByRole("button", { name: new RegExp("^" + item.name + "\\b") }).click();
  return { page, requests, errors, release: gate.resolve, releaseMutation: mutationGate.resolve, select, getCatalogGets: () => catalogGets };
}

async function activeInDialog(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    const dialog = document.querySelector('[role="dialog"]');
    return {
      tag: el?.tagName ?? null,
      name: el?.getAttribute("name") ?? null,
      text: (el?.textContent ?? "").trim(),
      inDialog: Boolean(el && dialog && dialog.contains(el)),
      describedBy: el?.getAttribute("aria-describedby") ?? null,
    };
  });
}

const isCatalogGet = req => new URL(req.url()).pathname === api && req.method() === "GET";
const mutations = (requests, action) => requests.filter(request => request.action === action);

test("CHOICE_LIST_IN_USE blocks a second Enter until a new archive review", async t => {
  const { page, requests, errors, select } = await openCatalog(t, [b, a, control], "CHOICE_LIST_IN_USE");
  await select(a);
  const open = page.getByRole("button", { name: "Archive choice list", exact: true });
  await open.click();
  const dialog = page.getByRole("dialog");
  const archive = dialog.getByRole("button", { name: "Archive", exact: true });
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  const expected = [{ action: "archive", id: a.id, version: a.version }];
  await archive.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText(/linked to a product attribute/i);
  if (await archive.isEnabled()) {
    const resent = page.waitForResponse(res => res.url().endsWith(api) && res.request().method() === "POST");
    await archive.press("Enter");
    await resent;
  }
  assert.deepEqual(requests, expected, "Second Enter must not resend a rejected archive");
  await expect(archive).toBeDisabled();
  await expect(cancel).toBeFocused();
  await dialog.locator("form").evaluate(form => form.requestSubmit());
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await select(a);
  await open.click();
  await expect(archive).toBeEnabled();
  await expect(dialog).toHaveAccessibleName(new RegExp(a.name));
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  assert.deepEqual(requests, expected);
  assert.deepEqual(errors, []);
});

for (const scenario of ["removed", "changed", "unchanged"]) {
  test(`Open archive confirmation when A is ${scenario} by a catalogue refresh`, async t => {
    const afterRefresh = [b, ...(scenario === "removed" ? [] : [scenario === "changed" ? latest : a]), updatedControl];
    const { page, requests, errors, release, select } = await openCatalog(t, afterRefresh);
    // A successful edit on another list starts a GET that can complete after the archive dialog opens.
    await select(control);
    await page.getByRole("textbox", { name: "New value", exact: true }).fill("Marker");
    const reading = page.waitForRequest(isCatalogGet);
    await page.getByRole("button", { name: "Add value", exact: true }).click();
    await reading;
    await select(a);
    const openArchive = page.getByRole("button", { name: "Archive choice list", exact: true });
    await openArchive.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveAccessibleName(new RegExp(a.name));
    const confirm = dialog.getByRole("button", { name: "Archive", exact: true });
    await expect(confirm).toBeDisabled();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    const refreshed = page.waitForResponse(res => isCatalogGet(res.request()));
    release();
    await refreshed;
    // The inert catalogue text synchronises on the render of that exact GET. Never click behind the dialog.
    await page.getByText(updatedControl.name, { exact: true }).first().waitFor({ state: "attached" });

    if (scenario === "unchanged") {
      await confirm.click();
      await expect(dialog).toBeHidden();
      assert.deepEqual(mutations(requests, "archive"), [{ action: "archive", id: a.id, version: a.version }]);
    } else {
      if (await confirm.isEnabled()) await confirm.click();
      assert.deepEqual(mutations(requests, "archive"), [], "The original confirmation must never follow a different list or revision");
      await expect(confirm).toBeDisabled();
      await expect(dialog).toHaveAccessibleName(new RegExp(a.name));
      await expect(dialog).toContainText(/select the list again/i);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      if (scenario === "changed") {
        await select(latest);
        await openArchive.click();
        await expect(dialog).toHaveAccessibleName(new RegExp(latest.name));
        await confirm.click();
        await expect(dialog).toBeHidden();
        assert.deepEqual(mutations(requests, "archive"), [{ action: "archive", id: a.id, version: latest.version }]);
      }
    }
    assert.equal(requests.some(req => req.id === b.id), false);
    assert.deepEqual(errors, []);
  });
}

for (const scenario of ["changed", "removed"]) {
  test(`Rename conflict, failed GET and held retry with A ${scenario}`, async t => {
    const { page, requests, errors, release, select, getCatalogGets } = await openCatalog(t, scenario === "removed" ? [b] : [b, latest], 409);
    await select(a);
    await page.getByRole("button", { name: "Rename list", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const name = dialog.getByRole("textbox", { name: "List name", exact: true });
    const save = dialog.getByRole("button", { name: "Save list", exact: true });
    await expect(name).toHaveAttribute("aria-invalid", "false");
    await name.fill(draft);
    const failed = page.waitForResponse(res => isCatalogGet(res.request()) && res.status() === 503);
    await save.click();
    await failed;
    const original = { action: "rename", id: a.id, version: a.version, name: draft };
    assert.deepEqual(requests, [original]);

    const retry = dialog.getByRole("button", { name: "Retry", exact: true });
    await expect(retry).toBeVisible();
    await expect(name).toHaveValue(draft);
    await expect(save).toBeDisabled();
    const alertId = await dialog.getByRole("alert").getAttribute("id");
    assert.ok(alertId, "dialog alert must have an id");
    const focusAfter503 = await activeInDialog(page);
    assert.equal(focusAfter503.inDialog, true, `focus must stay inside dialog after 409->503, got ${JSON.stringify(focusAfter503)}`);
    assert.equal(focusAfter503.text, "Retry");
    assert.equal(focusAfter503.describedBy, alertId);

    const reading = page.waitForRequest(isCatalogGet);
    await retry.press("Enter");
    await reading;
    const getsDuringHold = getCatalogGets();
    await expect(retry).toHaveAttribute("aria-busy", "true");
    await expect(retry).toHaveAttribute("aria-disabled", "true");
    await retry.press("Enter");
    assert.equal(getCatalogGets(), getsDuringHold, "duplicate Enter during held retry must not send another GET");
    await expect(save).toBeDisabled();
    await expect(name).toHaveValue(draft);
    await name.press("Enter");
    assert.deepEqual(requests, [original], "No mutation during the pending retry");
    const refreshed = page.waitForResponse(res => isCatalogGet(res.request()) && res.ok());
    release();
    await refreshed;
    await expect(retry).toHaveCount(0);
    if (scenario === "removed") {
      await expect(dialog).toContainText(/select the list again/i);
      await expect(save).toBeDisabled();
      await expect(name).toHaveValue(draft);
      await name.press("Enter");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByRole("heading", { name: b.name, exact: true })).toBeVisible();
      assert.deepEqual(requests, [original]);
    } else {
      await expect(dialog).toContainText(latest.name);
      await expect(dialog).toContainText(/\bRevision\s+7\b/i);
      const revId = await dialog.locator('[role="status"].notice').getAttribute("id");
      assert.ok(revId, "revision notice must have an id");
      await expect(name).toHaveAttribute("aria-describedby", revId);
      await expect(name).toHaveValue(draft);
      await expect(save).toBeEnabled();
      assert.deepEqual(requests, [original], "No automatic rename on recovery");
      await save.click();
      await expect(dialog).toBeHidden();
      await expect(page.getByRole("heading", { name: draft, exact: true })).toBeVisible();
      assert.deepEqual(requests, [original, { ...original, version: latest.version }]);
    }
    assert.deepEqual(errors, []);
  });
}

for (const action of ["archive", "rename"]) {
  test(`${action} rejected with CHOICE_LIST_NOT_FOUND cannot be repeated or switch to B`, async t => {
    const { page, requests, errors, release, select } = await openCatalog(t, [b], 404);
    await select(a);
    await page.getByRole("button", { name: action === "archive" ? "Archive choice list" : "Rename list", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const submit = dialog.getByRole("button", { name: action === "archive" ? "Archive" : "Save list", exact: true });
    const name = dialog.getByRole("textbox", { name: "List name", exact: true });
    if (action === "rename") await name.fill(draft);
    const missing = page.waitForResponse(res => res.url().endsWith(api) && res.request().method() === "POST" && res.status() === 404);
    await submit.click();
    await missing;
    await expect(submit).toBeDisabled();
    const focusAfter404 = await activeInDialog(page);
    assert.equal(focusAfter404.inDialog, true, `focus must remain inside ${action} dialog after 404, got ${JSON.stringify(focusAfter404)}`);
    assert.equal(focusAfter404.text, "Cancel");
    const refreshed = page.waitForResponse(res => isCatalogGet(res.request()) && res.ok());
    release();
    await refreshed;
    await expect(dialog).toContainText(/select the list again/i);
    await expect(submit).toBeDisabled();
    if (action === "rename") {
      await expect(name).toHaveValue(draft);
      await name.press("Enter");
    } else {
      await expect(dialog).toHaveAccessibleName(new RegExp(a.name));
    }
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { name: b.name, exact: true })).toBeVisible();
    assert.deepEqual(requests, [{ action, id: a.id, version: a.version, ...(action === "rename" ? { name: draft } : {}) }]);
    assert.deepEqual(errors, []);
  });
}

for (const mode of ["keep-retry", "move-cancel", "removed"]) {
  test(`Rename retry focus management (${mode}) never drops to body or steals focus`, async t => {
    const { page, errors, release, select } = await openCatalog(t, mode === "removed" ? [b] : [b, latest], 409);
    await select(a);
    await page.getByRole("button", { name: "Rename list", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const name = dialog.getByRole("textbox", { name: "List name", exact: true });
    await name.fill(draft);
    const failed = page.waitForResponse(res => isCatalogGet(res.request()) && res.status() === 503);
    await dialog.getByRole("button", { name: "Save list", exact: true }).click();
    await failed;
    const retry = dialog.getByRole("button", { name: "Retry", exact: true });
    const reading = page.waitForRequest(isCatalogGet);
    await retry.press("Enter");
    await reading;
    if (mode === "move-cancel") {
      await dialog.getByRole("button", { name: "Cancel" }).focus();
    }
    const refreshed = page.waitForResponse(res => isCatalogGet(res.request()) && res.ok());
    release();
    await refreshed;
    await expect(retry).toHaveCount(0);
    const active = await activeInDialog(page);
    assert.equal(active.inDialog, true, `focus must stay in dialog (${mode}), got ${JSON.stringify(active)}`);
    if (mode === "keep-retry") {
      assert.equal(active.tag, "INPUT");
      assert.equal(active.name, "name");
    } else {
      assert.equal(active.tag, "BUTTON");
      assert.equal(active.text, "Cancel");
    }
    assert.deepEqual(errors, []);
  });
}

test("Per-list add-item draft isolation and permission boundaries remain intact", async t => {
  // Read-only permissions hide edit/archive/add actions.
  {
    const { page, errors, select } = await openCatalog(t, [b, a, control], undefined, []);
    await select(a);
    await expect(page.getByRole("button", { name: "Add choice list", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Rename list", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Archive choice list", exact: true })).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "New value", exact: true })).toHaveCount(0);
    assert.deepEqual(errors, []);
  }
  // Editable session keeps per-list drafts isolated and initializes required create input aria-invalid="false".
  {
    const { page, errors, select } = await openCatalog(t, [b, a, control]);
    await page.getByRole("button", { name: "Add choice list", exact: true }).click();
    const createDialog = page.getByRole("dialog");
    await expect(createDialog.getByRole("textbox", { name: "List name", exact: true })).toHaveAttribute("aria-invalid", "false");
    await createDialog.getByRole("button", { name: "Cancel" }).click();

    await select(a);
    const input = page.getByRole("textbox", { name: "New value", exact: true });
    await input.fill("00071");
    await select(b);
    await expect(input).toHaveValue("");
    await input.fill("HX");
    await select(a);
    await expect(input).toHaveValue("00071");
    await select(b);
    await expect(input).toHaveValue("HX");
    assert.deepEqual(errors, []);
  }
});

test("Delayed add response stays with PLN while Brand draft remains isolated", async t => {
  const { page, errors, release, releaseMutation, requests, select } = await openCatalog(t, [b, latestWithItem, control], undefined,
    ["engineering.create", "engineering.edit", "engineering.delete"], { holdAddResponse: true });
  await select(a);
  const input = page.getByRole("textbox", { name: "New value", exact: true });
  await input.fill("PLN-ASYNC");
  const posted = page.waitForRequest(request => request.url().endsWith(api) && request.method() === "POST");
  await page.getByRole("button", { name: "Add value", exact: true }).click();
  await posted;

  await select(b);
  await expect(input).toHaveValue("");
  await input.fill("BRAND-DRAFT");
  const refreshed = page.waitForResponse(response => isCatalogGet(response.request()) && response.ok());
  const reading = page.waitForRequest(isCatalogGet);
  releaseMutation();
  await reading;
  release();
  await refreshed;
  await expect(input).toHaveValue("BRAND-DRAFT");
  await expect(page.getByRole("alert")).toHaveCount(0);

  await select(a);
  await expect(input).toHaveValue("");
  await expect(page.getByText("PLN-ASYNC", { exact: true })).toBeVisible();
  await select(b);
  await expect(input).toHaveValue("BRAND-DRAFT");
  assert.deepEqual(requests, [{ action: "add_item", id: a.id, version: a.version, value: "PLN-ASYNC" }]);
  assert.deepEqual(errors, []);
});

test("Add conflict refreshes the source list and keeps an explicit retry", async t => {
  const { page, errors, release, requests, select } = await openCatalog(t, [b, latest, control], 409);
  await select(a);
  const input = page.getByRole("textbox", { name: "New value", exact: true });
  await input.fill("PLN-CONFLICT");
  const failed = page.waitForResponse(response => response.url().endsWith(api) && response.request().method() === "POST" && response.status() === 409);
  const failedRead = page.waitForResponse(response => isCatalogGet(response.request()) && response.status() === 503);
  await page.getByRole("button", { name: "Add value", exact: true }).click();
  await failed;
  await failedRead;

  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  const refreshed = page.waitForResponse(response => isCatalogGet(response.request()) && response.ok());
  await retry.press("Enter");
  release();
  await refreshed;

  await expect(input).toHaveValue("PLN-CONFLICT");
  await expect(page.getByRole("alert")).toContainText(/review|changed|revisi|berubah/i);
  await expect(page.getByRole("button", { name: "Add value", exact: true })).toBeEnabled();
  await select(b);
  await expect(input).toHaveValue("");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await select(latest);
  await expect(input).toHaveValue("PLN-CONFLICT");
  await expect(page.getByRole("alert")).toContainText(/review|changed|revisi|berubah/i);

  const resent = page.waitForResponse(response => response.url().endsWith(api) && response.request().method() === "POST" && response.status() === 200);
  await page.getByRole("button", { name: "Add value", exact: true }).click();
  await resent;
  assert.deepEqual(requests, [
    { action: "add_item", id: a.id, version: a.version, value: "PLN-CONFLICT" },
    { action: "add_item", id: a.id, version: latest.version, value: "PLN-CONFLICT" },
  ]);
  assert.deepEqual(errors, []);
});

test("Delayed 409 after switching PLN to Brand keeps Brand clean and preserves PLN draft", async t => {
  const pln = { id: "QA_PLN", name: "PLN", version: 2, items: ["0001"] };
  const brand = { id: "QA_BRAND", name: "Brand", version: 1, items: ["Hexing"] };
  const plnUpdated = { ...pln, version: 3, items: ["0001", "0099"] };
  const page = await browser.newPage();
  const requests = [], errors = [];
  const postGate = Promise.withResolvers();
  let lists = [pln, brand];
  t.after(async () => { postGate.resolve(); await page.close(); });
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/v1/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const send = (json, status = 200) => route.fulfill({ status, json });
    if (path === "/api/v1/session/permissions") return send(["engineering.create", "engineering.edit", "engineering.delete"]);
    if (path === "/api/v1/engineering/product-families") return send([{ code: "ELECTRICITY_METER", name: "Electricity Meter" }]);
    if (path.endsWith("/engineering/product-families/ELECTRICITY_METER")) return send({ code: "ELECTRICITY_METER", name: "Electricity Meter", version: 1, fields: [] });
    if (path !== api) return send({ units: [], items: [], registered: 0, runs: 0, passed: 0, failed: 0, refused: 0 });
    if (req.method() === "GET") return send(lists);
    const body = req.postDataJSON();
    requests.push(body);
    if (requests.length === 1) {
      await postGate.promise;
      lists = [plnUpdated, brand];
      return send({ error: "PRODUCT_MASTER_CHANGED" }, 409);
    }
    lists = lists.map(item => item.id === body.id ? { ...item, version: item.version + 1, items: [...item.items, body.value] } : item);
    return send({ id: body.id });
  });
  await page.goto(`${origin}/#engineering/models/product-master`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /^Choice list\b/ }).click();
  const pick = list => page.getByRole("list").getByRole("button", { name: new RegExp(`^${list.name}\\b`) }).click();
  await pick(pln);
  const input = page.getByRole("textbox", { name: "New value", exact: true });
  await input.fill("0042");
  const posted = page.waitForRequest(r => r.url().endsWith(api) && r.method() === "POST");
  await page.getByRole("button", { name: "Add value", exact: true }).click();
  await posted;
  await pick(brand);
  await expect(input).toHaveValue("");
  await input.fill("BRAND-ONLY");
  const refreshed = page.waitForResponse(r => isCatalogGet(r.request()) && r.ok());
  postGate.resolve();
  await refreshed;
  await expect(input).toHaveValue("BRAND-ONLY");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await pick(pln);
  await expect(input).toHaveValue("0042");
  await expect(page.getByText("0099", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText(/review|changed/i);
  const retried = page.waitForResponse(r => r.url().endsWith(api) && r.request().method() === "POST" && r.status() === 200);
  await page.getByRole("button", { name: "Add value", exact: true }).click();
  await retried;
  await expect(page.getByText("0042", { exact: true })).toBeVisible();
  assert.deepEqual(requests, [
    { action: "add_item", id: pln.id, version: 2, value: "0042" },
    { action: "add_item", id: pln.id, version: 3, value: "0042" },
  ]);
  assert.equal(requests.some(r => r.id === brand.id), false);
  assert.deepEqual(errors, []);
});

for (const width of [375, 1440]) {
  test(`Two-session conflict, rapid PLN/Brand switch, keyboard focus and layout at ${width}px`, async t => {
    const state = [
      { id: "QA_PLN", name: "PLN", version: 1, items: ["0001"] },
      { id: "QA_BRAND", name: "Brand", version: 1, items: ["Hexing"] },
    ];
    const requests = [], errors = [];
    async function openSession() {
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      t.after(() => page.close());
      page.setDefaultTimeout(10000);
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/api/v1/**", async route => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
        const send = (json, status = 200) => route.fulfill({ status, json });
        if (path === "/api/v1/session/permissions") return send(["engineering.create", "engineering.edit", "engineering.delete"]);
        if (path === "/api/v1/engineering/product-families") return send([{ code: "ELECTRICITY_METER", name: "Electricity Meter" }]);
        if (path.endsWith("/engineering/product-families/ELECTRICITY_METER")) return send({ code: "ELECTRICITY_METER", name: "Electricity Meter", version: 1, fields: [] });
        if (path !== api) return send({ units: [], items: [], registered: 0, runs: 0, passed: 0, failed: 0, refused: 0 });
        if (req.method() === "GET") return send(structuredClone(state));
        const body = req.postDataJSON();
        requests.push(body);
        const target = state.find(item => item.id === body.id);
        if (!target) return send({ error: "CHOICE_LIST_NOT_FOUND" }, 404);
        if (body.version !== target.version) return send({ error: "PRODUCT_MASTER_CHANGED" }, 409);
        if (body.action === "add_item") {
          if (target.items.some(v => v.trim() === body.value.trim())) return send({ error: "DUPLICATE_CHOICE_ITEM" }, 409);
          target.items.push(body.value);
          target.version++;
          return send({ id: target.id });
        }
        return send({ error: "INVALID_CHOICE_LIST" }, 422);
      });
      await page.goto(`${origin}/#engineering/models/product-master`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: /^Choice list\b/ }).click();
      return page;
    }
    async function pick(page, name) {
      const mobilePicker = page.locator(".pm-mobile-picker");
      if (await mobilePicker.isVisible()) {
        if ((await mobilePicker.getAttribute("aria-expanded")) !== "true") await mobilePicker.click();
      }
      await page.getByRole("list").getByRole("button", { name: new RegExp(`^${name}\\b`) }).click();
      await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    }

    const s1 = await openSession();
    const s2 = await openSession();

    // Repro: type in PLN, rapidly switch to Brand before Add -> PLN value cannot save to Brand.
    await pick(s1, "PLN");
    const input1 = s1.getByRole("textbox", { name: "New value", exact: true });
    const add1 = s1.getByRole("button", { name: "Add value", exact: true });
    await input1.fill("0077");
    await pick(s1, "Brand");
    await expect(input1).toHaveValue("");
    await expect(add1).toBeDisabled();
    await input1.press("Enter");
    assert.deepEqual(requests, [], "Switching PLN to Brand must never save PLN draft to Brand");
    await pick(s1, "PLN");
    await expect(input1).toHaveValue("0077");

    // Session 2 updates PLN to revision 2 first.
    await pick(s2, "PLN");
    const input2 = s2.getByRole("textbox", { name: "New value", exact: true });
    await input2.fill("0088");
    const s2Saved = s2.waitForResponse(r => r.url().endsWith(api) && r.request().method() === "POST" && r.status() === 200);
    await input2.press("Enter");
    await s2Saved;
    await expect(s2.getByText("0088", { exact: true })).toBeVisible();

    // Session 1 submits stale revision 1 via keyboard (Tab to Add button + Enter) -> 409 refresh, keeps draft, restores focus to input (not BODY).
    await input1.focus();
    await s1.keyboard.press("Tab");
    const conflict = s1.waitForResponse(r => r.url().endsWith(api) && r.request().method() === "POST" && r.status() === 409);
    const refreshed = s1.waitForResponse(r => isCatalogGet(r.request()) && r.ok());
    await s1.keyboard.press("Enter");
    await conflict;
    await refreshed;
    await expect(s1.getByText("0088", { exact: true })).toBeVisible();
    await expect(input1).toHaveValue("0077");
    const alert1 = s1.getByRole("alert");
    await expect(alert1).toContainText(/review|changed/i);
    const alertId = await alert1.getAttribute("id");
    await expect(input1).toHaveAttribute("aria-invalid", "true");
    await expect(input1).toHaveAttribute("aria-describedby", alertId);
    const activeAfterConflict = await s1.evaluate(() => ({ tag: document.activeElement?.tagName, id: document.activeElement?.id }));
    assert.equal(activeAfterConflict.tag, "INPUT", `focus after 409 recovery at ${width}px must return to input, not ${JSON.stringify(activeAfterConflict)}`);
    assert.equal(requests.length, 2, "409 recovery must wait for explicit operator resubmission");

    // Verify zero horizontal overflow on 375px and 1440px viewports.
    const overflow = await s1.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `unexpected horizontal overflow ${overflow}px at ${width}px`);

    // Explicit keyboard retry sends version 2 and succeeds.
    const retried = s1.waitForResponse(r => r.url().endsWith(api) && r.request().method() === "POST" && r.status() === 200);
    await s1.keyboard.press("Enter");
    await retried;
    await expect(s1.getByText("0077", { exact: true })).toBeVisible();
    await expect(input1).toHaveValue("");
    await expect(s1.locator('.pm-editor [role="status"].notice')).toContainText(/added|ditambahkan/i);
    assert.deepEqual(requests, [
      { action: "add_item", id: "QA_PLN", version: 1, value: "0088" },
      { action: "add_item", id: "QA_PLN", version: 1, value: "0077" },
      { action: "add_item", id: "QA_PLN", version: 2, value: "0077" },
    ]);
    assert.deepEqual(errors, []);
  });
}
