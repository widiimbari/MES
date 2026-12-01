import {
  commandSequenceRow,
  fromRecipeCommands,
  isProvenanceMarker,
  parseNonNegativeInt,
  planCrossProtocolWarning,
  preflightCommandSequence,
  readablePlanLines,
  readableRecipeCommands,
  sortPlanCommands,
  storedFunctionPlan,
  toRecipeCommands,
  type ApiRecipeCommand,
  type ApiRecipeItem,
  type NormalizedRecipeCommand,
  type RecipeExecutionProfile,
  type RecipeParameters,
  type CommandSequenceRow,
} from "./commandSequence.ts";
import { isPowerCheckSoftware } from "./powerCheck.ts";
import { protocolCode } from "./protocolCatalog.ts";
import { frameLimits, pointOptions, type PlanLine } from "./technics.ts";

/**
 * Explicit plugin/software identity resolved ONLY from `step_settings.function_software`.
 * Never guessed from process codes (`PRC-09`, `PRC-10`, `PRC-15`) or step names.
 */
export type StationPluginKind =
  | "function_test"
  | "model_test"
  | "bench_test"
  | "power_check"
  | "unknown";

/**
 * High-level configuration classification kept separate from process identity.
 */
export type StationSchemaKind =
  | "function_test"
  | "model_test"
  | "bench_test"
  | "power_check"
  | "command_list"
  | "unknown";

export type StationSchemaDescriptor = {
  kind: StationSchemaKind;
  badgeKey: string;
  pimsPluginRef: string;
  pimsTables: string;
  primaryTab: "commands" | "points" | "frames" | "detail";
  sequencePreviewSupported: boolean;
};

export const stationSchemaCatalog: Readonly<Record<StationSchemaKind, StationSchemaDescriptor>> = {
  function_test: {
    kind: "function_test",
    badgeKey: "Plugin FunctionTest / BatchCommu (Daftar Perintah)",
    pimsPluginRef: "FunctionTest / BatchCommu.dll",
    pimsTables: "PRO_FUNPLAN + PRO_FUNPLANMX (Parameter List)",
    primaryTab: "commands",
    sequencePreviewSupported: true,
  },
  model_test: {
    kind: "model_test",
    badgeKey: "Plugin ModelTestSetting (Model Test / Frame)",
    pimsPluginRef: "ModelTestSetting / ModelTestV1.dll",
    pimsTables: "Model Test (TYPENAME / TYPEINDEX)",
    primaryTab: "frames",
    sequencePreviewSupported: false,
  },
  bench_test: {
    kind: "bench_test",
    badgeKey: "Plugin BenchTest / calCommonTest (Titik Ukur)",
    pimsPluginRef: "BenchTest / calCommonTest.dll",
    pimsTables: "PRO_FUNPLANITEM (Row Parameter List) + perintah opsional",
    primaryTab: "points",
    sequencePreviewSupported: false,
  },
  power_check: {
    kind: "power_check",
    badgeKey: "Plugin Power Check (Daftar per WO · 0052)",
    pimsPluginRef: "powerchecksoftware / HxPowerCheckSoftWare",
    pimsTables: "planning.wo_power_check_lists / PP_POWER_CHECK_ITEM (60 field per WO)",
    primaryTab: "points",
    sequencePreviewSupported: false,
  },
  command_list: {
    kind: "command_list",
    badgeKey: "Daftar Perintah Resep (Plugin belum ditentukan)",
    pimsPluginRef: "—",
    pimsTables: "PRO_FUNPLANMX (Parameter List)",
    primaryTab: "commands",
    sequencePreviewSupported: true,
  },
  unknown: {
    kind: "unknown",
    badgeKey: "Konfigurasi tidak dikenal / belum ditentukan",
    pimsPluginRef: "—",
    pimsTables: "—",
    primaryTab: "detail",
    sequencePreviewSupported: false,
  },
};

export const inertSupportedProtocols = new Set(["370001", "370018"]);

export function isInertSimulationProtocol(rawProtocol: string | null | undefined): boolean {
  const code = protocolCode(rawProtocol ?? "");
  return Boolean(code && inertSupportedProtocols.has(code));
}

/**
 * Resolve explicit plugin kind STRICTLY from `step_settings.function_software`.
 * Process codes (`PRC-09`, `PRC-10`, `PRC-15`, `130010`, `240040`, `400010`) and
 * display labels (`FCT`, `Calibration`, `Error Check`) are intentionally ignored.
 */
export function resolveStepPlugin(stepSoftware?: string | null): {
  kind: StationPluginKind;
  raw: string;
  woPowerCheckEligible: boolean;
} {
  const raw = (stepSoftware ?? "").trim();
  const normalized = raw.toLowerCase();
  const stem = normalized.replace(/\.(exe|dll)$/i, "");
  if (!normalized) {
    return { kind: "unknown", raw: "", woPowerCheckEligible: false };
  }
  if (isPowerCheckSoftware(raw)) {
    return { kind: "power_check", raw, woPowerCheckEligible: true };
  }
  if (stem === "hxpowerchecksoftware" || stem === "hxpowerchecksetfunplan") {
    return { kind: "power_check", raw, woPowerCheckEligible: false };
  }
  if (stem === "modeltestsetting" || stem === "modeltestv1") {
    return { kind: "model_test", raw, woPowerCheckEligible: false };
  }
  if (stem === "functiontest" || stem === "batchcommu") {
    return { kind: "function_test", raw, woPowerCheckEligible: false };
  }
  if (stem === "benchtest" || stem === "calcommontest") {
    return { kind: "bench_test", raw, woPowerCheckEligible: false };
  }
  return { kind: "unknown", raw, woPowerCheckEligible: false };
}

export type StepCapabilityRecipe = {
  code?: string;
  revision?: number;
  template_kind?: string | null;
  items?: readonly ApiRecipeItem[];
  commands?: readonly ApiRecipeCommand[];
  parameters?: RecipeParameters;
} | null | undefined;

export type StepCapabilityInput = {
  process?: string | null;
  name?: string | null;
  stepSoftware?: string | null;
  recipe?: StepCapabilityRecipe;
};

export type ResolvedStepCapabilities = {
  processCode: string;
  stepName: string;
  pluginKind: StationPluginKind;
  pluginRaw: string;
  schemaKind: StationSchemaKind;
  descriptor: StationSchemaDescriptor;
  woPowerCheckEligible: boolean;
  templateKind: string;
  executionProfile?: RecipeExecutionProfile;
  protocol: string;
  storedCommandCount: number | null;
  planCommandCount: number | null;
  planPointCount: number;
  evaluatorPointCount: number;
  frameCount: number;
  criteriaItemCount: number;
  evaluatorItemCount: number;
  hasEvaluator: boolean;
  unknownConfiguredPlugin: boolean;
};

/**
 * Separates process identity from plugin (`function_software`) and actual recipe/profile/WO capabilities.
 * Unknown configurations never guess a schema or plugin from process codes or names.
 */
export function resolveStepCapabilities(input: StepCapabilityInput): ResolvedStepCapabilities {
  const processCode = (input.process ?? "").trim();
  const stepName = (input.name ?? "").trim();
  const plugin = resolveStepPlugin(input.stepSoftware);
  const recipe = input.recipe ?? null;
  const fp = recipe?.parameters?.function_plan;
  const fpObj = fp && typeof fp === "object" && !Array.isArray(fp) ? fp : undefined;
  const criteriaItems = (recipe?.items ?? []).filter(item => !isProvenanceMarker(item));
  const evaluatorItems = criteriaItems.filter(item => Boolean(item.evaluator_code));
  const evaluatorItemCount = evaluatorItems.length;
  const readableCommands = readableRecipeCommands(recipe?.commands);
  const planCommands = readablePlanLines(fpObj?.commands);
  const planPoints = readablePlanLines(fpObj?.points);
  const planFrames = readablePlanLines(fpObj?.frames);
  const storedCommandCount = readableCommands ? readableCommands.length : null;
  const planCommandCount = planCommands ? planCommands.length : null;
  const pointCount = planPoints ? planPoints.length : 0;
  const frameCount = planFrames ? planFrames.length : 0;
  const templateKind = (recipe?.template_kind ?? "").trim();
  const executionProfile = recipe?.parameters?.execution_profile ?? undefined;
  const storedPlan = storedFunctionPlan(recipe?.parameters);
  const paramRule = typeof recipe?.parameters?.rule_type === "string" ? recipe.parameters.rule_type : "";
  const readableCommandProtocol = readableCommands && readableCommands.length > 0
    ? (() => {
        const first = fromRecipeCommands(readableCommands)[0];
        return first?.ruleType || first?.protocol || "";
      })()
    : "";
  const protocol = readableCommands
    ? (paramRule || readableCommandProtocol || (typeof storedPlan?.protocol === "string" ? storedPlan.protocol : ""))
    : ((planCommands && typeof fpObj?.protocol === "string" ? fpObj.protocol : "") || paramRule);
  const unknownConfiguredPlugin = plugin.kind === "unknown" && plugin.raw !== "";

  let schemaKind: StationSchemaKind;
  if (plugin.kind !== "unknown") {
    schemaKind = plugin.kind;
  } else if (unknownConfiguredPlugin) {
    // Explicit unknown plugin: never guess from recipe contents or process code.
    schemaKind = "unknown";
  } else if ((storedCommandCount ?? planCommandCount ?? 0) > 0 && frameCount === 0 && pointCount === 0) {
    schemaKind = "command_list";
  } else {
    schemaKind = "unknown";
  }

  return {
    processCode,
    stepName,
    pluginKind: plugin.kind,
    pluginRaw: plugin.raw,
    schemaKind,
    descriptor: stationSchemaCatalog[schemaKind],
    woPowerCheckEligible: plugin.woPowerCheckEligible,
    templateKind,
    executionProfile: executionProfile ?? undefined,
    protocol,
    storedCommandCount,
    planCommandCount,
    planPointCount: pointCount,
    evaluatorPointCount: evaluatorItems.reduce((sum, item) => sum + (item.points?.length ?? 0), 0),
    frameCount,
    criteriaItemCount: criteriaItems.length,
    evaluatorItemCount,
    hasEvaluator: evaluatorItemCount > 0,
    unknownConfiguredPlugin,
  };
}

/**
 * Legacy helper retained for callers that only pass software + optional recipe;
 * strictly ignores `processCode` and `stepName` so process identity never dictates schema.
 */
export function inferStationSchema(
  processCode?: string | null,
  stepName?: string | null,
  stepSoftware?: string | null,
  recipe?: StepCapabilityRecipe,
): StationSchemaKind {
  return resolveStepCapabilities({ process: processCode, name: stepName, stepSoftware, recipe }).schemaKind;
}

export function readHashParam(name: string, hash = typeof location !== "undefined" ? location.hash : ""): string {
  const query = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : "";
  return new URLSearchParams(query).get(name)?.trim() ?? "";
}

export function readProtocolParam(hash = typeof location !== "undefined" ? location.hash : ""): string {
  const raw = readHashParam("protocol", hash);
  return raw ? (protocolCode(raw) ?? "") : "";
}

export function withHashParams(
  href: string,
  params: Record<string, string | number | null | undefined>,
): string {
  const clean = href.startsWith("#") ? href.slice(1) : href;
  const [path, existing = ""] = clean.split("?");
  const search = new URLSearchParams(existing);
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || String(value).trim() === "") {
      search.delete(key);
    } else {
      search.set(key, String(value));
    }
  }
  const serialized = search.toString();
  return "#" + path + (serialized ? "?" + serialized : "");
}

export type InlineFieldIssue = {
  field: string;
  messageKey: string;
  params?: Record<string, string | number>;
  advisory?: boolean;
};

export type RowValidationSummary = {
  valid: boolean;
  blocking: InlineFieldIssue[];
  advisories: InlineFieldIssue[];
};

function commandSourceId(line: PlanLine): string {
  return Object.hasOwn(line.values ?? {}, "ID") ? String(line.values.ID ?? "") : String(line.id ?? "");
}

export function validateCommandRowInline(
  line: PlanLine,
  allLines: readonly PlanLine[],
  index: number,
  planProtocol: string,
): RowValidationSummary {
  const blocking: InlineFieldIssue[] = [];
  const advisories: InlineFieldIssue[] = [];
  const v = line.values ?? {};
  const hasContent = Object.values(v).some(val => typeof val === "string" && val.trim() !== "");
  const sourceId = commandSourceId(line);
  const dupSource = sourceId.trim() !== "" && allLines.some((other, i) => i !== index && commandSourceId(other) === sourceId);
  if (!sourceId.trim() || sourceId.length > 128 || dupSource) {
    blocking.push({ field: "source_row_id", messageKey: "ID baris asal wajib diisi dan unik pada tiap daftar." });
  }
  if (!hasContent) {
    blocking.push({ field: "Command ID", messageKey: "Baris kosong: isi minimal Command ID dan Execution Way atau keluarkan baris." });
    return { valid: false, blocking, advisories };
  }
  if (!String(v["Command ID"] ?? "").trim()) {
    blocking.push({ field: "Command ID", messageKey: "Isi Command ID pada setiap baris Parameter List." });
  }
  const way = String(v["Execution Way"] ?? "");
  if (way !== "Run" && way !== "Check" && way !== "Write" && way !== "Read") {
    blocking.push({ field: "Execution Way", messageKey: "Pilih Run, Check, Write, atau Read." });
  }
  const planRule = protocolCode(planProtocol);
  if (planRule && ((Object.hasOwn(v, "protocol") && v.protocol !== planRule) || (Object.hasOwn(v, "rule_type") && v.rule_type !== planRule))) {
    blocking.push({ field: "protocol", messageKey: "Protokol baris perintah harus cocok dengan Command Type Function Plan." });
  }
  const numericChecks: readonly [string, string][] = [
    ["CMDGROUP", "CMDGROUP harus bilangan bulat nol atau lebih."],
    ["GROUPINDEX", "GROUPINDEX harus bilangan bulat nol atau lebih."],
    ["Execution Order", "Execution Order harus bilangan bulat nol atau lebih."],
    ["Data Length", "Data Length harus bilangan bulat nol atau lebih."],
    ["Wait Time", "Wait Time harus bilangan bulat nol atau lebih."],
    ["Register Length", "Register Length harus bilangan bulat nol atau lebih."],
  ];
  for (const [key, messageKey] of numericChecks) {
    const raw = String(v[key] ?? "").trim();
    if (raw !== "" && parseNonNegativeInt(raw) === null) {
      blocking.push({ field: key, messageKey });
    }
  }
  const expectedLen = parseNonNegativeInt(String(v["Data Length"] ?? "").trim());
  const writeRaw = String(v["Write Data"] ?? "");
  if (expectedLen !== null && writeRaw !== "" && writeRaw.length !== expectedLen) {
    advisories.push({
      field: "Write Data",
      messageKey: "Peringatan: panjang teks Write Data ({actual}) berbeda dari Data Length ({expected}); teks mentah tetap dipertahankan.",
      params: { actual: writeRaw.length, expected: expectedLen },
      advisory: true,
    });
  }
  return { valid: blocking.length === 0, blocking, advisories };
}

export function validatePointRowInline(
  line: PlanLine,
  allLines: readonly PlanLine[],
  index: number,
): RowValidationSummary {
  const blocking: InlineFieldIssue[] = [];
  const advisories: InlineFieldIssue[] = [];
  const v = line.values ?? {};
  const id = String(line.id ?? "");
  const dupId = id.trim() !== "" && allLines.some((other, i) => i !== index && other.id === id);
  if (!id.trim() || id.trim().length > 128 || dupId) {
    blocking.push({ field: "source_row_id", messageKey: "ID baris asal wajib diisi dan unik pada tiap daftar." });
  }
  for (const key of Object.keys(pointOptions)) {
    const val = String(v[key] ?? "");
    if (val !== "0" && val !== "1") {
      blocking.push({ field: key, messageKey: "Pilih kode 0 atau 1 untuk isian ini." });
    }
  }
  const groupIdx = String(v["Group Index"] ?? "").trim();
  if (groupIdx !== "" && parseNonNegativeInt(groupIdx) === null) {
    blocking.push({ field: "Group Index", messageKey: "Group Index harus bilangan bulat nol atau lebih." });
  }
  const roundCount = String(v["Round Count"] ?? "").trim();
  if (roundCount !== "" && parseNonNegativeInt(roundCount) === null) {
    blocking.push({ field: "Round Count", messageKey: "Round Count harus bilangan bulat nol atau lebih." });
  }
  const lowerRaw = String(v["Error Lower"] ?? "").trim();
  const upperRaw = String(v["Error Upper"] ?? "").trim();
  const lowerNum = lowerRaw === "" ? null : Number(lowerRaw);
  const upperNum = upperRaw === "" ? null : Number(upperRaw);
  if (lowerRaw !== "" && !Number.isFinite(lowerNum)) {
    blocking.push({ field: "Error Lower", messageKey: "Error Lower harus berupa angka yang valid." });
  }
  if (upperRaw !== "" && !Number.isFinite(upperNum)) {
    blocking.push({ field: "Error Upper", messageKey: "Error Upper harus berupa angka yang valid." });
  }
  if (lowerNum !== null && Number.isFinite(lowerNum) && upperNum !== null && Number.isFinite(upperNum) && lowerNum > upperNum) {
    blocking.push({ field: "Error Upper", messageKey: "Error Lower tidak boleh lebih besar dari Error Upper." });
  }
  return { valid: blocking.length === 0, blocking, advisories };
}

export function validateFrameRowInline(
  line: PlanLine,
  allLines: readonly PlanLine[],
  index: number,
): RowValidationSummary {
  const blocking: InlineFieldIssue[] = [];
  const v = line.values ?? {};
  const id = String(line.id ?? "");
  const dupId = id.trim() !== "" && allLines.some((other, i) => i !== index && other.id === id);
  if (!id.trim() || id.trim().length > 128 || dupId) {
    blocking.push({ field: "source_row_id", messageKey: "ID baris asal wajib diisi dan unik pada tiap daftar." });
  }
  for (const [field, limit] of Object.entries(frameLimits)) {
    if (!limit) continue;
    const raw = String(v[field] ?? "");
    if (!raw.trim() || raw.length > limit) {
      blocking.push({
        field,
        messageKey: field === "Sequence number"
          ? "Isi nomor urut frame (maksimal 30 unit UTF-16)."
          : "Isi teks frame atau data (maksimal 120 unit UTF-16).",
      });
    }
  }
  return { valid: blocking.length === 0, blocking, advisories: [] };
}

type CommandMoveReason = "boundary" | "cross_group" | "explicit_order";

export function canMoveCommandRow(lines: readonly PlanLine[], orderedIndex: number, delta: -1 | 1) {
  const { changed, reason } = moveCommandRow(lines, orderedIndex, delta);
  return { allowed: changed, reason };
}

export function moveCommandRow(
  lines: readonly PlanLine[],
  orderedIndex: number,
  delta: -1 | 1,
): { lines: PlanLine[]; movedOriginalIndex: number; newPosition: number; changed: boolean; reason: CommandMoveReason | null } {
  const ordered = sortPlanCommands(lines);
  const targetIndex = orderedIndex + delta;
  const movedEntry = ordered[orderedIndex];
  const neighborEntry = ordered[targetIndex];
  const refuse = (reason: CommandMoveReason) => ({ lines: [...lines], movedOriginalIndex: movedEntry?.originalIndex ?? -1, newPosition: orderedIndex + 1, changed: false, reason });
  if (!movedEntry || !neighborEntry) return refuse("boundary");
  if (parseNonNegativeInt(movedEntry.line.values.CMDGROUP) !== parseNonNegativeInt(neighborEntry.line.values.CMDGROUP)) return refuse("cross_group");
  if (movedEntry.groupIndex === null || neighborEntry.groupIndex === null || movedEntry.groupIndex === neighborEntry.groupIndex) return refuse("explicit_order");

  const nextLines = [...lines];
  for (const [to, from] of [[movedEntry, neighborEntry], [neighborEntry, movedEntry]]) {
    const rank = from.line.values.GROUPINDEX || from.line.values["Execution Order"];
    const values = { ...to.line.values };
    for (const key of ["GROUPINDEX", "Execution Order"]) if (values[key]) values[key] = rank;
    nextLines[to.originalIndex] = { ...to.line, values };
  }
  // A third row can share either index. Use the persistence order, including the row-ID tiebreaker.
  const savedOrder = sortPlanCommands(nextLines);
  if (savedOrder[targetIndex].originalIndex !== movedEntry.originalIndex || savedOrder[orderedIndex].originalIndex !== neighborEntry.originalIndex) return refuse("explicit_order");

  return {
    lines: nextLines,
    movedOriginalIndex: movedEntry.originalIndex,
    newPosition: targetIndex + 1,
    changed: true,
    reason: null,
  };
}

export function moveListRow(
  lines: readonly PlanLine[],
  index: number,
  delta: -1 | 1,
  syncGroupIndex = false,
): { lines: PlanLine[]; newIndex: number; changed: boolean } {
  const targetIndex = index + delta;
  if (index < 0 || index >= lines.length || targetIndex < 0 || targetIndex >= lines.length) {
    return { lines: [...lines], newIndex: index, changed: false };
  }
  const next = lines.map(line => ({ ...line, values: { ...line.values } }));
  if (!syncGroupIndex) {
    const aIdx = parseNonNegativeInt(next[index].values["Group Index"]);
    const bIdx = parseNonNegativeInt(next[targetIndex].values["Group Index"]);
    if (aIdx !== null && bIdx !== null && aIdx !== bIdx) {
      next[index].values["Group Index"] = String(bIdx);
      next[targetIndex].values["Group Index"] = String(aIdx);
    }
  }
  [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
  if (syncGroupIndex) {
    next.forEach((line, idx) => {
      line.values["Group Index"] = String((idx + 1) * 10);
    });
  }
  return { lines: next, newIndex: targetIndex, changed: true };
}

/**
 * 0050 evaluator test item copyability guard:
 * Only standalone measurement items (non-provenance, MEASUREMENT kind,
 * no parent dependency, and no linked command) may be copied.
 */
export function isCopyableMeasurementItem(
  item: ApiRecipeItem,
  commands: readonly ApiRecipeCommand[] = [],
): boolean {
  if (isProvenanceMarker(item)) return false;
  if (String(item.item_kind ?? "").trim().toUpperCase() !== "MEASUREMENT") return false;
  if (item.depends_on_item_id != null) return false;
  if (commands.some(cmd => cmd.test_item_id != null && cmd.test_item_id === item.id)) return false;
  return true;
}

export type ItemOrderValidationResult =
  | { ok: true }
  | {
      ok: false;
      code: "INVALID_ITEM_ORDER" | "ITEM_DEPENDENCY_ORDER" | "ITEM_COMMAND_ORDER";
      messageKey: string;
    };

/**
 * 0050 evaluator test item order validator:
 * Ensures orderedCodes is an exact permutation of recipe items, respects parent-before-child
 * dependencies, and does not conflict with linked command execution order.
 */
export function validateItemOrderDraft(
  orderedCodes: readonly string[],
  items: readonly ApiRecipeItem[],
  commands: readonly ApiRecipeCommand[] = [],
): ItemOrderValidationResult {
  if (orderedCodes.length !== items.length) {
    return {
      ok: false,
      code: "INVALID_ITEM_ORDER",
      messageKey: "Daftar urutan item uji harus memuat seluruh item resep secara lengkap tanpa duplikat.",
    };
  }
  const byCode = new Map<string, ApiRecipeItem>();
  for (const item of items) byCode.set(item.code, item);

  const posById = new Map<number, number>();
  const seen = new Set<string>();
  for (let i = 0; i < orderedCodes.length; i++) {
    const code = orderedCodes[i];
    const item = byCode.get(code);
    if (!item || seen.has(code)) {
      return {
        ok: false,
        code: "INVALID_ITEM_ORDER",
        messageKey: "Daftar urutan item uji harus memuat seluruh item resep secara lengkap tanpa duplikat.",
      };
    }
    seen.add(code);
    posById.set(item.id, i);
  }

  for (const item of items) {
    if (item.depends_on_item_id == null) continue;
    const parentPos = posById.get(item.depends_on_item_id);
    const childPos = posById.get(item.id);
    if (parentPos !== undefined && childPos !== undefined && childPos < parentPos) {
      return {
        ok: false,
        code: "ITEM_DEPENDENCY_ORDER",
        messageKey: "Item turunan tidak dapat ditempatkan sebelum item induknya.",
      };
    }
  }

  const linkedCommands = commands
    .filter(cmd => cmd.test_item_id != null && posById.has(cmd.test_item_id))
    .slice()
    .sort((a, b) => a.position - b.position);
  let maxItemPos = -1;
  for (const cmd of linkedCommands) {
    const itemPos = posById.get(cmd.test_item_id as number)!;
    if (itemPos < maxItemPos) {
      return {
        ok: false,
        code: "ITEM_COMMAND_ORDER",
        messageKey: "Urutan item uji bertentangan dengan urutan perintah yang tertaut pada item tersebut.",
      };
    }
    maxItemPos = itemPos;
  }

  return { ok: true };
}

export type InertSimulationStepInput = {
  process: string;
  name: string;
  flow_control: number;
  step_settings?: { procedure?: string; function_software?: string };
  recipe: {
    code: string;
    revision: number;
    template_kind?: string | null;
    items?: readonly ApiRecipeItem[];
    commands?: readonly ApiRecipeCommand[];
    parameters?: RecipeParameters;
  } | null;
};

export type SequencePreviewEvent = CommandSequenceRow & {
  previewStatus: "PREVIEW_ONLY";
  replayOutcome: "PREVIEW_ONLY";
};

export type InertSimulationReport = {
  ok: boolean;
  simulationOnly: true;
  previewOnly: true;
  hasEvaluator: false;
  hasCheckCommand: boolean;
  schema: StationSchemaKind;
  plugin: StationPluginKind;
  capabilities: ResolvedStepCapabilities;
  status:
    | "SEQUENCE_PREVIEW"
    | "CONFIGURATION_PREVIEW"
    | "POWER_CHECK_PER_WO"
    | "DIRECT_ENTRY_AUTH_REQUIRED"
    | "RUN_ITEM_DISPATCH_REQUIRED"
    | "ADAPTER_MISMATCH"
    | "UNSUPPORTED_FLOW_CONTROL"
    | "CROSS_PROTOCOL_BLOCKED"
    | "UNSUPPORTED_CONFIGURATION"
    | "UNSUPPORTED_SCHEMA_EXECUTION"
    | "NO_RECIPE"
    | "NO_COMMANDS"
    | "INCOMPLETE_RECIPE_METADATA"
    | "UNSUPPORTED_PROTOCOL"
    | "INVALID_EXECUTION_WAY"
    | "INVALID_POSITION"
    | "INVALID_COMMAND";
  protocol: string;
  adapter: string;
  reasonKey: string;
  reasonParams?: Record<string, string | number>;
  rejectedRowId?: string;
  events: SequencePreviewEvent[];
};

/**
 * Pure client-side local sequence preview for saved WO/route steps.
 * Decisions are driven strictly by explicit plugin (`function_software`) and actual
 * recipe/profile/WO capabilities — NEVER by process code (`PRC-09`, `PRC-10`, `PRC-15`).
 * Local preview without evaluator is strictly a sequence preview (`SEQUENCE_PREVIEW`),
 * NEVER a `PASS` result, and never performs network writes or physical device I/O.
 */
export function runInertStationSimulation(step: InertSimulationStepInput): InertSimulationReport {
  const capabilities = resolveStepCapabilities({
    process: step.process,
    name: step.name,
    stepSoftware: step.step_settings?.function_software,
    recipe: step.recipe,
  });
  const schema = capabilities.schemaKind;
  const fail = (
    status: InertSimulationReport["status"],
    reasonKey: string,
    extra: Partial<Pick<InertSimulationReport, "protocol" | "adapter" | "reasonParams" | "rejectedRowId" | "events">> = {},
  ): InertSimulationReport => ({
    ok: false,
    simulationOnly: true,
    previewOnly: true,
    hasEvaluator: false,
    hasCheckCommand: false,
    schema,
    plugin: capabilities.pluginKind,
    capabilities,
    status,
    protocol: extra.protocol ?? capabilities.protocol,
    adapter: extra.adapter ?? "—",
    reasonKey,
    reasonParams: extra.reasonParams,
    rejectedRowId: extra.rejectedRowId,
    events: extra.events ?? [],
  });

  if (step.flow_control === 2) {
    return fail(
      "DIRECT_ENTRY_AUTH_REQUIRED",
      "Flow Control 2 (Masuk langsung) memerlukan otorisasi server sebelum menjalankan perintah. Pratinjau lokal tidak memutar perintah (0 event).",
    );
  }
  if (step.flow_control !== 0 && step.flow_control !== 1) {
    return fail("UNSUPPORTED_FLOW_CONTROL", "Flow Control {code} tidak didukung MES. Pratinjau urutan ditolak.", {
      reasonParams: { code: String(step.flow_control) },
    });
  }

  // Power Check plugin: governed by per-WO list (API 0052), not recipe command execution or physical bench run.
  if (capabilities.pluginKind === "power_check") {
    return fail(
      "POWER_CHECK_PER_WO",
      capabilities.woPowerCheckEligible
        ? "Plugin powerchecksoftware memakai daftar Power Check per WO (API lokal 0052), bukan pratinjau perintah resep atau eksekusi bangku metrologi fisik. Gunakan editor Power Check pada langkah WO ini; eksekusi perangkat tetap UNSUPPORTED."
        : "Plugin Power Check ({software}) memerlukan bangku metrologi fisik dan bukan konfigurasi powerchecksoftware untuk API 0052. Tidak ada eksekusi yang dijalankan.",
      { reasonParams: { software: capabilities.pluginRaw || "powerchecksoftware" } },
    );
  }

  if (!step.recipe) {
    return fail("NO_RECIPE", "Langkah ini belum memiliki Function Plan atau resep tersimpan.");
  }

  const cross = planCrossProtocolWarning(step.recipe.parameters?.function_plan, step.recipe.parameters?.rule_type);
  if (cross) {
    return fail(
      "CROSS_PROTOCOL_BLOCKED",
      "Salinan Function Plan lintas protokol berstatus tinjauan draf. Pratinjau urutan diblokir sampai ketidakcocokan protokol diselesaikan.",
    );
  }

  if (capabilities.unknownConfiguredPlugin) {
    return fail(
      "UNSUPPORTED_CONFIGURATION",
      "Konfigurasi plugin {software} tidak dikenal. Sistem tidak menebak skema atau adapter dari kode proses; tidak ada perintah yang dijalankan.",
      { reasonParams: { software: capabilities.pluginRaw } },
    );
  }

  if (capabilities.pluginKind === "model_test") {
    return fail(
      "UNSUPPORTED_SCHEMA_EXECUTION",
      "Konfigurasi ModelTestSetting membaca daftar Model Test / frame ({frames} frame tersimpan), bukan urutan perintah FunctionTest/BatchCommu dan bukan evaluasi PASS.",
      { reasonParams: { frames: capabilities.frameCount } },
    );
  }

  if (capabilities.pluginKind === "bench_test") {
    return fail(
      "UNSUPPORTED_SCHEMA_EXECUTION",
      "BenchTest memerlukan bangku kalibrasi dan evaluator. Pratinjau lokal tidak menjalankan perintah perangkat.",
    );
  }

  const fpRaw = step.recipe.parameters?.function_plan;
  const storedPlan = storedFunctionPlan(step.recipe.parameters);
  const paramRule = typeof step.recipe.parameters?.rule_type === "string" ? step.recipe.parameters.rule_type : "";
  const planProtocol =
    (fpRaw && typeof fpRaw === "object" && !Array.isArray(fpRaw) && typeof fpRaw.protocol === "string" ? fpRaw.protocol : "") ||
    paramRule;
  let normalized: NormalizedRecipeCommand[] = [];
  let sourceProtocol = "";
  const readableCommands = readableRecipeCommands(step.recipe.commands);
  const readablePlanCmds = fpRaw && typeof fpRaw === "object" && !Array.isArray(fpRaw) ? readablePlanLines(fpRaw.commands) : undefined;
  if (readableCommands) {
    normalized = fromRecipeCommands(readableCommands);
    sourceProtocol =
      paramRule ||
      normalized[0]?.ruleType ||
      normalized[0]?.protocol ||
      (typeof storedPlan?.protocol === "string" ? storedPlan.protocol : "");
  } else if (step.recipe.commands !== undefined) {
    return fail("INVALID_COMMAND", "Format daftar perintah resep tidak valid. Urutan tidak dapat dipratinjau.");
  } else if (Array.isArray(step.recipe.items) && readablePlanCmds) {
    normalized = fromRecipeCommands(toRecipeCommands(readablePlanCmds, planProtocol));
    sourceProtocol = planProtocol || normalized[0]?.ruleType || normalized[0]?.protocol || "";
  } else if (Array.isArray(step.recipe.items) && fpRaw && typeof fpRaw === "object" && !Array.isArray(fpRaw) && Array.isArray(fpRaw.commands)) {
    return fail("INVALID_COMMAND", "Format daftar perintah resep tidak valid. Urutan tidak dapat dipratinjau.");
  } else {
    return fail("INCOMPLETE_RECIPE_METADATA", "Daftar perintah resep tidak tersedia dan data Function Plan atau item uji tidak lengkap. Urutan tidak dapat dipratinjau.");
  }

  if (normalized.length === 0) {
    return fail("NO_COMMANDS", capabilities.storedCommandCount === 0
      ? "Daftar perintah resep pada revisi ini kosong."
      : "Function Plan tidak memiliki baris perintah Parameter List untuk pratinjau urutan.", {
      protocol: sourceProtocol,
    });
  }

  const effectiveProtocol = sourceProtocol || normalized[0]?.ruleType || normalized[0]?.protocol || "";
  const resolvedCode = protocolCode(effectiveProtocol);
  if (resolvedCode !== "370001" && resolvedCode !== "370018") {
    return fail(
      "UNSUPPORTED_PROTOCOL",
      "Protokol {protocol} belum memiliki pratinjau urutan lokal (hanya 370001 · IEC dan 370018 · DLMS E terenkripsi yang didukung). Tidak ada perintah yang dijalankan.",
      { protocol: effectiveProtocol || "—", reasonParams: { protocol: effectiveProtocol || "—" } },
    );
  }

  const defaultAdapter = resolvedCode === "370018" ? "fixture-dlms-e-encrypted-v1" : "fixture-iec-v1";
  const profile = capabilities.executionProfile;
  const adapterName = profile && Object.hasOwn(profile, "adapter") ? profile.adapter : defaultAdapter;
  const supportsRead = resolvedCode === "370001" && adapterName === "fixture-iec-read-v1";
  if (typeof adapterName !== "string" || (adapterName !== defaultAdapter && !supportsRead)) {
    return fail("ADAPTER_MISMATCH", "Adapter pada profil tersimpan tidak cocok dengan protokol langkah ini.");
  }
  // A saved list cannot supply a run receipt. Check the whole list before showing its first row.
  const gatedItems = new Set((step.recipe.items ?? []).filter(item => item.trigger_mode === "AFTER_ITEM_OK").map(item => item.id));
  const gatedRow = normalized.find(cmd => cmd.testItemId !== null && gatedItems.has(cmd.testItemId));
  if (gatedRow || (step.recipe.commands === undefined && gatedItems.size > 0)) {
    return fail("RUN_ITEM_DISPATCH_REQUIRED", "Resep memerlukan hasil tes prasyarat sebelum perintah terkait dapat dijalankan. Pratinjau tidak memiliki hasil tersebut.", {
      adapter: adapterName, rejectedRowId: gatedRow?.rowId,
    });
  }
  const preflight = preflightCommandSequence(
    normalized,
    { name: adapterName, supportsProtocol: value => value === resolvedCode },
    supportsRead,
    resolvedCode,
  );

  if (preflight.status === "READY") {
    const previewEvents: SequencePreviewEvent[] = preflight.ordered.map(cmd => ({
      ...commandSequenceRow(cmd),
      previewStatus: "PREVIEW_ONLY",
      replayOutcome: "PREVIEW_ONLY",
    }));
    return {
      ok: true,
      simulationOnly: true,
      previewOnly: true,
      hasEvaluator: false,
      hasCheckCommand: preflight.ordered.some(cmd => cmd.executionWay === "Check"),
      schema,
      plugin: capabilities.pluginKind,
      capabilities,
      status: "SEQUENCE_PREVIEW",
      protocol: preflight.protocol,
      adapter: preflight.adapter,
      reasonKey: "Pratinjau urutan lokal selesai (tanpa evaluator) — hanya memeriksa urutan perintah tersimpan, bukan hasil PASS dan bukan pengujian perangkat.",
      events: previewEvents,
    };
  }

  if (preflight.status === "UNSUPPORTED_PROTOCOL") {
    return fail(
      "UNSUPPORTED_PROTOCOL",
      "Protokol {protocol} belum memiliki pratinjau urutan lokal (hanya 370001 · IEC dan 370018 · DLMS E terenkripsi yang didukung). Tidak ada perintah yang dijalankan.",
      { protocol: preflight.protocol || effectiveProtocol, adapter: preflight.adapter, rejectedRowId: preflight.rejectedRowId, reasonParams: { protocol: preflight.protocol || effectiveProtocol || "—" } },
    );
  }
  if (preflight.status === "INVALID_EXECUTION_WAY") {
    return fail(
      "INVALID_EXECUTION_WAY",
      "Data perintah tidak valid pada baris {row}: {detail} Pratinjau urutan dibatalkan sebelum perintah pertama.",
      { protocol: preflight.protocol, adapter: preflight.adapter, rejectedRowId: preflight.rejectedRowId, reasonParams: { row: preflight.rejectedRowId || "—", detail: "Execution Way tidak valid atau tidak didukung adapter." } },
    );
  }
  if (preflight.status === "INVALID_POSITION") {
    return fail(
      "INVALID_POSITION",
      "Data perintah tidak valid pada baris {row}: {detail} Pratinjau urutan dibatalkan sebelum perintah pertama.",
      { protocol: preflight.protocol, adapter: preflight.adapter, rejectedRowId: preflight.rejectedRowId, reasonParams: { row: preflight.rejectedRowId || "—", detail: "Posisi perintah tidak valid atau ganda." } },
    );
  }
  if (preflight.status === "INVALID_COMMAND") {
    return fail(
      "INVALID_COMMAND",
      "Data perintah tidak valid pada baris {row}: {detail} Pratinjau urutan dibatalkan sebelum perintah pertama.",
      { protocol: preflight.protocol, adapter: preflight.adapter, rejectedRowId: preflight.rejectedRowId, reasonParams: { row: preflight.rejectedRowId || "—", detail: "Command ID, row_id, atau Write Data tidak valid." } },
    );
  }
  return fail("NO_COMMANDS", "Function Plan tidak memiliki baris perintah Parameter List untuk pratinjau urutan.", {
    protocol: preflight.protocol,
    adapter: preflight.adapter,
  });
}

export const previewCommandReplay = runInertStationSimulation;
