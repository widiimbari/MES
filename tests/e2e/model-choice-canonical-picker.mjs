// After building apps/portal, run from the repo root: node tests/e2e/model-choice-canonical-picker.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

// Stateful mock mirroring PostgreSQL 0018/0019 choice_key() normalization semantics.
const state = {
  categories: [{ code: "210001", name: "Test category A" }, { code: "210009", name: "Test category B" }],
  choiceLists: [
    { id: "PLN_LEGACY", name: "PLN Legacy Codes", version: 1, items: [" 00071 ", "00071", "QA  Blue", " QA  Blue "] },
    { id: "ONLY_PADDED", name: "Only Padded", version: 1, items: [" 00071 "] },
    { id: "COLLIDE_SPACES", name: "Colliding Spaces", version: 1, items: ["QA  Blue", "QA Blue"] },
  ],
  families: {
    ELECTRICITY_METER: {
      code: "ELECTRICITY_METER",
      name: "Electricity Meter",
      version: 5,
      fields: [
        { key: "phases", label: "Jumlah fase", kind: "choice", core: true, required: true, fixed_required: true, options: ["1", "3"], allowed: ["1", "3"] },
        { key: "serial_family", label: "Profil serial", kind: "choice", core: true, required: true, fixed_required: true, options: ["STS", "NON_STS"], allowed: ["STS", "NON_STS"] },
        { key: "wiring", label: "Pengawatan", kind: "choice", core: true, required: true, options: ["1P2W", "3P3W", "3P4W"], allowed: ["1P2W", "3P3W", "3P4W"] },
        { key: "connection", label: "Jenis sambungan", kind: "choice", core: true, required: true, options: ["DIRECT", "TRANSFORMER"], allowed: ["DIRECT", "TRANSFORMER"] },
        { key: "standard", label: "Acuan standar dan edisi", kind: "text", core: true, required: true },
        { key: "pln_code", label: "Kode PLN", kind: "text", core: true, required: false, choice_list_id: "PLN_LEGACY" },
        { key: "brand", label: "Merek dagang", kind: "text", core: true, required: false, choice_list_id: "ONLY_PADDED" },
        { key: "factory", label: "Nama dan kota pabrik", kind: "text", core: true, required: false, choice_list_id: "COLLIDE_SPACES" },
        { key: "base_current_a", label: "Arus dasar / nominal", kind: "number", unit: "A", core: true, required: true },
        { key: "max_current_a", label: "Arus maksimum", kind: "number", unit: "A", core: true, required: true },
        { key: "voltage_ln_v", label: "Tegangan pengenal L–N", kind: "number", unit: "V", core: true, required: true },
        { key: "frequency_hz", label: "Frekuensi pengenal", kind: "number", unit: "Hz", core: true, required: true },
        { key: "active_class", label: "Kelas ketelitian aktif", kind: "text", core: true, required: true },
        { key: "pulse_per_kwh", label: "Konstanta energi aktif", kind: "number", unit: "imp/kWh", core: true, required: true },
        { key: "finish_code", label: "Finish code", kind: "choice", required: false, choice_list_id: "PLN_LEGACY", options: ["00071"] },
        { key: "inline_tag", label: "Inline tag", kind: "choice", required: false, options: [" 00071 ", "00071", "QA  Blue"] },
        { key: "collide_attr", label: "Colliding attribute", kind: "choice", required: false, choice_list_id: "COLLIDE_SPACES" },
      ],
    },
    DCU: {
      code: "DCU",
      name: "DCU",
      version: 3,
      fields: [
        { key: "meter_interface", label: "Antarmuka meter", kind: "choice", required: true, choice_list_id: "PLN_LEGACY", options: ["RS-485", "PLC", "RF"] },
        { key: "inline_code", label: "Inline code", kind: "choice", required: false, options: [" 00071 ", "00071", "QA  Blue", " QA  Blue "] },
      ],
    },
    QA_TAB: {
      code: "QA_TAB",
      name: "QA Tab Family",
      version: 2,
      fields: [
        { key: "finish", label: "Finish", kind: "choice", required: false, options: ["\t", "RS-485"] },
        { key: "alternate", label: "Alternate", kind: "choice", required: false, options: ["RS-485", "PLC"] },
        { key: "collide_dcu", label: "Colliding DCU choice", kind: "choice", required: false, options: ["QA  Blue", "QA Blue"] },
        { key: "collide_dcu_lit", label: "Colliding DCU literal", kind: "choice", required: false, options: ["QA Blue", "QA  Blue", "QA Blue (1 space)"] },
      ],
    },
  },
  models: new Map([
    [
      501,
      {
        id: 501,
        code: "QA-TAB-REL",
        name: "QA Tab Released",
        revision: 1,
        status: "Released",
        routes: [],
        bom: [],
        spec: {
          product_family: "QA_TAB",
          finish: "\t",
          note: "initial released",
        },
      },
    ],
    [
      101,
      {
        id: 101,
        code: "MTR-REV-1",
        name: "Meter Legacy Rev",
        revision: 1,
        status: "Draft",
        routes: [],
        bom: [],
        spec: {
          product_family: "ELECTRICITY_METER",
          phases: 1,
          serial_family: "STS",
          standard: "SPLN D3.009-1:2020",
          wiring: "1P2W",
          connection: "DIRECT",
          voltage_ln_v: 230,
          base_current_a: 5,
          max_current_a: 60,
          frequency_hz: 50,
          active_class: "1",
          pulse_per_kwh: 1000,
          sgc: "001234",
          pln_code: " 00071 ",
          finish_code: " QA  Blue ",
          inline_tag: " 00071 ",
        },
      },
    ],
    [
      201,
      {
        id: 201,
        code: "DCU-REV-1",
        name: "DCU Legacy Rev",
        revision: 1,
        status: "Draft",
        routes: [],
        bom: [],
        spec: {
          product_family: "DCU",
          meter_interface: " 00071 ",
          inline_code: " QA  Blue ",
        },
      },
    ],
  ]),
  nextModelId: 300,
  posts: [],
};

const assets = process.env.MES_PORTAL_DIST ?? fileURLToPath(new URL("../../apps/portal/dist/", import.meta.url));
const app = createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  const json = (value, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(value));
  };
  if (path.endsWith("/session/permissions")) return json(["engineering.edit", "engineering.create", "engineering.delete"]);
  if (path.endsWith("/engineering/product-categories")) return json(state.categories);
  if (path.endsWith("/engineering/serial-namespaces")) return json([]);
  if (path.endsWith("/engineering/product-families")) {
    return json(Object.values(state.families).map(({ code, name }) => ({ code, name })));
  }
  const famMatch = path.match(/\/engineering\/product-families\/([^/]+)$/);
  if (famMatch) {
    const fam = state.families[decodeURIComponent(famMatch[1])];
    return fam ? json(fam) : json({ error: "NOT_FOUND" }, 404);
  }
  if (path.endsWith("/engineering/choice-lists") && req.method === "GET") return json(state.choiceLists);
  if (path.endsWith("/engineering/choice-lists") && req.method === "POST") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    state.posts.push({ path, body });
    const list = state.choiceLists.find((l) => l.id === body.id);
    if (!list) return json({ error: "CHOICE_LIST_NOT_FOUND" }, 404);
    if (body.action === "remove_item") {
      const idx = list.items.indexOf(body.value);
      if (idx === -1) return json({ error: "INVALID_CHOICE_LIST" }, 422);
      list.items = list.items.filter((v) => v !== body.value);
      list.version++;
    } else if (body.action === "add_item") {
      const key = String(body.value).trim();
      if (!key) return json({ error: "INVALID_CHOICE_LIST" }, 422);
      if (list.items.some((v) => v.trim() === key)) return json({ error: "DUPLICATE_CHOICE_ITEM" }, 409);
      list.items = [...list.items, key];
      list.version++;
    }
    return json({ id: list.id });
  }
  const meterMatch = path.match(/\/engineering\/meters\/(\d+)$/);
  if (meterMatch && req.method === "GET") {
    const model = state.models.get(Number(meterMatch[1]));
    return model ? json(model) : json({ error: "NOT_FOUND" }, 404);
  }
  if (path.endsWith("/engineering/meters") && req.method === "POST") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const reference = String(body.ratings?.standard ?? "").replace(/\s/g, "").toLocaleLowerCase();
    if (body.profile === "NON_STS" && reference === "splnd3.009-1:2020")
      return json({ error: "SPLN D3.009-1:2020 hanya berlaku untuk meter prabayar STS satu fase dengan sambungan langsung" }, 422);
    state.posts.push({ path, body });
    const fam = state.families[body.family || "ELECTRICITY_METER"];
    const base = body.base ? state.models.get(body.base) : null;
    const priorSpec = base?.spec ?? null;
    const merged = { ...(body.ratings ?? {}), ...(body.extra ?? {}), product_family: fam.code };
    if (body.specification) merged.note = body.specification;
    if (body.phases != null) merged.phases = body.phases;
    if (body.profile != null) merged.serial_family = body.profile;
    // Mirror 0019/0021 choice_key validation & exact historical retention (including whitespace-only on same key).
    for (const field of fam.fields) {
      if (!field.choice_list_id && field.kind !== "choice") continue;
      if (field.key === "phases" || field.key === "serial_family" || field.key === "wiring" || field.key === "connection") continue;
      const val = merged[field.key];
      if (val == null || val === "") {
        if (field.required) return json({ error: "INVALID_PRODUCT_VALUE" }, 422);
        delete merged[field.key];
        continue;
      }
      if (typeof val !== "string") return json({ error: "INVALID_PRODUCT_VALUE" }, 422);
      const normalized = val.trim();
      const listItems = field.choice_list_id
        ? (state.choiceLists.find((l) => l.id === field.choice_list_id)?.items ?? [])
        : (field.options ?? []);
      if (!normalized) {
        if (priorSpec && priorSpec[field.key] === val) {
          merged[field.key] = priorSpec[field.key];
        } else {
          return json({ error: "INVALID_PRODUCT_VALUE" }, 422);
        }
      } else if (priorSpec && typeof priorSpec[field.key] === "string" && priorSpec[field.key].trim() === normalized) {
        merged[field.key] = priorSpec[field.key];
      } else if (listItems.some((item) => item.trim() === normalized)) {
        merged[field.key] = normalized;
      } else {
        return json({ error: "INVALID_PRODUCT_VALUE" }, 422);
      }
    }
    const isDerivedFromReleased = base && base.status === "Released";
    const id = base && !isDerivedFromReleased ? base.id : state.nextModelId++;
    state.models.set(id, {
      id,
      code: body.code || `AUTO-${id}`,
      name: body.model,
      english_name: Object.hasOwn(body, "english_name") ? body.english_name || null : base?.english_name ?? null,
      category_code: body.category_code ?? base?.category_code ?? null,
      pcb: body.pcb ?? base?.pcb ?? null,
      revision: base ? (isDerivedFromReleased ? base.revision + 1 : base.revision) : 1,
      status: "Draft",
      routes: [],
      bom: [],
      spec: merged,
    });
    return json({ id });
  }
  if (path.startsWith("/api/")) return json({ units: [], registered: 0, runs: 0, passed: 0, failed: 0, refused: 0, items: [] });
  const asset = { "/": "index.html", "/portal.js": "portal.js", "/portal.css": "portal.css" }[path];
  if (!asset) {
    res.writeHead(404);
    return res.end();
  }
  try {
    const bytes = await readFile(join(assets, asset));
    res.setHeader("Content-Type", asset.endsWith(".js") ? "text/javascript" : asset.endsWith(".css") ? "text/css" : "text/html");
    res.end(bytes);
  } catch {
    res.writeHead(503);
    res.end("Build apps/portal first");
  }
});

await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${app.address().port}`;

async function selectOptions(locator) {
  return locator.evaluate((el) =>
    Array.from(el.options).map((opt) => ({ value: opt.value, text: opt.textContent ?? "" }))
  );
}

const cache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const { chromium } = await import("playwright");
const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });

async function fillNewIdentity(page) {
  await page.locator('[name="english_name"]').fill("QA product");
  await page.locator('[name="category_code"]').selectOption(state.categories[0].code);
  await page.locator('[name="pcb"]').fill("0002");
}

async function checkCanonicalPickers(page) {
  // 1. Master Data ChoiceListManager keeps all 4 exact stored variants & distinct delete buttons; Preview deduplicates.
  await page.goto(`${origin}/#engineering/models/product-master`);
  await page.locator(".pm-family-control select").selectOption("DCU");
  await page.locator(".pm-list button").filter({ hasText: /Meter interface|Antarmuka meter/i }).click();
  await page.locator(".pm-linked-box").waitFor();
  assert.deepEqual(
    await page.locator(".pm-linked-box .pm-chip-text").allTextContents(),
    [" 00071 ", "00071", "QA  Blue", " QA  Blue "]
  );
  await page.locator(".pm-preview summary").click();
  const previewOpts = await selectOptions(page.locator(".pm-preview select"));
  assert.deepEqual(previewOpts.map((o) => o.value), ["", "00071", "QA  Blue"]);
  console.log("PASS Master Data: exact variants shown in linked box; Preview in Product Models deduplicates to 1 per canonical value");

  // 2. Tambah Model (Electricity Meter) BEFORE deleting variants: each canonical value appears ONCE
  await page.goto(`${origin}/#engineering/models/meter-types?new=1`);
  const plnSelect = page.locator('select[name="pln_code"]');
  const brandSelect = page.locator('select[name="brand"]');
  const finishSelect = page.locator('select[name="attr.finish_code"]');
  const inlineTagSelect = page.locator('select[name="attr.inline_tag"]');
  await plnSelect.waitFor();

  assert.deepEqual((await selectOptions(plnSelect)).map((o) => o.value), ["", "00071", "QA  Blue"]);
  assert.deepEqual((await selectOptions(brandSelect)).map((o) => o.value), ["", "00071"]);
  assert.deepEqual((await selectOptions(finishSelect)).map((o) => o.value), ["", "00071", "QA  Blue"]);
  assert.deepEqual((await selectOptions(inlineTagSelect)).map((o) => o.value), ["", "00071", "QA  Blue"]);
  // Verify labels have no duplicate '00071'
  assert.deepEqual((await selectOptions(plnSelect)).map((o) => o.text.trim()), ["Select…", "00071", "QA  Blue"]);

  // Fill and submit new Electricity Meter model (testing both leading zero '00071' and internal double space 'QA  Blue', plus padded-only list '00071')
  await page.locator('input[name="model"]').fill("Meter Canonical Test");
  await fillNewIdentity(page);
  // Select phase & profile via Base UI FormSelect triggers
  const triggers = page.locator(".form-select-trigger");
  await triggers.nth(0).click();
  await page.getByRole("option", { name: /1[- ]phase|1 fase/i }).click();
  await triggers.nth(1).click();
  await page.getByRole("option", { name: "STS", exact: true }).click();
  await page.locator('input[name="standard"]').fill("SPLN D3.009-1:2020");
  await plnSelect.selectOption("00071");
  await brandSelect.selectOption("00071");
  await page.locator('select[name="wiring"]').selectOption("1P2W");
  await page.locator('select[name="connection"]').selectOption("DIRECT");
  await page.locator('input[name="voltage_ln_v"]').fill("230");
  await page.locator('input[name="base_current_a"]').fill("5");
  await page.locator('input[name="max_current_a"]').fill("60");
  await page.locator('input[name="frequency_hz"]').fill("50");
  await page.locator('input[name="active_class"]').fill("1");
  await page.locator('input[name="pulse_per_kwh"]').fill("1000");
  await finishSelect.selectOption("QA  Blue");
  await inlineTagSelect.selectOption("00071");

  const meterCreated = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/meters") && r.request().method() === "POST");
  await page.locator('button[type="submit"]').click();
  const createdRes = await meterCreated;
  assert.equal(createdRes.status(), 200);
  const meterPost = state.posts.at(-1).body;
  assert.equal(meterPost.ratings.pln_code, "00071");
  assert.equal(meterPost.ratings.brand, "00071");
  assert.equal(meterPost.extra.finish_code, "QA  Blue");
  assert.equal(meterPost.extra.inline_tag, "00071");
  console.log("PASS Add Meter Model (before deletion): canonical 00071 & 'QA  Blue' offered once and saved canonically (incl. padded-only list)");

  // 3. Tambah Model (DCU via ProductModelForm + ProductAttributes) BEFORE deleting variants
  await page.goto(`${origin}/#engineering/models/meter-types?new=1`);
  await page.locator('select[name="product_family"]').selectOption("DCU");
  const dcuInterface = page.locator('select[name="attr.meter_interface"]');
  const dcuInline = page.locator('select[name="attr.inline_code"]');
  await dcuInterface.waitFor();
  assert.deepEqual((await selectOptions(dcuInterface)).map((o) => o.value), ["", "00071", "QA  Blue"]);
  assert.deepEqual((await selectOptions(dcuInline)).map((o) => o.value), ["", "00071", "QA  Blue"]);
  await page.locator('input[name="model"]').fill("DCU Canonical Test");
  await fillNewIdentity(page);
  await dcuInterface.selectOption("00071");
  await dcuInline.selectOption("QA  Blue");
  const dcuCreated = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/meters") && r.request().method() === "POST");
  await page.locator(".meter-editor button.primary").click();
  assert.equal((await dcuCreated).status(), 200);
  const dcuPost = state.posts.at(-1).body;
  assert.equal(dcuPost.extra.meter_interface, "00071");
  assert.equal(dcuPost.extra.inline_code, "QA  Blue");
  console.log("PASS Add DCU Model (before deletion): canonical 00071 & 'QA  Blue' offered once and saved canonically");

  // 4. Ubah Model (existing revisions with ' 00071 ' & ' QA  Blue ') BEFORE deleting variants:
  // single option per canonical key, exact source spelling preserved on save!
  await page.goto(`${origin}/#engineering/models/meter-types?revision=101&edit=1`);
  await plnSelect.waitFor();
  assert.deepEqual((await selectOptions(plnSelect)).map((o) => o.value), ["", " 00071 ", "QA  Blue"]);
  assert.deepEqual((await selectOptions(plnSelect)).map((o) => o.text.trim()), ["Select…", "00071", "QA  Blue"]);
  assert.equal(await plnSelect.inputValue(), " 00071 ");
  assert.deepEqual((await selectOptions(finishSelect)).map((o) => o.value), ["", "00071", " QA  Blue "]);
  assert.equal(await finishSelect.inputValue(), " QA  Blue ");
  assert.deepEqual((await selectOptions(inlineTagSelect)).map((o) => o.value), ["", " 00071 ", "QA  Blue"]);
  assert.equal(await inlineTagSelect.inputValue(), " 00071 ");
  const meterSaved1 = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/meters") && r.request().method() === "POST");
  await page.locator('button[type="submit"]').click();
  assert.equal((await meterSaved1).status(), 200);
  assert.equal(state.posts.at(-1).body.ratings.pln_code, " 00071 ");
  assert.equal(state.posts.at(-1).body.extra.finish_code, " QA  Blue ");
  assert.equal(state.posts.at(-1).body.extra.inline_tag, " 00071 ");
  assert.equal(state.models.get(101).spec.pln_code, " 00071 ");
  assert.equal(state.models.get(101).spec.finish_code, " QA  Blue ");
  console.log("PASS Edit Meter revision (before deletion): 1 option per canonical key; exact ' 00071 ' & ' QA  Blue ' preserved on save");

  await page.goto(`${origin}/#engineering/models/meter-types?revision=201&edit=1`);
  await dcuInterface.waitFor();
  assert.deepEqual((await selectOptions(dcuInterface)).map((o) => o.value), ["", " 00071 ", "QA  Blue"]);
  assert.equal(await dcuInterface.inputValue(), " 00071 ");
  assert.deepEqual((await selectOptions(dcuInline)).map((o) => o.value), ["", "00071", " QA  Blue "]);
  assert.equal(await dcuInline.inputValue(), " QA  Blue ");
  const dcuSaved1 = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/meters") && r.request().method() === "POST");
  await page.locator(".meter-editor button.primary").click();
  assert.equal((await dcuSaved1).status(), 200);
  assert.equal(state.posts.at(-1).body.extra.meter_interface, " 00071 ");
  assert.equal(state.posts.at(-1).body.extra.inline_code, " QA  Blue ");
  assert.equal(state.models.get(201).spec.meter_interface, " 00071 ");
  console.log("PASS Edit DCU revision (before deletion): 1 option per canonical key; exact ' 00071 ' & ' QA  Blue ' preserved on save");

  // 5. Delete ONLY ' 00071 ' via ChoiceListManager -> verify '00071' remains & picker still offers 1 option; revision keeps ' 00071 '
  await page.goto(`${origin}/#engineering/models/product-master`);
  await page.locator(".pm-view-switch button").nth(1).click();
  await page.locator(".pm-list button").filter({ hasText: "PLN Legacy Codes" }).click();
  assert.deepEqual(
    await page.locator(".pm-options .pm-chip-text").allTextContents(),
    [" 00071 ", "00071", "QA  Blue", " QA  Blue "]
  );
  const removePadded = page.getByRole("button", { name: /Remove value 00071 \(leading: 1 space; trailing: 1 space\)|Keluarkan nilai 00071 \(awal: 1 spasi; akhir: 1 spasi\)/i });
  const rm1 = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/choice-lists") && r.request().method() === "POST");
  await removePadded.click();
  assert.equal((await rm1).status(), 200);
  assert.equal(state.posts.at(-1).body.value, " 00071 ");
  await page.waitForFunction(() => document.querySelectorAll(".pm-options .pm-chip-text").length === 3);
  assert.deepEqual(
    await page.locator(".pm-options .pm-chip-text").allTextContents(),
    ["00071", "QA  Blue", " QA  Blue "]
  );

  // Check Add Model picker after deleting ' 00071 ' (still 1 canonical '00071' + 'QA  Blue')
  await page.goto(`${origin}/#engineering/models/meter-types?new=1`);
  await plnSelect.waitFor();
  assert.deepEqual((await selectOptions(plnSelect)).map((o) => o.value), ["", "00071", "QA  Blue"]);

  // Check Edit Model revision after deleting ' 00071 ' (still active via '00071', 1 option, keeps exact ' 00071 ' on save!)
  await page.goto(`${origin}/#engineering/models/meter-types?revision=201&edit=1`);
  await dcuInterface.waitFor();
  assert.deepEqual((await selectOptions(dcuInterface)).map((o) => o.value), ["", " 00071 ", "QA  Blue"]);
  assert.equal(await dcuInterface.inputValue(), " 00071 ");
  const dcuSaved2 = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/meters") && r.request().method() === "POST");
  await page.locator(".meter-editor button.primary").click();
  assert.equal((await dcuSaved2).status(), 200);
  assert.equal(state.posts.at(-1).body.extra.meter_interface, " 00071 ");
  assert.equal(state.models.get(201).spec.meter_interface, " 00071 ");
  console.log("PASS After deleting ' 00071 ': ChoiceList keeps '00071', Add/Edit pickers offer 1 '00071', revision retains ' 00071 '");

  // 6. Now delete the remaining '00071' -> Add Model drops '00071' (count drops to 1 value option: 'QA  Blue');
  // Edit Model shows '00071 · Saved value' once and still preserves exact ' 00071 ' on re-save!
  await page.goto(`${origin}/#engineering/models/product-master`);
  await page.locator(".pm-view-switch button").nth(1).click();
  await page.locator(".pm-list button").filter({ hasText: "PLN Legacy Codes" }).click();
  const removePlain = page.getByRole("button", { name: /^Remove value 00071$|^Keluarkan nilai 00071$/i });
  const rm2 = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/choice-lists") && r.request().method() === "POST");
  await removePlain.click();
  assert.equal((await rm2).status(), 200);
  assert.equal(state.posts.at(-1).body.value, "00071");
  await page.waitForFunction(() => document.querySelectorAll(".pm-options .pm-chip-text").length === 2);

  await page.goto(`${origin}/#engineering/models/meter-types?new=1`);
  await plnSelect.waitFor();
  assert.deepEqual((await selectOptions(plnSelect)).map((o) => o.value), ["", "QA  Blue"]);

  await page.goto(`${origin}/#engineering/models/meter-types?revision=101&edit=1`);
  await plnSelect.waitFor();
  const withdrawnMeterOpts = await selectOptions(plnSelect);
  assert.deepEqual(withdrawnMeterOpts.map((o) => o.value), ["", " 00071 ", "QA  Blue"]);
  assert.match(withdrawnMeterOpts[1].text, /00071.*(Saved value|Nilai tersimpan)/);
  assert.ok(await plnSelect.getAttribute("aria-describedby"), "withdrawn value must link explanation via aria-describedby");
  assert.equal(await plnSelect.inputValue(), " 00071 ");
  const meterSaved2 = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/meters") && r.request().method() === "POST");
  await page.locator('button[type="submit"]').click();
  assert.equal((await meterSaved2).status(), 200);
  assert.equal(state.posts.at(-1).body.ratings.pln_code, " 00071 ");
  assert.equal(state.models.get(101).spec.pln_code, " 00071 ");
  console.log("PASS After deleting both 00071 variants: Add Model drops 00071; Edit Model shows saved legacy value once & retains ' 00071 ' on re-save");

  // 7. P2: Historical single-tab optional inline attribute on Released revision (id=501) ->
  // edit other field keeps exact '\t' across reload; Released base stays intact; explicit clear omits key; explicit replace updates; new/other field rejects '\t'.
  await page.goto(`${origin}/#engineering/models/meter-types?revision=501&edit=1`);
  const tabFinish = page.locator('select[name="attr.finish"]');
  const tabAlt = page.locator('select[name="attr.alternate"]');
  await tabFinish.waitFor();
  const tabOpts = await selectOptions(tabFinish);
  assert.deepEqual(tabOpts.map((o) => o.value), ["", "\t", "RS-485"]);
  assert.match(tabOpts[1].text, /1 tab.*(Saved value|Nilai tersimpan)/i);
  assert.equal(await tabFinish.inputValue(), "\t");
  assert.deepEqual((await selectOptions(tabAlt)).map((o) => o.value), ["", "RS-485", "PLC"]);

  // Edit another field (specification) without touching finish -> derived revision keeps exact '\t'
  await page.locator('input[name="specification"]').fill("edited note only");
  const tabSaved = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/meters") && r.request().method() === "POST");
  await page.locator(".meter-editor button.primary").click();
  const tabSavedRes = await tabSaved;
  assert.equal(tabSavedRes.status(), 200);
  const derivedId = (await tabSavedRes.json()).id;
  assert.notEqual(derivedId, 501);
  assert.equal(state.posts.at(-1).body.extra.finish, "\t");
  assert.equal(state.models.get(501).spec.finish, "\t");
  assert.equal(state.models.get(501).spec.note, "initial released");
  assert.equal(state.models.get(derivedId).spec.finish, "\t");
  assert.equal(state.models.get(derivedId).spec.note, "edited note only");

  // Reload derived draft -> '\t' still selected and preserved
  await page.goto(`${origin}/#engineering/models/meter-types?revision=${derivedId}&edit=1`);
  await tabFinish.waitFor();
  assert.equal(await tabFinish.inputValue(), "\t");

  // Explicit clear: select empty '' -> key omitted from extra
  await tabFinish.selectOption("");
  const tabCleared = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/meters") && r.request().method() === "POST");
  await page.locator(".meter-editor button.primary").click();
  assert.equal((await tabCleared).status(), 200);
  assert.equal(Object.hasOwn(state.posts.at(-1).body.extra, "finish"), false);
  assert.equal(state.models.get(derivedId).spec.finish, undefined);

  // Explicit replace from derived draft: choose 'RS-485'
  await page.goto(`${origin}/#engineering/models/meter-types?revision=${derivedId}&edit=1`);
  await tabFinish.waitFor();
  assert.deepEqual((await selectOptions(tabFinish)).map((o) => o.value), ["", "RS-485"]);
  await tabFinish.selectOption("RS-485");
  const tabReplaced = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/meters") && r.request().method() === "POST");
  await page.locator(".meter-editor button.primary").click();
  assert.equal((await tabReplaced).status(), 200);
  assert.equal(state.posts.at(-1).body.extra.finish, "RS-485");

  // New model never offers '\t'; direct POST with '\t' on new model or alternate field is rejected 422
  await page.goto(`${origin}/#engineering/models/meter-types?new=1`);
  await page.locator('select[name="product_family"]').selectOption("QA_TAB");
  await tabFinish.waitFor();
  assert.deepEqual((await selectOptions(tabFinish)).map((o) => o.value), ["", "RS-485"]);
  const badNew = await page.request.post(`${origin}/api/v1/engineering/meters`, {
    data: { code: "BAD-TAB", model: "Bad Tab", family: "QA_TAB", master_version: 2, extra: { finish: "\t" } },
  });
  assert.equal(badNew.status(), 422);
  const badOther = await page.request.post(`${origin}/api/v1/engineering/meters`, {
    data: { code: "QA-TAB-REL", model: "QA Tab Released", family: "QA_TAB", master_version: 2, base: 501, previous: state.models.get(501).spec, extra: { finish: "\t", alternate: "\t" } },
  });
  assert.equal(badOther.status(), 422);
  console.log("PASS P2 single-tab historical retention: preserved across reload, Released base intact, explicit clear/replace distinct, new/other field rejects tab");

  // 8. P3: Colliding 'QA  Blue' vs 'QA Blue' have distinct visible labels & Chromium AX option names in BOTH MeterCatalog & ProductAttributes, and save exact chosen values!
  async function axOptionNamesFor(pattern) {
    const cdp = await page.context().newCDPSession(page);
    try {
      const { nodes } = await cdp.send("Accessibility.getFullAXTree");
      return nodes
        .filter((n) => !n.ignored && (n.role?.value === "option" || n.role?.value === "menuitem") && typeof n.name?.value === "string" && pattern.test(n.name.value))
        .map((n) => n.name.value);
    } finally {
      await cdp.detach();
    }
  }

  await page.goto(`${origin}/#engineering/models/meter-types?new=1`);
  await page.locator('select[name="product_family"]').selectOption("ELECTRICITY_METER");
  const factorySelect = page.locator('select[name="factory"]'); // MeterCatalog core dropdown
  const collideAttrSelect = page.locator('select[name="attr.collide_attr"]'); // ProductAttributes extra dropdown
  await factorySelect.waitFor();
  const factoryOpts = await selectOptions(factorySelect);
  const attrOpts = await selectOptions(collideAttrSelect);
  assert.deepEqual(factoryOpts, [
    { value: "", text: "Select…" },
    { value: "QA  Blue", text: "QA Blue (2 spaces)" },
    { value: "QA Blue", text: "QA Blue (1 space)" },
  ]);
  assert.deepEqual(attrOpts, [
    { value: "", text: "Select…" },
    { value: "QA  Blue", text: "QA Blue (2 spaces)" },
    { value: "QA Blue", text: "QA Blue (1 space)" },
  ]);
  const axOpts = await axOptionNamesFor(/^QA Blue \(/);
  assert.ok(axOpts.includes("QA Blue (2 spaces)") && axOpts.includes("QA Blue (1 space)"), `expected distinct Chromium AX option names, got ${JSON.stringify(axOpts)}`);

  // Submit Meter choosing 'QA  Blue' in MeterCatalog dropdown & 'QA Blue' in ProductAttributes dropdown
  await page.locator('input[name="model"]').fill("Meter Collide");
  await fillNewIdentity(page);
  const tr = page.locator(".form-select-trigger");
  await tr.nth(0).click();
  await page.getByRole("option", { name: /1[- ]phase|1 fase/i }).click();
  await tr.nth(1).click();
  await page.getByRole("option", { name: "STS", exact: true }).click();
  await page.locator('input[name="standard"]').fill("SPLN D3.009-1:2020");
  await factorySelect.selectOption("QA  Blue");
  await collideAttrSelect.selectOption("QA Blue");
  await page.locator('select[name="wiring"]').selectOption("1P2W");
  await page.locator('select[name="connection"]').selectOption("DIRECT");
  await page.locator('input[name="voltage_ln_v"]').fill("230");
  await page.locator('input[name="base_current_a"]').fill("5");
  await page.locator('input[name="max_current_a"]').fill("60");
  await page.locator('input[name="frequency_hz"]').fill("50");
  await page.locator('input[name="active_class"]').fill("1");
  await page.locator('input[name="pulse_per_kwh"]').fill("1000");
  const colRes1 = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/meters") && r.request().method() === "POST");
  await page.locator('button[type="submit"]').click();
  assert.equal((await colRes1).status(), 200);
  assert.equal(state.posts.at(-1).body.ratings.factory, "QA  Blue");
  assert.equal(state.posts.at(-1).body.extra.collide_attr, "QA Blue");

  // Also test ProductAttributes on non-meter family (QA_TAB -> collide_dcu) selecting both options cleanly
  await page.goto(`${origin}/#engineering/models/meter-types?new=1`);
  await page.locator('select[name="product_family"]').selectOption("QA_TAB");
  const dcuCol = page.locator('select[name="attr.collide_dcu"]');
  await dcuCol.waitFor();
  assert.deepEqual(await selectOptions(dcuCol), [
    { value: "", text: "Select…" },
    { value: "QA  Blue", text: "QA Blue (2 spaces)" },
    { value: "QA Blue", text: "QA Blue (1 space)" },
  ]);
  await page.locator('input[name="model"]').fill("DCU Collide");
  await fillNewIdentity(page);
  await dcuCol.selectOption("QA  Blue");
  const colRes2 = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/meters") && r.request().method() === "POST");
  await page.locator(".meter-editor button.primary").click();
  assert.equal((await colRes2).status(), 200);
  assert.equal(state.posts.at(-1).body.extra.collide_dcu, "QA  Blue");
  console.log("PASS P3 colliding 'QA  Blue' vs 'QA Blue': distinct visible & Chromium AX labels in MeterCatalog & ProductAttributes; exact chosen values saved");

  // 9. P3 three-option regression: 'QA Blue', 'QA  Blue', and literal 'QA Blue (1 space)' must all have unique final visible & Chromium AX labels
  // in BOTH MeterCatalog & ProductAttributes while keeping exact order/value, and selecting/saving/reloading EACH value preserves it!
  const threeValues = ["QA Blue", "QA  Blue", "QA Blue (1 space)"];
  const expectedThree = [
    { value: "", text: "Select…" },
    { value: "QA Blue", text: "QA Blue · 1 space" },
    { value: "QA  Blue", text: "QA Blue (2 spaces)" },
    { value: "QA Blue (1 space)", text: "QA Blue (1 space)" },
  ];
  await page.goto(`${origin}/#engineering/models/meter-types?new=1`);
  await page.locator('select[name="product_family"]').selectOption("ELECTRICITY_METER");
  state.choiceLists.find((l) => l.id === "COLLIDE_SPACES").items = [...threeValues];
  await page.reload();
  await page.locator('select[name="factory"]').waitFor();
  const litFactoryOpts = await selectOptions(page.locator('select[name="factory"]'));
  const litAttrOpts = await selectOptions(page.locator('select[name="attr.collide_attr"]'));
  assert.deepEqual(litFactoryOpts, expectedThree);
  assert.deepEqual(litAttrOpts, expectedThree);
  const threeNormLabels = litFactoryOpts.slice(1).map((o) => o.text.trim().replace(/\s+/g, " "));
  assert.equal(new Set(threeNormLabels).size, 3, `visible labels must all be unique: ${JSON.stringify(threeNormLabels)}`);
  const litAxOpts = await axOptionNamesFor(/^QA Blue/);
  for (const label of threeNormLabels) {
    assert.ok(litAxOpts.filter((n) => n === label).length >= 2, `expected Chromium AX option "${label}" in both dropdowns, got ${JSON.stringify(litAxOpts)}`);
  }

  // Select, save, and reload EACH of the 3 values through MeterCatalog (factory) & ProductAttributes (collide_attr)
  let savedMeterLitId = null;
  for (let i = 0; i < threeValues.length; i++) {
    const valCore = threeValues[i];
    const valAttr = threeValues[(i + 1) % threeValues.length];
    if (savedMeterLitId === null) {
      await page.locator('input[name="model"]').fill("Meter Three Collide");
      await fillNewIdentity(page);
      const tr3 = page.locator(".form-select-trigger");
      await tr3.nth(0).click();
      await page.getByRole("option", { name: /1[- ]phase|1 fase/i }).click();
      await tr3.nth(1).click();
      await page.getByRole("option", { name: "STS", exact: true }).click();
      await page.locator('input[name="standard"]').fill("SPLN D3.009-1:2020");
      await page.locator('select[name="wiring"]').selectOption("1P2W");
      await page.locator('select[name="connection"]').selectOption("DIRECT");
      await page.locator('input[name="voltage_ln_v"]').fill("230");
      await page.locator('input[name="base_current_a"]').fill("5");
      await page.locator('input[name="max_current_a"]').fill("60");
      await page.locator('input[name="frequency_hz"]').fill("50");
      await page.locator('input[name="active_class"]').fill("1");
      await page.locator('input[name="pulse_per_kwh"]').fill("1000");
    } else {
      await page.goto(`${origin}/#engineering/models/meter-types?revision=${savedMeterLitId}&edit=1`);
      await page.locator('select[name="factory"]').waitFor();
    }
    await page.locator('select[name="factory"]').selectOption(valCore);
    await page.locator('select[name="attr.collide_attr"]').selectOption(valAttr);
    const saveP = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/meters") && r.request().method() === "POST");
    await page.locator('button[type="submit"]').click();
    const saveRes = await saveP;
    assert.equal(saveRes.status(), 200);
    savedMeterLitId = (await saveRes.json()).id;
    assert.equal(state.posts.at(-1).body.ratings.factory, valCore);
    assert.equal(state.posts.at(-1).body.extra.collide_attr, valAttr);
    await page.goto(`${origin}/#engineering/models/meter-types?revision=${savedMeterLitId}&edit=1`);
    await page.locator('select[name="factory"]').waitFor();
    assert.equal(await page.locator('select[name="factory"]').inputValue(), valCore);
    assert.equal(await page.locator('select[name="attr.collide_attr"]').inputValue(), valAttr);
  }

  // Select, save, and reload EACH of the 3 values through standalone ProductAttributes (non-meter QA_TAB -> collide_dcu_lit)
  let savedDcuLitId = null;
  for (const val of threeValues) {
    if (savedDcuLitId === null) {
      await page.goto(`${origin}/#engineering/models/meter-types?new=1`);
      await page.locator('select[name="product_family"]').selectOption("QA_TAB");
      await page.locator('select[name="attr.collide_dcu_lit"]').waitFor();
      assert.deepEqual(await selectOptions(page.locator('select[name="attr.collide_dcu_lit"]')), expectedThree);
      const dcuAx = await axOptionNamesFor(/^QA Blue/);
      for (const label of threeNormLabels) {
        assert.ok(dcuAx.includes(label), `expected ProductAttributes AX option "${label}", got ${JSON.stringify(dcuAx)}`);
      }
      await page.locator('input[name="model"]').fill("DCU Three Collide");
      await fillNewIdentity(page);
    } else {
      await page.goto(`${origin}/#engineering/models/meter-types?revision=${savedDcuLitId}&edit=1`);
      await page.locator('select[name="attr.collide_dcu_lit"]').waitFor();
    }
    await page.locator('select[name="attr.collide_dcu_lit"]').selectOption(val);
    const saveP = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/meters") && r.request().method() === "POST");
    await page.locator(".meter-editor button.primary").click();
    const saveRes = await saveP;
    assert.equal(saveRes.status(), 200);
    savedDcuLitId = (await saveRes.json()).id;
    assert.equal(state.posts.at(-1).body.extra.collide_dcu_lit, val);
    await page.goto(`${origin}/#engineering/models/meter-types?revision=${savedDcuLitId}&edit=1`);
    await page.locator('select[name="attr.collide_dcu_lit"]').waitFor();
    assert.equal(await page.locator('select[name="attr.collide_dcu_lit"]').inputValue(), val);
  }
  console.log("PASS P3 three-option collision ('QA Blue', 'QA  Blue', literal 'QA Blue (1 space)'): unique visible & Chromium AX labels; save & reload preserve each exact value in MeterCatalog & ProductAttributes");

  // A catalog may contain the translated empty prompt and even a literal numbered fallback.
  for (const [language, prompt] of [["id", "Pilih…"], ["en", "Select…"], ["zh-CN", "请选择…"]]) {
    const literals = [prompt, prompt + " #2"];
    state.choiceLists.find(list => list.id === "COLLIDE_SPACES").items = literals;
    state.families.QA_TAB.fields.find(field => field.key === "collide_dcu_lit").options = literals;
    await page.evaluate(lang => localStorage.setItem("mes.language", lang), language);
    await page.reload();

    async function checkPrompt(select) {
      await select.waitFor();
      const options = await selectOptions(select);
      const names = options.map(option => option.text.trim().replace(/\s+/g, " "));
      assert.equal(new Set(names).size, names.length, `duplicate option name in ${language}: ${names}`);
      assert.equal(options.find(option => option.value === "").text, prompt);
      assert.equal(options.find(option => option.value === literals[1]).text, literals[1]);
      for (const { value, text } of options) {
        const option = select.getByRole("option", { name: text, exact: true });
        assert.equal(await option.getAttribute("value"), value);
      }
    }

    await page.goto(`${origin}/#engineering/models/product-master`);
    await page.locator(".pm-family-control select").selectOption("QA_TAB");
    await page.locator(".pm-list button").filter({ hasText: "Colliding DCU literal" }).click();
    await page.locator(".pm-preview summary").click();
    await checkPrompt(page.locator(".pm-preview select"));

    const editUrl = `${origin}/#engineering/models/meter-types?revision=${savedMeterLitId}&edit=1`;
    await page.goto(editUrl);
    const factory = page.locator('select[name="factory"]');
    const attribute = page.locator('select[name="attr.collide_attr"]');
    await checkPrompt(factory);
    await checkPrompt(attribute);
    for (const value of [prompt, ""]) {
      const label = (await selectOptions(factory)).find(option => option.value === value).text;
      await factory.selectOption({ label });
      await attribute.selectOption({ label });
      const posted = page.waitForResponse(r => r.url().endsWith("/api/v1/engineering/meters") && r.request().method() === "POST");
      await page.locator('button[type="submit"]').click();
      assert.equal((await posted).status(), 200);
      assert.equal(state.posts.at(-1).body.ratings.factory ?? "", value);
      assert.equal(state.posts.at(-1).body.extra.collide_attr ?? "", value);
      await page.goto(editUrl);
      assert.equal(await factory.inputValue(), value);
      assert.equal(await attribute.inputValue(), value);
    }
  }
  console.log("PASS literal placeholder vs empty choice in preview and model forms: distinct names, exact save/clear/reload in id, en and zh-CN");

}

try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(30000);
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  if (process.argv.includes("--meter-profile-reset")) {
    const { checkMeterRoundTrip, checkMeterTemplateOwnership, checkMeterManualAfterTemplateAndPhase, checkStsAuxiliaryAndReferenceRules, checkNewMeterSensorProvenance } = await import("./meter-profile-reset-checks.mjs");
    const source = state.models.get(101);
    source.status = "Released";
    Object.assign(source.spec, { sensors: 2, relays: 2, sgc: "001234", krn: "VK43" });
    await checkMeterRoundTrip(page, origin, source.id);
    await checkMeterTemplateOwnership(page, origin, source.id);
    await checkMeterManualAfterTemplateAndPhase(page, origin, source.id);
    await checkStsAuxiliaryAndReferenceRules(page, origin, source.id);
    await checkNewMeterSensorProvenance(page, origin);
  } else if (process.argv.includes("--product-identity")) {
    const { checkProductIdentity } = await import("./product-model-identity-checks.mjs");
    await checkProductIdentity(page, origin, state);
  } else await checkCanonicalPickers(page);
  assert.deepEqual(errors, []);
  await page.close();
} finally {
  await browser.close();
  app.closeAllConnections();
  app.close();
}
