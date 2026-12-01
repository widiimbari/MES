import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  canMoveCommandRow,
  isCopyableMeasurementItem,
  moveCommandRow,
  moveListRow,
  previewCommandReplay,
  resolveStepCapabilities,
  validateCommandRowInline,
  validateItemOrderDraft,
  validatePointRowInline,
} from "../../apps/portal/src/parameters/stationSchemas.ts";
import {
  isPowerCheckSoftware,
  sortPowerCheckRows,
  validatePowerCheckDraftRows,
} from "../../apps/portal/src/parameters/powerCheck.ts";
import { sortPlanCommands, toRecipeCommands } from "../../apps/portal/src/parameters/commandSequence.ts";

const cache = fileURLToPath(new URL("../../build/playwright/", import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
const { chromium } = await import("playwright/test");
const assets = process.env.MES_TEST_PORTAL_DIR ? pathToFileURL(process.env.MES_TEST_PORTAL_DIR + '/') : new URL("../../apps/portal/dist/", import.meta.url);

test('unit: an explicitly empty WO command list is authoritative; missing metadata is not an empty list', () => {
  const commands = ['one','two','three'].map(id=>({id,values:{'Command ID':id,'Execution Way':'Run','Write Data':''}}));
  const preview=fields=>previewCommandReplay({flow_control:1,step_settings:{function_software:'FunctionTest'},recipe:{parameters:{rule_type:'370001',function_plan:{protocol:'370001',commands}},...fields}});
  const empty=preview({commands:[],items:[]});
  assert.deepEqual([empty.capabilities.storedCommandCount,empty.capabilities.planCommandCount,empty.status,empty.events],[0,3,'NO_COMMANDS',[]]);
  assert.equal(empty.reasonKey,'Daftar perintah resep pada revisi ini kosong.');
  const partial=preview({});assert.deepEqual([partial.capabilities.storedCommandCount,partial.status,partial.events],[null,'INCOMPLETE_RECIPE_METADATA',[]]);
  const fallback=preview({items:[]});assert.equal(fallback.status,'SEQUENCE_PREVIEW');assert.equal(fallback.events.length,3);
  const gated=preview({items:[{id:2,trigger_mode:'AFTER_ITEM_OK'}]});assert.deepEqual([gated.status,gated.events],['RUN_ITEM_DISPATCH_REQUIRED',[]]);
  for (const commands of [{}, null, '', 1]) {
    for (const items of [[], [{id:2,trigger_mode:'AFTER_ITEM_OK'}]]) {
      const bad=preview({commands,items});assert.deepEqual([bad.status,bad.events],['INVALID_COMMAND',[]]);
    }
  }
});

test('unit: preview aligns protocol source with command source and ignores malformed plan protocol', () => {
  const validRecipeCommands = [
    { position: 1, command_code: 'C3B0', test_item_id: null, request_template: { row_id: 'r1', protocol: '370001', execution_way: 'Run', write_data: '' } },
    { position: 2, command_code: 'CAB0', test_item_id: null, request_template: { row_id: 'r2', protocol: '370001', execution_way: 'Check', write_data: '002A' } },
  ];
  const badPlan = (protocol) => ({ id: 'bad-plan', name: 'Bad', protocol, commands: [null], points: [], frames: [] });
  const run = (recipe) => previewCommandReplay({ process: 'PRC-09', name: 'FCT', flow_control: 1, step_settings: { function_software: 'FunctionTest' }, recipe });

  // Control vs malformed plan with different protocol -> identical 2-command IEC preview
  const control = run({ code: 'R-CTRL', revision: 1, commands: validRecipeCommands, items: [], parameters: { rule_type: '370001', function_plan: badPlan('370001') } });
  const mismatchedBadPlan = run({ code: 'R-MISMATCH', revision: 1, commands: validRecipeCommands, items: [], parameters: { rule_type: '370001', function_plan: badPlan('QA-UNSUPPORTED') } });
  assert.equal(control.status, 'SEQUENCE_PREVIEW');
  assert.equal(mismatchedBadPlan.status, 'SEQUENCE_PREVIEW');
  assert.equal(mismatchedBadPlan.protocol, '370001');
  assert.deepEqual(mismatchedBadPlan.events.map(e => [e.commandCode, e.executionWay, e.writeData]), control.events.map(e => [e.commandCode, e.executionWay, e.writeData]));

  // Even without parameters.rule_type, valid recipe.commands supplies 370001 instead of malformed plan protocol
  const noRuleType = run({ code: 'R-NORULE', revision: 1, commands: validRecipeCommands, items: [], parameters: { function_plan: badPlan('QA-UNSUPPORTED') } });
  assert.equal(noRuleType.status, 'SEQUENCE_PREVIEW');
  assert.equal(noRuleType.protocol, '370001');
  assert.equal(noRuleType.events.length, 2);

  // Truly unsupported protocol on recipe rule_type, command row, or active plan source is still rejected with 0 events
  const unsupportedRule = run({ code: 'R-UNSUP-RULE', revision: 1, commands: validRecipeCommands, items: [], parameters: { rule_type: 'QA-UNSUPPORTED' } });
  assert.deepEqual([unsupportedRule.status, unsupportedRule.events], ['UNSUPPORTED_PROTOCOL', []]);

  const unsupportedCmd = run({
    code: 'R-UNSUP-CMD', revision: 1, items: [], parameters: {},
    commands: [{ position: 1, command_code: 'X1', test_item_id: null, request_template: { row_id: 'r1', protocol: 'QA-UNSUPPORTED', execution_way: 'Run', write_data: '' } }],
  });
  assert.deepEqual([unsupportedCmd.status, unsupportedCmd.events], ['UNSUPPORTED_PROTOCOL', []]);

  const unsupportedPlanSource = run({
    code: 'R-UNSUP-PLAN', revision: 1, items: [],
    parameters: { function_plan: { id: 'p1', name: 'P', protocol: 'QA-UNSUPPORTED', commands: [{ id: 'c1', values: { 'Command ID': 'C1', 'Execution Way': 'Run', 'Write Data': '' } }], points: [], frames: [] } },
  });
  assert.deepEqual([unsupportedPlanSource.status, unsupportedPlanSource.events], ['UNSUPPORTED_PROTOCOL', []]);

  // Empty recipe commands (NO_COMMANDS) stays distinct from malformed recipe commands (INVALID_COMMAND)
  const emptyCmds = run({ code: 'R-EMPTY', revision: 1, commands: [], items: [], parameters: { rule_type: '370001', function_plan: badPlan('QA-UNSUPPORTED') } });
  assert.deepEqual([emptyCmds.status, emptyCmds.protocol, emptyCmds.events], ['NO_COMMANDS', '370001', []]);
  const malformedCmds = run({
    code: 'R-BAD', revision: 1, commands: [null], items: [],
    parameters: { rule_type: '370001', function_plan: { id: 'p2', name: 'Valid', protocol: '370001', commands: [{ id: 'c1', values: { 'Command ID': 'C1', 'Execution Way': 'Run', 'Write Data': '' } }], points: [], frames: [] } },
  });
  assert.deepEqual([malformedCmds.status, malformedCmds.events], ['INVALID_COMMAND', []]);
});

test('unit: preview checks item prerequisites and the saved adapter before showing any command', () => {
  const recipe = (rule, mode, profile, owner=null) => ({
    parameters: {rule_type:rule, execution_profile:profile},
    items: [{id:8,trigger_mode:'SEQUENTIAL',evaluator_code:'EXACT_TEXT_MATCH',points:[]},
      {id:12,trigger_mode:'AFTER_ITEM_OK',evaluator_code:'NUMERIC_BOUND',points:[{point_code:'REF'}]}],
    commands: ['Run',mode].map((execution_way,i) => ({position:i+1,command_code:`C${i}`,test_item_id:i?owner:null,
      request_template:{row_id:`r${i}`,protocol:rule,write_data:'',execution_way}})),
  });
  const preview=(rec,software='FunctionTest',flow_control=1)=>previewCommandReplay({recipe:rec,step_settings:{function_software:software},flow_control});
  const iec={adapter:'fixture-iec-v1'}, reader={adapter:'fixture-iec-read-v1'}, dlms={adapter:'fixture-dlms-e-encrypted-v1'};
  for (const [r,status] of [
    [recipe('370018','Check',dlms,12),'RUN_ITEM_DISPATCH_REQUIRED'],
    [recipe('370001','Read',iec),'INVALID_EXECUTION_WAY'],
    [recipe('370018','Read',dlms),'INVALID_EXECUTION_WAY'],
    [recipe('370018','Read',reader),'ADAPTER_MISMATCH'],
    [recipe('370001','Read',undefined),'INVALID_EXECUTION_WAY'],
    ...[null,'',4,'unregistered'].map(adapter=>[recipe('370001','Run',{adapter}),'ADAPTER_MISMATCH']),
  ]) { const p=preview(r);assert.equal(p.status,status);assert.deepEqual(p.events,[]); }
  const good=preview(recipe('370001','Read',reader,8));assert.equal(good.adapter,reader.adapter);
  assert.deepEqual(good.events.map(x=>[x.rowId,x.previewStatus]),[['r0','PREVIEW_ONLY'],['r1','PREVIEW_ONLY']]);
  const checkNoWrite=preview({
    parameters:{rule_type:'370001',execution_profile:iec},
    items:[{id:8,trigger_mode:'SEQUENTIAL',evaluator_code:'EXACT_TEXT_MATCH',points:[]}],
    commands:[
      {position:1,command_code:'C-CHK',test_item_id:8,request_template:{row_id:'chk0',protocol:'370001',write_data:'',execution_way:'Check'}},
      {position:2,command_code:'C-NEXT',test_item_id:null,request_template:{row_id:'run1',protocol:'370001',write_data:'',execution_way:'Run'}},
    ],
  });
  assert.equal(checkNoWrite.status,'SEQUENCE_PREVIEW');
  assert.equal(checkNoWrite.hasCheckCommand,true);
  assert.deepEqual(checkNoWrite.events.map(x=>[x.rowId,x.executionWay,x.writeData]),[['chk0','Check',''],['run1','Run','']]);
  const cal=recipe('370018','Check',dlms,12);const caps=preview(cal,'BenchTest').capabilities;
  assert.deepEqual([caps.planPointCount,caps.evaluatorItemCount,caps.evaluatorPointCount],[0,2,1]);
  assert.equal(preview(cal,'FunctionTest',2).status,'DIRECT_ENTRY_AUTH_REQUIRED');
});

test("unit: a one-position command move must round-trip without renumbering unrelated or blank rows", () => {
  const row=(id, order) => ({ id, values: { CMDGROUP:"0", "Command ID":id, ...(order === undefined ? {} : { GROUPINDEX:order }) } });
  const rows=[row("z","01"), row("b","02"), row("c","02"), row("u",undefined)];
  for (const [index, delta] of [[0,1],[1,1],[3,-1]]) {
    const original=structuredClone(rows);
    assert.deepEqual(canMoveCommandRow(rows,index,delta),{ allowed:false,reason:"explicit_order" });
    const result=moveCommandRow(rows,index,delta);
    assert.equal(result.changed,false);
    assert.deepEqual(result.lines,original);
    assert.deepEqual(rows,original);
  }
  const editable=[row("z","0001"),row("b","0002"),row("c","0009"),row("u",undefined)];
  const moved=moveCommandRow(editable,0,1);
  assert.equal(moved.newPosition,2);
  assert.equal(moved.changed,true);
  assert.deepEqual(sortPlanCommands(moved.lines).map(x=>x.line.id),["b","z","c","u"]);
  assert.deepEqual(moved.lines.map(l=>l.values.GROUPINDEX),["0002","0001","0009",undefined]);
  assert.ok(moved.lines.every(l=>!Object.hasOwn(l.values,"Execution Order")));
});

test("unit: CMDGROUP-safe reorder, process/plugin/capability separation, HXE118 vs HXE310, unknown config no-guess, sequence preview (no PASS), and 0052 Power Check validation", () => {
  // 1. Reorder within same CMDGROUP swaps ONLY the two rows' Execution Order when distinct, and NEVER crosses CMDGROUP
  const groupedCmds = [
    { id: "r1", values: { ID: "101", CMDGROUP: "0", "Execution Order": "5", "Command ID": "CMD-A", "Execution Way": "Run", "Write Data": "001" } },
    { id: "r2", values: { ID: "102", CMDGROUP: "0", "Execution Order": "25", "Command ID": "CMD-B", "Execution Way": "Check", "Write Data": "002" } },
    { id: "r3", values: { ID: "103", CMDGROUP: "1", "Execution Order": "1", "Command ID": "CMD-G1", "Execution Way": "Read", "Write Data": "003" } },
  ];
  assert.deepEqual(canMoveCommandRow(groupedCmds, 2, -1), { allowed: false, reason: "cross_group" });
  const crossRefused = moveCommandRow(groupedCmds, 2, -1);
  assert.equal(crossRefused.changed, false);
  assert.equal(crossRefused.reason, "cross_group");
  assert.equal(crossRefused.lines[2].values.CMDGROUP, "1", "CMDGROUP must never be mutated across groups");

  const swapped = moveCommandRow(groupedCmds, 1, -1);
  assert.equal(swapped.changed, true);
  assert.deepEqual(sortPlanCommands(swapped.lines).map(x => x.line.values["Command ID"]), ["CMD-B", "CMD-A", "CMD-G1"]);
  assert.equal(swapped.lines[0].values["Execution Order"], "25");
  assert.equal(swapped.lines[1].values["Execution Order"], "5");
  assert.equal(swapped.lines[2].values["Execution Order"], "1", "unrelated group row must remain untouched");

  // 2. moveListRow never fabricates Group Index when absent
  const ptsNoIdx = [
    { id: "p1", values: { "Project Name": "PT-1", "Phase Sequence": "1", IsWork: "1" } },
    { id: "p2", values: { "Project Name": "PT-2", "Phase Sequence": "0", IsWork: "1" } },
  ];
  const movedPt = moveListRow(ptsNoIdx, 1, -1);
  assert.equal(movedPt.changed, true);
  assert.deepEqual(movedPt.lines.map(x => x.values["Project Name"]), ["PT-2", "PT-1"]);
  assert.equal(movedPt.lines[0].values["Group Index"], undefined, "must not fabricate Group Index");

  // 3. Inline row validation catches command & point errors
  const badCmd = validateCommandRowInline({ id: "r4", values: { "Command ID": "", "Execution Way": "Invalid" } }, [], 0, "370001");
  assert.equal(badCmd.valid, false);
  assert.ok(badCmd.blocking.some(b => b.field === "Command ID"));
  assert.ok(badCmd.blocking.some(b => b.field === "Execution Way"));
  const badPt = validatePointRowInline({ id: "p3", values: { "Phase Sequence": "1", IsWork: "1", "Error Lower": "2.5", "Error Upper": "1.0", "Round Count": "-1" } }, [], 0);
  assert.equal(badPt.valid, false);
  assert.ok(badPt.blocking.some(b => b.field === "Error Upper"));

  // 4. 0050 copy_test_item eligibility & order_items dependency/command checks
  const standaloneItem = { id: 11, position: 1, code: "ACTIVE_ERROR", label: "Active Error", item_kind: "MEASUREMENT", trigger_mode: "SEQUENTIAL", depends_on_item_id: null, expected: {}, points: [{ id: 1, point_code: "ACC-100", unit: "%", lower_limit: -1, upper_limit: 1, sample_count: 1, conditions: {} }] };
  const parentItem = { id: 21, position: 1, code: "QA-REPLY", label: "Reply", item_kind: "TEXT", trigger_mode: "SEQUENTIAL", depends_on_item_id: null, expected: {}, points: [] };
  const childItem = { id: 22, position: 2, code: "QA-REFERENCE", label: "Ref", item_kind: "MEASUREMENT", trigger_mode: "SEQUENTIAL", depends_on_item_id: 21, expected: {}, points: [{ id: 2, point_code: "CAL-1", unit: "%", lower_limit: -0.5, upper_limit: 0.5, sample_count: 1, conditions: {} }] };
  assert.equal(isCopyableMeasurementItem(standaloneItem, []), true);
  assert.equal(isCopyableMeasurementItem(childItem, []), false, "dependent item must not be copyable");
  assert.equal(isCopyableMeasurementItem(standaloneItem, [{ position: 1, command_code: "C1", test_item_id: 11 }]), false, "command-linked item must not be copyable");
  assert.equal(validateItemOrderDraft(["QA-REFERENCE", "QA-REPLY"], [parentItem, childItem]).ok, false, "child before parent must fail");
  assert.equal(validateItemOrderDraft(["QA-REPLY", "QA-REFERENCE"], [parentItem, childItem]).ok, true);

  // 5. Local sequence preview is process-code agnostic (alternate process PRC-ALT-99 works identically; NEVER emits PASS!)
  const sharedCmdRecipe = {
    code: "RCP-FCT-EXPLICIT",
    revision: 1,
    commands: toRecipeCommands(swapped.lines.slice(0, 2), "370001"),
    parameters: { rule_type: "370001" },
  };
  const replay = previewCommandReplay({
    process: "PRC-ALT-99",
    name: "Alternate Process Using Explicit Command Recipe",
    flow_control: 1,
    step_settings: { function_software: "FunctionTest" },
    recipe: sharedCmdRecipe,
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.status, "SEQUENCE_PREVIEW");
  assert.equal(replay.previewOnly, true);
  assert.equal(replay.hasEvaluator, false);
  assert.equal(replay.hasCheckCommand, true);
  assert.deepEqual(replay.events.map(e => e.commandCode), ["CMD-B", "CMD-A"]);
  assert.ok(replay.events.every(e => e.replayOutcome !== "PASS" && e.previewStatus === "PREVIEW_ONLY"), "local preview must never emit evaluator PASS label");

  for (const protocol of ["370001", "370018"]) {
    const commands = toRecipeCommands([
      { id: "check", values: { "Command ID": "CHECK", "Execution Way": "Check", "Write Data": "" } },
      { id: "next", values: { "Command ID": "NEXT", "Execution Way": "Run", "Write Data": "" } },
    ], protocol);
    const preview = previewCommandReplay({
      process: "PRC-09",
      name: "FCT",
      flow_control: 1,
      step_settings: { function_software: "FunctionTest" },
      recipe: { code: "RCP-PREVIEW", revision: 1, commands, parameters: { rule_type: protocol } },
    });
    assert.equal(preview.status, "SEQUENCE_PREVIEW");
    assert.deepEqual(preview.events.map(event => event.commandCode), ["CHECK", "NEXT"]);
    assert.ok(preview.events.every(event => !Object.hasOwn(event, "observedData")));
  }

  // 6. HXE118-KP FCT (FunctionTest) vs HXE310 FCT (ModelTestSetting): same process code PRC-09, two distinct configurations!
  const hxe118Caps = resolveStepCapabilities({
    process: "PRC-09",
    name: "FCT",
    stepSoftware: "FunctionTest",
    recipe: sharedCmdRecipe,
  });
  const hxe310Recipe = {
    code: "RCP-HXE310-MT",
    revision: 1,
    commands: [],
    parameters: {
      rule_type: "370001",
      function_plan: { id: "fp-310", name: "HXE310 FCT ModelTest", english: "HXE310 FCT ModelTest", protocol: "370001", commands: [], points: [], frames: [{ id: "f1", values: { "Sequence number": "1", Frame: "MODEL-1", Data: "01" } }] },
    },
  };
  const hxe310Caps = resolveStepCapabilities({
    process: "PRC-09",
    name: "FCT",
    stepSoftware: "ModelTestSetting",
    recipe: hxe310Recipe,
  });
  assert.equal(hxe118Caps.pluginKind, "function_test");
  assert.equal(hxe310Caps.pluginKind, "model_test");
  assert.notEqual(hxe118Caps.descriptor.badgeKey, hxe310Caps.descriptor.badgeKey);
  const hxe310Preview = previewCommandReplay({
    process: "PRC-09",
    name: "FCT",
    flow_control: 1,
    step_settings: { function_software: "ModelTestSetting" },
    recipe: hxe310Recipe,
  });
  assert.equal(hxe310Preview.ok, false);
  assert.equal(hxe310Preview.status, "UNSUPPORTED_SCHEMA_EXECUTION");
  assert.equal(hxe310Preview.events.length, 0);

  // 7. Same process code PRC-15 with two configs: FunctionTest command recipe succeeds as SEQUENCE_PREVIEW; powerchecksoftware routes to POWER_CHECK_PER_WO!
  const prc15CommandPreview = previewCommandReplay({
    process: "PRC-15",
    name: "Err cek (Command Config)",
    flow_control: 1,
    step_settings: { function_software: "FunctionTest" },
    recipe: sharedCmdRecipe,
  });
  assert.equal(prc15CommandPreview.ok, true, "PRC-15 with FunctionTest command config must not be rejected by process code PRC-15");
  assert.equal(prc15CommandPreview.status, "SEQUENCE_PREVIEW");

  const pcPreview = previewCommandReplay({
    process: "PRC-15",
    name: "Err cek",
    flow_control: 1,
    step_settings: { function_software: "powerchecksoftware" },
    recipe: { code: "RCP-ERR", revision: 1, commands: [], parameters: { rule_type: "370001" } },
  });
  assert.equal(pcPreview.ok, false);
  assert.equal(pcPreview.status, "POWER_CHECK_PER_WO");
  assert.equal(pcPreview.events.length, 0);

  // 8. Unknown plugin configuration must NOT guess from PRC-09 / FCT label
  const unknownCaps = resolveStepCapabilities({ process: "PRC-09", name: "FCT", stepSoftware: "CustomVendorPlugin", recipe: sharedCmdRecipe });
  assert.equal(unknownCaps.pluginKind, "unknown");
  assert.equal(unknownCaps.schemaKind, "unknown");
  assert.equal(unknownCaps.unknownConfiguredPlugin, true);
  const unknownPreview = previewCommandReplay({
    process: "PRC-09",
    name: "FCT",
    flow_control: 1,
    step_settings: { function_software: "CustomVendorPlugin" },
    recipe: sharedCmdRecipe,
  });
  assert.equal(unknownPreview.ok, false);
  assert.equal(unknownPreview.status, "UNSUPPORTED_CONFIGURATION");
  assert.equal(unknownPreview.events.length, 0);

  const ctrl2 = previewCommandReplay({
    process: "PRC-09",
    name: "FCT Direct Entry (Control 2)",
    flow_control: 2,
    step_settings: { function_software: "FunctionTest" },
    recipe: sharedCmdRecipe,
  });
  assert.equal(ctrl2.ok, false, "Control 2 without server authorization must not run local command replay");
  assert.equal(ctrl2.status, "DIRECT_ENTRY_AUTH_REQUIRED");
  assert.equal(ctrl2.events.length, 0, "Control 2 must emit strictly 0 preview events");
  assert.equal(ctrl2.adapter, "—");

  const ctrl3 = previewCommandReplay({ process: "PRC-09", name: "Legacy", flow_control: 3, recipe: null });
  assert.equal(ctrl3.ok, false);
  assert.equal(ctrl3.status, "UNSUPPORTED_FLOW_CONTROL");
  assert.equal(ctrl3.events.length, 0);

  // 9. Local 0052 Power Check per WO contract validation.
  const powerCheckFields = fields => validatePowerCheckDraftRows([{ key: "row", runIndexText: "1", fields }]);
  const astral = String.fromCodePoint(0x1f600);
  assert.equal(powerCheckFields({ POINTNAME: astral.repeat(512) }).ok, true);
  assert.equal(powerCheckFields({ POINTNAME: astral.repeat(513) }).ok, false);
  assert.equal(powerCheckFields({ AVOLERR: "1", AVOLERRUP: "1.00000000000000001", AVOLERRDOWN: "1.00000000000000002" }).ok, false);
  assert.equal(powerCheckFields({ AVOLERR: "1", AVOLERRUP: "-.9", AVOLERRDOWN: "-.90" }).ok, true);
  assert.equal(isPowerCheckSoftware("  PowerCheckSoftware "), true);
  assert.equal(isPowerCheckSoftware("FunctionTest"), false);
  const validPc = validatePowerCheckDraftRows([
    { key: "a", runIndexText: "20", fields: { POINTNAME: "QA A", POWERFACTOR: "0.50L", ACURRERR: "1", ACURRERRUP: "0.0250", ACURRERRDOWN: "-0.0150" } },
    { key: "b", runIndexText: "5", fields: { POINTNAME: "QA awal", PULSECONSTANT: "0000" } },
  ]);
  assert.equal(validPc.ok, true);
  assert.deepEqual(validPc.payloadRows.map(r => r.run_index), [5, 20]);
  assert.equal(validPc.payloadRows[0].fields.PULSECONSTANT, "0000");

  assert.equal(validatePowerCheckDraftRows([
    { key: "d1", runIndexText: "5", fields: { POINTNAME: "A" } },
    { key: "d2", runIndexText: "5", fields: { POINTNAME: "B" } },
  ]).ok, false, "duplicate run_index must fail");
  assert.equal(validatePowerCheckDraftRows([
    { key: "u1", runIndexText: "1", fields: { RESULT: "PASS" } },
  ]).ok, false, "non-archive RESULT field must fail");
  assert.equal(validatePowerCheckDraftRows([
    { key: "e1", runIndexText: "1", fields: {} },
  ]).ok, false, "empty fields object must fail");
  assert.equal(validatePowerCheckDraftRows([
    { key: "c1", runIndexText: "1", fields: { AVOLERR: "1", AVOLERRUP: "-2", AVOLERRDOWN: "-1" } },
  ]).ok, false, "channel UP < DOWN must fail");
  assert.equal(validatePowerCheckDraftRows([
    { key: "c2", runIndexText: "1", fields: { AVOLERR: "1" } },
  ]).ok, false, "active channel missing UP/DOWN must fail");
});

function createCorrectedFixtureState() {
  const posts = [];
  const puts = [];
  let nextRecipeId = 500;
  let nextItemId = 700;
  let nextPointId = 900;

  const model = {
    id: 10,
    code: "HXE118-KP-TEST",
    name: "HXE118-KP Test Model",
    english_name: "HXE118-KP Test Model",
    category_code: "CAT-1",
    pcb: "PCB-1",
    revision: 1,
    status: "Released",
    spec: { product_family: "ELECTRICITY_METER", phases: 1, serial_family: "STS" },
    routes: [
      { id: 20, code: "RT-HXE118", revision: 1, status: "Draft", model_id: 10 },
      { id: 19, code: "RT-HXE118-HIST", revision: 1, status: "Released", model_id: 10 },
    ],
    bom: [{ material: "MAT-PCB", per_meter: 1, scrap_pct: 0 }],
  };

  // Draft route 20: ZERO physical stations bound initially (proves authoring/copy/order/save BEFORE bench binding!)
  const draftRoute = {
    id: 20,
    code: "RT-HXE118",
    revision: 1,
    status: "Draft",
    model_id: 10,
    model_revision_id: 10,
    edit_version: 1,
    steps: [
      {
        id: 31,
        position: 10,
        process: "PRC-09",
        name: "FCT (FunctionTest)",
        flow_control: 1,
        required_for_completion: true,
        enabled: true,
        step_settings: { procedure: "ManualWelding", function_software: "FunctionTest" },
        stations: [],
        recipe_version_id: 401,
        recipe: {
          id: 401,
          code: "RCP-FCT-CMD",
          revision: 1,
          status: "Draft",
          template_kind: "FCT",
          items: [],
          commands: [
            { position: 1, command_code: "C3B0", delay_ms: 0, request_template: { row_id: "q1", source_id: "6314446", protocol: "370001", cmdgroup: 0, group_index: 10, execution_way: "Run", write_data: "" }, response_schema: {} },
            { position: 2, command_code: "CAB0", delay_ms: 0, request_template: { row_id: "q2", source_id: "6314451", protocol: "370001", cmdgroup: 0, group_index: 20, execution_way: "Check", write_data: "96BC" }, response_schema: {} },
          ],
          parameters: {
            rule_type: "370001",
            function_plan: {
              id: "fp-fct-1",
              name: "HXE118 FCT Plan",
              english: "HXE118 FCT Plan",
              protocol: "370001",
              commands: [
                { id: "q1", values: { ID: "6314446", CMDGROUP: "0", GROUPINDEX: "10", "Execution Order": "10", "Command ID": "C3B0", "Command title": "Enter factory mode", "Execution Way": "Run", "Write Data": "" } },
                { id: "q2", values: { ID: "6314451", CMDGROUP: "0", GROUPINDEX: "20", "Execution Order": "20", "Command ID": "CAB0", "Command title": "Program code", "Execution Way": "Check", "Write Data": "96BC" } },
              ],
              points: [],
              frames: [],
            },
          },
        },
      },
      {
        id: 32,
        position: 20,
        process: "PRC-15",
        name: "Error Check (Evaluator)",
        flow_control: 1,
        required_for_completion: true,
        enabled: true,
        step_settings: { procedure: "Inspection", function_software: "MetroEval" },
        stations: [],
        recipe_version_id: 402,
        recipe: {
          id: 402,
          code: "RCP-ERR-NUM",
          revision: 1,
          status: "Draft",
          template_kind: "ERROR_CHECK",
          items: [
            {
              id: 601,
              position: 1,
              code: "ACTIVE_ERROR",
              label: "Active Energy Error",
              item_kind: "MEASUREMENT",
              trigger_mode: "SEQUENTIAL",
              depends_on_item_id: null,
              evaluator_code: "NUMERIC_BOUND",
              evaluator_version: 1,
              expected: {},
              points: [{ id: 801, point_code: "ACC-100", unit: "%", lower_limit: -1, upper_limit: 1, sample_count: 1, conditions: { load: "100%" } }],
            },
          ],
          commands: [],
          parameters: { rule_type: "370018" },
        },
      },
      {
        id: 33,
        position: 30,
        process: "PRC-10",
        name: "Calibration (Parent-Child)",
        flow_control: 1,
        required_for_completion: true,
        enabled: true,
        step_settings: { procedure: "Assembly", function_software: "BenchTest" },
        stations: [],
        recipe_version_id: 403,
        recipe: {
          id: 403,
          code: "RCP-CAL-DEP",
          revision: 1,
          status: "Draft",
          template_kind: "CALIBRATION",
          items: [
            { id: 611, position: 1, code: "QA-REPLY", label: "Calibration Reply", item_kind: "TEXT", trigger_mode: "SEQUENTIAL", depends_on_item_id: null, evaluator_code: "TEXT_MATCH", evaluator_version: 1, expected: { reply: "OK" }, points: [] },
            { id: 612, position: 2, code: "QA-REFERENCE", label: "Reference Check", item_kind: "MEASUREMENT", trigger_mode: "SEQUENTIAL", depends_on_item_id: 611, evaluator_code: "NUMERIC_BOUND", evaluator_version: 1, expected: {}, points: [{ id: 811, point_code: "CAL-REF", unit: "%", lower_limit: -0.5, upper_limit: 0.5, sample_count: 1, conditions: {} }] },
          ],
          commands: [],
          parameters: { rule_type: "370018" },
        },
      },
      {
        id: 34,
        position: 40,
        process: "PRC-ALT",
        name: "Alternate Station (Same Explicit Recipe)",
        flow_control: 0,
        required_for_completion: false,
        enabled: true,
        step_settings: { procedure: "Inspection", function_software: "FunctionTest" },
        stations: [],
        recipe_version_id: 404,
        recipe: {
          id: 404,
          code: "RCP-ALT-FCT",
          revision: 1,
          status: "Draft",
          template_kind: "FCT",
          items: [],
          commands: [
            { position: 1, command_code: "CAB0", delay_ms: 0, request_template: { row_id: "alt-1", source_id: "7001", protocol: "370001", execution_way: "Check", write_data: "96BC" }, response_schema: {} },
          ],
          parameters: { rule_type: "370001" },
        },
      },
      {
        id: 35,
        position: 50,
        process: "PRC-09-MT",
        name: "FCT (ModelTestSetting Config)",
        flow_control: 0,
        required_for_completion: false,
        enabled: true,
        step_settings: { procedure: "ManualWelding", function_software: "ModelTestSetting" },
        stations: [],
        recipe_version_id: 405,
        recipe: {
          id: 405,
          code: "RCP-FCT-MODELTEST",
          revision: 1,
          status: "Draft",
          items: [],
          commands: [],
          parameters: {
            rule_type: "370001",
            function_plan: {
              id: "fp-fct-mt",
              name: "HXE310 FCT ModelTest",
              english: "HXE310 FCT ModelTest",
              protocol: "370001",
              commands: [],
              points: [],
              frames: [{ id: "fr-1", values: { "Sequence number": "1", Frame: "MODEL-FRAME-1", Data: "0102" } }],
            },
          },
        },
      },
      {
        id: 36,
        position: 60,
        process: "PRC-09-UNK",
        name: "FCT (Unknown Plugin Config)",
        flow_control: 0,
        required_for_completion: false,
        enabled: true,
        step_settings: { procedure: "ManualWelding", function_software: "CustomVendorTool" },
        stations: [],
        recipe_version_id: 406,
        recipe: {
          id: 406,
          code: "RCP-FCT-UNK",
          revision: 1,
          status: "Draft",
          items: [],
          commands: [
            { position: 1, command_code: "CAB0", delay_ms: 0, request_template: { row_id: "unk-1", source_id: "8001", protocol: "370001", execution_way: "Run", write_data: "" }, response_schema: {} },
          ],
          parameters: { rule_type: "370001" },
        },
      },
      {
        id: 37,
        position: 70,
        process: "PRC-09-C2",
        name: "FCT (FunctionTest Control 2)",
        flow_control: 2,
        required_for_completion: false,
        enabled: true,
        step_settings: { procedure: "ManualWelding", function_software: "FunctionTest" },
        stations: [],
        recipe_version_id: 407,
        recipe: {
          id: 407,
          code: "RCP-FCT-CTRL2",
          revision: 1,
          status: "Draft",
          template_kind: "FCT",
          items: [],
          commands: [
            { position: 1, command_code: "C3B0", delay_ms: 0, request_template: { row_id: "c2-1", source_id: "9101", protocol: "370001", cmdgroup: 0, group_index: 10, execution_way: "Run", write_data: "" }, response_schema: {} },
            { position: 2, command_code: "CAB0", delay_ms: 0, request_template: { row_id: "c2-2", source_id: "9102", protocol: "370001", cmdgroup: 0, group_index: 20, execution_way: "Check", write_data: "96BC" }, response_schema: {} },
          ],
          parameters: { rule_type: "370001" },
        },
      },
    ],
  };

  // Released route 19 with a powerchecksoftware step (191) and a non-powercheck step (192)
  const histRoute = {
    id: 19,
    code: "RT-HXE118-HIST",
    revision: 1,
    status: "Released",
    model_id: 10,
    model_revision_id: 10,
    edit_version: 1,
    steps: [
      {
        id: 191,
        position: 10,
        process: "PRC-15",
        name: "Err cek (powerchecksoftware)",
        flow_control: 1,
        required_for_completion: true,
        step_settings: { procedure: "Inspection", function_software: "powerchecksoftware" },
        stations: [{ code: "BENCH-HIST", active: true }],
        recipe_version_id: 199,
        recipe: { id: 199, code: "RCP-HIST-PC", revision: 1, status: "Released", items: [], commands: [], parameters: { rule_type: "370001" } },
      },
      {
        id: 192,
        position: 20,
        process: "PRC-09",
        name: "FCT Non-PowerCheck",
        flow_control: 1,
        required_for_completion: true,
        step_settings: { procedure: "ManualWelding", function_software: "FunctionTest" },
        stations: [{ code: "BENCH-HIST", active: true }],
        recipe_version_id: 198,
        recipe: { id: 198, code: "RCP-HIST-FCT", revision: 1, status: "Released", items: [], commands: [], parameters: { rule_type: "370001" } },
      },
    ],
  };

  const routes = new Map([[20, draftRoute], [19, histRoute]]);
  const stationOptions = {
    stations: [
      { id: 501, code: "BENCH-A", name: "Station Bench A", line: "L1" },
      { id: 502, code: "BENCH-B", name: "Station Bench B", line: "L1" },
    ],
    profiles: [
      { id: 601, code: "PROF-A", revision: 1, operation_mode: "AUTOMATIC", station_id: 501 },
      { id: 602, code: "PROF-B", revision: 1, operation_mode: "AUTOMATIC", station_id: 502 },
    ],
  };

  let injectNext409OnStep32 = false;
  let injectNextPowerCheck409 = false;

  const workOrders = new Map([
    ["wo-saved-20", {
      id: "wo-saved-20",
      order_no: "WO-SAVED-REV20",
      status: "Released",
      model_revision_id: 10,
      route_version_id: 20,
      model: { code: model.code, name: model.name },
      route: { code: draftRoute.code, revision: draftRoute.revision },
    }],
    ["wo-pwr-a", {
      id: "wo-pwr-a",
      order_no: "WO-PWR-A",
      status: "Released",
      model_revision_id: 10,
      route_version_id: 19,
      model: { code: model.code, name: model.name },
      route: { code: histRoute.code, revision: histRoute.revision },
    }],
    ["wo-pwr-b", {
      id: "wo-pwr-b",
      order_no: "WO-PWR-B",
      status: "Draft",
      model_revision_id: 10,
      route_version_id: 19,
      model: { code: model.code, name: model.name },
      route: { code: histRoute.code, revision: histRoute.revision },
    }],
    ["wo-pwr-locked", {
      id: "wo-pwr-locked",
      order_no: "WO-PWR-LOCKED",
      status: "InProduction",
      model_revision_id: 10,
      route_version_id: 19,
      model: { code: model.code, name: model.name },
      route: { code: histRoute.code, revision: histRoute.revision },
    }],
  ]);

  // Per-WO append-only Power Check revisions (Map<woId, PowerCheckResponse[]>)
  const powerCheckHistory = new Map();

  function getPowerCheck(woId, stepId, wantedRev) {
    const wo = workOrders.get(woId);
    if (!wo) return { status: 404, body: { error: "Not found" } };
    const route = routes.get(wo.route_version_id);
    const step = route?.steps.find(s => s.id === stepId);
    if (!step) return { status: 404, body: { error: "Not found" } };
    if (!isPowerCheckSoftware(step.step_settings?.function_software)) {
      return { status: 422, body: { error: "POWER_CHECK_UNSUPPORTED" } };
    }
    const revs = powerCheckHistory.get(woId) ?? [];
    if (wantedRev != null) {
      if (wantedRev === 0 && revs.length === 0) return { status: 200, body: { wo_id: woId, step_id: stepId, revision: 0, rows: [] } };
      const match = revs.find(entry => entry.revision === wantedRev);
      return match ? { status: 200, body: { ...structuredClone(match), step_id: stepId } } : { status: 404, body: { error: "Not found" } };
    }
    if (revs.length === 0) return { status: 200, body: { wo_id: woId, step_id: stepId, revision: 0, rows: [] } };
    return { status: 200, body: { ...structuredClone(revs[revs.length - 1]), step_id: stepId } };
  }

  function putPowerCheck(woId, stepId, body, idempotencyKey) {
    const wo = workOrders.get(woId);
    if (!wo) return { status: 404, body: { error: "Not found" } };
    const route = routes.get(wo.route_version_id);
    const step = route?.steps.find(s => s.id === stepId);
    if (!step) return { status: 404, body: { error: "Not found" } };
    if (!isPowerCheckSoftware(step.step_settings?.function_software)) {
      return { status: 422, body: { error: "POWER_CHECK_UNSUPPORTED" } };
    }
    if (wo.status !== "Draft" && wo.status !== "Released") {
      return { status: 409, body: { error: "POWER_CHECK_WO_LOCKED" } };
    }
    assert.match(String(idempotencyKey || ""), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "PUT power-check requires UUID Idempotency-Key");
    const revs = powerCheckHistory.get(woId) ?? [];
    const currentRev = revs.length;
    if (injectNextPowerCheck409) {
      injectNextPowerCheck409 = false;
      const serverRev = currentRev + 1;
      const concurrentEntry = { wo_id: woId, step_id: stepId, revision: serverRev, rows: [{ run_index: 99, fields: { POINTNAME: "Server Concurrent" } }] };
      revs.push(concurrentEntry);
      powerCheckHistory.set(woId, revs);
      return { status: 409, body: { error: "POWER_CHECK_REVISION_CONFLICT" } };
    }
    if (Number(body.expected_revision) !== currentRev) {
      return { status: 409, body: { error: "POWER_CHECK_REVISION_CONFLICT" } };
    }
    const sorted = sortPowerCheckRows(body.rows ?? []);
    const nextEntry = { wo_id: woId, step_id: stepId, revision: currentRev + 1, rows: sorted };
    revs.push(nextEntry);
    powerCheckHistory.set(woId, revs);
    return { status: 200, body: structuredClone(nextEntry) };
  }

  return {
    posts,
    puts,
    model,
    routes,
    stationOptions,
    workOrders,
    powerCheckHistory,
    getPowerCheck,
    putPowerCheck,
    setInject409(flag) { injectNext409OnStep32 = flag; },
    setInjectPowerCheck409(flag) { injectNextPowerCheck409 = flag; },
    editRoute(body) {
      const route = routes.get(Number(body.route));
      assert.ok(route);
      if (Number(body.version) !== route.edit_version) {
        return { status: 409, body: { error: "ROUTE_VERSION_CONFLICT" } };
      }
      if (injectNext409OnStep32 && Number(body.step) === 32 && body.action === "order_items") {
        injectNext409OnStep32 = false;
        route.edit_version += 1;
        return { status: 409, body: { error: "ROUTE_VERSION_CONFLICT" } };
      }
      const step = body.step != null ? route.steps.find(s => s.id === Number(body.step)) : null;

      if (body.action === "function_plan") {
        const nextRecId = nextRecipeId++;
        const plan = structuredClone(body.plan);
        step.recipe_version_id = nextRecId;
        step.recipe = {
          ...step.recipe,
          id: nextRecId,
          revision: (step.recipe?.revision ?? 0) + 1,
          commands: toRecipeCommands(plan.commands ?? [], plan.protocol ?? ""),
          parameters: { ...(step.recipe?.parameters ?? {}), rule_type: plan.protocol, function_plan: plan },
        };
        route.edit_version += 1;
        return { status: 200, body: { id: route.id, step: step.id, recipe_id: nextRecId, edit_version: route.edit_version } };
      }
      if (body.action === "copy_test_item") {
        if (Number(body.recipe_version_id) !== step.recipe_version_id) {
          return { status: 409, body: { error: "STEP_RECIPE_CONFLICT" } };
        }
        const src = step.recipe.items.find(i => i.code === body.source_code);
        assert.ok(src);
        const nextRecId = nextRecipeId++;
        const clonedItems = step.recipe.items.map(i => ({ ...structuredClone(i), id: nextItemId++, points: i.points.map(p => ({ ...structuredClone(p), id: nextPointId++ })) }));
        clonedItems.push({
          ...structuredClone(src),
          id: nextItemId++,
          position: clonedItems.length + 1,
          code: body.code,
          label: body.label,
          points: src.points.map(p => ({ ...structuredClone(p), id: nextPointId++ })),
        });
        step.recipe_version_id = nextRecId;
        step.recipe = { ...step.recipe, id: nextRecId, revision: step.recipe.revision + 1, items: clonedItems };
        route.edit_version += 1;
        return { status: 200, body: { id: route.id, step: step.id, recipe_id: nextRecId, edit_version: route.edit_version } };
      }
      if (body.action === "order_items") {
        if (Number(body.recipe_version_id) !== step.recipe_version_id) {
          return { status: 409, body: { error: "STEP_RECIPE_CONFLICT" } };
        }
        const check = validateItemOrderDraft(body.item_codes, step.recipe.items, step.recipe.commands);
        if (!check.ok) return { status: 422, body: { error: check.code } };
        const byCode = new Map(step.recipe.items.map(i => [i.code, i]));
        const nextRecId = nextRecipeId++;
        const reordered = body.item_codes.map((code, idx) => ({
          ...structuredClone(byCode.get(code)),
          id: nextItemId++,
          position: idx + 1,
        }));
        step.recipe_version_id = nextRecId;
        step.recipe = { ...step.recipe, id: nextRecId, revision: step.recipe.revision + 1, items: reordered };
        route.edit_version += 1;
        return { status: 200, body: { id: route.id, step: step.id, recipe_id: nextRecId, edit_version: route.edit_version } };
      }
      if (body.action === "point") {
        const nextRecId = nextRecipeId++;
        const items = structuredClone(step.recipe.items);
        const item = items.find(i => i.code === body.item);
        const pt = item.points.find(p => p.point_code === body.point);
        pt.lower_limit = body.lower != null ? Number(body.lower) : null;
        pt.upper_limit = body.upper != null ? Number(body.upper) : null;
        pt.sample_count = Number(body.samples);
        step.recipe_version_id = nextRecId;
        step.recipe = { ...step.recipe, id: nextRecId, revision: step.recipe.revision + 1, items };
        route.edit_version += 1;
        return { status: 200, body: { id: route.id, step: step.id, recipe_id: nextRecId, edit_version: route.edit_version } };
      }
      if (body.action === "bind") {
        const st = stationOptions.stations.find(s => s.id === Number(body.station));
        const prof = stationOptions.profiles.find(p => p.id === Number(body.profile));
        step.stations.push({ code: st.code, active: true, binding_active: true, station_active: true, station_id: st.id, operation_profile_id: prof.id, profile_code: prof.code, profile_status: "Released" });
        route.edit_version += 1;
        return { status: 200, body: { id: route.id, edit_version: route.edit_version } };
      }
      if (body.action === "release") {
        route.status = "Released";
        model.routes[0].status = "Released";
        route.edit_version += 1;
        return { status: 200, body: { id: route.id, edit_version: route.edit_version } };
      }
      return { status: 200, body: { id: route.id, edit_version: route.edit_version } };
    },
  };
}

function mime(path) {
  if (path.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (path.endsWith(".css")) return "text/css; charset=utf-8";
  if (path.endsWith(".svg")) return "image/svg+xml";
  return "text/html; charset=utf-8";
}

function createWoRenderFixture() {
  const state=createCorrectedFixtureState();
  const route=state.routes.get(20), original=route.steps[0];
  route.steps=['valid','invalid-with-plan','invalid-without-plan','empty','invalid-name-only','valid-name-only','direct-without-recipe','direct-power-check'].map((name,i)=>{
    const s=structuredClone(original);s.name=name;s.id+=i;s.position=i+1;
    if(i===1||i===2||i===4)s.recipe.commands='unavailable';
    if(i===2)delete s.recipe.parameters.function_plan;
    if(i===3)s.recipe.commands=[];
    if(i===4||i===5)s.recipe.parameters.function_plan={name:'Incomplete plan'};
    if(i>=6){s.flow_control=2;s.recipe=null;s.recipe_version_id=null;}
    if(i===7)s.step_settings.function_software='powerchecksoftware';
    return s;
  });
  return state;
}

async function startServer(state) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const json = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(data));
    };
    if (url.pathname.startsWith("/api/v1/")) {
      let body = null;
      if (req.method === "POST" || req.method === "PUT") {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
        if (req.method === "POST") state.posts.push({ path: url.pathname, body, idempotencyKey: req.headers["idempotency-key"] });
        if (req.method === "PUT") state.puts.push({ path: url.pathname, body, idempotencyKey: req.headers["idempotency-key"] });
      }
      const p = url.pathname.slice("/api/v1/".length);
      if (p === "session/permissions") return json(200, ["engineering.read", "engineering.create", "engineering.edit", "engineering.release", "engineering.delete", "planning.read"]);
      if (p === "database-status") return json(200, { connected: true });
      if (p === "engineering/station-options") return json(200, state.stationOptions);
      if (p === "engineering/meters/10") return json(200, state.model);
      if (p === "engineering/meter-specification") return json(200, state.model);
      if (p === "engineering/routes/edit" && req.method === "POST") {
        const resObj = state.editRoute(body);
        return json(resObj.status, resObj.body);
      }
      if (p.startsWith("engineering/routes/")) {
        const route = state.routes.get(Number(p.split("/")[2]));
        return route ? json(200, route) : json(404, { error: "Not found" });
      }
      const pcMatch = p.match(/^planning\/work-orders\/([^/]+)\/steps\/(\d+)\/power-check$/);
      if (pcMatch) {
        const woId = decodeURIComponent(pcMatch[1]);
        const stepId = Number(pcMatch[2]);
        if (req.method === "GET") {
          const revParam = url.searchParams.get("revision");
          const wanted = revParam !== null ? Number(revParam) : null;
          const resObj = state.getPowerCheck(woId, stepId, wanted);
          return json(resObj.status, resObj.body);
        }
        if (req.method === "PUT") {
          const resObj = state.putPowerCheck(woId, stepId, body, req.headers["idempotency-key"]);
          return json(resObj.status, resObj.body);
        }
      }
      if (p.startsWith("planning/work-orders/")) {
        const woId = decodeURIComponent(p.slice("planning/work-orders/".length));
        const wo = state.workOrders.get(woId);
        return wo ? json(200, wo) : json(404, { error: "Not found" });
      }
      if (p === "registers/models") {
        return json(200, { total: 1, headers: ["Kode", "Nama", "Revisi", "Status"], items: [{ id: "10", cells: [state.model.code, state.model.name, 1, "Released"] }] });
      }
      if (p === "registers/units") return json(200, { total: 0, headers: ["Barcode"], items: [] });
      return json(200, { total: 0, headers: ["Data"], items: [] });
    }
    const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
    const data = await readFile(new URL(rel, assets));
    res.writeHead(200, { "Content-Type": mime(rel) });
    res.end(data);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

test('WO route handles malformed commands and denies direct entry without a recipe', async () => {
  const state=createWoRenderFixture(), {server,baseUrl}=await startServer(state);
  let browser;
  try {
    browser=await chromium.launch(); const page=await browser.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>localStorage.setItem('mes.language','en'));
    await page.goto(`${baseUrl}/#engineering/work-orders/technics?wo=WO-SAVED-REV20&id=wo-saved-20`);
    const rows=page.locator('.eng-route-saved .table-scroll > table > tbody > tr');
    await rows.nth(7).waitFor();
    for(const [i,status,count] of [[0,null,2],[1,'INVALID_COMMAND',0],[2,'INVALID_COMMAND',0],[3,'NO_COMMANDS',0],[4,'INVALID_COMMAND',0],[5,null,2],[6,'DIRECT_ENTRY_AUTH_REQUIRED',0],[7,'DIRECT_ENTRY_AUTH_REQUIRED',0]]) {
      const row=rows.nth(i), panel=row.locator('details.eng-order-sim-details');
      const detail=row.getByRole('button',{name:'View Function Plan details'});
      if(i===1||i===5){
        await detail.click();const dialog=page.locator('dialog[open]');await dialog.waitFor();
        await dialog.getByRole('button',{name:'Parameter List',exact:true}).click();
        await dialog.getByRole('cell',{name:'C3B0',exact:true}).first().waitFor();await page.keyboard.press('Escape');
      }
      if(i===2||i===4)assert.equal(await detail.count(),0);
      await panel.locator('> summary').click();await panel.getByRole('button',{name:'Run sequence preview'}).click();
      if(status){
        await panel.getByRole('alert').getByText(new RegExp(status)).waitFor();
        assert.equal(await panel.locator('.eng-sim-notice').count(),0);
      }else await panel.locator('.eng-sim-notice').waitFor();
      assert.equal(await panel.locator('table tbody tr').count(),count);
    }
    assert.equal(await rows.nth(7).locator('.eng-order-power-check').count(),1);
    assert.deepEqual(errors,[]);assert.equal(state.puts.length+state.posts.length,0);
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
});

test("e2e UI-01..UI-06: direct entry without protocol wizard, copy/order/save before bench binding, HXE118 vs HXE310 vs unknown config vs alternate process, sequence preview (no PASS), and saved-revision WO readback (1440px & 375px)", async () => {
  const state = createCorrectedFixtureState();
  const { server, baseUrl } = await startServer(state);
  const browser = await chromium.launch({ headless: true });

  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => localStorage.setItem("mes.language", "id"));
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const pageErrors = [];
    page.on("pageerror", err => pageErrors.push(err.message));

    // UI-01: Direct entry on #engineering has NO numbered PIMS wizard and NO global protocol dropdown
    await page.goto(`${baseUrl}/#engineering`, { waitUntil: "networkidle" });
    assert.equal(await page.getByText(/Alur PIMS: 1\./).count(), 0, "must not display numbered PIMS wizard");
    assert.equal(await page.getByLabel(/1\. Pilih Protokol/).count(), 0, "must not display global protocol picker");
    assert.equal(state.posts.length, 0, "initial navigation must send 0 POST");

    // Direct entry to model/route WITHOUT ?protocol= in URL and WITHOUT any physical bench bound
    await page.goto(`${baseUrl}/#product-model/technics?revision=10&plan=20`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "PRC-09 · FCT (FunctionTest)" }).waitFor();
    assert.equal(page.url().includes("protocol="), false, "URL must not require or inject protocol parameter");

    // Verify non-numbered semantic breadcrumb
    const breadcrumb = page.locator('nav[aria-label="Jejak navigasi Engineering"] ol');
    assert.equal(await breadcrumb.locator("li a").count(), 4);
    assert.equal(await breadcrumb.locator('a[aria-current="page"]').textContent(), "RT-HXE118 · Revisi 1");

    // UI-02: FCT step with explicit Check command — author/reorder BEFORE bench binding, validate invalid row (0 POST), save & verify fresh GET
    await page.getByRole("button", { name: "Ubah Function Plan" }).click();
    await page.getByRole("button", { name: "Parameter List", exact: true }).click();
    const postsBeforeFctEdit = state.posts.length;
    await page.getByRole("button", { name: "Ubah 2" }).click();
    await page.getByRole("button", { name: "Naikkan baris 2" }).click();
    assert.equal(state.posts.length, postsBeforeFctEdit, "local reorder must send 0 POST");
    const fctOrderBeforeSave = await page.locator(".fun-editor table tbody tr td:nth-child(5)").allTextContents();
    assert.deepEqual(fctOrderBeforeSave, ["CAB0", "C3B0"]);

    // Add an invalid row (missing Execution Way) -> Save blocked with 0 POST, then remove & save cleanly
    await page.getByRole("button", { name: "Tambah perintah" }).click();
    await page.getByLabel("Command ID", { exact: true }).fill("INVALID-NO-WAY");
    await page.getByRole("button", { name: "Simpan Function Plan" }).click();
    await page.locator('.eng-fp-editor [role="alert"]').waitFor();
    assert.equal(state.posts.length, postsBeforeFctEdit, "invalid command save must send 0 POST");
    await page.getByRole("button", { name: "Keluarkan baris dari draf" }).click();
    await page.getByRole("button", { name: "Simpan Function Plan" }).click();
    await page.getByText("Function Plan tersimpan.").waitFor();
    const fctRecipeAfterSave = state.routes.get(20).steps[0].recipe_version_id;
    assert.ok(fctRecipeAfterSave > 401, "FCT save must produce a new recipe revision");
    assert.equal(state.routes.get(20).steps[0].stations.length, 0, "FCT was saved BEFORE any physical bench was bound");

    // UI-03: Error Check evaluator step — copy_test_item + order_items BEFORE bench binding + 409 recovery + reversed bounds validation
    await page.locator('nav[aria-label="Urutan proses"]').getByRole("button", { name: /Error Check \(Evaluator\)/ }).click();
    await page.getByRole("heading", { name: "PRC-15 · Error Check (Evaluator)" }).waitFor();
    await page.getByText(/Item uji evaluator tersimpan terpisah dari tab Row Parameter List/).waitFor();
    await page.getByText("NUMERIC_BOUND v1").waitFor();

    await page.locator("details.eng-item-copy summary").click();
    await page.getByLabel("Kode item baru").fill("CHECK-B");
    await page.getByLabel("Label item baru").fill("Pengukuran kedua");
    await page.getByRole("button", { name: "Simpan salinan item" }).click();
    await page.getByRole("group", { name: "CHECK-B · Pengukuran kedua" }).waitFor();
    assert.equal(state.posts.at(-1).body.action, "copy_test_item");

    const checkBFieldset = page.getByRole("group", { name: "CHECK-B · Pengukuran kedua" });
    const postsBeforeBadPoint = state.posts.length;
    await checkBFieldset.getByLabel("Batas bawah").fill("2");
    await checkBFieldset.getByLabel("Batas atas").fill("0.5");
    await checkBFieldset.getByRole("button", { name: "Simpan titik uji" }).click();
    await checkBFieldset.getByText("Batas atas harus lebih besar atau sama dengan batas bawah.").waitFor();
    assert.equal(state.posts.length, postsBeforeBadPoint, "reversed bounds must send 0 POST");
    await checkBFieldset.getByLabel("Batas bawah").fill("-0.5");
    await checkBFieldset.getByRole("button", { name: "Simpan titik uji" }).click();
    await page.getByText("Dokumen tersimpan.").waitFor();

    await page.getByRole("button", { name: "Naikkan item uji CHECK-B" }).click();
    state.setInject409(true);
    await page.getByRole("button", { name: "Simpan urutan item uji" }).click();
    await page.getByText(/Rute berubah ke versi/).waitFor();
    await page.getByRole("button", { name: "Simpan urutan item uji" }).click();
    await page.getByText("Dokumen tersimpan.").waitFor();
    assert.equal(state.posts.at(-1).body.action, "order_items");
    assert.deepEqual(state.posts.at(-1).body.item_codes, ["CHECK-B", "ACTIVE_ERROR"]);
    const errRecipeAfterSave = state.routes.get(20).steps[1].recipe_version_id;
    assert.equal(state.routes.get(20).steps[1].stations.length, 0, "Error Check items copied & reordered BEFORE any bench binding");

    // UI-04: Calibration parent-child step
    await page.locator('nav[aria-label="Urutan proses"]').getByRole("button", { name: /Calibration \(Parent-Child\)/ }).click();
    await page.getByRole("heading", { name: "PRC-10 · Calibration (Parent-Child)" }).waitFor();
    const postsBeforeForbiddenCal = state.posts.length;
    await page.getByRole("button", { name: "Naikkan item uji QA-REFERENCE" }).click();
    await page.getByText("Item turunan tidak dapat ditempatkan sebelum item induknya.").waitFor();
    assert.equal(await page.getByRole("button", { name: "Simpan urutan item uji" }).isDisabled(), true);
    assert.equal(state.posts.length, postsBeforeForbiddenCal, "forbidden child-before-parent order must send 0 POST");
    await page.getByRole("button", { name: "Batal ubah urutan" }).click();
    assert.equal(state.routes.get(20).steps[0].recipe_version_id, fctRecipeAfterSave, "FCT revision untouched");
    assert.equal(state.routes.get(20).steps[1].recipe_version_id, errRecipeAfterSave, "Error Check revision untouched");

    // Reload preserves selected step (?step=33)
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "PRC-10 · Calibration (Parent-Child)" }).waitFor();

    // Bind physical benches AFTER authoring
    for (const [stepName, stationId, profileId] of [
      [/FCT \(FunctionTest\)/, "501", "601"],
      [/Error Check \(Evaluator\)/, "502", "602"],
      [/Calibration \(Parent-Child\)/, "502", "602"],
    ]) {
      await page.locator('nav[aria-label="Urutan proses"]').getByRole("button", { name: stepName }).click();
      await page.locator(".eng-station-panel details summary").click();
      await page.getByLabel("Station aktif").selectOption(stationId);
      await page.getByLabel("Profil operasi rilis").selectOption(profileId);
      await page.getByRole("button", { name: "Simpan ikatan station" }).click();
      await page.getByText("Dokumen tersimpan.").waitFor();
    }

    // Release the edited route 20
    await page.getByRole("button", { name: "Rilis revisi rute" }).click();
    await page.getByRole("button", { name: "Konfirmasi rilis" }).click();
    await page.getByText("Revisi rute telah dirilis.").waitFor();

    // UI-05 & UI-06: Open WO pinned to THIS EXACT SAVED & RELEASED route 20 (0 POST/PUT)
    const postsBeforeWo = state.posts.length;
    await page.goto(`${baseUrl}/#engineering/work-orders/technics?wo=WO-SAVED-REV20&id=wo-saved-20`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "WO-SAVED-REV20" }).waitFor();
    const woRows = page.locator(".eng-route-saved .table-scroll > table > tbody > tr");
    await woRows.nth(6).waitFor();
    assert.equal(await woRows.count(), 7);

    // Row 0: HXE118-KP FCT (FunctionTest) — shows exact saved recipe revision ID & reordered commands; sequence preview NEVER says PASS!
    const fctWoRow = woRows.nth(0);
    await fctWoRow.getByText(`#${fctRecipeAfterSave}`).waitFor();
    await fctWoRow.locator(".eng-order-config-badge").getByText("Plugin FunctionTest / BatchCommu (Daftar Perintah)").waitFor();
    await fctWoRow.locator("details.eng-order-sim-details summary").click();
    await fctWoRow.getByRole("button", { name: "Jalankan pratinjau urutan" }).click();
    await fctWoRow.getByText(/Pratinjau urutan lokal selesai \(tanpa evaluator\)/).waitFor();
    const replayedCmds = await fctWoRow.locator(".eng-order-sim-details table tbody tr td:nth-child(3)").allTextContents();
    assert.deepEqual(replayedCmds, ["CAB0", "C3B0"]);
    const previewStatuses = await fctWoRow.locator(".eng-order-sim-details table tbody tr td:nth-child(6)").allTextContents();
    assert.deepEqual(previewStatuses, ["Pratinjau urutan", "Pratinjau urutan"], "local sequence preview must never claim PASS verdict");

    // Row 1: Saved Error Check — shows exact saved recipe revision ID & reordered CHECK-B before ACTIVE_ERROR
    const errWoRow = woRows.nth(1);
    await errWoRow.getByText(`#${errRecipeAfterSave}`).waitFor();
    await errWoRow.locator("details.eng-order-recipe-details summary").first().click();
    const errItemTexts = await errWoRow.locator(".eng-order-recipe-list > li > strong").allTextContents();
    assert.deepEqual(errItemTexts, ["CHECK-B", "ACTIVE_ERROR"]);

    // Row 3: Alternate process PRC-ALT using same FunctionTest command recipe -> sequence preview works identically!
    const altWoRow = woRows.nth(3);
    await altWoRow.locator(".eng-order-config-badge").getByText("Plugin FunctionTest / BatchCommu (Daftar Perintah)").waitFor();
    await altWoRow.locator("details.eng-order-sim-details summary").click();
    await altWoRow.getByRole("button", { name: "Jalankan pratinjau urutan" }).click();
    await altWoRow.getByText(/Pratinjau urutan lokal selesai \(tanpa evaluator\)/).waitFor();

    // Row 4: HXE310 FCT with ModelTestSetting config -> distinct display badge & refuses FunctionTest command replay!
    const mtWoRow = woRows.nth(4);
    await mtWoRow.locator(".eng-order-config-badge").getByText("Plugin ModelTestSetting (Model Test / Frame)").waitFor();
    await mtWoRow.locator("details.eng-order-sim-details summary").click();
    await mtWoRow.getByRole("button", { name: "Jalankan pratinjau urutan" }).click();
    await mtWoRow.getByText(/UNSUPPORTED_SCHEMA_EXECUTION/).waitFor();
    await mtWoRow.getByText(/ModelTestSetting/).first().waitFor();

    // Row 5: Unknown plugin CustomVendorTool on PRC-09-UNK -> does NOT guess, refuses with UNSUPPORTED_CONFIGURATION!
    const unkWoRow = woRows.nth(5);
    await unkWoRow.locator(".eng-order-config-badge").getByText("Konfigurasi tidak dikenal / belum ditentukan").waitFor();
    await unkWoRow.locator("details.eng-order-sim-details summary").click();
    await unkWoRow.getByRole("button", { name: "Jalankan pratinjau urutan" }).click();
    await unkWoRow.getByText(/UNSUPPORTED_CONFIGURATION/).waitFor();
    assert.equal(await unkWoRow.locator(".eng-order-sim-details table tbody tr").count(), 0, "unknown config must render 0 events");

    // Row 6: Valid FunctionTest config on Control 2 (Direct entry) -> aligns with server DIRECT_ENTRY_AUTH_REQUIRED (does NOT replay commands, strictly 0 events!)
    const c2WoRow = woRows.nth(6);
    await c2WoRow.locator(".eng-order-config-badge").getByText("Plugin FunctionTest / BatchCommu (Daftar Perintah)").waitFor();
    await c2WoRow.getByText("2 · Masuk langsung").waitFor();
    await c2WoRow.locator("details.eng-order-sim-details summary").click();
    await c2WoRow.getByRole("button", { name: "Jalankan pratinjau urutan" }).click();
    await c2WoRow.getByText(/Pratinjau ditolak \(fail-closed\) — 0 perintah dijalankan/).waitFor();
    await c2WoRow.getByText(/DIRECT_ENTRY_AUTH_REQUIRED/).waitFor();
    assert.equal(await c2WoRow.locator(".eng-order-sim-details table tbody tr").count(), 0, "Control 2 without server auth must emit 0 preview event rows");
    assert.equal(await c2WoRow.locator(".eng-order-sim-details .eng-cmd-scroll").count(), 0, "Control 2 without server auth must not render command trace table");

    // Historical comparison route (powerchecksoftware) refuses command replay with POWER_CHECK_PER_WO AND NEVER renders WO Power Check editor!
    await page.getByLabel("Rute pembanding dari revisi model ini").selectOption("19");
    const cmpRow = page.locator(".eng-route-compare .table-scroll > table > tbody > tr").first();
    await cmpRow.waitFor();
    assert.equal(await cmpRow.locator("details.eng-order-power-check").count(), 0, "comparison route must never mount WO Power Check editor");
    await cmpRow.locator("details.eng-order-sim-details summary").click();
    await cmpRow.getByRole("button", { name: "Jalankan pratinjau urutan" }).click();
    await cmpRow.getByText(/POWER_CHECK_PER_WO/).waitFor();

    assert.equal(state.posts.length, postsBeforeWo, "WO review, comparison, and local sequence preview must send 0 POST");
    assert.equal(state.puts.length, 0, "WO review & comparison must send 0 PUT");

    // Mobile 375px zero horizontal overflow + zero pageerror
    await page.setViewportSize({ width: 375, height: 812 });
    const woOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(woOverflow <= 1, `WO route 375px overflow: ${woOverflow}`);
    await page.goto(`${baseUrl}/#product-model/technics?revision=10&plan=20`, { waitUntil: "networkidle" });
    const routeOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(routeOverflow <= 1, `Route workbench 375px overflow: ${routeOverflow}`);

    assert.deepEqual(pageErrors, [], `unexpected pageerrors: ${pageErrors.join("; ")}`);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test("e2e 0052 Power Check per WO: create/validate/reorder/save, historical revision readback, 409 conflict preservation, two-WO isolation & explicit copy, locked WO, and 375px mobile", async () => {
  const state = createCorrectedFixtureState();
  const { server, baseUrl } = await startServer(state);
  const browser = await chromium.launch({ headless: true });

  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => localStorage.setItem("mes.language", "id"));
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const pageErrors = [];
    page.on("pageerror", err => pageErrors.push(err.message));

    // 1. Open WO-PWR-A (Released, pinned to route 19 with step 191 powerchecksoftware + step 192 FunctionTest)
    await page.goto(`${baseUrl}/#engineering/work-orders/technics?wo=WO-PWR-A&id=wo-pwr-a`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "WO-PWR-A" }).waitFor();
    const rowsA = page.locator(".eng-route-saved .table-scroll > table > tbody > tr");
    await rowsA.nth(1).waitFor();

    // Only powerchecksoftware step (row 0) renders Power Check editor; FunctionTest step (row 1) does NOT!
    assert.equal(await rowsA.nth(0).locator("details.eng-order-power-check").count(), 1);
    assert.equal(await rowsA.nth(1).locator("details.eng-order-power-check").count(), 0);

    const pcA = rowsA.nth(0).locator("details.eng-order-power-check");
    await pcA.locator("> summary").click();
    await pcA.getByText("Belum ada baris Power Check pada WO ini.").waitFor();
    assert.equal(state.puts.length, 0, "opening editor must send 0 PUT");

    // Add Row 1: RUNINDEX 20, POINTNAME "QA A", POWERFACTOR "0.50L", ACURRERR="1" with reversed limits first (blocked -> 0 PUT!)
    await pcA.getByRole("button", { name: "Tambah baris Power Check" }).click();
    await pcA.getByLabel("RUNINDEX *").fill("20");
    const pointName = pcA.getByLabel("POINTNAME", { exact: true });
    const unicodeName = String.fromCodePoint(0x1f600).repeat(300);
    await pointName.focus();
    await page.keyboard.insertText(unicodeName);
    assert.equal(await pointName.inputValue(), unicodeName, "input preserves all Unicode code points");
    await pcA.getByLabel("POWERFACTOR", { exact: true }).fill("0.50L");
    await pcA.getByLabel("ACURRERR", { exact: true }).selectOption("1");
    await pcA.getByLabel("ACURRERRUP", { exact: true }).fill("-0.015000000000000001");
    await pcA.getByLabel("ACURRERRDOWN", { exact: true }).fill("-0.0150");
    await pcA.getByRole("button", { name: "Simpan Power Check" }).click();
    await page.locator(":focus").filter({ hasText: /Batas atas kanal ACURRERR/ }).waitFor();
    const upperLimit = pcA.getByLabel("ACURRERRUP", { exact: true });
    assert.equal(await upperLimit.getAttribute("aria-invalid"), "true");
    assert.match(
      await upperLimit.evaluate(input => document.getElementById(input.getAttribute("aria-describedby"))?.textContent),
      /Batas atas kanal ACURRERR/,
    );
    assert.equal(state.puts.length, 0, "invalid channel bounds must block PUT");

    // Fix ACURRERRUP -> "0.0250" and add Row 2: RUNINDEX 5, POINTNAME "QA awal", PULSECONSTANT "0000" (leading zeros!)
    await pcA.getByLabel("ACURRERRUP", { exact: true }).fill("0.0250");
    await pcA.getByRole("button", { name: "Tambah baris Power Check" }).click();
    await pcA.getByLabel("RUNINDEX *").fill("5");
    await pcA.getByLabel("POINTNAME", { exact: true }).fill("QA awal");
    await pcA.getByLabel("PULSECONSTANT", { exact: true }).fill("0000");

    // Explicit Save -> 1 PUT -> readback sorted numerically (5, 20), revision 1, leading zero preserved
    await pcA.getByRole("button", { name: "Simpan Power Check" }).click();
    await pcA.getByText(/Daftar Power Check WO WO-PWR-A tersimpan \(revisi 1, 2 baris\)/).waitFor();
    assert.equal(state.puts.length, 1);
    assert.equal(state.puts[0].body.expected_revision, 0);
    const savedRunIndices = await pcA.locator("table tbody tr th").allTextContents();
    assert.deepEqual(savedRunIndices.map(s => s.trim()), ["5", "20"]);
    assert.equal(state.powerCheckHistory.get("wo-pwr-a")[0].rows[0].fields.PULSECONSTANT, "0000");
    assert.equal(state.powerCheckHistory.get("wo-pwr-a")[0].rows[1].fields.POINTNAME, unicodeName);

    // Reorder row 2 up -> explicit Save -> revision 2
    await pcA.getByRole("button", { name: "Naikkan baris Power Check 2" }).click();
    await pcA.getByRole("button", { name: "Simpan Power Check" }).click();
    await pcA.getByText(/Daftar Power Check WO WO-PWR-A tersimpan \(revisi 2, 2 baris\)/).waitFor();
    assert.equal(state.puts.length, 2);

    // Historical revision readback (?revision=1)
    await pcA.getByLabel("Baca revisi historis").selectOption("1");
    await pcA.getByText(/Tinjauan revisi historis 1 \(2 baris · hanya baca\)/).waitFor();
    await pcA.getByText(/PULSECONSTANT=0000/).waitFor();
    assert.equal(state.puts.length, 2, "reading historical revision must send 0 PUT");

    // 409 POWER_CHECK_REVISION_CONFLICT -> preserves local draft & sends 0 auto-retry!
    await pcA.getByRole("button", { name: "Tambah baris Power Check" }).click();
    await pcA.getByLabel("POINTNAME", { exact: true }).fill("Draft Konflik Lokal");
    state.setInjectPowerCheck409(true);
    await pcA.getByRole("button", { name: "Simpan Power Check" }).click();
    await pcA.getByText(/Konflik revisi terdeteksi/).waitFor();
    assert.equal(state.puts.length, 3, "409 conflict must NEVER auto-retry PUT");
    assert.equal(await pcA.getByLabel("POINTNAME", { exact: true }).inputValue(), "Draft Konflik Lokal", "local draft must stay intact after 409");
    const route = page.locator(".eng-route-saved");
    await route.getByRole("button", { name: "Filter kolom" }).click();
    await route.getByLabel("Nilai mengandung").fill("no-matching-process");
    await pcA.waitFor({ state: "detached" });
    await route.getByRole("button", { name: "Hapus filter kolom" }).click();
    await pcA.locator("> summary").click();
    await pcA.getByText("Draft Konflik Lokal", { exact: true }).waitFor();
    await pcA.getByText(/Konflik revisi terdeteksi/).waitFor();

    const reload = pcA.getByRole("button", { name: "Muat ulang revisi terbaru" });
    const discardPrompt = page.waitForEvent("dialog").then(async dialog => {
      assert.match(dialog.message(), /Buang draf Power Check/);
      await dialog.dismiss();
    });
    await Promise.all([discardPrompt, reload.click()]);
    await pcA.getByText("Draft Konflik Lokal", { exact: true }).waitFor();
    assert.equal(state.puts.length, 3, "filter and canceled reload preserve the unsaved draft without PUT");

    page.once("dialog", dialog => void dialog.accept());
    await reload.click();
    await pcA.getByText("Server Concurrent").waitFor();
    assert.equal(await pcA.getByText("Draft Konflik Lokal", { exact: true }).count(), 0);

    // 2. Open WO-PWR-B (Draft, pinned to EXACT SAME route 19 & recipe 199) -> isolated at revision 0!
    await page.goto(`${baseUrl}/#engineering/work-orders/technics?wo=WO-PWR-B&id=wo-pwr-b`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "WO-PWR-B" }).waitFor();
    const pcB = page.locator(".eng-route-saved details.eng-order-power-check").first();
    await pcB.locator("> summary").click();
    await pcB.getByText("Belum ada baris Power Check pada WO ini.").waitFor();
    assert.equal(state.puts.length, 3, "WO-PWR-B starts isolated with 0 PUT");

    // Copy explicitly from WO-PWR-A step 191 revision 1 -> loads into local draft (0 PUT) -> explicit Save writes WO-PWR-B rev 1
    await pcB.locator("details.eng-power-check-copy summary").click();
    await pcB.getByLabel("UUID WO sumber").fill("wo-pwr-a");
    await pcB.getByLabel("ID langkah sumber").fill("191");
    await pcB.getByLabel("Revisi sumber").fill("1");
    await pcB.getByRole("button", { name: "Muat ke draf lokal" }).click();
    await pcB.getByText(/Memuat 2 baris dari WO sumber revisi 1 ke draf lokal/).waitFor();
    assert.equal(state.puts.length, 3, "copying source revision into draft must send 0 PUT");

    await pcB.getByRole("button", { name: "Simpan Power Check" }).click();
    await pcB.getByText(/Daftar Power Check WO WO-PWR-B tersimpan \(revisi 1, 2 baris\)/).waitFor();
    assert.equal(state.puts.length, 4);
    assert.equal(state.puts[3].path, "/api/v1/planning/work-orders/wo-pwr-b/steps/191/power-check");
    assert.equal(state.puts[3].body.expected_revision, 0);
    // Verify WO-PWR-A was untouched by WO-PWR-B write
    assert.equal(state.powerCheckHistory.get("wo-pwr-a").length, 3);

    // 3. Mobile 375px check with Power Check editor open
    await page.setViewportSize({ width: 375, height: 812 });
    const pcOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(pcOverflow <= 1, `WO Power Check 375px overflow: ${pcOverflow}`);

    // 4. Locked WO (InProduction) -> read-only notice & no Save button
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${baseUrl}/#engineering/work-orders/technics?wo=WO-PWR-LOCKED&id=wo-pwr-locked`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "WO-PWR-LOCKED" }).waitFor();
    const pcLocked = page.locator(".eng-route-saved details.eng-order-power-check").first();
    await pcLocked.locator("> summary").click();
    await pcLocked.getByText(/Status WO saat ini \(InProduction\) mengunci daftar Power Check/).waitFor();
    assert.equal(await pcLocked.getByRole("button", { name: "Simpan Power Check" }).count(), 0);

    assert.deepEqual(pageErrors, [], `unexpected pageerrors: ${pageErrors.join("; ")}`);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
