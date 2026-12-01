// node --test tests/e2e/order-model-labels.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const cache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const { chromium, expect } = await import("playwright/test");
const dist = process.env.MES_PORTAL_DIST ?? fileURLToPath(new URL("../../apps/portal/dist/", import.meta.url));
const headers = ["Model meter", "Rute", "Seri identitas", "ID revisi model", "ID revisi rute", "Revisi model", "Revisi rute", "Kode PLN", "Nama lokal", "Nama Inggris", "Kode kategori", "PCB"];

test("WO localises the selected model name and submits its original revision, route and series", async t => {
  const browser = await chromium.launch({channel:process.env.MES_BROWSER_CHANNEL});
  t.after(() => browser.close());
  const page = await browser.newPage();
  const posts = [], errors = [];
  const pendingSave = Promise.withResolvers();
  t.after(() => pendingSave.resolve());
  const code = "00071", local = "Meter uji", english = "Test meter";
  let legacy = false;
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => { localStorage.setItem("mes.language", "en"); });
  await page.route("http://127.0.0.1:40001/**", async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const files = {"/":"index.html", "/portal.js":"portal.js", "/portal.css":"portal.css"};
    if (files[path]) return route.fulfill({path:join(dist, files[path])});
    if (path === "/api/v1/session/permissions") return route.fulfill({json:["planning.create"]});
    if (path.endsWith("/registers/order-options")) {
      const cells = [code, "ROUTE-07", "SER-003", 71, 82, 2, 4, "00022"];
      const items = [
        {id:"71/82/SER-003", cells:legacy ? cells : [...cells, local, english, "210001", "0002"]},
        {id:"72/82/SER-003", cells:legacy ? ["00072", ...cells.slice(1)] : ["00072", ...cells.slice(1), "Nama kedua", null, null, null]},
      ];
      return route.fulfill({json:{headers:legacy ? headers.slice(0,8) : headers, total:items.length, items}});
    }
    if (path.endsWith("/meter-specification")) return route.fulfill({json:{id:71, code, name:local, revision:2, status:"Released", spec:{}}});
    if (path.endsWith("/planning/work-orders") && req.method() === "POST") {
      posts.push(req.postDataJSON());
      await pendingSave.promise;
      return route.fulfill({json:{order_no:"WO-QA"}});
    }
    if (path.endsWith("/planning/material-requests") && req.method() === "POST") {
      posts.push(req.postDataJSON());
      return route.fulfill({json:{request_no:"MR-QA"}});
    }
    if (path.endsWith("/registers/orders")) return route.fulfill({json:{headers:["Work order"],total:1,items:[{id:"WO-ID",cells:["WO-QA"]}]}});
    if (path.includes("/registers/")) return route.fulfill({json:{headers:["Work order"],total:0,items:[]}});
    return route.fulfill({json:{units:[], runs:0, passed:0, failed:0, refused:0, registered:0}});
  });
  const url="http://127.0.0.1:40001/#planning/work-orders/create";
  await page.goto(url, {waitUntil:"domcontentloaded"});
  const option = name => page.getByRole("button", {name, exact:true});
  await expect(option("00072 · Nama kedua")).toBeVisible();
  await expect(page.locator('form.meter-editor input[name="code"]')).toHaveCount(0);
  await option(code+" · "+english).click();
  const summary = page.locator("fieldset p");
  const filterButton = page.locator(".mes-grid-tools button.secondary").first();
  await filterButton.click();
  const filterSelect = page.locator(".mes-grid-fields select").first();
  const tableHeaders = page.locator(".mes-grid table thead th");
  await page.locator('input[name="date"]').fill("2027-01-01");
  await page.locator('input[name="quantity"]').fill("1");
  for (const [lang, name, expectedCols] of [
    ["id", local, ["Nama lokal", "Nama Inggris", "Kode kategori"]],
    ["en", english, ["Local name", "English name", "Category code"]],
    ["zh-CN", local, ["本地名称", "英文名称", "类别编码"]],
    ["id", local, ["Nama lokal", "Nama Inggris", "Kode kategori"]],
    ["en", english, ["Local name", "English name", "Category code"]],
  ]) {
    await page.locator("#mes-language").selectOption(lang);
    await expect(option(code+" · "+name)).toBeVisible();
    await expect(summary).toHaveText([code,name,"ROUTE-07","SER-003"].join(" · "));
    const thTexts = await tableHeaders.allTextContents();
    const optTexts = await filterSelect.locator("option").allTextContents();
    for (const col of expectedCols) {
      assert.ok(thTexts.includes(col), `expected table header '${col}' in ${lang}, got ${JSON.stringify(thTexts)}`);
      assert.ok(optTexts.includes(col), `expected filter option '${col}' in ${lang}, got ${JSON.stringify(optTexts)}`);
    }
    await expect(page.locator('input[name="date"]')).toHaveValue("2027-01-01");
    await expect(page.locator('input[name="quantity"]')).toHaveValue("1");
  }
  assert.equal(posts.length, 0, "switching languages must send zero POST");
  const submitted=page.waitForRequest(request=>request.method()==="POST" && request.url().endsWith("/planning/work-orders"));
  await page.locator("form.meter-editor").getByRole("button").click();
  await submitted;
  try {
    await expect(option("00072 · Nama kedua")).toBeDisabled();
    await expect(summary).toHaveText("00071 · Test meter · ROUTE-07 · SER-003");
  } finally {
    pendingSave.resolve();
  }
  await expect(page.getByRole("status").filter({hasText:"WO-QA"})).toBeVisible();
  assert.equal("order_no" in posts[0],false);
  await expect(option("00072 · Nama kedua")).toBeEnabled();
  assert.deepEqual(posts.map(({model_revision_id,route_version_id,identity_series}) => [model_revision_id,route_version_id,identity_series]), [[71,82,"SER-003"]]);
  legacy = true;
  await page.reload({waitUntil:"domcontentloaded"});
  await option(code).click();
  await expect(summary).toHaveText("00071 · ROUTE-07 · SER-003");
  assert.equal(await tableHeaders.count(), 9, "legacy order-options response keeps eight data columns plus the action column");
  await filterButton.click();
  assert.equal(await filterSelect.locator("option").count(), 8, "legacy order-options filter keeps the original eight columns");
  assert.equal(posts.length,1);

  await page.goto("http://127.0.0.1:40001/#planning/work-orders/daily-mr");
  await option("WO-QA").click();
  const mrForm = page.locator("form.meter-editor");
  await expect(mrForm.locator('input[name="code"]')).toHaveCount(0);
  await mrForm.locator('[name="date"]').fill("2027-01-02");
  await mrForm.locator('[name="quantity"]').fill("1");
  await mrForm.getByRole("button").click();
  await expect(mrForm.getByRole("status").filter({hasText:"MR-QA"})).toBeVisible();
  assert.deepEqual(posts[1],{order_id:"WO-ID",production_date:"2027-01-02",target_qty:1});
  assert.deepEqual(errors,[]);
});
