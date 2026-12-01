/**
 * Local Power Check per WO (migration 0052) contract & client-side validation.
 * Mirrors services/runtime/migrations/0052_wo_power_check_lists.sql verbatim:
 * - Owner is the WO UUID (not master recipe); step_settings.function_software must be "powerchecksoftware".
 * - 60 exact uppercase archive field names (18 general + 14 channels × flag/UP/DOWN).
 * - Exact string values (max 512 chars), no fabricated defaults; active channel ("1") requires decimal UP >= DOWN.
 * - Max 256 rows; unique integer run_index in 0..2147483647, sorted ascending numerically.
 */

export const POWER_CHECK_PLAIN_FIELDS = [
  "FUNPLANNAME",
  "METERTYPE",
  "VOLTAGEPERCENT",
  "CURRENTPERCENT",
  "POWERFACTOR",
  "PULSECONSTANT",
  "VOLTAGEPHASE",
  "CURRENTPHASE",
  "METERFREQUENCY",
  "YOUWUGONG",
  "IBBURDEN",
  "INTSEQUENCE",
  "CURRENTREVERSE",
  "POINTNAME",
  "ERRORLIMITUP",
  "ERRORLIMITDOWN",
  "ERRORNUMBER",
  "DOUBLELOOP",
] as const;

export const POWER_CHECK_CHANNEL_FLAGS = [
  "ZYOUGONG",
  "AYOUGONG",
  "BYOUGONG",
  "CYOUGONG",
  "ZWUGONG",
  "AWUGONG",
  "BWUGONG",
  "CWUGONG",
  "AVOLERR",
  "BVOLERR",
  "CVOLERR",
  "ACURRERR",
  "BCURRERR",
  "CCURRERR",
] as const;

export type PowerCheckPlainField = (typeof POWER_CHECK_PLAIN_FIELDS)[number];
export type PowerCheckChannelFlag = (typeof POWER_CHECK_CHANNEL_FLAGS)[number];

export const POWER_CHECK_ACCEPTED_FIELDS: ReadonlySet<string> = new Set([
  ...POWER_CHECK_PLAIN_FIELDS,
  ...POWER_CHECK_CHANNEL_FLAGS.flatMap(ch => [ch, `${ch}UP`, `${ch}DOWN`]),
]);

export const POWER_CHECK_MAX_ROWS = 256;
export const POWER_CHECK_MAX_VALUE_CHARS = 512;
export const POWER_CHECK_MAX_RUN_INDEX = 2147483647;

export type PowerCheckRow = {
  run_index: number;
  fields: Record<string, string>;
};

export type PowerCheckResponse = {
  wo_id: string;
  step_id: number;
  revision: number;
  rows: PowerCheckRow[];
};

export type PowerCheckDraftRow = {
  key: string;
  runIndexText: string;
  fields: Record<string, string>;
};

export type PowerCheckValidationIssue = {
  rowIndex: number;
  field: string;
  messageKey: string;
  params?: Record<string, string | number>;
};

const DECIMAL_RE = /^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)$/;
const INTEGER_RE = /^[0-9]+$/;

function decimalLessThan(left: string, right: string): boolean {
  const [leftWhole, leftFraction = ""] = left.split(".");
  const [rightWhole, rightFraction = ""] = right.split(".");
  const scale = Math.max(leftFraction.length, rightFraction.length);
  return BigInt(leftWhole + leftFraction.padEnd(scale, "0")) <
    BigInt(rightWhole + rightFraction.padEnd(scale, "0"));
}

export function isPowerCheckSoftware(software?: string | null): boolean {
  return (software ?? "").trim().toLowerCase() === "powerchecksoftware";
}

export function isPowerCheckWoWritable(status?: string | null): boolean {
  return status === "Draft" || status === "Released";
}

export function sortPowerCheckRows(rows: readonly PowerCheckRow[]): PowerCheckRow[] {
  return [...rows]
    .map(row => ({ run_index: row.run_index, fields: { ...row.fields } }))
    .sort((a, b) => a.run_index - b.run_index);
}

export function toPowerCheckDraftRows(rows: readonly PowerCheckRow[]): PowerCheckDraftRow[] {
  return sortPowerCheckRows(rows).map((row, index) => ({
    key: `pc-${row.run_index}-${index}`,
    runIndexText: String(row.run_index),
    fields: { ...row.fields },
  }));
}

export function nextPowerCheckRunIndex(rows: readonly PowerCheckDraftRow[]): number {
  let max = 0;
  for (const row of rows) {
    const raw = row.runIndexText.trim();
    if (INTEGER_RE.test(raw)) {
      const value = Number(raw);
      if (Number.isSafeInteger(value) && value >= 0 && value <= POWER_CHECK_MAX_RUN_INDEX && value > max) {
        max = value;
      }
    }
  }
  const candidate = max === 0 && rows.length === 0 ? 10 : max + 10;
  if (candidate <= POWER_CHECK_MAX_RUN_INDEX) return candidate;
  const used = new Set(
    rows
      .map(row => row.runIndexText.trim())
      .filter(raw => INTEGER_RE.test(raw))
      .map(Number),
  );
  for (let i = 0; i <= POWER_CHECK_MAX_RUN_INDEX; i += 1) {
    if (!used.has(i)) return i;
  }
  return 0;
}

export function parsePowerCheckRunIndex(raw: string): number | null {
  const trimmed = raw.trim();
  if (!INTEGER_RE.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 0 || value > POWER_CHECK_MAX_RUN_INDEX) return null;
  return value;
}

export function sortPowerCheckDraftRows(rows: readonly PowerCheckDraftRow[]): PowerCheckDraftRow[] {
  return rows
    .map((row, idx) => ({ row, idx, parsed: parsePowerCheckRunIndex(row.runIndexText) }))
    .sort((a, b) => {
      if (a.parsed !== null && b.parsed !== null) {
        if (a.parsed !== b.parsed) return a.parsed - b.parsed;
        return a.idx - b.idx;
      }
      if (a.parsed !== null) return -1;
      if (b.parsed !== null) return 1;
      return a.idx - b.idx;
    })
    .map(entry => entry.row);
}

export function canMovePowerCheckDraftRow(
  rows: readonly PowerCheckDraftRow[],
  index: number,
  delta: -1 | 1,
): boolean {
  const ordered = sortPowerCheckDraftRows(rows);
  const target = index + delta;
  if (index < 0 || index >= ordered.length || target < 0 || target >= ordered.length) {
    return false;
  }
  const currentVal = parsePowerCheckRunIndex(ordered[index].runIndexText);
  const targetVal = parsePowerCheckRunIndex(ordered[target].runIndexText);
  return currentVal !== null && targetVal !== null && currentVal !== targetVal;
}

/**
 * Swap run_index between two adjacent rows in ascending RUNINDEX order (by stable row key)
 * so display order, Up/Down movement, save payload, reload, and preview always match.
 */
export function movePowerCheckDraftRowByKey(
  rows: readonly PowerCheckDraftRow[],
  rowKey: string,
  delta: -1 | 1,
): { rows: PowerCheckDraftRow[]; newIndex: number; movedKey: string | null; changed: boolean } {
  const ordered = sortPowerCheckDraftRows(rows).map(row => ({ ...row, fields: { ...row.fields } }));
  const pos = ordered.findIndex(row => row.key === rowKey);
  if (pos < 0) {
    return { rows: ordered, newIndex: -1, movedKey: null, changed: false };
  }
  const target = pos + delta;
  if (target < 0 || target >= ordered.length) {
    return { rows: ordered, newIndex: pos, movedKey: rowKey, changed: false };
  }
  const currentVal = parsePowerCheckRunIndex(ordered[pos].runIndexText);
  const targetVal = parsePowerCheckRunIndex(ordered[target].runIndexText);
  if (currentVal === null || targetVal === null || currentVal === targetVal) {
    return { rows: ordered, newIndex: pos, movedKey: rowKey, changed: false };
  }
  const currentIdxText = ordered[pos].runIndexText;
  const targetIdxText = ordered[target].runIndexText;
  ordered[pos].runIndexText = targetIdxText;
  ordered[target].runIndexText = currentIdxText;
  [ordered[pos], ordered[target]] = [ordered[target], ordered[pos]];
  return { rows: ordered, newIndex: target, movedKey: rowKey, changed: true };
}

/**
 * Index-based wrapper that resolves the row's key and delegates to RUNINDEX-sorted movement.
 */
export function movePowerCheckDraftRow(
  rows: readonly PowerCheckDraftRow[],
  index: number,
  delta: -1 | 1,
): { rows: PowerCheckDraftRow[]; newIndex: number; movedKey: string | null; changed: boolean } {
  const row = rows[index];
  if (!row) {
    return { rows: sortPowerCheckDraftRows(rows), newIndex: index, movedKey: null, changed: false };
  }
  return movePowerCheckDraftRowByKey(rows, row.key, delta);
}

export function validatePowerCheckDraftRows(
  rows: readonly PowerCheckDraftRow[],
): { ok: true; payloadRows: PowerCheckRow[]; issues: [] } | { ok: false; payloadRows: []; issues: PowerCheckValidationIssue[] } {
  const issues: PowerCheckValidationIssue[] = [];
  if (rows.length > POWER_CHECK_MAX_ROWS) {
    issues.push({
      rowIndex: -1,
      field: "rows",
      messageKey: "Daftar Power Check maksimal {max} baris.",
      params: { max: POWER_CHECK_MAX_ROWS },
    });
  }

  const seenRunIndex = new Map<number, number>();
  const parsed: PowerCheckRow[] = [];

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    const runRaw = row.runIndexText.trim();
    let runIndex: number | null = null;
    if (!INTEGER_RE.test(runRaw)) {
      issues.push({
        rowIndex,
        field: "run_index",
        messageKey: "RUNINDEX wajib bilangan bulat 0 hingga 2147483647.",
      });
    } else {
      const value = Number(runRaw);
      if (!Number.isSafeInteger(value) || value < 0 || value > POWER_CHECK_MAX_RUN_INDEX) {
        issues.push({
          rowIndex,
          field: "run_index",
          messageKey: "RUNINDEX wajib bilangan bulat 0 hingga 2147483647.",
        });
      } else if (seenRunIndex.has(value)) {
        issues.push({
          rowIndex,
          field: "run_index",
          messageKey: "RUNINDEX {value} duplikat pada daftar ini.",
          params: { value },
        });
      } else {
        seenRunIndex.set(value, rowIndex);
        runIndex = value;
      }
    }

    const entries = Object.entries(row.fields);
    if (entries.length === 0) {
      issues.push({
        rowIndex,
        field: "POINTNAME",
        messageKey: "Isi minimal satu kolom Power Check sebelum menyimpan baris ini.",
      });
    }

    const cleanFields: Record<string, string> = {};
    for (const [key, value] of entries) {
      if (!POWER_CHECK_ACCEPTED_FIELDS.has(key)) {
        issues.push({
          rowIndex,
          field: key,
          messageKey: "Kolom Power Check {field} tidak termasuk skema arsip resmi 0052.",
          params: { field: key },
        });
        continue;
      }
      if (typeof value !== "string" || [...value].length > POWER_CHECK_MAX_VALUE_CHARS) {
        issues.push({
          rowIndex,
          field: key,
          messageKey: "Nilai kolom {field} maksimal {max} karakter.",
          params: { field: key, max: POWER_CHECK_MAX_VALUE_CHARS },
        });
        continue;
      }
      cleanFields[key] = value;
    }

    for (const ch of POWER_CHECK_CHANNEL_FLAGS) {
      if (!Object.hasOwn(cleanFields, ch)) continue;
      const flag = cleanFields[ch];
      if (flag !== "0" && flag !== "1") {
        issues.push({
          rowIndex,
          field: ch,
          messageKey: "Flag kanal {channel} harus bernilai string 0 atau 1.",
          params: { channel: ch },
        });
        continue;
      }
      if (flag === "1") {
        const upKey = `${ch}UP`;
        const downKey = `${ch}DOWN`;
        const hi = (cleanFields[upKey] ?? "").replace(/^ +| +$/g, "");
        const lo = (cleanFields[downKey] ?? "").replace(/^ +| +$/g, "");
        const hiValid = DECIMAL_RE.test(hi);
        const loValid = DECIMAL_RE.test(lo);
        if (!hiValid) {
          issues.push({
            rowIndex,
            field: upKey,
            messageKey: "Kanal aktif {channel} wajib memiliki batas atas desimal ({field}).",
            params: { channel: ch, field: upKey },
          });
        }
        if (!loValid) {
          issues.push({
            rowIndex,
            field: downKey,
            messageKey: "Kanal aktif {channel} wajib memiliki batas bawah desimal ({field}).",
            params: { channel: ch, field: downKey },
          });
        }
        if (hiValid && loValid && decimalLessThan(hi, lo)) {
          issues.push({
            rowIndex,
            field: upKey,
            messageKey: "Batas atas kanal {channel} ({up}) harus lebih besar atau sama dengan batas bawah ({down}).",
            params: { channel: ch, up: upKey, down: downKey },
          });
        }
      }
    }

    if (runIndex !== null) {
      parsed.push({ run_index: runIndex, fields: cleanFields });
    }
  }

  if (issues.length > 0) {
    return { ok: false, payloadRows: [], issues };
  }
  return { ok: true, payloadRows: sortPowerCheckRows(parsed), issues: [] };
}
