// Run with: node tests/e2e/model-choice-canonical-picker.mjs --product-identity
import assert from "node:assert/strict";
import { expect } from "playwright/test";

export async function checkProductIdentity(page, origin, state) {
  const catalog = origin + "/#engineering/models/meter-types";
  const apiPath = "/api/v1/engineering/meters";
  const posts = () => state.posts.filter(post => post.path === apiPath).map(post => post.body);
  const field = name => page.locator(`.meter-editor [name="${name}"]`);
  const selectFamily = page.locator('select[name="product_family"]');
  const saveButton = page.getByRole("button", { name: "Save model", exact: true });
  const editLink = page.getByRole("link", { name: /Edit (meter|product) specifications/i });
  const detail = id => catalog + "?revision=" + id;
  const categoryRoute = "**/api/v1/engineering/product-categories";

  async function save() {
    const response = page.waitForResponse(res => res.url().endsWith(apiPath) && res.request().method() === "POST");
    await saveButton.click();
    const sent = await response;
    assert.equal(sent.status(), 200, await sent.text());
    const { id } = await sent.json();
    await page.waitForURL(detail(id));
    await expect(editLink).toBeVisible();
    return { id, body: sent.request().postDataJSON() };
  }

  for (const family of ["ELECTRICITY_METER", "DCU"]) {
    const isMeter = family === "ELECTRICITY_METER";
    await page.goto(catalog + "?new=1");
    await selectFamily.selectOption(family);
    await expect(field("category_code")).toHaveValue("");
    await expect(field("category_code").locator("option")).toHaveCount(state.categories.length + 1);
    assert.deepEqual(await field("category_code").locator("option").evaluateAll(options => options.map(o => o.value)), ["", ...state.categories.map(c => c.code)]);
    const localName = family + "𠀀".repeat(Math.floor((500 - family.length) / 2));
    const englishName = "E".repeat(500);
    const pcb = isMeter ? "0002" : " 0002 / CONTROL ";
    await expect(field("code")).toHaveCount(0);
    assert.equal(await field("model").getAttribute("aria-invalid"), "false");
    assert.equal(await field("english_name").getAttribute("aria-invalid"), "false");
    assert.equal(await field("pcb").getAttribute("aria-invalid"), "false");
    assert.equal(await field("model").getAttribute("aria-describedby"), null);
    for (const [name, maxUtf16] of [["model", 500], ["english_name", 500], ["pcb", 200]]) {
      await field(name).fill("𠀀".repeat(maxUtf16 / 2));
      assert.equal(await field(name).evaluate(input => input.validity.valid), true, `${name} at ${maxUtf16} UTF-16 units must be valid`);
      await field(name).fill("𠀀".repeat(maxUtf16 / 2 + 1));
      assert.equal(await field(name).evaluate(input => input.validity.valid), false, `${name} above ${maxUtf16} UTF-16 units must be invalid`);
      await field(name).fill("本".repeat(maxUtf16));
      assert.equal(await field(name).evaluate(input => input.validity.valid), true, `${name} at ${maxUtf16} BMP units must be valid`);
      await field(name).fill("本".repeat(maxUtf16 + 1));
      assert.equal(await field(name).evaluate(input => input.validity.valid), false, `${name} above ${maxUtf16} BMP units must be invalid`);
    }
    await field("pcb").fill("");
    await field("model").fill(localName);
    await field("english_name").fill(englishName);
    if (isMeter) {
      await page.getByRole("combobox", { name: /Number of phases/ }).click();
      await page.getByRole("option", { name: /1[- ]phase/i }).click();
      await page.getByRole("combobox", { name: /Serial profile/ }).click();
      await page.getByRole("option", { name: "STS", exact: true }).click();
      await page.getByRole("button", { name: "Fill from SPLN D3.009-1:2020" }).click();
      await field("pulse_per_kwh").fill("1000");
    } else await field("attr.meter_interface").selectOption("00071");

    const beforeCreate = posts().length;
    await saveButton.click();
    await expect(field("category_code")).toBeFocused();
    const chosenCategory = state.categories.at(-1).code;
    await field("category_code").selectOption(chosenCategory);
    await saveButton.click();
    await expect(field("pcb")).toBeFocused();
    await field("pcb").fill(pcb);
    await field("english_name").fill("  ");
    await saveButton.click();
    await expect(field("english_name")).toBeFocused();
    assert.equal(await field("english_name").getAttribute("aria-invalid"), "true");
    const errId = await field("english_name").getAttribute("aria-describedby");
    assert.ok(errId, "invalid english_name must link error via aria-describedby");
    await expect(page.locator(`[id="${errId}"]`)).toBeVisible();
    assert.equal(posts().length, beforeCreate);
    await field("english_name").fill(englishName);
    assert.equal(await field("english_name").getAttribute("aria-invalid"), "false");
    assert.equal(await field("english_name").getAttribute("aria-describedby"), null);
    for (const [language, label] of [["id", "Nama model (bahasa Inggris)"], ["zh-CN", "型号名称（英语）"], ["en", "Model name (English)"]]) {
      await page.locator("#mes-language").selectOption(language);
      await expect(page.getByLabel(label, { exact: false })).toHaveValue(englishName);
      await expect(field("pcb")).toHaveValue(pcb);
    }

    const created = await save();
    assert.equal(created.body.family, family);
    assert.ok(!Object.hasOwn(created.body, "code"));
    assert.equal(created.body.model, localName);
    assert.equal(created.body.english_name, englishName);
    assert.equal(created.body.category_code, chosenCategory);
    assert.equal(created.body.pcb, pcb);
    assert.ok(!Object.hasOwn(created.body, "base"));
    await page.reload();
    await expect(page.getByText(englishName, { exact: true })).toBeVisible();
    await expect(page.getByText(chosenCategory, { exact: true })).toBeVisible();
    const data = state.models.get(created.id);
    const savedCode = data.code;
    assert.equal(savedCode, `AUTO-${created.id}`);
    if (!isMeter) data.status = "Released"; // Simulated release by a separate operator.

    await page.goto(detail(created.id) + "&edit=1");
    await expect(field("code")).toHaveCount(0);
    await expect(selectFamily).toBeDisabled();
    await expect(field("pcb")).toHaveValue(pcb);
    await field("model").fill("Cancelled name");
    await page.getByRole("link", { name: "Cancel", exact: true }).click();
    await page.waitForURL(detail(created.id));
    await expect(editLink).toBeVisible();
    assert.equal(posts().length, beforeCreate + 1);

    await editLink.click();
    await expect(field("model")).toHaveValue(localName);
    await field("model").fill("Renamed " + family);
    await field("english_name").fill("");
    await field("category_code").selectOption("");
    await saveButton.click();
    await expect(field("category_code")).toBeFocused();
    await field("category_code").selectOption(state.categories[0].code);
    await field("pcb").fill("");
    await saveButton.click();
    await expect(field("pcb")).toBeFocused();
    await field("pcb").fill(pcb);
    assert.equal(posts().length, beforeCreate + 1);
    const edited = await save();
    assert.equal(edited.body.base, created.id);
    assert.equal(edited.body.code, savedCode);
    assert.equal(edited.body.family, family);
    assert.equal(edited.body.model, "Renamed " + family);
    assert.equal(edited.body.english_name, "");
    assert.equal(edited.body.category_code, state.categories[0].code);
    assert.ok(!Object.hasOwn(edited.body, "pcb"));
    if (isMeter) assert.equal(edited.id, created.id);
    else {
      assert.notEqual(edited.id, created.id);
      assert.equal(state.models.get(created.id).name, localName);
      assert.equal(state.models.get(created.id).english_name, englishName);
    }
    console.log(`PASS ${family}: create, limits, required fields, three languages, preview, cancel, rename ${isMeter ? "Draft" : "Released"}, retain exact PCB`);
  }

  // Old revision with nullable identity and a retired category. An unavailable catalog must not preselect a replacement.
  const legacy = state.models.get(201);
  Object.assign(legacy, { english_name: null, category_code: "QA_RETIRED", pcb: null });
  await page.route(categoryRoute, route => route.fulfill({ status: 503, json: {} }));
  await page.goto(detail(legacy.id) + "&edit=1");
  await expect(page.getByRole("alert").filter({ hasText: /temporarily unavailable/i })).toBeVisible();
  const catDescId = await field("category_code").getAttribute("aria-describedby");
  assert.ok(catDescId, "category_code must reference error status via aria-describedby");
  assert.equal(await page.locator(`[id="${catDescId}"] button`).count(), 0, "aria-describedby target must not wrap Retry button");
  await expect(field("category_code")).toHaveValue("QA_RETIRED");
  await expect(field("english_name")).toHaveValue("");
  await expect(field("pcb")).toHaveValue("");
  await field("model").fill("Retained historical identity");
  const retained = await save();
  for (const key of ["english_name", "category_code", "pcb"]) assert.ok(!Object.hasOwn(retained.body, key));

  // Legacy models (both Meter and DCU) with trailing-space codes and over-limit unchanged source values must submit verbatim without trimming or rejecting unchanged values.
  await page.unroute(categoryRoute);
  const longLocal = "𠀀".repeat(255); // 510 UTF-16 units (> 500)
  const longEnglish = "𠀀".repeat(255); // 510 UTF-16 units (> 500)
  const longPcb = "𠀀".repeat(105); // 210 UTF-16 units (> 200)
  const legacySpacedMeter = {
    ...structuredClone(state.models.get(101)),
    id: 901,
    code: "QA-SPACED-MTR ",
    name: longLocal,
    english_name: longEnglish,
    category_code: "210001",
    pcb: longPcb,
  };
  const legacySpacedDcu = {
    ...structuredClone(state.models.get(201)),
    id: 902,
    code: "QA-SPACED-DCU ",
    name: longLocal,
    english_name: longEnglish,
    category_code: "210009",
    pcb: longPcb,
  };
  const legacyTrimmedDcu = {
    ...structuredClone(state.models.get(201)),
    id: 903,
    code: "QA-SPACED-DCU",
    name: "Untouched Trimmed Twin",
    english_name: "Untouched Twin EN",
    category_code: "210009",
    pcb: "0001",
  };
  state.models.set(901, legacySpacedMeter);
  state.models.set(902, legacySpacedDcu);
  state.models.set(903, legacyTrimmedDcu);

  for (const target of [legacySpacedMeter, legacySpacedDcu]) {
    await page.goto(detail(target.id) + "&edit=1");
    await expect(field("code")).toHaveCount(0);
    await expect(field("model")).toHaveValue(longLocal);
    await expect(field("english_name")).toHaveValue(longEnglish);
    await expect(field("pcb")).toHaveValue(longPcb);
    // Changing to a NEW over-limit value must still be rejected with 0 POST
    const beforeBlocked = posts().length;
    await field("english_name").fill("𠀀".repeat(252));
    await saveButton.click();
    await expect(field("english_name")).toBeFocused();
    assert.equal(await field("english_name").getAttribute("aria-invalid"), "true");
    assert.equal(posts().length, beforeBlocked);
    // Restoring exact unchanged source value allows saving another field (specification) cleanly
    await field("english_name").fill(longEnglish);
    await field("specification").fill("Updated note only");
    const editedLegacy = await save();
    assert.equal(editedLegacy.body.code, target.code, `edit must preserve exact source code '${target.code}' without trim`);
    assert.equal(editedLegacy.body.model, longLocal, "unchanged over-limit model name must be sent verbatim");
    for (const key of ["english_name", "category_code", "pcb"]) {
      assert.ok(!Object.hasOwn(editedLegacy.body, key), `unchanged ${key} must be omitted from POST`);
    }
  }
  assert.equal(state.models.get(903).name, "Untouched Trimmed Twin");
  console.log("PASS legacy spaced codes (Meter + DCU) and over-limit unchanged source values preserved verbatim");

  await page.route(categoryRoute, route => route.fulfill({ status: 503, json: {} }));
  await page.goto(catalog + "?new=1");
  await selectFamily.selectOption("DCU");
  const postCount = posts().length;
  await field("model").fill("Draft across retry");
  await field("english_name").fill("English across retry");
  await field("pcb").fill("0002");
  await expect(field("category_code")).toHaveValue("");
  await saveButton.click();
  await expect(field("category_code")).toBeFocused();
  assert.equal(posts().length, postCount);
  await page.unroute(categoryRoute);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(field("category_code").getByRole("option", { name: /Test category A/ })).toHaveCount(1);
  await expect(field("category_code")).toHaveValue("");
  await expect(field("model")).toHaveValue("Draft across retry");
  await expect(field("pcb")).toHaveValue("0002");
  console.log("PASS legacy nulls and retired category preserved in failed catalogue; retry restores options without replacing draft");
}
