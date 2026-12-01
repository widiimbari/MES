// Build apps/portal first (or set MES_PORTAL_DIST), then run from MES:
// node tests/e2e/function-plan-save-lock.mjs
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

function makeDraftRoute(id, code, revision, stepId, planName, writeData) {
  const plan = makePlan(`plan-${id}`, planName, writeData);
  const recipe = makeRecipe(id * 10, `PLAN-${id}`, 1, plan);
  return {
    id,
    code,
    revision,
    status: "Draft",
    model_id: 1,
    model_revision_id: 1,
    edit_version: 1,
    steps: [
      {
        id: stepId,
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
    ],
  };
}

const state = {
  nextRecipeId: 200,
  routes: new Map([
    [10, makeDraftRoute(10, "QA-FP-A", 2, 1001, "Route A Plan", "fixture-a")],
    [11, makeDraftRoute(11, "QA-FP-B", 2, 1101, "Route B Plan", "fixture-b")],
  ]),
};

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
    return json(["engineering.create", "engineering.edit", "engineering.release"]);
  }
  if (p === "/api/v1/engineering/meters/1") return json(modelPayload());
  if (p === "/api/v1/engineering/station-options") {
    return json({
      stations: [{ id: 9, code: "BENCH-PRC-09", name: "Bench 09" }],
      profiles: [{ id: 1, station_id: 9, code: "PROFILE-09", revision: 1, operation_mode: "MANUAL" }],
    });
  }
  if (p === "/api/v1/registers/processes") {
    return json({
      headers: ["Kode proses", "Nama proses"],
      total: 1,
      items: [{ id: "99", cells: ["PRC-99", "Extra Process"] }],
    });
  }
  if (p === "/api/v1/registers/release-recipes") {
    return json({
      headers: ["Kode", "Revisi"],
      total: 1,
      items: [{ id: "88", cells: ["PLAN-EXTRA", "1"] }],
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
  return {
    pending,
    resume,
    release: async () => {
      resume();
      await done;
    },
  };
}

const render = (page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium } = await import("playwright");
const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });
const failures = [];

async function runScenario(name, fn) {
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
  // 1. Exact 7a9a lock during held GET: readOnly inputs, inner Close disabled, Add process step disabled, Save locked, NO premature Retry
  await runScenario("7a9a post-POST200 lock during held GET (no premature Retry)", async (page) => {
    const detail = `${origin}/api/v1/engineering/routes/10`;
    const post = `${origin}/api/v1/engineering/routes/edit`;
    const requests = [];
    await page.goto(`${origin}/#product-model/technics?revision=1&plan=10`);
    await page.locator("details.form-disclosure summary").filter({ hasText: /Add process step|Tambah langkah proses/i }).click();
    const processPick = page.getByRole("button", { name: "PRC-99", exact: true });
    await processPick.waitFor();

    await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
    const form = page.getByRole("form", { name: "Function Plan", exact: true });
    const nameInput = form.locator('[data-field="funName"]');
    await nameInput.fill("Route A Plan v2");
    await form.getByRole("button", { name: "Parameter List", exact: true }).click();
    await form.getByRole("button", { name: /Edit 1|Ubah 1/i }).click();
    const writeData = form.getByLabel("Write Data", { exact: true });
    await writeData.fill("saved-v2");

    const heldGet = await holdRequest(page, detail);
    page.on("request", (req) => {
      if (req.url() === detail || req.url() === post) {
        requests.push(`${req.method()} ${new URL(req.url()).pathname}`);
      }
    });

    const save = form.locator('button.primary[type="submit"]');
    const writeDone = page.waitForResponse(post);
    await save.click();
    const postRes = await writeDone;
    assert.equal(postRes.status(), 200);
    await heldGet.pending;
    await render(page);

    try {
      assert.ok(await form.isVisible(), "editor stays open while GET is pending");
      assert.equal(
        await page.getByRole("status").filter({ hasText: /Function Plan saved|Function Plan tersimpan/i }).count(),
        0,
        "saved status must not appear before GET confirms revision",
      );
      assert.equal(await writeData.evaluate((el) => el.readOnly), true, "Write Data must be readOnly during held GET");
      assert.equal(await save.isDisabled(), true, "Save button must stay locked during held GET");
      assert.equal(await save.getAttribute("aria-disabled"), "true", "Save button must expose aria-disabled=true");
      assert.equal(await save.getAttribute("aria-busy"), "true", "Save button must expose aria-busy=true");
      const innerClose = form.getByRole("button", { name: /Close Function Plan editor|Tutup editor Function Plan/i });
      assert.equal(await innerClose.isDisabled(), true, "inner Close editor button must be disabled during held GET");
      assert.equal(await processPick.isDisabled(), true, "Add process step picker must be disabled during held GET");
      assert.equal(
        await page.getByRole("button", { name: /Retry|Coba lagi/i }).count(),
        0,
        "Retry button must NOT appear prematurely during initial loading GET",
      );

      // Pressing Enter on Save must NOT send another POST
      await save.focus();
      await page.keyboard.press("Enter");
      await render(page);
      assert.deepEqual(requests, [
        "POST /api/v1/engineering/routes/edit",
        "GET /api/v1/engineering/routes/10",
      ]);

      await heldGet.release();
      await form.waitFor({ state: "detached" });
      await page.getByRole("status").filter({ hasText: /Function Plan saved|Function Plan tersimpan/i }).waitFor();
      assert.deepEqual(requests, [
        "POST /api/v1/engineering/routes/edit",
        "GET /api/v1/engineering/routes/10",
      ]);

      // Confirm saved values loaded into route
      await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
      assert.equal(await form.locator('[data-field="funName"]').inputValue(), "Route A Plan v2");
    } finally {
      heldGet.resume();
    }
  });

  // 2. POST 200 -> GET 503 -> Retry (GET only, aria-busy/aria-disabled, role=alert, aria-describedby) -> stale GET -> wrong-route GET -> fresh GET
  await runScenario("POST 200 -> GET 503 -> stale GET -> wrong-route GET -> fresh GET (GET-only retries)", async (page) => {
    const detail = `${origin}/api/v1/engineering/routes/10`;
    const post = `${origin}/api/v1/engineering/routes/edit`;
    const beforeSnapshot = await (await page.request.get(detail)).json();
    const requests = [];

    await page.goto(`${origin}/#product-model/technics?revision=1&plan=10`);
    await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
    const form = page.getByRole("form", { name: "Function Plan", exact: true });
    const nameInput = form.locator('[data-field="funName"]');
    await nameInput.fill("Route A Plan v3");
    const save = form.locator('button.primary[type="submit"]');

    // Attempt 1: GET 503
    await page.route(detail, (route) => route.fulfill({ status: 503, json: { error: "UNAVAILABLE" } }), { times: 1 });
    page.on("request", (req) => {
      if (req.url() === detail || req.url() === post) {
        requests.push(`${req.method()} ${new URL(req.url()).pathname}`);
      }
    });

    const postDone = page.waitForResponse(post);
    const get503 = page.waitForResponse(detail);
    await save.click();
    const postRes = await postDone;
    assert.equal(postRes.status(), 200);
    const receipt = await postRes.json();
    assert.equal(receipt.id, 10);
    assert.equal(receipt.edit_version, beforeSnapshot.edit_version + 1);
    assert.equal((await get503).status(), 503);
    await render(page);

    const retry = page.getByRole("button", { name: /Retry|Coba lagi/i });
    await retry.waitFor();
    const syncAlert = page.getByRole("alert").first();
    await syncAlert.waitFor();
    const alertId = await syncAlert.getAttribute("id");
    assert.ok(alertId, "error status message must have an id");
    assert.equal(await retry.getAttribute("aria-describedby"), alertId, "Retry must reference alert via aria-describedby");
    assert.equal(await nameInput.evaluate((el) => el.readOnly), true, "editor stays locked on GET 503");
    assert.equal(await save.isDisabled(), true, "Save stays locked on GET 503");
    assert.equal(
      await page.getByRole("status").filter({ hasText: /Function Plan saved|Function Plan tersimpan/i }).count(),
      0,
    );

    // Attempt 2: Retry -> held stale GET (old edit_version)
    const heldStale = await holdRequest(page, detail, (route) => route.fulfill({ json: beforeSnapshot }));
    await retry.focus();
    await page.keyboard.press("Enter");
    await heldStale.pending;
    await render(page);
    try {
      assert.equal(await retry.evaluate((el) => el === document.activeElement), true, "Retry keeps focus while retrying");
      assert.equal(await retry.getAttribute("aria-disabled"), "true", "Retry exposes aria-disabled=true while retrying");
      assert.equal(await retry.getAttribute("aria-busy"), "true", "Retry exposes aria-busy=true while retrying");
      // Duplicate Enter while refreshing must be ignored
      await page.keyboard.press("Enter");
      await render(page);
      assert.equal(requests.filter((r) => r.startsWith("POST")).length, 1, "zero extra POST on duplicate Retry Enter");
      assert.equal(requests.filter((r) => r.startsWith("GET")).length, 2, "zero extra GET on duplicate Retry Enter");

      await heldStale.release();
      await render(page);
      assert.ok(await form.isVisible(), "stale GET keeps editor locked");
      assert.equal(await save.isDisabled(), true, "stale GET keeps Save locked");
      assert.ok(await syncAlert.isVisible(), "stale GET shows role=alert");
      assert.ok(await retry.isVisible(), "stale GET keeps Retry visible");

      // Attempt 3: Retry -> wrong route identity (id: 999) even with higher edit_version
      const freshSnapshot = await (await page.request.get(detail)).json();
      const wrongRoute = { ...freshSnapshot, id: 999, edit_version: receipt.edit_version + 50 };
      const wrongDone = page.waitForResponse(detail);
      await page.route(detail, (route) => route.fulfill({ json: wrongRoute }), { times: 1 });
      await retry.click();
      await wrongDone;
      await render(page);
      assert.ok(await form.isVisible(), "mismatched route id in GET must keep editor locked");
      assert.equal(await save.isDisabled(), true, "mismatched route id must keep Save locked");
      assert.ok(await syncAlert.isVisible(), "mismatched route id shows role=alert");

      // Attempt 4: Retry -> fresh matching GET (id === receipt.id && edit_version >= receipt.edit_version)
      const freshDone = page.waitForResponse(detail);
      await retry.click();
      assert.equal((await freshDone).status(), 200);
      await form.waitFor({ state: "detached" });
      await page.getByRole("status").filter({ hasText: /Function Plan saved|Function Plan tersimpan/i }).waitFor();

      assert.deepEqual(requests, [
        "POST /api/v1/engineering/routes/edit",
        "GET /api/v1/engineering/routes/10",
        "GET /api/v1/engineering/routes/10",
        "GET /api/v1/engineering/routes/10",
        "GET /api/v1/engineering/routes/10",
      ]);
    } finally {
      heldStale.resume();
    }
  });

  // 3. Receipt route identity and version authority from POST 200 response
  await runScenario("POST 200 receipt routeId and edit_version authority", async (page) => {
    const detail = `${origin}/api/v1/engineering/routes/10`;
    const post = `${origin}/api/v1/engineering/routes/edit`;
    const snap = await (await page.request.get(detail)).json();

    await page.goto(`${origin}/#product-model/technics?revision=1&plan=10`);
    await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
    const form = page.getByRole("form", { name: "Function Plan", exact: true });
    await form.locator('[data-field="funName"]').fill("Route A Receipt Check");
    const save = form.locator('button.primary[type="submit"]');

    // Part A: POST 200 returns mismatched receipt.id (777) while GET returns id=10 at edit_version + 5
    await page.route(
      post,
      (route) =>
        route.fulfill({
          status: 200,
          json: { id: 777, step: 1001, recipe_id: 999, edit_version: snap.edit_version + 1 },
        }),
      { times: 1 },
    );
    await page.route(
      detail,
      (route) =>
        route.fulfill({
          status: 200,
          json: { ...snap, id: 10, edit_version: snap.edit_version + 5 },
        }),
      { times: 1 },
    );
    const getAfterMismatch = page.waitForResponse(detail);
    await save.click();
    await getAfterMismatch;
    await render(page);

    assert.ok(await form.isVisible(), "GET for route 10 must NOT confirm a POST 200 receipt belonging to route 777");
    assert.equal(await save.isDisabled(), true, "Save must remain locked when GET id !== receipt.id");
    assert.equal(
      await page.getByRole("status").filter({ hasText: /Function Plan saved|Function Plan tersimpan/i }).count(),
      0,
      "saved status must not fire when GET id !== receipt.id",
    );
    await page.getByRole("button", { name: /Retry|Coba lagi/i }).waitFor();

    // Part B: fresh reload where POST 200 returns receipt.edit_version = snap.edit_version + 2;
    // GET returning snap.edit_version + 1 must still stay locked, and GET returning +3 (newer) confirms.
    await page.reload();
    await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
    await form.locator('[data-field="funName"]').fill("Route A Version Jump");

    await page.route(
      post,
      (route) =>
        route.fulfill({
          status: 200,
          json: { id: 10, step: 1001, recipe_id: 998, edit_version: snap.edit_version + 2 },
        }),
      { times: 1 },
    );
    await page.route(
      detail,
      (route) =>
        route.fulfill({
          status: 200,
          json: { ...snap, id: 10, edit_version: snap.edit_version + 1 },
        }),
      { times: 1 },
    );
    const getBelowReceipt = page.waitForResponse(detail);
    await save.click();
    await getBelowReceipt;
    await render(page);

    assert.ok(await form.isVisible(), "GET edit_version < receipt.edit_version must stay locked");
    const retry = page.getByRole("button", { name: /Retry|Coba lagi/i });
    await retry.waitFor();

    await page.route(
      detail,
      (route) =>
        route.fulfill({
          status: 200,
          json: { ...snap, id: 10, edit_version: snap.edit_version + 3 },
        }),
      { times: 1 },
    );
    const getNewer = page.waitForResponse(detail);
    await retry.click();
    await getNewer;
    await form.waitFor({ state: "detached" });
    await page.getByRole("status").filter({ hasText: /Function Plan saved|Function Plan tersimpan/i }).waitFor();
  });

  // 4. Cross-route Draft editor isolation: delayed GET and delayed POST 200 from Route A must NEVER close open editable Route B editor
  await runScenario("delayed GET and delayed POST 200 from Route A never close Route B Draft editor", async (page) => {
    const detailA = `${origin}/api/v1/engineering/routes/10`;
    const detailB = `${origin}/api/v1/engineering/routes/11`;
    const post = `${origin}/api/v1/engineering/routes/edit`;

    // Part 4a: delayed GET from Route A
    await page.goto(`${origin}/#product-model/technics?revision=1&plan=10`);
    await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
    const form = page.getByRole("form", { name: "Function Plan", exact: true });
    await form.locator('[data-field="funName"]').fill("Route A Delayed GET");
    const heldGetA = await holdRequest(page, detailA);
    const postDoneA = page.waitForResponse(post);
    await form.locator('button.primary[type="submit"]').click();
    assert.equal((await postDoneA).status(), 200);
    await heldGetA.pending;

    try {
      const loadB = page.waitForResponse(detailB);
      await page.locator('.eng-route-choice[href$="plan=11"]').click();
      await loadB;
      await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
      const nameB = form.locator('[data-field="funName"]');
      await nameB.fill("Unsaved Draft On Route B (delayed GET)");
      await heldGetA.release();
      await render(page);

      assert.ok(await form.isVisible(), "delayed GET from Route A must not close Route B editor");
      assert.equal(await nameB.evaluate((el) => el.readOnly), false, "Route B editor must remain editable");
      assert.equal(await nameB.inputValue(), "Unsaved Draft On Route B (delayed GET)", "Route B draft must stay intact");
      assert.equal(
        await page.getByRole("status").filter({ hasText: /Function Plan saved|Function Plan tersimpan/i }).count(),
        0,
        "Route A save notice must not appear on Route B",
      );
    } finally {
      heldGetA.resume();
    }

    // Part 4b: delayed POST 200 from Route A
    const loadA = page.waitForResponse(detailA);
    await page.locator('.eng-route-choice[href$="plan=10"]').click();
    await loadA;
    await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
    await form.locator('[data-field="funName"]').fill("Route A Delayed POST");

    const strayRequestsA = [];
    const heldPostA = await holdRequest(page, post);
    await form.locator('button.primary[type="submit"]').click();
    await heldPostA.pending;

    try {
      const loadB2 = page.waitForResponse(detailB);
      await page.locator('.eng-route-choice[href$="plan=11"]').click();
      await loadB2;
      await page.getByRole("button", { name: /Edit Function Plan|Ubah Function Plan/i }).click();
      const nameB2 = form.locator('[data-field="funName"]');
      await nameB2.fill("Unsaved Draft On Route B (delayed POST)");

      page.on("request", (req) => {
        if (req.url() === detailA) strayRequestsA.push(req.url());
      });
      await heldPostA.release();
      await render(page);
      await new Promise((r) => setTimeout(r, 80));
      await render(page);

      assert.ok(await form.isVisible(), "delayed POST 200 from Route A must not close Route B editor");
      assert.equal(await nameB2.evaluate((el) => el.readOnly), false, "Route B editor must remain editable");
      assert.equal(await nameB2.inputValue(), "Unsaved Draft On Route B (delayed POST)", "Route B draft must stay intact");
      assert.equal(strayRequestsA.length, 0, "unmounted Route A must not trigger stray GET after delayed POST 200");
      assert.equal(
        await page.getByRole("status").filter({ hasText: /Function Plan saved|Function Plan tersimpan/i }).count(),
        0,
        "delayed POST 200 from Route A must not show saved notice on Route B",
      );
    } finally {
      heldPostA.resume();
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
console.log("ALL PASS function-plan-save-lock");
