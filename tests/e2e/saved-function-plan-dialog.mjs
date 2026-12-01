import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const assets = new URL("../../apps/portal/dist/", import.meta.url);

const model = {
  id: 1,
  code: "HXE110",
  name: "Single Phase Fixture Meter",
  revision: 1,
  status: "Released",
  spec: { phase: "1P2W", voltage: "230V" },
  routes: [
    { id: 101, code: "RT-WITH-FP", revision: 1, status: "Released", model_id: 1 },
    { id: 102, code: "RT-NO-FP", revision: 1, status: "Released", model_id: 1 },
  ],
};

const routeWithPlan = {
  id: 101,
  code: "RT-WITH-FP",
  revision: 1,
  model_revision_id: 1,
  steps: [
    {
      id: 1001,
      position: 1,
      process: "PRC-FCT",
      name: "Functional Calibration",
      flow_control: 1,
      required_for_completion: true,
      step_settings: { procedure: "FCT-01", function_software: "FixtureSoft 1.0" },
      stations: [{ code: "BENCH-01", active: true }],
      recipe: {
        code: "FP-CAL-01",
        revision: 2,
        items: [],
        commands: [
          {
            id: 501,
            position: 1,
            command_code: "CMD-001",
            request_template: {
              row_id: "r1",
              source_id: "00001",
              cmdgroup: 0,
              group_index: 1,
              source_order: 1,
              execution_way: "Write",
              command_title: "Set clock",
              data_length: 8,
              write_data: "00042",
              wait_time_raw: "0025",
              control_id: "CTRL-1",
              protocol: "370001",
            },
          },
        ],
        parameters: {
          rule_type: "370001",
          function_plan: {
            id: "PLAN-01",
            name: "Calibration Plan Alpha",
            english: "Calibration Plan Alpha EN",
            protocol: "370001",
            remark: "Read-only fixture plan",
            commands: [
              {
                id: "00001",
                values: {
                  ID: "00001",
                  CMDGROUP: "0",
                  GROUPINDEX: "1",
                  "Execution Order": "1",
                  "Command ID": "CMD-001",
                  "Command Title": "Set clock",
                  "Execution Way": "Write",
                  "Data Length": "8",
                  "Write Data": "00042",
                  "Wait Time": "0025",
                  "Control ID": "CTRL-1",
                },
              },
            ],
            points: [
              {
                id: "pt-1",
                values: {
                  "Project Name": "Basic Error",
                  "Phase Sequence": "1",
                  "Is Work": "1",
                  "Voltage": "100%",
                  "Current": "Ib",
                },
              },
            ],
            frames: [
              {
                id: "fr-1",
                values: {
                  "Frame Name": "Read Serial",
                  "Frame Data": "68 AA AA AA AA AA AA 68 11 04 33 33 34 33 AE 16",
                },
              },
            ],
          },
        },
      },
    },
  ],
};

const routeWithoutPlan = {
  id: 102,
  code: "RT-NO-FP",
  revision: 1,
  model_revision_id: 1,
  steps: [
    {
      id: 1002,
      position: 1,
      process: "PRC-PACK",
      name: "Final Packing",
      flow_control: 1,
      required_for_completion: true,
      step_settings: { procedure: "PACK-01" },
      stations: [{ code: "PACK-01", active: true }],
      recipe: null,
    },
  ],
};

const mutations = [];

function json(res, body, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const u = new URL(req.url, "http://localhost");
  if (req.method !== "GET" && req.method !== "HEAD") {
    mutations.push({ method: req.method, path: u.pathname });
    return json(res, { error: "WRITE_FORBIDDEN" }, 405);
  }
  if (u.pathname === "/api/v1/session/permissions") return json(res, ["engineering.read"]);
  if (u.pathname === "/api/v1/database-status") return json(res, { connected: true });
  if (u.pathname === "/api/v1/registers/orders") {
    const wo = u.searchParams.get("wo");
    const items = wo === "WO-WITH-FP"
      ? [{ id: 1, model_revision: 1, cells: ["WO-WITH-FP", "HXE110", "10", "Open", "2026-11-27", ""] }]
      : wo === "WO-NO-FP"
        ? [{ id: 2, model_revision: 1, cells: ["WO-NO-FP", "HXE110", "10", "Open", "2026-11-27", ""] }]
        : [];
    return json(res, { headers: ["WO", "Model", "Qty", "Status", "Date", "Notes"], items, total: items.length });
  }
  if (u.pathname === "/api/v1/registers/wo-routes") {
    const wo = u.searchParams.get("wo");
    const items = wo === "WO-WITH-FP"
      ? [{ id: 101, cells: ["WO-WITH-FP", "RT-WITH-FP", "1", "PRC-FCT", "Functional Calibration", 1] }]
      : wo === "WO-NO-FP"
        ? [{ id: 102, cells: ["WO-NO-FP", "RT-NO-FP", "1", "PRC-PACK", "Final Packing", 1] }]
        : [];
    return json(res, { headers: ["WO", "Route", "Step", "Process", "Name", "Revision"], items, total: items.length });
  }
  if (u.pathname === "/api/v1/engineering/meters/1") return json(res, model);
  if (u.pathname === "/api/v1/engineering/meter-specification") return json(res, model);
  if (u.pathname === "/api/v1/engineering/routes/101") return json(res, routeWithPlan);
  if (u.pathname === "/api/v1/engineering/routes/102") return json(res, routeWithoutPlan);
  if (u.pathname.startsWith("/api/")) return json(res, { headers: [], items: [], total: 0 });

  const asset = { "/": "index.html", "/portal.js": "portal.js", "/portal.css": "portal.css" }[u.pathname];
  if (!asset) {
    res.writeHead(404);
    return res.end();
  }
  try {
    const bytes = await readFile(new URL(asset, assets));
    res.writeHead(200, {
      "Content-Type": asset.endsWith(".js") ? "text/javascript" : asset.endsWith(".css") ? "text/css" : "text/html",
    });
    res.end(bytes);
  } catch {
    res.writeHead(503);
    res.end("Build apps/portal first");
  }
});

function installFocusAudit() {
  const hiddenFocusViolations = [];
  window.__fpFocusAudit = { hiddenFocusViolations };
  function check(reason) {
    const active = document.activeElement;
    if (active && active !== document.body && active.closest('[aria-hidden="true"]')) {
      hiddenFocusViolations.push({
        reason,
        tag: active.tagName,
        className: active.className || "",
        text: (active.textContent || "").trim().slice(0, 60),
      });
    }
  }
  document.addEventListener("focusin", () => check("focusin"), true);
  const origSetAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    origSetAttribute.call(this, name, value);
    if (name === "aria-hidden" && value === "true" && this.contains(document.activeElement)) {
      check("setAttribute aria-hidden=true");
    }
  };
}

await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const cache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const { chromium } = await import("playwright/test");
const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(7000);
  await page.addInitScript(installFocusAudit);

  const ariaWarnings = [];
  const consoleWarnings = [];
  const pageErrors = [];
  const cdp = await page.context().newCDPSession(page);
  cdp.on("Log.entryAdded", ({ entry }) => {
    if (/blocked aria-hidden/i.test(entry.text)) ariaWarnings.push(`CDP: ${entry.text}`);
  });
  await cdp.send("Log.enable");
  page.on("console", msg => {
    if (msg.type() === "warning" || msg.type() === "error") {
      consoleWarnings.push(`${msg.type()}: ${msg.text()}`);
      if (/blocked aria-hidden/i.test(msg.text())) ariaWarnings.push(`console: ${msg.text()}`);
    }
  });
  page.on("pageerror", err => pageErrors.push(err.message));

  // 1. Open WO with Saved Function Plan
  await page.addInitScript(() => localStorage.setItem("mes.language", "en"));
  await page.goto(`${origin}/#work-order/technics?wo=WO-WITH-FP`);
  const trigger = page.getByRole("button", { name: "View Function Plan details", exact: true });
  await trigger.waitFor().catch(async err => {
    console.error("PAGE_TEXT:", (await page.locator("body").innerText()).slice(0, 600));
    throw err;
  });

  // Open via pointer click
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();

  // Verify aria-labelledby and aria-describedby resolve to visible text
  const dialogA11y = await dialog.evaluate(el => {
    const labelledBy = el.getAttribute("aria-labelledby");
    const describedBy = el.getAttribute("aria-describedby");
    const labelText = labelledBy ? document.getElementById(labelledBy)?.textContent?.trim() : "";
    const descText = describedBy ? document.getElementById(describedBy)?.textContent?.trim() : "";
    const active = document.activeElement;
    return {
      tag: el.tagName,
      labelledBy,
      describedBy,
      labelText,
      descText,
      focusInsideDialog: Boolean(active && el.contains(active)),
      activeTag: active?.tagName,
      activeText: active?.textContent?.trim(),
      activeInAriaHidden: Boolean(active?.closest('[aria-hidden="true"]')),
    };
  });
  assert.ok(dialogA11y.labelledBy && dialogA11y.labelText.includes("Function Plan"), `aria-labelledby must resolve to heading: ${JSON.stringify(dialogA11y)}`);
  assert.ok(dialogA11y.describedBy && dialogA11y.descText.includes("FP-CAL-01"), `aria-describedby must resolve to description: ${JSON.stringify(dialogA11y)}`);
  assert.equal(dialogA11y.focusInsideDialog, true, `initial focus must move inside dialog: ${JSON.stringify(dialogA11y)}`);
  assert.equal(dialogA11y.activeInAriaHidden, false, "focused element must not be inside aria-hidden");

  // Verify repeated Tab and Shift+Tab keep activeElement strictly inside the open dialog (never BODY or aria-hidden)
  async function assertRepeatedTabContainment(label) {
    const seen = new Set();
    for (let i = 1; i <= 20; i++) {
      await page.keyboard.press("Tab");
      const info = await dialog.evaluate(el => {
        const a = document.activeElement;
        return {
          inDialog: Boolean(a && el.contains(a)),
          isBody: a === document.body,
          tag: a?.tagName ?? null,
          text: (a?.textContent || a?.getAttribute?.("aria-label") || a?.name || "").trim().slice(0, 40),
          inHidden: Boolean(a?.closest?.('[aria-hidden="true"]')),
        };
      });
      assert.equal(info.isBody, false, `${label} Tab #${i} must never escape to BODY: ${JSON.stringify(info)}`);
      assert.equal(info.inDialog, true, `${label} Tab #${i} must stay inside dialog: ${JSON.stringify(info)}`);
      assert.equal(info.inHidden, false, `${label} Tab #${i} must never land in aria-hidden: ${JSON.stringify(info)}`);
      seen.add(`${info.tag}:${info.text}`);
    }
    assert.ok(seen.size >= 5, `${label} repeated Tab must cycle through dialog controls: ${JSON.stringify([...seen])}`);
    for (let i = 1; i <= 20; i++) {
      await page.keyboard.press("Shift+Tab");
      const info = await dialog.evaluate(el => {
        const a = document.activeElement;
        return {
          inDialog: Boolean(a && el.contains(a)),
          isBody: a === document.body,
          tag: a?.tagName ?? null,
          text: (a?.textContent || a?.getAttribute?.("aria-label") || a?.name || "").trim().slice(0, 40),
          inHidden: Boolean(a?.closest?.('[aria-hidden="true"]')),
        };
      });
      assert.equal(info.isBody, false, `${label} Shift+Tab #${i} must never escape to BODY: ${JSON.stringify(info)}`);
      assert.equal(info.inDialog, true, `${label} Shift+Tab #${i} must stay inside dialog: ${JSON.stringify(info)}`);
      assert.equal(info.inHidden, false, `${label} Shift+Tab #${i} must never land in aria-hidden: ${JSON.stringify(info)}`);
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await assertRepeatedTabContainment("1440px Plan Detail");

  // Click all 4 tabs and verify active tab is focusable, pressed, and read-only
  const tabNames = ["Plan Detail", "Parameter List", "Row Parameter List", "Model Test"];
  for (const name of tabNames) {
    const tabBtn = dialog.getByRole("button", { name, exact: true });
    await tabBtn.focus();
    await tabBtn.click();
    assert.equal(await tabBtn.getAttribute("aria-pressed"), "true", `tab ${name} must be aria-pressed=true`);
    const activeText = await page.evaluate(() => document.activeElement?.textContent?.trim());
    assert.equal(activeText, name, `active tab ${name} must be focusable and focused`);
  }

  // Verify Parameter List row inspection is read-only and no-op update
  const paramTab = dialog.getByRole("button", { name: "Parameter List", exact: true });
  await paramTab.click();
  await dialog.getByRole("button", { name: "View 1", exact: true }).click();
  const writeDataInput = dialog.locator("input[readonly]").first();
  await writeDataInput.waitFor();
  assert.equal(await writeDataInput.getAttribute("readonly"), "", "inputs in read-only Function Plan must remain readonly");
  const selectDisabled = await dialog.locator("select").first().isDisabled();
  assert.equal(selectDisabled, true, "select controls in read-only Function Plan must remain disabled");
  assert.equal(await dialog.getByRole("button", { name: /Remove row|Keluarkan baris|Add|Tambah|Save|Simpan/i }).count(), 0, "no write buttons allowed in read-only dialog");
  await assertRepeatedTabContainment("1440px Parameter List row");

  // Verify Escape closes dialog and restores focus to trigger AFTER closing
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  const afterEscape = await page.evaluate(() => ({
    text: document.activeElement?.textContent?.trim(),
    className: document.activeElement?.className,
    openDialogs: document.querySelectorAll('dialog[open], [role="dialog"]').length,
  }));
  assert.equal(afterEscape.openDialogs, 0, "dialog must be closed after Escape");
  assert.equal(afterEscape.text, "View Function Plan details", `Escape must return focus to trigger: ${JSON.stringify(afterEscape)}`);

  // Open via keyboard Enter on trigger, select Parameter List via keyboard, close via Close button
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "Parameter List", exact: true }).focus();
  await page.keyboard.press("Enter");
  assert.equal(await dialog.getByRole("button", { name: "Parameter List", exact: true }).getAttribute("aria-pressed"), "true");
  await dialog.getByRole("button", { name: "Close Function Plan details", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "View Function Plan details", "Close button must restore focus to trigger");

  // 2. Check 375px mobile viewport without horizontal overflow across all 4 tabs
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${origin}/#engineering/work-orders/technics?wo=WO-WITH-FP`);
  const mobileTrigger = page.getByRole("button", { name: "View Function Plan details", exact: true });
  await mobileTrigger.waitFor();
  const pageOverflowBefore = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(pageOverflowBefore <= 0, `375px page must not overflow horizontally: overflow=${pageOverflowBefore}px`);

  await mobileTrigger.click();
  await dialog.waitFor();
  for (const name of tabNames) {
    await dialog.getByRole("button", { name, exact: true }).click();
    const box = await dialog.evaluate(el => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, innerWidth: window.innerWidth, docOverflow: document.documentElement.scrollWidth - window.innerWidth };
    });
    assert.ok(box.left >= -1 && box.right <= box.innerWidth + 1, `375px dialog (${name}) must fit viewport: ${JSON.stringify(box)}`);
    assert.ok(box.docOverflow <= 0, `375px document must not overflow with dialog open (${name}): ${JSON.stringify(box)}`);
  }
  await assertRepeatedTabContainment("375px Model Test");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "View Function Plan details");

  // 3. Check WO without Function Plan at 375px
  await page.goto(`${origin}/#work-order/technics?wo=WO-NO-FP`);
  await page.getByText("Final Packing").waitFor();
  assert.equal(await page.getByRole("button", { name: "View Function Plan details", exact: true }).count(), 0, "WO without Function Plan must not render trigger");
  const noFpOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(noFpOverflow <= 0, `375px WO without Function Plan must not overflow: ${noFpOverflow}px`);

  const hiddenViolations = await page.evaluate(() => window.__fpFocusAudit.hiddenFocusViolations);
  assert.deepEqual(hiddenViolations, [], `zero aria-hidden focus violations expected: ${JSON.stringify(hiddenViolations)}`);
  assert.deepEqual(ariaWarnings, [], `zero Blocked aria-hidden warnings expected: ${JSON.stringify(ariaWarnings)}`);
  assert.deepEqual(pageErrors, [], `zero pageerror expected: ${JSON.stringify(pageErrors)}`);
  assert.deepEqual(mutations, [], `zero POST/PUT/DELETE expected: ${JSON.stringify(mutations)}`);

  console.log("PASS Saved Function Plan dialog: zero aria-hidden warnings, initial/restore focus, all 4 read-only tabs, Escape, 375px no overflow, WO with & without Function Plan, zero writes");
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
