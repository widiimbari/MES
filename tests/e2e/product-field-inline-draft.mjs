// Run from MES root after building apps/portal: node tests/e2e/product-field-inline-draft.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const state = {
  family: {
    code: "DCU",
    name: "DCU",
    version: 1,
    fields: [{ key: "inline_code", label: "Inline code", kind: "choice", required: false, options: ["BASE"] }],
  },
  lists: [{ id: "SYN_LINK", name: "Linked values", version: 1, items: ["LINKED"] }],
  posts: [],
};
const assets = new URL("../../apps/portal/dist/", import.meta.url);
const app = createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  const json = (value, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(value));
  };
  if (path.endsWith("/session/permissions")) return json(["engineering.edit", "engineering.create", "engineering.delete"]);
  if (path.endsWith("/engineering/product-families") && req.method === "GET") return json([{ code: "ELECTRICITY_METER", name: "Electricity Meter" }, { code: "DCU", name: "DCU" }]);
  if (path.endsWith("/engineering/product-families/ELECTRICITY_METER") && req.method === "GET") return json({ code: "ELECTRICITY_METER", name: "Electricity Meter", version: 1, fields: [] });
  if (path.endsWith("/engineering/product-families/DCU") && req.method === "GET") return json(state.family);
  if (path.endsWith("/engineering/choice-lists") && req.method === "GET") return json(state.lists);
  if (path.endsWith("/engineering/product-master") && req.method === "POST") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    state.posts.push(body);
    state.family = { ...state.family, version: state.family.version + 1, fields: state.family.fields.map(field => field.key === body.field.key ? { ...field, ...body.field } : field) };
    return json({ key: body.field.key, version: state.family.version });
  }
  if (path.startsWith("/api/")) return json({ items: [], total: 0 });
  const asset = { "/": "index.html", "/portal.js": "portal.js", "/portal.css": "portal.css" }[path];
  if (!asset) { res.writeHead(404); return res.end(); }
  try {
    const bytes = await readFile(new URL(asset, assets));
    res.writeHead(200, { "Content-Type": asset.endsWith(".js") ? "text/javascript" : asset.endsWith(".css") ? "text/css" : "text/html" });
    res.end(bytes);
  } catch { res.writeHead(503); res.end("Build apps/portal first"); }
});

await new Promise(resolve => app.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${app.address().port}`;
const cache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const { chromium } = await import("playwright");
const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });
const page = await browser.newPage();
page.setDefaultTimeout(7000);

try {
  await page.goto(origin + "/#engineering/models/product-master", { waitUntil: "domcontentloaded" });
  await page.locator(".pm-family-control select").waitFor();
  await page.locator(".pm-family-control select").selectOption("DCU");
  await page.locator(".pm-list button").filter({ hasText: "Inline code" }).click();
  const editor = page.locator("form.pm-editor");
  const source = editor.locator('select[name="choice_list_id"]');
  const pending = editor.locator(".pm-option-entry input");
  const add = editor.locator(".pm-option-entry button");
  const save = editor.locator(".pm-footer button.primary");

  await pending.fill("0007");
  await source.selectOption("SYN_LINK");
  assert.equal(state.posts.length, 0, "switching source must not POST");
  await save.click();
  await page.locator(".pm-notice").waitFor();
  assert.equal(state.posts.length, 1, "save must POST exactly once");
  assert.deepEqual(state.posts[0].field.options, ["BASE", "0007"]);
  assert.equal(state.posts[0].field.choice_list_id, "SYN_LINK");

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".pm-family-control select").selectOption("DCU");
  await page.locator(".pm-list button").filter({ hasText: "Inline code" }).click();
  const reloaded = page.locator("form.pm-editor");
  await reloaded.locator('select[name="choice_list_id"]').selectOption("");
  assert.deepEqual(await reloaded.locator(".pm-chip-text").allTextContents(), ["BASE", "0007"]);
  const beforeInvalid = state.posts.length;

  const input = reloaded.locator(".pm-option-entry input");
  const addButton = reloaded.locator(".pm-option-entry button");
  await input.fill("0007");
  await addButton.click();
  const duplicateAlert = reloaded.getByRole("alert");
  assert.equal(await input.getAttribute("aria-invalid"), "true");
  assert.equal(await input.inputValue(), "0007");
  assert.equal(await input.evaluate(el => el === document.activeElement), true);
  assert.equal(state.posts.length, beforeInvalid, "duplicate add must not POST");

  const invalid = "x".repeat(101);
  await input.fill(invalid);
  await addButton.click();
  assert.equal(await duplicateAlert.isVisible(), true);
  assert.equal(await input.inputValue(), invalid);
  assert.equal(await input.evaluate(el => el === document.activeElement), true);
  assert.equal(state.posts.length, beforeInvalid, "invalid add must not POST");

  await input.fill("");
  await save.click();
  await page.locator(".pm-notice").waitFor();
  assert.equal(state.posts.length, beforeInvalid + 1, "empty pending save keeps existing options and posts once");
  assert.equal(state.posts.at(-1).field.choice_list_id, null);
  assert.deepEqual(state.posts.at(-1).field.options, ["BASE", "0007"]);

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".pm-family-control select").selectOption("DCU");
  await page.locator(".pm-list button").filter({ hasText: "Inline code" }).click();
  assert.deepEqual(await page.locator(".pm-chip-text").allTextContents(), ["BASE", "0007"]);
  assert.deepEqual(state.posts.map(post => post.field.options), [["BASE", "0007"], ["BASE", "0007"]]);
  console.log("PASS inline pending survives source switch, save/reload, duplicate and invalid validation; empty save preserves options");
} finally {
  await browser.close();
  app.closeAllConnections();
  app.close();
}
