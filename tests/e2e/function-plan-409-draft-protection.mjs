// Build apps/portal first (or set MES_PORTAL_DIST), then run from MES:
// node tests/e2e/function-plan-409-draft-protection.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const assets = process.env.MES_PORTAL_DIST
  ? pathToFileURL(resolve(process.env.MES_PORTAL_DIST) + sep)
  : new URL("../../apps/portal/dist/", import.meta.url);
const browserCache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(browserCache)) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = browserCache;
}

function makePlan(id, name, writeData) {
  return {
    id,
    name,
    english: name,
    protocol: "370001",
    commands: [
      {
        id: "90000",
        values: {
          CMDGROUP: "0",
          "Execution Order": "0",
          "Wait Time": "0025",
          "Command ID": "QA-0",
          "Command title": "Step 0",
          "Execution Way": "Check",
          "Write Data": writeData,
        },
      },
    ],
    points: [],
    frames: [],
  };
}

function makeRecipe(id, code, revision, plan) {
  return {
    id,
    code,
    revision,
    status: "Draft",
    items: [
      {
        id: id * 100 + 1,
        position: 1,
        required: false,
        code: "MES-SOURCE-MARKER",
        label: "Source plan record",
        expected: { origin: "MES", role: "provenance_only" },
        points: [],
      },
    ],
    commands: plan.commands.map((row, idx) => ({
      id: id * 1000 + idx + 1,
      position: idx + 1,
      command_code: row.values["Command ID"],
      delay_ms: 0,
      test_item_id: null,
      request_template: {
        row_id: row.id,
        cmdgroup: Number(row.values.CMDGROUP),
        source_order: Number(row.values["Execution Order"]),
        rule_type: plan.protocol,
        protocol: plan.protocol,
        execution_way: row.values["Execution Way"],
        command_title: row.values["Command title"],
        write_data: row.values["Write Data"],
        wait_time: row.values["Wait Time"],
        wait_time_unit: null,
      },
      response_schema: {},
    })),
    parameters: { function_plan: structuredClone(plan), rule_type: plan.protocol },
    legacy_provenance: {
      source_plan_id: plan.id,
      source_structure: "command_only",
      source_item_count: 0,
      source_command_count: plan.commands.length,
    },
  };
}

function makeRoute(id, code, writeData) {
  const plan = makePlan(`plan-${id}`, `${code} Plan`, writeData);
  const recipe = makeRecipe(id * 10, `PLAN-${id}`, 1, plan);
  return {
    id,
    code,
    revision: 3,
    status: "Draft",
    model_id: 1,
    model_revision_id: 1,
    edit_version: 1,
    steps: [
      {
        id: id * 100 + 1,
        position: 1,
        flow_control: 1,
        required_for_completion: true,
        enabled: true,
        process: "PRC-09",
        name: "Functional Test",
        step_settings: { procedure: "QA", function_software: "inert" },
        recipe_version_id: recipe.id,
        recipe,
        stations: [
          {
            station_id: 9,
            code: "BENCH-PRC-09",
            active: true,
            binding_active: true,
            profile_code: "PROFILE-09",
            profile_status: "Released",
          },
        ],
      },
      {
        id: id * 100 + 2,
        position: 2,
        flow_control: 1,
        required_for_completion: false,
        enabled: true,
        process: "PRC-01",
        name: "Visual Check",
        step_settings: { procedure: "QA", function_software: "" },
        recipe_version_id: null,
        recipe: null,
        stations: [],
      },
    ],
  };
}

const state = {
  nextRecipeId: 300,
  editPosts: [],
  routes: new Map(),
};

function resetRoutes() {
  state.editPosts = [];
  state.routes.set(10, makeRoute(10, "QA-FP-10", "BASE-V1"));
  state.routes.set(11, makeRoute(11, "QA-FP-11", "ROUTE-11-BASE"));
}
resetRoutes();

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
      id: r.id,
      code: r.code,
      revision: r.revision,
      status: r.status,
      model_id: r.model_id,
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
    return json(["engineering.create", "engineering.edit", "engineering.delete", "engineering.release"]);
  }
  if (p === "/api/v1/engineering/meters/1") return json(modelPayload());
  if (p === "/api/v1/engineering/station-options") {
    return json({
      stations: [
        { id: 9, code: "BENCH-PRC-09", name: "Bench 09" },
        { id: 10, code: "BENCH-PRC-10", name: "Bench 10" },
      ],
      profiles: [
        { id: 1, station_id: 9, code: "PROFILE-09", revision: 1, operation_mode: "MANUAL" },
        { id: 2, station_id: 10, code: "PROFILE-10", revision: 1, operation_mode: "MANUAL" },
      ],
    });
  }
  if (p === "/api/v1/registers/processes") {
    return json({
      headers: ["Kode proses", "Nama proses"],
      total: 1,
      items: [{ id: "99", cells: ["PRC-99", "Extra Process"] }],
    });
  }
  const routeMatch = p.match(/^\/api\/v1\/engineering\/routes\/(\d+)$/);
  if (routeMatch) {
    const r = state.routes.get(Number(routeMatch[1]));
    return r ? json(r) : json({ error: "Not found" }, 404);
  }
  if (p === "/api/v1/engineering/routes/edit" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body);
    state.editPosts.push({ key: req.headers["idempotency-key"], payload });
    const r = state.routes.get(Number(payload.route));
    if (!r || r.status !== "Draft" || r.edit_version !== payload.version) {
      return json({ error: "ROUTE_VERSION_CONFLICT" }, 409);
    }
    if (payload.action === "function_plan") {
      const step = r.steps.find((s) => s.id === Number(payload.step));
      if (!step) return json({ error: "Not found" }, 404);
      const nextRecipeId = state.nextRecipeId++;
      const nextRev = (step.recipe?.revision ?? 0) + 1;
      step.recipe = makeRecipe(nextRecipeId, step.recipe.code, nextRev, payload.plan);
      step.recipe_version_id = nextRecipeId;
      r.edit_version += 1;
      return json({ id: r.id, step: step.id, recipe_id: nextRecipeId, edit_version: r.edit_version });
    }
    if (payload.action === "unbind") {
      const step = r.steps.find((s) => s.id === Number(payload.step));
      if (!step) return json({ error: "Not found" }, 404);
      step.stations = step.stations.filter((st) => st.station_id !== Number(payload.station));
      r.edit_version += 1;
      return json({ id: r.id, edit_version: r.edit_version });
    }
    return json({ error: "Unexpected action" }, 400);
  }
  if (p.startsWith("/api/")) return json({ headers: [], total: 0, items: [] });
  const asset = { "/": "index.html", "/portal.js": "portal.js", "/portal.css": "portal.css" }[p];
  if (!asset) {
    res.writeHead(404);
    return res.end();
  }
  const bytes = await readFile(new URL(asset, assets));
  res.setHeader(
    "Content-Type",
    asset.endsWith(".js") ? "text/javascript" : asset.endsWith(".css") ? "text/css" : "text/html",
  );
  res.end(bytes);
});

async function holdRequest(page, url, fulfiller) {
  let reached;
  let resume;
  let finished;
  const pending = new Promise((r) => { reached = r; });
  const gate = new Promise((r) => { resume = r; });
  const done = new Promise((r) => { finished = r; });
  await page.route(
    url,
    async (route) => {
      reached();
      await gate;
      try {
        if (fulfiller) await fulfiller(route);
        else await route.continue();
      } finally {
        finished();
      }
    },
    { times: 1 },
  );
  return { pending, resume, release: async () => { resume(); await done; } };
}

const render = (page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const activeEl = (page) =>
  page.evaluate(() => ({
    tag: document.activeElement?.tagName ?? null,
    role: document.activeElement?.getAttribute("role") ?? null,
    text: (document.activeElement?.textContent ?? "").trim().slice(0, 80),
  }));

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium } = await import("playwright");
const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });
const detail10 = `${origin}/api/v1/engineering/routes/10`;
const detail11 = `${origin}/api/v1/engineering/routes/11`;
const editUrl = `${origin}/api/v1/engineering/routes/edit`;
const failures = [];

async function competingEdit(page, value) {
  const snap = await (await page.request.get(detail10)).json();
  const step = snap.steps[0];
  const plan = structuredClone(step.recipe.parameters.function_plan);
  plan.commands.find((row) => row.id === "90000").values["Write Data"] = value;
  const res = await page.request.post(editUrl, {
    headers: { "Idempotency-Key": crypto.randomUUID() },
    data: { route: 10, step: step.id, version: snap.edit_version, action: "function_plan", plan },
  });
  assert.equal(res.status(), 200);
}

async function openDraftEditor(page, writeValue) {
  await page.goto("about:blank");
  await page.goto(`${origin}/#product-model/technics?revision=1&plan=10`);
  await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
  const form = page.getByRole("form", { name: "Function Plan", exact: true });
  await form.getByRole("button", { name: "Parameter List", exact: true }).click();
  await form.getByRole("button", { name: /Edit 1|Ubah 1/i }).first().click();
  const input = form.getByLabel("Write Data", { exact: true });
  await input.fill(writeValue);
  const save = form.locator('button.primary[type="submit"]');
  const review = form.locator('> div.alert[role="alert"]');
  return { form, input, save, review };
}

async function runCase(name, fn) {
  resetRoutes();
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  try {
    await fn(page);
    assert.deepEqual(pageErrors, [], "unexpected page errors");
    console.log("PASS", name);
  } catch (err) {
    console.error("FAIL", name, "-", err.message);
    failures.push(`${name}: ${err.message}`);
  } finally {
    await page.close();
  }
}

try {
  // 1. P2: Active 409 review protects LOCAL-UNSAVED against station unbind & route/step mutations + keyboard Use my draft + explicit Save
  await runCase("P2: 409 review blocks station unbind & route mutations, preserves LOCAL-UNSAVED, Use my draft + explicit Save", async (page) => {
    const { form, input, save, review } = await openDraftEditor(page, "LOCAL-UNSAVED");
    await competingEdit(page, "SERVER-V2");

    const conflictPost = page.waitForResponse((r) => r.url() === editUrl && r.status() === 409);
    await save.focus();
    await page.keyboard.press("Enter");
    await conflictPost;
    await review.getByText("SERVER-V2", { exact: true }).waitFor();

    const postsAfter409 = state.editPosts.length;
    const unbind = page.locator('button[data-unbind-station="9"]');
    const saveStep = page.getByRole("button", { name: /Save step|Simpan langkah/i });
    const removeStep = page.getByRole("button", { name: /Remove step|Keluarkan langkah/i });
    const otherStepBtn = page.locator('nav[aria-label="Process sequence"], nav[aria-label="Urutan proses"]').getByRole("button", { name: /Visual Check/i });
    const releaseBtn = page.getByRole("button", { name: /Release route revision|Rilis revisi rute/i });

    assert.equal(await unbind.isDisabled(), true, "Unbind station must be disabled during active 409 review");
    assert.equal(await saveStep.isDisabled(), true, "Save step must be disabled during active 409 review");
    assert.equal(await removeStep.isDisabled(), true, "Remove step must be disabled during active 409 review");
    assert.equal(await otherStepBtn.isDisabled(), true, "Switching to another step on same route must be disabled during active 409 review");
    assert.equal(await releaseBtn.isDisabled(), true, "Route release must be disabled during active 409 review");
    assert.equal(await save.isDisabled(), true, "Save Function Plan stays disabled during review");

    // Attempt clicking unbind (force=true cannot trigger disabled button) -> zero POST, review & LOCAL-UNSAVED intact
    await unbind.click({ force: true });
    await render(page);
    assert.equal(state.editPosts.length, postsAfter409, "Zero POST when attempting unbind during 409 review");
    assert.ok(await review.isVisible(), "409 review alert stays mounted");
    assert.equal(await input.inputValue(), "LOCAL-UNSAVED", "LOCAL-UNSAVED draft preserved");

    // Keyboard: choose Use my draft -> no auto POST, focus moves to Save Function Plan, unbind unlocks, explicit Save writes v2 -> v3
    const keepBtn = review.getByRole("button", { name: /Use my draft|Gunakan draf saya/i });
    await keepBtn.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.matches('button[type="submit"]'));
    assert.equal(state.editPosts.length, postsAfter409, "Choosing Use my draft must send zero automatic POST");
    assert.equal(await input.inputValue(), "LOCAL-UNSAVED");
    assert.equal(await unbind.isDisabled(), false, "Unbind station re-enables after completing review");

    const explicitSave = page.waitForResponse((r) => r.url() === editUrl && r.status() === 200);
    await page.keyboard.press("Enter");
    await explicitSave;
    await form.waitFor({ state: "detached" });
    assert.equal(state.editPosts.length, postsAfter409 + 1);
    assert.equal(state.editPosts.at(-1).payload.version, 2);
    assert.equal(
      state.editPosts.at(-1).payload.plan.commands.find((c) => c.id === "90000").values["Write Data"],
      "LOCAL-UNSAVED",
    );
    assert.equal(state.routes.get(10).edit_version, 3);
  });

  // 2. P2: Use server version + explicit Save + cross-route isolation + Released & Archived protection
  await runCase("P2: Use server version + explicit Save, cross-route isolation, Released & Archived protection", async (page) => {
    // 2a. Use server version via keyboard + explicit Save
    const { form, input, save, review } = await openDraftEditor(page, "LOCAL-REPLACE");
    await competingEdit(page, "SERVER-V2");
    const c1 = page.waitForResponse((r) => r.url() === editUrl && r.status() === 409);
    await save.focus();
    await page.keyboard.press("Enter");
    await c1;
    await review.getByText("SERVER-V2", { exact: true }).waitFor();
    const beforeChoice = state.editPosts.length;
    const useServer = review.getByRole("button", { name: /Use server version|Gunakan versi server/i });
    await useServer.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.matches('button[type="submit"]'));
    assert.equal(state.editPosts.length, beforeChoice, "Choosing Use server version must send zero automatic POST");
    assert.equal(await input.inputValue(), "SERVER-V2");

    const explicitSave = page.waitForResponse((r) => r.url() === editUrl && r.status() === 200);
    await page.keyboard.press("Enter");
    await explicitSave;
    await form.waitFor({ state: "detached" });
    assert.equal(state.editPosts.at(-1).payload.version, 2);
    assert.equal(
      state.editPosts.at(-1).payload.plan.commands.find((c) => c.id === "90000").values["Write Data"],
      "SERVER-V2",
    );

    // 2b. Cross-route isolation: active 409 lock on Route 10 must NOT leak to Route 11
    await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
    await form.getByRole("button", { name: "Parameter List", exact: true }).click();
    await form.getByRole("button", { name: /Edit 1|Ubah 1/i }).first().click();
    await form.getByLabel("Write Data", { exact: true }).fill("LOCAL-ROUTE-10");
    await competingEdit(page, "SERVER-V4");
    const c2 = page.waitForResponse((r) => r.url() === editUrl && r.status() === 409);
    await save.focus();
    await page.keyboard.press("Enter");
    await c2;
    await review.getByText("SERVER-V4", { exact: true }).waitFor();
    assert.equal(await page.locator('button[data-unbind-station="9"]').isDisabled(), true);

    const load11 = page.waitForResponse(detail11);
    await page.locator('.eng-route-choice[href$="plan=11"]').click();
    await load11;
    await render(page);
    assert.equal(await page.locator('button[data-unbind-station="9"]').isDisabled(), false, "Route 11 unbind must NOT be locked by Route 10 409 review");
    assert.equal(await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).isDisabled(), false);

    // 2c. Released & Archived terminal protection during 409 review
    for (const terminal of ["Released", "Archived"]) {
      resetRoutes();
      const s = await openDraftEditor(page, "LOCAL-TERMINAL");
      const r = state.routes.get(10);
      r.edit_version += 1;
      if (terminal === "Released") r.status = "Released";
      else r.steps = [];
      const cTerm = page.waitForResponse((res) => res.url() === editUrl && res.status() === 409);
      await s.save.focus();
      await page.keyboard.press("Enter");
      await cTerm;
      await s.review.getByText(/archived|released|diarsipkan|dirilis/i).waitFor();
      assert.equal(await s.save.isDisabled(), true, `${terminal}: Save stays disabled`);
      assert.equal(await page.locator('button[data-unbind-station="9"]').isDisabled(), true, `${terminal}: Unbind stays disabled during conflict`);
      assert.equal(await s.review.getByRole("button", { name: /Use my draft|Gunakan draf saya/i }).count(), 0);
      assert.equal(await s.review.getByRole("button", { name: /Use server version|Gunakan versi server/i }).count(), 0);
    }
  });

  // 3. P3: Retry GET keyboard focus (pending focus, double Enter = 1 GET & 0 POST, recovery to alert, respect Tab move)
  await runCase("P3: 409 retry GET preserves focus while pending, deduplicates double Enter, recovers to alert, respects Tab move", async (page) => {
    const { input, save, review } = await openDraftEditor(page, "LOCAL-UNSAVED");
    const staleSnap = structuredClone(state.routes.get(10));
    await competingEdit(page, "SERVER-V2");

    const tx = [];
    page.on("request", (req) => {
      if (req.url() === detail10 || req.url() === editUrl) {
        tx.push(`${req.method()} ${new URL(req.url()).pathname}`);
      }
    });

    // Initial 409 -> GET 503
    await page.route(detail10, (route) => route.fulfill({ status: 503, json: { error: "UNAVAILABLE" } }), { times: 1 });
    const c1 = page.waitForResponse((r) => r.url() === editUrl && r.status() === 409);
    await save.focus();
    await page.keyboard.press("Enter");
    await c1;
    const retry = review.getByRole("button", { name: /^(Retry|Coba lagi)$/i });
    await retry.waitFor();
    assert.equal((await activeEl(page)).role, "alert", "initial 409 focuses conflict alert");

    // Tab once to Retry -> check aria-describedby & press Enter with held stale GET
    await page.keyboard.press("Tab");
    assert.equal(await retry.evaluate((el) => el === document.activeElement), true, "one Tab reaches Retry");
    const descId = await retry.getAttribute("aria-describedby");
    assert.ok(descId, "Retry exposes aria-describedby pointing to conflict sync message");
    assert.equal(await page.locator(`[id="${descId}"] button`).count(), 0);

    const heldStale = await holdRequest(page, detail10, (route) => route.fulfill({ json: staleSnap }));
    await page.keyboard.press("Enter");
    await heldStale.pending;
    await render(page);
    try {
      assert.equal(await retry.evaluate((el) => el === document.activeElement), true, "Retry keeps focus during held GET");
      assert.equal(await retry.getAttribute("aria-disabled"), "true", "Retry exposes aria-disabled=true while pending");
      assert.equal(await retry.getAttribute("aria-busy"), "true", "Retry exposes aria-busy=true while pending");
      // Double Enter while pending must send 0 extra GET and 0 extra POST
      await page.keyboard.press("Enter");
      await render(page);
      assert.deepEqual(tx, [
        "POST /api/v1/engineering/routes/edit",
        "GET /api/v1/engineering/routes/10",
        "GET /api/v1/engineering/routes/10",
      ]);

      await heldStale.release();
      await render(page);
      assert.equal(await retry.evaluate((el) => el === document.activeElement), true, "stale GET retains focus on Retry");
      assert.equal(await input.inputValue(), "LOCAL-UNSAVED");

      // Next Retry -> fresh GET -> focus recovers to conflict alert, and Tab reaches Use my draft inside the alert
      const freshDone = page.waitForResponse(detail10);
      await page.keyboard.press("Enter");
      await freshDone;
      await review.getByText("SERVER-V2", { exact: true }).waitFor();
      await render(page);
      assert.equal((await activeEl(page)).role, "alert", "after fresh GET from Retry, focus recovers to conflict summary");
      const keepBtn = review.getByRole("button", { name: /Use my draft|Gunakan draf saya/i });
      let reachedKeep = false;
      for (let i = 0; i < 10; i++) {
        await page.keyboard.press("Tab");
        if (await keepBtn.evaluate((el) => el === document.activeElement)) {
          reachedKeep = true;
          break;
        }
      }
      assert.ok(reachedKeep, "Tab from recovered conflict alert must reach Use my draft");
      assert.deepEqual(tx, [
        "POST /api/v1/engineering/routes/edit",
        "GET /api/v1/engineering/routes/10",
        "GET /api/v1/engineering/routes/10",
        "GET /api/v1/engineering/routes/10",
      ]);
    } finally {
      heldStale.resume();
    }

    // 3b. Operator moves focus away from Retry while fresh GET is pending -> focus move MUST be respected!
    resetRoutes();
    const s2 = await openDraftEditor(page, "LOCAL-MOVED");
    await competingEdit(page, "SERVER-V2");
    await page.route(detail10, (route) => route.fulfill({ status: 503, json: { error: "UNAVAILABLE" } }), { times: 1 });
    const c2 = page.waitForResponse((r) => r.url() === editUrl && r.status() === 409);
    await s2.save.focus();
    await page.keyboard.press("Enter");
    await c2;
    const retry2 = s2.review.getByRole("button", { name: /^(Retry|Coba lagi)$/i });
    await retry2.waitFor();
    await page.keyboard.press("Tab");
    assert.equal(await retry2.evaluate((el) => el === document.activeElement), true);

    const heldFresh = await holdRequest(page, detail10);
    await page.keyboard.press("Enter");
    await heldFresh.pending;
    try {
      const routeLink = page.locator('.eng-route-choice[aria-current="true"]');
      await routeLink.focus();
      assert.equal(await routeLink.evaluate((el) => el === document.activeElement), true);
      await heldFresh.release();
      await s2.review.getByText("SERVER-V2", { exact: true }).waitFor();
      await render(page);
      assert.equal(
        await routeLink.evaluate((el) => el === document.activeElement),
        true,
        "operator focus movement away from Retry must be respected after fresh GET",
      );
    } finally {
      heldFresh.resume();
    }
  });
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}

if (failures.length > 0) {
  console.error(`\nRED summary (${failures.length} failure(s)):\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("ALL PASS function-plan-409-draft-protection");
