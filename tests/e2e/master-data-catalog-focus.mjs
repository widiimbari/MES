// After building apps/portal, run from the repo root: node tests/e2e/master-data-catalog-focus.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const families = [
  { code: "ELECTRICITY_METER", name: "Electricity Meter" },
  { code: "DCU", name: "DCU" },
];
const meterFamily = {
  code: "ELECTRICITY_METER",
  name: "Electricity Meter",
  version: 1,
  fields: [
    { key: "pln_code", label: "Kode PLN", kind: "text", unit: "", required: false },
    { key: "serial_family", label: "Profil serial", kind: "choice", core: true, allowed: ["STS", "NON_STS"], options: ["STS", "NON_STS"] },
  ],
};
const dcuFamily = {
  code: "DCU",
  name: "DCU",
  version: 3,
  fields: [
    {
      key: "meter_interface",
      label: "Antarmuka meter",
      kind: "choice",
      unit: "",
      required: true,
      options: ["RS-485", "PLC", "RF"],
    },
    {
      key: "legacy_finish",
      label: "Legacy finish",
      kind: "choice",
      unit: "",
      required: false,
      options: ["Blue", " Blue ", "0003"],
    },
    {
      key: "tab_variants",
      label: "Tab variants",
      kind: "choice",
      unit: "",
      required: false,
      options: ["\tBlue", "Blue\t", " 00071 ", "00071"],
    },
    { key: "custom_profile", label: "Custom profile", kind: "choice", options: ["NON_STS", "Non-STS"] },
  ],
};
const choiceLists = [
  { id: "SYN_IFACE", name: "Synthetic interface", version: 1, items: ["RS-485", "PLC"] },
  { id: "SYN_EDGE", name: "Synthetic edge", version: 1, items: ["Blue", " Blue ", "0003"] },
  { id: "SYN_TABS", name: "Synthetic tabs", version: 1, items: ["\tBlue", "Blue\t", " 00071 ", "00071"] },
  { id: "SYN_PROFILE", name: "Synthetic profile values", version: 1, items: ["NON_STS", "Non-STS"] },
];

const assets = new URL("../../apps/portal/dist/", import.meta.url);
const app = createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  const json = (value, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(value));
  };
  if (path.endsWith("/session/permissions")) return json(["engineering.edit", "engineering.create", "engineering.delete"]);
  if (path.endsWith("/engineering/product-families")) return json(families);
  if (path.endsWith("/engineering/product-families/ELECTRICITY_METER")) return json(meterFamily);
  if (path.endsWith("/engineering/product-families/DCU")) return json(dcuFamily);
  if (path.endsWith("/engineering/choice-lists") && req.method === "GET") return json(choiceLists);
  if (path.endsWith("/engineering/product-master") && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body);
    return json({ key: payload.field?.key ?? "ok", version: 4 });
  }
  if (path.endsWith("/engineering/choice-lists") && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body);
    if (payload.id === "SYN_TABS" && payload.action === "remove_item") {
      const target = choiceLists.find((l) => l.id === "SYN_TABS");
      if (target) {
        target.items = target.items.filter((v) => v !== payload.value);
        target.version++;
      }
    }
    return json({ id: payload.id ?? "SYN_NEW" });
  }
  if (path.startsWith("/api/")) return json({ units: [], registered: 0, runs: 0, passed: 0, failed: 0, refused: 0, items: [] });
  const asset = { "/": "index.html", "/portal.js": "portal.js", "/portal.css": "portal.css" }[path];
  if (!asset) {
    res.writeHead(404);
    return res.end();
  }
  try {
    const bytes = await readFile(new URL(asset, assets));
    res.setHeader("Content-Type", asset.endsWith(".js") ? "text/javascript" : asset.endsWith(".css") ? "text/css" : "text/html");
    res.end(bytes);
  } catch {
    res.writeHead(503);
    res.end("Build apps/portal first");
  }
});

await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${app.address().port}`;
const masterUrl = `${origin}/#engineering/models/product-master`;

function activeSummary(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    return {
      tag: el.tagName,
      name: el.getAttribute("name"),
      role: el.getAttribute("role"),
      tabIndex: el.getAttribute("tabindex"),
      className: el.className,
      text: (el.textContent ?? "").trim(),
      disabled: "disabled" in el ? Boolean(el.disabled) : false,
      inStatus: Boolean(el.closest('[role="status"]')),
    };
  });
}

async function openDcuMeterInterface(page, { editable, failCount = 1 }) {
  const posts = [];
  const errors = [];
  let catalogGets = 0;
  let releaseHold = null;
  let markHoldStarted = null;
  let holdStarted = null;
  let nextHold = null;
  const resetHold = () => {
    nextHold = new Promise((resolve) => { releaseHold = resolve; });
    holdStarted = new Promise((resolve) => { markHoldStarted = resolve; });
  };
  resetHold();

  page.setDefaultTimeout(6000);
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("request", (req) => {
    if (req.method() === "POST") posts.push({ url: req.url(), body: req.postDataJSON() });
  });
  await page.route("**/api/v1/session/permissions", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(editable ? ["engineering.edit", "engineering.create", "engineering.delete"] : []),
    })
  );
  await page.route("**/api/v1/engineering/choice-lists", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    catalogGets++;
    if (catalogGets <= failCount) {
      return route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
    }
    if (catalogGets === failCount + 1) {
      markHoldStarted();
      await nextHold;
    }
    return route.continue();
  });

  await page.goto(masterUrl);
  const familySelect = page.locator(".pm-family-control select");
  await familySelect.waitFor();
  await familySelect.selectOption("DCU");
  await page.locator(".pm-list button").filter({ hasText: /Meter interface|Antarmuka meter/i }).click();
  await page.locator(".pm-editor .alert button").waitFor();

  return {
    posts,
    errors,
    getCatalogGets: () => catalogGets,
    waitHold: () => holdStarted,
    releaseHold: () => releaseHold(),
  };
}

const cache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const { chromium } = await import("playwright");
const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });

async function masterCase(name, check) {
  await test(name, async () => {
    const page = await browser.newPage();
    const posts = [];
    page.on("request", req => { if (req.method() === "POST") posts.push(req.postDataJSON()); });
    try {
      await page.goto(masterUrl);
      await check(page, posts);
    } finally {
      await page.close();
    }
  });
}

async function openCreateList(page) {
  await page.locator(".pm-view-switch button").nth(1).click();
  await page.locator(".pm-catalog-head .pm-add").click();
  const dialog = page.getByRole("dialog");
  assert.equal(await dialog.locator('input[name="id"]').count(), 0);
  await dialog.locator('[name="name"]').fill("QA list");
  return dialog;
}

async function assertFieldError(field, alert) {
  assert.equal(await field.getAttribute("aria-invalid"), "true");
  const descriptions = (await field.getAttribute("aria-describedby") ?? "").split(/\s+/);
  assert.ok(descriptions.includes(await alert.getAttribute("id")));
}

try {
  await masterCase("Initial values distinguish newlines, an empty textarea and blank separators", async (page, posts) => {
    let dialog = await openCreateList(page);
    const items = dialog.locator('[name="items"]');
    await items.fill("\n\n");
    await dialog.locator("button.primary").click();
    assert.equal(posts.length, 0, "newlines alone must not create a list");
    await assertFieldError(items, dialog.getByRole("alert"));
    assert.equal(await items.evaluate(el => el === document.activeElement), true);

    await items.fill("");
    await dialog.locator("button.primary").click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(posts[0].items, []);
    assert.equal(Object.hasOwn(posts[0], "id"), false);

    dialog = await openCreateList(page);
    await dialog.locator('[name="items"]').fill(" 00127 \n\nQA Blue\nQA  Blue\n");
    await dialog.locator("button.primary").click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(posts.map(p => p.items), [[], ["00127", "QA Blue", "QA  Blue"]]);
  });

  await masterCase("A name edit keeps the duplicate initial-value error on its textarea", async (page, posts) => {
    const dialog = await openCreateList(page);
    const items = dialog.locator('[name="items"]');
    await items.fill("Blue\n Blue ");
    await dialog.locator("button.primary").click();
    await assertFieldError(items, dialog.getByRole("alert"));
    await dialog.locator('[name="name"]').fill("Renamed");
    await assertFieldError(items, dialog.getByRole("alert"));
    assert.equal(posts.length, 0);
    await items.fill("Blue\nGreen");
    assert.equal(await items.getAttribute("aria-invalid"), null);
    await dialog.locator("button.primary").click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(posts.map(p => [p.name, p.items]), [["Renamed", ["Blue", "Green"]]]);
  });

  await masterCase("New attribute uses a generated key and duplicate options focus the editable value", async (page, posts) => {
    await page.locator(".pm-family-control select").selectOption("DCU");
    await page.locator(".pm-catalog-head .pm-add").click();
    const editor = page.locator("form.pm-editor");
    assert.equal(await editor.locator('[name="key"]').count(), 0);
    await editor.locator('[name="label"]').fill("QA field");
    await editor.locator('select[id$="kind"]').selectOption("choice");
    const pending = editor.locator(".pm-option-entry input");
    await pending.fill("00073");
    await pending.press("Enter");
    await pending.fill("00073");
    await editor.locator(".pm-footer button.primary").click();
    assert.equal(await pending.evaluate(el => el === document.activeElement), true);
    await editor.locator('[name="label"]').fill("Renamed field");
    await assertFieldError(pending, editor.getByRole("alert"));
    assert.equal(posts.length, 0);
    await pending.fill("");
    await editor.locator(".pm-footer button.primary").click();
    await page.locator(".pm-notice").waitFor();
    assert.equal(posts.length, 1);
    assert.equal(Object.hasOwn(posts[0].field, "key"), false);
    assert.deepEqual(posts[0].field.options, ["00073"]);
  });

  await masterCase("Free preview preserves NON_STS and Non-STS while the built-in profile keeps its label", async (page, posts) => {
    const preview = page.locator(".pm-preview");
    await page.locator(".pm-list button").filter({ hasText: /Serial profile|Profil serial/i }).click();
    await preview.locator("summary").click();
    assert.equal(await preview.locator('option[value="NON_STS"]').textContent(), "Non-STS");

    await page.locator(".pm-family-control select").selectOption("DCU");
    await page.locator(".pm-list button").filter({ hasText: "Custom profile" }).click();
    await preview.locator("summary").click();
    const picker = preview.locator("select");
    for (const source of ["", "SYN_PROFILE"]) {
      await page.locator('select[name="choice_list_id"]').selectOption(source);
      assert.deepEqual(await picker.locator("option").allTextContents().then(labels => labels.slice(1)), ["NON_STS", "Non-STS"]);
      for (const value of ["NON_STS", "Non-STS"]) {
        await picker.selectOption({ label: value });
        assert.equal(await picker.inputValue(), value);
      }
    }
    assert.equal(posts.length, 0);
  });

  // 1. Edit session: 503 -> draft label -> Enter on Retry -> held GET -> 200 focuses choice-list select, keeps draft/options, 0 POST
  {
    const page = await browser.newPage();
    try {
      const ctx = await openDcuMeterInterface(page, { editable: true, failCount: 1 });
      const labelInput = page.locator('input[name="label"]');
      const select = page.locator('select[name="choice_list_id"]');
      const alertText = page.locator('.pm-editor [role="alert"]');
      const retryBtn = page.locator(".pm-editor .alert button");

      const describedBy = await select.getAttribute("aria-describedby");
      const alertId = await alertText.getAttribute("id");
      assert.ok(alertId && describedBy?.split(/\s+/).includes(alertId), "select must reference alert via aria-describedby");

      await labelInput.fill("QA Meter Interface Draft");
      await retryBtn.focus();
      await retryBtn.press("Enter");
      await ctx.waitHold();

      assert.equal(await retryBtn.getAttribute("aria-busy"), "true");
      assert.equal(await retryBtn.getAttribute("aria-disabled"), "true");
      assert.equal((await activeSummary(page)).tag, "BUTTON", "focus must stay on Retry during held GET");
      await retryBtn.press("Enter"); // Must not dispatch a duplicate GET while busy
      assert.equal(ctx.getCatalogGets(), 2);
      assert.equal(ctx.posts.length, 0);

      ctx.releaseHold();
      await retryBtn.waitFor({ state: "detached" });

      const active = await activeSummary(page);
      assert.equal(active.tag, "SELECT", `edit session focus must move to select, got ${JSON.stringify(active)}`);
      assert.equal(active.name, "choice_list_id");
      assert.equal(active.disabled, false);
      assert.equal(await labelInput.inputValue(), "QA Meter Interface Draft");
      assert.deepEqual(await page.locator(".pm-options .pm-chip-text").allTextContents(), ["RS-485", "PLC", "RF"]);
      assert.ok((await select.locator('option[value="SYN_IFACE"]').count()) === 1, "loaded choice list must populate select");
      assert.equal(ctx.posts.length, 0);
      assert.deepEqual(ctx.errors, []);
      console.log("PASS edit session: Enter on Retry moves focus to choice_list_id select after 200, keeps draft and options, zero POST");
    } finally {
      await page.close();
    }
  }

  // 2. Edit session: operator moves focus away during held GET -> no focus theft
  {
    const page = await browser.newPage();
    try {
      const ctx = await openDcuMeterInterface(page, { editable: true, failCount: 1 });
      const labelInput = page.locator('input[name="label"]');
      const retryBtn = page.locator(".pm-editor .alert button");

      await labelInput.fill("Draft A");
      await retryBtn.focus();
      await retryBtn.press("Enter");
      await ctx.waitHold();

      await labelInput.focus();
      await page.keyboard.type(" + typing");
      ctx.releaseHold();
      await retryBtn.waitFor({ state: "detached" });

      const active = await activeSummary(page);
      assert.equal(active.tag, "INPUT", `must not steal focus from label input, got ${JSON.stringify(active)}`);
      assert.equal(active.name, "label");
      assert.equal(await labelInput.inputValue(), "Draft A + typing");
      assert.equal(ctx.posts.length, 0);
      assert.deepEqual(ctx.errors, []);
      console.log("PASS edit session focus-away: operator stays in label input after 200, zero focus theft, zero POST");
    } finally {
      await page.close();
    }
  }

  // 3. Read-only session: 503 -> Enter on Retry -> held GET -> 200 focuses recovery status (not BODY), Tab reaches Preview, 0 POST
  {
    const page = await browser.newPage();
    try {
      const ctx = await openDcuMeterInterface(page, { editable: false, failCount: 1 });
      const select = page.locator('select[name="choice_list_id"]');
      const retryBtn = page.locator(".pm-editor .alert button");

      assert.equal(await select.isDisabled(), true, "read-only editor controls must remain disabled");
      assert.equal(await retryBtn.isEnabled(), true, "read-only Retry must remain reachable");

      await retryBtn.focus();
      await retryBtn.press("Enter");
      await ctx.waitHold();
      assert.equal((await activeSummary(page)).tag, "BUTTON", "focus must stay on Retry during held GET in read-only");
      assert.equal(ctx.posts.length, 0);

      ctx.releaseHold();
      await retryBtn.waitFor({ state: "detached" });

      const active = await activeSummary(page);
      assert.equal(active.tag, "P", `read-only focus must land on recovery status, got ${JSON.stringify(active)}`);
      assert.equal(active.inStatus, true);
      assert.equal(active.tabIndex, "-1");
      assert.match(active.text, /Choice lists reloaded|Daftar pilihan telah dimuat ulang/i);

      await page.keyboard.press("Tab");
      const afterTab = await activeSummary(page);
      assert.equal(afterTab.tag, "SUMMARY", `Tab from recovery status must reach Preview summary, got ${JSON.stringify(afterTab)}`);
      assert.deepEqual(await page.locator(".pm-options .pm-chip-text").allTextContents(), ["RS-485", "PLC", "RF"]);
      assert.equal(ctx.posts.length, 0);
      assert.deepEqual(ctx.errors, []);
      console.log("PASS read-only session: Enter on Retry moves focus to recovery status (not BODY), Tab reaches Preview, zero POST");
    } finally {
      await page.close();
    }
  }

  // 4. Read-only session: operator moves focus to Preview during held GET -> no focus theft
  {
    const page = await browser.newPage();
    try {
      const ctx = await openDcuMeterInterface(page, { editable: false, failCount: 1 });
      const retryBtn = page.locator(".pm-editor .alert button");
      const preview = page.locator(".pm-preview summary");

      await retryBtn.focus();
      await retryBtn.press("Enter");
      await ctx.waitHold();

      await page.keyboard.press("Tab");
      assert.equal((await activeSummary(page)).tag, "SUMMARY");
      ctx.releaseHold();
      await retryBtn.waitFor({ state: "detached" });

      const active = await activeSummary(page);
      assert.equal(active.tag, "SUMMARY", `must not steal focus from Preview summary, got ${JSON.stringify(active)}`);
      assert.equal(await preview.isVisible(), true);
      assert.equal(ctx.posts.length, 0);
      assert.deepEqual(ctx.errors, []);
      console.log("PASS read-only focus-away: operator stays on Preview summary after 200, zero focus theft, zero POST");
    } finally {
      await page.close();
    }
  }

  // 4b. Edit session: operator deliberately clicks empty space (blurs Retry to BODY) during held GET -> no focus theft
  {
    const page = await browser.newPage();
    try {
      const ctx = await openDcuMeterInterface(page, { editable: true, failCount: 1 });
      const retryBtn = page.locator(".pm-editor .alert button");
      await retryBtn.focus();
      await retryBtn.press("Enter");
      await ctx.waitHold();

      await retryBtn.blur(); // Deliberately blurs Retry to BODY while still mounted
      assert.equal((await activeSummary(page)).tag, "BODY");
      ctx.releaseHold();
      await retryBtn.waitFor({ state: "detached" });

      assert.equal((await activeSummary(page)).tag, "BODY", "must not steal focus back when operator deliberately blurred Retry");
      assert.equal(ctx.posts.length, 0);
      assert.deepEqual(ctx.errors, []);
      console.log("PASS edit session blur-to-body: deliberate blur during held GET does not steal focus after 200");
    } finally {
      await page.close();
    }
  }

  // 5. Consecutive 503 -> 503 -> 200 keeps focus on Retry then moves to select
  {
    const page = await browser.newPage();
    try {
      const ctx = await openDcuMeterInterface(page, { editable: true, failCount: 2 });
      const retryBtn = page.locator(".pm-editor .alert button");

      await retryBtn.focus();
      const secondFail = page.waitForResponse((res) => res.url().includes("/api/v1/engineering/choice-lists") && res.status() === 503);
      await retryBtn.press("Enter"); // 2nd GET returns 503 again
      await secondFail;
      await page.waitForFunction(() => {
        const btn = document.querySelector(".pm-editor .alert button");
        return btn && !btn.hasAttribute("aria-busy");
      });
      assert.equal(ctx.getCatalogGets(), 2);
      assert.equal((await activeSummary(page)).tag, "BUTTON", "focus must stay on Retry after second 503");

      await retryBtn.press("Enter"); // 3rd GET held then 200
      await ctx.waitHold();
      ctx.releaseHold();
      await retryBtn.waitFor({ state: "detached" });

      const active = await activeSummary(page);
      assert.equal(active.tag, "SELECT");
      assert.equal(active.name, "choice_list_id");
      assert.equal(ctx.posts.length, 0);
      assert.deepEqual(ctx.errors, []);
      console.log("PASS consecutive 503 -> 503 -> 200 keeps focus on Retry then focuses select, zero POST");
    } finally {
      await page.close();
    }
  }

  // 6. ChoiceListManager tab: 503 -> Enter on Retry -> 200 focuses heading (edit & read-only), 0 POST
  for (const editable of [true, false]) {
    const page = await browser.newPage();
    try {
      let gets = 0;
      let release;
      const hold = new Promise((r) => { release = r; });
      let started;
      const waitStart = new Promise((r) => { started = r; });
      const posts = [];
      page.on("request", (req) => { if (req.method() === "POST") posts.push(req.url()); });
      await page.route("**/api/v1/session/permissions", (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(editable ? ["engineering.edit"] : []) })
      );
      await page.route("**/api/v1/engineering/choice-lists", async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        gets++;
        if (gets === 1) return route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
        started();
        await hold;
        return route.continue();
      });
      await page.goto(masterUrl);
      await page.locator(".pm-view-switch button").nth(1).click();
      const retryBtn = page.locator(".product-master .alert button");
      await retryBtn.waitFor();
      await retryBtn.focus();
      await retryBtn.press("Enter");
      await waitStart;
      release();
      await page.locator(".pm-workbench").waitFor();
      const active = await activeSummary(page);
      assert.equal(active.tag, "H2", `ChoiceListManager (${editable ? "edit" : "read-only"}) focus must move to heading, got ${JSON.stringify(active)}`);
      assert.equal(active.tabIndex, "-1");
      assert.equal(posts.length, 0);
      console.log(`PASS ChoiceListManager (${editable ? "edit" : "read-only"}): Enter on Retry focuses heading after 200, zero POST`);
    } finally {
      await page.close();
    }
  }

  // 7. Inline legacy edge-space removal + double internal space 'QA  Blue' + leading zero '0003' + single tab rejected in UI
  {
    const page = await browser.newPage();
    try {
      const posts = [];
      page.on("request", (req) => {
        if (req.method() === "POST") posts.push(req.postDataJSON());
      });
      await page.goto(masterUrl);
      await page.locator(".pm-family-control select").selectOption("DCU");
      await page.locator(".pm-list button").filter({ hasText: "Legacy finish" }).click();

      // Remove only ' Blue ' (leading: 1 space; trailing: 1 space) without removing 'Blue' or '0003'
      const edgeRemove = page.getByRole("button", { name: /Remove Blue \(leading: 1 space; trailing: 1 space\)|Keluarkan pilihan Blue \(awal: 1 spasi; akhir: 1 spasi\)/i });
      await edgeRemove.click();
      assert.deepEqual(await page.locator(".pm-options .pm-chip-text").allTextContents(), ["Blue", "0003"]);

      // Single tab must keep Add disabled and must not add an option
      const optionInput = page.locator(".pm-option-entry input");
      const addBtn = page.locator(".pm-option-entry button");
      await optionInput.fill("\t");
      assert.equal(await addBtn.isDisabled(), true);
      await optionInput.press("Enter");
      assert.deepEqual(await page.locator(".pm-options .pm-chip-text").allTextContents(), ["Blue", "0003"]);

      // Double internal space 'QA  Blue' must stay intact
      await optionInput.fill("QA  Blue");
      await addBtn.click();
      assert.deepEqual(await page.locator(".pm-options .pm-chip-text").allTextContents(), ["Blue", "0003", "QA  Blue"]);

      await page.locator(".pm-footer button.primary").click();
      await page.waitForFunction(() => document.querySelector(".pm-notice"));
      assert.equal(posts.length, 1);
      assert.deepEqual(posts[0].field.options, ["Blue", "0003", "QA  Blue"]);
      console.log("PASS inline normalization UI: exact edge-space removal keeps pair, tab blocked, 'QA  Blue' & '0003' intact");
    } finally {
      await page.close();
    }
  }

  // 8. ChoiceListManager: exact edge-space removal sends exact ' Blue ', tab blocked, 'QA  Blue' intact
  {
    const page = await browser.newPage();
    try {
      const posts = [];
      page.on("request", (req) => {
        if (req.method() === "POST") posts.push(req.postDataJSON());
      });
      await page.goto(masterUrl);
      await page.locator(".pm-view-switch button").nth(1).click();
      await page.locator(".pm-list button").filter({ hasText: "Synthetic edge" }).click();

      const edgeRemove = page.getByRole("button", { name: /Remove value Blue \(leading: 1 space; trailing: 1 space\)|Keluarkan nilai Blue \(awal: 1 spasi; akhir: 1 spasi\)/i });
      const removed = page.waitForResponse((res) => res.url().includes("/api/v1/engineering/choice-lists") && res.request().method() === "POST");
      await edgeRemove.click();
      await removed;
      assert.equal(posts[0].action, "remove_item");
      assert.equal(posts[0].value, " Blue ");

      const itemInput = page.locator(".pm-option-entry input");
      const addBtn = page.locator('.pm-option-entry button[type="submit"]');
      await itemInput.fill("\t");
      assert.equal(await addBtn.isDisabled(), true);

      await itemInput.fill("QA  Blue");
      const added = page.waitForResponse((res) => res.url().includes("/api/v1/engineering/choice-lists") && res.request().method() === "POST");
      await addBtn.click();
      await added;
      assert.equal(posts[1].action, "add_item");
      assert.equal(posts[1].value, "QA  Blue");
      console.log("PASS choice-list normalization UI: exact edge-space remove_item, tab blocked, 'QA  Blue' intact");
    } finally {
      await page.close();
    }
  }

  async function axButtonNames(page, pattern) {
    const cdp = await page.context().newCDPSession(page);
    try {
      const { nodes } = await cdp.send("Accessibility.getFullAXTree");
      return nodes
        .filter((n) => !n.ignored && n.role?.value === "button" && typeof n.name?.value === "string" && pattern.test(n.name.value))
        .map((n) => n.name.value);
    } finally {
      await cdp.detach();
    }
  }

  async function tabToAriaLabel(page, startLocator, matcher, maxSteps = 12) {
    await startLocator.focus();
    for (let i = 0; i < maxSteps; i++) {
      const label = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
      if (matcher.test(label)) return label;
      await page.keyboard.press("Tab");
    }
    throw new Error(`Could not reach button matching ${matcher} via Tab`);
  }

  // 9. ProductFieldEditor: two edge-tab variants ('\tBlue' vs 'Blue\t') + ' 00071 ' + '00071' have distinct Chromium AX names; keyboard Tab+Enter removes exact target
  {
    const page = await browser.newPage();
    try {
      const posts = [];
      page.on("request", (req) => {
        if (req.method() === "POST") posts.push(req.postDataJSON());
      });
      await page.goto(masterUrl);
      await page.locator(".pm-family-control select").selectOption("DCU");
      await page.locator(".pm-list button").filter({ hasText: "Tab variants" }).click();
      await page.locator(".pm-options .pm-chip").first().waitFor();

      const names = await axButtonNames(page, /^Remove /);
      assert.deepEqual(names, [
        "Remove Blue (leading: 1 tab)",
        "Remove Blue (trailing: 1 tab)",
        "Remove 00071 (leading: 1 space; trailing: 1 space)",
        "Remove 00071",
      ]);
      assert.equal(new Set(names).size, names.length, "Chromium AX names must be strictly distinct");

      await tabToAriaLabel(page, page.locator(".pm-options .pm-chip button").first(), /Remove Blue \(trailing: 1 tab\)/);
      await page.keyboard.press("Enter");
      assert.deepEqual(await page.locator(".pm-options .pm-chip-text").allTextContents(), ["\tBlue", " 00071 ", "00071"]);

      await page.locator(".pm-footer button.primary").click();
      await page.waitForFunction(() => document.querySelector(".pm-notice"));
      assert.equal(posts.length, 1);
      assert.deepEqual(posts[0].field.options, ["\tBlue", " 00071 ", "00071"]);
      console.log("PASS ProductFieldEditor two edge-tab variants: distinct Chromium AX names, keyboard Tab+Enter removes 'Blue\\t', keeps '\\tBlue' & '00071'");
    } finally {
      await page.close();
    }
  }

  // 10. ChoiceListManager: two edge-tab variants ('\tBlue' vs 'Blue\t') + ' 00071 ' + '00071' have distinct Chromium AX names; keyboard Tab+Enter removes exact target
  {
    const page = await browser.newPage();
    try {
      const posts = [];
      page.on("request", (req) => {
        if (req.method() === "POST") posts.push(req.postDataJSON());
      });
      await page.goto(masterUrl);
      await page.locator(".pm-view-switch button").nth(1).click();
      await page.locator(".pm-list button").filter({ hasText: "Synthetic tabs" }).click();
      await page.locator(".pm-options .pm-chip").first().waitFor();

      const names = await axButtonNames(page, /^Remove value /);
      assert.deepEqual(names, [
        "Remove value Blue (leading: 1 tab)",
        "Remove value Blue (trailing: 1 tab)",
        "Remove value 00071 (leading: 1 space; trailing: 1 space)",
        "Remove value 00071",
      ]);
      assert.equal(new Set(names).size, names.length, "Chromium AX names must be strictly distinct");

      await tabToAriaLabel(page, page.locator(".pm-editor .pm-toolbar-actions button").first(), /Remove value Blue \(leading: 1 tab\)/);
      const removed = page.waitForResponse((res) => res.url().includes("/api/v1/engineering/choice-lists") && res.request().method() === "POST");
      await page.keyboard.press("Enter");
      await removed;
      assert.equal(posts[0].action, "remove_item");
      assert.equal(posts[0].value, "\tBlue");
      await page.waitForFunction(() => document.querySelectorAll(".pm-options .pm-chip-text").length === 3);
      assert.deepEqual(await page.locator(".pm-options .pm-chip-text").allTextContents(), ["Blue\t", " 00071 ", "00071"]);
      console.log("PASS ChoiceListManager two edge-tab variants: distinct Chromium AX names, keyboard Tab+Enter removes '\\tBlue', keeps 'Blue\\t' & '00071'");
    } finally {
      await page.close();
    }
  }

  // 11. ProductFieldEditor IME Enter guard: split isComposing:true (keyCode:13) and Safari compositionend -> keyCode:229 (isComposing:false); plain Enter adds 1 option, 0 POST
  {
    const page = await browser.newPage();
    try {
      const posts = [];
      page.on("request", (req) => {
        if (req.method() === "POST") posts.push(req.postDataJSON());
      });
      await page.goto(masterUrl);
      await page.locator(".pm-family-control select").selectOption("DCU");
      await page.locator(".pm-list button").filter({ hasText: /Meter interface|Antarmuka meter/i }).click();
      const optionInput = page.locator(".pm-option-entry input");
      await optionInput.focus();

      // (a) Composition active alone: keyCode 13 + isComposing:true (only isComposing guard applies)
      const cdp = await page.context().newCDPSession(page);
      try {
        await cdp.send("Input.imeSetComposition", { text: "电表", selectionStart: 2, selectionEnd: 2 });
        assert.equal(await optionInput.inputValue(), "电表");
        const composingResult = await optionInput.evaluate((el) => {
          const ev = new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, isComposing: true, bubbles: true, cancelable: true });
          el.dispatchEvent(ev);
          return { defaultPrevented: ev.defaultPrevented, isComposing: ev.isComposing, keyCode: ev.keyCode };
        });
        assert.equal(composingResult.isComposing, true);
        assert.equal(composingResult.keyCode, 13);
        assert.equal(composingResult.defaultPrevented, false, "the IME can confirm its candidate");
        assert.ok(await optionInput.evaluate(el => el.form && el.form !== el.closest("form")));
        await optionInput.evaluate(el => el.form.requestSubmit());
        assert.deepEqual(await page.locator(".pm-options .pm-chip-text").allTextContents(), ["RS-485", "PLC", "RF"]);
        assert.equal(await optionInput.inputValue(), "电表");
        assert.equal(posts.length, 0);
        await cdp.send("Input.insertText", { text: "电表" });
      } finally {
        await cdp.detach();
      }
      assert.equal(await optionInput.inputValue(), "电表");
      assert.deepEqual(await page.locator(".pm-options .pm-chip-text").allTextContents(), ["RS-485", "PLC", "RF"]);
      assert.equal(posts.length, 0);

      // (b) Safari WebKit-165004 order alone: compositionend -> keydown Enter with keyCode 229 + isComposing:false (only keyCode===229 guard applies)
      const safari229Result = await optionInput.evaluate((el) => {
        el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        el.dispatchEvent(new CompositionEvent("compositionend", { data: "电表", bubbles: true }));
        const ev = new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, isComposing: false, bubbles: true, cancelable: true });
        el.dispatchEvent(ev);
        return { defaultPrevented: ev.defaultPrevented, isComposing: ev.isComposing, keyCode: ev.keyCode };
      });
      assert.equal(safari229Result.keyCode, 229);
      assert.equal(safari229Result.isComposing, false);
      assert.equal(safari229Result.defaultPrevented, false, "the IME can finish composition on keyCode 229");
      assert.deepEqual(await page.locator(".pm-options .pm-chip-text").allTextContents(), ["RS-485", "PLC", "RF"]);
      assert.equal(await optionInput.inputValue(), "电表");
      assert.equal(posts.length, 0);

      // (c) Plain Enter once (isComposing:false, keyCode:13) adds exactly one option with zero POST
      await optionInput.press("Enter");
      assert.deepEqual(await page.locator(".pm-options .pm-chip-text").allTextContents(), ["RS-485", "PLC", "RF", "电表"]);
      assert.equal(await optionInput.inputValue(), "");
      assert.equal(posts.length, 0);
      console.log("PASS ProductFieldEditor IME Enter guard: split isComposing:true (keyCode 13) & compositionend->229 (isComposing:false) each block add/submit; plain Enter adds 1 option, 0 POST");
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  app.closeAllConnections();
  app.close();
}
