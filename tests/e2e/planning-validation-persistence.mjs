// node --test tests/e2e/planning-validation-persistence.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const cache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const { chromium, expect } = await import("playwright/test");
const dist = process.env.MES_PORTAL_DIST ?? fileURLToPath(new URL("../../apps/portal/dist/", import.meta.url));

async function mountMock(page, state) {
  await page.addInitScript(() => { localStorage.setItem("mes.language", "en"); });
  await page.route("http://127.0.0.1:40002/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const files = { "/": "index.html", "/portal.js": "portal.js", "/portal.css": "portal.css" };
    if (files[path]) return route.fulfill({ path: join(dist, files[path]) });
    if (path === "/api/v1/session/permissions") return route.fulfill({ json: ["planning.create"] });
    if (path.endsWith("/registers/order-options")) {
      return route.fulfill({
        json: {
          headers: ["Model meter", "Rute", "Seri identitas", "ID revisi model", "ID revisi rute", "Revisi model", "Revisi rute", "Kode PLN", "Nama lokal", "Nama Inggris", "Kode kategori", "PCB"],
          total: 1,
          items: [{ id: "71/82/SER-003", cells: ["00071", "ROUTE-07", "SER-003", 71, 82, 2, 4, "00022", "Meter uji", "Test meter", "210001", "0002"] }],
        },
      });
    }
    if (path.endsWith("/meter-specification")) {
      return route.fulfill({ json: { id: 71, code: "00071", name: "Meter uji", revision: 2, status: "Released", spec: {} } });
    }
    if (path.endsWith("/registers/orders")) {
      return route.fulfill({ json: { headers: ["Work order"], total: 1, items: [{ id: "WO-ID-1", cells: ["WO-QA-01"] }] } });
    }
    if (path.endsWith("/planning/work-orders") && req.method() === "POST") {
      state.posts.push({ path: "work-orders", body: req.postDataJSON() });
      if (state.failNext) {
        const code = state.failNext;
        state.failNext = null;
        return route.fulfill({ status: 422, json: { error: code } });
      }
      return route.fulfill({ json: { order_no: "WO-QA-NEW" } });
    }
    if (path.endsWith("/planning/material-requests") && req.method() === "POST") {
      state.posts.push({ path: "material-requests", body: req.postDataJSON() });
      if (state.failNext) {
        const code = state.failNext;
        state.failNext = null;
        return route.fulfill({ status: 422, json: { error: code } });
      }
      return route.fulfill({ json: { request_no: "MR-QA-NEW" } });
    }
    if (path.includes("/registers/")) return route.fulfill({ json: { headers: ["Work order"], total: 0, items: [] } });
    return route.fulfill({ json: { units: [], runs: 0, passed: 0, failed: 0, refused: 0, registered: 0 } });
  });
}

test("WO planning keeps date aria-invalid/aria-describedby and error alert when quantity, mode, or material_qty change", async t => {
  const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  const state = { posts: [], failNext: null };
  const pageErrors = [];
  page.on("pageerror", err => pageErrors.push(err.message));
  await mountMock(page, state);

  await page.goto("http://127.0.0.1:40002/#planning/work-orders/create", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "00071 · Test meter", exact: true }).click();

  const date = page.locator('input[name="date"]');
  const quantity = page.locator('input[name="quantity"]');
  const mode = page.locator('select[name="mode"]');
  const materialQty = page.locator('input[name="material_qty"]');
  const submit = page.locator("form.meter-editor").getByRole("button");
  const alert = page.locator("form.meter-editor p[role='alert']");

  // Submit with both date and quantity empty -> focuses first invalid (date), marks both
  await submit.click();
  await expect(alert).toBeVisible();
  const alertId = await alert.getAttribute("id");
  assert.ok(alertId, "error alert must have an id");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "date", "submit must focus first invalid field (date)");
  assert.equal(await date.getAttribute("aria-invalid"), "true");
  assert.equal(await date.getAttribute("aria-describedby"), alertId);
  assert.equal(await quantity.getAttribute("aria-invalid"), "true");
  assert.equal(await quantity.getAttribute("aria-describedby"), alertId);
  assert.equal(state.posts.length, 0);

  // Changing mode while date & quantity are invalid must keep both invalid and alert visible
  await mode.selectOption("FixedQuantity");
  assert.equal(await date.getAttribute("aria-invalid"), "true");
  assert.equal(await date.getAttribute("aria-describedby"), alertId);
  assert.equal(await quantity.getAttribute("aria-invalid"), "true");
  await expect(alert).toBeVisible();

  // Typing invalid quantity ("0") must NOT clear quantity or date errors
  await quantity.fill("0");
  assert.equal(await quantity.getAttribute("aria-invalid"), "true");
  assert.equal(await date.getAttribute("aria-invalid"), "true");
  await expect(alert).toBeVisible();

  // Fixing quantity ("12") clears ONLY quantity; date aria-invalid/aria-describedby and alert MUST remain!
  await quantity.fill("12");
  assert.equal(await quantity.getAttribute("aria-invalid"), null, "valid quantity must clear its own aria-invalid");
  assert.equal(await quantity.getAttribute("aria-describedby"), null, "valid quantity must clear its own aria-describedby");
  assert.equal(await date.getAttribute("aria-invalid"), "true", "date must retain aria-invalid while still empty");
  assert.equal(await date.getAttribute("aria-describedby"), alertId, "date must retain aria-describedby while still empty");
  await expect(alert).toBeVisible();

  // Changing material_qty while date is still empty keeps date invalid and alert visible
  await materialQty.fill("15");
  assert.equal(await date.getAttribute("aria-invalid"), "true");
  assert.equal(await date.getAttribute("aria-describedby"), alertId);
  await expect(alert).toBeVisible();
  assert.equal(state.posts.length, 0, "no auto-POST while editing fields");

  // Fixing date clears date error AND error summary once all invalid fields are valid
  await date.fill("2027-01-15");
  assert.equal(await date.getAttribute("aria-invalid"), null);
  assert.equal(await date.getAttribute("aria-describedby"), null);
  await expect(alert).toHaveCount(0);
  assert.equal(state.posts.length, 0, "fixing date must still require explicit submit");

  // Invalid material_qty ("0") on submit -> focuses material_qty, persists across mode/quantity edits, clears when fixed
  await materialQty.fill("0");
  await submit.click();
  await expect(alert).toBeVisible();
  const matAlertId = await alert.getAttribute("id");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "material_qty");
  assert.equal(await materialQty.getAttribute("aria-invalid"), "true");
  assert.equal(await materialQty.getAttribute("aria-describedby"), matAlertId);
  await mode.selectOption("Standard");
  await quantity.fill("10");
  assert.equal(await materialQty.getAttribute("aria-invalid"), "true");
  assert.equal(await materialQty.getAttribute("aria-describedby"), matAlertId);
  await expect(alert).toBeVisible();
  await materialQty.fill("10");
  assert.equal(await materialQty.getAttribute("aria-invalid"), null);
  await expect(alert).toHaveCount(0);

  // Server 422 error displays, clears when user edits to retry, and explicit submit succeeds
  state.failNext = "INVALID_WORK_ORDER";
  await submit.click();
  await expect(alert).toBeVisible();
  assert.equal(state.posts.length, 1);
  await quantity.fill("11");
  await expect(alert).toHaveCount(0);
  await submit.click();
  await expect(page.locator("form.meter-editor p[role='status']")).toContainText("WO-QA-NEW");
  assert.equal(state.posts.length, 2);
  assert.deepEqual(state.posts[1].body, {
    model_revision_id: 71,
    route_version_id: 82,
    identity_series: "SER-003",
    quantity: 11,
    expected_date: "2027-01-15",
    material_qty: 10,
    production_type: "Standard",
  });
  assert.deepEqual(pageErrors, []);
});

test("MR planning keeps date aria-invalid/aria-describedby and error alert when quantity changes, and recovers on valid date and 422 retry", async t => {
  const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  const state = { posts: [], failNext: null };
  const pageErrors = [];
  page.on("pageerror", err => pageErrors.push(err.message));
  await mountMock(page, state);

  await page.goto("http://127.0.0.1:40002/#planning/work-orders/daily-mr", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "WO-QA-01", exact: true }).click();

  const date = page.locator('input[name="date"]');
  const quantity = page.locator('input[name="quantity"]');
  const submit = page.locator("form.meter-editor").getByRole("button");
  const alert = page.locator("form.meter-editor p[role='alert']");

  await quantity.fill("5");
  await submit.click();
  await expect(alert).toBeVisible();
  const alertId = await alert.getAttribute("id");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "date");
  assert.equal(await date.getAttribute("aria-invalid"), "true");
  assert.equal(await date.getAttribute("aria-describedby"), alertId);
  assert.equal(state.posts.length, 0);

  // Changing quantity while date is empty must preserve date aria-invalid/aria-describedby & alert
  await quantity.fill("8");
  assert.equal(await date.getAttribute("aria-invalid"), "true");
  assert.equal(await date.getAttribute("aria-describedby"), alertId);
  await expect(alert).toBeVisible();

  // Filling valid date clears date error & alert with zero auto-POST
  await date.fill("2027-01-16");
  assert.equal(await date.getAttribute("aria-invalid"), null);
  assert.equal(await date.getAttribute("aria-describedby"), null);
  await expect(alert).toHaveCount(0);
  assert.equal(state.posts.length, 0);

  // Server 422 clears on edit and explicit submit succeeds
  state.failNext = "DAILY_TARGET_EXCEEDS_WO";
  await submit.click();
  await expect(alert).toBeVisible();
  assert.equal(state.posts.length, 1);
  await quantity.fill("4");
  await expect(alert).toHaveCount(0);
  await submit.click();
  await expect(page.locator("form.meter-editor p[role='status']")).toContainText("MR-QA-NEW");
  assert.equal(state.posts.length, 2);
  assert.deepEqual(state.posts[1].body, {
    order_id: "WO-ID-1",
    production_date: "2027-01-16",
    target_qty: 4,
  });
  assert.deepEqual(pageErrors, []);
});
