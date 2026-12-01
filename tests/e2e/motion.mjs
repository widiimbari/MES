import assert from "node:assert/strict";

export async function exerciseMotion(page,url,pass) {
  const modelsUrl="**/api/v1/meter-types";
  const ordersUrl="**/api/v1/work-orders";
  const sample={code:"QA-MOTION",model:"Motion test meter",phases:1,profile:"NON_STS"};
  const {promise:modelsPending,resolve:releaseModels}=Promise.withResolvers();
  const {promise:orderPending,resolve:releaseOrder}=Promise.withResolvers();
  let models=[sample];
  let submits=0;
  await page.route(modelsUrl,async route=>{
    await modelsPending;
    await route.fulfill({json:models});
  });
  await page.route(ordersUrl,async route=>{
    if(route.request().method()!=="POST")return route.continue();
    submits++;
    await orderPending;
    await route.fulfill({status:409,json:{error:"QA simulated save conflict"}});
  });
  const animation=locator=>locator.evaluate(element=>getComputedStyle(element).animationName);
  const main=page.locator("main");
  try {
    await page.emulateMedia({reducedMotion:"no-preference"});
    await page.goto(url+"/#engineering/models/meter-types");
    const loading=main.getByRole("status").filter({hasText:"Loading data…"});
    const busyTable=main.getByRole("table",{name:"Registered models",exact:true}).and(main.locator('[aria-busy="true"]'));
    await loading.waitFor();
    assert.equal(await busyTable.locator('tbody[aria-hidden="true"] tr').count(),3);
    assert.equal(await animation(loading.locator(".activity-spinner")),"activity-spin");
    assert.equal(await loading.locator(".activity-spinner").evaluate(el=>getComputedStyle(el).animationIterationCount),"4");
    assert.match(await animation(main),/^page-enter-[ab]$/);

    await page.emulateMedia({reducedMotion:"reduce"});
    assert.equal(await animation(main),"none");
    assert.equal(await animation(busyTable),"none");
    assert.equal(await animation(loading.locator(".activity-spinner")),"none");
    assert.ok(await loading.isVisible());
    assert.equal(await page.locator(".factory-modules a").first().evaluate(el=>getComputedStyle(el).transitionProperty),"background-color, border-color");
    await page.emulateMedia({reducedMotion:"no-preference"});

    releaseModels();
    await main.getByRole("link",{name:sample.code,exact:true}).click();
    const create=main.getByRole("link",{name:"Create work order for this model",exact:true});
    await create.waitFor();
    assert.equal(await busyTable.count(),0);
    const previousEntry=await main.getAttribute("data-page-entry");
    await create.click();
    const form=main.locator("form");
    const wo=form.locator('input[name="wo"]');
    await wo.fill("WO-MOTION-QA");
    assert.notEqual(await main.getAttribute("data-page-entry"),previousEntry);
    assert.equal(await animation(form),"appear");
    await form.locator('input[name="expected_date"]').fill("2026-12-01");
    await form.locator('input[name="quantity"]').fill("3");
    const submit=form.getByRole("button",{name:"Create work order and allocate numbers",exact:true});
    const meter=form.getByRole("combobox",{name:"Meter type",exact:true});
    await meter.selectOption("");
    assert.equal(await meter.getAttribute("aria-invalid"),"false");
    await submit.click();
    const meterError=form.getByText("Select a meter type before creating the work order.",{exact:true});
    await meterError.waitFor();
    assert.equal(await meter.getAttribute("aria-invalid"),"true");
    assert.equal(await meter.getAttribute("aria-describedby"),await meterError.getAttribute("id"));
    assert.ok(await meter.evaluate(el=>el===document.activeElement));
    assert.equal(submits,0);
    await meter.selectOption(sample.code);
    await meterError.waitFor({state:"hidden"});
    assert.equal(await meter.getAttribute("aria-describedby"),null);
    await submit.click();
    const pending=form.getByRole("button",{name:"Allocating numbers…",exact:true});
    await pending.waitFor();
    assert.ok(await pending.isDisabled());
    assert.equal(await pending.getAttribute("aria-busy"),"true");
    assert.equal(await animation(pending.locator(".activity-spinner")),"activity-spin");
    await wo.press("Enter");
    releaseOrder();
    await form.getByRole("alert").filter({hasText:"QA simulated save conflict"}).waitFor();
    assert.equal(submits,1);
    assert.equal(await wo.inputValue(),"WO-MOTION-QA");
    assert.ok(await submit.isEnabled());

    models=[];
    await page.goto(url+"/#engineering/models/meter-types");
    await main.getByText("No models registered yet.",{exact:true}).waitFor();
    assert.equal(await busyTable.count(),0);
    pass("Transisi halaman dan form, loading tabel, submit tunggal, pemulihan saat konflik, dan reduced motion");
  } finally {
    releaseModels();
    releaseOrder();
    await page.unroute(modelsUrl);
    await page.unroute(ordersUrl);
    await page.emulateMedia({reducedMotion:"reduce"});
  }
}
