import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { buildReviewedCopiesPayload, cloneCopyProvenance, clonePlanLine, copyFunctionPlanToDraft, crossProtocolSourceProtocol, executionProfileEntries, explicitCommandItem, fromRecipeCommands, hasCrossProtocolCopy, inspectRouteCopiedSteps, planCrossProtocolWarning, readableRecipeCommands, recipeItemIdentity, recipeToFunctionPlan, simulateCommandSequence, sortPlanCommands, storedFunctionPlan, toRecipeCommands, updatePlanProtocol, validateOfficialFunctionPlan, validatePlanCommands } from "../apps/portal/src/parameters/commandSequence.ts";
import { resolveStepCapabilities, runInertStationSimulation } from "../apps/portal/src/parameters/stationSchemas.ts";

const protocol = "370001";
const cases = JSON.parse(readFileSync(new URL("./fixtures/engineering-replay-protocol.json", import.meta.url)));
for (const {plan, rule, count, name, position, patch, command_patch, structural, status} of cases) {
  test(`WO plan ${plan}: ${name}`, () => {
    const commands = Array.from({length:count}, (_, i) => ({
      position:i+1, command_code:"fixture",
      request_template:{row_id:`row-${i+1}`, execution_way:"Run", protocol:rule, write_data:"",
        ...(i+1 === position ? patch : {})},
    }));
    if (command_patch && position > 0) Object.assign(commands[position - 1], command_patch);
    const dispatched = [];
    const result = simulateCommandSequence(fromRecipeCommands(commands), {
      name:"fixture", supportsProtocol: value => value === rule,
      execute: row => { dispatched.push(row.rowId); return {ok:true}; },
    }, rule);
    const accepted = status === "COMPLETED";
    assert.equal(result.status,status);
    if (!structural) assert.equal(result.rejectedRowId,accepted ? undefined : `row-${position}`);
    assert.deepEqual(dispatched,accepted ? commands.map(c=>c.request_template.row_id) : []);
    assert.equal(result.events.length,dispatched.length);
  });
}

test("draft groups, indices and row IDs sort numerically; frozen MES positions win on replay", () => {
  const rows = [["2","1","1"],["100","0","50"],["20","0","50"]].map(([id,group,order]) => ({
    id, values:{CMDGROUP:group,"Execution Order":order,"Command ID":"repeated","Execution Way":"Read","Write Data":"00071"},
  }));
  assert.equal(validatePlanCommands(rows),undefined);
  const recipe = toRecipeCommands(rows,protocol);
  assert.deepEqual(recipe.map(c=>[c.position,c.request_template.row_id,c.request_template.cmdgroup,c.request_template.source_order]),
    [[1,"20",0,50],[2,"100",0,50],[3,"2",1,1]]);
  assert.ok(recipe.every(c=>c.request_template.execution_way==="Read" && c.request_template.write_data==="00071"));
  recipe[0].position=4;
  assert.deepEqual(fromRecipeCommands(recipe).map(c=>c.rowId),["100","2","20"]);
  rows[0].values.CMDGROUP="-1";
  assert.equal(validatePlanCommands(rows)?.field,"CMDGROUP");
});

test("canonical SQL 0039/FE tie-break orders equal CMDGROUP/GROUPINDEX by row_id while keeping source_id & source_item_id distinct", () => {
  const rows = [
    { id: "10", source_item_id: "ITEM-10", values: { ID: "SRC-A", CMDGROUP: "0", GROUPINDEX: "50", "Command ID": "A", "Execution Way": "Run" } },
    { id: "2", values: { ID: "SRC-Z", source_item_id: "ITEM-2", CMDGROUP: "0", GROUPINDEX: "50", "Command ID": "B", "Execution Way": "Run" } },
    { id: "draft-b", values: { ID: "0001", CMDGROUP: "0", GROUPINDEX: "50", "Command ID": "D", "Execution Way": "Run" } },
    { id: "draft-a", values: { ID: "9999", CMDGROUP: "0", GROUPINDEX: "50", "Command ID": "E", "Execution Way": "Run" } },
    { id: "1", values: { ID: "SRC-C", CMDGROUP: "1", GROUPINDEX: "1", "Command ID": "C", "Execution Way": "Run" } },
  ];
  const recipe = toRecipeCommands(rows, protocol);
  // Numeric row_id ("2" < "10") precedes non-numeric C-order row_id ("draft-a" < "draft-b"),
  // matching engineering.save_function_plan SQL 0039:87 while keeping source_id & source_item_id distinct.
  assert.deepEqual(
    recipe.map(c => [
      c.position,
      c.request_template.row_id,
      c.request_template.source_id,
      c.request_template.source_item_id ?? null,
      c.request_template.cmdgroup,
      c.request_template.group_index,
      c.request_template.source_order,
    ]),
    [
      [1, "2", "SRC-Z", "ITEM-2", 0, 50, 50],
      [2, "10", "SRC-A", "ITEM-10", 0, 50, 50],
      [3, "draft-a", "9999", null, 0, 50, 50],
      [4, "draft-b", "0001", null, 0, 50, 50],
      [5, "1", "SRC-C", null, 1, 1, 1],
    ],
  );
  assert.deepEqual(
    fromRecipeCommands(recipe).map(c => [c.rowId, c.sourceId, c.sourceItemId, c.groupIndex, c.sourceOrder]),
    [
      ["2", "SRC-Z", "ITEM-2", 50, 50],
      ["10", "SRC-A", "ITEM-10", 50, 50],
      ["draft-a", "9999", "", 50, 50],
      ["draft-b", "0001", "", 50, 50],
      ["1", "SRC-C", "", 1, 1],
    ],
  );
});

test("replay without an override rejects the first row when its protocol is malformed", () => {
  const commands = fromRecipeCommands([
    { position: 1, command_code: "A", request_template: { row_id: "row-1", execution_way: "Run", protocol: "370018", write_data: "" } },
    { position: 2, command_code: "B", request_template: { row_id: "row-2", execution_way: "Run", protocol, write_data: "" } },
  ]);
  const result = simulateCommandSequence(commands, {
    name: "fixture-iec-v1",
    supportsProtocol: value => value === protocol,
    execute: () => assert.fail("malformed first row must dispatch zero commands"),
  });
  assert.equal(result.status, "UNSUPPORTED_PROTOCOL");
  assert.equal(result.rejectedRowId, "row-1");
  assert.deepEqual(result.events, []);
});

test("row ID tie-break follows PostgreSQL C-order for non-BMP text while keeping source ID distinct", () => {
  const rows = [
    { id: "\u{10000}", values: { ID: "SRC-1", CMDGROUP: "0", GROUPINDEX: "50", "Command ID": "A", "Execution Way": "Run" } },
    { id: "\uE000", values: { ID: "SRC-2", CMDGROUP: "0", GROUPINDEX: "50", "Command ID": "B", "Execution Way": "Run" } },
  ];
  const ordered = toRecipeCommands(rows, protocol);
  assert.deepEqual(ordered.map(command => command.request_template.row_id), ["\uE000", "\u{10000}"]);
  assert.deepEqual(ordered.map(command => command.request_template.source_id), ["SRC-2", "SRC-1"]);
});
const adapter = {
  name: "fixture-iec-v1",
  supportsProtocol: value => value === protocol,
  execute: () => ({ ok: true }),
};

test("only draft conversion fills an absent row protocol, without modifying source rows", () => {
  const rows = [undefined, "", "370018"].map((value, index) => ({
    id:String(index), values:{"Command ID":"fixture","Execution Way":"Run",...(value===undefined ? {} : {protocol:value})},
  }));
  const before = structuredClone(rows);
  assert.deepEqual(toRecipeCommands(rows,protocol).map(c=>c.request_template.protocol),[protocol,"","370018"]);
  assert.deepEqual(rows,before);
});

test("an explicitly typed empty sequence dispatches nothing", () => {
  const result = simulateCommandSequence([], {
    ...adapter,
    execute: () => assert.fail("empty sequence dispatched a command"),
  }, protocol);
  assert.equal(result.status, "NO_COMMANDS");
  assert.deepEqual(result.events, []);
  assert.equal(simulateCommandSequence([], adapter).status, "NO_COMMANDS");
});

test("draft conversion preserves the second row's explicit rule and raw wait text", () => {
  for (const rule of ["370018", null, 370001]) {
    const values = { "Command ID": "repeat", "Execution Way": "Run", "Wait Time": " 0025 " };
    const rows = [{ id: "1", values }, { id: "2", values: { ...values, rule_type: rule } }];
    const recipe = toRecipeCommands(rows, protocol);
    assert.equal(Object.hasOwn(recipe[0].request_template, "rule_type"), false);
    assert.equal(recipe[1].request_template.rule_type, rule);
    assert.equal(recipe[1].request_template.wait_time, " 0025 ");
    assert.equal(recipe[1].request_template.wait_time_unit, null);
    const result = simulateCommandSequence(fromRecipeCommands(recipe), {
      ...adapter,
      execute: () => assert.fail("incompatible second row must block all dispatch"),
    }, protocol);
    assert.equal(result.status, "UNSUPPORTED_PROTOCOL");
    assert.equal(result.rejectedRowId, "2");
    assert.deepEqual(result.events, []);
  }
});

test("a successfully dispatched command completes the sequence", () => {
  const commands = fromRecipeCommands([{
    position: 1,
    command_code: "QA-RUN",
    request_template: { row_id: "row-1", execution_way: "Run", protocol, write_data: "" },
  }]);
  const result = simulateCommandSequence(commands, adapter, protocol);
  assert.equal(result.status, "COMPLETED");
  assert.deepEqual(result.events.map(event => [event.rowId, event.outcome]), [["row-1", "PASS"]]);
});

function recipeForModes(modes, rule = protocol) {
  return fromRecipeCommands(modes.map((mode, index) => ({
    position: index + 1, command_code: "QA-CMD",
    request_template: { row_id: String(index + 1), execution_way: mode, protocol: rule, write_data: "00042" },
  })));
}

test("a declared IEC reader uses only its read operation and records the exact observation", () => {
  const calls = [];
  const result = simulateCommandSequence(recipeForModes(["Read", "Check"]), {
    name: "fixture-iec-read-v1", supportsProtocol: value => value === protocol,
    read(row) { calls.push(["read", row.rowId]); return { ok: true, observedData: "00007" }; },
    execute(row) { calls.push(["execute", row.rowId]); return { ok: true, observedData: "00042" }; },
  }, protocol);
  assert.deepEqual(calls, [["read", "1"], ["execute", "2"]]);
  assert.equal(result.status, "COMPLETED");
  assert.deepEqual(result.events.map(e => [e.executionWay, e.observedData, e.outcome]),
    [["Read", "00007", "OBSERVED"], ["Check", "00042", "PASS"]]);
});

test("missing, empty, non-text and failed reads stop before the next command", () => {
  for (const response of [{ ok: true }, { ok: true, observedData: "" }, { ok: true, observedData: 42 },
                          { ok: false, observedData: "00042" }]) {
    const result = simulateCommandSequence(recipeForModes(["Read", "Run"]), {
      name: "fixture-iec-read-v1", supportsProtocol: () => true,
      read: () => response, execute: () => assert.fail("later command was dispatched"),
    }, protocol);
    assert.equal(result.status, "FAILED");
    assert.deepEqual(result.events.map(e => [e.rowId, e.outcome]), [["1", "FAIL"]]);
  }
});

test("Read capability needs an explicitly declared reader and every row must pass preflight", () => {
  const unexpected = () => assert.fail("preflight dispatched an adapter operation");
  for (const [rule, name, hasRead, modes] of [
    [protocol, "fixture-iec-read-v1", false, ["Run", "Read"]],
    [protocol, "fixture-iec-v1", false, ["Run", "Read"]],
    ["370018", "fixture-dlms-e-encrypted-v1", false, ["Run", "Read"]],
    ["370018", "fixture-iec-read-v1", false, ["Run", "Read"]],
    [protocol, "fixture-iec-read-v1", true, ["Read", "Chek"]],
  ]) {
    const result = simulateCommandSequence(recipeForModes(modes, rule), {
      name, supportsProtocol: () => true, execute: unexpected, ...(hasRead ? { read: unexpected } : {}),
    }, rule);
    assert.equal(result.status, "INVALID_EXECUTION_WAY");
    assert.equal(result.rejectedRowId, "2");
    assert.deepEqual(result.events, []);
  }
});

test("an adapter with a declared Read function is allowed regardless of its display name", () => {
  const calls = [];
  const result = simulateCommandSequence(recipeForModes(["Read"], protocol), {
    name: "custom-read-capable-adapter",
    supportsProtocol: value => value === protocol,
    read: row => { calls.push(row.rowId); return { ok: true, observedData: "00071" }; },
    execute: () => assert.fail("Read must not fall back to execute"),
  }, protocol);
  assert.equal(result.status, "COMPLETED");
  assert.deepEqual(calls, ["1"]);
  assert.equal(result.events[0].outcome, "OBSERVED");
});

test("preflight aligns result protocol with adapter value and reports first invalid row in execution order", () => {
  const dispatched = [];
  const labelAdapter = {
    name: "fixture-iec-v1",
    supportsProtocol: value => value === "IEC",
    execute: row => { dispatched.push(row.rowId); return { ok: true }; },
  };
  const valid25 = fromRecipeCommands(Array.from({ length: 25 }, (_, i) => ({
    position: i + 1, command_code: `CMD-${i + 1}`,
    request_template: { row_id: `r-${i + 1}`, execution_way: "Run", protocol: "370001", write_data: "" },
  })));
  const okResult = simulateCommandSequence(valid25, labelAdapter, "370001");
  assert.equal(okResult.status, "COMPLETED");
  assert.equal(okResult.protocol, "IEC");
  assert.equal(dispatched.length, 25);

  // Unsorted input where position 2 appears before position 1 must still reject position 1 first with zero dispatch.
  const unsortedInvalid = [
    { ...valid25[1], position: 2, rowId: "row-pos-2", executionWay: "BadMode" },
    { ...valid25[0], position: 1, rowId: "row-pos-1", executionWay: "BadMode" },
  ];
  const badResult = simulateCommandSequence(unsortedInvalid, {
    ...adapter,
    execute: () => assert.fail("invalid unsorted batch must dispatch zero commands"),
  }, protocol);
  assert.equal(badResult.status, "INVALID_EXECUTION_WAY");
  assert.equal(badResult.rejectedRowId, "row-pos-1");
  assert.deepEqual(badResult.events, []);
});

test("an IEC label cannot be used as a fallback for a DLMS rule code", () => {
  const commands = fromRecipeCommands([{
    position: 1,
    command_code: "DLMS-CMD",
    request_template: { row_id: "dlms-row", execution_way: "Run", protocol: "370018", write_data: "" },
  }]);
  const result = simulateCommandSequence(commands, {
    name: "fixture-iec-v1",
    supportsProtocol: value => value === "IEC",
    execute: () => assert.fail("cross-protocol label fallback must not dispatch"),
  }, "370018");
  assert.equal(result.status, "UNSUPPORTED_PROTOCOL");
  assert.equal(result.rejectedRowId, "dlms-row");
  assert.deepEqual(result.events, []);
});

test("validatePlanCommands handles null Execution Way without throwing", () => {
  const rows = [
    { id: "row-null", values: { "Execution Way": null, "Command ID": "QA-NULL-WAY" } },
  ];
  const issue = validatePlanCommands(rows);
  assert.equal(issue?.rowId, "row-null");
  assert.equal(issue?.index, 0);
  assert.equal(issue?.field, "Execution Way");
});

test("validatePlanCommands rejects numeric Write Data before normalization", () => {
  const issue = validatePlanCommands([
    { id: "row-write-number", values: { "Execution Way": "Write", "Command ID": "QA-WRITE", "Write Data": 42 } },
  ]);
  assert.equal(issue?.rowId, "row-write-number");
  assert.equal(issue?.field, "Write Data");
});

test("executionProfileEntries returns only present recipe-bound fields and omits missing legacy fields", () => {
  const entries = executionProfileEntries({
    executor: "inert-replay",
    executor_version: "fixture-1",
    adapter: "fixture-dlms-e-encrypted-v1",
    profile_id: 702,
    profile_revision: 1,
    driver_id: 802,
    driver_version: "fixture-1",
  });
  assert.deepEqual(
    entries.map(e => [e.key, e.value]),
    [
      ["executor", "inert-replay"],
      ["executor_version", "fixture-1"],
      ["adapter", "fixture-dlms-e-encrypted-v1"],
      ["profile_id", "702"],
      ["profile_revision", "1"],
      ["driver_id", "802"],
      ["driver_version", "fixture-1"],
    ],
  );
  assert.deepEqual(executionProfileEntries(undefined), []);
  assert.deepEqual(executionProfileEntries(null), []);
  assert.deepEqual(executionProfileEntries({ executor: "", adapter: null }), []);
  assert.deepEqual(
    executionProfileEntries({ adapter: "fixture-iec-v1", profile_revision: 1 }).map(e => [e.key, e.value]),
    [["adapter", "fixture-iec-v1"], ["profile_revision", "1"]],
  );
});

test("recipeItemIdentity separates MES ID from source ID and resolves dependency only by MES ID", () => {
  const items = [
    { id: 201, position: 5, code: "QA-REPLY", label: "Exact response", trigger_mode: "SEQUENTIAL", depends_on_item_id: null, expected: { text: "00042" }, points: [] },
    { id: 202, position: 10, code: "QA-REFERENCE", label: "Signed error", trigger_mode: "AFTER_ITEM_OK", depends_on_item_id: 201, source_id: "SRC-CAL-10", expected: {}, points: [] },
    { id: 301, code: "LEGACY-ITEM", label: "Legacy check", expected: {}, points: [] },
  ];
  const parentMeta = recipeItemIdentity(items[0], items);
  assert.equal(parentMeta.mesId, 201);
  assert.equal(parentMeta.sourceId, null);
  assert.equal(parentMeta.position, 5);
  assert.equal(parentMeta.dependsOnItemId, null);
  assert.equal(parentMeta.triggerMode, "SEQUENTIAL");

  const childMeta = recipeItemIdentity(items[1], items);
  assert.equal(childMeta.mesId, 202);
  assert.equal(childMeta.sourceId, "SRC-CAL-10");
  assert.equal(childMeta.position, 10);
  assert.equal(childMeta.dependsOnItemId, 201);
  assert.equal(childMeta.dependsOnItem?.code, "QA-REPLY");
  assert.equal(childMeta.triggerMode, "AFTER_ITEM_OK");

  const legacyMeta = recipeItemIdentity(items[2], items);
  assert.equal(legacyMeta.mesId, 301);
  assert.equal(legacyMeta.sourceId, null);
  assert.equal(legacyMeta.position, null);
  assert.equal(legacyMeta.dependsOnItemId, null);
  assert.equal(legacyMeta.triggerMode, null);
});

test("explicitCommandItem never infers item ownership from matching GROUPINDEX/position", () => {
  const items = [
    { id: 201, position: 5, code: "QA-REPLY", label: "Exact response", expected: {}, points: [] },
    { id: 202, position: 10, code: "QA-REFERENCE", label: "Signed error", expected: {}, points: [] },
  ];
  const normalized = fromRecipeCommands([
    { id: 6001, position: 1, command_code: "QA-3", test_item_id: null, request_template: { row_id: "411315", cmdgroup: 0, group_index: 3, execution_way: "Run", write_data: "" } },
    { id: 6002, position: 2, command_code: "QA-5", test_item_id: null, request_template: { row_id: "411317", cmdgroup: 0, group_index: 5, execution_way: "Write", write_data: "" } },
    { id: 6003, position: 3, command_code: "QA-10", test_item_id: 202, request_template: { row_id: "411316", cmdgroup: 0, group_index: 10, execution_way: "Check", write_data: "" } },
    { id: 6004, position: 4, command_code: "LEG-1", test_item_id: null, request_template: { execution_way: "Run", write_data: "" } },
  ]);
  assert.equal(normalized[0].mesId, 6001);
  assert.equal(normalized[0].sourceId, "411315");
  assert.equal(explicitCommandItem(normalized[0], items), null);
  assert.equal(normalized[1].groupIndex, 5);
  assert.equal(explicitCommandItem(normalized[1], items), null);
  assert.equal(explicitCommandItem(normalized[2], items)?.mesId, 202);
  assert.equal(explicitCommandItem(normalized[2], items)?.item?.code, "QA-REFERENCE");
  assert.equal(normalized[3].mesId, 6004);
  assert.equal(normalized[3].sourceId, "");
});

test("runtime row ID stays distinct from source ID through plan round-trip", () => {
  const recipe = {
    code: "QA-CALIBRATION",
    parameters: { rule_type: "370018" },
    items: [{ id: 202, code: "QA-REFERENCE", label: "Signed error", expected: {}, points: [] }],
    commands: [{
      id: 6003,
      position: 1,
      command_code: "QA-10",
      test_item_id: 202,
      request_template: {
        row_id: "mes-row-a",
        source_id: "411316",
        cmdgroup: 0,
        group_index: 10,
        source_order: 10,
        rule_type: "370018",
        protocol: "370018",
        execution_way: "Check",
        write_data: "00042",
      },
    }],
  };
  const plan = recipeToFunctionPlan(recipe, "Calibration");
  assert.equal(plan.commands[0].id, "mes-row-a");
  assert.equal(plan.commands[0].values.ID, "411316");
  const roundTrip = toRecipeCommands(plan.commands, "370018");
  assert.equal(roundTrip[0].request_template.row_id, "mes-row-a");
  assert.equal(roundTrip[0].request_template.source_id, "411316");
});

test("clonePlanLine preserves row-level source_item_id across load, validateOfficialFunctionPlan, and resave", () => {
  const storedPlan = {
    id: "fp-row-item-id",
    name: "Plan 0040 Row Provenance",
    english: "Plan 0040 Row Provenance EN",
    protocol: "370001",
    commands: [
      {
        id: "row-top-1",
        source_item_id: "PIMS-TOP-ITEM-1",
        values: { ID: "PIMS-CMD-1", CMDGROUP: "0", GROUPINDEX: "0", "Command ID": "CMD-1", "Execution Way": "Run" },
      },
      {
        id: "row-val-2",
        values: { ID: "PIMS-CMD-2", source_item_id: "PIMS-VAL-ITEM-2", CMDGROUP: "0", GROUPINDEX: "1", "Command ID": "CMD-2", "Execution Way": "Run" },
      },
    ],
    points: [
      { id: "pt-1", source_item_id: "PIMS-PT-ITEM-1", values: { "Project Name": "Basic Error", "Phase Sequence": "1", IsWork: "1" } },
    ],
    frames: [
      { id: "fr-1", source_item_id: "PIMS-FR-ITEM-1", values: { "Sequence number": "0001", Frame: "F1", Data: "0042" } },
    ],
  };
  const loaded = recipeToFunctionPlan({ code: "RCP-0040", parameters: { rule_type: "370001", function_plan: storedPlan } }, "Fallback");
  assert.equal(loaded.commands[0].source_item_id, "PIMS-TOP-ITEM-1");
  assert.equal(loaded.commands[1].values.source_item_id, "PIMS-VAL-ITEM-2");
  assert.equal(loaded.points[0].source_item_id, "PIMS-PT-ITEM-1");
  assert.equal(loaded.frames[0].source_item_id, "PIMS-FR-ITEM-1");

  const validated = validateOfficialFunctionPlan(loaded, storedPlan);
  assert.equal(validated.ok, true);
  assert.equal(validated.plan.commands[0].source_item_id, "PIMS-TOP-ITEM-1");
  assert.equal(validated.plan.commands[1].values.source_item_id, "PIMS-VAL-ITEM-2");
  assert.equal(validated.plan.points[0].source_item_id, "PIMS-PT-ITEM-1");
  assert.equal(validated.plan.frames[0].source_item_id, "PIMS-FR-ITEM-1");

  const mapped = toRecipeCommands(validated.plan.commands, "370001");
  assert.equal(mapped[0].request_template.source_item_id, "PIMS-TOP-ITEM-1");
  assert.equal(mapped[1].request_template.source_item_id, "PIMS-VAL-ITEM-2");
});

test("MES ordering contract: explicit source-order keys apply only when present, new rows sort by runtime row_id without fabricating order keys", () => {
  const newUuidB = "8b88a8c2-1d90-4a15-8b1e-000000000002";
  const newUuidA = "1a11a1c2-1d90-4a15-8b1e-000000000001";
  const rows = [
    { id: newUuidB, values: { "Command ID": "NEW-B", "Execution Way": "Run" } },
    { id: "42", values: { "Command ID": "NUM-NO-KEY", "Execution Way": "Run" } },
    { id: newUuidA, values: { "Command ID": "NEW-A", "Execution Way": "Run" } },
    { id: "grp0-nokey", values: { CMDGROUP: "0", "Command ID": "GRP0-NO-IDX", "Execution Way": "Run" } },
    { id: "grp0-zero", values: { CMDGROUP: "0", GROUPINDEX: "0", "Command ID": "GRP0-IDX0", "Execution Way": "Run" } },
    { id: "grp1-zero", values: { CMDGROUP: "1", "Execution Order": "0", "Command ID": "GRP1-IDX0", "Execution Way": "Run" } },
  ];
  const ordered = sortPlanCommands(rows);
  assert.deepEqual(
    ordered.map(entry => [entry.position, entry.rowId, entry.groupIndex, entry.sourceOrder]),
    [
      [1, "grp0-zero", 0, 0],
      [2, "grp0-nokey", null, null],
      [3, "grp1-zero", 0, 0],
      [4, "42", null, null],
      [5, newUuidA, null, null],
      [6, newUuidB, null, null],
    ],
  );
  const recipe = toRecipeCommands(rows, protocol);
  const newRowA = recipe.find(cmd => cmd.request_template.row_id === newUuidA);
  assert.ok(newRowA);
  assert.equal(newRowA.request_template.cmdgroup, null);
  assert.equal(newRowA.request_template.group_index, null);
  assert.equal(newRowA.request_template.source_order, null);

  // Round-trip from recipe.commands must NOT fabricate CMDGROUP/GROUPINDEX/Execution Order for new rows
  const reconstructed = recipeToFunctionPlan({ code: "RCP-NEW", parameters: { rule_type: protocol }, commands: recipe }, "New");
  const rebuiltNewA = reconstructed.commands.find(line => line.id === newUuidA);
  assert.ok(rebuiltNewA);
  assert.equal(Object.hasOwn(rebuiltNewA.values, "CMDGROUP"), false);
  assert.equal(Object.hasOwn(rebuiltNewA.values, "GROUPINDEX"), false);
  assert.equal(Object.hasOwn(rebuiltNewA.values, "Execution Order"), false);

  // Explicit imported source-order 0 always precedes missing (null) order, and mixed imported + new rows stay deterministic
  const mixed = [
    { id: newUuidB, values: { "Command ID": "NEW-NO-ORDER", "Execution Way": "Run" } },
    { id: "100", values: { ID: "PIMS-100", CMDGROUP: "0", GROUPINDEX: "50", "Command ID": "IMP-100", "Execution Way": "Run" } },
    { id: "20", values: { ID: "PIMS-RENAMED-ZZZ", CMDGROUP: "0", GROUPINDEX: "50", "Command ID": "IMP-20", "Execution Way": "Run" } },
    { id: newUuidA, values: { ID: "90777", CMDGROUP: "0", GROUPINDEX: "0", "Command ID": "IMP-UUID-ZERO", "Execution Way": "Run" } },
  ];
  assert.deepEqual(
    sortPlanCommands(mixed).map(entry => [entry.position, entry.rowId, entry.sourceId, entry.groupIndex]),
    [
      [1, newUuidA, "90777", 0],
      [2, "20", "PIMS-RENAMED-ZZZ", 50],
      [3, "100", "PIMS-100", 50],
      [4, newUuidB, newUuidB, null],
    ],
  );
});

test("MES identity contract: CMDGROUP/GROUPINDEX is never row identity; duplicate group/index pairs stay distinct by runtime row_id", () => {
  const plan = {
    id: "fp-dup-group-index",
    name: "Duplicate Group Index Plan",
    english: "Duplicate Group Index Plan",
    protocol,
    commands: [
      { id: "100", source_item_id: "ITEM-100", values: { ID: "SRC-100", CMDGROUP: "0", GROUPINDEX: "50", "Command ID": "SAME-CMD", "Execution Way": "Run" } },
      { id: "20", source_item_id: "ITEM-20", values: { ID: "SRC-20", CMDGROUP: "0", GROUPINDEX: "50", "Command ID": "SAME-CMD", "Execution Way": "Run" } },
      { id: "a5a5a5a5-1111-4111-8111-111111111111", source_item_id: "ITEM-UUID", values: { CMDGROUP: "0", GROUPINDEX: "50", "Command ID": "SAME-CMD", "Execution Way": "Run" } },
    ],
    points: [],
    frames: [],
  };
  const checked = validateOfficialFunctionPlan(plan);
  assert.equal(checked.ok, true);
  const recipe = toRecipeCommands(checked.plan.commands, protocol);
  assert.deepEqual(
    recipe.map(c => [c.position, c.request_template.row_id, c.request_template.source_id, c.request_template.source_item_id, c.request_template.cmdgroup, c.request_template.group_index]),
    [
      [1, "20", "SRC-20", "ITEM-20", 0, 50],
      [2, "100", "SRC-100", "ITEM-100", 0, 50],
      [3, "a5a5a5a5-1111-4111-8111-111111111111", "a5a5a5a5-1111-4111-8111-111111111111", "ITEM-UUID", 0, 50],
    ],
  );
  const items = [{ id: 501, position: 50, code: "IT-50", label: "Group 50", expected: {}, points: [] }];
  const normalized = fromRecipeCommands(recipe);
  assert.equal(normalized.length, 3);
  assert.equal(new Set(normalized.map(c => c.rowId)).size, 3);
  assert.ok(normalized.every(c => explicitCommandItem(c, items) === null));
});

test("clonePlanLine and copyFunctionPlanToDraft preserve source_item_id, source revision/protocol reference, and cross-protocol draft-review warning across copy + save + reload", () => {
  const sourcePlan = {
    id: "fp-src-dlms-43",
    name: "Plan Sumber DLMS",
    english: "Source DLMS Plan",
    protocol: "370043",
    commands: [
      {
        id: "src-cmd-1",
        source_item_id: "PIMS-TOP-ITEM-43",
        values: { ID: "PIMS-CMD-43-1", protocol: "370043", rule_type: "370043", CMDGROUP: "0", GROUPINDEX: "1", "Command ID": "DLMS-1", "Execution Way": "Read" },
      },
      {
        id: "src-cmd-2",
        values: { ID: "PIMS-CMD-43-2", source_item_id: "PIMS-VAL-ITEM-43", CMDGROUP: "0", GROUPINDEX: "2", "Command ID": "DLMS-2", "Execution Way": "Write", "Write Data": "0042" },
      },
    ],
    points: [
      { id: "src-pt-1", source_item_id: "PIMS-PT-43", values: { "Project Name": "Basic Error", "Phase Sequence": "1", IsWork: "1" } },
    ],
    frames: [
      { id: "src-fr-1", source_item_id: "PIMS-FR-43", values: { "Sequence number": "0001", Frame: "F-43", Data: "AA55" } },
    ],
  };
  const targetDraft = {
    id: "fp-dst-iec-01",
    name: "Plan Tujuan IEC",
    english: "Target IEC Plan",
    protocol: "370001",
    commands: [],
    points: [],
    frames: [],
  };

  const copied = copyFunctionPlanToDraft(targetDraft, sourcePlan, {
    label: "RT-SRC-DLMS · R2 / PRC-11 · Plan Sumber DLMS (370043)",
    routeId: 20,
    routeCode: "RT-SRC-DLMS",
    routeRevision: 2,
    recipeId: 202,
    recipeCode: "RCP-SRC-DLMS",
    recipeRevision: 3,
  });

  // Destination metadata preserved; cross-protocol provenance & row source_item_id attached
  assert.equal(copied.id, "fp-dst-iec-01");
  assert.equal(copied.name, "Plan Tujuan IEC");
  assert.equal(copied.protocol, "370001");
  assert.equal(copied.copy_provenance?.source_plan_id, "fp-src-dlms-43");
  assert.equal(copied.copy_provenance?.source_route_code, "RT-SRC-DLMS");
  assert.equal(copied.copy_provenance?.source_route_revision, 2);
  assert.equal(copied.copy_provenance?.source_recipe_code, "RCP-SRC-DLMS");
  assert.equal(copied.copy_provenance?.source_recipe_revision, 3);
  assert.equal(copied.copy_provenance?.source_protocol, "370043");
  assert.equal(copied.copy_provenance?.target_protocol, "370001");
  assert.equal(copied.copy_provenance?.cross_protocol, true);
  assert.equal(copied.copy_provenance?.review_status, "draft_review");
  assert.ok(copied.copy_provenance?.cross_protocol_warning);
  assert.equal(hasCrossProtocolCopy(copied), true);

  // Conflicting per-row values.protocol/rule_type stripped so draft save succeeds while source_ref preserves source_protocol
  assert.equal(Object.hasOwn(copied.commands[0].values, "protocol"), false);
  assert.equal(Object.hasOwn(copied.commands[0].values, "rule_type"), false);
  assert.equal(copied.commands[0].source_item_id, "PIMS-TOP-ITEM-43");
  assert.equal(copied.commands[1].values.source_item_id, "PIMS-VAL-ITEM-43");
  assert.equal(copied.commands[0].source_ref?.source_protocol, "370043");
  assert.equal(copied.commands[0].source_ref?.source_recipe_revision, 3);
  assert.equal(copied.commands[0].source_ref?.cross_protocol, true);

  // Direct clonePlanLine preserves source_item_id and source_ref
  const directClone = clonePlanLine(copied.commands[0]);
  assert.equal(directClone.source_item_id, "PIMS-TOP-ITEM-43");
  assert.equal(directClone.source_ref?.source_route_revision, 2);
  assert.equal(directClone.source_ref?.source_protocol, "370043");
  assert.equal(directClone.source_ref?.cross_protocol, true);
  assert.ok(directClone.source_ref?.cross_protocol_warning);

  // Validate + Save + Reload round-trip must retain ALL provenance and cross-protocol warning
  const validated = validateOfficialFunctionPlan(copied);
  assert.equal(validated.ok, true);
  assert.equal(validated.plan.copy_provenance?.source_protocol, "370043");
  assert.equal(validated.plan.copy_provenance?.target_protocol, "370001");
  assert.equal(validated.plan.copy_provenance?.cross_protocol, true);
  assert.equal(validated.plan.copy_provenance?.source_recipe_revision, 3);
  assert.equal(validated.plan.commands[0].source_item_id, "PIMS-TOP-ITEM-43");
  assert.equal(validated.plan.commands[0].source_ref?.cross_protocol, true);

  const reloaded = recipeToFunctionPlan(
    { code: "RCP-DST", parameters: { rule_type: "370001", function_plan: structuredClone(validated.plan) } },
    "Fallback",
  );
  assert.equal(hasCrossProtocolCopy(reloaded), true);
  assert.equal(planCrossProtocolWarning(reloaded)?.source_protocol, "370043");
  assert.equal(planCrossProtocolWarning(reloaded)?.source_route_revision, 2);
  assert.equal(planCrossProtocolWarning(reloaded)?.source_recipe_revision, 3);
  assert.equal(reloaded.commands[0].source_item_id, "PIMS-TOP-ITEM-43");
  assert.equal(reloaded.commands[1].values.source_item_id, "PIMS-VAL-ITEM-43");
  assert.equal(reloaded.points[0].source_item_id, "PIMS-PT-43");
  assert.equal(reloaded.frames[0].source_item_id, "PIMS-FR-43");

  // Chained copy (370043 -> 370001 draft -> second 370001 draft) MUST NOT launder unresolved origin protocol or clear draft_review/cross_protocol blocker
  const secondTargetDraft = {
    id: "fp-dst-iec-02",
    name: "Plan Tujuan IEC Kedua",
    english: "Second Target IEC Plan",
    protocol: "370001",
    commands: [],
    points: [],
    frames: [],
  };
  const chained = copyFunctionPlanToDraft(secondTargetDraft, reloaded, {
    label: "RT-DST · R1 / PRC-11 · Plan Tujuan IEC (370001)",
    routeId: 10,
    routeCode: "RT-DST",
    routeRevision: 1,
    recipeId: 301,
    recipeCode: "RCP-DST",
    recipeRevision: 2,
  });
  assert.equal(chained.protocol, "370001");
  assert.equal(chained.copy_provenance?.source_protocol, "370043", "chained copy must retain unresolved upstream origin protocol 370043");
  assert.equal(chained.copy_provenance?.direct_source_protocol, "370001", "chained copy records direct source protocol 370001");
  assert.equal(chained.copy_provenance?.source_route_code, "RT-DST", "chained copy records direct source route");
  assert.equal(chained.copy_provenance?.source_recipe_revision, 2, "chained copy records direct source recipe revision");
  assert.equal(chained.copy_provenance?.origin_plan_id, "fp-src-dlms-43", "chained copy retains original upstream plan ID");
  assert.equal(chained.copy_provenance?.cross_protocol, true);
  assert.equal(chained.copy_provenance?.review_status, "draft_review");
  assert.equal(hasCrossProtocolCopy(chained), true);
  assert.equal(chained.commands[0].source_item_id, "PIMS-TOP-ITEM-43");
  assert.equal(chained.commands[0].source_ref?.source_protocol, "370043");
  assert.equal(chained.commands[0].source_ref?.source_recipe_revision, 2);
  assert.equal(chained.commands[0].source_ref?.cross_protocol, true);
  const chainedValidated = validateOfficialFunctionPlan(chained);
  assert.equal(chainedValidated.ok, true);
  const chainedReloaded = recipeToFunctionPlan(
    { code: "RCP-DST-2", parameters: { rule_type: "370001", function_plan: structuredClone(chainedValidated.plan) } },
    "Fallback",
  );
  assert.equal(hasCrossProtocolCopy(chainedReloaded), true);
  assert.equal(planCrossProtocolWarning(chainedReloaded)?.source_protocol, "370043");
  assert.equal(chainedReloaded.copy_provenance?.source_recipe_revision, 2);
  assert.equal(chainedReloaded.commands[0].source_ref?.source_protocol, "370043");

  // 3-hop chain (370043 -> 370001 -> 370001 -> 370018) and return-hop (370043 -> 370001 -> 370043) both stay cross-protocol blocked
  const thirdHop = copyFunctionPlanToDraft(
    { id: "fp-dst-dlms-18", name: "Plan Hop 3", english: "Plan Hop 3", protocol: "370018", commands: [], points: [], frames: [] },
    chainedReloaded,
    { routeCode: "RT-DST-2", routeRevision: 2, recipeCode: "RCP-DST-2", recipeRevision: 4 },
  );
  assert.equal(hasCrossProtocolCopy(thirdHop), true);
  assert.equal(thirdHop.copy_provenance?.source_protocol, "370043");
  assert.equal(thirdHop.copy_provenance?.direct_source_protocol, "370001");
  assert.equal(thirdHop.copy_provenance?.target_protocol, "370018");
  assert.equal(thirdHop.copy_provenance?.origin_plan_id, "fp-src-dlms-43");

  const returnHop = copyFunctionPlanToDraft(
    { id: "fp-dst-back-43", name: "Plan Back 43", english: "Plan Back 43", protocol: "370043", commands: [], points: [], frames: [] },
    reloaded,
    { routeCode: "RT-DST", routeRevision: 1, recipeCode: "RCP-DST", recipeRevision: 2 },
  );
  assert.equal(hasCrossProtocolCopy(returnHop), true);
  assert.equal(returnHop.copy_provenance?.source_protocol, "370001");
  assert.equal(returnHop.copy_provenance?.target_protocol, "370043");

  // P2 #1: Copying a cross-protocol draft (even with 0 rows) into a brand-new draft (protocol="") then selecting 370001 MUST retain 370043 origin & cross_protocol=true
  const emptyCrossSource = { ...reloaded, commands: [], points: [], frames: [] };
  const blankDraft = { id: "fp-blank-new", name: "Blank New Plan", english: "Blank New Plan", protocol: "", commands: [], points: [], frames: [] };
  const copiedIntoBlank = copyFunctionPlanToDraft(blankDraft, emptyCrossSource, { routeCode: "RT-DST", routeRevision: 1, recipeCode: "RCP-DST", recipeRevision: 2 });
  assert.equal(copiedIntoBlank.copy_provenance?.source_protocol, "370043");
  assert.equal(copiedIntoBlank.copy_provenance?.direct_source_protocol, "370001");
  assert.equal(copiedIntoBlank.copy_provenance?.cross_protocol, true);
  const blankPicked370001 = updatePlanProtocol(copiedIntoBlank, "370001");
  assert.equal(blankPicked370001.copy_provenance?.source_protocol, "370043");
  assert.equal(blankPicked370001.copy_provenance?.cross_protocol, true);
  assert.equal(hasCrossProtocolCopy(blankPicked370001), true);
  const blankValidated = validateOfficialFunctionPlan(blankPicked370001);
  assert.equal(blankValidated.ok, true);
  assert.equal(blankValidated.plan.copy_provenance?.source_protocol, "370043");
  assert.equal(blankValidated.plan.copy_provenance?.cross_protocol, true);

  // P3 #4: Switching a 2-hop chained copy (370043 -> 370001 -> 370001) to 370043 must report mismatch against direct source 370001 (never "370043 -> 370043")
  const chainedSwitched43 = updatePlanProtocol(chainedReloaded, "370043");
  assert.equal(hasCrossProtocolCopy(chainedSwitched43), true);
  assert.equal(crossProtocolSourceProtocol(planCrossProtocolWarning(chainedSwitched43), "370043"), "370001");
  assert.match(chainedSwitched43.copy_provenance?.cross_protocol_warning ?? "", /370001 -> 370043/);
  assert.doesNotMatch(chainedSwitched43.copy_provenance?.cross_protocol_warning ?? "", /370043 -> 370043/);

  // Switching target protocol to match source clears cross-protocol blocker while keeping source provenance
  const aligned = updatePlanProtocol(reloaded, "370043");
  assert.equal(hasCrossProtocolCopy(aligned), false);
  assert.equal(aligned.copy_provenance?.source_protocol, "370043");
  assert.equal(aligned.copy_provenance?.source_recipe_revision, 3);
  assert.equal(aligned.copy_provenance?.cross_protocol, false);
  assert.equal(cloneCopyProvenance(aligned.copy_provenance, "370001")?.cross_protocol, true);
});

test("validateOfficialFunctionPlan rejects invalid or duplicate runtime row_id even when editable values.ID labels are unique", () => {
  const dupRuntime = validateOfficialFunctionPlan({
    id: "fp-dup-row-id",
    name: "Dup Runtime ID",
    english: "Dup Runtime ID",
    protocol,
    commands: [
      { id: "same-rid", values: { ID: "LABEL-A", "Command ID": "CMD-1", "Execution Way": "Run" } },
      { id: "same-rid", values: { ID: "LABEL-B", "Command ID": "CMD-2", "Execution Way": "Run" } },
    ],
    points: [],
    frames: [],
  });
  assert.equal(dupRuntime.ok, false);
  assert.match(dupRuntime.message, /row_id/);
  assert.equal(dupRuntime.focus?.field, "source_row_id");
  assert.equal(dupRuntime.focus?.index, 1);

  const blankRuntime = validateOfficialFunctionPlan({
    id: "fp-blank-row-id",
    name: "Blank Runtime ID",
    english: "Blank Runtime ID",
    protocol,
    commands: [
      { id: "   ", values: { ID: "VALID-LABEL", "Command ID": "CMD-1", "Execution Way": "Run" } },
    ],
    points: [],
    frames: [],
  });
  assert.equal(blankRuntime.ok, false);
  assert.match(blankRuntime.message, /row_id/);
  assert.equal(blankRuntime.focus?.index, 0);

  // P2 #2: Explicitly cleared values.ID === "" or whitespace must be rejected even when runtime row_id is valid
  for (const badId of ["", "   "]) {
    const emptySourceId = validateOfficialFunctionPlan({
      id: "fp-empty-source-id",
      name: "Empty Source ID",
      english: "Empty Source ID",
      protocol,
      commands: [
        { id: "2", values: { ID: badId, "Command ID": "CMD-1", "Execution Way": "Run" } },
      ],
      points: [],
      frames: [],
    });
    assert.equal(emptySourceId.ok, false);
    assert.match(emptySourceId.message, /ID baris asal wajib diisi/);
    assert.equal(emptySourceId.focus?.field, "source_row_id");
    assert.equal(emptySourceId.focus?.index, 0);
  }
});

test("0055 route copy review inspector covers direct same-protocol copies and rejects chained, cross-protocol, incomplete, copy_target_rule, and mismatched-row copies", () => {
  const ref = {
    source_protocol: "370001",
    target_protocol: "370001",
    source_route_id: 13,
    source_route_code: "FE-COPY-SOURCE",
    source_route_revision: 1,
    source_recipe_id: 16,
    source_recipe_code: "QA-FUNC-FCT",
    source_recipe_revision: 10,
    source_plan_id: "FE-COPY-PLAN",
    source_plan_name: "FE Copy Source",
    cross_protocol: false,
    review_status: "draft_review",
  };
  const makeStep = (id, plan, overrides = {}) => ({
    id,
    position: 1,
    process: "PRC-09",
    name: "FCT",
    enabled: true,
    recipe_version_id: 17,
    recipe: {
      id: 17,
      code: "QA-FUNC-FCT",
      revision: 11,
      parameters: { rule_type: "370001", function_plan: plan },
      commands: [
        { id: 2, position: 1, command_code: "FE-CMD-2", request_template: { row_id: "FE-2", execution_way: "Run", write_data: "0000" } },
        { id: 1, position: 2, command_code: "FE-CMD-1", request_template: { row_id: "FE-1", execution_way: "Run", write_data: "" } },
      ],
    },
    ...overrides,
  });
  const basePlan = () => ({
    id: "TARGET",
    name: "Target",
    protocol: "370001",
    copy_provenance: { ...ref },
    commands: [
      { id: "FE-1", source_ref: { ...ref }, values: { "Command ID": "FE-CMD-1", CMDGROUP: "0", GROUPINDEX: "2", "Execution Way": "Run", "Write Data": "" } },
      { id: "FE-2", source_ref: { ...ref }, values: { "Command ID": "FE-CMD-2", CMDGROUP: "0", GROUPINDEX: "1", "Execution Way": "Run", "Write Data": "0000" } },
    ],
    points: [],
    frames: [{ id: "F-1", source_ref: { ...ref }, values: { "Sequence number": "1", Frame: "FE-FRAME", Data: "0001" } }],
  });

  // No copies -> empty list and undefined reviewed_copies (legacy payload preserved)
  const plainStep = makeStep(40, { id: "PLAIN", name: "Plain", protocol: "370001", commands: [], points: [], frames: [] });
  assert.deepEqual(inspectRouteCopiedSteps([plainStep]), []);
  assert.equal(buildReviewedCopiesPayload([]), undefined);

  // Eligible same-protocol direct copy + inactive copied step omitted
  const eligibleStep = makeStep(41, basePlan());
  const disabledCopy = makeStep(42, basePlan(), { enabled: false });
  const inspected = inspectRouteCopiedSteps([plainStep, eligibleStep, disabledCopy]);
  assert.equal(inspected.length, 1);
  assert.equal(inspected[0].status, "eligible");
  assert.deepEqual(inspected[0].commands.map(c => [c.rowId, c.commandCode, c.writeData]), [
    ["FE-2", "FE-CMD-2", "0000"],
    ["FE-1", "FE-CMD-1", ""],
  ]);
  assert.deepEqual(buildReviewedCopiesPayload(inspected), { "41": { recipe_id: 17, recipe_revision: 11 } });

  // Chained copy (origin_plan_id) -> chained_copy
  const chained = basePlan();
  chained.copy_provenance.origin_plan_id = "ROOT-PLAN";
  assert.equal(inspectRouteCopiedSteps([makeStep(43, chained)])[0].status, "chained_copy");

  // Cross-protocol -> cross_protocol
  const cross = basePlan();
  cross.copy_provenance.source_protocol = "370043";
  cross.copy_provenance.cross_protocol = true;
  assert.equal(inspectRouteCopiedSteps([makeStep(44, cross)])[0].status, "cross_protocol");

  // copy_target_rule mismatch -> cross_protocol
  const wrongTargetRule = makeStep(47, basePlan());
  wrongTargetRule.recipe.parameters.copy_target_rule = "370043";
  assert.equal(inspectRouteCopiedSteps([wrongTargetRule])[0].status, "cross_protocol");

  // Incomplete provenance -> incomplete_provenance
  const incomplete = basePlan();
  delete incomplete.copy_provenance.source_recipe_revision;
  assert.equal(inspectRouteCopiedSteps([makeStep(45, incomplete)])[0].status, "incomplete_provenance");

  // Row source_ref mismatch -> row_provenance_mismatch
  const badRow = basePlan();
  badRow.commands[0].source_ref.source_route_id = 999;
  assert.equal(inspectRouteCopiedSteps([makeStep(46, badRow)])[0].status, "row_provenance_mismatch");

  // Complete command metadata preserved (title, raw wait_time without guessing unit, registers, timeout, custom params)
  const richPlan = basePlan();
  richPlan.commands[1].values["Command title"] = "REVIEW-WAIT-SENTINEL";
  richPlan.commands[1].values["Wait Time"] = "731";
  richPlan.commands[1].values["Register ID"] = "REG-ID-9";
  richPlan.commands[1].values["Register Length"] = "4";
  richPlan.commands[1].values["Register"] = "1-0:1.8.0";
  richPlan.commands[1].values["Control ID"] = "CTRL-7";
  richPlan.commands[1].values["Remark"] = "Check raw wait";
  richPlan.commands[1].values["CustomFlag"] = "K42";
  const richStep = makeStep(48, richPlan, {
    recipe: {
      id: 17,
      code: "QA-FUNC-FCT",
      revision: 11,
      parameters: { rule_type: "370001", function_plan: richPlan },
      commands: [
        {
          id: 234,
          position: 1,
          command_code: "FE-CMD-2",
          delay_ms: 0,
          timeout_ms: 5000,
          retry_count: 2,
          port_role: "OPTICAL",
          test_item_id: 99,
          request_template: {
            row_id: "FE-2",
            source_id: "FE-2",
            cmdgroup: 0,
            source_order: 1,
            serial_number: "SN-01",
            command_title: "REVIEW-WAIT-SENTINEL",
            execution_way: "Run",
            data_length: 4,
            write_data: "0000",
            wait_time: "731",
            wait_time_unit: null,
            register_id: "REG-ID-9",
            register_length: "4",
            register: "1-0:1.8.0",
            control_id: "CTRL-7",
            remark: "Check raw wait",
            extra_mode: "RAW-X",
          },
          response_schema: { expect: "OK" },
        },
        {
          id: 235,
          position: 2,
          command_code: "FE-CMD-1",
          request_template: { row_id: "FE-1", source_id: "FE-1", execution_way: "Run", write_data: "" },
        },
      ],
    },
  });
  const richInspected = inspectRouteCopiedSteps([richStep])[0];
  assert.equal(richInspected.status, "eligible");
  const cmd0 = richInspected.commands[0];
  assert.equal(cmd0.commandTitle, "REVIEW-WAIT-SENTINEL");
  assert.equal(cmd0.waitTimeRaw, "731");
  assert.equal(cmd0.waitTimeUnit, "unverified");
  assert.equal(cmd0.registerId, "REG-ID-9");
  assert.equal(cmd0.registerLength, "4");
  assert.equal(cmd0.register, "1-0:1.8.0");
  assert.equal(cmd0.controlId, "CTRL-7");
  assert.equal(cmd0.remark, "Check raw wait");
  assert.equal(cmd0.serialNumber, "SN-01");
  assert.equal(cmd0.dataLength, 4);
  assert.equal(cmd0.timeoutMs, 5000);
  assert.equal(cmd0.retryCount, 2);
  assert.equal(cmd0.portRole, "OPTICAL");
  assert.equal(cmd0.testItemId, 99);
  assert.deepEqual(cmd0.extraParams, [
    ["extra_mode", "RAW-X"],
    ["response_schema", "{\"expect\":\"OK\"}"],
    ["CustomFlag", "K42"],
  ]);

  // Incomplete pinned revision details (missing/truncated/malformed recipe.commands or unreadable plan rows) -> incomplete_details
  const missingCommands = makeStep(49, basePlan());
  delete missingCommands.recipe.commands;
  assert.equal(inspectRouteCopiedSteps([missingCommands])[0].status, "incomplete_details");

  const truncatedCommands = makeStep(50, basePlan());
  truncatedCommands.recipe.commands = [truncatedCommands.recipe.commands[0]];
  assert.equal(inspectRouteCopiedSteps([truncatedCommands])[0].status, "incomplete_details");

  const malformedCommands = makeStep(51, basePlan());
  malformedCommands.recipe.commands = "unavailable";
  assert.equal(inspectRouteCopiedSteps([malformedCommands])[0].status, "incomplete_details");

  const nullPlanRow = basePlan();
  nullPlanRow.points = [null];
  assert.equal(inspectRouteCopiedSteps([makeStep(52, nullPlanRow)])[0].status, "incomplete_details");
});

test("storedFunctionPlan and readableRecipeCommands validate every row before offering detail or preview", () => {
  const validLine = { id: "row-1", values: { "Command ID": "C3B0", "Execution Way": "Run" } };
  const validPlan = { id: "fp-1", name: "Valid Plan", protocol, commands: [validLine], points: [], frames: [] };
  const validCommands = [{
    position: 1,
    command_code: "C3B0",
    request_template: { row_id: "row-1", execution_way: "Run", protocol, write_data: "" },
  }];

  assert.equal(storedFunctionPlan({ function_plan: validPlan }), validPlan);
  assert.equal(storedFunctionPlan({ function_plan: { ...validPlan, commands: [], points: [], frames: [] } })?.id, "fp-1");

  // Malformed rows in commands, points, or frames must invalidate storedFunctionPlan
  for (const badPlan of [
    { ...validPlan, commands: [null] },
    { ...validPlan, points: [null] },
    { ...validPlan, frames: [null] },
    { ...validPlan, commands: [{ id: "row-1", values: null }] },
    { ...validPlan, commands: [{ id: "row-1", values: [] }] },
    { ...validPlan, commands: [{ id: "row-1", values: "broken" }] },
    { ...validPlan, commands: [{ id: "row-1", values: { "Command ID": { nested: true } } }] },
    { ...validPlan, commands: [{ id: null, values: {} }] },
    { ...validPlan, name: { broken: true } },
    { name: "Incomplete plan" },
  ]) {
    assert.equal(storedFunctionPlan({ function_plan: badPlan }), undefined);
  }

  // readableRecipeCommands keeps empty array distinct from malformed values/rows
  assert.deepEqual(readableRecipeCommands([]), []);
  assert.deepEqual(readableRecipeCommands(validCommands), validCommands);
  for (const badCommands of [
    "unavailable",
    null,
    [null],
    ["C3B0"],
    [{}],
    [{ position: 1, command_code: null }],
    [{ position: 1, command_code: "C3B0", request_template: "broken" }],
  ]) {
    assert.equal(readableRecipeCommands(badCommands), undefined);
  }

  // Fallback to valid recipe.commands works when function_plan contains a null row
  const fallback = recipeToFunctionPlan({
    code: "REC-FALLBACK",
    commands: validCommands,
    parameters: { rule_type: protocol, function_plan: { ...validPlan, commands: [null] } },
  }, "Step Fallback");
  assert.equal(fallback.commands.length, 1);
  assert.equal(fallback.commands[0].values["Command ID"], "C3B0");

  // Neither valid plan nor valid commands never throws
  const emptySafe = recipeToFunctionPlan({
    code: "REC-BROKEN",
    commands: "unavailable",
    parameters: { rule_type: protocol, function_plan: { ...validPlan, commands: [null] } },
  }, "Step Broken");
  assert.deepEqual(emptySafe.commands, []);

  // Preview rejects malformed arrays/rows with INVALID_COMMAND and preserves NO_COMMANDS for []
  const makeStep = (commands, planOverride = validPlan) => ({
    process: "PRC-09",
    name: "FCT",
    flow_control: 1,
    step_settings: { function_software: "FunctionTest" },
    recipe: { code: "REC-1", revision: 1, items: [], commands, parameters: { rule_type: protocol, function_plan: planOverride } },
  });
  for (const badStep of [
    makeStep("unavailable", { ...validPlan, commands: [null] }),
    makeStep([null], validPlan),
    makeStep(undefined, { ...validPlan, commands: [null] }),
  ]) {
    const sim = runInertStationSimulation(badStep);
    assert.equal(sim.ok, false);
    assert.equal(sim.status, "INVALID_COMMAND");
    assert.deepEqual(sim.events, []);
  }
  const emptySim = runInertStationSimulation(makeStep([], { ...validPlan, commands: [null] }));
  assert.equal(emptySim.status, "NO_COMMANDS");
  assert.deepEqual(emptySim.events, []);
  assert.equal(resolveStepCapabilities({ process: "PRC-09", name: "FCT", stepSoftware: "FunctionTest", recipe: makeStep([null], { ...validPlan, commands: [null] }).recipe }).storedCommandCount, null);
  assert.equal(resolveStepCapabilities({ process: "PRC-09", name: "FCT", stepSoftware: "FunctionTest", recipe: makeStep([], { ...validPlan, commands: [null] }).recipe }).storedCommandCount, 0);
});
