import assert from "node:assert/strict";
import {expect} from "playwright/test";

const field=(page,name)=>page.locator(`.meter-editor [name="${name}"]`);
const counts=page=>Promise.all(["sensors","relays"].map(name=>field(page,name).inputValue()));
const meterCounts=ratings=>[ratings.sensors,ratings.relays];
const catalog="/#engineering/models/meter-types";

async function selectPhase(page,name){
  await page.getByRole("combobox",{name:/Number of phases/}).click();
  await page.getByRole("option",{name}).click();
}

async function selectProfile(page,name){
  await page.getByRole("combobox",{name:/Serial profile/}).click();
  await page.getByRole("option",{name,exact:true}).click();
}

async function readMeter(page,origin,id){
  const response=await page.request.get(origin+"/api/v1/engineering/meters/"+id);
  assert.equal(response.status(),200);
  return response.json();
}

async function saveMeter(page){
  const saved=page.waitForResponse(res=>res.url().endsWith("/engineering/meters")&&res.request().method()==="POST");
  await page.getByRole("button",{name:"Save model",exact:true}).click();
  const response=await saved;
  assert.equal(response.status(),200,await response.text());
  return {response,body:response.request().postDataJSON(),json:await response.json()};
}

export async function checkMeterRoundTrip(page,origin,id){
  const original=await readMeter(page,origin,id);
  assert.deepEqual([original.revision,original.status,original.spec.serial_family,...meterCounts(original.spec)],[1,"Released","STS",2,2]);
  const posts=[];
  const record=req=>{if(req.method()==="POST")posts.push(new URL(req.url()).pathname);};
  page.on("request",record);
  try{
    await page.goto(origin+catalog+"?revision="+id+"&edit=1");
    await expect(field(page,"sensors")).toHaveValue("2");
    await selectProfile(page,"Non-STS");
    const nonSts=await counts(page);
    await selectProfile(page,"STS");
    const restored=await counts(page);
    console.log("no template",JSON.stringify({nonSts,restored,posts}));
    assert.deepEqual([nonSts,restored],[["2","2"],["2","2"]]);
    assert.deepEqual(posts,[]);
    await field(page,"specification").fill("QA profile round trip");
    const {response,body,json}=await saveMeter(page);
    const nextId=json.id;
    assert.notEqual(nextId,id);
    assert.deepEqual([body.base,body.profile,...meterCounts(body.ratings)],[id,"STS",2,2]);
    const draft=await readMeter(page,origin,nextId);
    assert.deepEqual([draft.revision,draft.status,...meterCounts(draft.spec)],[2,"Draft",2,2]);
    const historical=await readMeter(page,origin,id);
    assert.deepEqual(historical,original,"the Released r1 must remain unchanged");
    assert.deepEqual(posts,["/api/v1/engineering/meters"]);
    console.log("explicit save",JSON.stringify({base:id,id:nextId,status:response.status(),payload:meterCounts(body.ratings),
      r2:meterCounts(draft.spec),historicalR1:meterCounts(historical.spec),posts}));
  }finally{page.off("request",record);}
}

export async function checkMeterTemplateOwnership(page,origin,id){
  const original=await readMeter(page,origin,id);
  const posts=[];
  const record=req=>{if(req.method()==="POST")posts.push(new URL(req.url()).pathname);};
  page.on("request",record);
  try{
    await page.goto(origin+catalog+"?revision="+id+"&edit=1");
    await field(page,"sensors").locator("xpath=ancestor::details/summary").click();
    await field(page,"sensors").fill("");
    const template=page.getByRole("button",{name:"Fill from SPLN D3.009-1:2020"});
    await template.click();
    assert.deepEqual(await counts(page),["2","2"]);
    await selectProfile(page,"Non-STS");
    assert.deepEqual(await counts(page),["","2"],"clear the template's sensor count and retain the saved relay count");
    await selectProfile(page,"STS");
    await template.click();
    await field(page,"sensors").fill("3");
    await field(page,"sensors").fill("2");
    await selectProfile(page,"Non-STS");
    assert.deepEqual(await counts(page),["2","2"],"retain the operator's value even when it equals the template");
    // Return to STS, re-apply template, and switch back to Non-STS before saving: manual 2 and saved relay 2 must survive.
    await selectProfile(page,"STS");
    await template.click();
    await selectProfile(page,"Non-STS");
    assert.deepEqual(await counts(page),["2","2"]);
    assert.deepEqual(posts,[]);
    await field(page,"standard").fill("IEC 62053-21");
    const {body,json}=await saveMeter(page);
    assert.deepEqual([body.base,body.profile,...meterCounts(body.ratings)],[id,"NON_STS",2,2]);
    const saved=await readMeter(page,origin,json.id);
    assert.deepEqual([saved.spec.serial_family,...meterCounts(saved.spec)],["NON_STS",2,2]);
    assert.deepEqual(await readMeter(page,origin,id),original,"Released r1 must remain unchanged");
    assert.deepEqual(posts,["/api/v1/engineering/meters"]);
    console.log("PASS template-owned sensor cleared, persisted relay retained, manually restored sensor retained after round-trip and save readback");
  }finally{page.off("request",record);}
}

export async function checkMeterManualAfterTemplateAndPhase(page,origin,id){
  const original=await readMeter(page,origin,id);
  const posts=[];
  const record=req=>{if(req.method()==="POST")posts.push(req.postDataJSON());};
  page.on("request",record);
  try{
    await page.goto(origin+catalog+"?revision="+id+"&edit=1");
    await field(page,"sensors").locator("xpath=ancestor::details/summary").click();
    await field(page,"sensors").fill("");
    await page.getByRole("button",{name:"Fill from SPLN D3.009-1:2020"}).click();
    assert.equal(await field(page,"sensors").inputValue(),"2");
    await field(page,"sensors").fill("3");
    await selectProfile(page,"Non-STS");
    await selectProfile(page,"STS");
    await selectPhase(page,/3[- ]phase/i);
    assert.equal(await field(page,"sensors").inputValue(),"3");
    await selectPhase(page,/1[- ]phase/i);
    assert.equal(await field(page,"sensors").inputValue(),"3");
    await selectPhase(page,/3[- ]phase/i);
    await field(page,"wiring").selectOption("3P3W");
    await field(page,"voltage_ll_v").fill("400");
    await field(page,"standard").fill("IEC 62053-21");
    assert.deepEqual(posts,[],"profile/phase changes and template/manual edits must not POST");
    const {body,json}=await saveMeter(page);
    assert.deepEqual([body.phases,body.profile,body.ratings.sensors,body.ratings.wiring,body.ratings.voltage_ll_v],[3,"STS",3,"3P3W",400]);
    const saved=await readMeter(page,origin,json.id);
    assert.deepEqual([saved.spec.serial_family,saved.spec.phases,saved.spec.sensors,saved.spec.wiring,saved.spec.voltage_ll_v],["STS",3,3,"3P3W",400]);
    assert.deepEqual(await readMeter(page,origin,id),original,"Released source must remain unchanged");
    assert.equal(posts.length,1,"explicit save must be the only POST");
    console.log("PASS manual sensor after template survives STS/profile/phase changes, explicit draft save/readback, and Released history remains unchanged");
  }finally{page.off("request",record);}
}

export async function checkStsAuxiliaryAndReferenceRules(page,origin,id){
  const original=await readMeter(page,origin,id);
  assert.deepEqual([original.spec.sgc,original.spec.krn,original.spec.sensors,original.spec.relays],["001234","VK43",2,2]);
  const apiInvalid=await page.request.post(origin+"/api/v1/engineering/meters",{data:{base:id,profile:"NON_STS",ratings:{standard:"SPLN D3.009-1:2020"}}});
  assert.equal(apiInvalid.status(),422,"fixture API must reject the stale SPLN reference for Non-STS");
  const posts=[];
  const record=req=>{if(req.method()==="POST")posts.push(req.postDataJSON());};
  page.on("request",record);
  try{
    await page.goto(origin+catalog+"?revision="+id+"&edit=1");
    assert.deepEqual([await field(page,"sgc").inputValue(),await field(page,"krn").inputValue()],["001234","VK43"]);
    await selectProfile(page,"Non-STS");
    assert.equal(await field(page,"sgc").count(),0,"SGC is hidden for Non-STS");
    assert.equal(await field(page,"krn").count(),0,"KRN is hidden for Non-STS");
    assert.deepEqual(posts,[],"profile switching must not POST");
    await selectProfile(page,"STS");
    assert.deepEqual([await field(page,"sgc").inputValue(),await field(page,"krn").inputValue()],["001234","VK43"]);
    const stsSave=await saveMeter(page);
    assert.deepEqual([stsSave.body.profile,stsSave.body.ratings.sgc,stsSave.body.ratings.krn,stsSave.body.ratings.sensors,stsSave.body.ratings.relays],["STS","001234","VK43",2,2]);
    const r2=await readMeter(page,origin,stsSave.json.id);
    assert.deepEqual([r2.spec.serial_family,r2.spec.sgc,r2.spec.krn,r2.spec.sensors,r2.spec.relays],["STS","001234","VK43",2,2]);
    assert.deepEqual(await readMeter(page,origin,id),original,"Released r1 remains unchanged after r2 STS");

    await page.goto(origin+catalog+"?revision="+id+"&edit=1");
    await selectProfile(page,"Non-STS");
    const referenceError=page.getByRole("alert");
    assert.match(await referenceError.innerText(),/SPLN D3\.009-1:2020/);
    assert.equal(await field(page,"standard").evaluate(el=>el===document.activeElement),true,"invalid reference focuses its field");
    assert.equal(posts.length,1,"profile switch must not POST invalid reference");
    assert.deepEqual(await counts(page),["2","2"],"valid ratings remain intact while correcting reference");
    await field(page,"standard").fill("IEC 62053-21");
    assert.equal(await referenceError.count(),0,"corrected reference clears the local error");
    const nonStsSave=await saveMeter(page);
    assert.equal(nonStsSave.body.profile,"NON_STS");
    assert.equal(Object.hasOwn(nonStsSave.body.ratings,"sgc"),false,"SGC is omitted for Non-STS");
    assert.equal(Object.hasOwn(nonStsSave.body.ratings,"krn"),false,"KRN is omitted for Non-STS");
    assert.deepEqual([nonStsSave.body.ratings.sensors,nonStsSave.body.ratings.relays],[2,2]);
    const nonSts=await readMeter(page,origin,nonStsSave.json.id);
    assert.deepEqual([nonSts.spec.serial_family,nonSts.spec.sensors,nonSts.spec.relays],["NON_STS",2,2]);
    assert.equal(Object.hasOwn(nonSts.spec,"sgc"),false);
    assert.equal(Object.hasOwn(nonSts.spec,"krn"),false);
    assert.deepEqual(await readMeter(page,origin,id),original,"Released r1 remains unchanged after r2 Non-STS");
    assert.equal(posts.length,2,"only explicit STS and corrected Non-STS saves POST");
    console.log("PASS SGC/KRN survive hidden profile fields and return in STS payload; Non-STS omits them, rejects stale SPLN reference before POST, and preserves 2/2 ratings");
  }finally{page.off("request",record);}
}

async function runNewMeterSensorCase(page,origin,{name,manualSensors,expectedFormSensors,expectedSavedSensors}){
  await page.goto(origin+catalog+"?new=1");
  await field(page,"model").fill(name);
  await field(page,"english_name").fill(name+" EN");
  await field(page,"category_code").selectOption("210001");
  await field(page,"pcb").fill("PCB-QA-01");
  await selectPhase(page,/1[- ]phase/i);
  await selectProfile(page,"STS");
  await field(page,"sensors").locator("xpath=ancestor::details/summary").click();
  if(manualSensors!=null)await field(page,"sensors").fill(String(manualSensors));
  await page.getByRole("button",{name:"Fill from SPLN D3.009-1:2020"}).click();
  assert.equal(await field(page,"standard").inputValue(),"SPLN D3.009-1:2020");
  assert.equal(await field(page,"relays").inputValue(),"2");
  assert.equal(await field(page,"sensors").inputValue(),manualSensors!=null?String(manualSensors):"2");
  await selectProfile(page,"Non-STS");
  assert.equal(await field(page,"standard").inputValue(),"","purely template standard must clear on Non-STS");
  assert.equal(await field(page,"relays").inputValue(),"","purely template relays must clear on Non-STS");
  assert.equal(await field(page,"sensors").inputValue(),expectedFormSensors,"manual sensors must survive while template-only sensors clear");
  // Complete required Non-STS ratings without re-typing sensors.
  await field(page,"standard").fill("IEC 62053-21");
  await field(page,"connection").selectOption("DIRECT");
  await field(page,"voltage_ln_v").fill("230");
  await field(page,"base_current_a").fill("5");
  await field(page,"max_current_a").fill("60");
  await field(page,"frequency_hz").fill("50");
  await field(page,"active_class").fill("1.0");
  await field(page,"pulse_per_kwh").fill("1000");
  const {body,json}=await saveMeter(page);
  assert.equal(body.profile,"NON_STS");
  assert.equal(body.ratings.sensors??null,expectedSavedSensors);
  assert.equal(body.ratings.relays??null,null,"template-only relays must not leak into saved payload");
  const saved=await readMeter(page,origin,json.id);
  assert.equal(saved.spec.serial_family,"NON_STS");
  assert.equal(saved.spec.sensors??null,expectedSavedSensors);
  assert.equal(saved.spec.relays??null,null);
}

export async function checkNewMeterSensorProvenance(page,origin){
  await runNewMeterSensorCase(page,origin,{name:"QA Manual Sensor 2",manualSensors:2,expectedFormSensors:"2",expectedSavedSensors:2});
  await runNewMeterSensorCase(page,origin,{name:"QA Manual Sensor 3",manualSensors:3,expectedFormSensors:"3",expectedSavedSensors:3});
  await runNewMeterSensorCase(page,origin,{name:"QA Template Sensor Only",manualSensors:null,expectedFormSensors:"",expectedSavedSensors:null});
  const posts=[];
  const record=req=>{if(req.method()==="POST")posts.push(new URL(req.url()).pathname);};
  page.on("request",record);
  try{
    await page.goto(origin+catalog+"?new=1");
    await selectPhase(page,/1[- ]phase/i);
    await selectProfile(page,"STS");
    await page.getByRole("button",{name:"Fill from SPLN D3.009-1:2020"}).click();
    assert.equal(await field(page,"krn").inputValue(),"VK43");
    await field(page,"sgc").fill("012345");
    await selectProfile(page,"Non-STS");
    assert.equal(await field(page,"sgc").count(),0);
    assert.equal(await field(page,"krn").count(),0);
    await selectPhase(page,/3[- ]phase/i);
    await selectProfile(page,"STS");
    assert.equal(await field(page,"sgc").inputValue(),"012345","manual SGC survives STS -> Non-STS -> STS");
    assert.equal(await field(page,"krn").inputValue(),"","template-only KRN clears when leaving 1-phase STS scope");
    await field(page,"krn").fill("VK99");
    await selectProfile(page,"Non-STS");
    await selectProfile(page,"STS");
    assert.deepEqual([await field(page,"sgc").inputValue(),await field(page,"krn").inputValue()],["012345","VK99"],"manual SGC and manual KRN both survive round-trip");
    assert.deepEqual(posts,[],"scope switches must not POST");
  }finally{page.off("request",record);}
  console.log("PASS new meter sensor & STS provenance: manual SGC/KRN/sensors survive round-trip; template-only KRN/sensors/relays clear out of scope");
}
