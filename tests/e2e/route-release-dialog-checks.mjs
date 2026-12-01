import assert from "node:assert/strict";
import {stationRetry} from "./station-retry-focus.mjs";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";

// Sample synchronously: a MutationObserver alone misses a hide followed by a focus
// transfer in the same task. Also cover focus moving into an already-hidden subtree.
function trackReleaseFocus(){
  const events=[];
  window.releaseFocus={phase:"",events,record};
  function describe(node){
    if(!node)return null;
    return node.tagName+(node.id?"#"+node.id:"")+
      (node.matches("button,[role=status]")?" "+node.textContent.trim():"");
  }
  function record(when){
    if(!window.releaseFocus.phase)return;
    const active=document.activeElement;
    events.push({phase:window.releaseFocus.phase,when,active:describe(active),
      hidden:describe(active?.closest('[aria-hidden="true"]'))});
  }
  document.addEventListener("focusin",()=>record("focusin"),true);
  const set=Element.prototype.setAttribute;
  Element.prototype.setAttribute=function(name,value){
    set.call(this,name,value);
    if(name==="aria-hidden"&&value==="true"&&this.contains(document.activeElement))record("set aria-hidden");
  };
}

export async function testReleaseFocus(origin,url){
  const cache=fileURLToPath(new URL("../../build/playwright/",import.meta.url));
  if(!process.env.PLAYWRIGHT_BROWSERS_PATH&&existsSync(cache))process.env.PLAYWRIGHT_BROWSERS_PATH=cache;
  const {chromium}=await import("playwright");
  const browser=await chromium.launch({channel:process.env.MES_BROWSER_CHANNEL});
  try{
    const page=await browser.newPage();
    await page.addInitScript(trackReleaseFocus);
    const warnings=[],posts=[];
    const logs=await page.context().newCDPSession(page);
    logs.on("Log.entryAdded",({entry})=>{if(/blocked aria-hidden/i.test(entry.text))warnings.push(entry.text);});
    await logs.send("Log.enable");
    page.on("request",req=>{if(req.method()==="POST"&&req.url()===origin+"/api/v1/engineering/routes/edit")posts.push(req.postDataJSON());});
    await page.goto(url("inactive-released"));
    const trigger=page.getByRole("button",{name:"Release route revision"}),dialog=page.getByRole("dialog");
    const phase=name=>page.evaluate(value=>{window.releaseFocus.phase=value;},name);
    async function settled(label){
      await page.waitForFunction(expected=>document.activeElement?.textContent.trim()===expected,label,{timeout:5000});
      await page.evaluate(async()=>{
        const dialog=document.querySelector('[role="dialog"], dialog[open]');
        await Promise.all((dialog?.getAnimations()??[]).map(animation=>animation.finished.catch(()=>{})));
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        window.releaseFocus.record("settled");
      });
      assert.equal(await page.evaluate(()=>document.activeElement?.textContent.trim()),label);
    }
    await phase("open by pointer");
    await trigger.click();
    await settled("Cancel");
    await phase("Escape");
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"detached"});
    await settled("Release route revision");
    assert.deepEqual(posts,[]);
    await phase("open by keyboard");
    await page.keyboard.press("Enter");
    await settled("Cancel");
    await phase("confirm release");
    await dialog.getByRole("button",{name:"Confirm release"}).press("Enter");
    await dialog.waitFor({state:"detached"});
    await settled("Route revision released.");
    const events=await page.evaluate(()=>window.releaseFocus.events);
    console.log("DOM",JSON.stringify({events,warnings,posts}));
    assert.deepEqual(events.filter(event=>event.hidden),[],"focus must stay outside aria-hidden throughout transitions");
    assert.deepEqual(warnings,[]);
    assert.deepEqual(posts,[{route:5,version:2,action:"release"}]);
    console.log("PASS pointer/keyboard open on Cancel, Escape restores trigger, successful release focuses notification");
  }finally{await browser.close();}
}

export async function testReleaseDialog(origin,url){
  const cache=fileURLToPath(new URL("../../build/playwright/",import.meta.url));
  if(!process.env.PLAYWRIGHT_BROWSERS_PATH&&existsSync(cache))process.env.PLAYWRIGHT_BROWSERS_PATH=cache;
  const {chromium}=await import("playwright");
  const browser=await chromium.launch({channel:process.env.MES_BROWSER_CHANNEL});
  try{
    const page=await browser.newPage();
    page.setDefaultTimeout(6000);
    const posts=[],warnings=[],errors=[];
    const logs=await page.context().newCDPSession(page);
    logs.on("Log.entryAdded",({entry})=>{if(/blocked aria-hidden/i.test(entry.text))warnings.push(entry.text);});
    await logs.send("Log.enable");
    const edit="/api/v1/engineering/routes/edit";
    page.on("request",req=>{if(req.method()==="POST"&&req.url()===origin+edit)posts.push(req.postDataJSON());});
    page.on("console",msg=>{if(/blocked aria-hidden/i.test(msg.text()))warnings.push(msg.text());});
    page.on("pageerror",err=>errors.push(err.message));
    const dialog=page.getByRole("dialog"),confirm=dialog.getByRole("button",{name:"Confirm release"});
    async function review(){
      await page.getByRole("button",{name:"Release route revision"}).click();
      await confirm.waitFor();
    }
    const detail=async id=>(await fetch(origin+"/api/v1/engineering/routes/"+id)).json();
    const retired=dialog.getByRole("listitem").filter({hasText:"PRC-01"}).filter({hasText:"BENCH-PRC-09"}).filter({hasText:"PROFILE-09"}).filter({hasText:"Retired"});
    await page.goto(url("mixed-retired"));
    await review();
    assert.equal(await confirm.isDisabled(),true,"mixed Retired must block confirmation");
    await retired.waitFor();
    await dialog.locator("form").evaluate(form=>form.requestSubmit());
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    assert.equal(posts.length,0,"blocked review dispatched a POST");
    console.log("PASS mixed Retired names step, station, profile and status; zero POST");

    const initial=await detail(2);
    await page.getByRole("button",{name:"Unbind station BENCH-PRC-09"}).click();
    await page.getByRole("button",{name:"Unbind station BENCH-PRC-09"}).waitFor({state:"detached"});
    await page.reload();
    await review();
    const updated=await detail(2);
    assert.equal(updated.edit_version,initial.edit_version+1);
    assert.equal(await confirm.isEnabled(),true);
    await confirm.press("Enter");
    await dialog.waitFor({state:"hidden"});
    await page.waitForFunction(()=>document.activeElement?.textContent==="Route revision released."&&!document.activeElement.closest('[aria-hidden="true"]'));
    const released=await detail(2);
    assert.equal(released.status,"Released");
    assert.equal(released.edit_version,updated.edit_version);
    assert.deepEqual(posts.map(p=>[p.route,p.action,p.version]),[[2,"unbind",initial.edit_version],[2,"release",updated.edit_version]]);
    assert.deepEqual(warnings,[]);
    console.log("PASS unbind increments once; release after reload uses new version and focuses success");

    // Hold each response independently so all three assertions run at deterministic stages.
    await page.goto(url("catalogue-race"));
    await review();
    assert.equal(await confirm.isEnabled(),true);
    let allowPost,allowDetail;
    const postGate=new Promise(resolve=>{allowPost=resolve;});
    const detailGate=new Promise(resolve=>{allowDetail=resolve;});
    const routePath="/api/v1/engineering/routes/6";
    const profileMessage=dialog.getByText("A station operation profile linked to a route step is not released.",{exact:true});
    let messagesDuringRefresh,messagesAfterRefresh;
    await page.route(origin+edit,async r=>{const response=await r.fetch();await postGate;await r.fulfill({response});});
    await page.route(origin+routePath,async r=>{const response=await r.fetch();await detailGate;await r.fulfill({response});});
    try{
      const posted=page.waitForRequest(origin+edit);
      await confirm.click();
      await posted;
      assert.equal(await dialog.locator('button[type="submit"]').isDisabled(),true,"pending POST must lock confirmation");
      const reading=page.waitForRequest(origin+routePath),failed=page.waitForResponse(origin+edit);
      allowPost();
      const conflict=await failed;
      assert.equal(conflict.status(),409);
      assert.equal((await conflict.json()).error,"STEP_OPERATION_PROFILE_NOT_RELEASED");
      await reading;
      assert.equal(await confirm.isDisabled(),true,"held refresh must lock confirmation");
      await profileMessage.first().waitFor();
      messagesDuringRefresh=await profileMessage.count();
      allowDetail();
      await retired.waitFor();
      assert.equal(await confirm.isDisabled(),true,"refreshed blocker must lock confirmation");
      messagesAfterRefresh=await profileMessage.count();
      assert.equal(posts.filter(p=>p.route===6).length,1);
    }finally{allowPost();allowDetail();}
    const sole=await page.request.post(origin+edit,{data:{route:4,action:"release",version:2}});
    assert.equal(sole.status(),409);
    assert.equal((await sole.json()).error,"REQUIRED_STEP_STATION_MISSING");
    assert.deepEqual(errors,[]);
    console.log("PASS catalogue race: single 409; confirmation locked before, during held GET and after refresh");
    await testBindingRecovery(browser,url("binding-race"),origin+edit);

    await page.goto(url("sole-inactive"));
    await review();
    assert.equal(await confirm.isDisabled(),true,"the only inactive station cannot cover a mandatory step");
    await dialog.getByText("Assign an active station to these mandatory steps before release.",{exact:true}).waitFor();
    const coverage=await dialog.innerText();
    await dialog.locator("form").evaluate(form=>form.requestSubmit());
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    assert.equal(posts.filter(p=>p.route===8).length,0,"sole inactive station review must not dispatch a POST");
    assert.deepEqual({
      profileConflictMessages:{duringRefresh:messagesDuringRefresh,afterRefresh:messagesAfterRefresh},
      inactiveBinding:{step:coverage.includes("PRC-01"),station:coverage.includes("BENCH-PRC-09"),profile:coverage.includes("PROFILE-09")},
    },{
      profileConflictMessages:{duringRefresh:1,afterRefresh:1},
      inactiveBinding:{step:true,station:true,profile:true},
    },"release dialog must announce one profile conflict and identify the sole inactive binding");
    console.log("PASS release dialog: one profile error after refresh; sole inactive binding is identified and sends no POST");

    await page.goto(url("sole-draft"));
    await review();
    assert.equal(await confirm.isDisabled(),true,"sole Draft profile must block confirmation");
    await dialog.getByText("Assign an active station to these mandatory steps before release.",{exact:true}).waitFor();
    const soleDraftBlocker=dialog.getByRole("listitem").filter({hasText:"PRC-01"}).filter({hasText:"BENCH-PRC-09"}).filter({hasText:"PROFILE-09"}).filter({hasText:"Draft"});
    await soleDraftBlocker.getByText(/Reason: A station operation profile linked to a route step is not released\./).waitFor();
    await dialog.locator("form").evaluate(form=>form.requestSubmit());
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    assert.equal(posts.filter(p=>p.route===4).length,0,"sole Draft UI review must not dispatch a POST");
    console.log("PASS sole Draft UI review blocks confirmation, names step/station/profile/reason, and sends zero POST");

    await page.evaluate(()=>localStorage.setItem("mes.language","id"));
    await page.goto(url("mixed-draft"));
    await page.reload();
    await page.getByRole("button",{name:"Rilis revisi rute"}).click();
    const confirmId=dialog.getByRole("button",{name:"Konfirmasi rilis"});
    await confirmId.waitFor();
    assert.equal(await confirmId.isDisabled(),true,"mixed Draft must block confirmation in Indonesian locale");
    const mixedDraftId=dialog.getByRole("listitem").filter({hasText:"PRC-01"}).filter({hasText:"BENCH-PRC-09"}).filter({hasText:"PROFILE-09"}).filter({hasText:"Draf"});
    await mixedDraftId.getByText("Alasan: Profil operasi station pada langkah rute belum dirilis.",{exact:true}).waitFor();
    assert.equal((await dialog.innerText()).includes("STEP_OPERATION_PROFILE_NOT_RELEASED"),false,"Indonesian blocker reason must be localized");
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    await page.evaluate(()=>localStorage.setItem("mes.language","en"));
    await page.goto(url("optional"));
    await page.reload();
    console.log("PASS mixed Draft localizes release_blocker reason in Indonesian without raw error code");
    await review();
    const optionalBlocker=dialog.getByRole("listitem").filter({hasText:"PRC-01"}).filter({hasText:"BENCH-PRC-09"}).filter({hasText:"PROFILE-09"});
    await optionalBlocker.getByText(/Reason:/).waitFor();
    const unbindBlocker=dialog.getByRole("button",{name:"Unbind station BENCH-PRC-09",exact:true});
    assert.equal(await unbindBlocker.count(),1,"optional-step blocker must offer one unbind action");
    let conflictOnce=true;
    const unbindConflictHandler=async r=>{
      if(conflictOnce){conflictOnce=false;return r.fulfill({status:409,contentType:"application/json",body:JSON.stringify({error:"ROUTE_VERSION_CONFLICT"})});}
      return r.continue();
    };
    const bumpVersionHandler=async r=>{
      const response=await r.fetch();
      const data=await response.json();
      return r.fulfill({status:200,contentType:"application/json",body:JSON.stringify({...data,edit_version:data.edit_version+1})});
    };
    await page.route(origin+edit,unbindConflictHandler);
    await page.route(origin+"/api/v1/engineering/routes/3",bumpVersionHandler);
    try{
      const refreshedRoute=page.waitForRequest(origin+"/api/v1/engineering/routes/3");
      const refreshedOptions=page.waitForRequest(origin+"/api/v1/engineering/station-options");
      await unbindBlocker.click();
      await Promise.all([refreshedRoute,refreshedOptions]);
      await dialog.getByText("The draft changed. Close this review and check the latest revision.",{exact:true}).waitFor();
      assert.equal(await unbindBlocker.isDisabled(),true,"stale review must lock dialog unbind action after 409");
      assert.equal(await confirm.isDisabled(),true,"stale review must lock confirmation after 409");
    }finally{
      await page.unroute(origin+edit,unbindConflictHandler);
      await page.unroute(origin+"/api/v1/engineering/routes/3",bumpVersionHandler);
    }
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    await page.reload();
    await review();
    const optionalBefore=await detail(3);
    await unbindBlocker.click();
    await dialog.waitFor({state:"hidden"});
    const optionalAfter=await detail(3);
    assert.equal(optionalAfter.edit_version,optionalBefore.edit_version+1,"release blocker unbind must advance edit_version");
    assert.deepEqual(posts.at(-1),{route:3,version:optionalBefore.edit_version,action:"unbind",step:11,station:9},"release blocker action must use the reviewed version");
    console.log("PASS optional-step blocker handles unbind 409 refresh/stale lock and explicit unbind with edit_version increment");
    await testOpenConflictDialogFocus(page,origin,url,posts);
    await testSameVersionUnknownConflict(page,origin,url,posts);
  }finally{await browser.close();}
}

async function testOpenConflictDialogFocus(page,origin,url,posts){
  const edit=origin+"/api/v1/engineering/routes/edit";
  const routeUrl=origin+"/api/v1/engineering/routes/5";
  const dialog=page.getByRole("dialog");
  const confirm=dialog.getByRole("button",{name:"Confirm release",exact:true});
  const cancel=dialog.getByRole("button",{name:"Cancel",exact:true});
  const trigger=page.getByRole("button",{name:"Release route revision",exact:true});
  const activeInfo=()=>page.evaluate(()=>{
    const el=document.activeElement;
    return {
      tag:el?.tagName??null,
      id:el?.id||null,
      role:el?.getAttribute("role")||null,
      text:el?.textContent?.trim()||"",
      inDialog:Boolean(el?.closest('[role="dialog"]')),
      guard:Boolean(el?.hasAttribute("data-base-ui-focus-guard")),
    };
  });

  for(const mode of ["stay","voluntary-move","close-during-get"]){
    const beforePosts=posts.length;
    let bumped=false,allowDetail,detailStarted;
    const detailGate=new Promise(resolve=>{allowDetail=resolve;});
    const detailRequested=new Promise(resolve=>{detailStarted=resolve;});
    const conflictPost=async r=>{
      if(r.request().method()!=="POST")return r.continue();
      bumped=true;
      return r.fulfill({status:409,contentType:"application/json",body:JSON.stringify({error:"ROUTE_VERSION_CONFLICT"})});
    };
    const conflictGet=async r=>{
      const res=await r.fetch();
      const data=await res.json();
      if(!bumped)return r.fulfill({status:200,contentType:"application/json",body:JSON.stringify(data)});
      detailStarted();
      await detailGate;
      const bumpedSteps=data.steps.map(s=>s.id===data.steps[0].id?{
        ...s,
        stations:[
          ...s.stations,
          {code:"BENCH-PRC-19",station_id:19,operation_profile_id:119,profile_code:"PROFILE-19",binding_active:true,station_active:true,profile_status:"Retired",active:false,release_blocker:"STEP_OPERATION_PROFILE_NOT_RELEASED"},
        ],
      }:s);
      return r.fulfill({status:200,contentType:"application/json",body:JSON.stringify({...data,edit_version:data.edit_version+1,steps:bumpedSteps})});
    };
    await page.route(edit,conflictPost);
    await page.route(routeUrl,conflictGet);
    try{
      await page.goto(url("inactive-released"));
      await page.reload();
      await trigger.focus();
      await page.keyboard.press("Enter");
      await cancel.waitFor();
      assert.equal((await activeInfo()).text,"Cancel");
      await page.keyboard.press("Tab");
      assert.equal((await activeInfo()).text,"Confirm release");
      await page.keyboard.press("Enter");
      await detailRequested;
      assert.equal(await confirm.isDisabled(),true,"held GET after 409 must keep confirmation locked");
      await page.waitForFunction(()=>{
        const el=document.activeElement;
        return Boolean(el?.closest('[role="dialog"]'))&&el?.getAttribute("role")==="alert"&&!el?.hasAttribute("data-base-ui-focus-guard");
      },{timeout:3000});
      const duringGet=await activeInfo();
      assert.equal(duringGet.inDialog,true);
      assert.equal(duringGet.guard,false);
      assert.notEqual(duringGet.tag,"BODY");
      assert.equal(posts.length-beforePosts,1,"409 conflict must dispatch exactly one POST");

      if(mode==="stay"){
        allowDetail();
        await dialog.getByText("The draft changed. Close this review and check the latest revision.",{exact:true}).waitFor();
        await dialog.getByRole("listitem").filter({hasText:"PROFILE-19"}).filter({hasText:"Retired"}).waitFor();
        assert.equal(await confirm.isDisabled(),true,"stale 409 after GET must keep confirmation locked");
        await page.waitForFunction(()=>{
          const el=document.activeElement;
          return Boolean(el?.closest('[role="dialog"]'))&&el?.textContent?.includes("The draft changed.");
        },{timeout:3000});
        const afterGet=await activeInfo();
        assert.equal(afterGet.inDialog,true);
        assert.equal(afterGet.guard,false);
        assert.notEqual(afterGet.tag,"BODY");
        await page.keyboard.press("Tab");
        const onTab=await activeInfo();
        assert.equal(onTab.tag,"BUTTON");
        assert.equal(onTab.text,"Cancel");
        assert.equal(onTab.guard,false);
        await page.keyboard.press("Shift+Tab");
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const onShiftTab=await activeInfo();
        assert.equal(onShiftTab.inDialog,true);
        assert.equal(onShiftTab.guard,false);
        assert.equal(onShiftTab.text,"Cancel");
        await page.keyboard.press("Enter");
        await dialog.waitFor({state:"hidden"});
        await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==="Release route revision",{timeout:3000});
      }else if(mode==="voluntary-move"){
        await page.keyboard.press("Tab");
        assert.equal((await activeInfo()).text,"Cancel");
        allowDetail();
        await dialog.getByText("The draft changed. Close this review and check the latest revision.",{exact:true}).waitFor();
        assert.equal((await activeInfo()).text,"Cancel","voluntary operator focus on Cancel must not be stolen after GET");
        await page.keyboard.press("Escape");
        await dialog.waitFor({state:"hidden"});
        await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==="Release route revision",{timeout:3000});
      }else{
        await page.keyboard.press("Escape");
        await dialog.waitFor({state:"hidden"});
        await page.locator("#mes-language").focus();
        assert.equal((await activeInfo()).id,"mes-language");
        allowDetail();
        await page.waitForTimeout(150);
        assert.equal(await dialog.count(),0,"closed dialog must stay closed after late GET");
        assert.equal((await activeInfo()).id,"mes-language","late GET must not steal focus after dialog closed");
      }
      assert.equal(posts.length-beforePosts,1,"no extra POST allowed during/after 409 recovery");
    }finally{
      allowDetail?.();
      await page.unroute(edit,conflictPost);
      await page.unroute(routeUrl,conflictGet);
    }
  }
  console.log("PASS open RouteRelease dialog 409 focus recovery: held GET, stale+Retired after GET, Tab/Shift+Tab/Enter/Escape, voluntary move, and closed-dialog guard; exactly one POST");
}

async function testSameVersionUnknownConflict(page,origin,url,posts){
  const edit=origin+"/api/v1/engineering/routes/edit";
  const routeUrl=origin+"/api/v1/engineering/routes/5";
  const dialog=page.getByRole("dialog");
  const confirm=dialog.getByRole("button",{name:"Confirm release",exact:true});
  const cancel=dialog.getByRole("button",{name:"Cancel",exact:true});
  const trigger=page.getByRole("button",{name:"Release route revision",exact:true});
  const retry=page.getByRole("button",{name:"Retry",exact:true});
  const beforePosts=posts.length;
  let conflicted=false,staleReads=0,servedFresh=false;
  let resolveStaleGet;
  const staleGetSeen=new Promise(resolve=>{resolveStaleGet=resolve;});
  const postHandler=async r=>{
    if(r.request().method()!=="POST")return r.continue();
    if(!conflicted){
      conflicted=true;
      return r.fulfill({status:409,contentType:"application/json",body:JSON.stringify({error:"UNKNOWN_RELEASE_CONFLICT"})});
    }
    const body=r.request().postDataJSON();
    assert.equal(body.version,3,"re-release after close/reopen must send the newer edit_version");
    return r.fulfill({status:200,contentType:"application/json",body:JSON.stringify({id:5})});
  };
  const getHandler=async r=>{
    const res=await r.fetch();
    const data=await res.json();
    if(!conflicted)return r.fulfill({status:200,contentType:"application/json",body:JSON.stringify(data)});
    if(staleReads===0){
      staleReads++;
      resolveStaleGet();
      // Brand-new JSON object with the exact same edit_version (2) after 409 unknown error code.
      return r.fulfill({status:200,contentType:"application/json",body:JSON.stringify({...data,edit_version:data.edit_version})});
    }
    servedFresh=true;
    return r.fulfill({status:200,contentType:"application/json",body:JSON.stringify({...data,edit_version:data.edit_version+1})});
  };
  await page.route(edit,postHandler);
  await page.route(routeUrl,getHandler);
  try{
    await page.goto(url("inactive-released"));
    await page.reload();
    await trigger.click();
    await cancel.waitFor();
    assert.equal(await confirm.isEnabled(),true);
    await confirm.click();
    await staleGetSeen;
    await dialog.getByRole("alert").waitFor();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await confirm.isDisabled(),true,"409 unknown code + GET 200 same edit_version must keep Confirm release locked");
    await dialog.locator("form").evaluate(form=>form.requestSubmit());
    await page.keyboard.press("Enter");
    assert.equal(posts.length-beforePosts,1,"no re-POST allowed on rejected version after same-version GET 200");

    // Closing dialog keeps page trigger locked while still on rejected version; Retry GET-only loads v3; reopen starts a fresh session.
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    assert.equal(await trigger.isDisabled(),true,"Release trigger must stay locked until newer edit_version is loaded");
    await retry.waitFor();
    await retry.click();
    await page.waitForFunction(()=>true);
    await trigger.waitFor({state:"visible"});
    await page.waitForFunction(sel=>!document.querySelector(sel)?.disabled,'button.primary',{timeout:3000});
    assert.equal(servedFresh,true);
    assert.equal(posts.length-beforePosts,1,"Retry must be GET-only with zero extra POST");

    await trigger.click();
    await cancel.waitFor();
    assert.equal(await dialog.getByRole("alert").count(),0,"close/reopen must start a clean review session");
    assert.equal(await confirm.isEnabled(),true,"reopened review on newer edit_version enables explicit confirmation");
    await confirm.click();
    await dialog.waitFor({state:"hidden"});
    await page.getByText("Route revision released.",{exact:true}).waitFor();
    assert.equal(posts.length-beforePosts,2,"explicit release on reopened session must dispatch one POST with newer version");
    assert.deepEqual(posts.slice(beforePosts),[{route:5,version:2,action:"release"},{route:5,version:3,action:"release"}]);
  }finally{
    await page.unroute(edit,postHandler);
    await page.unroute(routeUrl,getHandler);
  }
  console.log("PASS RouteRelease 409 unknown code + GET 200 same edit_version: locked without re-POST, GET-only retry, close/reopen fresh session");
}

async function testBindingRecovery(browser,url,endpoint){
  const a=await browser.newPage(),b=await browser.newPage();
  const changes=[];
  for(const page of [a,b]){
    page.setDefaultTimeout(6000);
    page.on("response",response=>{
      if(response.url()===endpoint){
        const edit=response.request().postDataJSON();
        changes.push([edit.action,edit.version,edit.station,edit.profile,response.status()]);
      }
    });
    await page.goto(url);
    await page.locator(".eng-station-panel summary").click();
  }
  const save=page=>page.locator(".eng-station-bind button").press("Enter");
  const unbind=(page,id)=>page.getByRole("button",{name:"Unbind station BENCH-"+id,exact:true});
  const reviewed=page=>page.getByText("Review the updated step and station options before submitting again.",{exact:true}).waitFor();
  await a.locator('select[name="station"]').selectOption("19");
  await a.locator('select[name="profile"]').selectOption("192");
  await save(b);
  await unbind(b,17).waitFor();
  await save(a);
  await reviewed(a);
  assert.equal(await a.locator('select[name="station"]').inputValue(),"19");
  assert.equal(await a.locator('select[name="profile"]').inputValue(),"192");
  await unbind(a,17).waitFor();
  assert.equal(changes.length,2);
  await save(a);
  await unbind(a,19).waitFor();
  const disclosure=b.locator(".eng-station-panel details");
  await disclosure.locator("summary").click();
  await b.locator('select[name="station"]').selectOption("21");
  await b.locator('select[name="profile"]').selectOption("212");
  await disclosure.locator("summary").click();
  await stationRetry(b);
  assert.equal(await b.locator('select[name="station"]').inputValue(),"21");
  assert.equal(await b.locator('select[name="profile"]').inputValue(),"212");
  await unbind(b,19).waitFor();
  assert.equal(changes.length,4);
  await b.keyboard.press("Enter");
  await unbind(b,17).waitFor({state:"detached"});
  assert.deepEqual(changes,[
    ["bind",2,17,171,200],["bind",2,19,192,409],["bind",3,19,192,200],
    ["unbind",3,17,undefined,409],["unbind",4,17,undefined,200],
  ]);
  console.log("PASS two sessions: bind and unbind refresh after 409 and use the reviewed version on explicit retry");
  console.log("PASS closed station panel: visible 503 retry issues GET only; valid picks preserved and edits unlock after GET succeeds");
}
