import assert from "node:assert/strict";
import {chromium} from "playwright";
import {createRequire} from "node:module";

const base=process.argv[2]??"http://127.0.0.1:47131";
if(new URL(base).hostname!=="127.0.0.1")throw Error("Use a local MES demo portal.");
const api=async path=>{
  const response=await fetch(base+"/api/v1/"+path);
  assert.ok(response.ok,path+" "+response.status);
  return response.json();
};
const day=await api("dashboard?date=2026-11-24");
const portalRequire=createRequire(new URL("../../apps/portal/package.json",import.meta.url));
const styles=portalRequire("postcss").parse(await (await fetch(base+"/portal.css")).text());
const feedbackRules=[];
styles.walkDecls(/^animation(?:-name)?$/,declaration=>{
  if(declaration.value.includes("feedback-enter")) feedbackRules.push(declaration);
});
assert.ok(feedbackRules.length,"No feedback animation in the served CSS");
for(const declaration of feedbackRules) {
  let parent=declaration.parent;
  while(parent && !(parent.type==="atrule" && parent.name==="media" && /prefers-reduced-motion:\s*no-preference/.test(parent.params)))parent=parent.parent;
  assert.ok(parent,"Alert animations must respect reduced motion");
}
assert.deepEqual([day.finished,day.target,day.tested,day.passed],[6,16,6,5]);
for(const [register,count] of Object.entries({orders:3,requests:6,stock:8,units:98,runs:25,ng:1,packing:3,deliveries:2})){
  const list=await api("registers/"+register+"?page_size=1");
  assert.equal(list.total,count,register);
  assert.equal(list.items.length,1,register);
}
assert.equal((await api("registers/units?wo=WO-DEMO-E2E")).total,6);
assert.equal((await api("registers/units?wo=WO-DEMO")).total,0);
assert.equal((await api("registers/orders?q=missing-order")).total,0);
console.log("PASS restored dashboard, operational registers, pagination, exact WO and empty search");
if(!process.argv.includes("--api-only")){
  const cdp=process.env.MES_TEST_BROWSER_CDP;
  const browser=cdp?await chromium.connectOverCDP(cdp):await chromium.launch({headless:true,channel:process.env.MES_BROWSER_CHANNEL});
  try {
    const page=await browser.newPage({reducedMotion:"no-preference"});
    await page.goto(base+"/#beranda");
    await page.getByRole("textbox",{name:"Production date"}).fill("2026-11-24");
    await page.locator(".plant-output dd").filter({hasText:/^6$/}).waitFor();
    assert.equal(await page.getByText("Try the end-to-end demo").count(),0);
    await page.goto(base+"/#planning?demo=alur");
    await page.getByRole("link",{name:"WO-DEMO-E2E",exact:true}).first().waitFor();
    await page.route("**/api/v1/dashboard?**",r=>r.fulfill({status:500,contentType:"application/json",body:'{"error":"unknown error"}'}));
    await page.goto(base+"/#beranda");
    await page.getByRole("textbox",{name:"Production date"}).fill("2026-11-24");
    const alert=page.getByRole("alert").first();
    const lang=page.locator("#mes-language");
    for(const [language,message] of [["en","The service could not complete your request."],["id","Layanan belum dapat memenuhi permintaan."],["zh-CN","服务暂时无法完成请求。"]]){
      await lang.selectOption(language);
      await alert.getByText(message,{exact:true}).waitFor();
    }
    assert.equal(await alert.evaluate(e=>getComputedStyle(e).animationName),"feedback-enter");
    await page.emulateMedia({reducedMotion:"reduce"});
    assert.equal(await alert.evaluate(e=>getComputedStyle(e).animationName),"none");
    await page.unroute("**/api/v1/dashboard?**");
    await lang.selectOption("en");
    await page.getByRole("button",{name:"Retry"}).click();
    await page.locator(".plant-output dd").filter({hasText:/^6$/}).waitFor();
    for(const screen of ["engineering/work-orders/technics","work-order/technics"]) {
      await page.goto(base+"/#"+screen);
      await page.getByRole("link",{name:"WO-DEMO-1P",exact:true}).click();
      const saved=page.getByRole("table",{name:"Process sequence · DEMO-1P-ROUTE · Revision 1"});
      await saved.getByRole("rowheader",{name:"4",exact:true}).waitFor();
      assert.deepEqual(await saved.locator("tbody th").allTextContents(),["1","2","3","4"]);
      const comparison=page.getByRole("combobox",{name:/Comparison route from this model revision/});
      await comparison.selectOption({label:"DEMO-E2E · Revision 1"});
      await page.getByRole("table",{name:"Comparison route · DEMO-E2E · Revision 1"}).locator("tbody th").first().waitFor();
      assert.equal(await saved.count(),1);
      assert.equal(new URL(page.url()).hash,"#"+screen+"?wo=WO-DEMO-1P");
      const link=page.getByRole("link",{name:"Open source model route"});
      assert.match(await link.getAttribute("href"),/^#product-model\/technics\?revision=\d+&plan=\d+$/);
      await page.getByRole("link",{name:"Back to work orders"}).click();
      await page.getByRole("link",{name:"WO-DEMO-1P",exact:true}).waitFor();
    }
    await page.setViewportSize({width:375,height:812});
    await page.goto(base+"/#engineering/work-orders/technics?wo=WO-DEMO-1P");
    const units=page.locator("details").filter({has:page.locator("summary",{hasText:"Unit list"})});
    await units.locator("summary").click();
    const size=units.getByLabel("Rows per page",{exact:true});
    await size.scrollIntoViewIfNeeded();
    await size.focus();
    await size.press("ArrowDown");
    await units.getByText("1–50 of 60",{exact:true}).waitFor();
    await size.press("ArrowDown");
    await units.getByText("60 results",{exact:true}).waitFor();
    const focusedAndVisible=control=>control.evaluate(element=>{
      const bounds=element.getBoundingClientRect();
      return document.activeElement===element&&bounds.top>=0&&bounds.bottom<=innerHeight;
    });
    assert.ok(await focusedAndVisible(size),"Row count control moved out of view after loading 60 rows");
    await size.press("ArrowUp");
    await units.getByRole("button",{name:"Page 2",exact:true}).click();
    await units.getByText("51–60 of 60",{exact:true}).waitFor();
    const previous=units.getByRole("button",{name:"Previous",exact:true});
    await previous.click();
    await units.getByText("1–50 of 60",{exact:true}).waitFor();
    assert.ok(await focusedAndVisible(previous),"Previous page control moved out of view");
    await page.goto(base+"/#system/process");
    const processes=page.getByRole("table",{name:"Process catalog",exact:true});
    const filterToggle=page.getByRole("button",{name:/^Column filter(?: · 1)?$/});
    const filterValue=page.getByRole("searchbox",{name:"Value contains",exact:true});
    const clearFilter=page.getByRole("button",{name:"Clear column filter",exact:true});
    await filterToggle.press("Enter");
    for(const collapse of [false,true]) {
      await filterValue.fill("PRC-01");
      await processes.getByRole("rowheader",{name:"PRC-01",exact:true}).waitFor();
      await processes.getByRole("rowheader",{name:"PRC-02",exact:true}).waitFor({state:"detached"});
      if(collapse)await filterToggle.press("Enter");
      await clearFilter.press("Enter");
      await processes.getByRole("rowheader",{name:"PRC-02",exact:true}).waitFor();
      await clearFilter.waitFor({state:"detached"});
      assert.equal(await filterToggle.getAttribute("aria-expanded"),String(!collapse));
      const expectedFocus=collapse?filterToggle:filterValue;
      assert.ok(await expectedFocus.evaluate(el=>el===document.activeElement),"Clear filter lost keyboard focus");
    }
    await page.close();
    console.log("PASS DB dashboard, removed sample links, translated live alerts, motion preference and retry");
    console.log("PASS Engineering and Planning WO list, saved process order, read-only alternative route and return");
  } finally {await browser.close();}
}
