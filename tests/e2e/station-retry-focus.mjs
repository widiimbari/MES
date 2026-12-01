import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";

const options="**/engineering/station-options";
const detail="**/engineering/routes/7";
const edits="**/engineering/routes/edit";
const unbind=(page,id)=>page.getByRole("button",{name:"Unbind station BENCH-"+id,exact:true});
const focused=locator=>locator.evaluate(el=>el===document.activeElement);
const active=page=>page.evaluate(()=>document.activeElement.getAttribute("aria-label")||
  (document.activeElement.tagName==="BODY"?"BODY":document.activeElement.textContent.trim()));

async function tabTo(page,locator){
  await locator.waitFor();
  for(let count=0;count<180;count++){
    if(await focused(locator))return;
    await page.keyboard.press("Tab");
  }
  assert.fail("Control unreachable by Tab");
}

// Starts on a stale route with station 17 still shown. Intercept only the option read;
// the route version, rejected POST and replacement detail come from the HTTP fixture.
export async function stationRetry(page,scenario="retained"){
  const disclosure=page.locator(".eng-station-panel details");
  const release=page.getByRole("button",{name:"Release route revision"});
  const retry=page.getByRole("button",{name:"Retry",exact:true});
  assert.equal(await disclosure.evaluate(el=>el.open),false);
  await tabTo(page,unbind(page,17));
  const transactions=[];
  const record=req=>{
    if(req.url().endsWith("/routes/edit"))transactions.push("POST v"+req.postDataJSON().version);
    if(req.url().endsWith("/routes/7"))transactions.push("GET route");
    if(req.url().endsWith("/station-options"))transactions.push("GET options");
  };
  page.on("request",record);
  let reads=0,unhold,showError;
  const hold=new Promise(resolve=>{unhold=resolve;});
  const beforeError=new Promise(resolve=>{showError=resolve;});
  const handler=async route=>{
    assert.equal(route.request().method(),"GET");
    if(++reads===1){
      if(scenario==="moved-before-503")await beforeError;
      return route.fulfill({status:503,contentType:"application/json",body:"{}"});
    }
    await hold;
    await route.continue().catch(error=>{if(scenario!=="navigation")throw error;});
  };
  await page.route(options,handler);
  try{
    const rejected=page.waitForResponse(edits),freshRoute=page.waitForResponse(detail);
    await page.keyboard.press("Enter");
    assert.equal((await rejected).status(),409);
    const version=(await (await freshRoute).json()).edit_version;
    let other;
    if(scenario==="moved-before-503"){
      await tabTo(page,disclosure.locator("summary"));
      other=await page.evaluateHandle(()=>document.activeElement);
      showError();
    }
    await retry.waitFor();
    console.log(scenario,"503",await active(page),"route version",version);
    if(other){
      assert.equal(await other.evaluate(el=>el===document.activeElement),true);
      assert.equal(transactions.filter(x=>x.startsWith("POST")).length,1);
      assert.equal(reads,1);
      return version;
    }
    assert.equal(await focused(retry),true,"visible Retry must receive lost focus after 503");
    assert.equal(await disclosure.evaluate(el=>el.open),false);
    assert.match(await retry.locator("..").innerText(),/Station.*temporarily unavailable/i);
    assert.equal(await release.isDisabled(),true);
    if(scenario!=="removed")assert.equal(await unbind(page,17).isDisabled(),true);
    const nextRead=page.waitForRequest(options);
    await page.keyboard.press("Enter");
    await nextRead;
    await page.getByText("Refreshing route and station options…",{exact:true}).waitFor();
    assert.equal(await focused(retry),true,"Retry must keep focus during its GET");
    await page.keyboard.press("Enter");
    console.log(scenario,"held GET",await active(page));
    assert.equal(await release.isDisabled(),true);
    assert.equal(reads,2,"repeat Enter must not enqueue another GET");
    if(scenario==="moved"){
      await page.keyboard.press("Shift+Tab");
      other=await page.evaluateHandle(()=>document.activeElement);
      assert.ok(!await focused(retry)&&await active(page)!=="BODY");
    }
    if(scenario==="navigation"){
      // An in-app hash change unmounts the old route without replacing the document.
      const navigationRead=page.waitForResponse("**/engineering/routes/5");
      await page.evaluate(()=>{location.hash=location.hash.replace("plan=7","plan=5");});
      await navigationRead;
      await tabTo(page,release);
    }
    unhold();
    if(scenario!=="navigation"){
      await page.getByText("Review the updated step and station options before submitting again.",{exact:true}).waitFor();
      assert.equal(await release.isEnabled(),true);
      if(other){
        assert.equal(await other.evaluate(el=>el===document.activeElement),true,"user's new focus must survive");
      }else{
        const destination=scenario==="removed"?disclosure.locator("summary"):unbind(page,17);
        assert.equal(await focused(destination),true,"restore the affected binding, or the station disclosure when gone");
      }
    }else{
      await page.locator('.eng-station-bind select[name="station"]').waitFor({state:"attached"});
      assert.equal(await focused(release),true,"old route must leave the new route focus alone");
    }
    console.log(scenario,"after recovery",await active(page),JSON.stringify(transactions));
    assert.equal(reads,scenario==="navigation"?3:2); // New route loads its own options.
    assert.equal(transactions.filter(x=>x.startsWith("POST")).length,1,"no automatic POST");
    if(scenario!=="navigation"){
      assert.equal(transactions.filter(x=>x==="GET route").length,1);
      assert.equal(transactions.filter(x=>x==="GET options").length,2);
    }
    return version;
  }finally{
    showError();unhold();
    page.off("request",record);
    await page.unroute(options,handler);
  }
}

async function initialStationRetry(page,url,scenario,draft){
  const empty=draft==="empty-draft";
  const detailPath="/api/v1/engineering/routes/"+(empty?9:7);
  const retry=page.getByRole("button",{name:"Retry",exact:true});
  const summary=page.locator(".eng-station-panel summary");
  const heading=page.getByRole("heading",{level:2,name:"QA-EMPTY · Revision 2",exact:true});
  const routes=[],posts=[],optionStatuses=[];
  let reads=0,resume,finished;
  const hold=new Promise(resolve=>{resume=resolve;});
  const oldRequestDone=new Promise(resolve=>{finished=resolve;});
  page.on("request",req=>{
    if(req.method()==="POST")posts.push(req.url());
    if(/\/engineering\/routes\/\d+$/.test(req.url()))routes.push(new URL(req.url()).pathname);
  });
  page.on("response",res=>{if(res.url().endsWith("/station-options"))optionStatuses.push(res.status());});
  await page.route(options,async route=>{
    assert.equal(route.request().method(),"GET");
    if(++reads===1)return route.fulfill({status:503,contentType:"application/json",body:"{}"});
    if(reads===2){
      await hold;
      try{await route.continue();}
      catch(error){if(scenario!=="navigation")throw error;}
      finally{finished();}
    }else await route.continue();
  });
  try{
    const detailRead=page.waitForResponse(res=>new URL(res.url()).pathname===detailPath);
    await page.goto(url(draft));
    const route=await (await detailRead).json();
    if(empty)assert.deepEqual(route.steps,[]);
    await tabTo(page,retry);
    if(empty)assert.equal(await summary.count(),0);
    else assert.equal(await summary.evaluate(el=>el.parentElement.open),false);
    assert.equal(reads,1);
    const next=page.waitForRequest(options);
    await page.keyboard.press("Enter");
    await next;
    await page.getByText("Refreshing route and station options…",{exact:true}).waitFor();
    assert.equal(await focused(retry),true);
    await page.keyboard.press("Enter");
    console.log(draft,scenario,"held GET",await active(page));
    assert.equal(reads,2);

    let destination=empty?heading:summary;
    if(scenario==="moved"){
      destination=page.getByRole("button",{name:"Release route revision"});
      await tabTo(page,destination);
    }else if(scenario==="navigation"){
      destination=page.locator('.eng-route-choice[href$="plan=5"]');
      await tabTo(page,destination);
      const newDetail=page.waitForResponse("**/engineering/routes/5");
      await page.keyboard.press("Enter");
      await newDetail;
      await page.locator('.eng-station-bind select').first().waitFor({state:"attached"});
      destination=page.getByRole("button",{name:"Release route revision"});
      await tabTo(page,destination);
    }
    resume();
    await oldRequestDone;
    await retry.waitFor({state:"detached"});
    if(!empty||scenario==="navigation")await page.locator('.eng-station-bind select').first().waitFor({state:"attached"});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    console.log(draft,scenario,"settled",await active(page),JSON.stringify({routes,reads,optionStatuses,posts}));
    assert.equal(await focused(destination),true,"focus the route context or preserve the operator's destination");
    if(!empty||scenario==="navigation")assert.equal(await summary.evaluate(el=>el.parentElement.open),false);
    assert.deepEqual(posts,[]);
    if(scenario!=="navigation")assert.deepEqual(optionStatuses,[503,200]);
    assert.deepEqual(routes,scenario==="navigation"?[detailPath,"/api/v1/engineering/routes/5"]:[detailPath]);
    assert.equal(reads,scenario==="navigation"?3:2); // The new draft reads its own options.
  }finally{resume();}
}

export async function testStationFocus(origin,url,initialDraft){
  const cache=fileURLToPath(new URL("../../build/playwright/",import.meta.url));
  if(!process.env.PLAYWRIGHT_BROWSERS_PATH&&existsSync(cache))process.env.PLAYWRIGHT_BROWSERS_PATH=cache;
  const {chromium}=await import("playwright");
  const browser=await chromium.launch({channel:process.env.MES_BROWSER_CHANNEL});
  const endpoint=origin+"/api/v1/engineering/routes/";
  const current=async()=>(await fetch(endpoint+"7")).json();
  async function change(action,station){
    const {edit_version:version}=await current();
    const response=await fetch(endpoint+"edit",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({route:7,version,action,step:11,station,profile:action==="bind"?station*10+1:undefined})});
    assert.equal(response.status,200);
  }
  try{
    if(initialDraft){
      for(const scenario of ["retained","moved","navigation"]){
        const page=await browser.newPage();
        page.setDefaultTimeout(6000);
        await initialStationRetry(page,url,scenario,initialDraft);
        await page.close();
      }
      console.log("PASS",initialDraft,"initial 503: focus after retry, focus moved, and navigation");
      return;
    }
    for(const scenario of ["retained","removed","moved","moved-before-503","navigation"]){
      const page=await browser.newPage();
      page.setDefaultTimeout(6000);
      if(!(await current()).steps[0].stations.some(s=>s.station_id===17))await change("bind",17);
      const initialOptions=page.waitForResponse(options);
      await page.goto(url("binding-race"));
      await initialOptions;
      await unbind(page,17).waitFor();
      if(scenario==="removed")await change("unbind",17);
      else{
        const has19=(await current()).steps[0].stations.some(s=>s.station_id===19);
        await change(has19?"unbind":"bind",19);
      }
      const version=await stationRetry(page,scenario);
      if(scenario==="retained"){
        const posted=page.waitForResponse(edits);
        await page.keyboard.press("Enter");
        const res=await posted;
        assert.equal(res.status(),200);
        assert.deepEqual(res.request().postDataJSON(),{route:7,action:"unbind",version,step:11,station:17});
        assert.ok(!(await current()).steps[0].stations.some(s=>s.station_id===17));
      }
      await page.close();
    }
    console.log("PASS station retry focus, one GET, explicit unbind, missing binding, Tab and route navigation");
  }finally{await browser.close();}
}
