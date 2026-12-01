// node --test tests/e2e/work-order-draft-attributes.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const cache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const { chromium, expect } = await import("playwright/test");
const dist = process.env.MES_PORTAL_DIST ?? fileURLToPath(new URL("../../apps/portal/dist/", import.meta.url));

const PIMS_FIELDS = [
  { key: "voltage", label: "Voltage", kind: "choice", options: ["220V", "230V", "380V"], required: false },
  { key: "meter_current", label: "Meter current", kind: "choice", options: ["5(60)A", "10(100)A"], required: false },
  { key: "frequency", label: "Frequency", kind: "number", unit: "Hz", required: false },
  { key: "accuracy", label: "Accuracy class", kind: "text", required: false },
  { key: "meter_constant", label: "Meter constant", kind: "number", unit: "imp/kWh", required: false },
  { key: "asset_code_start", label: "Start asset code", kind: "text", required: false },
  { key: "asset_code_end", label: "End asset code", kind: "text", required: false },
  { key: "asset_no_start", label: "Start asset number", kind: "text", required: false },
  { key: "asset_no_end", label: "End asset number", kind: "text", required: false },
  { key: "meter_no_length", label: "Meter number length", kind: "count", required: false },
  { key: "meter_no_verify", label: "Verify meter number", kind: "choice", options: ["0", "1"], required: false },
];

const ORDER_OPTION_HEADERS = [
  "Model meter", "Rute", "Seri identitas", "ID revisi model", "ID revisi rute",
  "Revisi model", "Revisi rute", "Kode PLN", "Nama lokal", "Nama Inggris", "Kode kategori", "PCB",
];

function createState() {
  const legacyId = "11111111-1111-4111-8111-111111111111";
  return {
    permissions: ["planning.create", "planning.edit", "planning.delete"],
    catalog: { version: 1, fields: structuredClone(PIMS_FIELDS) },
    forceCatalogConflict: false,
    orders: [
      {
        id: legacyId,
        order_no: "WO-LEGACY-01",
        order_name: "Legacy Draft Order",
        order_date: "2026-10-01",
        expected_date: "2026-10-15",
        notes: "Dokumen warisan",
        status: "Draft",
        version: 0,
        attribute_version: null,
        attribute_definitions: [],
        attributes: {},
        model_revision_id: null,
        route_version_id: null,
        identity_series: null,
        model: null,
        route: null,
        customer: null,
        planned_qty: null,
        material_qty: null,
        allocation: { count: 0, barcode_start: null, barcode_end: null, serial_start: null, serial_end: null },
      },
    ],
    requests: [],
    nextOrderSeq: 1,
  };
}

async function mountPortal(page, origin, state) {
  await page.route(`${origin}/**`, async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const files = { "/": "index.html", "/portal.js": "portal.js", "/portal.css": "portal.css" };
    if (files[path]) return route.fulfill({ path: join(dist, files[path]) });
    if (path === "/api/v1/database-status") return route.fulfill({ status: 204 });
    if (path === "/api/v1/session/permissions") return route.fulfill({ json: state.permissions });

    if (path === "/api/v1/planning/work-order-attributes" && req.method() === "GET") {
      return route.fulfill({ json: state.catalog });
    }
    if (path === "/api/v1/planning/work-order-attributes" && req.method() === "POST") {
      const body = req.postDataJSON();
      const key = req.headers()["idempotency-key"];
      state.requests.push({ method: "POST", path, body, idempotencyKey: key });
      if (body.action === "field" && !state.permissions.includes("planning.edit")) {
        return route.fulfill({ status: 403, json: { error: "Permission denied" } });
      }
      if (body.action === "remove_field" && !state.permissions.includes("planning.delete")) {
        return route.fulfill({ status: 403, json: { error: "Permission denied" } });
      }
      if (state.forceCatalogConflict || body.version !== state.catalog.version) {
        state.forceCatalogConflict = false;
        return route.fulfill({ status: 409, json: { error: "WORK_ORDER_ATTRIBUTE_CATALOG_CHANGED" } });
      }
      if (body.action === "field") {
        const f = body.field;
        const clean = {
          key: f.key,
          label: f.label,
          kind: f.kind,
          ...(f.unit ? { unit: f.unit } : {}),
          required: Boolean(f.required),
          ...(f.kind === "choice" ? { options: f.options } : {}),
        };
        const idx = state.catalog.fields.findIndex(x => x.key === clean.key);
        if (idx >= 0) state.catalog.fields[idx] = clean;
        else state.catalog.fields.push(clean);
        state.catalog.version += 1;
        return route.fulfill({ json: state.catalog });
      }
      if (body.action === "remove_field") {
        state.catalog.fields = state.catalog.fields.filter(x => x.key !== body.key);
        state.catalog.version += 1;
        return route.fulfill({ json: state.catalog });
      }
      return route.fulfill({ status: 422, json: { error: "INVALID_WORK_ORDER_ATTRIBUTE" } });
    }

    if (path === "/api/v1/planning/work-orders" && req.method() === "GET") {
      return route.fulfill({ json: { items: state.orders, total: state.orders.length } });
    }
    if (path.startsWith("/api/v1/planning/work-orders/") && req.method() === "GET") {
      const id = decodeURIComponent(path.slice("/api/v1/planning/work-orders/".length));
      const found = state.orders.find(o => o.id === id);
      if (!found) return route.fulfill({ status: 404, json: { error: "Not found" } });
      return route.fulfill({ json: found });
    }
    if (path === "/api/v1/planning/work-order-drafts" && req.method() === "POST") {
      const body = req.postDataJSON();
      const key = req.headers()["idempotency-key"];
      state.requests.push({ method: "POST", path, body, idempotencyKey: key });
      if (!state.permissions.includes("planning.create")) {
        return route.fulfill({ status: 403, json: { error: "Permission denied" } });
      }
      if (body.attribute_version !== state.catalog.version) {
        return route.fulfill({ status: 409, json: { error: "WORK_ORDER_ATTRIBUTE_CATALOG_CHANGED" } });
      }
      for (const f of state.catalog.fields) {
        if (f.required && (body.attributes?.[f.key] == null || body.attributes?.[f.key] === "")) {
          return route.fulfill({ status: 422, json: { error: "INVALID_WORK_ORDER_ATTRIBUTE" } });
        }
      }
      const seq = state.nextOrderSeq++;
      const id = `22222222-2222-4222-8222-${String(seq).padStart(12, "0")}`;
      const orderNo = (body.order_no || "").trim() || `WO-AUTO-00${seq}`;
      const created = {
        id,
        order_no: orderNo,
        order_name: body.order_name,
        order_date: body.order_date,
        expected_date: body.expected_date ?? null,
        notes: body.notes ?? null,
        status: "Draft",
        version: 0,
        attribute_version: state.catalog.version,
        attribute_definitions: structuredClone(state.catalog.fields),
        attributes: structuredClone(body.attributes ?? {}),
        model_revision_id: null,
        route_version_id: null,
        identity_series: null,
        model: null,
        route: null,
        customer: null,
        planned_qty: null,
        material_qty: null,
        allocation: { count: 0, barcode_start: null, barcode_end: null, serial_start: null, serial_end: null },
      };
      state.orders.unshift(created);
      return route.fulfill({
        json: {
          id: created.id,
          order_no: created.order_no,
          order_name: created.order_name,
          status: created.status,
          version: created.version,
          allocated_count: 0,
          attribute_version: created.attribute_version,
          attribute_definitions: created.attribute_definitions,
          attributes: created.attributes,
        },
      });
    }
    if (path.startsWith("/api/v1/planning/work-order-drafts/") && req.method() === "PUT") {
      const id = decodeURIComponent(path.slice("/api/v1/planning/work-order-drafts/".length));
      const body = req.postDataJSON();
      const key = req.headers()["idempotency-key"];
      state.requests.push({ method: "PUT", path, body, idempotencyKey: key });
      if (!state.permissions.includes("planning.edit")) {
        return route.fulfill({ status: 403, json: { error: "Permission denied" } });
      }
      const order = state.orders.find(o => o.id === id);
      if (!order) return route.fulfill({ status: 404, json: { error: "Referenced record not found" } });
      if (order.version !== body.version) return route.fulfill({ status: 409, json: { error: "RECORD_CHANGED" } });
      if ("attribute_version" in body || "attributes" in body) {
        if (order.attribute_version !== null && body.attribute_version !== order.attribute_version) {
          return route.fulfill({ status: 409, json: { error: "WORK_ORDER_ATTRIBUTE_CATALOG_CHANGED" } });
        }
        order.attributes = structuredClone(body.attributes ?? {});
      }
      order.order_name = body.order_name;
      order.order_date = body.order_date;
      order.expected_date = body.expected_date ?? null;
      order.notes = body.notes ?? null;
      order.version += 1;
      return route.fulfill({
        json: {
          id: order.id,
          order_no: order.order_no,
          order_name: order.order_name,
          status: order.status,
          version: order.version,
          attribute_version: order.attribute_version,
          attribute_definitions: order.attribute_definitions,
          attributes: order.attributes,
        },
      });
    }
    if (path.endsWith("/allocate") && req.method() === "POST") {
      const id = decodeURIComponent(path.slice("/api/v1/planning/work-orders/".length, -"/allocate".length));
      const body = req.postDataJSON();
      const key = req.headers()["idempotency-key"];
      state.requests.push({ method: "POST", path, body, idempotencyKey: key });
      const order = state.orders.find(o => o.id === id);
      if (!order) return route.fulfill({ status: 404, json: { error: "Not found" } });
      if (order.version !== body.version) return route.fulfill({ status: 409, json: { error: "RECORD_CHANGED" } });
      order.model_revision_id = body.model_revision_id;
      order.route_version_id = body.route_version_id;
      order.identity_series = body.identity_series;
      order.planned_qty = body.quantity;
      order.material_qty = body.material_qty ?? body.quantity;
      order.model = { code: "00071", name: "Meter uji" };
      order.route = { code: "ROUTE-07", revision: 4 };
      order.allocation = {
        count: body.quantity,
        barcode_start: "BC-0001",
        barcode_end: `BC-${String(body.quantity).padStart(4, "0")}`,
        serial_start: "SN-0001",
        serial_end: `SN-${String(body.quantity).padStart(4, "0")}`,
      };
      order.version += 1;
      return route.fulfill({
        json: { id: order.id, order_no: order.order_no, quantity: body.quantity, status: order.status, version: order.version, allocated_count: body.quantity },
      });
    }
    if (path.endsWith("/registers/order-options")) {
      return route.fulfill({
        json: {
          headers: ORDER_OPTION_HEADERS,
          total: 1,
          items: [{ id: "71/82/SER-003", cells: ["00071", "ROUTE-07", "SER-003", 71, 82, 2, 4, "00022", "Meter uji", "Test meter", "210001", "0002"] }],
        },
      });
    }
    if (path.includes("/registers/")) {
      return route.fulfill({ json: { headers: ["Work order"], total: 0, items: [] } });
    }
    return route.fulfill({ json: {} });
  });
}

test("WO attribute catalog menu supports PIMS defaults, IME-safe creation, 409 conflict, remove, and permission guards", async t => {
  const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));

  const origin = "http://127.0.0.1:40003";
  const state = createState();
  await page.addInitScript(() => { localStorage.setItem("mes.language", "id"); });
  await mountPortal(page, origin, state);

  await page.goto(`${origin}/#planning`, { waitUntil: "domcontentloaded" });
  const planningAreas = page.getByRole("navigation", { name: "Bagian Planning", exact: true });
  // Keep original 4 Work Orders pages intact
  await planningAreas.getByRole("button", { name: "Work Orders", exact: true }).click();
  const woPages = planningAreas.getByRole("list", { name: "Halaman Work Orders", exact: true });
  assert.deepEqual(await woPages.getByRole("link").allTextContents(), ["Daftar WO", "Buat WO", "MR Harian", "Rute per WO"]);

  // Navigate to new Draf & Atribut WO -> Konfigurasi Atribut WO menu
  await planningAreas.getByRole("button", { name: "Draf & Atribut WO", exact: true }).click();
  const setupPages = planningAreas.getByRole("list", { name: "Halaman Draf & Atribut WO", exact: true });
  assert.deepEqual(await setupPages.getByRole("link").allTextContents(), ["Draf WO", "Konfigurasi Atribut WO"]);
  await setupPages.getByRole("link", { name: "Konfigurasi Atribut WO", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Konfigurasi Atribut WO", exact: true })).toBeVisible();

  // Verify 11 PIMS default attributes in exact order
  const attrButtons = page.locator(".pm-list button");
  await expect(attrButtons).toHaveCount(11);
  assert.deepEqual(await attrButtons.allTextContents(), PIMS_FIELDS.map(f => f.label));

  // Verify non-duplication link to Master Data Produk
  await expect(page.locator('a[href="#engineering/models/product-master"]')).toBeVisible();

  // Add new choice attribute via UI menu
  await page.getByRole("button", { name: "Tambah atribut", exact: true }).first().click();
  await page.getByLabel(/Nama atribut/).fill("Kode batch");
  await expect(page.getByLabel(/Kode atribut/)).toHaveValue("kode_batch");
  await page.getByLabel(/Kode atribut/).fill("batch_code");
  await page.getByLabel("Jenis isian", { exact: true }).selectOption("choice");

  // IME-safe Enter check: composing Enter must not add option or submit
  const optionInput = page.getByLabel("Pilihan baru", { exact: true });
  await optionInput.fill("B1");
  await optionInput.dispatchEvent("keydown", { key: "Enter", isComposing: true, keyCode: 229 });
  assert.equal(state.requests.length, 0);
  assert.equal(await page.locator(".pm-chip").count(), 0);
  // Real Enter adds option chip without submitting attribute form
  await optionInput.press("Enter");
  await expect(page.locator(".pm-chip-text")).toHaveText(["B1"]);
  assert.equal(state.requests.length, 0);
  await optionInput.fill("B2");
  await page.getByRole("button", { name: "Tambah", exact: true }).click();
  await expect(page.locator(".pm-chip-text")).toHaveText(["B1", "B2"]);

  // Toggle required switch
  await page.getByRole("switch", { name: "Wajib diisi", exact: true }).click();

  // Trigger 409 conflict once, verify alert + manual reload (no auto-POST)
  state.forceCatalogConflict = true;
  await page.getByRole("button", { name: "Simpan atribut", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Katalog atribut WO berubah");
  assert.equal(state.requests.length, 1);

  // Retry succeeds with catalog v1 -> v2
  await page.getByRole("button", { name: "Simpan atribut", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Atribut WO tersimpan." })).toBeVisible();
  assert.equal(state.catalog.version, 2);
  assert.equal(state.catalog.fields.length, 12);
  const lastPost = state.requests.at(-1);
  assert.ok(lastPost.idempotencyKey);
  assert.deepEqual(lastPost.body, {
    action: "field",
    version: 1,
    field: { key: "batch_code", label: "Kode batch", kind: "choice", required: true, options: ["B1", "B2"] },
  });

  // Archive / remove newly added attribute via dialog
  await page.getByRole("button", { name: "Arsipkan atribut", exact: true }).click();
  await page.getByRole("button", { name: "Arsipkan data", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Perubahan tercatat." })).toBeVisible();
  assert.equal(state.catalog.version, 3);
  assert.equal(state.catalog.fields.length, 11);

  // Permission guard: user without planning.edit/delete sees read-only catalog
  state.permissions = ["planning.create"];
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".wo-draft-badge", { hasText: "Hanya baca" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Simpan atribut", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Arsipkan atribut", exact: true })).toHaveCount(0);

  // Mobile 375px check: zero horizontal overflow
  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
});

test("WO draft integrates catalog attributes, persists across reopen, pins old document definitions, preserves legacy WO, and enforces edit permission", async t => {
  const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));

  const origin = "http://127.0.0.1:40004";
  const state = createState();
  await page.addInitScript(() => { localStorage.setItem("mes.language", "id"); });
  await mountPortal(page, origin, state);

  await page.goto(`${origin}/#planning/work-orders/drafts`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 2, name: "Draf WO baru", exact: true })).toBeVisible();

  // Client validation persistence: empty required order_name stays invalid when notes changes
  const orderName = page.locator('input[name="order_name"]');
  const notes = page.locator('textarea[name="notes"]');
  await page.getByRole("button", { name: "Simpan draf WO", exact: true }).click();
  await expect(orderName).toBeFocused();
  await expect(orderName).toHaveAttribute("aria-invalid", "true");
  await notes.fill("Catatan PIMS awal");
  await expect(orderName).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("alert")).toBeVisible();
  assert.equal(state.requests.length, 0);

  // Fill PIMS header + dynamic v1 attributes and submit
  await orderName.fill("Batch PLN 2026");
  await expect(orderName).toHaveAttribute("aria-invalid", "false");
  await page.locator('input[name="order_date"]').fill("2026-11-27");
  await page.locator('input[name="expected_date"]').fill("2026-12-10");
  await page.locator('select[name="attr.voltage"]').selectOption("230V");
  await page.locator('select[name="attr.meter_current"]').selectOption("5(60)A");
  await page.locator('input[name="attr.frequency"]').fill("50");
  await page.locator('input[name="attr.accuracy"]').fill("1.0");
  await page.locator('input[name="attr.meter_constant"]').fill("1000");
  await page.locator('input[name="attr.asset_code_start"]').fill("AC01");
  await page.locator('input[name="attr.meter_no_length"]').fill("11");
  await page.locator('select[name="attr.meter_no_verify"]').selectOption("1");

  await page.getByRole("button", { name: "Simpan draf WO", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "WO-AUTO-001" })).toBeVisible();
  assert.equal(state.requests.length, 1);
  assert.equal(state.requests[0].body.attribute_version, 1);
  assert.deepEqual(state.requests[0].body.attributes, {
    voltage: "230V",
    meter_current: "5(60)A",
    frequency: 50,
    accuracy: "1.0",
    meter_constant: 1000,
    asset_code_start: "AC01",
    meter_no_length: 11,
    meter_no_verify: "1",
  });

  // Catalog evolves to v2 (adds required batch_code, renames voltage, removes accuracy)
  state.catalog = {
    version: 2,
    fields: [
      ...PIMS_FIELDS.filter(f => f.key !== "accuracy").map(f => f.key === "voltage" ? { ...f, label: "Voltage v2" } : f),
      { key: "batch_code", label: "Kode batch", kind: "choice", options: ["B1", "B2"], required: true },
    ],
  };

  // Reopen the v1 draft after a full page reload -> must keep v1 values AND v1 definitions!
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 2, name: "WO-AUTO-001", exact: true })).toBeVisible();
  await expect(page.getByText("Dokumen ini mempertahankan definisi atribut v1 (katalog aktif v2).")).toBeVisible();
  await expect(page.locator('select[name="attr.voltage"]')).toHaveValue("230V");
  await expect(page.locator('select[name="attr.meter_current"]')).toHaveValue("5(60)A");
  await expect(page.locator('input[name="attr.frequency"]')).toHaveValue("50");
  await expect(page.locator('input[name="attr.accuracy"]')).toHaveValue("1.0");
  await expect(page.locator('input[name="attr.meter_constant"]')).toHaveValue("1000");
  await expect(page.locator('input[name="attr.asset_code_start"]')).toHaveValue("AC01");
  await expect(page.locator('input[name="attr.meter_no_length"]')).toHaveValue("11");
  await expect(page.locator('select[name="attr.meter_no_verify"]')).toHaveValue("1");
  // v2-only attribute must NOT appear on v1 document
  await expect(page.locator('[name="attr.batch_code"]')).toHaveCount(0);

  // Edit reopened v1 draft and save via PUT with pinned attribute_version=1
  await page.locator('input[name="attr.accuracy"]').fill("0.5S");
  await page.getByRole("button", { name: "Simpan perubahan", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "WO-AUTO-001" })).toBeVisible();
  const putReq = state.requests.find(r => r.method === "PUT");
  assert.ok(putReq);
  assert.equal(putReq.body.version, 0);
  assert.equal(putReq.body.attribute_version, 1);
  assert.equal(putReq.body.attributes.accuracy, "0.5S");

  // Reload again and verify updated value persisted
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('input[name="attr.accuracy"]')).toHaveValue("0.5S");

  // New draft uses catalog v2 (including new required batch_code)
  await page.getByRole("button", { name: "Draf WO baru", exact: true }).first().click();
  await expect(page.locator('select[name="attr.batch_code"]')).toBeVisible();
  await expect(page.locator('input[name="attr.accuracy"]')).toHaveCount(0);
  await page.locator('input[name="order_name"]').fill("Batch v2");
  await page.locator('input[name="order_date"]').fill("2026-11-28");
  // Required v2 attribute blocks submit until selected
  await page.getByRole("button", { name: "Simpan draf WO", exact: true }).click();
  await expect(page.locator('select[name="attr.batch_code"]')).toBeFocused();
  await expect(page.locator('select[name="attr.batch_code"]')).toHaveAttribute("aria-invalid", "true");
  await page.locator('select[name="attr.batch_code"]').selectOption("B2");
  await page.getByRole("button", { name: "Simpan draf WO", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "WO-AUTO-002" })).toBeVisible();

  // Legacy WO (attribute_version: null) uses legacy definition and omits attributes on PUT
  await page.locator(".pm-list button", { hasText: "WO-LEGACY-01" }).click();
  await expect(page.getByText("Dokumen lama tanpa snapshot katalog atribut.").first()).toBeVisible();
  await expect(page.locator('[name="attr.batch_code"]')).toHaveCount(0);
  await page.locator('input[name="order_name"]').fill("Legacy Draft Updated");
  await page.getByRole("button", { name: "Simpan perubahan", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "WO-LEGACY-01" })).toBeVisible();
  const legacyPut = state.requests.at(-1);
  assert.equal(legacyPut.method, "PUT");
  assert.equal("attribute_version" in legacyPut.body, false);
  assert.equal("attributes" in legacyPut.body, false);

  // Permission guard: without planning.edit, reopened draft is read-only
  state.permissions = ["planning.create"];
  await page.locator(".pm-list button", { hasText: "WO-AUTO-001" }).click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "Simpan perubahan", exact: true })).toBeDisabled();
  await expect(page.locator('input[name="order_name"]')).toBeDisabled();

  // Separate allocation flow works with planning.create and locks draft into read-only allocated view
  await page.locator("details.form-disclosure summary").click();
  await page.getByRole("button", { name: "00071 · Meter uji", exact: true }).click();
  await page.locator('details.form-disclosure input[name="quantity"]').fill("25");
  await page.locator('details.form-disclosure button[type="submit"]').click();
  await expect(page.getByRole("status").filter({ hasText: "Alokasi WO tercatat." })).toBeVisible();
  await expect(page.getByText("BC-0001 – BC-0025")).toBeVisible();
  await expect(page.getByRole("button", { name: "Simpan perubahan", exact: true })).toHaveCount(0);

  // Mobile 375px overflow check
  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
});
