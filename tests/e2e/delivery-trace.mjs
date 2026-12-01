import assert from "node:assert/strict";
import { chromium } from "playwright";

const [base, cdp] = process.argv.slice(2);
if (!base?.startsWith("http://127.0.0.1:")) throw Error("Supply the local MES portal URL");
const browser = cdp ? await chromium.connectOverCDP(cdp) : await chromium.launch({headless:true});
try {
  const page = await browser.newPage({viewport:{width:1280,height:900}});
  await page.goto(base + "/#beranda");
  await page.getByRole("textbox", { name: "Production date" }).fill("2026-11-24");
  const summary = page.getByRole("region", { name: "Performance summary" });
  await summary.getByRole("definition").filter({ hasText: /^6$/ }).waitFor();
  await summary.getByText("Production target 16", { exact: true }).waitFor();
  await summary.getByText("83.3%", { exact: true }).waitFor();
  await page.getByRole("searchbox", { name: "Search this list" }).fill("WO-DEMO-E2E");
  await page.getByRole("status").filter({ hasText: "1–1 of 1" }).waitFor();
  assert.equal(await summary.getByRole("definition").first().innerText(), "6");
  console.log("PASS restored dashboard output, daily target, FPY and table search");
  await page.goto(base + "/#trace?barcode=DEMO-E2E-0002");
  await page.getByText("POD-DEMO-1",{exact:true}).waitFor();
  const main = page.getByRole("main");
  const text = await main.innerText();
  for (const value of ["WO-DEMO-E2E","MR-DEMO-E2E","IQC-DEMO-E2E","TEST_NG","BENCH-PRC-15",
                       "BOX-DEMO-1","OQC-DEMO-1","SJ-DEMO-E2E-1","03040000618"]) assert.ok(text.includes(value), value);
  const input = main.getByRole("textbox").first();
  async function search(code) {
    await input.fill(code);
    await input.press("Enter");
  }
  await search("DEMO-E2E-0003");
  await main.getByText("SJ-DEMO-E2E-2",{exact:true}).waitFor();
  assert.ok(!(await main.innerText()).includes("POD-DEMO-1"));
  await search("DEMO-E2E-0005");
  await main.getByText("In finished goods stock",{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),"mobile overflow");
  await search("DEMO-1P-00001");
  await main.getByText("No material usage has been recorded for this unit.",{exact:true}).waitFor();
  await search("UNKNOWN-DEMO-9999");
  await main.getByRole("alert").waitFor();
  assert.ok(!(await main.innerText()).includes("WO-DEMO-1P"));
  console.log("PASS delivery, transit, FG stock, pending unit, unknown barcode and mobile trace");
} finally {
  await browser.close();
}
