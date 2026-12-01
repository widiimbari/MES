import { chromium } from "playwright";
import assert from "node:assert/strict";
const [url,folder]=process.argv.slice(2);
if(!url?.startsWith("http://127.0.0.1:")||!folder) throw Error("URL dan folder artefak uji diperlukan");
const channel=process.env.MES_BROWSER_CHANNEL||"msedge";
const browser=await chromium.launch({headless:true,channel:channel==="headless-shell"?undefined:channel});
try{
 const page=await browser.newPage({viewport:{width:1280,height:800}});
 await page.goto(url);
 const action = (name,exact=false) => page.getByRole("link",{name,exact}).or(page.getByRole("button",{name,exact}));
 const language=page.locator("#mes-language");
 await language.selectOption("id");
 await action("Daftarkan unit").click();
 for (const [label,value] of [["Work order","WO-BROWSER"],["Model meter","SIM"],["Barcode unit","UI-0001"]])await page.getByLabel(label,{exact:true}).fill(value);
 await page.getByRole("button",{name:"Simpan unit"}).click();
 await page.getByRole("status").filter({hasText:"UI-0001 terdaftar"}).waitFor();
 await action("UI-0001",true).click();
 await page.getByText("Tertahan",{exact:true}).waitFor();
 await page.screenshot({path:folder+"/portal-trace.png"});
 await page.setViewportSize({width:390,height:844});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await action("Work order & unit",true).click();
 await action("UI-0001",true).waitFor();
 console.log("PASS: form PPIC, trace, layout 390px");
}finally{await browser.close();}

