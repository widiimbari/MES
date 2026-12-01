import assert from "node:assert/strict";
import { exercisePlanning } from "./planning.mjs";
import { exerciseHmsNavigation } from "./hms-navigation.mjs";
import { exerciseParameters } from "./parameters.mjs";
import { exerciseRawExample } from "./raw-example.mjs";
import { exerciseAdminReports } from "./admin-reports.mjs";
import { exerciseOwnerDemo } from "./owner-demo.mjs";
import { exerciseMotion } from "./motion.mjs";
import { showPages } from "./section-navigation.mjs";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const project = fileURLToPath(new URL("../../", import.meta.url));
const folder = path.join(project, "tests", "e2e", "artifacts", "web-m1-" + randomUUID());
const binary = process.argv.slice(2).find(arg=>!arg.startsWith("--")) || [
  path.join(project, "build/runtime-dashboard/release/mes-api.exe"),
  path.join(project, "services/runtime/target/release/mes-api.exe"), path.join(project, "build/runtime/release/mes-api.exe"),
].filter(file=>existsSync(file)).sort((a,b)=>statSync(b).mtimeMs-statSync(a).mtimeMs)[0];
assert.ok(binary, "Berikan lokasi mes-api.exe sebagai argumen pertama.");
mkdirSync(folder, { recursive: true });
const listener = createServer().listen(0, "127.0.0.1");
await once(listener, "listening");
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
const url = "http://127.0.0.1:" + port;
const env = { ...process.env, MES_DATA_DIR: path.join(folder, "data"), MES_PORT: String(port),
  MES_PORTAL_DIR: path.join(project, "apps/portal/dist-simulator") };
delete env.MES_DEMO_DATABASE_URL;
delete env.MES_CORE_DATABASE_URL;
delete env.MES_WEB_TRACE_DATABASE_URL;
const server = spawn(binary, [], { env, windowsHide: true, stdio: "inherit" });
const closed = once(server, "close");
const checks = [];
let browser;
let failure;
function pass(name) { checks.push(name); console.log("PASS", name); }
async function post(endpoint, values) {
  const r = await fetch(url + "/api/v1/" + endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) });
  assert.equal(r.status, 200);
  return r.json();
}
try {
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    ready = await fetch(url + "/api/v1/health").then(r => r.ok).catch(() => false);
    if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, "API belum siap.");
  const channel = process.env.MES_BROWSER_CHANNEL || "msedge";
  browser = process.env.MES_TEST_BROWSER_CDP
    ? await chromium.connectOverCDP(process.env.MES_TEST_BROWSER_CDP)
    : await chromium.launch({ headless: true, channel: channel === "headless-shell" ? undefined : channel });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  if(process.argv.includes("--motion"))await exerciseMotion(page,url,pass);
  await page.goto(url);
  await page.getByRole("heading", {name:"Production control",exact:true}).waitFor();
  await page.locator(".factory-hero h1").waitFor();
  assert.equal(await page.locator("html").getAttribute("lang"),"en");
  assert.equal(await page.getByRole("button",{name:"Find a MES page"}).count(),0);
  await page.keyboard.press("Control+k");
  assert.equal(await page.getByRole("dialog").count(),0);
  const settings=page.locator(".toolbar-preferences");
  const language=settings.locator("#mes-language");
  async function setLanguage(code) { await language.selectOption(code); }
  await setLanguage("id");
  await page.getByText("API terhubung", { exact: true }).waitFor();
  await page.getByRole("heading", {name:"Kontrol produksi",exact:true}).waitFor();
  const mainNav = page.getByRole("navigation",{name:"Modul utama",exact:true});
  const dashboardLink=mainNav.getByRole("link",{name:"Dashboard",exact:true});
  assert.equal(await mainNav.getByRole("link").first().innerText(),"Dashboard");
  assert.equal(await dashboardLink.getAttribute("aria-current"),"page");
  await mainNav.getByRole("link",{name:"Planning",exact:true}).click();
  const planningHeading=page.getByRole("heading",{name:"Planning",exact:true});
  await planningHeading.waitFor();
  assert.ok(await planningHeading.evaluate(heading=>document.activeElement===heading));
  assert.equal(await dashboardLink.getAttribute("aria-current"),null);
  await dashboardLink.click();
  await page.getByRole("heading",{name:"Kontrol produksi",exact:true}).waitFor();
  const kpi=page.getByRole("region",{name:"Ringkasan kinerja",exact:true});
  await page.getByRole("alert").filter({hasText:"PostgreSQL"}).waitFor();
  assert.equal(await kpi.count(),0);
  pass("Dashboard tanpa koneksi PostgreSQL menampilkan status dan tidak mengarang angka");
  await setLanguage("en");
  await page.getByRole("heading",{name:"Production control",exact:true}).waitFor();
  await page.getByRole("alert").filter({hasText:"PostgreSQL"}).waitFor();
  await setLanguage("zh-CN");
  await page.getByRole("heading",{name:"生产监控",exact:true}).waitFor();
  await page.reload();
  await page.getByRole("heading",{name:"生产监控",exact:true}).waitFor();
  assert.equal(await page.locator("html").getAttribute("lang"),"zh-CN");
  await page.getByRole("navigation",{name:"主导航",exact:true}).getByRole("link",{name:"报表",exact:true}).click();
  await page.getByRole("navigation",{name:"报表分区",exact:true}).getByRole("button",{name:"生产报表",exact:true}).click();
  await page.getByRole("list",{name:"生产报表页面",exact:true}).getByRole("link",{name:"目标与实际",exact:true}).click();
  await page.getByRole("columnheader",{name:"工单",exact:true}).waitFor();
  const reportTableName="工单生产达成情况";
  const scrollTable=page.getByRole("main").getByRole("group",{name:reportTableName,exact:true});
  const animatedTable=scrollTable.getByRole("table",{name:reportTableName,exact:true});
  assert.equal(await scrollTable.getAttribute("tabindex"),"0");
  await scrollTable.focus();
  assert.ok(await scrollTable.evaluate(el=>document.activeElement===el));
  await page.emulateMedia({reducedMotion:"no-preference"});
  assert.equal(await animatedTable.evaluate(table=>getComputedStyle(table).animationName),"table-enter");


  await page.emulateMedia({reducedMotion:"reduce"});
  assert.equal(await animatedTable.evaluate(table=>getComputedStyle(table).animationName),"none");

  await setLanguage("en");
  for(const width of [320,375,1181,1281,1440,1481,1561,1641]){
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);

    assert.ok(await settings.evaluate(panel=>{
      const bounds=panel.getBoundingClientRect();
      return bounds.left>=0 && bounds.right<=document.documentElement.clientWidth;
    }));

  }
  await page.setViewportSize({width:375,height:812});
  const account=page.getByRole("button",{name:"Account menu",exact:true});
  await account.press("Enter");
  const profile=page.getByRole("region",{name:"Account menu",exact:true});
  assert.ok(await profile.evaluate(panel=>{
    const bounds=panel.getBoundingClientRect();
    return bounds.left>=0 && bounds.right<=document.documentElement.clientWidth;
  }));
  await profile.getByRole("button",{name:"Display preferences",exact:true}).press("Escape");
  assert.equal(await account.getAttribute("aria-expanded"),"false");
  assert.ok(await account.evaluate(button=>document.activeElement===button));
  await account.click();
  await profile.getByRole("link",{name:"Account Management",exact:true}).click();
  await page.getByRole("heading",{name:"Web Accounts",level:1,exact:true}).waitFor();
  pass("Menu profil muat pada ponsel, memulihkan fokus, dan membuka pengelolaan akun");
  await page.setViewportSize({width:1440,height:900});
  await setLanguage("id");
  pass("English default, tiga bahasa tersimpan, navbar responsif, tabel dapat difokuskan, dan reduced motion bekerja");

  await page.goto(url+"/#ringkasan");
  await page.getByRole("heading", { name: "Ringkasan produksi" }).waitFor();
  await page.getByText("Belum ada unit.", { exact: false }).waitFor();
  pass("Ringkasan menampilkan data kosong tanpa angka contoh");

  const theme=page.getByLabel("Tema tampilan");
  const mode=page.getByLabel("Mode tampilan");

  await theme.selectOption("cobalt");
  await mode.selectOption("dark");
  await page.reload();

  assert.equal(await theme.inputValue(),"cobalt");
  assert.equal(await mode.inputValue(),"dark");
  await theme.selectOption("ink");
  await mode.selectOption("light");
  await mode.press("Escape");
  pass("Tema dan mode tampilan independen dan bertahan setelah muat ulang");

  await post("units", {wo:"WO-QA-01",model:"Model QA",barcode:"QA-0001",profile:"NON_STS"});
  await page.goto(url+"/#work-order/baru");
  await page.getByLabel("Barcode unit",{exact:true}).fill("QA-0001");
  await page.getByRole("button",{name:"Cari unit",exact:true}).click();
  await page.getByRole("heading",{name:"QA-0001",exact:true}).waitFor();
  await page.goto(url+"/#work-order");
  const filter = page.getByLabel("Filter daftar unit");
  await filter.fill("tidak-ada");
  await page.getByText("Tidak ada unit yang cocok", { exact: false }).waitFor();
  await filter.fill("WO-QA");
  await page.getByRole("link", { name: "QA-0001", exact: true }).click();
  await page.getByText("Tertahan", { exact: true }).waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "QA-0001" }).waitFor();
  await page.goBack();
  await page.getByRole("heading", { name: "Daftar unit" }).waitFor();
  pass("Verifikasi identitas, filter, tautan barcode, muat ulang dan tombol Kembali");

  for (let i = 1; i <= 6; i++) {
    const barcode = "QA-000" + i;
    if (i > 1) await post("units", { wo: "WO-QA-01", model: "Model QA", barcode, profile: i % 2 ? "NON_STS" : "STS" });
    if (i === 6) continue;
    const id = randomUUID();
    await post("admissions", { request_id: id, barcode });
    if (i <= 4) await post("runs/" + id + "/result", { actual: i === 2 ? "OFF" : "ON" });
  }
  await post("admissions", { request_id: randomUUID(), barcode: "BELUM-TERDAFTAR" });
  await page.goto(url+"/#ringkasan");
  await page.waitForFunction(() => [...document.querySelectorAll(".metric strong")].map(el => el.textContent).join(",") === "6,5,3,1");
  assert.equal(await page.locator(".admission b").innerText(), "1");
  assert.deepEqual(await page.locator(".legend b").allTextContents(), ["3", "1", "1"]);
  await page.screenshot({ path: path.join(folder, "ringkasan.png"), fullPage: true });
  pass("KPI dan distribusi PASS, NG dan run berjalan konsisten; REFUSED terpisah");

  await page.getByLabel("Barcode unit").fill("QA-0002");
  await page.getByLabel("Barcode unit").press("Enter");
  await page.getByText("TEST_NG", { exact: true }).waitFor();
  await page.getByText("Tertahan", { exact: true }).waitFor();
  await page.getByLabel("Barcode unit").fill("BELUM-TERDAFTAR");
  await page.getByRole("button", { name: "Cari unit" }).click();
  await page.getByRole("alert").filter({ hasText: "Barcode belum terdaftar" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "QA-0002" }).count(), 0);
  pass("Pencarian keyboard, detail NG dan barcode yang belum terdaftar");

  await page.route("**/api/v1/overview", route => route.abort());
  await page.getByRole("alert").filter({ hasText: "data terakhir" }).waitFor();
  await page.unroute("**/api/v1/overview");
  await page.getByRole("button", { name: "Coba lagi" }).click();
  await page.getByText("API terhubung", { exact: true }).waitFor();
  pass("Koneksi data terputus dan pulih tanpa memuat ulang halaman");

  for (const [width, height] of [[375, 812], [812, 375]]) {
    await page.setViewportSize({ width, height });
    await page.getByRole("link",{name:"Hexing MES · Beranda",exact:true}).click();
    await page.getByRole("heading", { name: "Kontrol produksi",exact:true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (width === 375) await page.screenshot({ path: path.join(folder, "ringkasan-ponsel.png"), fullPage: true });
    await mainNav.getByRole("link", { name: "Planning", exact:true }).click();
    const workOrders = await showPages(page, "Planning", "Work Orders");
    await workOrders.getByRole("link", { name: "Buat WO", exact:true }).click();
    await page.getByRole("main").getByRole("heading", { name: "Buat WO", level: 1, exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  pass("Navigasi dan formulir pada ponsel 375 px dan lanskap");
  if (process.argv.includes("--parameters")) await exerciseParameters(page,folder,pass);
  if (process.argv.includes("--hms")) await exerciseHmsNavigation(page,folder,pass);
  if (process.argv.includes("--planning")) await exercisePlanning(page,url,folder,pass);
  if (process.argv.includes("--raw-demo")) await exerciseRawExample(page,folder,pass);
  if (process.argv.includes("--admin-reports")) await exerciseAdminReports(page,pass);
  if (process.argv.includes("--owner-demo")) await exerciseOwnerDemo(page,pass);
  assert.deepEqual(errors, []);
  pass("Tidak ada exception JavaScript pada alur uji");
} catch (e) {
  failure = e;
  throw e;
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) server.kill();
  await closed;
  writeFileSync(path.join(folder, "result.json"), JSON.stringify({ passed: !failure, checks, failure: failure?.message }, null, 2));
  console.log("Bukti uji:", folder);
}

