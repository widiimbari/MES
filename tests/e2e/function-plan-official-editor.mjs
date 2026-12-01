// Build apps/portal first, then run from MES: node tests/e2e/function-plan-official-editor.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath,pathToFileURL } from "node:url";
import {resolve,sep} from "node:path";

const assets = process.env.MES_PORTAL_DIST?pathToFileURL(resolve(process.env.MES_PORTAL_DIST)+sep):new URL("../../apps/portal/dist/", import.meta.url);
const browserCache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(browserCache)) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = browserCache;
}

const VALID_PROTOCOLS = new Set([
  "370000", "370001", "370002", "370003", "370004", "370005", "370006", "370007", "370008",
  "370009", "370010", "370011", "370017", "370018", "370020", "370022", "370023", "370025",
  "370026", "370027", "370028", "370030", "370031", "370032", "370038", "370040", "370043",
]);
const VALID_WAYS = new Set(["Run", "Check", "Write", "Read"]);

// Mirror 0020_function_plan_authoring.sql tuple sorting: (CMDGROUP, Execution Order, numeric row_id, C-order row_id)
function compilePlanToRecipe(plan, baseRecipe, nextRecipeId, nextRev) {
  if (!plan || typeof plan.id !== "string" || plan.id.length < 1 || plan.id.length > 128) throw { status: 422, error: "INVALID_FUNCTION_PLAN" };
  if (typeof plan.name !== "string" || plan.name.trim().length < 1 || plan.name.trim().length > 200) throw { status: 422, error: "INVALID_FUNCTION_PLAN" };
  if (!VALID_PROTOCOLS.has(plan.protocol)) throw { status: 422, error: "INVALID_FUNCTION_PLAN" };
  for (const grid of ["commands", "points", "frames"]) {
    if (!Array.isArray(plan[grid])) throw { status: 422, error: "INVALID_FUNCTION_PLAN" };
    const ids = new Set();
    for (const row of plan[grid]) {
      if (typeof row?.id !== "string" || row.id.trim().length < 1 || row.id.trim().length > 128 || ids.has(row.id)) {
        throw { status: 422, error: "INVALID_FUNCTION_PLAN" };
      }
      ids.add(row.id);
      if (!row.values || typeof row.values !== "object" || Array.isArray(row.values)) throw { status: 422, error: "INVALID_FUNCTION_PLAN" };
      for (const v of Object.values(row.values)) {
        if (typeof v !== "string") throw { status: 422, error: "INVALID_FUNCTION_PLAN" };
      }
    }
  }
  const rows = plan.commands.map((r) => {
    const v = r.values;
    if (!v["Command ID"] || !v["Command ID"].trim()) throw { status: 422, error: "INVALID_FUNCTION_PLAN" };
    if (!VALID_WAYS.has(v["Execution Way"])) throw { status: 422, error: "INVALID_FUNCTION_PLAN" };
    if ((Object.hasOwn(v, "protocol") && v.protocol !== plan.protocol) || (Object.hasOwn(v, "rule_type") && v.rule_type !== plan.protocol)) {
      throw { status: 422, error: "INVALID_FUNCTION_PLAN" };
    }
    if (v.CMDGROUP && !/^[0-9]{1,15}$/.test(v.CMDGROUP)) throw { status: 422, error: "INVALID_FUNCTION_PLAN" };
    if (v.GROUPINDEX && !/^[0-9]{1,15}$/.test(v.GROUPINDEX)) throw { status: 422, error: "INVALID_FUNCTION_PLAN" };
    if (v["Execution Order"] && !/^[0-9]{1,15}$/.test(v["Execution Order"])) throw { status: 422, error: "INVALID_FUNCTION_PLAN" };
    const orderRaw = v.GROUPINDEX || v["Execution Order"] || "";
    return {
      rid: r.id,
      sid: v.ID || r.id,
      v,
      grp: v.CMDGROUP ? Number(v.CMDGROUP) : null,
      idx: orderRaw !== "" ? Number(orderRaw) : null,
    };
  });
  rows.sort((a, b) => {
    const ga = a.grp ?? Infinity, gb = b.grp ?? Infinity;
    if (ga !== gb) return ga - gb;
    const ia = a.idx ?? Infinity, ib = b.idx ?? Infinity;
    if (ia !== ib) return ia - ib;
    const na = /^\d+$/.test(a.rid), nb = /^\d+$/.test(b.rid);
    if (na !== nb) return na ? -1 : 1;
    if (na) {
      const diff = BigInt(a.rid) - BigInt(b.rid);
      if (diff !== 0n) return diff < 0n ? -1 : 1;
    }
    return a.rid < b.rid ? -1 : a.rid > b.rid ? 1 : 0;
  });
  const commands = rows.map((row, idx) => ({
    id: nextRecipeId * 1000 + idx + 1,
    position: idx + 1,
    command_code: row.v["Command ID"],
    delay_ms: 0,
    test_item_id: null,
    request_template: {
      row_id: row.rid,
      source_id: row.sid,
      cmdgroup: row.grp,
      group_index: row.idx,
      source_order: row.idx,
      rule_type: plan.protocol,
      protocol: plan.protocol,
      execution_way: row.v["Execution Way"],
      command_title: row.v["Command title"] ?? null,
      write_data: row.v["Write Data"] ?? "",
      wait_time: row.v["Wait Time"] ?? null,
      wait_time_unit: null,
      serial_number: row.v["Serial number"] ?? null,
      data_length: row.v["Data Length"] ?? null,
      register_id: row.v["Register ID"] ?? null,
      register_length: row.v["Register Length"] ?? null,
      register: row.v["Register"] ?? null,
      control_id: row.v["Control ID"] ?? null,
      remark: row.v["Remark"] ?? null,
    },
    response_schema: {},
  }));
  const items = baseRecipe?.items?.length
    ? structuredClone(baseRecipe.items)
    : [{
        id: nextRecipeId * 100 + 1,
        position: 1,
        required: false,
        code: "MES-SOURCE-MARKER",
        label: "Source plan record",
        expected: { origin: "MES", role: "provenance_only" },
        points: [],
      }];
  return {
    id: nextRecipeId,
    code: baseRecipe?.code ?? `PLAN-${nextRecipeId}`,
    revision: nextRev,
    status: "Draft",
    items,
    commands,
    parameters: { function_plan: structuredClone(plan), rule_type: plan.protocol },
    legacy_provenance: {
      source_plan_id: plan.id,
      source_structure: plan.points.length === 0 && plan.commands.length > 0 ? "command_only" : "plan",
      source_item_count: plan.points.length,
      source_command_count: plan.commands.length,
    },
  };
}

// 22601-shaped synthetic fixture: 25 commands, orders 0..50, duplicate QA-DUP at 22 & 46, row_id 90000..90024, wait_time "0025", unit null, 0 source items + MES-SOURCE-MARKER
const orders22601 = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 32, 34, 36, 37, 38, 40, 42, 44, 46, 50];
const plan22601 = {
  id: "source-22601-fixture",
  name: "Synthetic FCT",
  english: "Synthetic FCT",
  protocol: "370001",
  commands: orders22601.map((order, i) => ({
    id: String(90000 + i),
    values: {
      CMDGROUP: "0",
      "Execution Order": String(order),
      "Wait Time": "0025",
      "Command ID": order === 22 || order === 46 ? "QA-DUP" : `QA-${order}`,
      "Command title": `Step ${order}`,
      "Execution Way": "Check",
      "Write Data": "fixture-ok",
    },
  })),
  points: [],
  frames: [],
};

// Source plan for 3-collection copy test (protocol 370043, reversed tuple order, Read mode, 1 point, 1 frame)
const sourceCopyPlan = {
  id: "source-copy-370043",
  name: "Source Read Plan",
  english: "Source Read Plan",
  protocol: "370043",
  commands: [
    { id: "4", values: { CMDGROUP: "1", "Execution Order": "1", "Wait Time": "0025", "Execution Way": "Read", "Command ID": "QA-DUP" } },
    { id: "10", values: { CMDGROUP: "0", "Execution Order": "50", "Wait Time": "0025", "Execution Way": "Read", "Command ID": "QA-DUP" } },
    { id: "2", values: { CMDGROUP: "0", "Execution Order": "50", "Wait Time": "0025", "Execution Way": "Read", "Command ID": "QA-DUP" } },
  ],
  points: [{ id: "point-1", values: { "Group Index": "5", "Project Name": "QA-Read-Point", "Phase Sequence": "0", IsWork: "1" } }],
  frames: [{ id: "frame-1", values: { "Sequence number": "1", Frame: "QA-Frame-1", Data: "00042" } }],
};

const released22601Recipe = { ...compilePlanToRecipe(plan22601, { code: "PLAN-22601", items: [] }, 3, 3), status: "Released" };
const sourceCopyRecipe = { ...compilePlanToRecipe(sourceCopyPlan, { code: "PLAN-SRC-43", items: [] }, 4, 1), status: "Released" };

function createInitialState() {
  return {
    nextRouteId: 10,
    nextRecipeId: 20,
    writerMode: true,
    editPosts: [],
    routes: new Map([
      [
        2,
        {
          id: 2,
          code: "QA-FP-1",
          revision: 2,
          status: "Released",
          model_id: 1,
          model_revision_id: 1,
          edit_version: 6,
          steps: [
            {
              id: 201,
              position: 1,
              flow_control: 1,
              required_for_completion: true,
              enabled: true,
              process: "PRC-09",
              name: "Functional Test",
              step_settings: { procedure: "QA", function_software: "inert" },
              recipe_version_id: released22601Recipe.id,
              recipe: structuredClone(released22601Recipe),
              stations: [{ station_id: 9, code: "BENCH-PRC-09", active: true, binding_active: true, profile_code: "PROFILE-09", profile_status: "Released" }],
            },
          ],
        },
      ],
      [
        5,
        {
          id: 5,
          code: "QA-FP-SRC",
          revision: 1,
          status: "Released",
          model_id: 1,
          model_revision_id: 1,
          edit_version: 2,
          steps: [
            {
              id: 501,
              position: 1,
              flow_control: 1,
              required_for_completion: true,
              enabled: true,
              process: "PRC-09",
              name: "Functional Test",
              step_settings: { procedure: "QA", function_software: "inert" },
              recipe_version_id: sourceCopyRecipe.id,
              recipe: structuredClone(sourceCopyRecipe),
              stations: [{ station_id: 9, code: "BENCH-PRC-09", active: true, binding_active: true, profile_code: "PROFILE-09", profile_status: "Released" }],
            },
          ],
        },
      ],
    ]),
  };
}

let state = createInitialState();
let sourceProbe;
function resetFixtureState() {
  state = createInitialState();
  sourceProbe = undefined;
}

function modelPayload() {
  return {
    id: 1,
    code: "HXE118-KP",
    name: "Single Phase Meter",
    revision: 1,
    status: "Released",
    spec: { product_family: "ELECTRICITY_METER", phases: 1, serial_family: "STS" },
    bom: [{ material: "SEAL", per_meter: 1, scrap_pct: 0 }],
    routes: Array.from(state.routes.values()).map((r) => ({
      id: r.id, code: r.code, revision: r.revision, status: r.status, model_id: r.model_id,
    })),
  };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const p = url.pathname;
  const json = (data, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(data));
  };
  if (p === "/api/v1/session/permissions") {
    return json(state.writerMode ? ["engineering.create", "engineering.edit", "engineering.release"] : []);
  }
  if (p === "/api/v1/engineering/meters/1") return json(modelPayload());
  if (p === "/api/v1/engineering/station-options") {
    return json({ stations: [{ id: 9, code: "BENCH-PRC-09", name: "Bench 09" }], profiles: [{ id: 1, station_id: 9, code: "PROFILE-09", revision: 1, operation_mode: "MANUAL" }] });
  }
  if (p === "/api/v1/engineering/serial-namespaces") return json([]);
  if (p === "/api/v1/engineering/meter-specification") {
    return json({ id: 1, code: "HXE118-KP", name: "Single Phase Meter", revision: 1, status: "Released", spec: { product_family: "ELECTRICITY_METER", phases: 1, serial_family: "STS" } });
  }
  if (p === "/api/v1/planning/work-orders/1") {
    return json({ id: "1", order_no: "QA-FP-1", status: "Released", model_revision_id: 1, route_version_id: 2, model: { code: "HXE118-KP", name: "Single Phase Meter" }, route: { code: "QA-FP-1", revision: 2 } });
  }
  if (p === "/api/v1/planning/work-orders/2" && state.routes.has(6)) {
    return json({ id: "2", order_no: "QA-FP-EVAL", status: "Released", model_revision_id: 1, route_version_id: 6, model: { code: "HXE118-KP", name: "Single Phase Meter" }, route: { code: "QA-FP-EVAL", revision: 1 } });
  }
  if (p === "/api/v1/registers/orders") {
    const all = [
      { id: "1", model_revision: 1, cells: ["QA-FP-1", "HXE118-KP", 1, "Released", "2026-12-01", "00071"] },
      ...(state.routes.has(6) ? [{ id: "2", model_revision: 1, cells: ["QA-FP-EVAL", "HXE118-KP", 1, "Released", "2026-12-01", "00071"] }] : []),
    ];
    const q = url.searchParams.get("wo") || url.searchParams.get("q") || "";
    const items = q ? all.filter((x) => x.cells[0] === q) : all;
    return json({ headers: ["Work order", "Model meter"], total: items.length, items });
  }
  if (p === "/api/v1/registers/wo-routes") {
    const all = [
      { id: "1/201", cells: ["QA-FP-1", "QA-FP-1", 1, "PRC-09", 1, 2, "PLAN-22601 · 3"] },
      ...(state.routes.has(6) ? [{ id: "2/601", cells: ["QA-FP-EVAL", "QA-FP-EVAL", 1, "PRC-09", 1, 1, "PLAN-EVAL · 1"] }] : []),
    ];
    const q = url.searchParams.get("wo") || url.searchParams.get("q") || "";
    const items = q ? all.filter((x) => x.cells[0] === q) : all;
    return json({ headers: ["Work order", "Rute", "Urutan", "Kode proses", "Flow Control", "Revisi rute", "Resep uji"], total: items.length, items });
  }
  const routeMatch = p.match(/^\/api\/v1\/engineering\/routes\/(\d+)$/);
  if (routeMatch) {
    const id=Number(routeMatch[1]);
    const r = state.routes.get(id);
    const probe=sourceProbe;
    if(probe&&id!==10){
      const reads=(probe.reads.get(id)??0)+1;
      probe.reads.set(id,reads);
      probe.active++;probe.peak=Math.max(probe.peak,probe.active);
      await probe.gate;
      await new Promise(done=>setTimeout(done,8));
      probe.active--;
      if(reads===1&&id===5) return json({error:"Unavailable"},503);
      if(reads===1&&id===100)return json({...r,model_revision_id:999});
    }
    return r ? json(r) : json({ error: "Not found" }, 404);
  }
  if (p === "/api/v1/engineering/routes/draft" && req.method === "POST") {
    let body = "";
    for await (const c of req) body += c;
    const { base } = JSON.parse(body);
    const src = state.routes.get(Number(base));
    if (!src) return json({ error: "Not found" }, 404);
    const nextId = state.nextRouteId++;
    const cloned = structuredClone(src);
    cloned.id = nextId;
    cloned.revision = src.revision + 1;
    cloned.status = "Draft";
    cloned.edit_version = 1;
    cloned.steps = cloned.steps.map((s, i) => ({ ...s, id: nextId * 100 + i + 1 }));
    state.routes.set(nextId, cloned);
    return json({ id: nextId });
  }
  if (p === "/api/v1/engineering/routes/edit" && req.method === "POST") {
    if (!state.writerMode) return json({ error: "Permission denied" }, 403);
    let body = "";
    for await (const c of req) body += c;
    const payload = JSON.parse(body);
    state.editPosts.push({ key: req.headers["idempotency-key"], payload });
    const r = state.routes.get(Number(payload.route));
    if (!r || r.status !== "Draft" || r.edit_version !== payload.version) {
      return json({ error: "ROUTE_VERSION_CONFLICT" }, 409);
    }
    if (payload.action === "function_plan") {
      const step = r.steps.find((s) => s.id === Number(payload.step));
      if (!step) return json({ error: "Not found" }, 404);
      try {
        const recId = state.nextRecipeId++;
        const nextRev = (step.recipe?.revision ?? 0) + 1;
        const compiled = compilePlanToRecipe(payload.plan, step.recipe, recId, nextRev);
        step.recipe_version_id = compiled.id;
        step.recipe = compiled;
        r.edit_version += 1;
        return json({ id: r.id, step: step.id, recipe_id: compiled.id, edit_version: r.edit_version });
      } catch (err) {
        return json({ error: err.error || "INVALID_FUNCTION_PLAN" }, err.status || 422);
      }
    }
    return json({ error: "Unexpected action" }, 400);
  }
  if (p.startsWith("/api/")) return json({ headers: [], total: 0, items: [] });
  const asset = { "/": "index.html", "/portal.js": "portal.js", "/portal.css": "portal.css" }[p];
  if (!asset) { res.writeHead(404); return res.end(); }
  const bytes = await readFile(new URL(asset, assets));
  res.setHeader("Content-Type", asset.endsWith(".js") ? "text/javascript" : asset.endsWith(".css") ? "text/css" : "text/html");
  res.end(bytes);
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium } = await import("playwright");
const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });

async function testOfficialEditor() {
  // Session 1: Engineering writer session — open QA-FP-1 r2 Released -> Create route revision -> PRC-09
  const writerCtx = await browser.newContext();
  const page = await writerCtx.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(`${origin}/#product-model/technics?revision=1&plan=2`);
  await page.getByText(/25 commands · 0 source items · Command-only plan \(no MES PASS test criteria\)\.|25 perintah · 0 item sumber · Plan khusus perintah \(tanpa kriteria uji PASS MES\)\./).waitFor();
  assert.equal(await page.getByText("MES-SOURCE-MARKER").count(), 0, "provenance_only marker must not be shown as test item");

  // Check released r2 Parameter List table: Source row ID column, raw WAITTIME '0025' (no unit), order 0, duplicate QA-DUP at 22 & 46
  await page.locator(".eng-read-step details summary").filter({ hasText: /Parameter List/i }).click();
  const relTable = page.locator(".eng-cmd-table");
  await relTable.waitFor();
  const headers = await relTable.locator("thead th").allTextContents();
  assert.ok(headers.some((h) => /Source row ID|ID baris asal/i.test(h)), `expected Source row ID header, got ${JSON.stringify(headers)}`);
  const relRows = await relTable.locator("tbody tr").evaluateAll((trs) =>
    trs.map((tr) => Array.from(tr.children).map((td) => td.textContent.trim()))
  );
  assert.equal(relRows.length, 25);
  assert.equal(relRows[0][0], "1");
  assert.equal(relRows[0][1], "90000", "first row must show exact Source row ID 90000");
  assert.equal(relRows[0][3], "0", "first row must show Execution Order 0");
  assert.equal(relRows[0][9], "0025", "first row must show exact raw WAITTIME '0025' without unit");
  const dupRows = relRows.filter((r) => r[4] === "QA-DUP");
  assert.deepEqual(dupRows.map((r) => [r[1], r[3], r[9]]), [
    ["90011", "22", "0025"],
    ["90023", "46", "0025"],
  ]);
  console.log("PASS 22601 official Released view: 25 commands, 0 source items, no MES-SOURCE-MARKER, exact Source row ID (90000), raw WAITTIME '0025' (no unit), order 0 & QA-DUP at 22/46");

  // Create route revision (r3 Draft) from QA-FP-1 r2 -> open PRC-09
  const draftRes = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/draft") && r.request().method() === "POST");
  await page.locator(".eng-route-option").filter({ hasText: "QA-FP-1" }).getByRole("button", { name: /Create route revision|Buat revisi rute/i }).click();
  assert.equal((await draftRes).status(), 200);
  await page.waitForFunction(() => location.hash.includes("plan=10"));
  await page.getByText(/25 commands · 0 source items|25 perintah · 0 item sumber/).waitFor();
  assert.equal(await page.getByText("MES-SOURCE-MARKER").count(), 0, "draft step must not render MES-SOURCE-MARKER as editable test criterion");
  assert.equal(await page.getByRole("button", { name: /Save expected result|Simpan nilai harapan/i }).count(), 0);

  // Open official Function Plan editor -> edit command 1 (90000) -> verify 409 preserves edits -> save cleanly
  await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
  await page.getByRole("button", { name: "Parameter List", exact: true }).click();
  await page.getByRole("button", { name: /Edit 1|Ubah 1/i }).first().click();
  assert.equal(await page.getByLabel(/Source row ID|ID baris asal/i).inputValue(), "90000");
  assert.equal(await page.getByLabel("Wait Time", { exact: true }).inputValue(), "0025");
  await page.getByLabel("Write Data", { exact: true }).fill("fixture-edited-ui");

  // A second client commits a different edit to the same command after the writer opened it.
  const detailUrl = `${origin}/api/v1/engineering/routes/10`;
  const editUrl = `${origin}/api/v1/engineering/routes/edit`;
  const competingCtx = await browser.newContext();
  const snapshot = await (await competingCtx.request.get(detailUrl)).json();
  const targetStep = snapshot.steps[0];
  const competingPlan = structuredClone(targetStep.recipe.parameters.function_plan);
  competingPlan.commands.find(row => row.id === "90000").values["Write Data"] = "fixture-second-writer";
  const competingEdit = await competingCtx.request.post(editUrl, {
    headers: { "Idempotency-Key": crypto.randomUUID() },
    data: { action: "function_plan", route: snapshot.id, step: targetStep.id, version: snapshot.edit_version, plan: competingPlan },
  });
  assert.equal(competingEdit.status(), 200);
  const freshVersion = (await competingEdit.json()).edit_version;
  assert.equal(freshVersion, snapshot.edit_version + 1);
  await competingCtx.close();

  // On the first conflict refresh, deterministically return the rejected snapshot (HTTP 200)
  // until the operator explicitly triggers Retry, then serve the fresh server version.
  let serveStale = true;
  let staleReads = 0;
  await page.route(detailUrl, async route => {
    if (serveStale) {
      staleReads++;
      await route.fulfill({ json: snapshot });
      return;
    }
    await route.continue();
  });
  const postsBeforeConflict = state.editPosts.length;
  const savePlan = page.getByRole("button", { name: /Save Function Plan|Simpan Function Plan/i });
  const conflictRes = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/edit") && r.request().method() === "POST");
  const staleReadRes = page.waitForResponse((r) => r.url() === detailUrl && r.request().method() === "GET");
  await savePlan.click();
  assert.equal((await conflictRes).status(), 409);
  const stalePayload = await (await staleReadRes).json();
  assert.equal(stalePayload.edit_version, snapshot.edit_version);
  const retry = page.getByRole("button", { name: /Retry|Coba lagi|Muat ulang|Reload/i });
  await retry.waitFor();
  await page.getByText(/The latest version is not available yet|Versi terbaru belum tersedia/i).waitFor();
  await page.waitForFunction(() => {
    const btn = [...document.querySelectorAll("button")].find(b => /^(Retry|Coba lagi|Muat ulang|Reload)$/i.test(b.textContent?.trim() || ""));
    return Boolean(btn && btn.getAttribute("aria-busy") !== "true" && btn.getAttribute("aria-disabled") !== "true");
  });
  assert.ok(staleReads >= 1, "expected at least one stale GET read");
  assert.equal(await savePlan.isDisabled(), true, "a successful GET of the rejected version must not unlock Save");
  assert.equal(await page.getByLabel("Write Data", { exact: true }).inputValue(), "fixture-edited-ui", "409 must keep operator edits intact");
  assert.equal(state.editPosts.length, postsBeforeConflict + 1, "conflict recovery must not submit the draft");
  assert.equal(state.editPosts.at(-1).payload.version, snapshot.edit_version);

  serveStale = false;
  const freshRead = page.waitForResponse(response => response.url() === detailUrl && response.request().method() === "GET");
  await retry.click();
  assert.equal((await (await freshRead).json()).edit_version, freshVersion);
  await page.unroute(detailUrl);
  const review = page.getByRole("alert").filter({ hasText: "fixture-second-writer" });
  await review.waitFor();
  for (const text of ["90000", "Write Data", "fixture-ok", "fixture-edited-ui"]) {
    assert.ok((await review.innerText()).includes(text), `missing ${text} in conflict review`);
  }
  assert.equal(await savePlan.isDisabled(), true, "the operator must review the other writer's value before Save");
  await page.getByRole("button", { name: /Use my draft|Gunakan draf saya/i }).click();
  assert.equal(state.editPosts.length, postsBeforeConflict + 1, "acknowledging differences must not submit the draft");

  // Save cleanly via official POST action: "function_plan" and wait for both POST 200 and post-save route GET reload
  const saveEditRes = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/edit") && r.request().method() === "POST");
  const postSaveRead = page.waitForResponse((r) => r.url() === detailUrl && r.request().method() === "GET");
  await savePlan.click();
  assert.equal((await saveEditRes).status(), 200);
  assert.equal((await (await postSaveRead).json()).edit_version, freshVersion + 1);
  await page.getByRole("status").filter({ hasText: /Function Plan saved|Function Plan tersimpan/i }).waitFor();
  assert.equal(state.editPosts.length, postsBeforeConflict + 2, "one explicit Save may resubmit after review");
  assert.equal(state.editPosts.at(-1).payload.version, freshVersion);
  assert.equal(state.editPosts.at(-1).payload.action, "function_plan");
  assert.ok(state.editPosts.at(-1).key, "Idempotency-Key header must be sent");
  assert.notEqual(state.editPosts.at(-1).key, state.editPosts.at(-2).key, "the revised request must use a new idempotency key");
  assert.equal(state.editPosts.at(-1).payload.plan.commands.find((c) => c.id === "90000").values["Write Data"], "fixture-edited-ui");
  assert.equal(state.editPosts.at(-1).payload.plan.commands.find((c) => c.id === "90000").values["Wait Time"], "0025");

  // Read back edited draft in a BRAND-NEW read-only browser session!
  state.writerMode = false;
  const readerCtx1 = await browser.newContext();
  const readerPage1 = await readerCtx1.newPage();
  readerPage1.setDefaultTimeout(8000);
  await readerPage1.goto(`${origin}/#product-model/technics?revision=1&plan=10`);
  await readerPage1.getByText(/25 commands · 0 source items|25 perintah · 0 item sumber/).waitFor();
  assert.equal(await readerPage1.getByRole("button", { name: /Save Function Plan|Simpan Function Plan/i }).count(), 0, "read-only session must not show save button");
  assert.equal(await readerPage1.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).count(), 0, "read-only session must not show edit button");
  await readerPage1.locator(".eng-read-step details summary").filter({ hasText: /Parameter List/i }).click();
  const readRows1 = await readerPage1.locator(".eng-cmd-table tbody tr").evaluateAll((trs) =>
    trs.map((tr) => Array.from(tr.children).map((td) => td.textContent.trim()))
  );
  assert.equal(readRows1.length, 25);
  assert.equal(readRows1[0][1], "90000");
  assert.equal(readRows1[0][3], "0");
  assert.equal(readRows1[0][8], "fixture-edited-ui");
  assert.equal(readRows1[0][9], "0025");
  await readerCtx1.close();
  console.log("PASS Official draft UI edit -> POST function_plan -> read back in new read-only browser session (row_id 90000, Write Data updated, raw WAITTIME '0025')");

  // Copy all 3 collections (commands, points, frames) from QA-FP-SRC (370043) into QA-FP-1 r3 Draft while preserving destination metadata (id, name, english, protocol 370001)!
  state.writerMode=true;
  let releaseObsolete,startedObsolete,finishedObsolete;
  const obsoleteGate=new Promise(done=>{releaseObsolete=done;});
  const obsoleteStarted=new Promise(done=>{startedObsolete=done;});
  const obsoleteFinished=new Promise(done=>{finishedObsolete=done;});
  await page.route(origin+"/api/v1/engineering/routes/5",async intercepted=>{
    startedObsolete();
    await obsoleteGate;
    try{
      await intercepted.fulfill({json:{...state.routes.get(5),code:"QA-OBSOLETE"}});
    }catch(error){
      if(!intercepted.request().failure())throw error;
    }finally{finishedObsolete();}
  },{times:1});
  await page.reload();
  await page.getByRole("button",{name:"Edit Function Plan",exact:true}).click();
  await obsoleteStarted;
  await page.goto(origin+"/#product-model/technics?revision=1&plan=2");
  const inspect=page.getByRole("button",{name:"View Function Plan details",exact:true});
  await inspect.waitFor();
  const readsDuringInspection=[];
  const trackInspection=req=>{if(req.url().includes("/api/v1/engineering/routes/"))readsDuringInspection.push(req.url());};
  page.on("request",trackInspection);
  await inspect.click();
  assert.equal(await page.getByLabel("Copy Function Plan settings",{exact:true}).count(),0);
  await page.waitForLoadState("networkidle");
  page.off("request",trackInspection);
  assert.deepEqual(readsDuringInspection,[],"Inspecting a released plan must not load editable copy sources");
  await page.goto(origin+"/#product-model/technics?revision=1&plan=10");
  // The 24th and 25th remote routes contain two distinct sources with the same plan ID.
  const sourceRoute=state.routes.get(5);
  state.routes.delete(5);
  for(let id=100;id<122;id++)state.routes.set(id,{...sourceRoute,id,code:"QA-EMPTY-"+id,steps:[]});
  state.routes.set(5,sourceRoute);
  state.routes.set(122,{...sourceRoute,id:122,code:"QA-LAST"});
  let releaseSourceReads;
  const probe={active:0,peak:0,reads:new Map(),gate:new Promise(done=>{releaseSourceReads=done;})};
  sourceProbe=probe;
  const postsBeforeCatalog=state.editPosts.length;
  state.writerMode = true;
  await page.reload();
  await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
  await page.getByRole("status").filter({hasText:"Checking copy-source routes (0/25)"}).waitFor();
  releaseSourceReads();
  const copySelect = page.getByLabel(/Copy Function Plan settings|Salin isi Function Plan/i);
  await copySelect.waitFor();
  const retrySources=page.getByRole("button",{name:"Retry source routes"});
  await retrySources.waitFor();
  await page.getByText("Copy-source routes checked (25/25).",{exact:true}).waitFor();
  const error=page.getByRole("alert").filter({hasText:"Could not load source routes"});
  assert.match(await error.textContent(),/QA-FP-SRC/);
  assert.match(await error.textContent(),/QA-EMPTY-100/);
  assert.equal(await copySelect.locator("option").filter({hasText:"QA-FP-SRC"}).count(),0);
  const lastSource=await copySelect.locator("option").filter({hasText:"QA-LAST"}).getAttribute("value");
  await copySelect.selectOption(lastSource);
  await retrySources.click();
  await page.waitForFunction(() => {
    const sel = document.querySelector(".param-picker select");
    return sel && Array.from(sel.options).some((o) => o.textContent.includes("QA-FP-SRC"));
  });
  const srcIndex = await copySelect.evaluate((sel) =>
    Array.from(sel.options).find((o) => o.textContent.includes("QA-FP-SRC"))?.value
  );
  assert.ok(srcIndex !== undefined && srcIndex !== "", "QA-FP-SRC must be listed in Copy Function Plan contents");
  releaseObsolete();
  await obsoleteFinished;
  await page.waitForLoadState("networkidle");
  assert.equal(await copySelect.locator("option").filter({hasText:"QA-OBSOLETE"}).count(),0);
  assert.equal(await copySelect.inputValue(),lastSource,"Inserting a recovered source must keep the selected source");
  await error.waitFor({state:"hidden"});
  assert.equal(probe.reads.size,25);
  for(const [id,n] of probe.reads)assert.equal(n,id===5||id===100?2:1,"unexpected GET count for "+id);
  assert.ok(probe.peak>0&&probe.peak<=4,"bounded parallel source reads");
  assert.equal(state.editPosts.length,postsBeforeCatalog,"listing and retrying copy sources must only read");
  sourceProbe=undefined;
  console.log("PASS complete 25-route copy catalog, bounded reads, explicit 503/wrong-model retry, stable selection, zero POST");
  await copySelect.selectOption(srcIndex);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: /Copy to draft|Salin ke draf/i }).click();

  // Verify destination metadata remained untouched in editor before saving
  assert.equal(await page.locator('[data-field="funName"]').inputValue(), "Synthetic FCT");
  assert.equal(await page.getByRole("combobox", { name: "Command Type", exact: true }).inputValue(), "370001");

  const saveCopyRes = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/edit") && r.request().method() === "POST");
  const postCopyRead = page.waitForResponse((r) => r.url() === detailUrl && r.request().method() === "GET");
  await page.getByRole("button", { name: /Save Function Plan|Simpan Function Plan/i }).click();
  assert.equal((await saveCopyRes).status(), 200);
  await postCopyRead;
  await page.getByRole("status").filter({ hasText: /Function Plan saved|Function Plan tersimpan/i }).waitFor();
  const copyPayload = state.editPosts.at(-1).payload.plan;
  assert.equal(copyPayload.id, "source-22601-fixture");
  assert.equal(copyPayload.name, "Synthetic FCT");
  assert.equal(copyPayload.english, "Synthetic FCT");
  assert.equal(copyPayload.protocol, "370001");
  assert.equal(copyPayload.commands.length, 3);
  assert.equal(copyPayload.points.length, 1);
  assert.equal(copyPayload.frames.length, 1);

  // Open a SECOND brand-new read-only browser session to verify copied 3 collections, numeric tuple order (0,50,2) -> (0,50,10) -> (1,1,4), Read mode, raw WAITTIME '0025'
  state.writerMode = false;
  const readerCtx2 = await browser.newContext();
  const readerPage2 = await readerCtx2.newPage();
  readerPage2.setDefaultTimeout(8000);
  await readerPage2.goto(`${origin}/#product-model/technics?revision=1&plan=10`);
  await readerPage2.locator(".eng-read-step details summary").filter({ hasText: /Parameter List/i }).click();
  const tupleRows = await readerPage2.locator(".eng-cmd-table tbody tr").evaluateAll((trs) =>
    trs.map((tr) => Array.from(tr.children).map((td) => td.textContent.trim()))
  );
  assert.deepEqual(
    tupleRows.map((r) => [r[0], r[1], r[2], r[3], r[4], r[6], r[9]]),
    [
      ["1", "2", "0", "50", "QA-DUP", "Read", "0025"],
      ["2", "10", "0", "50", "QA-DUP", "Read", "0025"],
      ["3", "4", "1", "1", "QA-DUP", "Read", "0025"],
    ]
  );
  // Inspect all 3 collections + destination metadata in read-only Function Plan details
  await readerPage2.getByRole("button", { name: /View Function Plan details|Lihat detail Function Plan/i }).click();
  assert.equal(await readerPage2.locator('[data-field="funName"]').inputValue(), "Synthetic FCT");
  assert.equal(await readerPage2.getByRole("combobox", { name: "Command Type", exact: true }).inputValue(), "370001");
  await readerPage2.getByRole("button", { name: "Row Parameter List", exact: true }).click();
  await readerPage2.getByRole("cell", { name: "QA-Read-Point", exact: true }).waitFor();
  await readerPage2.getByRole("button", { name: "Model Test", exact: true }).click();
  await readerPage2.getByRole("cell", { name: "frame-1", exact: true }).waitFor();
  await readerPage2.getByRole("cell", { name: "QA-Frame-1", exact: true }).waitFor();

  // Verify historical WO QA-FP-1 (bound to Released r2) is 100% untouched in OrderRouteReview!
  await readerPage2.goto(`${origin}/#work-order/technics?wo=QA-FP-1`);
  await readerPage2.getByText(/25 commands · 0 source items · Command-only plan \(no MES PASS test criteria\)\.|25 perintah · 0 item sumber · Plan khusus perintah \(tanpa kriteria uji PASS MES\)\./).waitFor();
  assert.equal(await readerPage2.getByText(/1 test item|1 item uji/i).count(), 0, "WO route view must not count provenance_only marker as test item");
  await readerPage2.locator(".eng-order-recipe-details summary").filter({ hasText: /Parameter List/i }).click();
  const woRows = await readerPage2.locator(".eng-cmd-table tbody tr").evaluateAll((trs) =>
    trs.map((tr) => Array.from(tr.children).map((td) => td.textContent.trim()))
  );
  assert.equal(woRows.length, 25);
  assert.equal(woRows[0][1], "90000");
  assert.equal(woRows[0][8], "fixture-ok", "historical WO route must keep original released Write Data untouched");
  assert.equal(woRows[0][9], "0025");
  await readerCtx2.close();

  // Verify invalid Execution Way on Save opens the row editor, focuses the invalid select, and dispatches zero POST.
  await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
  await page.getByRole("button", { name: "Parameter List", exact: true }).click();
  await page.getByRole("button", { name: /Add command|Tambah perintah/i }).click();
  await page.getByLabel("Command ID", { exact: true }).fill("QA-MISSING-WAY");
  await page.getByRole("button", { name: "Plan Detail", exact: true }).click();
  const invalidPosts = [];
  const watchPost = req => { if (req.method() === "POST") invalidPosts.push(req.url()); };
  page.on("request", watchPost);
  try {
    await page.getByRole("button", { name: /Save Function Plan|Simpan Function Plan/i }).click();
    const planAlert = page.locator(".eng-fp-editor [role=\"alert\"]");
    await planAlert.waitFor();
    const alertId = await planAlert.getAttribute("id");
    const waySelect = page.getByLabel("Execution Way", { exact: true });
    await waySelect.waitFor();
    const focusState = await waySelect.evaluate(el => ({
      focused: document.activeElement === el,
      invalid: el.getAttribute("aria-invalid"),
      describedBy: el.getAttribute("aria-describedby"),
    }));
    assert.deepEqual(focusState, { focused: true, invalid: "true", describedBy: alertId });
    assert.deepEqual(invalidPosts, [], "invalid Function Plan save must dispatch zero POST");
  } finally { page.off("request", watchPost); }
  console.log("PASS invalid Execution Way on Save opens row editor, focuses invalid select with alert description, and sends zero POST");

  await writerCtx.close();

  assert.deepEqual(errors, []);
  console.log("PASS Copy 3 grids preserving destination metadata, numeric tuple order (0,50,2)->(0,50,10)->(1,1,4), Read mode, raw WAITTIME '0025', and historical WO QA-FP-1 untouched");
}

async function testCommandOnlyWithEvaluatorAndSourceIdentity() {
  // Synthetic fixture: command_only source plan WITH a valid MES evaluator item alongside MES-SOURCE-MARKER,
  // plus UUID row.id paired with PIMS values.ID, CMDGROUP=1000 (no comma), GROUPINDEX=0 with empty Execution Order, duplicate QA-DUP, raw WAITTIME "0025".
  const evalPlan = {
    id: "source-eval-22601",
    name: "Synthetic FCT With Evaluator",
    english: "Synthetic FCT With Evaluator",
    protocol: "370001",
    commands: [
      {
        id: "11111111-2222-4333-8444-555555555555",
        values: {
          ID: "90777",
          CMDGROUP: "1000",
          GROUPINDEX: "0",
          "Execution Order": "",
          "Wait Time": "0025",
          "Command ID": "QA-DUP",
          "Command title": "First Duplicate",
          "Execution Way": "Check",
          "Write Data": "eval-init-0001",
        },
      },
      {
        id: "22222222-3333-4444-8555-666666666666",
        values: {
          ID: "90778",
          CMDGROUP: "1000",
          GROUPINDEX: "46",
          "Execution Order": "",
          "Wait Time": "0025",
          "Command ID": "QA-DUP",
          "Command title": "Second Duplicate",
          "Execution Way": "Check",
          "Write Data": "eval-init-0046",
        },
      },
    ],
    points: [],
    frames: [],
  };
  const evalItems = [
    { id: 6001, position: 1, required: false, code: "MES-SOURCE-MARKER", label: "Source plan record", expected: { origin: "MES", role: "provenance_only" }, points: [] },
    { id: 6002, position: 2, required: true, code: "QA-PASS-CHECK", label: "Valid MES Evaluator", expected: { pass: true }, points: [] },
  ];
  const evalRecipe = { ...compilePlanToRecipe(evalPlan, { code: "PLAN-EVAL", items: evalItems }, 60, 1), status: "Released" };
  state.routes.set(6, {
    id: 6,
    code: "QA-FP-EVAL",
    revision: 1,
    status: "Released",
    model_id: 1,
    model_revision_id: 1,
    edit_version: 1,
    steps: [{
      id: 601,
      position: 1,
      flow_control: 1,
      required_for_completion: true,
      enabled: true,
      process: "PRC-09",
      name: "Functional Test",
      step_settings: { procedure: "QA", function_software: "inert" },
      recipe_version_id: evalRecipe.id,
      recipe: structuredClone(evalRecipe),
      stations: [{ station_id: 9, code: "BENCH-PRC-09", active: true, binding_active: true, profile_code: "PROFILE-09", profile_status: "Released" }],
    }],
  });

  state.writerMode = true;
  const writerCtx = await browser.newContext();
  const page = await writerCtx.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  // 1. Released view: PASS rule must say evaluated from 1 MES test item (NOT "no MES PASS test criteria")
  await page.goto(`${origin}/#product-model/technics?revision=1&plan=6`);
  await page.getByText(/2 commands · 0 source items · Command-only plan \(PASS evaluated from 1 MES test items\)\.|2 perintah · 0 item sumber · Plan khusus perintah \(PASS dinilai dari 1 item uji MES\)\./).waitFor();
  assert.equal(await page.getByText(/no MES PASS test criteria|tanpa kriteria uji PASS MES/i).count(), 0);
  assert.equal(await page.getByText("MES-SOURCE-MARKER").count(), 0);
  await page.getByText(/QA-PASS-CHECK/).waitFor();
  await page.locator(".eng-read-step details summary").filter({ hasText: /Parameter List/i }).click();
  const relRows = await page.locator(".eng-cmd-table tbody tr").evaluateAll((trs) =>
    trs.map((tr) => Array.from(tr.children).map((td) => td.textContent.trim()))
  );
  assert.deepEqual(
    relRows.map((r) => [r[0], r[1], r[2], r[3], r[4], r[8], r[9]]),
    [
      ["1", "90777", "1000", "0", "QA-DUP", "eval-init-0001", "0025"],
      ["2", "90778", "1000", "46", "QA-DUP", "eval-init-0046", "0025"],
    ]
  );

  // 2. WO Route Review: same PASS rule + raw CMDGROUP=1000 + Source row ID + GROUPINDEX=0 + raw WAITTIME
  await page.goto(`${origin}/#work-order/technics?wo=QA-FP-EVAL`);
  await page.getByText(/2 commands · 0 source items · Command-only plan \(PASS evaluated from 1 MES test items\)\.|2 perintah · 0 item sumber · Plan khusus perintah \(PASS dinilai dari 1 item uji MES\)\./).waitFor();
  assert.equal(await page.getByText(/no MES PASS test criteria|tanpa kriteria uji PASS MES/i).count(), 0);
  await page.getByText(/1 test item|1 item uji/i).waitFor();

  // 3. Create Draft revision -> open FunctionPlanEditor -> verify Source row ID (values.ID, not UUID), CMDGROUP=1000, GROUPINDEX=0 (empty Execution Order fallback), edit & Save -> read back in fresh client
  await page.goto(`${origin}/#product-model/technics?revision=1&plan=6`);
  const draftRes = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/draft") && r.request().method() === "POST");
  await page.locator(".eng-route-option").filter({ hasText: "QA-FP-EVAL" }).getByRole("button", { name: /Create route revision|Buat revisi rute/i }).click();
  const draftJson = await (await draftRes).json();
  await page.waitForFunction((id) => location.hash.includes("plan=" + id), draftJson.id);
  await page.getByText(/2 commands · 0 source items · Command-only plan \(PASS evaluated from 1 MES test items\)\.|2 perintah · 0 item sumber · Plan khusus perintah \(PASS dinilai dari 1 item uji MES\)\./).waitFor();
  assert.equal(await page.getByText(/no MES PASS test criteria|tanpa kriteria uji PASS MES/i).count(), 0);

  await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
  await page.getByRole("button", { name: "Parameter List", exact: true }).click();
  const edRows = await page.locator(".fun-editor table tbody tr").evaluateAll((trs) =>
    trs.map((tr) => Array.from(tr.children).map((td) => td.textContent.trim()))
  );
  // Columns: 0=Urutan MES, 1=ID baris asal, 2=Baris, 3=Serial, 4=Command ID, 5=Title, 6=Way, 7=Len, 8=Write Data, 9=CMDGROUP, 10=Execution Order, 11=Wait Time
  assert.deepEqual(
    edRows.map((r) => [r[0], r[1], r[4], r[8], r[9], r[10], r[11]]),
    [
      ["1", "90777", "QA-DUP", "eval-init-0001", "1000", "0", "0025"],
      ["2", "90778", "QA-DUP", "eval-init-0046", "1000", "46", "0025"],
    ]
  );
  await page.getByRole("button", { name: /Edit 1|Ubah 1/i }).first().click();
  assert.equal(await page.getByLabel(/Source row ID|ID baris asal/i).inputValue(), "90777");
  assert.equal(await page.getByLabel(/Command group|CMDGROUP/i).inputValue(), "1000");
  assert.equal(await page.getByLabel("Execution Order", { exact: true }).inputValue(), "0");
  assert.equal(await page.getByLabel("Wait Time", { exact: true }).inputValue(), "0025");
  await page.getByLabel("Write Data", { exact: true }).fill("eval-edited-0025");

  const saveRes = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/edit") && r.request().method() === "POST");
  await page.getByRole("button", { name: /Save Function Plan|Simpan Function Plan/i }).click();
  assert.equal((await saveRes).status(), 200);
  const lastPost = state.editPosts.at(-1).payload;
  assert.deepEqual(Object.keys(lastPost).sort(), ["action", "plan", "route", "step", "version"]);
  assert.equal(lastPost.action, "function_plan");
  await page.getByRole("status").filter({ hasText: /Function Plan saved|Function Plan tersimpan/i }).waitFor();

  // Read back in a brand-new read-only browser client session
  state.writerMode = false;
  const freshCtx = await browser.newContext();
  const freshPage = await freshCtx.newPage();
  freshPage.setDefaultTimeout(8000);
  freshPage.on("pageerror", (e) => errors.push(e.message));
  await freshPage.goto(`${origin}/#product-model/technics?revision=1&plan=${draftJson.id}`);
  await freshPage.getByText(/2 commands · 0 source items · Command-only plan \(PASS evaluated from 1 MES test items\)\.|2 perintah · 0 item sumber · Plan khusus perintah \(PASS dinilai dari 1 item uji MES\)\./).waitFor();
  await freshPage.locator(".eng-read-step details summary").filter({ hasText: /Parameter List/i }).click();
  const freshRows = await freshPage.locator(".eng-cmd-table tbody tr").evaluateAll((trs) =>
    trs.map((tr) => Array.from(tr.children).map((td) => td.textContent.trim()))
  );
  assert.deepEqual(
    freshRows.map((r) => [r[0], r[1], r[2], r[3], r[4], r[8], r[9]]),
    [
      ["1", "90777", "1000", "0", "QA-DUP", "eval-edited-0025", "0025"],
      ["2", "90778", "1000", "46", "QA-DUP", "eval-init-0046", "0025"],
    ]
  );
  await freshCtx.close();
  await writerCtx.close();
  assert.deepEqual(errors, []);
  console.log("PASS command-only with valid MES evaluator PASS copy + UUID/values.ID Source row ID + raw CMDGROUP 1000 + GROUPINDEX 0 fallback + duplicate QA-DUP + raw WAITTIME '0025' -> Save -> fresh client readback");
}

async function testCatalog3700And3800LookupAndLocale() {
  // Synthetic fixture verifying single-source 3700 (zh-CN/en/id labels, CODEVALUE protocol)
  // and 3800 (Project Name lookup, duplicate labels, out-of-catalog, saved-language retention, copy & save/readback).
  const catalogPlan = {
    id: "source-catalog-3700-3800",
    name: "Catalog 3700/3800 Check",
    english: "Catalog 3700/3800 Check",
    protocol: "370001",
    commands: [
      { id: "98001", values: { CMDGROUP: "0", "Execution Order": "0", "Command ID": "QA-CAT", "Execution Way": "Run", "Wait Time": "0010" } },
    ],
    points: [
      { id: "pt-unique", values: { "Group Index": "1", "Project Name": "Multi_ParaSetandCheck", "Phase Sequence": "0", IsWork: "1" } },
      { id: "pt-dup-en", values: { "Group Index": "2", "Project Name": "Multi_ExportSale6736&7039A(ABNT)AdjustBYPower", "Phase Sequence": "0", IsWork: "1" } },
      { id: "pt-custom", values: { "Group Index": "3", "Project Name": "QA-Legacy-OutOfCatalog", "Phase Sequence": "1", IsWork: "0" } },
      { id: "pt-dup-zh", values: { "Group Index": "4", "Project Name": "TDK6513_标准DLMS校正", "Phase Sequence": "1", IsWork: "1" } },
    ],
    frames: [],
  };
  const catalogRecipe = { ...compilePlanToRecipe(catalogPlan, { code: "PLAN-CAT-3800", items: [] }, 70, 1), status: "Released" };
  state.routes.set(7, {
    id: 7,
    code: "QA-FP-CAT",
    revision: 1,
    status: "Released",
    model_id: 1,
    model_revision_id: 1,
    edit_version: 1,
    steps: [{
      id: 701,
      position: 1,
      flow_control: 1,
      required_for_completion: true,
      enabled: true,
      process: "PRC-09",
      name: "Functional Test",
      step_settings: { procedure: "QA", function_software: "inert" },
      recipe_version_id: catalogRecipe.id,
      recipe: structuredClone(catalogRecipe),
      stations: [{ station_id: 9, code: "BENCH-PRC-09", active: true, binding_active: true, profile_code: "PROFILE-09", profile_status: "Released" }],
    }],
  });

  state.writerMode = true;
  const writerCtx = await browser.newContext();
  const page = await writerCtx.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(`${origin}/#product-model/technics?revision=1&plan=7`);
  const draftRes = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/draft") && r.request().method() === "POST");
  await page.locator(".eng-route-option").filter({ hasText: "QA-FP-CAT" }).getByRole("button", { name: /Create route revision|Buat revisi rute/i }).click();
  const draftJson = await (await draftRes).json();
  await page.waitForFunction((id) => location.hash.includes("plan=" + id), draftJson.id);

  await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
  const postsBeforeLang = state.editPosts.length;

  // 1. Verify Command Type (3700) labels across en -> zh-CN -> id -> en without mutating CODEVALUE
  const protocolSelect = page.locator(".fun-editor select").first();
  assert.equal(await protocolSelect.inputValue(), "370001");
  const optionText = async (code) => (await protocolSelect.locator(`option[value="${code}"]`).textContent()).trim();
  assert.equal(await protocolSelect.locator("option[value^='3700']").count(), 27, "3700 catalog must expose all 27 types");
  assert.equal(await optionText("370000"), "370000 · MinistryProtocol");
  assert.equal(await optionText("370005"), "370005 · DLMS Protocol");
  assert.equal(await optionText("370031"), "370031 · ANSI");

  await page.locator("#mes-language").selectOption("zh-CN");
  assert.equal(await protocolSelect.inputValue(), "370001", "switching to zh-CN must keep CODEVALUE 370001");
  assert.equal(await optionText("370000"), "370000 · 部规约");
  assert.equal(await optionText("370002"), "370002 · 终端浙规");
  assert.equal(await optionText("370005"), "370005 · DLMS规约");
  assert.equal(await optionText("370031"), "370031 · ANSI规约");

  await page.locator("#mes-language").selectOption("id");
  assert.equal(await protocolSelect.inputValue(), "370001");
  assert.equal(await optionText("370000"), "370000 · MinistryProtocol");

  await page.locator("#mes-language").selectOption("en");
  assert.equal(await protocolSelect.inputValue(), "370001");
  assert.equal(state.editPosts.length, postsBeforeLang, "language switches must send 0 POST");

  // 2. Verify Row Parameter List Project Name (3800) datalist, duplicate-label & out-of-catalog hints, and saved-language retention
  await page.getByRole("button", { name: "Row Parameter List", exact: true }).click();
  await page.getByRole("button", { name: "Edit 1", exact: true }).click();
  const projectInput = page.getByLabel("Project Name", { exact: true });
  const listId = await projectInput.getAttribute("list");
  assert.ok(listId, "Project Name must link to 3800 datalist");
  const enOptions = await page.locator(`#${listId} option`).evaluateAll((opts) =>
    opts.map((o) => ({ value: o.getAttribute("value"), label: o.getAttribute("label") }))
  );
  assert.equal(enOptions.length, 114, "117 items with 3 English duplicate pairs yield 114 unique English options");
  assert.deepEqual(
    enOptions.find((o) => o.value === "Multi_ExportSale6736&7039A(ABNT)AdjustBYPower"),
    { value: "Multi_ExportSale6736&7039A(ABNT)AdjustBYPower", label: "38HG71, 38HG82" }
  );
  assert.equal(await projectInput.inputValue(), "Multi_ParaSetandCheck");
  await page.getByText("Catalog 3800: 3800A6", { exact: true }).waitFor();

  // Row 2: duplicate English label (38HG71, 38HG82)
  await page.getByRole("button", { name: "Edit 2", exact: true }).click();
  assert.equal(await projectInput.inputValue(), "Multi_ExportSale6736&7039A(ABNT)AdjustBYPower");
  await page.getByText("Catalog 3800: 38HG71, 38HG82 (duplicate label; source text preserved).", { exact: true }).waitFor();

  // Row 3: out-of-catalog legacy value
  await page.getByRole("button", { name: "Edit 3", exact: true }).click();
  assert.equal(await projectInput.inputValue(), "QA-Legacy-OutOfCatalog");
  await page.getByText("Outside catalog 3800; source text preserved.", { exact: true }).waitFor();

  // Row 4: saved Chinese duplicate-label value opened in English locale -> preserved verbatim & recognized in 3800
  await page.getByRole("button", { name: "Edit 4", exact: true }).click();
  assert.equal(await projectInput.inputValue(), "TDK6513_标准DLMS校正");
  await page.getByText("Catalog 3800: 38HG54, 38HG81 (duplicate label; source text preserved).", { exact: true }).waitFor();

  // Switch UI language en -> zh-CN -> en while editing row 2: datalist switches to Chinese labels, saved English value untouched
  await page.getByRole("button", { name: "Edit 2", exact: true }).click();
  await page.locator("#mes-language").selectOption("zh-CN");
  const zhInput = page.locator(".fun-editor input[list]");
  assert.equal(await zhInput.inputValue(), "Multi_ExportSale6736&7039A(ABNT)AdjustBYPower", "language switch must never rewrite saved Project Name");
  const zhListId = await zhInput.getAttribute("list");
  const zhOptions = await page.locator(`#${zhListId} option`).evaluateAll((opts) =>
    opts.map((o) => ({ value: o.getAttribute("value"), label: o.getAttribute("label") }))
  );
  assert.equal(zhOptions.length, 114, "117 items with 3 Chinese duplicate pairs yield 114 unique Chinese options");
  assert.deepEqual(
    zhOptions.find((o) => o.value === "TDK6513_标准DLMS校正"),
    { value: "TDK6513_标准DLMS校正", label: "38HG54, 38HG81" }
  );
  await page.locator("#mes-language").selectOption("en");
  assert.equal(await projectInput.inputValue(), "Multi_ExportSale6736&7039A(ABNT)AdjustBYPower");
  assert.equal(state.editPosts.length, postsBeforeLang, "browsing 3800 lookup and switching language must send 0 POST");

  // Edit row 1 to another 3800 catalog value (3800AB), save, verify exact payload & readback in brand-new client session
  await page.getByRole("button", { name: "Edit 1", exact: true }).click();
  await projectInput.fill("多表位_秒脉冲测试");
  await page.getByText("Catalog 3800: 3800AB", { exact: true }).waitFor();
  const saveRes = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/edit") && r.request().method() === "POST");
  const postCatSaveRead = page.waitForResponse((r) => r.url().endsWith(`/api/v1/engineering/routes/${draftJson.id}`) && r.request().method() === "GET");
  await page.getByRole("button", { name: "Save Function Plan", exact: true }).click();
  assert.equal((await saveRes).status(), 200);
  await postCatSaveRead;
  await page.getByRole("status").filter({ hasText: /Function Plan saved|Function Plan tersimpan/i }).waitFor();
  const savedPlan = state.editPosts.at(-1).payload.plan;
  assert.equal(savedPlan.protocol, "370001", "saved protocol must remain CODEVALUE");
  assert.deepEqual(
    savedPlan.points.map((pt) => pt.values["Project Name"]),
    [
      "多表位_秒脉冲测试",
      "Multi_ExportSale6736&7039A(ABNT)AdjustBYPower",
      "QA-Legacy-OutOfCatalog",
      "TDK6513_标准DLMS校正",
    ]
  );

  // Read back in a brand-new read-only browser session
  state.writerMode = false;
  const readerCtx = await browser.newContext();
  const readerPage = await readerCtx.newPage();
  readerPage.setDefaultTimeout(8000);
  readerPage.on("pageerror", (e) => errors.push(e.message));
  await readerPage.goto(`${origin}/#product-model/technics?revision=1&plan=${draftJson.id}`);
  await readerPage.getByRole("button", { name: "View Function Plan details", exact: true }).click();
  await readerPage.getByRole("button", { name: "Row Parameter List", exact: true }).click();
  for (const expected of [
    "多表位_秒脉冲测试",
    "Multi_ExportSale6736&7039A(ABNT)AdjustBYPower",
    "QA-Legacy-OutOfCatalog",
    "TDK6513_标准DLMS校正",
  ]) {
    await readerPage.getByRole("cell", { name: expected, exact: true }).waitFor();
  }
  // Open row 2 in read-only view: no datalist attached, provenance hint still shown
  await readerPage.getByRole("button", { name: "View 2", exact: true }).click();
  assert.equal(await readerPage.getByLabel("Project Name", { exact: true }).getAttribute("list"), null);
  await readerPage.getByText("Catalog 3800: 38HG71, 38HG82 (duplicate label; source text preserved).", { exact: true }).waitFor();
  await readerCtx.close();

  // Verify Copy ("Copy to draft") preserves all 4 Project Name texts verbatim across routes (isolated destination draft)
  state.writerMode = true;
  const copyTargetRes = await writerCtx.request.post(`${origin}/api/v1/engineering/routes/draft`, { data: { base: 2 } });
  assert.equal(copyTargetRes.status(), 200);
  const copyTargetId = (await copyTargetRes.json()).id;
  const copyTargetGet = page.waitForResponse((r) => r.url().endsWith(`/api/v1/engineering/routes/${copyTargetId}`) && r.request().method() === "GET");
  await page.goto(`${origin}/#product-model/technics?revision=1&plan=${copyTargetId}`);
  await copyTargetGet;
  await page.getByRole("button", { name: "Edit Function Plan", exact: true }).click();
  const copySelect = page.getByLabel(/Copy Function Plan settings|Salin isi Function Plan/i);
  await copySelect.locator("option").filter({ hasText: "QA-FP-CAT · R1" }).first().waitFor({ state: "attached" });
  const copyVal = await copySelect.locator("option").filter({ hasText: "QA-FP-CAT · R1" }).first().getAttribute("value");
  await copySelect.selectOption(copyVal);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Copy to draft", exact: true }).click();
  await page.getByRole("button", { name: "Row Parameter List", exact: true }).click();
  for (const expected of [
    "Multi_ParaSetandCheck",
    "Multi_ExportSale6736&7039A(ABNT)AdjustBYPower",
    "QA-Legacy-OutOfCatalog",
    "TDK6513_标准DLMS校正",
  ]) {
    await page.getByRole("cell", { name: expected, exact: true }).waitFor();
  }
  await writerCtx.close();
  assert.deepEqual(errors, []);
  console.log("PASS 3700 zh-CN/en/id Command Type labels + 3800 Project Name lookup, duplicate labels, out-of-catalog & saved language retention on edit, save, readback, and copy");
}

async function testExecutionMetadataAndItemIdentity() {
  // Synthetic isolated fixture verifying IEC + DLMS recipe-bound execution_profile,
  // MES ID vs source ID, item position/dependencies, explicit test_item_id links (never
  // inferred from matching GROUPINDEX), r1 vs different station/comparison profiles,
  // and legacy revisions without execution metadata — strictly zero mutations.
  const routeSaved = {
    id: 41, code: "QA-EXEC-R1", revision: 1, status: "Released", model_revision_id: 1, edit_version: 1,
    steps: [
      {
        id: 4101, position: 1, process: "PRC-09", name: "FCT IEC", flow_control: 1, required_for_completion: true, enabled: true,
        step_settings: { procedure: "IEC FCT" }, recipe_version_id: 5101,
        stations: [{ code: "BENCH-PRC-09", active: true, binding_active: true, station_active: true, station_id: 9, operation_profile_id: 999, profile_code: "QA-FCT-LIVE-R9", profile_status: "Released" }],
        recipe: {
          id: 5101, code: "QA-FUNC-FCT", revision: 1, status: "Released",
          parameters: {
            rule_type: "370001",
            execution_profile: { executor: "inert-replay", executor_version: "fixture-1", adapter: "fixture-iec-v1", profile_id: 701, profile_revision: 1, driver_id: 801, driver_version: "fixture-1" },
            function_plan: { id: "plan-iec-r1", name: "Synthetic FCT IEC", english: "Synthetic FCT IEC", protocol: "370001", commands: [{ id: "q1", values: { ID: "q1", CMDGROUP: "0", GROUPINDEX: "0", "Execution Order": "0", "Command ID": "QA-0", "Execution Way": "Run", "Write Data": "00042", "Wait Time": "0" } }], points: [], frames: [] },
          },
          items: [{ id: 101, position: 1, code: "QA-REPLY", label: "Synthetic exact response", required: true, trigger_mode: "SEQUENTIAL", depends_on_item_id: null, expected: { text: "00042", source_id: "PIMS-ITEM-101" }, points: [] }],
          commands: [{ id: 5001, position: 1, command_code: "QA-0", delay_ms: 0, test_item_id: null, request_template: { row_id: "q1", source_id: "q1", cmdgroup: 0, group_index: 0, source_order: 0, rule_type: "370001", protocol: "370001", execution_way: "Run", write_data: "00042", wait_time: "0", wait_time_unit: null }, response_schema: {} }],
          legacy_provenance: { source_plan_id: "plan-iec-r1", source_structure: "plan", source_item_count: 1, source_command_count: 1 },
        },
      },
      {
        id: 4102, position: 2, process: "PRC-10", name: "Calibration DLMS", flow_control: 1, required_for_completion: true, enabled: true,
        step_settings: { procedure: "DLMS Calibration" }, recipe_version_id: 5102,
        stations: [{ code: "BENCH-PRC-15", active: true, binding_active: true, station_active: true, station_id: 15, operation_profile_id: 998, profile_code: "QA-CAL-LIVE-R9", profile_status: "Released" }],
        recipe: {
          id: 5102, code: "QA-FUNC-CALIBRATION", revision: 1, status: "Released",
          parameters: {
            rule_type: "370018",
            execution_profile: { executor: "inert-replay", executor_version: "fixture-1", adapter: "fixture-dlms-e-encrypted-v1", profile_id: 702, profile_revision: 1, driver_id: 802, driver_version: "fixture-1" },
            function_plan: {
              id: "plan-dlms-r1", name: "Synthetic Calibration DLMS", english: "Synthetic Calibration DLMS", protocol: "370018",
              commands: [
                { id: "411315", values: { ID: "411315", CMDGROUP: "0", GROUPINDEX: "3", "Execution Order": "3", "Command ID": "QA-3", "Execution Way": "Run", "Write Data": "00042", "Wait Time": "0" } },
                { id: "411317", values: { ID: "411317", CMDGROUP: "0", GROUPINDEX: "5", "Execution Order": "5", "Command ID": "QA-5", "Execution Way": "Write", "Write Data": "00042", "Wait Time": "0" } },
                { id: "411316", values: { ID: "411316", CMDGROUP: "0", GROUPINDEX: "10", "Execution Order": "10", "Command ID": "QA-10", "Execution Way": "Check", "Write Data": "00042", "Wait Time": "0" } },
              ], points: [], frames: [],
            },
          },
          items: [
            { id: 201, position: 5, code: "QA-REPLY", label: "Synthetic exact response", required: true, trigger_mode: "SEQUENTIAL", depends_on_item_id: null, expected: { text: "00042" }, points: [] },
            { id: 202, position: 10, code: "QA-REFERENCE", label: "Synthetic signed error", required: true, trigger_mode: "AFTER_ITEM_OK", depends_on_item_id: 201, source_id: "SRC-CAL-10", expected: {}, points: [{ id: 901, point_code: "QA-ERR", unit: "%", lower_limit: -1, upper_limit: 1, sample_count: 1, conditions: {} }] },
          ],
          commands: [
            { id: 6001, position: 1, command_code: "QA-3", delay_ms: 0, test_item_id: null, request_template: { row_id: "411315", source_id: "411315", cmdgroup: 0, group_index: 3, source_order: 3, rule_type: "370018", protocol: "370018", execution_way: "Run", write_data: "00042", wait_time: "0", wait_time_unit: null }, response_schema: {} },
            { id: 6002, position: 2, command_code: "QA-5", delay_ms: 0, test_item_id: null, request_template: { row_id: "411317", source_id: "411317", cmdgroup: 0, group_index: 5, source_order: 5, rule_type: "370018", protocol: "370018", execution_way: "Write", write_data: "00042", wait_time: "0", wait_time_unit: null }, response_schema: {} },
            { id: 6003, position: 3, command_code: "QA-10", delay_ms: 0, test_item_id: 202, request_template: { row_id: "411316", source_id: "411316", cmdgroup: 0, group_index: 10, source_order: 10, rule_type: "370018", protocol: "370018", execution_way: "Check", write_data: "00042", wait_time: "0", wait_time_unit: null }, response_schema: {} },
          ],
          legacy_provenance: { source_plan_id: "plan-dlms-r1", source_structure: "plan", source_item_count: 2, source_command_count: 3 },
        },
      },
    ],
  };
  const routeCompare = {
    id: 42, code: "QA-EXEC-CMP", revision: 2, status: "Released", model_revision_id: 1, edit_version: 2,
    steps: [{
      id: 4201, position: 1, process: "PRC-09", name: "FCT IEC", flow_control: 1, required_for_completion: true, enabled: true,
      step_settings: { procedure: "IEC FCT v2" }, recipe_version_id: 5201, stations: [{ code: "BENCH-PRC-09", active: true }],
      recipe: { id: 5201, code: "QA-FUNC-FCT", revision: 2, status: "Released", parameters: { rule_type: "370001", execution_profile: { executor: "inert-replay", executor_version: "fixture-2", adapter: "fixture-iec-v1", profile_id: 799, profile_revision: 2, driver_id: 899, driver_version: "fixture-2" } }, items: [], commands: [] },
    }],
  };
  const routeLegacy = {
    id: 43, code: "QA-LEGACY-NOMETA", revision: 1, status: "Released", model_revision_id: 1, edit_version: 1,
    steps: [{
      id: 4301, position: 1, process: "PRC-09", name: "Legacy Step", flow_control: 1, required_for_completion: true, enabled: true,
      step_settings: {}, recipe_version_id: 5301, stations: [{ code: "BENCH-PRC-09", active: true }],
      recipe: { id: 5301, code: "LEGACY-REC", revision: 1, status: "Released", parameters: {}, items: [{ id: 301, code: "LEGACY-ITEM", label: "Legacy check", expected: {}, points: [] }], commands: [{ id: 7001, position: 1, command_code: "LEG-1", test_item_id: null, request_template: { execution_way: "Run", write_data: "" } }] },
    }],
  };
  const routesById = new Map([[41, routeSaved], [42, routeCompare], [43, routeLegacy]]);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  const mutations = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    if (req.method() !== "GET") {
      mutations.push(req.method() + " " + p);
      return route.fulfill({ status: 405, json: { error: "Unexpected mutation" } });
    }
    if (p === "/api/v1/database-status") return route.fulfill({ json: { connected: true, schema: "mes", demo: true } });
    if (p === "/api/v1/session/permissions") return route.fulfill({ json: [] });
    if (p === "/api/v1/engineering/station-options") {
      return route.fulfill({ json: { stations: [{ id: 9, code: "BENCH-PRC-09", name: "Bench 9" }, { id: 15, code: "BENCH-PRC-15", name: "Bench 15" }], profiles: [{ id: 999, code: "QA-FCT-LIVE-R9", revision: 9, operation_mode: "MANUAL", station_id: 9 }, { id: 998, code: "QA-CAL-LIVE-R9", revision: 9, operation_mode: "MANUAL", station_id: 15 }] } });
    }
    if (p === "/api/v1/engineering/product-families/ELECTRICITY_METER") return route.fulfill({ json: { code: "ELECTRICITY_METER", name: "Meter Listrik", version: 1, fields: [] } });
    if (p === "/api/v1/engineering/product-categories") return route.fulfill({ json: [] });
    if (p === "/api/v1/engineering/meters/1") {
      return route.fulfill({ json: { id: 1, code: "HXE300CTPT-SYN", name: "Synthetic CTPT", revision: 1, status: "Released", spec: {}, bom: [], routes: [{ id: 41, code: "QA-EXEC-R1", revision: 1, status: "Released", model_id: 1 }, { id: 42, code: "QA-EXEC-CMP", revision: 2, status: "Released", model_id: 1 }, { id: 43, code: "QA-LEGACY-NOMETA", revision: 1, status: "Released", model_id: 1 }] } });
    }
    if (p.startsWith("/api/v1/engineering/routes/")) {
      const detail = routesById.get(Number(p.split("/").pop()));
      return detail ? route.fulfill({ json: detail }) : route.fulfill({ status: 404, json: { error: "Not found" } });
    }
    if (p === "/api/v1/planning/work-orders/wo-41") {
      return route.fulfill({ json: { id: "wo-41", order_no: "WO-EXEC-R1", status: "Released", model_revision_id: 1, route_version_id: 41, model: { code: "HXE300CTPT-SYN", name: "Synthetic CTPT" }, route: { code: "QA-EXEC-R1", revision: 1 } } });
    }
    if (p === "/api/v1/planning/work-orders/wo-43") {
      return route.fulfill({ json: { id: "wo-43", order_no: "WO-LEGACY-NOMETA", status: "Released", model_revision_id: 1, route_version_id: 43, model: { code: "HXE300CTPT-SYN", name: "Synthetic CTPT" }, route: { code: "QA-LEGACY-NOMETA", revision: 1 } } });
    }
    if (p === "/api/v1/registers/orders") {
      const wo = url.searchParams.get("wo");
      if (wo === "WO-EXEC-R1") return route.fulfill({ json: { headers: ["Work order", "Model meter", "Target", "Status", "Tanggal target selesai", "Kode PLN"], total: 1, items: [{ id: "wo-41", model_revision: 1, cells: ["WO-EXEC-R1", "HXE300CTPT-SYN", 6, "Released", "2027-01-01", ""] }] } });
      if (wo === "WO-LEGACY-NOMETA") return route.fulfill({ json: { headers: ["Work order", "Model meter", "Target", "Status", "Tanggal target selesai", "Kode PLN"], total: 1, items: [{ id: "wo-43", model_revision: 1, cells: ["WO-LEGACY-NOMETA", "HXE300CTPT-SYN", 1, "Released", "2027-01-01", ""] }] } });
      return route.fulfill({ json: { headers: ["Work order"], total: 0, items: [] } });
    }
    if (p === "/api/v1/registers/wo-routes") {
      const wo = url.searchParams.get("wo");
      if (wo === "WO-EXEC-R1") return route.fulfill({ json: { headers: ["Work order", "Rute", "Urutan", "Kode proses", "Flow Control", "Revisi rute", "Resep uji"], total: 2, items: [{ id: "wo-41/1", cells: ["WO-EXEC-R1", "QA-EXEC-R1", 1, "PRC-09", 1, 1, "QA-FUNC-FCT · 1"] }] } });
      if (wo === "WO-LEGACY-NOMETA") return route.fulfill({ json: { headers: ["Work order", "Rute", "Urutan", "Kode proses", "Flow Control", "Revisi rute", "Resep uji"], total: 1, items: [{ id: "wo-43/1", cells: ["WO-LEGACY-NOMETA", "QA-LEGACY-NOMETA", 1, "PRC-09", 1, 1, "LEGACY-REC · 1"] }] } });
      return route.fulfill({ json: { headers: ["Work order"], total: 0, items: [] } });
    }
    if (p === "/api/v1/engineering/meter-specification") return route.fulfill({ json: { id: 1, code: "HXE300CTPT-SYN", name: "Synthetic CTPT", revision: 1, status: "Released", spec: {} } });
    if (p.includes("/registers/")) return route.fulfill({ json: { headers: ["ID"], total: 0, items: [] } });
    return route.fulfill({ json: {} });
  });
  await page.goto(origin + "/#product-model/technics?revision=1&plan=41&step=4101", { waitUntil: "domcontentloaded" });
  const engStep = page.locator(".eng-read-step");
  await engStep.waitFor();
  const iecText = await engStep.locator("[data-execution-profile=\"bound\"]").innerText();
  for (const token of ["inert-replay", "fixture-1", "fixture-iec-v1", "701", "801"]) assert.ok(iecText.includes(token), "IEC missing " + token + ": " + iecText);
  assert.ok(!iecText.includes("999") && !iecText.includes("QA-FCT-LIVE-R9") && !iecText.includes("fixture-2"), "IEC borrowed station/comparison profile: " + iecText);
  await engStep.locator("details.eng-test-item summary").click();
  const item101Text = await engStep.locator("[data-item-identity=\"101\"]").innerText();
  assert.ok(item101Text.includes("#101") && item101Text.includes("PIMS-ITEM-101") && item101Text.includes("1"), "Item #101 mismatch: " + item101Text);
  await page.locator(".engineering-route nav button").filter({ hasText: "Calibration DLMS" }).click();
  await engStep.locator("[data-execution-profile=\"bound\"]").filter({ hasText: "fixture-dlms-e-encrypted-v1" }).waitFor();
  const dlmsText = await engStep.locator("[data-execution-profile=\"bound\"]").innerText();
  for (const token of ["inert-replay", "fixture-1", "fixture-dlms-e-encrypted-v1", "702", "802"]) assert.ok(dlmsText.includes(token), "DLMS missing " + token + ": " + dlmsText);
  assert.ok(!dlmsText.includes("998") && !dlmsText.includes("QA-CAL-LIVE-R9") && !dlmsText.includes("fixture-2"), "DLMS borrowed station/comparison profile: " + dlmsText);
  const dlmsItemSummaries = engStep.locator("details.eng-test-item summary");
  await dlmsItemSummaries.nth(0).click();
  await dlmsItemSummaries.nth(1).click();
  const item201Text = await engStep.locator("[data-item-identity=\"201\"]").innerText();
  assert.ok(item201Text.includes("#201") && item201Text.includes("5") && !/ID sumber|Source ID/i.test(item201Text), "Item #201 mismatch: " + item201Text);
  const item202Text = await engStep.locator("[data-item-identity=\"202\"]").innerText();
  assert.ok(item202Text.includes("#202") && item202Text.includes("SRC-CAL-10") && item202Text.includes("10") && item202Text.includes("#201") && item202Text.includes("QA-REPLY") && item202Text.includes("AFTER_ITEM_OK"), "Item #202 mismatch: " + item202Text);
  await engStep.locator("details summary").filter({ hasText: /Parameter List/i }).click();
  const dlmsCmdRows = await engStep.locator(".eng-cmd-table tbody tr").evaluateAll((trs) => trs.map((tr) => Array.from(tr.children).map((td) => td.textContent.trim())));
  assert.deepEqual(dlmsCmdRows.map((r) => [r[0], r[1], r[2], r[3], r[4], r[11], r[12]]), [
    ["1", "411315", "0", "3", "QA-3", "#6001", "—"],
    ["2", "411317", "0", "5", "QA-5", "#6002", "—"],
    ["3", "411316", "0", "10", "QA-10", "#6003", "#202 · QA-REFERENCE"],
  ]);
  const woRoute41 = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/41") && r.request().method() === "GET");
  await page.goto(origin + "/#engineering/work-orders/technics?wo=WO-EXEC-R1", { waitUntil: "domcontentloaded" });
  await woRoute41;
  const savedCard = page.locator(".eng-route-saved");
  await savedCard.waitFor();
  const savedExecBoxes = savedCard.locator("[data-execution-profile=\"bound\"]");
  await savedExecBoxes.nth(1).waitFor();
  assert.equal(await savedExecBoxes.count(), 2);
  const savedIecText = await savedExecBoxes.nth(0).innerText();
  const savedDlmsText = await savedExecBoxes.nth(1).innerText();
  assert.ok(savedIecText.includes("fixture-iec-v1") && savedIecText.includes("fixture-1") && savedIecText.includes("701") && savedIecText.includes("801"));
  assert.ok(savedDlmsText.includes("fixture-dlms-e-encrypted-v1") && savedDlmsText.includes("fixture-1") && savedDlmsText.includes("702") && savedDlmsText.includes("802"));
  const compareRoute42 = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/42") && r.request().method() === "GET");
  await page.locator(".eng-order-compare-field select").selectOption("42");
  await compareRoute42;
  const compareCard = page.locator(".eng-route-compare");
  await compareCard.locator("[data-execution-profile=\"bound\"]").waitFor();
  const compareText = await compareCard.locator("[data-execution-profile=\"bound\"]").innerText();
  assert.ok(compareText.includes("fixture-2") && compareText.includes("799") && compareText.includes("899"), "Compare r2 mismatch: " + compareText);
  const savedTextAfterCompare = await savedCard.innerText();
  assert.ok(!savedTextAfterCompare.includes("fixture-2") && !savedTextAfterCompare.includes("799") && !savedTextAfterCompare.includes("899"), "Saved WO borrowed compare profile");
  const woDlmsRow = savedCard.locator("tr").filter({ hasText: "PRC-10" }).first();
  await woDlmsRow.locator(".eng-order-recipe-details summary").filter({ hasText: /2 item uji|2 test items/i }).click();
  const woItem202 = await woDlmsRow.locator("[data-item-identity=\"202\"]").innerText();
  assert.ok(woItem202.includes("#202") && woItem202.includes("SRC-CAL-10") && woItem202.includes("#201") && woItem202.includes("AFTER_ITEM_OK"));
  await woDlmsRow.locator(".eng-order-recipe-details summary").filter({ hasText: /Parameter List/i }).click();
  const woDlmsCmds = await woDlmsRow.locator(".eng-cmd-table tbody tr").evaluateAll((trs) => trs.map((tr) => Array.from(tr.children).map((td) => td.textContent.trim())));
  assert.deepEqual(woDlmsCmds.map((r) => [r[0], r[1], r[3], r[11], r[12]]), [
    ["1", "411315", "3", "#6001", "—"],
    ["2", "411317", "5", "#6002", "—"],
    ["3", "411316", "10", "#6003", "#202 · QA-REFERENCE"],
  ]);
  await page.setViewportSize({ width: 375, height: 812 });
  const layout375 = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth - window.innerWidth, culprits: [...document.querySelectorAll("*")].filter(el => el.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 8).map(el => el.tagName + "." + el.className + " r=" + Math.round(el.getBoundingClientRect().right)) }));
  assert.ok(layout375.overflow <= 1, "Horizontal overflow at 375px: " + layout375.overflow + " " + JSON.stringify(layout375.culprits));
  await page.setViewportSize({ width: 1440, height: 900 });
  const legacyEngRoute43 = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/43") && r.request().method() === "GET");
  await page.goto(origin + "/#product-model/technics?revision=1&plan=43", { waitUntil: "domcontentloaded" });
  await legacyEngRoute43;
  await page.locator(".eng-read-step").first().waitFor();
  assert.equal(await page.locator("[data-execution-profile=\"bound\"]").count(), 0);
  await page.locator(".eng-read-step details.eng-test-item summary").click();
  const legacyEngItem = await page.locator("[data-item-identity=\"301\"]").innerText();
  assert.ok(legacyEngItem.includes("#301") && !/ID sumber|Source ID|Posisi item|Item position|Bergantung pada|Depends on|Mode pemicu|Trigger mode/i.test(legacyEngItem), "Legacy item fabricated fields: " + legacyEngItem);
  await page.locator(".eng-read-step details summary").filter({ hasText: /Parameter List/i }).click();
  const legacyEngCmd = await page.locator(".eng-cmd-table tbody tr").first().evaluate((tr) => Array.from(tr.children).map((td) => td.textContent.trim()));
  assert.deepEqual([legacyEngCmd[0], legacyEngCmd[1], legacyEngCmd[4], legacyEngCmd[11], legacyEngCmd[12]], ["1", "—", "LEG-1", "#7001", "—"]);
  const legacyWoRoute43 = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/43") && r.request().method() === "GET");
  await page.goto(origin + "/#engineering/work-orders/technics?wo=WO-LEGACY-NOMETA", { waitUntil: "domcontentloaded" });
  await legacyWoRoute43;
  await page.locator(".eng-route-saved").waitFor();
  assert.equal(await page.locator("[data-execution-profile=\"bound\"]").count(), 0);
  await page.locator(".eng-route-saved .eng-order-recipe-details summary").filter({ hasText: /1 item uji|1 test item/i }).click();
  const legacyWoItem = await page.locator("[data-item-identity=\"301\"]").innerText();
  assert.ok(legacyWoItem.includes("#301") && !/ID sumber|Source ID|Posisi item|Item position|Bergantung pada|Depends on/i.test(legacyWoItem));
  assert.deepEqual(mutations, []);
  assert.deepEqual(errors, []);
  await ctx.close();
  console.log("PASS execution_profile (IEC/DLMS, r1 vs comparison/live station), item MES/source ID + position/dependency, explicit command test_item_id only, and legacy revision without metadata (0 mutations)");
}
try {
  if (process.argv.includes("--recovery-focus")) {
    resetFixtureState();
    const { testRecoveryFocus } = await import("./function-plan-recovery-focus.mjs");
    await testRecoveryFocus(browser,origin);
  } else {
    resetFixtureState();
    await testOfficialEditor();
    resetFixtureState();
    await testCommandOnlyWithEvaluatorAndSourceIdentity();
    resetFixtureState();
    await testCatalog3700And3800LookupAndLocale();
    resetFixtureState();
    await testExecutionMetadataAndItemIdentity();
  }
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
