import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  canMovePowerCheckDraftRow,
  movePowerCheckDraftRow,
  movePowerCheckDraftRowByKey,
  sortPowerCheckDraftRows,
  validatePowerCheckDraftRows,
} from "../../apps/portal/src/parameters/powerCheck.ts";

const cache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const { chromium } = await import("playwright/test");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");
const distDir = process.env.MES_POWER_CHECK_PORTAL_DIR ?? path.join(rootDir, "apps/portal/dist");

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
};

const WO_A_ID = "11111111-1111-4111-8111-111111111111";
const WO_B_ID = "22222222-2222-4222-8222-222222222222";
const WO_LOCKED_ID = "33333333-3333-4333-8333-333333333333";

function startServer(state) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (url.pathname.startsWith("/api/v1/")) {
      const apiPath = url.pathname.slice("/api/v1/".length);
      const chunks = [];
      req.on("data", chunk => chunks.push(chunk));
      req.on("end", async () => {
        const rawBody = Buffer.concat(chunks).toString("utf8");
        const body = rawBody ? JSON.parse(rawBody) : null;
        const json = (status, payload) => {
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify(payload));
        };

        if (apiPath === "session/permissions") {
          return json(200, state.role === "viewer" ? [] : ["engineering.edit", "planning.edit"]);
        }
        if (apiPath === "database-status") {
          return json(200, { connected: true, schema_version: 52 });
        }
        if (apiPath === `planning/work-orders/${WO_A_ID}`) {
          return json(200, {
            id: WO_A_ID,
            order_no: "WO-POWER-A",
            status: "Released",
            model_revision_id: 501,
            route_version_id: 601,
            model: { code: "HXE310", name: "HXE310 Three Phase" },
            route: { code: "RT-HXE310", revision: 1 },
          });
        }
        if (apiPath === `planning/work-orders/${WO_B_ID}`) {
          return json(200, {
            id: WO_B_ID,
            order_no: "WO-POWER-B",
            status: "Draft",
            model_revision_id: 501,
            route_version_id: 601,
            model: { code: "HXE310", name: "HXE310 Three Phase" },
            route: { code: "RT-HXE310", revision: 1 },
          });
        }
        if (apiPath === `planning/work-orders/${WO_LOCKED_ID}`) {
          return json(200, {
            id: WO_LOCKED_ID,
            order_no: "WO-POWER-LOCKED",
            status: "InProduction",
            model_revision_id: 501,
            route_version_id: 601,
            model: { code: "HXE310", name: "HXE310 Three Phase" },
            route: { code: "RT-HXE310", revision: 1 },
          });
        }
        if (apiPath === "engineering/meters/501") {
          return json(200, {
            id: 501,
            code: "HXE310",
            name: "HXE310 Three Phase",
            revision: 1,
            routes: [{ id: 601, code: "RT-HXE310", revision: 1, status: "Released", model_id: 501 }],
          });
        }
        if (apiPath === "engineering/routes/601") {
          return json(200, {
            id: 601,
            code: "RT-HXE310",
            revision: 1,
            model_revision_id: 501,
            steps: [
              {
                id: 101,
                position: 10,
                process: "400010",
                name: "Err cek",
                flow_control: 1,
                required_for_completion: true,
                step_settings: { procedure: "Error Check", function_software: "powerchecksoftware" },
                stations: [],
                recipe: null,
              },
              {
                id: 102,
                position: 20,
                process: "130010",
                name: "FCT",
                flow_control: 1,
                required_for_completion: true,
                step_settings: { procedure: "FCT", function_software: "FunctionTest" },
                stations: [],
                recipe: {
                  id: 701,
                  code: "RCP-FCT-1",
                  revision: 1,
                  template_kind: "FUNCTION_TEST",
                  items: [],
                  commands: [],
                  parameters: { rule_type: "IEC" },
                },
              },
            ],
          });
        }

        const pcMatch = apiPath.match(/^planning\/work-orders\/([^/]+)\/steps\/(\d+)\/power-check$/);
        if (pcMatch) {
          const woId = decodeURIComponent(pcMatch[1]);
          const stepId = Number(pcMatch[2]);
          const store = state.powerCheck[woId] || { revisions: [] };
          state.powerCheck[woId] = store;

          if (req.method === "GET") {
            const wantedRaw = url.searchParams.get("revision");
            if (state.holdNextGet && !wantedRaw) {
              const gate = state.holdNextGet;
              state.holdNextGet = null;
              await gate.promise;
            }
            if (wantedRaw !== null) {
              const wanted = Number(wantedRaw);
              if (wanted === 0 && store.revisions.length === 0) {
                return json(200, { wo_id: woId, step_id: stepId, revision: 0, rows: [] });
              }
              const hit = store.revisions.find(r => r.revision === wanted);
              if (!hit) return json(404, { error: "Not found" });
              return json(200, { wo_id: woId, step_id: stepId, revision: hit.revision, rows: hit.rows });
            }
            const latest = store.revisions[store.revisions.length - 1];
            return json(200, {
              wo_id: woId,
              step_id: stepId,
              revision: latest ? latest.revision : 0,
              rows: latest ? latest.rows : [],
            });
          }

          if (req.method === "PUT") {
            state.puts.push({
              woId,
              stepId,
              idempotencyKey: req.headers["idempotency-key"],
              body,
            });
            if (state.holdNextPut) {
              const gate = state.holdNextPut;
              state.holdNextPut = null;
              await gate.promise;
            }
            const latest = store.revisions[store.revisions.length - 1];
            const currentRev = latest ? latest.revision : 0;
            if (body.expected_revision !== currentRev) {
              return json(409, { error: "POWER_CHECK_REVISION_CONFLICT" });
            }
            const sortedRows = [...body.rows]
              .map(r => ({ run_index: r.run_index, fields: { ...r.fields } }))
              .sort((a, b) => a.run_index - b.run_index);
            const nextRev = currentRev + 1;
            store.revisions.push({ revision: nextRev, rows: sortedRows });
            return json(200, { wo_id: woId, step_id: stepId, revision: nextRev, rows: sortedRows });
          }
        }

        if (apiPath.startsWith("registers/")) {
          return json(200, { items: [], total: 0 });
        }
        if (apiPath === "engineering/meter-specification") {
          return json(200, {
            id: 501, code: "HXE310", name: "HXE310 Three Phase", revision: 1, status: "Released",
            spec: { product_family: "ELECTRICITY_METER", phases: 3 },
          });
        }
        console.error(`[mock-api 404] ${req.method} ${apiPath}`);
        return json(404, { error: `Unhandled route: ${req.method} ${apiPath}` });
      });
      return;
    }

    const clean = url.pathname === "/" ? "/index.html" : url.pathname;
    const filePath = path.join(distDir, clean.replace(/^\/+/, ""));
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { "Content-Type": mime[ext] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise(resolve => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function deferred() {
  let resolve;
  const promise = new Promise(r => {
    resolve = r;
  });
  return { promise, resolve };
}

test("Power Check helper keeps RUNINDEX order consistent across edit, Naik/Turun, and save payload", () => {
  const initial = [
    { key: "row-A", runIndexText: "5", fields: { POINTNAME: "Point A" } },
    { key: "row-B", runIndexText: "20", fields: { POINTNAME: "Point B" } },
    { key: "row-C", runIndexText: "30", fields: { POINTNAME: "Point C" } },
  ];

  // Edit A from 5 -> 25
  const edited = initial.map(r => (r.key === "row-A" ? { ...r, runIndexText: "25" } : r));
  const sorted = sortPowerCheckDraftRows(edited);
  assert.deepEqual(
    sorted.map(r => [r.key, r.runIndexText]),
    [
      ["row-B", "20"],
      ["row-A", "25"],
      ["row-C", "30"],
    ],
  );

  // Calling movePowerCheckDraftRow on unsorted [A(25), B(20), C(30)] with B (index 1) + Up (-1)
  // must NOT invert B=25 / A=20; B is already first in RUNINDEX order.
  const moveBUp = movePowerCheckDraftRow(edited, 1, -1);
  assert.equal(moveBUp.changed, false);
  assert.deepEqual(
    moveBUp.rows.map(r => [r.key, r.runIndexText]),
    [
      ["row-B", "20"],
      ["row-A", "25"],
      ["row-C", "30"],
    ],
  );

  // Moving B Down swaps B(20) and A(25) cleanly -> A(20), B(25), C(30)
  const moveBDown = movePowerCheckDraftRowByKey(sorted, "row-B", 1);
  assert.equal(moveBDown.changed, true);
  assert.equal(moveBDown.movedKey, "row-B");
  assert.deepEqual(
    moveBDown.rows.map(r => [r.key, r.runIndexText]),
    [
      ["row-A", "20"],
      ["row-B", "25"],
      ["row-C", "30"],
    ],
  );
  const valAfterDown = validatePowerCheckDraftRows(moveBDown.rows);
  assert.equal(valAfterDown.ok, true);
  assert.deepEqual(
    valAfterDown.payloadRows.map(r => [r.fields.POINTNAME, r.run_index]),
    [
      ["Point A", 20],
      ["Point B", 25],
      ["Point C", 30],
    ],
  );

  // Moving B Up again restores B(20), A(25), C(30)
  const moveBBackUp = movePowerCheckDraftRowByKey(moveBDown.rows, "row-B", -1);
  assert.equal(moveBBackUp.changed, true);
  assert.deepEqual(
    moveBBackUp.rows.map(r => [r.key, r.runIndexText]),
    [
      ["row-B", "20"],
      ["row-A", "25"],
      ["row-C", "30"],
    ],
  );

  // Duplicate RUNINDEX disables move so values are not corrupted
  const dup = [
    { key: "row-1", runIndexText: "20", fields: { POINTNAME: "One" } },
    { key: "row-2", runIndexText: "20", fields: { POINTNAME: "Two" } },
  ];
  assert.equal(canMovePowerCheckDraftRow(dup, 1, -1), false);
});

test("WO Power Check editor loads directly from WO page, locks during PUT/GET, isolates 2 WOs, preserves 409 draft, and keeps RUNINDEX order", async () => {
  assert.ok(fs.existsSync(path.join(distDir, "index.html")), "apps/portal/dist must be built first");
  const state = {
    role: "engineer",
    powerCheck: {},
    puts: [],
    holdNextPut: null,
    holdNextGet: null,
  };
  const { server, baseUrl } = await startServer(state);
  let browser;

  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    await context.addInitScript(() => {
      window.localStorage.setItem("mes.language", "id");
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", err => pageErrors.push(String(err)));

    // 1. Open WO A directly without any ?protocol= wizard prerequisite
    await page.goto(`${baseUrl}/#engineering/work-orders/technics?wo=WO-POWER-A&id=${WO_A_ID}`, {
      waitUntil: "networkidle",
    });
    try {
      await page.waitForSelector(".eng-order-power-check summary", { timeout: 8000 });
    } catch (error) {
      throw new Error(`WO editor did not load. Browser errors: ${pageErrors.join("; ")}. Page: ${await page.locator("body").innerText()}`, { cause: error });
    }

    // Only 1 Power Check editor (step 101 powerchecksoftware), NOT on step 102 (FunctionTest)
    assert.equal(await page.locator(".eng-order-power-check").count(), 1);
    assert.equal(state.puts.length, 0);

    // Open editor -> empty state, revision 0, no fake defaults
    await page.locator(".eng-order-power-check summary").click();
    await page.waitForSelector("text=Belum ada baris Power Check pada WO ini.");
    assert.ok(await page.locator("text=Revisi tersimpan: 0 · 0 baris draf").isVisible());
    assert.equal(state.puts.length, 0);

    // Add row 1 (RUNINDEX 20, raw strings 0000, 0.50L, active channel ACURRERR=1 with 0.0250 / -0.0150)
    await page.getByRole("button", { name: "Tambah baris Power Check" }).click();
    await page.getByLabel("RUNINDEX *").fill("20");
    await page.getByLabel("POINTNAME").fill("QA A");
    await page.getByLabel("PULSECONSTANT").fill("0000");
    await page.getByLabel("POWERFACTOR").fill("0.50L");
    await page.getByLabel("ACURRERR", { exact: true }).selectOption("1");
    await page.getByLabel("ACURRERRUP", { exact: true }).fill("0.0250");
    await page.getByLabel("ACURRERRDOWN", { exact: true }).fill("-0.0150");

    // Add row 2 (RUNINDEX 5, POINTNAME QA awal) -> should sort BEFORE 20 immediately!
    await page.getByRole("button", { name: "Tambah baris Power Check" }).click();
    await page.getByLabel("RUNINDEX *").fill("5");
    await page.getByLabel("POINTNAME").fill("QA awal");

    const rowOrderBeforeSave = await page.locator(".eng-order-power-check tbody tr").evaluateAll(trs =>
      trs.map(tr => ({
        run: tr.querySelector("th code")?.textContent?.trim(),
        name: tr.querySelectorAll("td")[0]?.textContent?.trim(),
      })),
    );
    assert.deepEqual(rowOrderBeforeSave, [
      { run: "5", name: "QA awal" },
      { run: "20", name: "QA A" },
    ]);

    // 2. Hold BOTH PUT and follow-up GET (Reviewer P1 + PM 9093)
    const putGate = deferred();
    const getGate = deferred();
    state.holdNextPut = putGate;
    state.holdNextGet = getGate;

    await page.getByRole("button", { name: "Simpan Power Check" }).click();
    await page.waitForSelector("text=Menyimpan daftar Power Check… Kontrol edit dikunci sementara.");

    // Inputs and mutation controls MUST be locked while PUT is held
    assert.equal(await page.getByLabel("POINTNAME").getAttribute("readonly"), "");
    assert.equal(await page.getByLabel("RUNINDEX *").getAttribute("readonly"), "");
    assert.equal(await page.getByRole("button", { name: "Tambah baris Power Check" }).isDisabled(), true);

    // Release PUT while follow-up GET is STILL HELD
    putGate.resolve();
    await page.waitForSelector("text=Daftar Power Check WO WO-POWER-A tersimpan (revisi 1, 2 baris).");

    // Revision MUST stay 1 and rows MUST stay visible (NEVER revert to 0 or empty!)
    assert.ok(await page.locator("text=Revisi tersimpan: 1 · 2 baris draf").isVisible());
    assert.equal(await page.locator(".eng-order-power-check tbody tr").count(), 2);

    // Release follow-up GET and confirm still revision 1 with exact raw values
    getGate.resolve();
    await page.waitForTimeout(150);
    assert.ok(await page.locator("text=Revisi tersimpan: 1 · 2 baris draf").isVisible());
    assert.equal(state.puts.length, 1);
    assert.equal(state.puts[0].body.rows[1].fields.PULSECONSTANT, "0000");
    assert.equal(state.puts[0].body.rows[1].fields.POWERFACTOR, "0.50L");
    assert.equal(state.puts[0].body.rows[1].fields.ACURRERRUP, "0.0250");
    assert.equal(state.puts[0].body.rows[1].fields.ACURRERRDOWN, "-0.0150");

    // 3. Two-WO isolation: open WO B on the EXACT SAME route/step/recipe
    await page.goto(`${baseUrl}/#engineering/work-orders/technics?wo=WO-POWER-B&id=${WO_B_ID}`, {
      waitUntil: "networkidle",
    });
    await page.locator(".eng-order-power-check summary").click();
    await page.waitForSelector("text=Belum ada baris Power Check pada WO ini.");
    assert.ok(await page.locator("text=Revisi tersimpan: 0 · 0 baris draf").isVisible());

    // Save distinct row on WO B
    await page.getByRole("button", { name: "Tambah baris Power Check" }).click();
    await page.getByLabel("RUNINDEX *").fill("10");
    await page.getByLabel("POINTNAME").fill("WO B Only");
    await page.getByRole("button", { name: "Simpan Power Check" }).click();
    await page.waitForSelector("text=Daftar Power Check WO WO-POWER-B tersimpan (revisi 1, 1 baris).");

    // 4. Return to WO A: test A=5, B=20, C=30 -> edit A=25 -> selection bound to row key -> move B -> save & reload (Reviewer P2 + PM 9093)
    await page.goto(`${baseUrl}/#engineering/work-orders/technics?wo=WO-POWER-A&id=${WO_A_ID}`, {
      waitUntil: "networkidle",
    });
    await page.locator(".eng-order-power-check summary").click();
    await page.waitForSelector("text=Revisi tersimpan: 1 · 2 baris draf");

    // Add row C (RUNINDEX 30)
    await page.getByRole("button", { name: "Tambah baris Power Check" }).click();
    await page.getByLabel("RUNINDEX *").fill("30");
    await page.getByLabel("POINTNAME").fill("Point C");

    // Select row A (RUNINDEX 5, first row) and change RUNINDEX from 5 -> 25
    const rowA = page.locator(".eng-order-power-check tbody tr").nth(0);
    await rowA.getByRole("button", { name: "Ubah baris" }).click();
    assert.equal(await page.getByLabel("POINTNAME").inputValue(), "QA awal");
    await page.getByLabel("RUNINDEX *").fill("25");

    // Display order immediately re-sorts to B(20), A(25), C(30), AND row A stays selected!
    const orderAfterEditA = await page.locator(".eng-order-power-check tbody tr").evaluateAll(trs =>
      trs.map(tr => ({
        run: tr.querySelector("th code")?.textContent?.trim(),
        name: tr.querySelectorAll("td")[0]?.textContent?.trim(),
        selected: tr.getAttribute("data-selected"),
      })),
    );
    assert.deepEqual(orderAfterEditA, [
      { run: "20", name: "QA A", selected: null },
      { run: "25", name: "QA awal", selected: "true" },
      { run: "30", name: "Point C", selected: null },
    ]);
    assert.equal(await page.getByLabel("POINTNAME").inputValue(), "QA awal");

    // Select B (row 0, RUNINDEX 20): Naik is disabled because B is already first in RUNINDEX order;
    // Turun moves B below A (A=20, B=25, C=30) with B staying selected; Naik moves B back to top (B=20, A=25, C=30) with B staying selected.
    const rowBTop = page.locator(".eng-order-power-check tbody tr").nth(0);
    await rowBTop.getByRole("button", { name: "Ubah baris" }).click();
    assert.equal(await page.getByLabel("POINTNAME").inputValue(), "QA A");
    assert.equal(await rowBTop.getByRole("button", { name: "Naikkan baris Power Check 1" }).isDisabled(), true);

    await rowBTop.getByRole("button", { name: "Turunkan baris Power Check 1" }).click();
    assert.equal(await page.getByLabel("POINTNAME").inputValue(), "QA A");
    const orderAfterBDown = await page.locator(".eng-order-power-check tbody tr").evaluateAll(trs =>
      trs.map(tr => ({
        run: tr.querySelector("th code")?.textContent?.trim(),
        name: tr.querySelectorAll("td")[0]?.textContent?.trim(),
        selected: tr.getAttribute("data-selected"),
      })),
    );
    assert.deepEqual(orderAfterBDown, [
      { run: "20", name: "QA awal", selected: null },
      { run: "25", name: "QA A", selected: "true" },
      { run: "30", name: "Point C", selected: null },
    ]);

    // Click Naik on B (now row 2 -> moves back to row 1)
    await page.locator(".eng-order-power-check tbody tr").nth(1).getByRole("button", { name: "Naikkan baris Power Check 2" }).click();
    assert.equal(await page.getByLabel("POINTNAME").inputValue(), "QA A");

    // Save and verify PUT payload strictly matches displayed order [20 (QA A), 25 (QA awal), 30 (Point C)]
    const putsBefore = state.puts.length;
    await page.getByRole("button", { name: "Simpan Power Check" }).click();
    await page.waitForSelector("text=Daftar Power Check WO WO-POWER-A tersimpan (revisi 2, 3 baris).");
    assert.equal(state.puts.length, putsBefore + 1);
    assert.deepEqual(
      state.puts[state.puts.length - 1].body.rows.map(r => [r.run_index, r.fields.POINTNAME]),
      [
        [20, "QA A"],
        [25, "QA awal"],
        [30, "Point C"],
      ],
    );

    // 5. Historical revision viewer (?revision=1)
    await page.getByLabel("Baca revisi historis").selectOption("1");
    await page.waitForSelector("text=Tinjauan revisi historis 1 (2 baris · hanya baca)");

    // 6. Simulate two-tab 409 conflict: advance server revision to 3 behind this tab's back
    state.powerCheck[WO_A_ID].revisions.push({
      revision: 3,
      rows: [{ run_index: 50, fields: { POINTNAME: "From Tab 1" } }],
    });
    await page.locator(".eng-order-power-check tbody tr").nth(0).getByRole("button", { name: "Ubah baris" }).click();
    await page.getByLabel("POINTNAME").fill("Unsaved Tab 2 Draft");
    const putsBefore409 = state.puts.length;
    await page.getByRole("button", { name: "Simpan Power Check" }).click();
    await page.waitForSelector("text=Konflik revisi terdeteksi — draf lokal Anda tetap dipertahankan dan tidak dikirim ulang otomatis.");
    // Draft stays intact, no automatic retry PUT
    assert.equal(await page.getByLabel("POINTNAME").inputValue(), "Unsaved Tab 2 Draft");
    assert.equal(state.puts.length, putsBefore409 + 1);

    // Reload latest while holding GET -> revision MUST NOT flash to 0 while reloading
    const reloadGate = deferred();
    state.holdNextGet = reloadGate;
    async function confirmReload(discard) {
      const [prompt] = await Promise.all([
        page.waitForEvent("dialog", { timeout: 5000 }).then(async dialog => {
          const observed = [dialog.type(), dialog.message()];
          if (discard) await dialog.accept(); else await dialog.dismiss();
          return observed;
        }),
        page.getByRole("button", { name: "Muat ulang revisi terbaru" }).click(),
      ]);
      assert.deepEqual(prompt, ["confirm", "Buang draf Power Check WO ini dan muat revisi terbaru?"]);
    }
    await confirmReload(false);
    assert.equal(await page.getByLabel("POINTNAME").inputValue(), "Unsaved Tab 2 Draft");
    assert.equal(state.holdNextGet, reloadGate);
    await confirmReload(true);
    await page.waitForSelector("text=Memuat ulang revisi terbaru…");
    assert.ok(await page.locator("text=Revisi tersimpan: 2 · 3 baris draf").isVisible());
    reloadGate.resolve();
    await page.waitForSelector("text=Revisi tersimpan: 3 · 1 baris draf");
    assert.equal(state.puts.length, putsBefore409 + 1);

    // 7. Locked WO (InProduction) shows read-only lock banner and no Save button
    await page.goto(`${baseUrl}/#engineering/work-orders/technics?wo=WO-POWER-LOCKED&id=${WO_LOCKED_ID}`, {
      waitUntil: "networkidle",
    });
    await page.locator(".eng-order-power-check summary").click();
    await page.waitForSelector("text=Status WO saat ini (InProduction) mengunci daftar Power Check");
    assert.equal(await page.getByRole("button", { name: "Simpan Power Check" }).count(), 0);

    // 8. Mobile 375px check + WO B still intact at revision 1
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${baseUrl}/#engineering/work-orders/technics?wo=WO-POWER-B&id=${WO_B_ID}`, {
      waitUntil: "networkidle",
    });
    await page.locator(".eng-order-power-check summary").click();
    await page.waitForSelector("text=Revisi tersimpan: 1 · 1 baris draf");
    assert.ok(await page.locator(".eng-order-power-check tbody tr", { hasText: "WO B Only" }).isVisible());

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
});
