// Build apps/portal first, then run from MES: node tests/e2e/engineering-control-and-ux.mjs
import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

const prodAssets = process.env.MES_PORTAL_DIST ?? fileURLToPath(new URL("../../apps/portal/dist/", import.meta.url));
const simAssets = fileURLToPath(new URL("../../apps/portal/dist-simulator/", import.meta.url));
const browserCache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(browserCache)) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = browserCache;
}

const model4 = {
  id: 4,
  code: "DEMO-PIMS-METER-261126",
  name: "Meter contoh PIMS",
  english_name: "PIMS sample meter",
  category_code: "210001",
  pcb: "0007",
  revision: 1,
  status: "Released",
  spec: {
    phases: 1,
    serial_family: "STS",
    standard: "DEMO",
    pln_code: "00DEMO",
    wiring: "1P2W",
    connection: "DIRECT",
    voltage_ln_v: 230,
    base_current_a: 5,
    max_current_a: 60,
    frequency_hz: 50,
    active_class: "1",
    pulse_per_kwh: 1000,
    sgc: "001234",
    note: "Contoh untuk pratinjau lokal",
  },
  bom: [{material: "SEAL", per_meter: 1, scrap_pct: 0}],
  routes: [
    {id: 4, code: "DEMO-PIMS-TECHNICS", revision: 1, status: "Released", model_id: 4},
    {id: 5, code: "LEGACY-CTRL-DRAFT", revision: 2, status: "Draft", model_id: 4},
    {id: 6, code: "LEGACY-CTRL-REL", revision: 1, status: "Released", model_id: 4},
  ],
};

const routePosts = [];
const recordActionPosts = [];
const routeGets = [];
const woRouteRegisterGets = [];
const unitRegisterQueries = [];
const meterSpecQueries = [];
const conflictOnceForAction = new Set(["configure", "point", "expected"]);
let positionConflictOnce = true;

const routes = {
  4: {
    id: 4, code: "DEMO-PIMS-TECHNICS", revision: 1, status: "Released", model_id: 4, model_revision_id: 4, edit_version: 1,
    steps: [{
      id: 41, position: 1, flow_control: 1, required_for_completion: true, enabled: true,
      process: "PRC-09", name: "Functional Unit",
      step_settings: {procedure: "Inspection", function_software: "DEMO"},
      recipe_version_id: 10,
      recipe: {id: 10, code: "PLAN-DEMO", revision: 1, status: "Released", items: [], commands: []},
      stations: [{station_id: 1, code: "BENCH-PRC-09", active: true, binding_active: true, station_active: true, profile_code: "DEMO-BENCH", profile_status: "Released"}],
    }],
  },
  5: {
    id: 5, code: "LEGACY-CTRL-DRAFT", revision: 2, status: "Draft", model_id: 4, model_revision_id: 4, edit_version: 3,
    steps: [
      {
        id: 51, position: 1, flow_control: 3, required_for_completion: true, enabled: true,
        process: "PRC-08", name: "Legacy Qty Step",
        step_settings: {procedure: "Inspection", function_software: "DEMO"},
        recipe_version_id: 20,
        recipe: {
          id: 20, code: "PLAN-LEGACY-3", revision: 1, status: "Draft",
          parameters: {
            rule_type: "370001",
            function_plan: {
              id: "fp-legacy-3", name: "Legacy Plan 3", english: "Legacy Plan 3", protocol: "370001",
              commands: [{id: "9001", values: {ID: "9001", CMDGROUP: "0", "Execution Order": "0", "Command ID": "CMD-L3", "Execution Way": "Run"}}],
              points: [], frames: [],
            },
          },
          items: [
            {id: 201, position: 1, code: "LEG-PT", label: "Legacy Measurement", required: true, expected: {}, points: [{id: 301, point_code: "P1", unit: "%", lower_limit: -1, upper_limit: 1, sample_count: 1, conditions: {}}]},
            {id: 202, position: 2, code: "LEG-EX", label: "Legacy Feature", required: true, expected: {ok: true, source_id: "LEG-SRC-2"}, points: []},
          ],
          commands: [],
        },
        stations: [{
          station_id: 1, code: "BENCH-PRC-09", active: false, binding_active: true, station_active: true,
          profile_code: "DRAFT-BENCH", profile_status: "Draft", release_blocker: "STEP_OPERATION_PROFILE_NOT_RELEASED",
        }],
      },
      {
        id: 52, position: 2, flow_control: 1, required_for_completion: true, enabled: true,
        process: "PRC-09", name: "Normal Step",
        step_settings: {procedure: "Inspection", function_software: "DEMO"},
        recipe_version_id: 21,
        recipe: {
          id: 21, code: "PLAN-NORMAL", revision: 1, status: "Draft",
          parameters: {
            rule_type: "370001",
            function_plan: {
              id: "fp-normal", name: "Normal Plan", english: "Normal Plan", protocol: "370001",
              // Intentionally place row_id "10" (source_id "SRC-A") before row_id "2" (source_id "SRC-Z")
              // with equal CMDGROUP/Execution Order so SQL 0039 numeric row_id tiebreaker puts row_id "2" (SRC-Z) first.
              commands: [
                {id: "10", values: {ID: "SRC-A", source_item_id: "ITEM-A", CMDGROUP: "0", "Execution Order": "0", "Command ID": "CMD-TEN", "Execution Way": "Run"}},
                {id: "2", values: {ID: "SRC-Z", source_item_id: "ITEM-Z", CMDGROUP: "0", "Execution Order": "0", "Command ID": "CMD-TWO", "Execution Way": "Run"}},
              ],
              points: [], frames: [],
            },
          },
          items: [
            {id: 211, position: 1, code: "QA-ERR", label: "Accuracy Error", required: true, expected: {}, points: [{id: 311, point_code: "P-ERR", unit: "%", lower_limit: -1, upper_limit: 1, sample_count: 2, conditions: {load: "Ib"}}]},
            {id: 212, position: 2, code: "QA-FEAT", label: "Feature Flag", required: true, expected: {ok: true, source_id: "PIMS-SRC-9", source_item_id: "PIMS-ITEM-9"}, points: []},
          ],
          commands: [],
        },
        stations: [{station_id: 1, code: "BENCH-PRC-09", active: true, binding_active: true, station_active: true, profile_code: "DEMO-BENCH", profile_status: "Released"}],
      },
      {
        id: 53, position: 3, flow_control: 2, required_for_completion: false, enabled: true,
        process: "PRC-10", name: "Commands Only 0040 Step",
        step_settings: {procedure: "CmdOnly", function_software: "DEMO"},
        recipe_version_id: 22,
        recipe: {
          id: 22, code: "PLAN-CMD-0040", revision: 1, status: "Draft",
          parameters: {rule_type: "370001"},
          items: [
            {id: 221, position: 1, code: "ITEM-EQUAL-ID", label: "Equal ID Item", required: true, expected: {}, points: []},
            {id: 222, position: 2, code: "ITEM-NO-VAL-ID", label: "No values.ID Item", required: true, expected: {}, points: []},
          ],
          commands: [
            {
              id: 4001, position: 1, command_code: "CMD-040", delay_ms: 0, test_item_id: 221,
              request_template: {
                row_id: "2", source_id: "2", source_item_id: "PIMS-ITEM-40",
                cmdgroup: 0, group_index: 0, source_order: 0, rule_type: "370001", protocol: "370001",
                execution_way: "Run", command_title: "Probe 0040 Equal ID", write_data: "0040", wait_time: "0010", wait_time_unit: null,
              },
              response_schema: {},
            },
            {
              id: 4002, position: 2, command_code: "CMD-041", delay_ms: 0, test_item_id: 222,
              request_template: {
                row_id: "10", source_id: "10", source_item_id: "PIMS-ITEM-41",
                cmdgroup: 0, group_index: 0, source_order: 0, rule_type: "370001", protocol: "370001",
                execution_way: "Run", command_title: "Probe 0040 Peer", write_data: "0041", wait_time: "0010", wait_time_unit: null,
              },
              response_schema: {},
            },
          ],
        },
        stations: [{station_id: 1, code: "BENCH-PRC-09", active: true, binding_active: true, station_active: true, profile_code: "DEMO-BENCH", profile_status: "Released"}],
      },
    ],
  },
  6: {
    id: 6, code: "LEGACY-CTRL-REL", revision: 1, status: "Released", model_id: 4, model_revision_id: 4, edit_version: 1,
    steps: [{
      id: 61, position: 1, flow_control: 4, required_for_completion: true, enabled: true,
      process: "PRC-09", name: "Legacy Inspection Step",
      step_settings: {procedure: "Inspection", function_software: "DEMO"},
      recipe_version_id: null, recipe: null,
      stations: [{station_id: 1, code: "BENCH-PRC-09", active: true}],
    }],
  },
};

function serveDist(dir) {
  return createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname;
    const json = (status, data) => {
      res.writeHead(status, {"Content-Type": "application/json", "Cache-Control": "no-store"});
      res.end(JSON.stringify(data));
    };
    if (path === "/api/v1/session/permissions") {
      return json(200, ["engineering.create", "engineering.edit", "engineering.release", "engineering.delete"]);
    }
    if (path === "/api/v1/engineering/meters/4") return json(200, model4);
    if (path === "/api/v1/engineering/meter-specification") {
      meterSpecQueries.push(url.search);
      return json(200, model4);
    }
    if (path === "/api/v1/engineering/serial-namespaces") {
      return json(200, [{namespace: "NS-STS-01", family: "STS", profile: "STS", revision: 1}]);
    }
    if (path === "/api/v1/engineering/station-options") {
      return json(200, {stations: [{id: 1, code: "BENCH-PRC-09", name: "Bench 09"}, {id: 2, code: "BENCH-PRC-10", name: "Bench 10"}], profiles: [{id: 11, code: "DEMO-BENCH", revision: 1, operation_mode: "MANUAL", station_id: 1}, {id: 12, code: "DEMO-BENCH-2", revision: 1, operation_mode: "MANUAL", station_id: 2}]});
    }
    if (path === "/api/v1/registers/orders") {
      const wo = url.searchParams.get("wo");
      if (wo === "WO-PINNED") {
        return json(200, {headers: ["Work order", "Model"], total: 1, items: [{id: "wo-uuid-pinned", cells: ["WO-PINNED", "DEMO-PIMS-METER-261126"], model_revision: 4}]});
      }
      if (wo === "WO-UNALLOC") {
        return json(200, {headers: ["Work order", "Model"], total: 1, items: [{id: "wo-uuid-unalloc", cells: ["WO-UNALLOC", "—"], model_revision: null}]});
      }
      if (wo === "WO-FALLBACK") {
        return json(200, {headers: ["Work order", "Model"], total: 1, items: [{id: "wo-uuid-fallback", cells: ["WO-FALLBACK", "DEMO-PIMS-METER-261126"], model_revision: 4}]});
      }
      return json(200, {headers: ["Work order", "Model"], total: 1, items: [{id: "wo-uuid-pinned", cells: ["WO-PINNED", "DEMO-PIMS-METER-261126"], model_revision: 4}]});
    }
    if (path === "/api/v1/planning/work-orders/wo-uuid-pinned") {
      return json(200, {
        id: "wo-uuid-pinned", order_no: "WO-PINNED", status: "Released",
        model_revision_id: 4, route_version_id: 6,
        model: {code: "DEMO-PIMS-METER-261126", name: "Meter contoh PIMS"},
        route: {code: "LEGACY-CTRL-REL", revision: 1},
      });
    }
    if (path === "/api/v1/planning/work-orders/wo-uuid-unalloc") {
      return json(200, {
        id: "wo-uuid-unalloc", order_no: "WO-UNALLOC", status: "Draft",
        model_revision_id: null, route_version_id: null,
        model: null, route: null,
      });
    }
    if (path === "/api/v1/planning/work-orders/wo-uuid-fallback") {
      return json(404, {error: "NOT_FOUND"});
    }
    if (path === "/api/v1/registers/wo-routes") {
      const wo = url.searchParams.get("wo");
      woRouteRegisterGets.push(wo);
      // Deliberately return DEMO-PIMS-TECHNICS (route 4) for WO-PINNED to prove pinned route_version_id=6 wins!
      if (wo === "WO-PINNED") {
        return json(200, {headers: ["Work order", "Rute", "Urutan", "Kode proses", "Flow Control", "Revisi rute", "Resep uji"], total: 1, items: [{id: "1/41", cells: ["WO-PINNED", "DEMO-PIMS-TECHNICS", 1, "PRC-09", 1, 1, null]}]});
      }
      return json(200, {headers: ["Work order", "Rute", "Urutan", "Kode proses", "Flow Control", "Revisi rute", "Resep uji"], total: 1, items: [{id: "1/61", cells: [wo, "LEGACY-CTRL-REL", 1, "PRC-09", 4, 1, null]}]});
    }
    if (path === "/api/v1/registers/units") {
      unitRegisterQueries.push(url.searchParams.get("wo"));
      return json(200, {headers: ["Barcode unit", "Work order"], total: 0, items: []});
    }
    if (path === "/api/v1/registers/routes") {
      return json(200, {
        headers: ["Rute", "Revisi", "Urutan", "Kode proses", "Flow Control", "Wajib"],
        total: 2,
        items: [
          {id: "51", version: "3", cells: ["LEGACY-CTRL-DRAFT", 2, 1, "PRC-08", 3, true]},
          {id: "52", version: "3", cells: ["LEGACY-CTRL-DRAFT", 2, 2, "PRC-09", 1, true]},
        ],
      });
    }
    const routeMatch = path.match(/^\/api\/v1\/engineering\/routes\/(\d+)$/);
    if (routeMatch) {
      const id = Number(routeMatch[1]);
      routeGets.push(id);
      const r = routes[id];
      return r ? json(200, r) : json(404, {error: "NOT_FOUND"});
    }
    if (path === "/api/v1/engineering/routes/edit" && req.method === "POST") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      routePosts.push({body, idempotencyKey: req.headers["idempotency-key"]});
      const r = routes[body.route];
      if (body.action === "configure" && positionConflictOnce && body.step === 53) {
        positionConflictOnce = false;
        r.edit_version += 1;
        return json(409, {error: "ROUTE_STEP_POSITION_CONFLICT"});
      }
      if (conflictOnceForAction.has(body.action)) {
        conflictOnceForAction.delete(body.action);
        r.edit_version += 1;
        return json(409, {error: "ROUTE_VERSION_CONFLICT"});
      }
      if (body.version !== r.edit_version) {
        return json(409, {error: "ROUTE_VERSION_CONFLICT"});
      }
      if (body.action === "configure") {
        const s = r.steps.find(step => step.id === body.step);
        s.step_settings.procedure = body.procedure;
        s.flow_control = body.control;
        s.required_for_completion = body.required;
        r.edit_version += 1;
      } else if (body.action === "function_plan") {
        const s = r.steps.find(step => step.id === body.step);
        const prevCommands = s.recipe.commands ?? [];
        const sorted = [...(body.plan.commands ?? [])].sort((a, b) => {
          const ga = a.values?.CMDGROUP ? Number(a.values.CMDGROUP) : Infinity;
          const gb = b.values?.CMDGROUP ? Number(b.values.CMDGROUP) : Infinity;
          if (ga !== gb) return ga - gb;
          const ia = (a.values?.GROUPINDEX || a.values?.["Execution Order"]) ? Number(a.values.GROUPINDEX || a.values["Execution Order"]) : Infinity;
          const ib = (b.values?.GROUPINDEX || b.values?.["Execution Order"]) ? Number(b.values.GROUPINDEX || b.values["Execution Order"]) : Infinity;
          if (ia !== ib) return ia - ib;
          const na = /^\d+$/.test(a.id), nb = /^\d+$/.test(b.id);
          if (na !== nb) return na ? -1 : 1;
          if (na) return Number(a.id) - Number(b.id);
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
        s.recipe.commands = sorted.map((line, idx) => {
          const old = prevCommands.find(c => c.request_template?.row_id === line.id);
          return {
            id: old?.id ?? (4100 + idx),
            position: idx + 1,
            command_code: line.values?.["Command ID"] ?? "",
            delay_ms: 0,
            test_item_id: old?.test_item_id ?? null,
            request_template: {
              row_id: line.id,
              source_id: line.values?.ID || line.id,
              ...(line.values?.source_item_id || line.source_item_id ? { source_item_id: line.values?.source_item_id || line.source_item_id } : {}),
              cmdgroup: line.values?.CMDGROUP ? Number(line.values.CMDGROUP) : null,
              group_index: (line.values?.GROUPINDEX || line.values?.["Execution Order"]) ? Number(line.values.GROUPINDEX || line.values["Execution Order"]) : null,
              source_order: (line.values?.GROUPINDEX || line.values?.["Execution Order"]) ? Number(line.values.GROUPINDEX || line.values["Execution Order"]) : null,
              rule_type: body.plan.protocol,
              protocol: body.plan.protocol,
              execution_way: line.values?.["Execution Way"] ?? "",
              write_data: line.values?.["Write Data"] ?? "",
            },
            response_schema: {},
          };
        });
        s.recipe.parameters = {...(s.recipe.parameters || {}), function_plan: body.plan, rule_type: body.plan.protocol};
        r.edit_version += 1;
      } else if (body.action === "point") {
        const s = r.steps.find(step => step.id === body.step);
        const item = s.recipe.items.find(i => i.code === body.item);
        const pt = item.points.find(p => p.point_code === body.point);
        pt.lower_limit = body.lower != null ? Number(body.lower) : null;
        pt.upper_limit = body.upper != null ? Number(body.upper) : null;
        pt.sample_count = Number(body.samples);
        r.edit_version += 1;
      } else if (body.action === "expected") {
        const s = r.steps.find(step => step.id === body.step);
        const item = s.recipe.items.find(i => i.code === body.item);
        item.expected = body.expected;
        r.edit_version += 1;
      }
      return json(200, {id: body.route, step: body.step, edit_version: r.edit_version});
    }
    if (path === "/api/v1/records/actions" && req.method === "POST") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      recordActionPosts.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      return json(200, {ok: true});
    }
    if (path.startsWith("/api/")) return json(200, {headers: [], total: 0, items: []});
    const file = {"/": "index.html", "/portal.js": "portal.js", "/portal.css": "portal.css"}[path];
    if (!file) { res.writeHead(404); return res.end(); }
    const mime = {"/": "text/html", "/portal.js": "text/javascript", "/portal.css": "text/css"}[path];
    try {
      const bytes = await readFile(join(dir, file));
      res.writeHead(200, {"Content-Type": mime});
      res.end(bytes);
    } catch {
      json(503, {error: "Build apps/portal first"});
    }
  });
}

const prodServer = serveDist(prodAssets);
const simServer = serveDist(simAssets);
let browser;

try {
  await new Promise(resolve => prodServer.listen(0, "127.0.0.1", resolve));
  await new Promise(resolve => simServer.listen(0, "127.0.0.1", resolve));
  const prodOrigin = `http://127.0.0.1:${prodServer.address().port}`;
  const simOrigin = `http://127.0.0.1:${simServer.address().port}`;
  const {chromium} = await import("playwright");
  browser = await chromium.launch({headless: true, channel: process.env.MES_BROWSER_CHANNEL});

  const page = await browser.newPage({viewport: {width: 1440, height: 960}});
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));

  // 1. UX & layout check on #engineering/models/meter-types?revision=4
  await page.addInitScript(() => { localStorage.setItem("mes.language", "en"); });
  await page.goto(prodOrigin + "/#engineering/models/meter-types?revision=4", {waitUntil: "networkidle"});
  await page.getByRole("heading", {name: /DEMO-PIMS-METER-261126/}).waitFor();

  const layout = await page.evaluate(() => {
    const meta = document.querySelector(".eng-model-meta");
    const groups = [...document.querySelectorAll(".meter-group")];
    const disclosures = [...document.querySelectorAll(".eng-detail-sections > details.form-disclosure")];
    const bomWrap = document.querySelector(".eng-bom-table-wrap");
    const routeCard = document.querySelector(".eng-route-choice");
    const noteCard = document.querySelector(".eng-spec-note");
    const d0 = disclosures[0]?.getBoundingClientRect();
    const d1 = disclosures[1]?.getBoundingClientRect();
    return {
      hasMeta: !!meta,
      groupCount: groups.length,
      groupHasBorder: groups.length > 0 && parseFloat(getComputedStyle(groups[0]).borderTopWidth) >= 1,
      disclosureGap: d0 && d1 ? Math.round(d1.top - d0.bottom) : -1,
      hasNoteCard: !!noteCard,
      bomFocusable: bomWrap?.getAttribute("tabindex") === "0",
      hasRouteCard: !!routeCard,
    };
  });
  assert.equal(layout.hasMeta, true, "model metadata strip missing");
  assert.ok(layout.groupCount >= 5, "expected specification group cards");
  assert.equal(layout.groupHasBorder, true, "specification groups must have clear border");
  assert.ok(layout.disclosureGap >= 12, `disclosures must have clear vertical gap, got ${layout.disclosureGap}px`);
  assert.equal(layout.hasNoteCard, true, "specification note must be a distinct card");
  assert.equal(layout.bomFocusable, true, "BOM table container must be keyboard focusable");
  assert.equal(layout.hasRouteCard, true, "route list must use structured route cards");

  await page.evaluate(() => document.documentElement.setAttribute("data-appearance", "dark"));
  await page.setViewportSize({width: 390, height: 844});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "390px overflow on meter-types detail");
  await page.evaluate(() => document.documentElement.removeAttribute("data-appearance"));
  await page.setViewportSize({width: 1440, height: 960});
  console.log("PASS meter-types revision detail UX, section borders, spacing, dark mode, and 390px mobile layout");

  // 2. Legacy Control 3 step (step 51): strict read-only across ALL mutation paths -> ZERO POST
  await page.goto(prodOrigin + "/#engineering/models/meter-types?revision=4&plan=5", {waitUntil: "networkidle"});
  const controlSelect = page.locator('select[name="control"]');
  await controlSelect.waitFor();

  const checkBox = await page.locator('input[name="required"]').boundingBox();
  assert.ok(checkBox && checkBox.width <= 28 && checkBox.height <= 28, `checkbox must be compact, got ${JSON.stringify(checkBox)}`);
  const fieldsetBorder = await page.locator("fieldset.eng-step-section").evaluate(el => parseFloat(getComputedStyle(el).borderTopWidth));
  assert.ok(fieldsetBorder >= 1, "step settings fieldset must have visible border");

  // Step 51 has legacy flow_control: 3 -> STRICT READ-ONLY
  assert.equal(await controlSelect.inputValue(), "3");
  assert.equal(await controlSelect.isDisabled(), true, "legacy Control 3 step settings must be disabled/read-only");
  assert.equal(await controlSelect.getAttribute("aria-invalid"), "true");
  await page.getByRole("alert").filter({hasText: /Legacy Flow Control 3 is not supported by MES\. This step is read-only/}).waitFor();

  assert.equal(await page.getByRole("button", {name: "Save step", exact: true}).count(), 0, "Save step must be absent on legacy Control 3");
  assert.equal(await page.getByRole("button", {name: "Remove step", exact: true}).count(), 0, "Remove step must be absent on legacy Control 3");
  assert.equal(await page.getByRole("button", {name: "Unlink recipe", exact: true}).count(), 0, "Unlink recipe must be absent on legacy Control 3");
  assert.equal(await page.getByRole("button", {name: "Unbind station", exact: true}).count(), 0, "Unbind station must be absent on legacy Control 3");
  assert.equal(await page.getByText("Bind station", {exact: true}).count(), 0, "Bind station disclosure must be absent on legacy Control 3");
  assert.equal(await page.getByText("Choose Function Plan", {exact: true}).count(), 0, "Choose Function Plan disclosure must be absent on legacy Control 3");
  assert.equal(await page.getByRole("button", {name: "Save test point", exact: true}).count(), 0, "Save test point must be absent on legacy Control 3");
  assert.equal(await page.getByRole("button", {name: "Save expected result", exact: true}).count(), 0, "Save expected result must be absent on legacy Control 3");

  // Function Plan on legacy Control 3 must open read-only ONLY (no Save / Add / Copy / Remove)
  await page.getByRole("button", {name: "View Function Plan details", exact: true}).click();
  assert.equal(await page.getByRole("button", {name: "Save Function Plan", exact: true}).count(), 0, "Save Function Plan must be absent on legacy Control 3");
  assert.equal(await page.getByRole("button", {name: "Copy to draft", exact: true}).count(), 0, "Copy to draft must be absent on legacy Control 3");
  assert.equal(await page.locator('input[data-field="funName"]').getAttribute("readonly"), "", "Function Plan name must be readonly on legacy Control 3");
  await page.getByRole("button", {name: "Close Function Plan details", exact: true}).first().click();

  // Attempt programmatic form submit & Enter on every form in Step 51 -> ZERO POST
  await page.evaluate(() => {
    for (const form of document.querySelectorAll(".eng-step-inspector form")) {
      form.dispatchEvent(new Event("submit", {bubbles: true, cancelable: true}));
    }
  });
  await page.waitForTimeout(150);
  assert.equal(routePosts.length, 0, "Step 51 legacy Control 3 forms must dispatch zero POST");
  assert.equal(recordActionPosts.length, 0, "Step 51 legacy Control 3 must dispatch zero records/actions POST");

  // Release route dialog must block release AND hide Unbind station for Step 51 even when Step 51 has a profile blocker!
  await page.getByRole("button", {name: "Release route revision", exact: true}).click();
  const dialog = page.getByRole("dialog", {name: "Review route release"});
  await dialog.waitFor();
  await dialog.getByRole("alert").filter({hasText: /outside 0, 1, or 2/}).waitFor();
  assert.equal(await dialog.getByRole("button", {name: "Confirm release"}).isDisabled(), true, "Confirm release must be disabled when legacy Control 3 exists");
  assert.equal(await dialog.getByRole("button", {name: /Unbind station/i}).count(), 0, "Release dialog must NOT offer Unbind station on legacy Control 3 step");
  await dialog.evaluate(el => el.querySelector("form")?.dispatchEvent(new Event("submit", {bubbles: true, cancelable: true})));
  await page.waitForTimeout(100);
  assert.equal(routePosts.length, 0, "Release dialog submit with legacy Control 3 must dispatch zero POST");
  await page.keyboard.press("Escape");
  await dialog.waitFor({state: "hidden"});
  console.log("PASS legacy Control 3 strict read-only across step, Function Plan, point, expected, bind/unbind, remove, and release (zero POST)");

  // 3. Normal Step (step 52, flow_control 1): provenance sort/display, 409 GET-only recovery (configure/point/expected), provenance preservation, readback
  await page.getByRole("button", {name: /2\.\s*Normal Step/}).click();
  assert.equal(await controlSelect.isDisabled(), false, "Normal Control 1 step must be editable");
  assert.deepEqual(await controlSelect.locator("option").evaluateAll(opts => opts.map(o => o.value)), ["0", "1", "2"]);

  // Verify FunctionPlanEditor sorts by numeric row_id (row_id "2" -> SRC-Z before row_id "10" -> SRC-A), matching SQL 0039, while displaying source_id in "Source row ID"
  await page.getByRole("button", {name: "Edit Function Plan", exact: true}).click();
  await page.getByRole("button", {name: "Parameter List", exact: true}).click();
  const cmdSourceCells = await page.locator(".eng-fp-editor table:not(.fp-preview-table) tbody tr td:nth-child(2) code").allTextContents();
  assert.deepEqual(cmdSourceCells, ["SRC-Z", "SRC-A"], `Command table must sort by numeric row_id (matching SQL 0039) while displaying source_id, got ${JSON.stringify(cmdSourceCells)}`);
  await page.getByRole("button", {name: "Close Function Plan editor", exact: true}).first().click();

  // 3a. Configure stale 409 -> GET-only recovery (zero auto-POST), preserve draft, explicit Save on new version -> readback
  const procInput = page.locator('input[name="procedure"]');
  await procInput.fill("Draft Proc 409");
  const getsBeforeConfig409 = routeGets.length;
  await page.getByRole("button", {name: "Save step", exact: true}).click();
  await page.getByRole("alert").filter({hasText: /The route changed to version 4\. Your draft is preserved/}).waitFor();
  await page.waitForTimeout(200);
  assert.equal(routePosts.length, 1, "409 on configure must NOT auto-POST");
  assert.equal(routePosts[0].body.action, "configure");
  assert.equal(routePosts[0].body.version, 3);
  assert.ok(routeGets.length > getsBeforeConfig409, "409 on configure must run GET recovery");
  assert.equal(await procInput.inputValue(), "Draft Proc 409", "409 GET recovery must preserve unsaved procedure draft");

  // Explicit Save submits against recovered version 4 with a fresh Idempotency-Key
  await page.getByRole("button", {name: "Save step", exact: true}).click();
  await page.waitForFunction(() => document.querySelector('input[name="procedure"]')?.value === "Draft Proc 409");
  await page.waitForTimeout(300);
  assert.equal(routePosts.length, 2, "explicit Save after 409 must send second POST");
  assert.equal(routePosts[1].body.version, 4);
  assert.equal(routePosts[1].body.procedure, "Draft Proc 409");
  assert.notEqual(routePosts[0].idempotencyKey, routePosts[1].idempotencyKey, "explicit Save on new version must use fresh Idempotency-Key");
  assert.equal(routes[5].steps[1].step_settings.procedure, "Draft Proc 409");

  // 3b. Measurement point validation + stale 409 GET-only recovery + explicit Save + readback
  const lowInput = page.locator('input[name="low"]');
  const highInput = page.locator('input[name="high"]');
  const samplesInput = page.locator('input[name="samples"]');
  await lowInput.fill("5");
  await highInput.fill("1");
  await page.getByRole("button", {name: "Save test point", exact: true}).click();
  assert.equal(await highInput.getAttribute("aria-invalid"), "true", "invalid upper<lower must set aria-invalid");
  assert.equal(routePosts.length, 2, "invalid bounds must send zero POST");

  await lowInput.fill("-0.5");
  await highInput.fill("0.5");
  await samplesInput.fill("4");
  const getsBeforePoint409 = routeGets.length;
  await page.getByRole("button", {name: "Save test point", exact: true}).click();
  await page.getByRole("alert").filter({hasText: /The route changed to version 6\. Your draft is preserved/}).waitFor();
  await page.waitForTimeout(200);
  assert.equal(routePosts.length, 3, "409 on point must NOT auto-POST");
  assert.equal(routePosts[2].body.action, "point");
  assert.equal(routePosts[2].body.version, 5);
  assert.ok(routeGets.length > getsBeforePoint409, "409 on point must run GET recovery");
  assert.equal(await lowInput.inputValue(), "-0.5", "409 GET recovery must preserve low draft");
  assert.equal(await highInput.inputValue(), "0.5", "409 GET recovery must preserve high draft");
  assert.equal(await samplesInput.inputValue(), "4", "409 GET recovery must preserve samples draft");

  await page.getByRole("button", {name: "Save test point", exact: true}).click();
  await page.waitForTimeout(300);
  assert.equal(routePosts.length, 4);
  assert.equal(routePosts[3].body.action, "point");
  assert.equal(routePosts[3].body.version, 6);
  assert.equal(routePosts[3].body.samples, 4);
  assert.equal(routes[5].steps[1].recipe.items[0].points[0].lower_limit, -0.5);
  assert.equal(routes[5].steps[1].recipe.items[0].points[0].sample_count, 4);

  // 3c. Expected JSON provenance preservation (source_id & source_item_id) + stale 409 GET-only recovery + explicit Save + readback
  const expectedArea = page.locator('textarea[name="expected"]');
  await page.getByText(/Provenance keys \(source_id, source_item_id\) are preserved/).waitFor();
  await expectedArea.fill('{"ok": false}');
  const getsBeforeExpected409 = routeGets.length;
  await page.getByRole("button", {name: "Save expected result", exact: true}).click();
  await page.getByRole("alert").filter({hasText: /The route changed to version 8\. Your draft is preserved/}).waitFor();
  await page.waitForTimeout(200);
  assert.equal(routePosts.length, 5, "409 on expected must NOT auto-POST");
  assert.equal(routePosts[4].body.action, "expected");
  assert.equal(routePosts[4].body.version, 7);
  assert.deepEqual(routePosts[4].body.expected, {ok: false, source_id: "PIMS-SRC-9", source_item_id: "PIMS-ITEM-9"}, "expected submit must preserve source_id & source_item_id");
  assert.ok(routeGets.length > getsBeforeExpected409, "409 on expected must run GET recovery");
  assert.equal(await expectedArea.inputValue(), '{"ok": false}', "409 GET recovery must preserve expected textarea draft");

  await page.getByRole("button", {name: "Save expected result", exact: true}).click();
  await page.waitForTimeout(300);
  assert.equal(routePosts.length, 6);
  assert.equal(routePosts[5].body.action, "expected");
  assert.equal(routePosts[5].body.version, 8);
  assert.deepEqual(routePosts[5].body.expected, {ok: false, source_id: "PIMS-SRC-9", source_item_id: "PIMS-ITEM-9"});
  assert.deepEqual(routes[5].steps[1].recipe.items[1].expected, {ok: false, source_id: "PIMS-SRC-9", source_item_id: "PIMS-ITEM-9"});
  const readbackJson = JSON.parse(await page.locator('textarea[name="expected"]').inputValue());
  assert.deepEqual(readbackJson, {ok: false, source_id: "PIMS-SRC-9", source_item_id: "PIMS-ITEM-9"}, "readback after Save must retain source_id & source_item_id");

  // Control 0 disables required
  await controlSelect.selectOption("0");
  assert.equal(await page.locator('input[name="required"]').isDisabled(), true);
  assert.equal(await page.locator('input[name="required"]').isChecked(), false);
  console.log("PASS 409 GET-only recovery (configure/point/expected), provenance preservation, row_id/source_id sort alignment, and Control 0/1/2");

  // 3d. Step 53 (migration 0040 + Code Reviewer P2): editing Source row ID when initial row_id === source_id AND fallback without values.ID must preserve runtime row_id, sequence order, and test_item_id linkage across Save + readback (1 POST per Save)
  await page.getByRole("button", {name: /3\.\s*Commands Only 0040 Step/}).click();
  await page.getByRole("button", {name: "Edit Function Plan", exact: true}).click();
  await page.getByLabel("Function plan name (English)", {exact: true}).fill("PLAN-CMD-0040 EN");
  await page.getByRole("button", {name: "Parameter List", exact: true}).click();
  // Row 1 initially has row_id="2" === source_id="2" and test_item_id=221
  await page.getByRole("button", {name: "Edit 1", exact: true}).click();
  const srcRowInput = page.getByLabel("Source row ID", {exact: true});
  assert.equal(await srcRowInput.inputValue(), "2");
  // P2 #2: Clearing Source row ID to "" must be rejected with 0 POST and focus/aria-invalid on the input
  await srcRowInput.fill("");
  const postsBeforeEmptyId = routePosts.length;
  await page.getByRole("button", {name: "Save Function Plan", exact: true}).click();
  await page.getByRole("alert").filter({hasText: /Source row ID is required and must be unique/}).waitFor();
  assert.equal(routePosts.length, postsBeforeEmptyId, "empty Source row ID must be rejected with 0 POST");
  assert.equal(await srcRowInput.getAttribute("aria-invalid"), "true", "empty Source row ID must mark input aria-invalid=true");
  assert.equal(await srcRowInput.evaluate(el => document.activeElement === el), true, "empty Source row ID validation must focus input");

  await srcRowInput.fill("PIMS-RENAMED-Z");
  const postsBeforeRename1 = routePosts.length;
  await page.getByRole("button", {name: "Save Function Plan", exact: true}).click();
  await page.getByRole("status").filter({hasText: "Function Plan saved."}).waitFor();
  assert.equal(routePosts.length, postsBeforeRename1 + 1, "Saving renamed source label must send exactly 1 POST");
  const fpPost = routePosts.at(-1);
  assert.equal(fpPost.body.action, "function_plan");
  assert.equal(fpPost.body.step, 53);
  assert.equal(fpPost.body.plan.commands[0].id, "2", "runtime row_id must remain '2' when initial row_id === source_id");
  assert.equal(fpPost.body.plan.commands[0].values.ID, "PIMS-RENAMED-Z", "edited label updates values.ID only");
  assert.equal(fpPost.body.plan.commands[0].values.source_item_id, "PIMS-ITEM-40", "source_item_id must round-trip for migration 0040");
  // Sequence order stays row_id "2" (pos 1) before row_id "10" (pos 2), and test_item_id=221 survives readback
  assert.deepEqual(routes[5].steps[2].recipe.commands.map(c => [c.position, c.request_template.row_id, c.request_template.source_id, c.test_item_id]), [
    [1, "2", "PIMS-RENAMED-Z", 221],
    [2, "10", "10", 222],
  ]);
  // Fallback case: stored function_plan row without values.ID key (row 2 has id="10" only)
  delete routes[5].steps[2].recipe.parameters.function_plan.commands[1].values.ID;
  await page.getByRole("button", {name: /2\.\s*Normal Step/}).click();
  await page.getByRole("button", {name: /3\.\s*Commands Only 0040 Step/}).click();
  await page.getByRole("button", {name: "Edit Function Plan", exact: true}).click();
  await page.getByRole("button", {name: "Parameter List", exact: true}).click();
  await page.getByRole("button", {name: "Edit 2", exact: true}).click();
  const fallbackSrcInput = page.getByLabel("Source row ID", {exact: true});
  assert.equal(await fallbackSrcInput.inputValue(), "10");
  await fallbackSrcInput.fill("PIMS-FALLBACK-A");
  const postsBeforeRename2 = routePosts.length;
  await page.getByRole("button", {name: "Save Function Plan", exact: true}).click();
  await page.getByRole("status").filter({hasText: "Function Plan saved."}).waitFor();
  assert.equal(routePosts.length, postsBeforeRename2 + 1, "Saving fallback-without-values.ID rename must send exactly 1 POST");
  const fpPost2 = routePosts.at(-1);
  assert.equal(fpPost2.body.plan.commands[1].id, "10", "runtime row_id must remain '10' when values.ID was initially absent");
  assert.equal(fpPost2.body.plan.commands[1].values.ID, "PIMS-FALLBACK-A", "fallback rename writes values.ID without mutating row_id");
  assert.deepEqual(routes[5].steps[2].recipe.commands.map(c => [c.position, c.request_template.row_id, c.request_template.source_id, c.test_item_id]), [
    [1, "2", "PIMS-RENAMED-Z", 221],
    [2, "10", "PIMS-FALLBACK-A", 222],
  ]);
  // Full page reload UI readback: verify order (pos 1 then 2), renamed source labels, and intact test_item_id links in rendered Parameter List
  await page.reload({waitUntil: "networkidle"});
  await page.getByRole("button", {name: /3\.\s*Commands Only 0040 Step/}).click();
  await page.locator("details summary").filter({hasText: /Parameter List/i}).click();
  const readbackCmdRows = await page.locator(".eng-cmd-table tbody tr").evaluateAll(trs =>
    trs.map(tr => Array.from(tr.children).map(td => td.textContent.trim()))
  );
  assert.deepEqual(
    readbackCmdRows.map(r => [r[0], r[1], r[4], r[12]]),
    [
      ["1", "PIMS-RENAMED-Z", "CMD-040", "#221 · ITEM-EQUAL-ID"],
      ["2", "PIMS-FALLBACK-A", "CMD-041", "#222 · ITEM-NO-VAL-ID"],
    ],
    "reloaded UI Parameter List must preserve MES sequence order and linked test_item_id after label edits",
  );
  // Invalid/duplicate runtime row_id guard: editing Source row ID label must NEVER rewrite row_id; Save must reject with validation error & 0 POST, keeping saved linkage intact
  const savedSnapshotBeforeDup = structuredClone(routes[5].steps[2].recipe);
  routes[5].steps[2].recipe.parameters.function_plan.commands[1].id = "2";
  await page.reload({waitUntil: "networkidle"});
  await page.getByRole("button", {name: /3\.\s*Commands Only 0040 Step/}).click();
  await page.getByRole("button", {name: "Edit Function Plan", exact: true}).click();
  await page.getByRole("button", {name: "Parameter List", exact: true}).click();
  await page.getByRole("button", {name: "Edit 2", exact: true}).click();
  await page.getByLabel("Source row ID", {exact: true}).fill("DISTINCT-LABEL-NEVER-FIXES-DUP-ROWID");
  const postsBeforeDupReject = routePosts.length;
  await page.getByRole("button", {name: "Save Function Plan", exact: true}).click();
  await page.getByRole("alert").filter({hasText: /Command row runtime ID \(row_id\) is invalid or duplicated/}).waitFor();
  assert.equal(routePosts.length, postsBeforeDupReject, "duplicate runtime row_id must be rejected with 0 POST even after editing Source row ID label");
  assert.deepEqual(routes[5].steps[2].recipe.commands, savedSnapshotBeforeDup.commands, "saved linkage must remain untouched after rejected save");
  routes[5].steps[2].recipe = savedSnapshotBeforeDup;
  await page.reload({waitUntil: "networkidle"});
  await page.getByRole("button", {name: /3\.\s*Commands Only 0040 Step/}).click();

  const posProcInput = page.locator('input[name="procedure"]');
  await posProcInput.fill("CmdOnly Revised");
  await page.getByRole("button", {name: "Save step", exact: true}).click();
  await page.getByRole("alert").filter({hasText: /Your draft is preserved/}).waitFor();
  assert.equal(await posProcInput.inputValue(), "CmdOnly Revised", "ROUTE_STEP_POSITION_CONFLICT 409 must preserve draft via GET-only recovery");
  console.log("PASS migration 0040 provenance round-trip (equal-ID & no-values.ID row_id preservation, order & test_item_id intact) and ROUTE_STEP_POSITION_CONFLICT 409 recovery");

  // 4. ReadOnly flow & WO Pinned Identity (OrderRouteReview: primary route_version_id, unallocated, and explicit fallback)
  await page.goto(prodOrigin + "/#product-model/technics?revision=4&plan=6", {waitUntil: "networkidle"});
  await page.getByRole("alert").filter({hasText: /Legacy Flow Control 4 is not supported by MES/}).waitFor();
  await page.getByText(/4 · Unsupported by MES/).first().waitFor();

  // 4a. WO-PINNED uses pinned route_version_id=6 & model_revision_id=4 as primary authority (does NOT call wo-routes!)
  woRouteRegisterGets.length = 0;
  meterSpecQueries.length = 0;
  await page.goto(prodOrigin + "/#engineering/work-orders/technics?wo=WO-PINNED&id=wo-uuid-pinned", {waitUntil: "networkidle"});
  await page.getByText(/Route version ID: 6/).waitFor();
  await page.getByText(/Model revision ID: 4/).waitFor();
  await page.getByText(/4 · Unsupported by MES/).first().waitFor();
  assert.equal(woRouteRegisterGets.length, 0, "Pinned WO must NOT fall back to registers/wo-routes when planning/work-orders/{id} succeeds");
  assert.equal(await page.getByText(/wo-routes register fallback/).count(), 0, "Pinned WO must NOT show register fallback notice");
  // Open specification disclosure and confirm lookup used pinned revision=4
  await page.getByText("Specification summary", {exact: true}).first().click();
  await page.waitForTimeout(200);
  assert.ok(meterSpecQueries.some(q => q.includes("revision=4")), `MeterSpecification must use pinned revision=4, got ${JSON.stringify(meterSpecQueries)}`);

  // 4b. WO-UNALLOC (route_version_id=null) shows clear unallocated status without wo-routes fallback
  woRouteRegisterGets.length = 0;
  await page.goto(prodOrigin + "/#engineering/work-orders/technics?wo=WO-UNALLOC&id=wo-uuid-unalloc", {waitUntil: "networkidle"});
  await page.getByText(/does not have a pinned model revision or route yet/).waitFor();
  assert.equal(woRouteRegisterGets.length, 0, "Unallocated WO must NOT call registers/wo-routes");

  // 4c. WO-FALLBACK (planning/work-orders/{id} -> 404) explicitly announces register fallback
  woRouteRegisterGets.length = 0;
  await page.goto(prodOrigin + "/#engineering/work-orders/technics?wo=WO-FALLBACK", {waitUntil: "networkidle"});
  await page.getByRole("status").filter({hasText: /wo-routes register fallback/}).waitFor();
  await page.getByText(/4 · Unsupported by MES/).first().waitFor();
  assert.ok(woRouteRegisterGets.includes("WO-FALLBACK"), "Fallback WO must query registers/wo-routes");
  // 4d. URL ?wo=WO-MISMATCH&id=wo-uuid-pinned aligns BOTH route & units panels to canonical WO-PINNED and warns explicitly
  unitRegisterQueries.length = 0;
  await page.goto(prodOrigin + "/#engineering/work-orders/technics?wo=WO-MISMATCH&id=wo-uuid-pinned", {waitUntil: "networkidle"});
  await page.getByRole("alert").filter({hasText: /WO-MISMATCH.*WO-PINNED/}).waitFor();
  await page.getByText(/Route version ID: 6/).waitFor();
  await page.getByText("Unit list", {exact: true}).first().click();
  await page.waitForTimeout(200);
  assert.ok(unitRegisterQueries.includes("WO-PINNED"), `Units panel must use canonical WO-PINNED, got ${JSON.stringify(unitRegisterQueries)}`);
  assert.ok(!unitRegisterQueries.includes("WO-MISMATCH"), `Units panel must NOT query mismatched URL wo, got ${JSON.stringify(unitRegisterQueries)}`);
  // 4e. The standard WO caller must apply the same canonical identity, not only
  // the engineering caller. This is a second URL caller fixture for ?wo=A&id=B.
  woRouteRegisterGets.length = 0;
  unitRegisterQueries.length = 0;
  await page.goto(prodOrigin + "/#work-order/technics?wo=WO-MISMATCH&id=wo-uuid-pinned", {waitUntil: "networkidle"});
  await page.getByRole("alert").filter({hasText: /WO-MISMATCH.*WO-PINNED/}).waitFor();
  await page.getByText(/Route version ID: 6/).waitFor();
  assert.equal(woRouteRegisterGets.length, 0, "Standard WO caller must use pinned detail, not mismatched fallback");
  await page.getByText("Unit list", {exact: true}).first().click();
  await page.waitForTimeout(200);
  assert.ok(unitRegisterQueries.includes("WO-PINNED"), `Standard caller units must use canonical WO-PINNED, got ${JSON.stringify(unitRegisterQueries)}`);
  assert.ok(!unitRegisterQueries.includes("WO-MISMATCH"), `Standard caller units must not query mismatched URL wo, got ${JSON.stringify(unitRegisterQueries)}`);
  console.log("PASS WO pinned route_version_id/model_revision_id primary authority, mismatch canonicalization across engineering and standard callers, unallocated state, and explicit register fallback");

  // Check i18n ID & zh-CN on meter-types?revision=4
  await page.goto(prodOrigin + "/#engineering/models/meter-types?revision=4", {waitUntil: "networkidle"});
  await page.locator("#mes-language").selectOption("id");
  await page.getByText("Catatan spesifikasi", {exact: true}).waitFor();
  await page.locator("#mes-language").selectOption("zh-CN");
  await page.getByText("规格备注", {exact: true}).waitFor();
  console.log("PASS i18n switching (en / id / zh-CN) preserves labels on meter-types revision view");

  // 5. Simulator TechnicsEditor & ReleaseConfiguration: legacy Control 3/4 strictly read-only, click & Enter -> zero revision
  const simPage = await browser.newPage({viewport: {width: 1440, height: 960}});
  simPage.on("pageerror", err => errors.push(err.message));
  await simPage.addInitScript(() => { localStorage.setItem("mes.language", "id"); });
  await simPage.goto(simOrigin + "/#set-parameter/alur", {waitUntil: "networkidle"});

  await simPage.getByRole("button", {name: "HXE12-1 Technical process plan", exact: true}).click();
  await simPage.getByLabel("Pohon proses").getByRole("button", {name: /^Err cek/}).click();
  const techControl = simPage.locator('[data-field="control"]');
  assert.deepEqual(
    await techControl.locator("option").evaluateAll(opts => opts.map(o => o.value)),
    ["", "0", "1", "2"],
    "TechnicsEditor must only expose '', '0', '1', '2' as active options"
  );

  // Inject legacy draft containing Control "3" and "4" into sessionStorage + IndexedDB
  await simPage.evaluate(async () => {
    const legacyProfile = {
      id: "legacy-ctrl-route",
      section: "alur",
      revision: 1,
      name: "Legacy PIMS Route",
      owner: "HXE12CP",
      values: {},
      savedAt: "2026-11-26T00:00:00.000Z",
      rows: [
        {id: "row-c3", values: {tfCode: "400001", tfName: "Legacy Qty", order: "100", control: "3"}},
        {id: "row-c4", values: {tfCode: "400002", tfName: "Legacy Insp", order: "200", control: "4"}},
      ],
    };
    sessionStorage.setItem("mes.parameters.edit.alur", JSON.stringify(legacyProfile));
    await new Promise((resolve, reject) => {
      const req = indexedDB.open("hexing-mes-parameter-drafts", 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains("revisions")) req.result.createObjectStore("revisions", {keyPath: ["id", "revision"]}); };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("revisions", "readwrite");
        tx.objectStore("revisions").put(legacyProfile);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    });
  });

  await simPage.reload({waitUntil: "networkidle"});
  await simPage.getByLabel("Pohon proses").getByRole("button", {name: /^Legacy Qty/}).click();
  await simPage.getByRole("alert").filter({hasText: /Flow Control 3 dari data lama tidak didukung MES\. Langkah ini bersifat hanya baca/}).waitFor();
  // Legacy Control 3 row must be strictly read-only: no editable tfName, no control select, no Add Function Plan, no Add subprocess
  assert.equal(await simPage.locator('[data-field="control"]').count(), 0, "legacy Control 3 row must be read-only (no control select)");
  assert.equal(await simPage.locator('[data-field="tfName"]').count(), 0, "legacy Control 3 row must be read-only (no tfName input)");
  assert.equal(await simPage.getByRole("button", {name: "Tambah Function Plan"}).count(), 0, "legacy Control 3 row must not offer Tambah Function Plan");
  assert.equal(await simPage.getByRole("button", {name: "Tambah subproses"}).count(), 0, "legacy Control 3 row must not offer Tambah subproses");

  // Edit plan name & attempt save via click AND Enter -> blocked, ZERO revision bump
  const planNameInput = simPage.locator('[data-field="name"]');
  await planNameInput.fill("Legacy PIMS Route Edited");
  await planNameInput.press("Enter");
  await simPage.getByRole("alert").filter({hasText: /Flow Control di luar 0, 1, atau 2 tidak didukung MES/}).waitFor();
  assert.equal(await simPage.locator(".param-history summary").textContent(), "Riwayat revisi (1)", "Enter save on legacy 3/4 draft must create zero revision");
  await simPage.getByRole("button", {name: "Simpan draf"}).click();
  await simPage.getByRole("alert").filter({hasText: /Flow Control di luar 0, 1, atau 2 tidak didukung MES/}).waitFor();
  assert.equal(await simPage.locator(".param-history summary").textContent(), "Riwayat revisi (1)", "Click save on legacy 3/4 draft must create zero revision");

  // Check ReleaseConfiguration preview flags legacy 3/4
  await simPage.goto(simOrigin + "/#engineering/parameters/release", {waitUntil: "networkidle"});
  await simPage.getByRole("combobox", {name: "Revisi rute", exact: true}).selectOption("legacy-ctrl-route@1");
  await simPage.getByRole("button", {name: "Tinjau paket rilis", exact: true}).click();
  await simPage.getByRole("alert").filter({hasText: /Flow Control di luar 0, 1, atau 2/}).waitFor();
  await simPage.getByText(/3 · Control \(Qty\) · Tidak didukung MES/).waitFor();
  await simPage.getByText(/4 · Control \(Inspection\) · Tidak didukung MES/).waitFor();
  console.log("PASS simulator TechnicsEditor strict read-only (click & Enter zero revision) and ReleaseConfiguration legacy 3/4 flags");

  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join("; ")}`);
  await simPage.close();
  await page.close();
  console.log("ALL CHECKS PASSED");
} finally {
  if (browser) await browser.close();
  prodServer.closeAllConnections();
  prodServer.close();
  simServer.closeAllConnections();
  simServer.close();
}
