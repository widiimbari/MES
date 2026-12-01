import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const { chromium, expect } = await import("playwright/test");
const dist = process.env.MES_PORTAL_DIST ?? fileURLToPath(new URL("../../apps/portal/dist/", import.meta.url));
const origin = "http://127.0.0.1:40001";
const seriesPath = "/api/v1/engineering/identity-series";

test("retrying an unchanged identity series clears the previous conflict until the new response", async t => {
  const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const unblock = Promise.withResolvers();
  const posts = [];
  await page.addInitScript(() => { localStorage.setItem("mes.language", "en"); });
  await page.route(origin + "/**", async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const file = { "/": "index.html", "/portal.js": "portal.js", "/portal.css": "portal.css" }[path];
    if (file) return route.fulfill({ path: join(dist, file) });
    if (path === "/api/v1/session/permissions") return route.fulfill({ json: ["engineering.create"] });
    if (path === "/api/v1/engineering/meters/1") return route.fulfill({ json: {
      id: 1, code: "QA-M", name: "Meter", revision: 1, status: "Released",
      spec: { serial_family: "STS" }, bom: [], routes: [],
    } });
    if (path === "/api/v1/engineering/serial-namespaces") return route.fulfill({ json: [
      { namespace: "QA-1P", family: "STS", profile: "QA", revision: 1 },
    ] });
    if (path === seriesPath && req.method() === "POST") {
      posts.push({ body: req.postDataJSON(), key: req.headers()["idempotency-key"] });
      if (posts.length === 2) await unblock.promise;
      if (posts.length === 3) return route.fulfill({ json: { code: "QA-RETRY", model_revision_id: 1 } });
      return route.fulfill({ status: 409, json: { error: "IDENTITY_BARCODE_RANGE_CONFLICT" } });
    }
    return route.fulfill({ json: { headers: [], total: 0, items: [] } });
  });

  await page.goto(origin + "/#engineering/models/meter-types?revision=1");
  await page.getByText("Provision identity series", { exact: true }).click();
  const form = page.locator("form").filter({ has: page.locator('select[name="serial_namespace"]') });
  await form.locator('[name="code"]').fill("QA-RETRY");
  await form.locator('[name="serial_namespace"]').selectOption("QA-1P");
  await form.locator('[name="barcode_prefix"]').fill("QA-");
  await form.locator('[name="digits"]').fill("4");
  await form.locator('[name="first_base"]').fill("0001");
  await form.locator('[name="last_base"]').fill("0002");
  await form.locator('[name="last_base"]').press("Enter");
  const review = form.getByRole("status").filter({ hasText: "QA-0001 – QA-0002" });
  await expect(review).toBeFocused();
  assert.equal(posts.length, 0);
  const save = form.getByRole("button", { name: "Save identity series" });
  const alert = form.getByRole("alert");
  await save.click();
  await expect(alert).toHaveText("Barcode range overlaps an existing identity series.");
  await expect(alert).toBeFocused();
  const externalControl = page.locator("#mes-language");
  const retryResponse = page.waitForResponse(res => new URL(res.url()).pathname === seriesPath);
  try {
    await save.click();
    await expect.poll(() => posts.length).toBe(2);
    await expect(form.locator('button[aria-busy="true"]')).toBeDisabled();
    await expect(alert).toHaveCount(0);
    assert.ok(posts[0].key);
    assert.deepEqual(posts[1], posts[0]);
    await externalControl.focus();
  } finally {
    unblock.resolve();
    await retryResponse;
  }
  await expect(alert).toHaveText("Barcode range overlaps an existing identity series.");
  await expect(save).toBeEnabled();
  await expect(externalControl).toBeFocused();

  await form.getByRole("button", { name: "Back", exact: true }).click();
  const code = form.locator('[name="code"]');
  await expect(code).toBeFocused();
  await form.locator('[name="barcode_prefix"]').fill("QA-NEW-");
  await form.getByRole("button", { name: "Review series" }).click();
  await expect(form.getByRole("status").filter({ hasText: "QA-NEW-0001 – QA-NEW-0002" })).toBeFocused();
  await expect(alert).toHaveCount(0);
  assert.equal(posts.length, 2);
  await save.click();
  await expect(form.locator('p.notice[role="status"]')).toHaveText("Series QA-RETRY saved.");
  await expect(alert).toHaveCount(0);
  await expect(code).toBeFocused();
  await expect(code).toHaveValue("");
  assert.equal(posts.length, 3);
  assert.equal(posts[2].body.barcode_prefix, "QA-NEW-");
  assert.notEqual(posts[2].key, posts[1].key);
});

test("after POST rejection, Back -> edit -> Review clears stale failure and surfaces the active attempt result", async t => {
  const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const posts = [];
  await page.addInitScript(() => { localStorage.setItem("mes.language", "en"); });
  await page.route(origin + "/**", async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const file = { "/": "index.html", "/portal.js": "portal.js", "/portal.css": "portal.css" }[path];
    if (file) return route.fulfill({ path: join(dist, file) });
    if (path === "/api/v1/session/permissions") return route.fulfill({ json: ["engineering.create"] });
    if (path === "/api/v1/engineering/meters/1") return route.fulfill({ json: {
      id: 1, code: "QA-M", name: "Meter", revision: 1, status: "Released",
      spec: { serial_family: "STS" }, bom: [], routes: [],
    } });
    if (path === "/api/v1/engineering/serial-namespaces") return route.fulfill({ json: [
      { namespace: "QA-1P", family: "STS", profile: "QA", revision: 1 },
    ] });
    if (path === seriesPath && req.method() === "POST") {
      posts.push({ body: req.postDataJSON(), key: req.headers()["idempotency-key"] });
      if (posts.length === 1) return route.fulfill({ status: 409, json: { error: "IDENTITY_BARCODE_RANGE_CONFLICT" } });
      if (posts.length === 2) return route.fulfill({ status: 409, json: { error: "SERIAL_NAMESPACE_RANGE_CONFLICT" } });
      return route.fulfill({ json: { code: req.postDataJSON().code, model_revision_id: 1 } });
    }
    return route.fulfill({ json: { headers: [], total: 0, items: [] } });
  });

  await page.goto(origin + "/#engineering/models/meter-types?revision=1");
  await page.getByText("Provision identity series", { exact: true }).click();
  const form = page.locator("form").filter({ has: page.locator('select[name="serial_namespace"]') });
  const code = form.locator('[name="code"]');
  const alert = form.getByRole("alert");
  const save = form.getByRole("button", { name: "Save identity series" });
  const reviewBtn = form.getByRole("button", { name: "Review series" });
  const backBtn = form.getByRole("button", { name: "Back", exact: true });

  await code.fill("QA-SER-2");
  await form.locator('[name="serial_namespace"]').selectOption("QA-1P");
  await form.locator('[name="barcode_prefix"]').fill("QA-A-");
  await form.locator('[name="digits"]').fill("4");
  await form.locator('[name="first_base"]').fill("0001");
  await form.locator('[name="last_base"]').fill("0005");
  await reviewBtn.click();
  await save.click();
  await expect(alert).toHaveText("Barcode range overlaps an existing identity series.");
  await expect(alert).toBeFocused();

  // Back -> edit -> Review again: old failure disappears and new summary is focused.
  await backBtn.click();
  await expect(alert).toHaveCount(0);
  await expect(code).toBeFocused();
  await form.locator('[name="barcode_prefix"]').fill("QA-B-");
  await reviewBtn.click();
  await expect(form.getByRole("status").filter({ hasText: "QA-B-0001 – QA-B-0005" })).toBeFocused();
  await expect(alert).toHaveCount(0);

  // Active attempt fails with SERIAL_NAMESPACE_RANGE_CONFLICT: new error stays visible and focused.
  await save.click();
  await expect(alert).toHaveText("Output serial range overlaps another serial namespace.");
  await expect(alert).toBeFocused();
  assert.equal(posts.length, 2);
  assert.notEqual(posts[1].key, posts[0].key);

  // Back -> edit -> Review again -> active attempt succeeds: old error disappears and success status stays visible.
  await backBtn.click();
  await expect(alert).toHaveCount(0);
  await form.locator('[name="barcode_prefix"]').fill("QA-C-");
  await reviewBtn.click();
  await expect(form.getByRole("status").filter({ hasText: "QA-C-0001 – QA-C-0005" })).toBeFocused();
  await expect(alert).toHaveCount(0);
  await save.click();
  await expect(form.locator('p.notice[role="status"]')).toHaveText("Series QA-SER-2 saved.");
  await expect(alert).toHaveCount(0);
  await expect(code).toBeFocused();
  await expect(code).toHaveValue("");
  assert.equal(posts.length, 3);
  assert.equal(posts[2].body.barcode_prefix, "QA-C-");
  assert.notEqual(posts[2].key, posts[1].key);
});
