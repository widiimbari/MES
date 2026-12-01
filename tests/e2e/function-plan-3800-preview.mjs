import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const cache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const { chromium } = await import("playwright/test");
const assets = new URL("../../apps/portal/dist/", import.meta.url);

function makeState() {
  const planDst = {
    id: "fp-dst-01",
    name: "Plan Tujuan FCT",
    english: "Target FCT Plan",
    protocol: "370001",
    commands: [
      {
        id: "10",
        values: {
          ID: "10",
          CMDGROUP: "0",
          GROUPINDEX: "50",
          "Execution Order": "50",
          "Command ID": "CMD-A",
          "Command title": "Second in group 0",
          "Execution Way": "Write",
          "Data Length": "8",
          "Write Data": "00042",
          "Wait Time": "0025",
          "Register ID": "REG-01",
          "Register Length": "4",
          Register: "0x0010",
          "Control ID": "CTRL-1",
          Remark: "len mismatch diagnostic",
        },
      },
      {
        id: "2",
        values: {
          ID: "2",
          CMDGROUP: "0",
          GROUPINDEX: "50",
          "Execution Order": "50",
          "Command ID": "CMD-B",
          "Command title": "First in group 0",
          "Execution Way": "Read",
          "Data Length": "4",
          "Write Data": "ABCD",
          "Wait Time": "0100",
          "Control ID": "CTRL-2",
          Remark: "exact length",
        },
      },
      {
        id: "4",
        values: {
          ID: "4",
          CMDGROUP: "1",
          GROUPINDEX: "1",
          "Execution Order": "1",
          "Command ID": "CMD-C",
          "Command title": "Group 1 command",
          "Execution Way": "Write",
          "Data Length": "2",
          "Write Data": "FF",
          "Wait Time": "0000",
          "Control ID": "CTRL-3",
          Remark: "group 1",
        },
      },
    ],
    points: [
      {
        id: "pt-1",
        values: {
          "Project Name": "Multi_ParaSetandCheck",
          "Phase Sequence": "1",
          IsWork: "1",
        },
      },
      {
        id: "pt-2",
        values: {
          "Project Name": "TDK6513_标准DLMS校正",
          "Phase Sequence": "0",
          IsWork: "1",
        },
      },
    ],
    frames: [
      {
        id: "fr-1",
        values: {
          "Sequence number": "0001",
          Frame: "FRM-01",
          Data: "00042",
        },
      },
    ],
  };

  const planSrc = {
    id: "fp-src-dlms",
    name: "Plan Sumber DLMS",
    english: "Source DLMS Plan",
    protocol: "370043",
    commands: [
      {
        id: "src-1",
        source_item_id: "PIMS-SRC-ITEM-1",
        values: {
          ID: "src-1",
          protocol: "370043",
          CMDGROUP: "0",
          GROUPINDEX: "1",
          "Execution Order": "1",
          "Command ID": "DLMS-01",
          "Execution Way": "Read",
          "Data Length": "4",
          "Write Data": "0011",
          "Wait Time": "0050",
        },
      },
      {
        id: "src-2",
        values: {
          ID: "src-2",
          source_item_id: "PIMS-SRC-ITEM-2",
          CMDGROUP: "0",
          GROUPINDEX: "2",
          "Execution Order": "2",
          "Command ID": "DLMS-02",
          "Execution Way": "Write",
          "Data Length": "6",
          "Write Data": "123456",
          "Wait Time": "0075",
        },
      },
    ],
    points: [
      {
        id: "src-pt-1",
        values: {
          "Project Name": "多表位_MSP-F6736和ATT7039A(ABNT)功率校表",
          "Phase Sequence": "1",
          IsWork: "1",
        },
      },
    ],
    frames: [
      {
        id: "src-fr-1",
        values: {
          "Sequence number": "0009",
          Frame: "DLMS-FRM",
          Data: "AA55",
        },
      },
    ],
  };

  const routes = new Map([
    [
      10,
      {
        id: 10,
        code: "RT-DST",
        revision: 1,
        status: "Draft",
        model_revision_id: 1,
        edit_version: 1,
        steps: [
          {
            id: 101,
            position: 10,
            process: "PRC-11",
            name: "FCT",
            flow_control: 1,
            required_for_completion: true,
            step_settings: { procedure: "FCT-01" },
            stations: [{ code: "BENCH-01", active: true }],
            recipe: {
              id: 201,
              code: "RCP-DST",
              revision: 1,
              items: [],
              commands: [],
              parameters: { rule_type: "370001", function_plan: structuredClone(planDst) },
            },
          },
        ],
      },
    ],
    [
      20,
      {
        id: 20,
        code: "RT-SRC-DLMS",
        revision: 1,
        status: "Released",
        model_revision_id: 1,
        edit_version: 1,
        steps: [
          {
            id: 202,
            position: 10,
            process: "PRC-11",
            name: "FCT Source",
            flow_control: 1,
            required_for_completion: true,
            step_settings: { procedure: "FCT-SRC" },
            stations: [{ code: "BENCH-01", active: true }],
            recipe: {
              id: 202,
              code: "RCP-SRC",
              revision: 1,
              items: [],
              commands: [],
              parameters: { rule_type: "370043", function_plan: structuredClone(planSrc) },
            },
          },
        ],
      },
    ],
    [
      30,
      {
        id: 30,
        code: "RT-DST-CHAIN",
        revision: 1,
        status: "Draft",
        model_revision_id: 1,
        edit_version: 1,
        steps: [
          {
            id: 301,
            position: 10,
            process: "PRC-11",
            name: "FCT Chain Target",
            flow_control: 1,
            required_for_completion: true,
            step_settings: { procedure: "FCT-02" },
            stations: [{ code: "BENCH-01", active: true }],
            recipe: {
              id: 301,
              code: "RCP-DST-CHAIN",
              revision: 1,
              items: [],
              commands: [],
              parameters: {
                rule_type: "370001",
                function_plan: {
                  id: "fp-dst-chain-01",
                  name: "Plan Tujuan Berantai",
                  english: "Chained Target FCT Plan",
                  protocol: "370001",
                  commands: [],
                  points: [],
                  frames: [],
                },
              },
            },
          },
        ],
      },
    ],
    [
      40,
      {
        id: 40,
        code: "RT-DST-BLANK",
        revision: 1,
        status: "Draft",
        model_revision_id: 1,
        edit_version: 1,
        steps: [
          {
            id: 401,
            position: 10,
            process: "PRC-11",
            name: "FCT Blank Target",
            flow_control: 1,
            required_for_completion: true,
            step_settings: { procedure: "FCT-03" },
            stations: [{ code: "BENCH-01", active: true }],
            recipe_version_id: null,
            recipe: null,
          },
        ],
      },
    ],
  ]);

  return {
    writerMode: true,
    routes,
    posts: [],
  };
}

function json(res, body, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function startFixture(state) {
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, "http://localhost");
    if (u.pathname === "/api/v1/session/permissions") {
      return json(res, state.writerMode
        ? ["engineering.read", "engineering.edit", "engineering.release", "planning.read"]
        : ["engineering.read", "planning.read"]);
    }
    if (u.pathname === "/api/v1/database-status") return json(res, { connected: true });
    if (u.pathname === "/api/v1/engineering/meters/1") {
      return json(res, {
        id: 1,
        code: "HXE110",
        name: "Single Phase Parity Fixture",
        revision: 1,
        status: "Released",
        bom: [],
        spec: { phase: "1P2W", voltage: "230V" },
        routes: [
          { id: 10, code: "RT-DST", revision: 1, edit_version: state.routes.get(10).edit_version, status: "Draft", model_id: 1 },
          { id: 20, code: "RT-SRC-DLMS", revision: 1, edit_version: state.routes.get(20).edit_version, status: "Released", model_id: 1 },
          { id: 30, code: "RT-DST-CHAIN", revision: 1, edit_version: state.routes.get(30).edit_version, status: "Draft", model_id: 1 },
          { id: 40, code: "RT-DST-BLANK", revision: 1, edit_version: state.routes.get(40).edit_version, status: "Draft", model_id: 1 },
        ],
      });
    }
    if (u.pathname === "/api/v1/engineering/station-options") {
      return json(res, {
        stations: [{ id: 1, code: "BENCH-01", name: "Bench 01" }],
        profiles: [{ id: 1, station_id: 1, code: "PROF-01", revision: 1, operation_mode: "MANUAL" }],
      });
    }
    if (u.pathname === "/api/v1/engineering/serial-namespaces") return json(res, []);
    if (u.pathname === "/api/v1/engineering/meter-specification") {
      return json(res, { id: 1, code: "HXE110", name: "Single Phase Parity Fixture", revision: 1, status: "Released", spec: { phase: "1P2W", voltage: "230V" } });
    }
    if (u.pathname === "/api/v1/engineering/processes") {
      return json(res, [{ code: "PRC-11", name: "FCT", group: "Test" }]);
    }
    if (u.pathname === "/api/v1/engineering/routes/10") return json(res, state.routes.get(10));
    if (u.pathname === "/api/v1/engineering/routes/20") return json(res, state.routes.get(20));
    if (u.pathname === "/api/v1/engineering/routes/30") return json(res, state.routes.get(30));
    if (u.pathname === "/api/v1/engineering/routes/40") return json(res, state.routes.get(40));
    if (u.pathname === "/api/v1/engineering/routes/edit" && req.method === "POST") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      state.posts.push({ path: u.pathname, payload, key: req.headers["idempotency-key"] });
      const route = state.routes.get(payload.route);
      assert.ok(route, "target route must exist");
      assert.equal(payload.action, "function_plan");
      const step = route.steps.find((s) => s.id === payload.step);
      if (!step.recipe) {
        step.recipe = { id: 400, code: "RCP-NEW", revision: 0, items: [], commands: [], parameters: {} };
      }
      step.recipe.id += 1;
      step.recipe.revision += 1;
      step.recipe_version_id = step.recipe.id;
      step.recipe.parameters = {
        rule_type: payload.plan.protocol,
        function_plan: structuredClone(payload.plan),
      };
      route.edit_version += 1;
      return json(res, { id: route.id, step: step.id, recipe_id: step.recipe.id, edit_version: route.edit_version });
    }
    if (u.pathname === "/api/v1/registers/orders") {
      return json(res, {
        columns: ["WO", "Model", "Qty", "Status"],
        items: [{ id: "wo-prev-1", model_revision: 1, cells: ["WO-PREV-1", "HXE110", 10, "Draft"] }],
        total: 1,
        page: 1,
        page_size: 1,
      });
    }
    if (u.pathname === "/api/v1/planning/work-orders/wo-prev-1") {
      return json(res, {
        id: "wo-prev-1",
        order_no: "WO-PREV-1",
        status: "Draft",
        model_revision_id: 1,
        route_version_id: 10,
        model: { code: "HXE110", name: "Single Phase Parity Fixture" },
        route: { code: "RT-DST", revision: 1 },
      });
    }
    if (u.pathname.startsWith("/api/v1/registers/")) {
      return json(res, { columns: [], items: [], total: 0, page: 1, page_size: 25 });
    }
    if (u.pathname.startsWith("/api/")) return json(res, { error: "NOT_FOUND" }, 404);

    const rel = u.pathname === "/" ? "index.html" : u.pathname.replace(/^\/+/, "");
    const fileUrl = new URL(rel, assets);
    const filePath = fileURLToPath(fileUrl);
    if (!existsSync(filePath)) {
      res.writeHead(404);
      return res.end("Not found");
    }
    const ext = filePath.split(".").pop();
    const types = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", svg: "image/svg+xml" };
    res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream" });
    res.end(await readFile(filePath));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { server, origin: `http://127.0.0.1:${port}` };
}

test("P2-03 3800 117-code picker, P2-08 MES preview + UNSUPPORTED notice, P2-09 copy warning, and responsive read-only dialog", async (t) => {
  const state = makeState();
  const { server, origin } = await startFixture(state);
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });
  const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });
  t.after(() => browser.close());
  const errors = [];
    // 1. Desktop 1440px: 3800 full 117-code picker, MES preview, copy cross-protocol warning
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("mes.language", "id"));

    await page.goto(`${origin}/#product-model/technics?revision=1&plan=10`);
    await page.getByRole("button", { name: "Ubah Function Plan", exact: true }).click();

    // P2-09: Select cross-protocol source plan (370043 -> 370001)
    const copySelect = page.getByLabel(/Copy Function Plan settings|Salin isi Function Plan/i);
    await copySelect.waitFor();
    await copySelect.locator("option").filter({ hasText: "RT-SRC-DLMS" }).waitFor({ state: "attached" });
    const srcVal = await copySelect.locator("option").filter({ hasText: "RT-SRC-DLMS" }).getAttribute("value");
    await copySelect.selectOption(srcVal);
    await page.getByText(/Sumber salinan memuat 2 perintah, 1 titik uji, dan 1 frame/).waitFor();
    const protoWarning = page.getByRole("status").filter({ hasText: /Peringatan lintas protokol.*370043.*370001/ });
    await protoWarning.waitFor();
    assert.equal(state.posts.length, 0, "selecting copy source must send 0 POST");

    // P2-08: Parameter List MES Preview + explicit UNSUPPORTED notice (zero POST)
    await page.getByRole("button", { name: "Parameter List", exact: true }).click();
    const previewSummary = page.locator(".fp-preview-panel summary");
    await previewSummary.click();
    await page.getByText(/Parser 22 label CMDID server PIMS \(FunPlanMxParse\) berstatus UNSUPPORTED/).waitFor();
    await page.getByText(/Command Type: 370001/).waitFor();
    const previewRows = await page.locator(".fp-preview-table tbody tr").evaluateAll((trs) =>
      trs.map((tr) => Array.from(tr.children).map((cell) => cell.textContent.trim()))
    );
    assert.equal(previewRows.length, 3);
    // Numeric tuple order: (0,50,2) -> (0,50,10) -> (1,1,4)
    assert.deepEqual(
      previewRows.map((r) => [r[0], r[1], r[2], r[3], r[4], r[6], r[7], r[8], r[9]]),
      [
        ["1", "2", "0", "50", "CMD-B", "4", "ABCD", "0100", "—"],
        ["2", "10", "0", "50", "CMD-A", "8 (5 karakter mentah)", "00042", "0025", "REG-01 / 4 / 0x0010"],
        ["3", "4", "1", "1", "CMD-C", "2", "FF", "0000", "—"],
      ]
    );
    assert.equal(state.posts.length, 0, "opening MES preview must send 0 POST");

    // P2-03: Full 117-code 3800 picker distinguishes 38HG71 vs 38HG82 & preserves legacy/ambiguous values
    await page.getByRole("button", { name: "Row Parameter List", exact: true }).click();
    await page.getByRole("button", { name: "Ubah 1", exact: true }).click();
    const catalogSelect = page.getByLabel("Katalog 3800 (117 kode)", { exact: true });
    const optionValues = await catalogSelect.locator("option").evaluateAll((opts) =>
      opts.map((o) => ({ value: o.value, text: o.textContent.trim() }))
    );
    assert.equal(optionValues.length, 118, "117 distinct 3800 codes + 1 placeholder option");
    assert.equal(await catalogSelect.inputValue(), "3800A6", "unique value auto-reflects 3800A6");

    // Picking 38HG71 writes canonical local CODENAME
    await catalogSelect.selectOption("38HG71");
    const projectInput = page.getByLabel("Project Name", { exact: true });
    assert.equal(await projectInput.inputValue(), "多表位_MSP-F6736和ATT7039A(ABNT)功率校表");
    await page.getByText("Katalog 3800: 38HG71", { exact: true }).waitFor();

    // Picking 38HG82 writes its distinct CODENAME; duplicate English label hint appears without guessing
    await catalogSelect.selectOption("38HG82");
    assert.equal(await projectInput.inputValue(), "Multi_ExportSale6736&7039A(ABNT)AdjustBYPower");
    await page.getByText("Katalog 3800: 38HG71, 38HG82 (label duplikat; teks sumber dipertahankan).", { exact: true }).waitFor();
    assert.equal(await catalogSelect.inputValue(), "", "ambiguous value must not guess a single code");

    // Pick 38HG71 again before switching to Row 2
    await catalogSelect.selectOption("38HG71");
    assert.equal(await projectInput.inputValue(), "多表位_MSP-F6736和ATT7039A(ABNT)功率校表");

    // Row 2 has ambiguous Chinese label (38HG54, 38HG81): picker must stay unselected ("")
    await page.getByRole("button", { name: "Ubah 2", exact: true }).click();
    assert.equal(await projectInput.inputValue(), "TDK6513_标准DLMS校正");
    assert.equal(await catalogSelect.inputValue(), "", "ambiguous Chinese label must not guess 38HG54 or 38HG81");

    // Typing manual legacy value preserves verbatim & keeps picker at ""
    await projectInput.fill("Legacy-Manual-3800-Item");
    assert.equal(await catalogSelect.inputValue(), "");
    await page.getByText("Di luar katalog 3800; teks sumber dipertahankan.", { exact: true }).waitFor();

    // Switch languages en -> zh-CN -> id with 0 POST
    await page.locator("#mes-language").selectOption("en");
    await page.getByLabel("Catalog 3800 (117 codes)", { exact: true }).waitFor();
    assert.equal(await projectInput.inputValue(), "Legacy-Manual-3800-Item");
    await page.locator("#mes-language").selectOption("zh-CN");
    await page.getByLabel("3800 目录（117 项）", { exact: true }).waitFor();
    assert.equal(await projectInput.inputValue(), "Legacy-Manual-3800-Item");
    await page.locator("#mes-language").selectOption("id");
    assert.equal(state.posts.length, 0, "picking 3800 codes and switching language must send 0 POST");

    // Explicit Save sends 1 POST with exact canonical + manual values
    const saveRes = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/edit") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Simpan Function Plan", exact: true }).click();
    assert.equal((await saveRes).status(), 200);
    assert.equal(state.posts.length, 1);
    assert.deepEqual(
      state.posts[0].payload.plan.points.map((pt) => pt.values["Project Name"]),
      ["多表位_MSP-F6736和ATT7039A(ABNT)功率校表", "Legacy-Manual-3800-Item"]
    );

    // Reopen Function Plan editor after save, copy 3 collections from cross-protocol source & verify destination metadata + provenance + warning persist across copy + save + reload
    await page.getByRole("button", { name: "Ubah Function Plan", exact: true }).click();
    await copySelect.waitFor();
    await copySelect.locator("option").filter({ hasText: "RT-SRC-DLMS" }).waitFor({ state: "attached" });
    const srcValAfterSave = await copySelect.locator("option").filter({ hasText: "RT-SRC-DLMS" }).getAttribute("value");
    await copySelect.selectOption(srcValAfterSave);
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Salin ke draf", exact: true }).click();
    assert.equal(state.posts.length, 1, "Copy to draft must not auto-POST");
    assert.equal(await page.locator('[data-field="funName"]').inputValue(), "Plan Tujuan FCT");
    assert.equal(await page.getByRole("combobox", { name: "Command Type", exact: true }).inputValue(), "370001");
    // Draft-review provenance and cross-protocol non-compatibility warning remain visible immediately after Copy
    await page.locator(".fp-copy-provenance").getByText(/Tinjauan draf salinan.*RT-SRC-DLMS · R1/).waitFor();
    await page.locator(".fp-copy-provenance").getByRole("alert").filter({ hasText: /Peringatan lintas protokol \(370043 → 370001\).*tidak mengklaim kompatibilitas protokol/ }).waitFor();

    const saveCopyRes = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/edit") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Simpan Function Plan", exact: true }).click();
    assert.equal((await saveCopyRes).status(), 200);
    assert.equal(state.posts.length, 2);
    const savedCopyPlan = state.posts[1].payload.plan;
    assert.equal(savedCopyPlan.protocol, "370001");
    assert.equal(savedCopyPlan.commands.length, 2);
    assert.equal(savedCopyPlan.points.length, 1);
    assert.equal(savedCopyPlan.frames.length, 1);
    assert.equal(savedCopyPlan.commands[0].source_item_id, "PIMS-SRC-ITEM-1");
    assert.equal(savedCopyPlan.commands[1].values.source_item_id, "PIMS-SRC-ITEM-2");
    assert.equal(savedCopyPlan.commands[0].source_ref?.source_protocol, "370043");
    assert.equal(savedCopyPlan.copy_provenance?.source_route_code, "RT-SRC-DLMS");
    assert.equal(savedCopyPlan.copy_provenance?.source_route_revision, 1);
    assert.equal(savedCopyPlan.copy_provenance?.source_recipe_code, "RCP-SRC");
    assert.equal(savedCopyPlan.copy_provenance?.source_recipe_revision, 1);
    assert.equal(savedCopyPlan.copy_provenance?.source_protocol, "370043");
    assert.equal(savedCopyPlan.copy_provenance?.target_protocol, "370001");
    assert.equal(savedCopyPlan.copy_provenance?.cross_protocol, true);
    assert.equal(savedCopyPlan.copy_provenance?.review_status, "draft_review");
    assert.ok(savedCopyPlan.copy_provenance?.cross_protocol_warning);

    // After Save + readback, step card & reopened editor still show draft-review cross-protocol warning
    await page.getByRole("alert").filter({ hasText: /Salinan lintas protokol \(370043 → 370001\).*rilis rute diblokir/ }).waitFor();
    await page.getByRole("button", { name: "Ubah Function Plan", exact: true }).click();
    await page.locator(".fp-copy-provenance").getByText(/Tinjauan draf salinan.*RT-SRC-DLMS · R1.*RCP-SRC · R1/).waitFor();
    await page.locator(".fp-copy-provenance").getByRole("alert").filter({ hasText: /Peringatan lintas protokol \(370043 → 370001\).*tidak mengklaim kompatibilitas protokol/ }).waitFor();
    await page.getByRole("button", { name: "Tutup editor Function Plan", exact: true }).first().click();

    // Cross-protocol draft-review copy MUST block route release with zero release POST
    await page.getByRole("button", { name: "Rilis revisi rute", exact: true }).click();
    const releaseDialog = page.locator(".eng-release-dialog");
    await releaseDialog.waitFor();
    await releaseDialog.getByRole("alert").filter({ hasText: /Salinan Function Plan lintas protokol berstatus tinjauan draf dan memblokir rilis rute/ }).waitFor();
    await releaseDialog.getByText(/370043 → 370001/).waitFor();
    assert.equal(await releaseDialog.getByRole("button", { name: "Konfirmasi rilis", exact: true }).isDisabled(), true);
    await releaseDialog.getByRole("button", { name: "Batal", exact: true }).click();
    assert.equal(state.posts.length, 2, "blocked cross-protocol release must send 0 release POST");

    // Chained copy regression (370043 -> RT-DST 370001 -> RT-DST-CHAIN 370001): MUST preserve origin 370043, direct source revision, Write Data 0011, and block Konfirmasi rilis (0 release POST)
    await page.goto(`${origin}/#product-model/technics?revision=1&plan=30`);
    await page.getByRole("button", { name: "Ubah Function Plan", exact: true }).click();
    const chainCopySelect = page.getByLabel(/Copy Function Plan settings|Salin isi Function Plan/i);
    await chainCopySelect.waitFor();
    await chainCopySelect.locator("option").filter({ hasText: "RT-DST · R1" }).waitFor({ state: "attached" });
    const rtDstVal = await chainCopySelect.locator("option").filter({ hasText: "RT-DST · R1" }).getAttribute("value");
    await chainCopySelect.selectOption(rtDstVal);
    // P3 #4: Pre-copy preview on chained cross-protocol source MUST show 370043 -> 370001 warning BEFORE clicking Salin ke draf
    await page.getByRole("status").filter({ hasText: /Peringatan lintas protokol: plan asal memakai 370043 sedangkan tujuan memakai 370001/ }).waitFor();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Salin ke draf", exact: true }).click();
    assert.equal(state.posts.length, 2, "chained copy to draft must not auto-POST");
    await page.locator(".fp-copy-provenance").getByText(/Tinjauan draf salinan.*RT-DST · R1.*RCP-DST · R3/).waitFor();
    await page.locator(".fp-copy-provenance").getByRole("alert").filter({ hasText: /Peringatan lintas protokol \(370043 → 370001\).*tidak mengklaim kompatibilitas protokol/ }).waitFor();

    const saveChainRes = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/edit") && r.request().method() === "POST");
    const postChainRead = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/30") && r.request().method() === "GET");
    await page.getByRole("button", { name: "Simpan Function Plan", exact: true }).click();
    assert.equal((await saveChainRes).status(), 200);
    await postChainRead;
    assert.equal(state.posts.length, 3);
    const savedChainPlan = state.posts[2].payload.plan;
    assert.equal(savedChainPlan.commands[0].values["Write Data"], "0011");
    assert.equal(savedChainPlan.commands[0].source_item_id, "PIMS-SRC-ITEM-1");
    assert.equal(savedChainPlan.commands[0].source_ref?.source_protocol, "370043");
    assert.equal(savedChainPlan.commands[0].source_ref?.cross_protocol, true);
    assert.equal(savedChainPlan.copy_provenance?.source_protocol, "370043");
    assert.equal(savedChainPlan.copy_provenance?.direct_source_protocol, "370001");
    assert.equal(savedChainPlan.copy_provenance?.source_route_code, "RT-DST");
    assert.equal(savedChainPlan.copy_provenance?.source_recipe_revision, 3);
    assert.equal(savedChainPlan.copy_provenance?.origin_plan_id, "fp-src-dlms");
    assert.equal(savedChainPlan.copy_provenance?.cross_protocol, true);
    assert.equal(savedChainPlan.copy_provenance?.review_status, "draft_review");

    // Readback after chained save still shows warning & blocks Konfirmasi rilis with 0 release POST
    await page.getByRole("alert").filter({ hasText: /Salinan lintas protokol \(370043 → 370001\).*rilis rute diblokir/ }).waitFor();
    await page.getByRole("button", { name: "Rilis revisi rute", exact: true }).click();
    const chainReleaseDialog = page.locator(".eng-release-dialog");
    await chainReleaseDialog.waitFor();
    await chainReleaseDialog.getByRole("alert").filter({ hasText: /Salinan Function Plan lintas protokol berstatus tinjauan draf dan memblokir rilis rute/ }).waitFor();
    await chainReleaseDialog.getByText(/370043 → 370001/).waitFor();
    assert.equal(await chainReleaseDialog.getByRole("button", { name: "Konfirmasi rilis", exact: true }).isDisabled(), true);
    await chainReleaseDialog.getByRole("button", { name: "Batal", exact: true }).click();
    assert.equal(state.posts.length, 3, "chained cross-protocol copy must block release with 0 release POST");

    // P3 #4: Switching 2-hop copy (370043 -> 370001 -> 370001) to 370043 displays (370001 -> 370043), never (370043 -> 370043)
    await page.getByRole("button", { name: "Ubah Function Plan", exact: true }).click();
    await page.getByRole("combobox", { name: "Command Type", exact: true }).selectOption("370043");
    await page.locator(".fp-copy-provenance").getByRole("alert").filter({ hasText: /Peringatan lintas protokol \(370001 → 370043\)/ }).waitFor();
    assert.equal(await page.locator(".fp-copy-provenance").filter({ hasText: /370043 → 370043/ }).count(), 0);

    // P2 #1: Brand-new Function Plan (Buat Function Plan, protocol="") copying from chained cross-protocol draft (RT-DST 370043->370001) then picking 370001 MUST preserve origin 370043 and block release even after clearing rows
    await page.goto(`${origin}/#product-model/technics?revision=1&plan=40`);
    await page.getByRole("button", { name: "Buat Function Plan", exact: true }).click();
    const blankCopySelect = page.getByLabel(/Copy Function Plan settings|Salin isi Function Plan/i);
    await blankCopySelect.waitFor();
    await blankCopySelect.locator("option").filter({ hasText: "RT-DST · R1" }).waitFor({ state: "attached" });
    const blankSrcVal = await blankCopySelect.locator("option").filter({ hasText: "RT-DST · R1" }).getAttribute("value");
    await blankCopySelect.selectOption(blankSrcVal);
    await page.getByRole("status").filter({ hasText: /Peringatan lintas protokol: plan asal memakai 370043/ }).waitFor();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Salin ke draf", exact: true }).click();
    await page.getByLabel("Function plan name (English)", { exact: true }).fill("Blank Chained FCT EN");
    await page.getByRole("combobox", { name: "Command Type", exact: true }).selectOption("370001");
    await page.locator(".fp-copy-provenance").getByRole("alert").filter({ hasText: /Peringatan lintas protokol \(370043 → 370001\)/ }).waitFor();
    assert.equal(await page.locator(".fp-copy-provenance").filter({ hasText: /370001 → 370001/ }).count(), 0);
    // Remove all copied commands, points, and frames to prove copy_provenance alone still blocks release on 0-row plan
    for (const tabName of ["Parameter List", "Row Parameter List", "Model Test"]) {
      await page.getByRole("button", { name: tabName, exact: true }).click();
      while (await page.locator(".fun-editor table tbody tr").count() > 0) {
        await page.locator(".fun-editor table tbody tr").first().getByRole("button").click();
        await page.getByRole("button", { name: "Keluarkan baris dari draf", exact: true }).click();
      }
    }
    const saveBlankRes = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/edit") && r.request().method() === "POST");
    const postBlankRead = page.waitForResponse((r) => r.url().endsWith("/api/v1/engineering/routes/40") && r.request().method() === "GET");
    await page.getByRole("button", { name: "Simpan Function Plan", exact: true }).click();
    assert.equal((await saveBlankRes).status(), 200);
    await postBlankRead;
    const savedBlankPlan = state.posts.at(-1).payload.plan;
    assert.equal(savedBlankPlan.commands.length, 0);
    assert.equal(savedBlankPlan.copy_provenance?.source_protocol, "370043");
    assert.equal(savedBlankPlan.copy_provenance?.cross_protocol, true);
    await page.getByRole("button", { name: "Rilis revisi rute", exact: true }).click();
    const blankReleaseDialog = page.locator(".eng-release-dialog");
    await blankReleaseDialog.waitFor();
    await blankReleaseDialog.getByText(/370043 → 370001/).waitFor();
    assert.equal(await blankReleaseDialog.getByRole("button", { name: "Konfirmasi rilis", exact: true }).isDisabled(), true);
    await blankReleaseDialog.getByRole("button", { name: "Batal", exact: true }).click();
    assert.equal(state.posts.length, 4, "blank-target chained cross-protocol copy must block release with 0 release POST");

    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(desktopOverflow <= 1, `unexpected desktop overflow: ${desktopOverflow}`);
    await ctx.close();

    // 2. Mobile 375px read-only Order Route SavedFunctionPlan dialog: MES preview + UNSUPPORTED notice + persisted cross-protocol draft warning + focus containment + 0 POST
    state.writerMode = false;
    const postsBeforeRead = state.posts.length;
    const mobileCtx = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const mobilePage = await mobileCtx.newPage();
    mobilePage.setDefaultTimeout(8000);
    mobilePage.on("pageerror", (e) => errors.push(e.message));
    await mobilePage.addInitScript(() => localStorage.setItem("mes.language", "id"));

    await mobilePage.goto(`${origin}/#engineering/work-orders/technics?wo=WO-PREV-1&id=wo-prev-1`);
    await mobilePage.getByRole("button", { name: "Lihat detail Function Plan", exact: true }).click();
    const dialog = mobilePage.locator("dialog.eng-order-plan-dialog[open]");
    await dialog.waitFor();
    await dialog.locator(".fp-copy-provenance").getByText(/Tinjauan draf salinan.*RT-SRC-DLMS · R1/).waitFor();
    await dialog.locator(".fp-copy-provenance").getByRole("alert").filter({ hasText: /Peringatan lintas protokol \(370043 → 370001\)/ }).waitFor();
    await dialog.getByRole("button", { name: "Parameter List", exact: true }).click();
    await dialog.locator(".fp-preview-panel summary").click();
    await dialog.getByText(/Parser 22 label CMDID server PIMS \(FunPlanMxParse\) berstatus UNSUPPORTED/).waitFor();
    assert.equal(await dialog.locator(".fp-preview-table tbody tr").count(), 2);

    // Repeated Tab stays inside dialog even with preview expanded
    for (let i = 0; i < 25; i++) {
      await mobilePage.keyboard.press("Tab");
      const inside = await mobilePage.evaluate(() => {
        const d = document.querySelector("dialog.eng-order-plan-dialog[open]");
        return Boolean(d && d.contains(document.activeElement));
      });
      assert.equal(inside, true, `Tab #${i + 1} escaped SavedFunctionPlan dialog`);
    }
    const mobileOverflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(mobileOverflow <= 1, `unexpected 375px overflow: ${mobileOverflow}`);
    assert.equal(state.posts.length, postsBeforeRead, "read-only preview and Tab loop must send 0 POST");
    await mobileCtx.close();

    assert.deepEqual(errors, [], `unexpected pageerror: ${errors.join("; ")}`);
});
