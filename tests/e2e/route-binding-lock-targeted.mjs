import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const assets = new URL("../../apps/portal/dist/", import.meta.url);
const state = {
  version: 2,
  status: "Draft",
  bound: [15],
  posts: [],
  mode: "",
  getCount: 0,
  optionsGetCount: 0,
  released: false,
  conflictCode: "ROUTE_VERSION_CONFLICT",
  staleGetsRemaining: 0,
};
const stations = [
  { id: 15, code: "BENCH-15", name: "Station 15" },
  { id: 17, code: "BENCH-17", name: "Station 17" },
  { id: 19, code: "BENCH-19", name: "Station 19" },
];
const profiles = stations.map(s => ({
  id: s.id * 10 + 1,
  station_id: s.id,
  code: `PROFILE-${s.id}`,
  revision: 1,
  operation_mode: "MANUAL",
}));
const step = (boundIds = state.bound) => ({
  id: 71,
  position: 1,
  flow_control: 1,
  required_for_completion: true,
  enabled: true,
  process: "PRC-01",
  name: "Station step",
  step_settings: {},
  recipe: null,
  recipe_version_id: null,
  stations: boundIds.map(id => ({
    station_id: id,
    code: `BENCH-${id}`,
    profile_code: `PROFILE-${id}`,
    profile_status: "Released",
    binding_active: true,
    station_active: true,
    active: true,
  })),
});
const route = (version = state.version, boundIds = state.bound) => ({
  id: 7,
  model_id: 1,
  code: "QA-BIND-TARGETED",
  revision: 1,
  edit_version: version,
  status: state.status,
  model_revision_id: 1,
  steps: [step(boundIds)],
});

function json(res, body, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const u = new URL(req.url, "http://localhost");
  if (u.pathname === "/__qa/reset") {
    state.version = 2;
    state.status = "Draft";
    state.bound = [15];
    state.posts = [];
    state.mode = "";
    state.getCount = 0;
    state.optionsGetCount = 0;
    state.released = false;
    state.conflictCode = "ROUTE_VERSION_CONFLICT";
    state.staleGetsRemaining = 0;
    return json(res, {});
  }
  if (u.pathname === "/__qa/arm") {
    state.mode = u.searchParams.get("mode") || "";
    state.conflictCode = u.searchParams.get("code") || "ROUTE_VERSION_CONFLICT";
    state.staleGetsRemaining = Number(u.searchParams.get("stale") || 0);
    state.getCount = 0;
    state.optionsGetCount = 0;
    state.released = false;
    return json(res, {});
  }
  if (u.pathname === "/__qa/release") {
    state.released = true;
    return json(res, {});
  }
  if (u.pathname === "/api/v1/session/permissions") return json(res, ["engineering.edit", "engineering.release"]);
  if (u.pathname === "/api/v1/engineering/meters/1") {
    return json(res, {
      id: 1,
      code: "QA-MODEL",
      name: "Fixture",
      revision: 1,
      status: "Released",
      spec: {},
      bom: [],
      routes: [{ id: 7, code: "QA-BIND-TARGETED", revision: 1, status: state.status, model_id: 1 }],
    });
  }
  if (u.pathname === "/api/v1/engineering/station-options") {
    state.optionsGetCount++;
    return json(res, { stations, profiles });
  }
  if (u.pathname === "/api/v1/engineering/routes/7" && req.method === "GET") {
    state.getCount++;
    if (state.mode === "post200" && state.posts.length > 0 && !state.released) {
      await new Promise(resolve => { state._releaseGet = resolve; });
    }
    if (state.mode === "retry503" && state.posts.length > 0 && state.getCount === 2) {
      return json(res, { error: "UNAVAILABLE" }, 503);
    }
    if (state.posts.length > 0 && state.staleGetsRemaining > 0) {
      state.staleGetsRemaining--;
      return json(res, route(2, [15]));
    }
    return json(res, route());
  }
  if (u.pathname === "/api/v1/engineering/routes/edit" && req.method === "POST") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    state.posts.push({ body, key: req.headers["idempotency-key"] });
    if (state.mode === "post200" && state.posts.length === 1) {
      state.version++;
      state.bound = [...state.bound, Number(body.station)];
      return json(res, { id: 7 });
    }
    if (
      ["stale409", "unbindStale409", "releaseStale409", "retry503"].includes(state.mode) &&
      state.posts.length === 1
    ) {
      state.version = 3;
      if (!state.bound.includes(19)) state.bound = [...state.bound, 19];
      return json(res, { error: state.conflictCode }, 409);
    }
    if (body.version !== state.version) return json(res, { error: "ROUTE_VERSION_CONFLICT" }, 409);
    if (body.action === "bind") {
      state.version++;
      if (!state.bound.includes(Number(body.station))) state.bound = [...state.bound, Number(body.station)];
      return json(res, { id: 7 });
    }
    if (body.action === "unbind") {
      state.version++;
      state.bound = state.bound.filter(id => id !== Number(body.station));
      return json(res, { id: 7 });
    }
    if (body.action === "release") {
      state.status = "Released";
      return json(res, { id: 7 });
    }
    return json(res, { error: "UNEXPECTED_ACTION" }, 400);
  }
  if (u.pathname.startsWith("/api/")) return json(res, { headers: [], items: [], total: 0 });
  const asset = { "/": "index.html", "/portal.js": "portal.js", "/portal.css": "portal.css" }[u.pathname];
  if (!asset) { res.writeHead(404); return res.end(); }
  try {
    const bytes = await readFile(new URL(asset, assets));
    res.writeHead(200, { "Content-Type": asset.endsWith(".js") ? "text/javascript" : asset.endsWith(".css") ? "text/css" : "text/html" });
    res.end(bytes);
  } catch {
    res.writeHead(503);
    res.end("Build apps/portal first");
  }
});

await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const cache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const { chromium, expect } = await import("playwright/test");
const browser = await chromium.launch({ channel: process.env.MES_BROWSER_CHANNEL });
const page = await browser.newPage();
page.setDefaultTimeout(7000);
const pageErrors = [];
page.on("pageerror", error => pageErrors.push(error.message));

async function reset(mode, params = "") {
  await fetch(origin + "/__qa/reset");
  await fetch(`${origin}/__qa/arm?mode=${mode}${params}`);
  await page.goto("about:blank");
  await page.goto(origin + "/#product-model/technics?revision=1&plan=7");
  await page.locator(".eng-station-panel summary").waitFor();
  await page.locator(".eng-station-panel summary").click();
  await page.locator('select[name="station"]').waitFor();
  await page.locator('select[name="station"] option[value="17"]').waitFor({ state: "attached" });
  await page.locator(".eng-station-panel details").evaluate(el => { el.open = true; });
}

async function releaseHeldGet() {
  await fetch(origin + "/__qa/release");
  if (state._releaseGet) {
    state._releaseGet();
    state._releaseGet = null;
  }
}

function controls() {
  return {
    station: page.locator('select[name="station"]'),
    profile: page.locator('select[name="profile"]'),
    submit: page.locator(".eng-station-bind button"),
    unbind: id => page.locator(`button[data-unbind-station="${id}"]`),
    release: page.getByRole("button", { name: "Release route revision" }),
    retry: page.getByRole("button", { name: "Retry" }),
  };
}

try {
  const staleOnly = process.argv.includes("--stale-only");
  const retryOnly = process.argv.includes("--retry503-only");
  const post200Only = process.argv.includes("--post200-only");
  const releaseOnly = process.argv.includes("--release-stale-only");

  if (!staleOnly && !retryOnly && !releaseOnly) {
    await reset("post200");
    const c = controls();
    await c.station.selectOption("17");
    await c.profile.selectOption("171");
    await c.submit.click();
    await expect.poll(() => state.posts.length).toBe(1);
    assert.equal(await c.submit.isDisabled(), true, "POST 200 held GET must lock bind submit");
    assert.equal(await c.release.isDisabled(), true, "POST 200 held GET must lock release");
    await c.submit.dblclick({ force: true }).catch(() => {});
    await page.keyboard.press("Enter");
    assert.equal(state.posts.length, 1, "POST 200 held GET must not dispatch a second POST");
    await releaseHeldGet();
    await expect(c.unbind(17)).toBeVisible();
    await expect(c.release).toBeEnabled();
    console.log("PASS POST-200 held GET locks bind/release until newer edit_version arrives");
  }

  if (!retryOnly && !post200Only && !releaseOnly) {
    // 1. Bind 409 -> repeated stale GET 200 (v2 twice) -> GET-only Retry -> fresh GET 200 (v3) -> valid selection preserved -> explicit POST v3 -> readback v4
    await reset("stale409", "&stale=2");
    const c = controls();
    await c.station.selectOption("17");
    await c.profile.selectOption("171");
    await c.submit.click();
    await expect.poll(() => state.posts.length).toBe(1);
    await expect.poll(() => state.getCount).toBe(2);
    await expect(page.getByRole("alert")).toContainText("The latest version is not available yet.");

    // First stale GET 200 (v2): everything stays locked and Enter sends zero POST
    assert.equal(await c.submit.isDisabled(), true, "bind submit must stay disabled on stale GET 200 v2");
    assert.equal(await c.unbind(15).isDisabled(), true, "unbind must stay disabled on stale GET 200 v2");
    assert.equal(await c.release.isDisabled(), true, "release must stay disabled on stale GET 200 v2");
    assert.equal(await c.station.inputValue(), "17", "station choice preserved while stale");
    assert.equal(await c.profile.inputValue(), "171", "profile choice preserved while stale");
    await page.locator(".eng-station-bind").evaluate(form => form.requestSubmit());
    await page.keyboard.press("Enter");
    assert.equal(state.posts.length, 1, "Enter/requestSubmit during stale GET 200 must send zero extra POST");

    // Retry #1 -> second stale GET 200 (still v2): GET-only, still locked!
    await c.retry.click();
    await expect.poll(() => state.getCount).toBe(3);
    await expect(c.retry).not.toHaveAttribute("aria-busy", "true");
    assert.equal(state.posts.length, 1, "Retry #1 must be GET-only");
    assert.equal(await c.submit.isDisabled(), true, "bind submit must remain disabled after repeated stale GET 200");
    assert.equal(await c.release.isDisabled(), true, "release must remain disabled after repeated stale GET 200");
    await page.locator(".eng-station-bind").evaluate(form => form.requestSubmit());
    assert.equal(state.posts.length, 1, "requestSubmit after repeated stale GET 200 must send zero extra POST");

    // Retry #2 via keyboard Enter on Retry -> fresh GET 200 (v3): GET-only, unlocks, preserves valid selection, sends NO automatic POST
    await c.retry.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => state.getCount).toBe(4);
    await expect(c.unbind(19)).toBeVisible();
    await expect(c.submit).toBeEnabled();
    await expect(c.release).toBeEnabled();
    assert.equal(state.posts.length, 1, "fresh GET 200 v3 must not auto-POST before explicit confirmation");
    assert.equal(await c.station.inputValue(), "17", "valid station selection must be preserved after v3 refresh");
    assert.equal(await c.profile.inputValue(), "171", "valid profile selection must be preserved after v3 refresh");
    assert.equal(await page.locator(".eng-station-panel details").evaluate(el => el.open), true, "station panel stays open");
    await expect(page.getByText("Review the updated step and station options before submitting again.")).toBeVisible();

    // Explicit confirmation sends single POST with edit_version 3 and readback confirms v4
    await c.submit.click();
    await expect.poll(() => state.posts.length).toBe(2);
    assert.deepEqual(state.posts[1].body, { route: 7, action: "bind", step: 71, station: 17, profile: 171, version: 3 });
    await expect(c.unbind(17)).toBeVisible();
    assert.equal(state.version, 4);
    console.log("PASS bind 409 + repeated stale GET 200 (v2->v2->v3): locked, GET-only retries, valid picks preserved, explicit POST v3");

    // 2. Unbind 409 -> stale GET 200 (v2) -> GET-only Retry -> fresh GET 200 (v3) -> explicit unbind v3 -> readback v4
    await reset("unbindStale409", "&stale=1");
    await c.unbind(15).click();
    await expect.poll(() => state.posts.length).toBe(1);
    await expect.poll(() => state.getCount).toBe(2);
    await expect(page.getByRole("alert")).toContainText("The latest version is not available yet.");
    assert.equal(await c.unbind(15).isDisabled(), true, "unbind must stay disabled on stale GET 200 v2");
    assert.equal(await c.submit.isDisabled(), true, "bind must stay disabled during unbind stale GET 200 v2");
    assert.equal(await c.release.isDisabled(), true, "release must stay disabled during unbind stale GET 200 v2");
    await page.keyboard.press("Enter");
    assert.equal(state.posts.length, 1, "Enter during unbind stale GET 200 must not re-POST");

    await c.retry.click();
    await expect.poll(() => state.getCount).toBe(3);
    await expect(c.unbind(19)).toBeVisible();
    await expect(c.unbind(15)).toBeEnabled();
    assert.equal(state.posts.length, 1, "fresh GET 200 after unbind conflict must not auto-POST");

    await c.unbind(15).click();
    await expect.poll(() => state.posts.length).toBe(2);
    assert.deepEqual(state.posts[1].body, { route: 7, action: "unbind", step: 71, station: 15, version: 3 });
    await expect(c.unbind(15)).toHaveCount(0);
    assert.equal(state.version, 4);
    console.log("PASS unbind 409 + stale GET 200 (v2->v3): locked, GET-only retry, explicit unbind v3");
  }

  if (!retryOnly && !post200Only && !staleOnly) {
    // 3. Release 409 (both ROUTE_VERSION_CONFLICT and unknown 409 code) -> stale GET 200 (new object, same v2)
    for (const code of ["ROUTE_VERSION_CONFLICT", "UNKNOWN_CONFLICT_CODE"]) {
      await reset("releaseStale409", `&stale=1&code=${code}`);
      const c = controls();
      await c.release.click();
      const dialog = page.getByRole("dialog");
      const confirm = dialog.getByRole("button", { name: "Confirm release" });
      await expect(confirm).toBeEnabled();
      await confirm.click();
      await expect.poll(() => state.posts.length).toBe(1);
      await expect.poll(() => state.getCount).toBe(2);

      // Inside dialog: even after new JSON object GET 200 with same edit_version 2, Confirm stays disabled!
      assert.equal(await confirm.isDisabled(), true, `release confirm must stay disabled on stale GET 200 (${code})`);
      await dialog.locator("form").evaluate(form => form.requestSubmit());
      assert.equal(state.posts.length, 1, `requestSubmit inside dialog on stale GET 200 must send zero POST (${code})`);

      // Close dialog: page-level release & bind/unbind MUST STILL be locked until Retry reads strictly newer v3!
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert.equal(await c.release.isDisabled(), true, `release trigger must stay locked after closing dialog on stale v2 (${code})`);
      assert.equal(await c.submit.isDisabled(), true, `bind submit must stay locked after release conflict stale v2 (${code})`);
      assert.equal(await c.unbind(15).isDisabled(), true, `unbind must stay locked after release conflict stale v2 (${code})`);
      await expect(c.retry).toBeVisible();

      // GET-only Retry -> fresh v3 unlocks -> explicit re-open and Confirm release with v3
      await c.retry.click();
      await expect.poll(() => state.getCount).toBe(3);
      await expect(c.release).toBeEnabled();
      assert.equal(state.posts.length, 1, `Retry after release conflict must be GET-only (${code})`);

      await c.release.click();
      await expect(confirm).toBeEnabled();
      await confirm.click();
      await expect.poll(() => state.posts.length).toBe(2);
      assert.deepEqual(state.posts[1].body, { route: 7, version: 3, action: "release" });
      await expect(page.getByText("Route revision released.")).toBeVisible();
      console.log(`PASS release 409 (${code}) + stale GET 200 (v2->v3): locked in & out of dialog, GET-only retry, explicit release v3`);
    }
  }

  if (!staleOnly && !post200Only && !releaseOnly) {
    await reset("retry503");
    const c = controls();
    await c.station.selectOption("17");
    await c.profile.selectOption("171");
    await c.submit.click();
    await expect.poll(() => state.posts.length).toBe(1);
    await expect(page.getByRole("alert")).toBeVisible();
    if (await c.submit.count()) assert.equal(await c.submit.isDisabled(), true, "503 GET after 409 must keep bind disabled");
    if (await c.release.count()) assert.equal(await c.release.isDisabled(), true, "503 GET after 409 must keep release disabled");
    await page.keyboard.press("Enter");
    assert.equal(state.posts.length, 1, "Enter during 503 recovery must send zero extra POST");
    await c.retry.click();
    await expect.poll(() => state.getCount).toBeGreaterThan(2);
    await expect(c.unbind(19)).toBeVisible();
    await expect(c.submit).toBeEnabled();
    assert.equal(await c.station.inputValue(), "17", "valid station selection preserved after 503 retry");
    assert.equal(await c.profile.inputValue(), "171", "valid profile selection preserved after 503 retry");
    await c.submit.click();
    await expect.poll(() => state.posts.length).toBe(2);
    assert.equal(state.posts[1].body.version, 3);
    console.log("PASS failed GET 503 exposes GET-only retry, preserves valid picks, and explicit bind uses v3");
  }

  assert.deepEqual(pageErrors, [], "zero pageerror expected");
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
