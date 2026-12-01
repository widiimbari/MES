import {validatePlanFields,type FunctionPlan,type PlanCopyProvenance,type PlanLine,type PlanField} from "./technics.ts";
import { protocolCode } from "./protocolCatalog.ts";

export const executionWays = ["Run", "Check", "Write", "Read"] as const;

// Exact wire labels accepted by the two WO fixture adapters.
const replayProtocols = new Map([
  ["370001", "IEC"],
  ["370018", "DLMS规约E模式带加密"],
]);

function isExecutionWay(value: unknown): boolean {
  return typeof value === "string" && executionWays.some(way => way === value);
}

export type ApiRecipeCommand = {
  id?: number;
  position: number;
  command_code: string;
  delay_ms?: number;
  timeout_ms?: number;
  retry_count?: number;
  port_role?: string | null;
  test_item_id?: number | null;
  request_template?: Record<string, unknown> | null;
  response_schema?: Record<string, unknown> | null;
};

export type NormalizedRecipeCommand = {
  rowId: string;
  mesId: number | null;
  sourceId: string;
  sourceItemId: string;
  testItemId: number | null;
  commandGroup: number | null;
  ruleType?: string;
  position: number;
  groupIndex: number | null;
  sourceOrder: number | null;
  serialNumber: string;
  commandCode: string;
  commandTitle: string;
  executionWay: string;
  dataLength: number | null;
  writeData: string;
  waitTime: number | null;
  waitTimeRaw: string;
  waitTimeUnit: "unverified" | "ms" | null;
  registerId: string;
  registerLength: string;
  register: string;
  controlId: string;
  remark: string;
  protocol: string;
  rowIdValid?: boolean;
  positionValid?: boolean;
  commandCodeValid?: boolean;
  writeDataValid?: boolean;
};

export type OrderedPlanCommand = {
  line: PlanLine;
  originalIndex: number;
  rowId: string;
  sourceId: string;
  groupIndex: number | null;
  sourceOrder: number | null;
  position: number;
};

export type CommandValidationIssue = {
  rowId: string;
  index: number;
  field: string;
  message: string;
};

type CommandReply = { ok: boolean; observedData?: string; note?: string };

export type SimulatedCommandAdapter = {
  name: string;
  supportsProtocol: (protocol: string) => boolean;
  execute: (command: NormalizedRecipeCommand) => CommandReply;
  read?: (command: NormalizedRecipeCommand) => CommandReply;
};

export type CommandSequenceRow = {
  stepPosition: number;
  commandGroup: number | null;
  groupIndex: number | null;
  sourceOrder: number | null;
  rowId: string;
  commandCode: string;
  commandTitle: string;
  executionWay: string;
  dataLength: number | null;
  writeData: string;
  waitTime: number | null;
  waitTimeRaw: string;
  waitTimeUnit: "unverified" | "ms" | null;
  controlId: string;
};

export type SimulatedCommandEvent = CommandSequenceRow & {
  observedData?: string;
  outcome: "PASS" | "FAIL" | "OBSERVED";
  note?: string;
};

export type SimulationResult = {
  status: "NO_COMMANDS" | "COMPLETED" | "FAILED" | "UNSUPPORTED_PROTOCOL" | "INVALID_EXECUTION_WAY" | "INVALID_POSITION" | "INVALID_COMMAND";
  rejectedRowId?: string;
  protocol: string;
  adapter: string;
  events: SimulatedCommandEvent[];
};

export function parseNonNegativeInt(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function exactString(raw: unknown): string {
  return typeof raw === "string" ? raw : "";
}

function sourceId(line: PlanLine): string {
  return exactString(line.values?.ID) || exactString(line.id);
}

function groupIndex(values: Record<string, unknown>): number | null {
  // GROUPINDEX is the PIMS field. Execution Order remains the MES alias.
  return parseNonNegativeInt(exactString(values.GROUPINDEX) || exactString(values["Execution Order"]));
}

function resolvedTemplateOrder(tpl: Record<string, unknown>): number | null {
  for (const key of ["group_index", "source_order", "execution_order"] as const) {
    if (!Object.hasOwn(tpl, key)) continue;
    const raw = tpl[key];
    if (raw === null || raw === undefined) continue;
    return parseNonNegativeInt(raw);
  }
  return null;
}

function compareSourceIds(left: string, right: string): number {
  const a = Array.from(left), b = Array.from(right);
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const difference = a[index].codePointAt(0)! - b[index].codePointAt(0)!;
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

/**
 * Assign MES positions when authoring a plan. Frozen recipe positions stay authoritative.
 */
export function sortPlanCommands(lines: readonly PlanLine[]): OrderedPlanCommand[] {
  const decorated = lines.map((line, originalIndex) => ({
    line,
    originalIndex,
    rowId: exactString(line.id),
    sourceId: sourceId(line),
    group: parseNonNegativeInt(line.values.CMDGROUP),
    groupIndex: groupIndex(line.values),
  }));
  decorated.sort((a, b) => {
    if (a.group !== b.group) return (a.group ?? Infinity) - (b.group ?? Infinity);
    if (a.groupIndex !== null && b.groupIndex !== null && a.groupIndex !== b.groupIndex) {
      return a.groupIndex - b.groupIndex;
    }
    if (a.groupIndex !== null && b.groupIndex === null) return -1;
    if (a.groupIndex === null && b.groupIndex !== null) return 1;
    // Mirror SQL 0039_function_plan_metadata_match.sql (and 0040):
    // ORDER BY grp, group_idx, CASE WHEN rid~'^[0-9]+$' THEN rid::numeric END NULLS LAST, rid COLLATE "C"
    // where rid = plan row_id (line.id). Keeping tiebreaker on row_id ensures FE preview/comparison
    // matches saved recipe_commands.position while source_id/source_item_id remain separate provenance.
    const numericA = /^\d+$/.test(a.rowId), numericB = /^\d+$/.test(b.rowId);
    if (numericA !== numericB) return numericA ? -1 : 1;
    if (numericA) {
      const diff = BigInt(a.rowId) - BigInt(b.rowId);
      if (diff !== 0n) return diff < 0n ? -1 : 1;
    }
    return compareSourceIds(a.rowId, b.rowId) || a.originalIndex - b.originalIndex;
  });
  return decorated.map((entry, idx) => ({
    line: entry.line,
    originalIndex: entry.originalIndex,
    rowId: entry.rowId,
    sourceId: entry.sourceId,
    groupIndex: entry.groupIndex,
    sourceOrder: entry.groupIndex,
    position: idx + 1,
  }));
}

/**
 * Maps Function Plan commands to MES recipe_commands (positive 1..N position)
 * while preserving original non-negative Execution Order (including 0), exact
 * text Write Data (including leading zeros), repeated Command IDs, and raw Wait Time
 * without fabricating an unverified time unit for delay_ms.
 */
export function toRecipeCommands(lines: readonly PlanLine[], protocol = ""): ApiRecipeCommand[] {
  return sortPlanCommands(lines).map(({ line, sourceId, groupIndex, sourceOrder, position }) => {
    const v = line.values;
    const rawWait = v["Wait Time"] ?? "";
    const dataLength = parseNonNegativeInt(v["Data Length"] ?? "");
    const template: Record<string, unknown> = {
      // MES runtime identity stays in PlanLine.id. The PIMS identity is
      // preserved separately so a recipe can be edited without losing item
      // links that were attached to the runtime row.
      row_id: exactString(line.id),
      source_id: sourceId,
      ...((exactString(v.source_item_id) || exactString(line.source_item_id))
        ? { source_item_id: exactString(v.source_item_id) || exactString(line.source_item_id) }
        : {}),
      // Only the editable draft format stores a shared protocol at plan level.
      protocol: Object.hasOwn(v, "protocol") ? exactString(v.protocol) : protocol.trim(),
      ...(Object.hasOwn(v, "rule_type") ? { rule_type: v.rule_type } : {}),
      cmdgroup: parseNonNegativeInt(v.CMDGROUP),
      group_index: groupIndex,
      source_order: sourceOrder,
      serial_number: exactString(v["Serial number"]),
      command_title: exactString(v["Command title"]),
      execution_way: exactString(v["Execution Way"]),
      data_length: dataLength,
      write_data: exactString(v["Write Data"]),
      wait_time: rawWait || null,
      wait_time_unit: null,
      register_id: exactString(v["Register ID"]),
      register_length: exactString(v["Register Length"]),
      register: exactString(v["Register"]),
      control_id: exactString(v["Control ID"]),
      remark: exactString(v["Remark"]),
    };
    return {
      position,
      command_code: exactString(v["Command ID"]),
      delay_ms: 0,
      request_template: template,
      response_schema: {},
    };
  });
}

export function fromRecipeCommands(commands: readonly ApiRecipeCommand[]): NormalizedRecipeCommand[] {
  const ordered = commands.map((cmd, index) => ({ cmd, index })).sort((a, b) => {
    if (a.cmd.position !== b.cmd.position) return a.cmd.position - b.cmd.position;
    const idA = a.cmd.id ?? Number.MAX_SAFE_INTEGER;
    const idB = b.cmd.id ?? Number.MAX_SAFE_INTEGER;
    return idA !== idB ? idA - idB : a.index - b.index;
  });
  return ordered.map(({ cmd, index }) => {
    const t = cmd.request_template ?? {};
    const rawRowId = t.row_id;
    const rawPosition = cmd.position;
    const rawCommandCode = cmd.command_code;
    const rawWriteData = t.write_data;
    const groupIndex = resolvedTemplateOrder(t);
    const sourceOrder = groupIndex;
    const waitTimeText = typeof t.wait_time === "string"
      ? t.wait_time
      : typeof t.wait_time === "number" && Number.isSafeInteger(t.wait_time) && t.wait_time >= 0
        ? String(t.wait_time)
        : "";
    const hasRawWait = waitTimeText !== "";
    const rawWait = parseNonNegativeInt(t.wait_time);
    const hasDelayMs = typeof cmd.delay_ms === "number" && Number.isSafeInteger(cmd.delay_ms) && cmd.delay_ms > 0;
    const waitTime = rawWait !== null ? rawWait : hasDelayMs ? cmd.delay_ms! : null;
    const waitTimeRaw = hasRawWait ? waitTimeText : hasDelayMs ? String(cmd.delay_ms) : "";
    const waitTimeUnit: NormalizedRecipeCommand["waitTimeUnit"] = hasRawWait
      ? (t.wait_time_unit === "ms" ? "ms" : "unverified")
      : hasDelayMs ? "ms" : null;
    const explicitSourceId = exactString(t.source_id) || exactString(t.row_id);
    const explicitSourceItemId = exactString(t.source_item_id);
    const mesId = typeof cmd.id === "number" && Number.isSafeInteger(cmd.id) ? cmd.id : null;
    const testItemId = typeof cmd.test_item_id === "number" && Number.isSafeInteger(cmd.test_item_id) ? cmd.test_item_id : null;
    return {
      // `row_id` is the runtime identity used by station responses and event
      // logs. `source_id` is displayed as provenance and falls back to the
      // runtime ID for legacy recipes that predate source_id.
      rowId: exactString(rawRowId) || String(cmd.id ?? `pos-${cmd.position}-${index}`),
      mesId,
      sourceId: explicitSourceId,
      sourceItemId: explicitSourceItemId,
      testItemId,
      rowIdValid: typeof rawRowId === "string" && rawRowId.length > 0,
      positionValid: Number.isSafeInteger(rawPosition) && rawPosition > 0,
      commandCodeValid: typeof rawCommandCode === "string" && rawCommandCode.length > 0,
      writeDataValid: typeof rawWriteData === "string",
      commandGroup: parseNonNegativeInt(t.cmdgroup),
      ruleType: Object.hasOwn(t, "rule_type") ? exactString(t.rule_type) : undefined,
      position: cmd.position,
      groupIndex,
      sourceOrder,
      serialNumber: exactString(t.serial_number),
      commandCode: exactString(cmd.command_code),
      commandTitle: exactString(t.command_title),
      executionWay: exactString(t.execution_way),
      dataLength: parseNonNegativeInt(t.data_length),
      writeData: exactString(t.write_data),
      waitTime,
      waitTimeRaw,
      waitTimeUnit,
      registerId: exactString(t.register_id),
      registerLength: exactString(t.register_length),
      register: exactString(t.register),
      controlId: exactString(t.control_id),
      remark: exactString(t.remark),
      protocol: exactString(t.protocol),
    };
  });
}

export function validatePlanCommands(lines: readonly PlanLine[]): CommandValidationIssue | undefined {
  for (const [index, line] of lines.entries()) {
    const v = line.values ?? {};
    if (!Object.values(v).some(val => exactString(val).trim())) continue;
    if (!exactString(v["Command ID"]).trim()) {
      return { rowId: exactString(line.id), index, field: "Command ID", message: "Isi Command ID pada setiap baris Parameter List." };
    }
    if (!isExecutionWay(v["Execution Way"])) {
      return { rowId: exactString(line.id), index, field: "Execution Way", message: "Pilih Run, Check, Write, atau Read." };
    }
    if (Object.hasOwn(v, "Write Data") && typeof v["Write Data"] !== "string") {
      return { rowId: exactString(line.id), index, field: "Write Data", message: "Write Data harus berupa teks." };
    }
    for (const [key, msg] of [
      ["CMDGROUP", "CMDGROUP harus bilangan bulat nol atau lebih."],
      ["GROUPINDEX", "GROUPINDEX harus bilangan bulat nol atau lebih."],
      ["Execution Order", "Execution Order harus bilangan bulat nol atau lebih."],
      ["Data Length", "Data Length harus bilangan bulat nol atau lebih."],
      ["Wait Time", "Wait Time harus bilangan bulat nol atau lebih."],
      ["Register Length", "Register Length harus bilangan bulat nol atau lebih."],
    ] as const) {
      const raw = exactString(v[key]).trim();
      if (raw !== "" && parseNonNegativeInt(raw) === null) {
        return { rowId: exactString(line.id), index, field: key, message: msg };
      }
    }
  }
}

type CommandSequencePreflight =
  | { status: "READY"; protocol: string; adapter: string; ordered: NormalizedRecipeCommand[] }
  | (SimulationResult & { status: Exclude<SimulationResult["status"], "COMPLETED" | "FAILED"> });

export function preflightCommandSequence(
  commands: readonly NormalizedRecipeCommand[],
  adapter: Pick<SimulatedCommandAdapter, "name" | "supportsProtocol">,
  supportsRead: boolean,
  protocolOverride?: string,
): CommandSequencePreflight {
  const ordered = [...commands].sort((a, b) => {
    const aValid = Number.isSafeInteger(a.position) && a.position > 0;
    const bValid = Number.isSafeInteger(b.position) && b.position > 0;
    if (aValid !== bValid) return aValid ? -1 : 1;
    return aValid && bValid ? a.position - b.position : 0;
  });
  const protocol = protocolOverride ?? ordered[0]?.protocol ?? "";
  if (ordered.length === 0) {
    return { status: "NO_COMMANDS", protocol, adapter: adapter.name, events: [] };
  }
  if (!protocol) {
    return { status: "UNSUPPORTED_PROTOCOL", rejectedRowId: ordered[0].rowId, protocol, adapter: adapter.name, events: [] };
  }
  const fixtureProtocol = [...replayProtocols].find(([code,label]) => code === protocol || label === protocol);
  const resolvedProtocol = fixtureProtocol
    ? (adapter.supportsProtocol(fixtureProtocol[0]) ? fixtureProtocol[0]
      : adapter.supportsProtocol(fixtureProtocol[1]) ? fixtureProtocol[1] : "")
    : "";
  if (!fixtureProtocol || !resolvedProtocol) {
    return { status: "UNSUPPORTED_PROTOCOL", rejectedRowId: ordered[0].rowId, protocol, adapter: adapter.name, events: [] };
  }
  const [rule,label] = fixtureProtocol;
  const seenIds = new Set<string>();
  const seenPositions = new Set<number>();
  for (const cmd of ordered) {
    if (!cmd.protocol || (cmd.protocol !== rule && cmd.protocol !== label) ||
        (cmd.ruleType !== undefined && cmd.ruleType !== rule)) {
      return { status: "UNSUPPORTED_PROTOCOL", rejectedRowId: cmd.rowId, protocol: cmd.protocol, adapter: adapter.name, events: [] };
    }
    if (!isExecutionWay(cmd.executionWay) || (cmd.executionWay === "Read" && !supportsRead)) {
      return { status: "INVALID_EXECUTION_WAY", rejectedRowId: cmd.rowId, protocol: resolvedProtocol, adapter: adapter.name, events: [] };
    }
    if (cmd.positionValid === false || !Number.isSafeInteger(cmd.position) || cmd.position <= 0) {
      return { status: "INVALID_POSITION", rejectedRowId: cmd.rowId, protocol: resolvedProtocol, adapter: adapter.name, events: [] };
    }
    if (cmd.rowIdValid === false || typeof cmd.rowId !== "string" || cmd.rowId.length === 0 || seenIds.has(cmd.rowId) ||
        seenPositions.has(cmd.position) || cmd.commandCodeValid === false || typeof cmd.commandCode !== "string" || cmd.commandCode.length === 0 ||
        cmd.writeDataValid === false || typeof cmd.writeData !== "string") {
      return { status: "INVALID_COMMAND", rejectedRowId: cmd.rowId, protocol: resolvedProtocol, adapter: adapter.name, events: [] };
    }
    seenIds.add(cmd.rowId);
    seenPositions.add(cmd.position);
  }
  return { status: "READY", protocol: resolvedProtocol, adapter: adapter.name, ordered };
}

export function commandSequenceRow(cmd: NormalizedRecipeCommand): CommandSequenceRow {
  return {
    stepPosition: cmd.position,
    commandGroup: cmd.commandGroup,
    groupIndex: cmd.groupIndex,
    sourceOrder: cmd.sourceOrder,
    rowId: cmd.rowId,
    commandCode: cmd.commandCode,
    commandTitle: cmd.commandTitle,
    executionWay: cmd.executionWay,
    dataLength: cmd.dataLength,
    writeData: cmd.writeData,
    waitTime: cmd.waitTime,
    waitTimeRaw: cmd.waitTimeRaw,
    waitTimeUnit: cmd.waitTimeUnit,
    controlId: cmd.controlId,
  };
}

/**
 * Pure isolated dry-run command runner for simulation and regression testing.
 * Never talks to physical meters; fails closed on unsupported protocols.
 */
export function simulateCommandSequence(
  commands: readonly NormalizedRecipeCommand[],
  adapter: SimulatedCommandAdapter,
  protocolOverride?: string,
): SimulationResult {
  const read = typeof adapter.read === "function" ? adapter.read.bind(adapter) : undefined;
  const preflight = preflightCommandSequence(commands, adapter, Boolean(read), protocolOverride);
  if (preflight.status !== "READY") return preflight;

  const events: SimulatedCommandEvent[] = [];
  for (const cmd of preflight.ordered) {
    // Preflight resolved the read operation for the entire batch before the first dispatch.
    const res = cmd.executionWay === "Read" ? read!(cmd) : adapter.execute(cmd);
    const observedData = typeof res.observedData === "string" ? res.observedData : undefined;
    let outcome: SimulatedCommandEvent["outcome"] = "FAIL";
    if (res.ok && cmd.executionWay === "Read") {
      if (observedData) outcome = "OBSERVED";
    } else if (res.ok && (cmd.executionWay !== "Check" || observedData === cmd.writeData)) {
      outcome = "PASS";
    }
    events.push({
      ...commandSequenceRow(cmd),
      observedData,
      outcome,
      note: res.note,
    });
    if (outcome === "FAIL") {
      return { status: "FAILED", protocol: preflight.protocol, adapter: adapter.name, events };
    }
  }
  return { status: "COMPLETED", protocol: preflight.protocol, adapter: adapter.name, events };
}

export type RecipeProvenance = {
  source_plan_id?: string;
  source_structure?: string;
  source_item_count?: number;
  source_command_count?: number;
};

export type RecipeExecutionProfile = {
  executor?: string | null;
  executor_version?: string | null;
  adapter?: string | null;
  profile_id?: number | string | null;
  profile_revision?: number | string | null;
  driver_id?: number | string | null;
  driver_version?: string | null;
};

export type ApiRecipePoint = {
  id: number;
  point_code: string;
  unit: string;
  lower_limit: number | null;
  upper_limit: number | null;
  sample_count: number;
  conditions: Record<string, unknown>;
};

export type ApiRecipeItem = {
  id: number;
  position?: number | null;
  code: string;
  label: string;
  required?: boolean;
  item_kind?: string | null;
  judgement_source?: string | null;
  trigger_mode?: string | null;
  depends_on_item_id?: number | null;
  evaluator_code?: string | null;
  evaluator_version?: number | null;
  source_id?: string | number | null;
  expected: Record<string, unknown>;
  points: ApiRecipePoint[];
};

export type RecipeParameters = {
  function_plan?: FunctionPlan;
  rule_type?: string;
  copy_target_rule?: string;
  execution_profile?: RecipeExecutionProfile | null;
};

export type ExecutionProfileEntry = {
  key: keyof RecipeExecutionProfile;
  label: string;
  value: string;
  code?: boolean;
};

function presentScalar(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed ? trimmed : null;
  }
  return null;
}

const executionProfileFields: readonly { key: keyof RecipeExecutionProfile; label: string; code?: boolean }[] = [
  { key: "executor", label: "Executor" },
  { key: "executor_version", label: "Versi executor", code: true },
  { key: "adapter", label: "Adapter", code: true },
  { key: "profile_id", label: "ID profil", code: true },
  { key: "profile_revision", label: "Revisi profil", code: true },
  { key: "driver_id", label: "ID driver", code: true },
  { key: "driver_version", label: "Versi driver", code: true },
];

export function executionProfileEntries(profile: RecipeExecutionProfile | null | undefined): ExecutionProfileEntry[] {
  if (!profile || typeof profile !== "object") return [];
  const entries: ExecutionProfileEntry[] = [];
  for (const field of executionProfileFields) {
    const value = presentScalar(profile[field.key]);
    if (value !== null) entries.push({ key: field.key, label: field.label, value, code: field.code });
  }
  return entries;
}

export type RecipeItemIdentity = {
  mesId: number | null;
  sourceId: string | null;
  position: number | null;
  dependsOnItemId: number | null;
  dependsOnItem: ApiRecipeItem | null;
  triggerMode: string | null;
};

export function recipeItemIdentity(item: ApiRecipeItem, items: readonly ApiRecipeItem[] = []): RecipeItemIdentity {
  const mesId = typeof item.id === "number" && Number.isSafeInteger(item.id) ? item.id : null;
  const sourceId = presentScalar(item.source_id)
    ?? presentScalar(item.expected?.source_id)
    ?? presentScalar(item.expected?.source_item_id);
  const position = typeof item.position === "number" && Number.isSafeInteger(item.position) ? item.position : null;
  const dependsOnItemId = typeof item.depends_on_item_id === "number" && Number.isSafeInteger(item.depends_on_item_id)
    ? item.depends_on_item_id
    : null;
  const dependsOnItem = dependsOnItemId !== null
    ? (items.find(candidate => candidate.id === dependsOnItemId) ?? null)
    : null;
  const triggerMode = presentScalar(item.trigger_mode);
  return { mesId, sourceId, position, dependsOnItemId, dependsOnItem, triggerMode };
}

export function explicitCommandItem(
  cmd: Pick<NormalizedRecipeCommand, "testItemId">,
  items?: readonly ApiRecipeItem[],
): { mesId: number; item: ApiRecipeItem | null } | null {
  if (cmd.testItemId === null) return null;
  return {
    mesId: cmd.testItemId,
    item: items?.find(candidate => candidate.id === cmd.testItemId) ?? null,
  };
}

export function isProvenanceMarker(item: { code?: string; expected?: Record<string, unknown> }): boolean {
  return item.expected?.role === "provenance_only" || item.code === "MES-SOURCE-MARKER";
}

export type PlanCopySourceMeta = {
  label?: string;
  routeId?: number;
  routeCode?: string;
  routeRevision?: number;
  recipeId?: number;
  recipeCode?: string;
  recipeRevision?: number;
};

function crossProtocolWarningText(sourceProto: string, targetProto: string): string {
  return `Cross-protocol draft review (${sourceProto} -> ${targetProto}): protocol compatibility is not claimed and route release is blocked until resolved.`;
}

function cleanOptionalText(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed ? trimmed : undefined;
}

function cleanOptionalInt(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isSafeInteger(raw)) return raw;
  return undefined;
}

export function crossProtocolSourceProtocol(
  provenance: PlanCopyProvenance | null | undefined,
  currentTargetProtocol?: string,
): string {
  if (!provenance) return "";
  const rawTarget = cleanOptionalText(currentTargetProtocol) ?? cleanOptionalText(provenance.target_protocol);
  const targetProto = rawTarget ? (protocolCode(rawTarget) ?? rawTarget) : "";
  const sourceProto = provenance.source_protocol ? (protocolCode(provenance.source_protocol) ?? provenance.source_protocol) : "";
  const directProto = provenance.direct_source_protocol ? (protocolCode(provenance.direct_source_protocol) ?? provenance.direct_source_protocol) : "";
  if (sourceProto && (!targetProto || sourceProto !== targetProto)) return sourceProto;
  if (directProto && (!targetProto || directProto !== targetProto)) return directProto;
  return sourceProto || directProto;
}

export function cloneCopyProvenance(raw: unknown, currentTargetProtocol?: string): PlanCopyProvenance | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const sourcePlanId = cleanOptionalText(src.source_plan_id);
  const sourcePlanName = cleanOptionalText(src.source_plan_name);
  const sourceLabel = cleanOptionalText(src.source_label);
  const originPlanId = cleanOptionalText(src.origin_plan_id);
  const originLabel = cleanOptionalText(src.origin_label);
  const sourceRouteId = cleanOptionalInt(src.source_route_id);
  const sourceRouteCode = cleanOptionalText(src.source_route_code);
  const sourceRouteRevision = cleanOptionalInt(src.source_route_revision);
  const sourceRecipeId = cleanOptionalInt(src.source_recipe_id);
  const sourceRecipeCode = cleanOptionalText(src.source_recipe_code);
  const sourceRecipeRevision = cleanOptionalInt(src.source_recipe_revision);
  const rawSourceProto = cleanOptionalText(src.source_protocol);
  const sourceProto = rawSourceProto ? (protocolCode(rawSourceProto) ?? rawSourceProto) : undefined;
  const rawDirectProto = cleanOptionalText(src.direct_source_protocol);
  const directSourceProto = rawDirectProto ? (protocolCode(rawDirectProto) ?? rawDirectProto) : undefined;
  const rawTargetProto = cleanOptionalText(currentTargetProtocol) ?? cleanOptionalText(src.target_protocol);
  const targetProto = rawTargetProto ? (protocolCode(rawTargetProto) ?? rawTargetProto) : undefined;
  const explicitCross = src.cross_protocol === true;
  const crossProtocol = sourceProto && targetProto
    ? sourceProto !== targetProto || Boolean(directSourceProto && directSourceProto !== targetProto)
    : explicitCross;
  const warningSourceProto = (sourceProto && (!targetProto || sourceProto !== targetProto))
    ? sourceProto
    : (directSourceProto && (!targetProto || directSourceProto !== targetProto))
      ? directSourceProto
      : sourceProto;
  const rawWarning = cleanOptionalText(src.cross_protocol_warning);
  const warning = crossProtocol
    ? (currentTargetProtocol && targetProto && warningSourceProto && cleanOptionalText(src.target_protocol) !== targetProto
      ? crossProtocolWarningText(warningSourceProto, targetProto)
      : (rawWarning ?? (warningSourceProto && targetProto ? crossProtocolWarningText(warningSourceProto, targetProto) : undefined)))
    : undefined;
  const reviewStatus = src.review_status === "draft_review" || crossProtocol || Boolean(sourcePlanId || sourceLabel || sourceProto)
    ? "draft_review" as const
    : undefined;
  if (
    !sourcePlanId && !sourcePlanName && !sourceLabel && !originPlanId && !originLabel &&
    sourceRouteId === undefined && !sourceRouteCode &&
    sourceRouteRevision === undefined && sourceRecipeId === undefined && !sourceRecipeCode &&
    sourceRecipeRevision === undefined && !sourceProto && !directSourceProto && !crossProtocol && !warning
  ) {
    return undefined;
  }
  return {
    ...(sourcePlanId ? { source_plan_id: sourcePlanId } : {}),
    ...(sourcePlanName ? { source_plan_name: sourcePlanName } : {}),
    ...(sourceLabel ? { source_label: sourceLabel } : {}),
    ...(originPlanId ? { origin_plan_id: originPlanId } : {}),
    ...(originLabel ? { origin_label: originLabel } : {}),
    ...(sourceRouteId !== undefined ? { source_route_id: sourceRouteId } : {}),
    ...(sourceRouteCode ? { source_route_code: sourceRouteCode } : {}),
    ...(sourceRouteRevision !== undefined ? { source_route_revision: sourceRouteRevision } : {}),
    ...(sourceRecipeId !== undefined ? { source_recipe_id: sourceRecipeId } : {}),
    ...(sourceRecipeCode ? { source_recipe_code: sourceRecipeCode } : {}),
    ...(sourceRecipeRevision !== undefined ? { source_recipe_revision: sourceRecipeRevision } : {}),
    ...(sourceProto ? { source_protocol: sourceProto } : {}),
    ...(directSourceProto ? { direct_source_protocol: directSourceProto } : {}),
    ...(targetProto ? { target_protocol: targetProto } : {}),
    cross_protocol: crossProtocol,
    ...(warning ? { cross_protocol_warning: warning } : {}),
    ...(reviewStatus ? { review_status: reviewStatus } : {}),
  };
}

export function clonePlanLine(line: PlanLine, currentTargetProtocol?: string): PlanLine {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(line.values ?? {})) {
    if (typeof value === "string") values[key] = value;
    else if (value != null) values[key] = String(value);
  }
  const topSourceItemId = typeof line.source_item_id === "string"
    ? line.source_item_id
    : line.source_item_id != null
      ? String(line.source_item_id)
      : undefined;
  const sourceRef = cloneCopyProvenance(line.source_ref, currentTargetProtocol);
  return {
    id: String(line.id ?? ""),
    ...(topSourceItemId !== undefined ? { source_item_id: topSourceItemId } : {}),
    ...(sourceRef ? { source_ref: sourceRef } : {}),
    values,
  };
}

export function copyFunctionPlanToDraft(
  targetPlan: FunctionPlan,
  sourcePlan: FunctionPlan,
  meta?: PlanCopySourceMeta,
): FunctionPlan {
  const directSourceProto = protocolCode(sourcePlan.protocol) ?? sourcePlan.protocol.trim();
  const targetProto = protocolCode(targetPlan.protocol) ?? targetPlan.protocol.trim();
  const upstreamCross = planCrossProtocolWarning(sourcePlan);
  const upstreamProv = upstreamCross ?? cloneCopyProvenance(sourcePlan.copy_provenance);
  const inheritedOriginProto = upstreamCross
    ? (crossProtocolSourceProtocol(upstreamCross, sourcePlan.protocol) || upstreamCross.source_protocol || directSourceProto)
    : directSourceProto;
  const directMismatch = Boolean(directSourceProto && targetProto && directSourceProto !== targetProto);
  const originMismatch = Boolean(inheritedOriginProto && targetProto && inheritedOriginProto !== targetProto);
  const unresolvedUpstream = Boolean(upstreamCross?.cross_protocol && (!targetProto || !inheritedOriginProto || inheritedOriginProto !== targetProto));
  const crossProtocol = directMismatch || originMismatch || unresolvedUpstream;
  const effectiveSourceProto = (originMismatch || unresolvedUpstream) ? inheritedOriginProto : directSourceProto;
  const warningSourceProto = (effectiveSourceProto && (!targetProto || effectiveSourceProto !== targetProto))
    ? effectiveSourceProto
    : directSourceProto;
  const provenance = cloneCopyProvenance({
    source_plan_id: sourcePlan.id,
    source_plan_name: sourcePlan.name,
    source_label: meta?.label,
    ...(upstreamProv ? {
      origin_plan_id: upstreamProv.origin_plan_id ?? upstreamProv.source_plan_id,
      origin_label: upstreamProv.origin_label ?? upstreamProv.source_label,
    } : {}),
    source_route_id: meta?.routeId,
    source_route_code: meta?.routeCode,
    source_route_revision: meta?.routeRevision,
    source_recipe_id: meta?.recipeId,
    source_recipe_code: meta?.recipeCode,
    source_recipe_revision: meta?.recipeRevision,
    source_protocol: effectiveSourceProto,
    ...(directSourceProto && directSourceProto !== effectiveSourceProto ? { direct_source_protocol: directSourceProto } : {}),
    target_protocol: targetProto,
    cross_protocol: crossProtocol,
    cross_protocol_warning: crossProtocol && warningSourceProto && targetProto
      ? crossProtocolWarningText(warningSourceProto, targetProto)
      : upstreamCross?.cross_protocol_warning,
    review_status: "draft_review",
  }, targetProto || undefined);

  const cloneWithOrigin = (line: PlanLine, stripMismatchedProtocol: boolean): PlanLine => {
    const cloned = clonePlanLine(line, targetProto || undefined);
    if (stripMismatchedProtocol) {
      if (Object.hasOwn(cloned.values, "protocol") && cloned.values.protocol !== targetProto) {
        delete cloned.values.protocol;
      }
      if (Object.hasOwn(cloned.values, "rule_type") && cloned.values.rule_type !== targetProto) {
        delete cloned.values.rule_type;
      }
    }
    const lineUpstream = cloneCopyProvenance(line.source_ref);
    const lineOriginProto = lineUpstream?.cross_protocol
      ? (crossProtocolSourceProtocol(lineUpstream, sourcePlan.protocol) || lineUpstream.source_protocol || effectiveSourceProto)
      : effectiveSourceProto;
    const lineCross = Boolean(
      (lineOriginProto && targetProto && lineOriginProto !== targetProto) ||
      directMismatch ||
      crossProtocol,
    );
    const lineWarningSourceProto = (lineOriginProto && (!targetProto || lineOriginProto !== targetProto))
      ? lineOriginProto
      : directSourceProto;
    const lineRef = cloneCopyProvenance({
      ...(provenance ?? {}),
      ...(lineUpstream ? {
        origin_plan_id: lineUpstream.origin_plan_id ?? lineUpstream.source_plan_id ?? provenance?.origin_plan_id,
        origin_label: lineUpstream.origin_label ?? lineUpstream.source_label ?? provenance?.origin_label,
      } : {}),
      source_protocol: lineOriginProto,
      ...(directSourceProto && directSourceProto !== lineOriginProto ? { direct_source_protocol: directSourceProto } : {}),
      target_protocol: targetProto,
      cross_protocol: lineCross,
      cross_protocol_warning: lineCross && lineWarningSourceProto && targetProto
        ? crossProtocolWarningText(lineWarningSourceProto, targetProto)
        : provenance?.cross_protocol_warning,
      review_status: "draft_review",
    }, targetProto || undefined);
    return {
      ...cloned,
      ...(lineRef ? { source_ref: lineRef } : {}),
    };
  };

  return {
    ...targetPlan,
    commands: sourcePlan.commands.map(line => cloneWithOrigin(line, true)),
    points: sourcePlan.points.map(line => cloneWithOrigin(line, false)),
    frames: sourcePlan.frames.map(line => cloneWithOrigin(line, false)),
    ...(provenance ? { copy_provenance: provenance } : {}),
  };
}

export function updatePlanProtocol(plan: FunctionPlan, nextProtocol: string): FunctionPlan {
  const targetProto = protocolCode(nextProtocol) ?? nextProtocol.trim();
  const copyProvenance = cloneCopyProvenance(plan.copy_provenance, targetProto);
  return {
    ...plan,
    protocol: nextProtocol,
    commands: plan.commands.map(line => (line.source_ref ? clonePlanLine(line, targetProto) : line)),
    points: plan.points.map(line => (line.source_ref ? clonePlanLine(line, targetProto) : line)),
    frames: plan.frames.map(line => (line.source_ref ? clonePlanLine(line, targetProto) : line)),
    ...(copyProvenance ? { copy_provenance: copyProvenance } : {}),
  };
}

export function planCrossProtocolWarning(
  plan: FunctionPlan | null | undefined,
  fallbackProtocol?: string,
): PlanCopyProvenance | null {
  if (!plan || typeof plan !== "object") return null;
  const rawTarget = (typeof plan.protocol === "string" && plan.protocol.trim()) ? plan.protocol : (fallbackProtocol ?? "");
  const targetProto = protocolCode(rawTarget) ?? rawTarget.trim();
  const candidates: (PlanCopyProvenance | undefined)[] = [
    cloneCopyProvenance(plan.copy_provenance, targetProto || undefined),
    ...(["commands", "points", "frames"] as const).flatMap(grid =>
      Array.isArray(plan[grid]) ? plan[grid].map(line => cloneCopyProvenance(line?.source_ref, targetProto || undefined)) : [],
    ),
  ];
  for (const candidate of candidates) {
    if (candidate?.cross_protocol) return candidate;
  }
  return null;
}

export function hasCrossProtocolCopy(
  plan: FunctionPlan | null | undefined,
  fallbackProtocol?: string,
): boolean {
  return planCrossProtocolWarning(plan, fallbackProtocol) !== null;
}

export type ReviewedCopyRef = {
  recipe_id: number;
  recipe_revision: number;
};

export type RouteCopyReviewStatus =
  | "eligible"
  | "cross_protocol"
  | "chained_copy"
  | "incomplete_provenance"
  | "row_provenance_mismatch"
  | "incomplete_details";

export type RouteCopyReviewCommand = {
  position: number;
  rowId: string;
  mesId: number | null;
  sourceId: string;
  sourceItemId: string;
  testItemId: number | null;
  commandGroup: number | null;
  sourceOrder: number | null;
  serialNumber: string;
  commandCode: string;
  commandTitle: string;
  executionWay: string;
  dataLength: number | null;
  writeData: string;
  waitTimeRaw: string;
  waitTimeUnit: "unverified" | "ms" | null;
  registerId: string;
  registerLength: string;
  register: string;
  controlId: string;
  remark: string;
  delayMs: number | null;
  timeoutMs: number | null;
  retryCount: number | null;
  portRole: string;
  extraParams: readonly [string, string][];
};

export type RouteCopyReviewStep = {
  stepId: number;
  position: number;
  process: string;
  stepName: string;
  recipeId: number | null;
  recipeCode: string;
  recipeRevision: number | null;
  ruleType: string;
  sourceLabel: string;
  sourceProtocol: string;
  targetProtocol: string;
  provenance: PlanCopyProvenance | null;
  status: RouteCopyReviewStatus;
  detailIssues: string[];
  commands: RouteCopyReviewCommand[];
  points: PlanLine[];
  frames: PlanLine[];
};

export type RouteCopyStepInput = {
  id: number;
  position: number;
  process: string;
  name: string;
  enabled?: boolean;
  recipe_version_id?: number | null;
  recipe: {
    id?: number;
    code?: string;
    revision?: number;
    commands?: readonly ApiRecipeCommand[];
    parameters?: RecipeParameters;
  } | null;
};

function rowHasSourceRef(line: PlanLine | null | undefined): boolean {
  return Boolean(line && typeof line.source_ref === "object" && line.source_ref !== null);
}

function planHasCopyMarkers(plan: FunctionPlan | null | undefined): boolean {
  if (!plan || typeof plan !== "object") return false;
  if (plan.copy_provenance && typeof plan.copy_provenance === "object") return true;
  for (const grid of ["commands", "points", "frames"] as const) {
    if (Array.isArray(plan[grid]) && plan[grid].some(rowHasSourceRef)) return true;
  }
  return false;
}

function planValueAsString(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  return String(raw);
}

function textFieldMatchesPlan(
  planValues: Record<string, unknown>,
  planKey: string,
  tpl: Record<string, unknown>,
  tplKey: string,
  allowNullWhenEmpty: boolean,
): boolean {
  if (!Object.hasOwn(tpl, tplKey)) return false;
  const planHas = Object.hasOwn(planValues, planKey);
  const planStr = planHas ? planValueAsString(planValues[planKey]) : "";
  const tplRaw = tpl[tplKey];
  if (planStr !== "") {
    return typeof tplRaw === "string" && tplRaw === planStr;
  }
  if (tplRaw === "") return true;
  return allowNullWhenEmpty && tplRaw === null;
}

function intFieldMatchesPlan(
  planValues: Record<string, unknown>,
  planKey: string,
  tpl: Record<string, unknown>,
  tplKey: string,
): boolean {
  if (!Object.hasOwn(tpl, tplKey)) return false;
  const rawPlan = planValues[planKey];
  const planInt = rawPlan !== undefined && rawPlan !== null && String(rawPlan).trim() !== ""
    ? parseNonNegativeInt(rawPlan)
    : null;
  const tplRaw = tpl[tplKey];
  if (planInt !== null) {
    return parseNonNegativeInt(tplRaw) === planInt;
  }
  return tplRaw === null || tplRaw === "";
}

function orderAliasMatchesPlan(
  planValues: Record<string, unknown>,
  tpl: Record<string, unknown>,
): boolean {
  if (!Object.hasOwn(tpl, "group_index")) return false;
  const planKeys = ["GROUPINDEX", "Execution Order"] as const;
  const tplKeys = ["group_index", "source_order", "execution_order"] as const;
  const rawPlan = planKeys
    .map(key => planValues[key])
    .find(val => val !== undefined && val !== null && String(val).trim() !== "");
  const planInt = rawPlan !== undefined ? parseNonNegativeInt(rawPlan) : null;
  const presentTplKeys = tplKeys.filter(key => Object.hasOwn(tpl, key));
  if (presentTplKeys.length === 0) return false;
  const displayed = resolvedTemplateOrder(tpl);
  if (planInt !== null) {
    if (displayed !== planInt) return false;
    return presentTplKeys.every(key => {
      const val = tpl[key];
      return val === null || parseNonNegativeInt(val) === planInt;
    });
  }
  if (displayed !== null) return false;
  return presentTplKeys.every(key => tpl[key] === null || tpl[key] === "");
}

function validateCopiedCommandDetails(
  validPlan: FunctionPlan | undefined,
  rawCommandsProp: readonly ApiRecipeCommand[] | undefined,
  readableCmds: readonly ApiRecipeCommand[] | undefined,
  rule: string,
): string[] {
  const issues: string[] = [];
  if (!validPlan) {
    issues.push("function_plan");
    return issues;
  }
  const expectedCount = validPlan.commands.length;
  if (rawCommandsProp !== undefined && !readableCmds) {
    issues.push("commands");
    return issues;
  }
  if (expectedCount > 0 && (!readableCmds || readableCmds.length !== expectedCount)) {
    issues.push(`commands (${readableCmds ? readableCmds.length : 0} != ${expectedCount})`);
    return issues;
  }
  if (readableCmds !== undefined && readableCmds.length !== expectedCount) {
    issues.push(`commands (${readableCmds.length} != ${expectedCount})`);
    return issues;
  }
  if (expectedCount === 0 || !readableCmds) return issues;

  const planLineById = new Map<string, PlanLine>();
  for (let i = 0; i < validPlan.commands.length; i += 1) {
    const line = validPlan.commands[i];
    const pid = exactString(line.id).trim();
    if (!pid || planLineById.has(pid)) {
      issues.push(`plan#${i + 1}: row_id`);
      return issues;
    }
    planLineById.set(pid, line);
  }

  const orderedPlan = sortPlanCommands(validPlan.commands);
  const orderedRaw = readableCmds.map((cmd, index) => ({ cmd, index })).sort((a, b) => {
    if (a.cmd.position !== b.cmd.position) return a.cmd.position - b.cmd.position;
    const idA = a.cmd.id ?? Number.MAX_SAFE_INTEGER;
    const idB = b.cmd.id ?? Number.MAX_SAFE_INTEGER;
    return idA !== idB ? idA - idB : a.index - b.index;
  });

  const seenPositions = new Set<number>();
  const seenRowIds = new Set<string>();
  const textChecks: readonly [string, string, boolean][] = [
    ["Command title", "command_title", true],
    ["Write Data", "write_data", false],
    ["Wait Time", "wait_time", true],
    ["Register ID", "register_id", true],
    ["Register Length", "register_length", true],
    ["Register", "register", true],
    ["Control ID", "control_id", true],
    ["Remark", "remark", true],
    ["Serial number", "serial_number", true],
  ];

  for (let idx = 0; idx < orderedRaw.length; idx += 1) {
    const raw = orderedRaw[idx].cmd;
    const expectedEntry = orderedPlan[idx];
    const posLabel = `#${Number.isSafeInteger(raw.position) ? raw.position : idx + 1}`;
    if (!Number.isSafeInteger(raw.position) || raw.position <= 0 || seenPositions.has(raw.position)) {
      issues.push(`${posLabel}: position`);
      continue;
    }
    seenPositions.add(raw.position);

    if (!isPlainRecord(raw.request_template)) {
      issues.push(`${posLabel}: request_template`);
      continue;
    }
    const t = raw.request_template;
    const rowId = Object.hasOwn(t, "row_id") && typeof t.row_id === "string" ? t.row_id.trim() : "";
    if (!rowId) {
      issues.push(`${posLabel}: row_id`);
      continue;
    }
    const planLine = planLineById.get(rowId);
    if (!planLine || seenRowIds.has(rowId)) {
      issues.push(`${rowId}: row_id`);
      continue;
    }
    seenRowIds.add(rowId);

    const rowBadFields: string[] = [];
    if (expectedEntry && raw.position !== expectedEntry.position) {
      rowBadFields.push(`position (${raw.position} != ${expectedEntry.position})`);
    }
    if (expectedEntry && expectedEntry.rowId !== rowId) {
      rowBadFields.push(`row_id (${rowId} != ${expectedEntry.rowId})`);
    }

    const v = (planLine.values ?? {}) as Record<string, unknown>;
    const expectedSrcId = sourceId(planLine);
    if (!Object.hasOwn(t, "source_id") || typeof t.source_id !== "string" || t.source_id !== expectedSrcId) {
      rowBadFields.push("source_id");
    }

    const planCmdId = planValueAsString(v["Command ID"]);
    if (typeof raw.command_code !== "string" || raw.command_code === "" || raw.command_code !== planCmdId) {
      rowBadFields.push("Command ID");
    }

    const planWay = planValueAsString(v["Execution Way"]);
    if (!Object.hasOwn(t, "execution_way") || typeof t.execution_way !== "string" || t.execution_way !== planWay) {
      rowBadFields.push("Execution Way");
    }

    for (const [planKey, tplKey, allowNull] of textChecks) {
      if (!textFieldMatchesPlan(v, planKey, t, tplKey, allowNull)) {
        rowBadFields.push(planKey);
      }
    }

    if (!Object.hasOwn(t, "wait_time_unit") || t.wait_time_unit !== null) {
      rowBadFields.push("Wait Time (wait_time_unit)");
    }

    if (!intFieldMatchesPlan(v, "CMDGROUP", t, "cmdgroup")) {
      rowBadFields.push("CMDGROUP");
    }
    if (!orderAliasMatchesPlan(v, t)) {
      rowBadFields.push("Execution Order");
    }
    if (!intFieldMatchesPlan(v, "Data Length", t, "data_length")) {
      rowBadFields.push("Data Length");
    }

    const planSrcItem = planValueAsString(v.source_item_id) || planValueAsString(planLine.source_item_id);
    const tplHasSrcItem = Object.hasOwn(t, "source_item_id");
    const tplSrcItem = tplHasSrcItem ? t.source_item_id : undefined;
    const srcItemOk = tplHasSrcItem && (planSrcItem !== ""
      ? (typeof tplSrcItem === "string" && tplSrcItem === planSrcItem)
      : (tplSrcItem === null || tplSrcItem === ""));
    if (!srcItemOk) {
      rowBadFields.push("source_item_id");
    }

    for (const protoKey of ["protocol", "rule_type"] as const) {
      const rawProto = Object.hasOwn(t, protoKey) && typeof t[protoKey] === "string"
        ? cleanOptionalText(t[protoKey])
        : undefined;
      if (!rawProto || (rule && (protocolCode(rawProto) ?? rawProto) !== rule)) {
        rowBadFields.push(protoKey);
      }
    }

    if (rowBadFields.length > 0) {
      issues.push(`${rowId}: ${rowBadFields.join(", ")}`);
    }
  }

  return issues;
}

function samePinnedSource(a: PlanCopyProvenance, b: PlanCopyProvenance): boolean {
  return (
    a.source_route_id === b.source_route_id &&
    a.source_route_revision === b.source_route_revision &&
    a.source_recipe_id === b.source_recipe_id &&
    a.source_recipe_revision === b.source_recipe_revision &&
    a.source_plan_id === b.source_plan_id &&
    a.source_protocol === b.source_protocol &&
    a.target_protocol === b.target_protocol &&
    a.cross_protocol === b.cross_protocol &&
    a.review_status === b.review_status &&
    !b.origin_plan_id
  );
}

export function inspectRouteCopiedSteps(steps: readonly RouteCopyStepInput[]): RouteCopyReviewStep[] {
  const results: RouteCopyReviewStep[] = [];
  for (const step of steps) {
    if (step.enabled === false || !step.recipe) continue;
    const plan = step.recipe.parameters?.function_plan;
    if (!planHasCopyMarkers(plan)) continue;

    const rawRule = cleanOptionalText(step.recipe.parameters?.rule_type) ?? "";
    const rule = rawRule ? (protocolCode(rawRule) ?? rawRule) : "";
    const rawPlanProto = cleanOptionalText(plan?.protocol) ?? "";
    const planProto = rawPlanProto ? (protocolCode(rawPlanProto) ?? rawPlanProto) : "";
    const rawPinnedTarget = cleanOptionalText(step.recipe.parameters?.copy_target_rule);
    const pinnedTarget = rawPinnedTarget ? (protocolCode(rawPinnedTarget) ?? rawPinnedTarget) : undefined;
    const targetProto = planProto || rule;
    const provenance = cloneCopyProvenance(plan?.copy_provenance, targetProto || undefined) ?? null;
    const crossWarning = planCrossProtocolWarning(plan, rule || undefined);

    const validPlan = storedFunctionPlan(step.recipe.parameters);
    const readableCmds = readableRecipeCommands(step.recipe.commands);
    const rawCommands = validPlan ? validPlan.commands : (Array.isArray(plan?.commands) ? plan.commands : []);
    const rawPoints = validPlan ? validPlan.points : (Array.isArray(plan?.points) ? plan.points : []);
    const rawFrames = validPlan ? validPlan.frames : (Array.isArray(plan?.frames) ? plan.frames : []);
    const allGridRows = [...rawCommands, ...rawPoints, ...rawFrames];

    const hasOriginChain = Boolean(
      provenance?.origin_plan_id ||
      allGridRows.some(line => Boolean(cleanOptionalText((line?.source_ref as Record<string, unknown> | undefined)?.origin_plan_id))),
    );

    const recipeId = typeof step.recipe.id === "number" && Number.isSafeInteger(step.recipe.id)
      ? step.recipe.id
      : (typeof step.recipe_version_id === "number" && Number.isSafeInteger(step.recipe_version_id) ? step.recipe_version_id : null);
    const recipeRevision = typeof step.recipe.revision === "number" && Number.isSafeInteger(step.recipe.revision)
      ? step.recipe.revision
      : null;

    const detailIssues = validateCopiedCommandDetails(validPlan, step.recipe.commands, readableCmds, rule);
    const hasIncompleteDetails = detailIssues.length > 0;

    let status: RouteCopyReviewStatus = "eligible";
    if (
      crossWarning !== null ||
      (pinnedTarget !== undefined && (!rule || pinnedTarget !== rule)) ||
      (provenance?.cross_protocol === true) ||
      (provenance?.direct_source_protocol && rule && provenance.direct_source_protocol !== rule)
    ) {
      status = "cross_protocol";
    } else if (hasOriginChain) {
      status = "chained_copy";
    } else if (
      !provenance ||
      !rule ||
      !planProto ||
      planProto !== rule ||
      provenance.source_protocol !== rule ||
      provenance.target_protocol !== rule ||
      provenance.cross_protocol !== false ||
      provenance.review_status !== "draft_review" ||
      provenance.source_route_id === undefined ||
      provenance.source_route_revision === undefined ||
      provenance.source_recipe_id === undefined ||
      provenance.source_recipe_revision === undefined ||
      !provenance.source_plan_id ||
      recipeId === null ||
      recipeRevision === null
    ) {
      status = "incomplete_provenance";
    } else if (hasIncompleteDetails) {
      status = "incomplete_details";
    } else {
      const badRow = allGridRows.some(line => {
        const lineRef = cloneCopyProvenance(line?.source_ref, targetProto || undefined);
        if (!lineRef || !samePinnedSource(provenance, lineRef)) return true;
        const vals = line?.values ?? {};
        for (const key of ["protocol", "rule_type"] as const) {
          const val = cleanOptionalText(vals[key]);
          if (val && (protocolCode(val) ?? val) !== rule) return true;
        }
        return false;
      });
      if (badRow) status = "row_provenance_mismatch";
    }

    const knownTemplateKeys = new Set([
      "row_id", "source_id", "source_item_id", "protocol", "rule_type",
      "cmdgroup", "group_index", "source_order", "execution_order",
      "serial_number", "command_title", "execution_way", "data_length",
      "write_data", "wait_time", "wait_time_unit",
      "register_id", "register_length", "register", "control_id", "remark",
    ]);
    const knownPlanValueKeys = new Set([
      "ID", "source_item_id", "protocol", "rule_type",
      "CMDGROUP", "GROUPINDEX", "Execution Order",
      "Serial number", "Command ID", "Command title", "Execution Way",
      "Data Length", "Write Data", "Wait Time",
      "Register ID", "Register Length", "Register", "Control ID", "Remark",
    ]);
    const formatExtraValue = (value: unknown): string | null => {
      if (value === null || value === undefined || value === "") return null;
      if (typeof value === "string") return value;
      if (typeof value === "number" || typeof value === "boolean") return String(value);
      if (Array.isArray(value)) return value.length > 0 ? JSON.stringify(value) : null;
      if (typeof value === "object") {
        const keys = Object.keys(value as Record<string, unknown>);
        return keys.length > 0 ? JSON.stringify(value) : null;
      }
      return null;
    };

    const planLineById = new Map<string, PlanLine>();
    if (validPlan) {
      for (const line of validPlan.commands) planLineById.set(line.id, line);
    }

    const orderedCommands: RouteCopyReviewCommand[] = readableCmds && readableCmds.length > 0
      ? (() => {
          const orderedRaw = readableCmds.map((cmd, index) => ({ cmd, index })).sort((a, b) => {
            if (a.cmd.position !== b.cmd.position) return a.cmd.position - b.cmd.position;
            const idA = a.cmd.id ?? Number.MAX_SAFE_INTEGER;
            const idB = b.cmd.id ?? Number.MAX_SAFE_INTEGER;
            return idA !== idB ? idA - idB : a.index - b.index;
          });
          const normalized = fromRecipeCommands(readableCmds);
          return normalized.map((cmd, idx) => {
            const raw = orderedRaw[idx]?.cmd;
            const extraParams: [string, string][] = [];
            const seenExtra = new Set<string>();
            if (raw && isPlainRecord(raw.request_template)) {
              for (const [k, v] of Object.entries(raw.request_template)) {
                if (knownTemplateKeys.has(k)) continue;
                const formatted = formatExtraValue(v);
                if (formatted !== null) {
                  extraParams.push([k, formatted]);
                  seenExtra.add(k);
                }
              }
            }
            if (raw && isPlainRecord(raw.response_schema)) {
              const formatted = formatExtraValue(raw.response_schema);
              if (formatted !== null) {
                extraParams.push(["response_schema", formatted]);
                seenExtra.add("response_schema");
              }
            }
            const matchingPlan = planLineById.get(cmd.rowId);
            if (matchingPlan) {
              for (const [k, v] of Object.entries(matchingPlan.values)) {
                if (knownPlanValueKeys.has(k) || seenExtra.has(k)) continue;
                const formatted = formatExtraValue(v);
                if (formatted !== null) {
                  extraParams.push([k, formatted]);
                  seenExtra.add(k);
                }
              }
            }
            const rawTemplate = raw && isPlainRecord(raw.request_template) ? raw.request_template : null;
            const reviewWaitTimeRaw = rawTemplate && typeof rawTemplate.wait_time === "string"
              ? rawTemplate.wait_time
              : "";
            const reviewWaitTimeUnit: NormalizedRecipeCommand["waitTimeUnit"] = reviewWaitTimeRaw !== ""
              ? (rawTemplate?.wait_time_unit === "ms" ? "ms" : "unverified")
              : null;
            return {
              position: cmd.position,
              rowId: cmd.sourceId || cmd.rowId,
              mesId: cmd.mesId,
              sourceId: cmd.sourceId || cmd.rowId,
              sourceItemId: cmd.sourceItemId,
              testItemId: cmd.testItemId,
              commandGroup: cmd.commandGroup,
              sourceOrder: cmd.sourceOrder,
              serialNumber: cmd.serialNumber,
              commandCode: cmd.commandCode,
              commandTitle: cmd.commandTitle,
              executionWay: cmd.executionWay,
              dataLength: cmd.dataLength,
              writeData: cmd.writeData,
              waitTimeRaw: reviewWaitTimeRaw,
              waitTimeUnit: reviewWaitTimeUnit,
              registerId: cmd.registerId,
              registerLength: cmd.registerLength,
              register: cmd.register,
              controlId: cmd.controlId,
              remark: cmd.remark,
              delayMs: typeof raw?.delay_ms === "number" && Number.isFinite(raw.delay_ms) ? raw.delay_ms : null,
              timeoutMs: typeof raw?.timeout_ms === "number" && Number.isFinite(raw.timeout_ms) ? raw.timeout_ms : null,
              retryCount: typeof raw?.retry_count === "number" && Number.isFinite(raw.retry_count) ? raw.retry_count : null,
              portRole: typeof raw?.port_role === "string" ? raw.port_role : "",
              extraParams,
            };
          });
        })()
      : [];

    const sourceParts: string[] = [];
    if (provenance?.source_route_code || provenance?.source_route_id !== undefined) {
      const routeLabel = provenance.source_route_code ?? `#${provenance.source_route_id}`;
      sourceParts.push(provenance.source_route_revision !== undefined ? `${routeLabel} · R${provenance.source_route_revision}` : routeLabel);
    }
    if (provenance?.source_recipe_code || provenance?.source_recipe_id !== undefined) {
      const recLabel = provenance.source_recipe_code ?? `#${provenance.source_recipe_id}`;
      const revText = provenance.source_recipe_revision !== undefined ? ` · R${provenance.source_recipe_revision}` : "";
      const idText = provenance.source_recipe_id !== undefined ? ` (#${provenance.source_recipe_id})` : "";
      sourceParts.push(`${recLabel}${revText}${idText}`);
    }
    if (provenance?.source_plan_name || provenance?.source_plan_id) {
      sourceParts.push(provenance.source_plan_name || provenance.source_plan_id || "");
    }
    const sourceLabel = provenance?.source_label || sourceParts.filter(Boolean).join(" / ") || "—";
    const sourceProto = (crossWarning ? crossProtocolSourceProtocol(crossWarning, targetProto || undefined) : "") ||
      provenance?.source_protocol || "—";

    results.push({
      stepId: step.id,
      position: step.position,
      process: step.process,
      stepName: step.name,
      recipeId,
      recipeCode: step.recipe.code ?? "",
      recipeRevision,
      ruleType: rule,
      sourceLabel,
      sourceProtocol: sourceProto,
      targetProtocol: targetProto || provenance?.target_protocol || "—",
      provenance,
      status,
      detailIssues,
      commands: orderedCommands,
      points: rawPoints,
      frames: rawFrames,
    });
  }
  return results;
}

export function buildReviewedCopiesPayload(
  items: readonly RouteCopyReviewStep[],
): Record<string, ReviewedCopyRef> | undefined {
  if (items.length === 0) return undefined;
  const payload: Record<string, ReviewedCopyRef> = {};
  for (const item of items) {
    if (item.recipeId === null || item.recipeRevision === null) return undefined;
    payload[String(item.stepId)] = {
      recipe_id: item.recipeId,
      recipe_revision: item.recipeRevision,
    };
  }
  return payload;
}

export function copiedStepsSignature(steps: readonly RouteCopyStepInput[]): string {
  return inspectRouteCopiedSteps(steps)
    .map(item => `${item.stepId}:${item.recipeId ?? "x"}:${item.recipeRevision ?? "x"}:${item.status}`)
    .join("|");
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isReadablePlanValue(value: unknown): boolean {
  return value === null || value === undefined || typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function isReadablePlanLine(line: unknown): line is PlanLine {
  if (!isPlainRecord(line) || typeof line.id !== "string" || !isPlainRecord(line.values)) return false;
  if (
    line.source_item_id !== undefined &&
    line.source_item_id !== null &&
    typeof line.source_item_id !== "string" &&
    typeof line.source_item_id !== "number"
  ) {
    return false;
  }
  return Object.values(line.values).every(isReadablePlanValue);
}

export function readablePlanLines(lines: unknown): readonly PlanLine[] | undefined {
  return Array.isArray(lines) && lines.every(isReadablePlanLine) ? lines : undefined;
}

function isReadableRecipeCommand(cmd: unknown): cmd is ApiRecipeCommand {
  if (!isPlainRecord(cmd)) return false;
  if (typeof cmd.position !== "number" || !Number.isFinite(cmd.position)) return false;
  if (typeof cmd.command_code !== "string") return false;
  if (cmd.request_template !== undefined && cmd.request_template !== null && !isPlainRecord(cmd.request_template)) {
    return false;
  }
  return true;
}

export function readableRecipeCommands(commands: unknown): readonly ApiRecipeCommand[] | undefined {
  return Array.isArray(commands) && commands.every(isReadableRecipeCommand) ? commands : undefined;
}

export function storedFunctionPlan(parameters?: RecipeParameters): FunctionPlan | undefined {
  const plan = isPlainRecord(parameters) ? parameters.function_plan : undefined;
  if (
    !isPlainRecord(plan) ||
    typeof plan.id !== "string" ||
    (plan.name !== undefined && typeof plan.name !== "string") ||
    (plan.protocol !== undefined && typeof plan.protocol !== "string") ||
    !readablePlanLines(plan.commands) ||
    !readablePlanLines(plan.points) ||
    !readablePlanLines(plan.frames)
  ) {
    return undefined;
  }
  return plan as FunctionPlan;
}

export function recipeToFunctionPlan(
  recipe: {
    code?: string;
    commands?: readonly ApiRecipeCommand[];
    parameters?: RecipeParameters;
    legacy_provenance?: RecipeProvenance;
  } | null | undefined,
  fallbackName: string,
): FunctionPlan {
  const stored = storedFunctionPlan(recipe?.parameters);
  if (stored) {
    const fallbackRule = typeof recipe?.parameters?.rule_type === "string" ? recipe.parameters.rule_type : "";
    const resolvedProtocol = typeof stored.protocol === "string" ? stored.protocol : fallbackRule;
    const copyProvenance = cloneCopyProvenance(stored.copy_provenance, resolvedProtocol || undefined);
    return {
      id: stored.id,
      name: typeof stored.name === "string" ? stored.name : "",
      ...(Object.hasOwn(stored,"english")?{english:stored.english}:{}),
      protocol: resolvedProtocol,
      commands: stored.commands.map(line => clonePlanLine(line, resolvedProtocol || undefined)),
      points: stored.points.map(line => clonePlanLine(line, resolvedProtocol || undefined)),
      frames: stored.frames.map(line => clonePlanLine(line, resolvedProtocol || undefined)),
      ...(copyProvenance ? { copy_provenance: copyProvenance } : {}),
    };
  }
  const commands = readableRecipeCommands(recipe?.commands);
  if (commands && commands.length > 0) {
    const rows = fromRecipeCommands(commands);
    const paramRule = typeof recipe?.parameters?.rule_type === "string" ? recipe.parameters.rule_type : undefined;
    const rule = paramRule ?? rows[0]?.ruleType ?? rows[0]?.protocol ?? "";
    const sourcePlanId = typeof recipe?.legacy_provenance?.source_plan_id === "string" ? recipe.legacy_provenance.source_plan_id : "";
    const recipeCode = typeof recipe?.code === "string" ? recipe.code : "";
    return {
      id: sourcePlanId || recipeCode || crypto.randomUUID(),
      name: recipeCode || fallbackName,
      english: "",
      protocol: protocolCode(rule) ?? rule,
      commands: rows.map(cmd => {
        const values: Record<string, string> = {
          "Command ID": cmd.commandCode,
          "Execution Way": cmd.executionWay,
        };
        if (cmd.serialNumber !== "") values["Serial number"] = cmd.serialNumber;
        if (cmd.commandTitle !== "") values["Command title"] = cmd.commandTitle;
        if (cmd.dataLength !== null) values["Data Length"] = String(cmd.dataLength);
        if (cmd.writeData !== "") values["Write Data"] = cmd.writeData;
        if (cmd.commandGroup !== null) values["CMDGROUP"] = String(cmd.commandGroup);
        if (cmd.sourceOrder !== null) {
          values["Execution Order"] = String(cmd.sourceOrder);
          values.GROUPINDEX = String(cmd.sourceOrder);
        }
        values.ID = cmd.sourceId || cmd.rowId;
        if (cmd.sourceItemId !== "") values.source_item_id = cmd.sourceItemId;
        if (cmd.waitTimeRaw !== "") values["Wait Time"] = cmd.waitTimeRaw;
        if (cmd.registerId !== "") values["Register ID"] = cmd.registerId;
        if (cmd.registerLength !== "") values["Register Length"] = cmd.registerLength;
        if (cmd.register !== "") values["Register"] = cmd.register;
        if (cmd.controlId !== "") values["Control ID"] = cmd.controlId;
        if (cmd.remark !== "") values["Remark"] = cmd.remark;
        return { id: cmd.rowId, values };
      }),
      points: [],
      frames: [],
    };
  }
  return { id: crypto.randomUUID(), name: fallbackName, english: "", protocol: "", commands: [], points: [], frames: [] };
}

export function validateOfficialFunctionPlan(
  plan: FunctionPlan, original?:FunctionPlan,
): { ok: true; plan: FunctionPlan } | { ok: false; message: string; focus?:PlanField } {
  const id = plan.id.trim();
  if (!id || id.length > 128) return { ok: false, message: "Periksa nama, protokol, dan baris Function Plan." };
  const fieldIssue=validatePlanFields(plan,original);
  if(fieldIssue)return {ok:false,...fieldIssue};
  const rule = protocolCode(plan.protocol);
  if (!rule) return { ok: false, message: "Pilih Command Type dari katalog protokol.", focus:{tab:"detail",field:"protocol"} };
  const seen = new Set<string>();
  const seenRuntimeIds = new Set<string>();
  for (const [index,line] of plan.commands.entries()) {
    const rowId = exactString(line.id).trim();
    const explicitSourceId = Object.hasOwn(line.values ?? {}, "ID") ? exactString(line.values.ID) : exactString(line.id);
    if (!rowId || rowId.length > 128 || seenRuntimeIds.has(rowId)) {
      return { ok: false, message: "ID runtime baris perintah (row_id) tidak valid atau ganda. Simpan ditolak agar urutan dan tautan item uji tidak rusak.", focus: { tab: "commands", index, field: "source_row_id" } };
    }
    if (!explicitSourceId.trim() || explicitSourceId.length > 128 || seen.has(explicitSourceId)) {
      return { ok: false, message: "ID baris asal wajib diisi dan unik pada tiap daftar.", focus: { tab: "commands", index, field: "source_row_id" } };
    }
    seenRuntimeIds.add(rowId);
    seen.add(explicitSourceId);
    if (!Object.values(line.values ?? {}).some(value => exactString(value).trim())) return { ok: false, message: "Hapus atau lengkapi baris kosong pada Function Plan sebelum menyimpan.",focus:{tab:"commands",index,field:"Command ID"} };
  }
  const cmdIssue = validatePlanCommands(plan.commands);
  if (cmdIssue) return { ok: false, message: cmdIssue.message,focus:{tab:"commands",index:cmdIssue.index,field:cmdIssue.field} };
  for (const [index,line] of plan.commands.entries()) {
    const v = line.values ?? {};
    if ((Object.hasOwn(v, "protocol") && v.protocol !== rule) || (Object.hasOwn(v, "rule_type") && v.rule_type !== rule)) {
      return { ok: false, message: "Protokol baris perintah harus cocok dengan Command Type Function Plan.",focus:{tab:"detail",field:"protocol"} };
    }
    const grp = exactString(v.CMDGROUP);
    if (grp !== "" && !/^[0-9]{1,15}$/.test(grp)) {
      return { ok: false, message: "CMDGROUP harus bilangan bulat nol atau lebih.",focus:{tab:"commands",index,field:"CMDGROUP"} };
    }
    const ord = exactString(v["Execution Order"]);
    if (ord !== "" && !/^[0-9]{1,15}$/.test(ord)) {
      return { ok: false, message: "Execution Order harus bilangan bulat nol atau lebih.",focus:{tab:"commands",index,field:"Execution Order"} };
    }
    const groupIndexValue = exactString(v.GROUPINDEX);
    if (groupIndexValue !== "" && !/^[0-9]{1,15}$/.test(groupIndexValue)) {
      return { ok: false, message: "GROUPINDEX harus bilangan bulat nol atau lebih.",focus:{tab:"commands",index,field:"GROUPINDEX"} };
    }
  }
  const copyProvenance = cloneCopyProvenance(plan.copy_provenance, rule);
  return {
    ok: true,
    plan: {
      id: plan.id,
      name: plan.name,
      ...(Object.hasOwn(plan,"english")?{english:plan.english}:{}),
      protocol: rule,
      commands: plan.commands.map(line => clonePlanLine(line, rule)),
      points: plan.points.map(line => clonePlanLine(line, rule)),
      frames: plan.frames.map(line => clonePlanLine(line, rule)),
      ...(copyProvenance ? { copy_provenance: copyProvenance } : {}),
    },
  };
}
