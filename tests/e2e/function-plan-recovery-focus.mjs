import assert from "node:assert/strict";

const keyTarget=locator=>locator.evaluate(el=>el===document.activeElement);
const active=page=>page.evaluate(()=>({
  tag:document.activeElement.tagName,
  label:document.activeElement.tagName==="BODY"?"BODY":document.activeElement.textContent.trim().slice(0,80)
}));

async function tabTo(page,target){
  await target.waitFor();
  for(let count=0;count<180;count++){
    if(await keyTarget(target))return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Keyboard could not reach "+target);
}

// Hold the response after Chromium has issued the GET, including when an in-app
// navigation cancels that request before the fixture is allowed to answer it.
async function holdRead(page,url,snapshot){
  let reached,resume,finished;
  let timer;
  const pending=new Promise((resolve,reject)=>{
    reached=()=>{clearTimeout(timer);resolve();};
    timer=setTimeout(()=>reject(new Error("Timed out waiting for held GET "+url)),8000);
  });
  const gate=new Promise(resolve=>{resume=resolve;});
  const done=new Promise(resolve=>{finished=resolve;});
  await page.route(url,async route=>{
    reached();
    await gate;
    try{
      if(snapshot)await route.fulfill({json:snapshot});
      else await route.continue();
    }finally{finished();}
  },{times:1});
  return {pending,resume:()=>{clearTimeout(timer);resume();},release:async()=>{clearTimeout(timer);resume();await done;}};
}

async function moveFocus(page,scenario){
  if(scenario==="retained")return;
  if(scenario==="navigation"){
    const link=page.locator('.eng-route-choice[href$="plan=5"]');
    await tabTo(page,link);
    const next=page.waitForResponse("**/engineering/routes/5");
    await page.keyboard.press("Enter");
    await next;
    const target=page.getByRole("button",{name:"View Function Plan details",exact:true});
    await tabTo(page,target);
    return target;
  }
  const target=page.locator(".eng-route-choice[aria-current=true]");
  await tabTo(page,target);
  return target;
}

async function recoveryCase(browser,origin,routeId,phase,scenario){
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  const detail=origin+"/api/v1/engineering/routes/"+routeId;
  const post=origin+"/api/v1/engineering/routes/edit";
  const transactions=[];
  const record=req=>{
    if(req.url()===detail||req.method()==="POST")transactions.push(req.method()+" "+new URL(req.url()).pathname);
  };
  const retry=page.getByRole("button",{name:"Retry",exact:true});
  const edit=page.getByRole("button",{name:"Edit Function Plan",exact:true});
  const form=page.getByRole("form",{name:"Function Plan",exact:true});
  const save=form.locator('button.primary[type="submit"]');
  const success=page.getByRole("status").filter({hasText:"Function Plan saved"});
  const render=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const checkReads=(gets,posts)=>assert.deepEqual(transactions,[
    ...Array(posts).fill("POST /api/v1/engineering/routes/edit"),
    ...Array(gets).fill("GET /api/v1/engineering/routes/"+routeId)
  ]);
  const runKey=async target=>{await tabTo(page,target);await page.keyboard.press("Enter");};
  let held;
  try{
    const original=await (await page.request.get(detail)).json();
    await page.goto(origin+"/#product-model/technics?revision=1&plan="+routeId);
    await runKey(edit);
    await save.waitFor();
    await tabTo(page,save);
    if(phase==="conflict"){
      const step=original.steps[0];
      const plan=structuredClone(step.recipe.parameters.function_plan);
      plan.name=plan.name+" v"+original.edit_version;
      const response=await page.request.post(post,{headers:{"Idempotency-Key":crypto.randomUUID()},data:{
        route:original.id,step:step.id,version:original.edit_version,action:"function_plan",plan
      }});
      assert.equal(response.status(),200);
      await page.route(detail,route=>route.fulfill({status:503,json:{error:"UNAVAILABLE"}}),{times:1});
    }else{
      held=await holdRead(page,detail,phase==="saved-stale"?original:undefined);
    }
    page.on("request",record);
    const write=page.waitForResponse(post);
    await page.keyboard.press("Enter");
    const saved=await write;
    assert.equal(saved.status(),phase==="conflict"?409:200);
    const savedVersion=phase==="conflict"?null:(await saved.json()).edit_version;
    if(phase!=="conflict")assert.equal(savedVersion,original.edit_version+1);
    const waitRetryIdle=()=>page.waitForFunction(()=>{
      const btn=[...document.querySelectorAll("button")].find(el=>el.textContent?.trim()==="Retry");
      return Boolean(btn&&btn.getAttribute("aria-busy")!=="true"&&btn.getAttribute("aria-disabled")!=="true");
    });
    if(phase==="conflict"){
      await retry.waitFor();
      await waitRetryIdle();
      await page.keyboard.press("Tab");
      assert.ok(await keyTarget(retry),"one Tab from 409 alert must reach Retry");
      held=await holdRead(page,detail,original);
      await page.keyboard.press("Enter");
      await held.pending;
      await render();
      console.log(phase,scenario,"retry pending",await active(page));
      assert.ok(await keyTarget(retry),"Retry keeps DOM focus during the held GET");
      await page.keyboard.press("Enter");
      assert.ok(await save.isDisabled());
      checkReads(2,1);
      await held.release();
      await retry.waitFor();
      await waitRetryIdle();
      await render();
      assert.ok(await keyTarget(retry),"stale GET must retain Retry focus");
      held=await holdRead(page,detail);
      await page.keyboard.press("Enter");
    }
    await held.pending;
    await render();
    let saveLocked;
    if(phase!=="conflict"){
      assert.ok(await form.isVisible(),"editor remains visible until server detail arrives");
      saveLocked=await save.isDisabled();
      if(saveLocked)await page.keyboard.press("Enter");
    }
    if(phase==="saved-stale"){
      const response=page.waitForResponse(detail);
      await held.release();
      assert.equal((await (await response).json()).edit_version,original.edit_version);
      await render();
      assert.equal(await success.count(),0,"a stale read cannot confirm the save");
      assert.ok(await save.isDisabled());
      held=await holdRead(page,detail);
      await runKey(retry);
      await held.pending;
      await render();
      assert.ok(await keyTarget(retry),"Retry stays focused during readback");
      await page.keyboard.press("Enter");
    }
    const elsewhere=await moveFocus(page,scenario);
    const readback=phase!=="conflict"&&scenario!=="navigation"
      ?page.waitForResponse(response=>response.url()===detail&&response.request().method()==="GET")
      :null;
    await held.release();
    if(scenario==="navigation"){
      await render();
    }else if(phase==="conflict"){
      await page.getByRole("button",{name:"Use server version"}).waitFor();
    }else{
      const refreshed=await readback;
      assert.equal(refreshed.status(),200);
      assert.equal((await refreshed.json()).edit_version,savedVersion,"focus must recover after reading the version accepted by Save");
      await form.waitFor({state:"detached"});
      await success.waitFor();
    }
    await render();
    const settled=await active(page);
    console.log(phase,scenario,"settled",settled,transactions);
    if(elsewhere){
      assert.ok(await keyTarget(elsewhere),"preserve the operator's chosen control");
    }else if(phase==="conflict"){
      const alert=page.getByRole("alert").filter({has:page.getByRole("button",{name:"Use server version"})});
      assert.ok(await keyTarget(alert),"fresh comparison receives focus");
    }else{
      assert.ok((await keyTarget(success))||(await keyTarget(edit)),"after saving, focus the notice or same-step editor trigger");
    }
    checkReads(phase==="conflict"?3:phase==="saved-stale"?2:1,1);
    if(phase!=="conflict")assert.ok(saveLocked,"pending readback must block resubmission");
  }finally{
    held?.resume();
    await page.close();
  }
}

export async function testRecoveryFocus(browser,origin){
  const ctx=await browser.newContext();
  const created=await ctx.request.post(origin+"/api/v1/engineering/routes/draft",{data:{base:2}});
  assert.equal(created.status(),200);
  const {id}=await created.json();
  await ctx.close();
  const failures=[];
  for(const phase of ["conflict","saved","saved-stale"]){
    for(const scenario of phase==="saved-stale"?["retained"]:["retained","moved","navigation"]){
      try{await recoveryCase(browser,origin,id,phase,scenario);}
      catch(error){console.error("FAIL",phase,scenario,error.message);failures.push(error);}
    }
  }
  assert.equal(failures.length,0,failures.map(err=>err.message).join("\n"));
  console.log("PASS Function Plan keyboard focus during recovery, after save, after Tab and after navigation");
}
