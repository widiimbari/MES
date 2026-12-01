import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { CommandError, request } from "../data";
import { LoadStatus, PendingButton } from "../Feedback";
import { statusLabel, useI18n } from "../i18n/Language";
import { usePlanningData, type MaterialRelease, type OrderStage } from "./planning";
import type { AccessSessionResponse } from "../workflows/accessApi";

type Decision = "Ditutup" | "Dibatalkan";
type ClosureDraft = { decision: Decision; reason: string; when: string };

export type ShortCloseActorStamp = {
  actor_id: string;
  at: string;
  reason: string;
};

export type ShortCloseMaterialRow = {
  mr_id: string;
  request_no: string;
  material: string;
  uom: string | null;
  requested: number | null;
  issued: number | null;
  received: number | null;
  supply_gap: number | null;
  handover_gap: number | null;
  issue_id: string | number | null;
  receipt_id: string | number | null;
  evidence_version: string | number | null;
  warehouse: ShortCloseActorStamp | null;
  production: ShortCloseActorStamp | null;
  match_status: string;
};

export type ShortCloseRequestRow = {
  id: string;
  order_id: string;
  mr_id: string;
  material: string;
  reason: string;
  requested_at: string;
  requested_by: string;
  status: "Pending" | "Approved" | "Rejected" | string;
  version: number;
  decision_reason: string | null;
  decided_at: string | null;
  decided_by: string | null;
  target_qty: number | null;
  actual_qty: number | null;
  remaining_qty: number | null;
  can_decide_state: "true" | "false" | "invalid";
};

export type ShortCloseResolutionReceipt = {
  mr_id: string;
  material: string;
  side: "warehouse" | "production";
  actor_id: string;
  at: string;
  reason: string;
  evidence_version: string | number;
};

export type ShortCloseSummary = {
  order_id: string;
  site_id: number;
  order_status: string;
  target_qty: number | null;
  actual_qty: number | null;
  remaining_qty: number | null;
  summary_version: string;
  materials: ShortCloseMaterialRow[];
  blockers: string[];
  can_request: boolean;
  can_warehouse: boolean;
  can_production: boolean;
  requests: ShortCloseRequestRow[];
  closure: ShortCloseRequestRow | null;
};

type ResolutionSide = "warehouse" | "production";

type SelectedMaterialRef = {
  key: string;
  mr_id: string;
  request_no: string;
  material: string;
};

type InvalidatedMaterialNotice = {
  key: string;
  request_no: string;
  material: string;
  reason: "missing" | "ineligible";
};

type SummaryLoadState =
  | { phase: "loading" }
  | { phase: "unsupported" }
  | { phase: "access_denied" }
  | { phase: "error"; message: string }
  | { phase: "malformed" }
  | { phase: "ready"; data: ShortCloseSummary };

type RequestSubmitAttempt = {
  idempotencyKey: string;
  orderId: string;
  actorUserId: string;
  mrRequestNo: string;
  summaryVersion: string;
  payload: { reason: string; mr_id: string; material: string; summary_version: string };
};

type RequestRecovery =
  | { phase: "uncertain"; attempt: RequestSubmitAttempt; message: string; reading: boolean; readError: string }
  | { phase: "verify_readback"; attempt: RequestSubmitAttempt; receipt: ShortCloseRequestRow; reading: boolean; readError: string }
  | {
      phase: "mismatch_after_receipt";
      attempt: RequestSubmitAttempt;
      receipt: ShortCloseRequestRow;
      observedPending: ShortCloseRequestRow | null;
      reading: boolean;
      readError: string;
    }
  | { phase: "observed_other"; attempt: RequestSubmitAttempt; observedPending: ShortCloseRequestRow; reading: boolean; readError: string }
  | {
      phase: "unverified_same_actor";
      attempt: RequestSubmitAttempt;
      observedPending: ShortCloseRequestRow;
      reading: boolean;
      readError: string;
    }
  | { phase: "unproven"; attempt: RequestSubmitAttempt; reading: boolean; readError: string }
  | { phase: "stale"; attempt: RequestSubmitAttempt; message: string };

type ResolutionAttempt = {
  idempotencyKey: string;
  orderId: string;
  actorUserId: string;
  mrId: string;
  requestNo: string;
  material: string;
  side: ResolutionSide;
  evidenceVersion: string | number | null;
  summaryVersion: string;
  payload: { side: ResolutionSide; reason: string; material: string; summary_version: string };
};

type ResolutionRecovery =
  | { phase: "uncertain"; attempt: ResolutionAttempt; message: string; reading: boolean; readError: string }
  | { phase: "verify_readback"; attempt: ResolutionAttempt; receipt: ShortCloseResolutionReceipt; reading: boolean; readError: string }
  | {
      phase: "mismatch_after_receipt";
      attempt: ResolutionAttempt;
      receipt: ShortCloseResolutionReceipt;
      observedStamp: ShortCloseActorStamp | null;
      reading: boolean;
      readError: string;
    }
  | { phase: "observed_other"; attempt: ResolutionAttempt; observedStamp: ShortCloseActorStamp; reading: boolean; readError: string }
  | {
      phase: "unverified_same_actor";
      attempt: ResolutionAttempt;
      observedStamp: ShortCloseActorStamp;
      reading: boolean;
      readError: string;
    }
  | { phase: "unproven"; attempt: ResolutionAttempt; reading: boolean; readError: string }
  | { phase: "stale"; attempt: ResolutionAttempt; message: string }
  | { phase: "resolved"; attempt: ResolutionAttempt; message: string };

type DecisionAttempt = {
  idempotencyKey: string;
  orderId: string;
  actorUserId: string;
  requestId: string;
  requestedBy: string;
  hadDecideAuthority: boolean;
  decision: "approve" | "reject";
  version: number;
  summaryVersion: string;
  payload: { decision: "approve" | "reject"; reason: string; version: number; summary_version: string };
};

type DecisionRecovery =
  | { phase: "uncertain"; attempt: DecisionAttempt; message: string; reading: boolean; readError: string }
  | {
      phase: "verify_readback";
      attempt: DecisionAttempt;
      receipt: ShortCloseRequestRow;
      reading: boolean;
      readError: string;
    }
  | {
      phase: "mismatch_after_receipt";
      attempt: DecisionAttempt;
      kind: "closed" | "rejected" | "other";
      receipt: ShortCloseRequestRow;
      observedRow: ShortCloseRequestRow | null;
      observedOrderStatus: string;
      observedSummary: ShortCloseSummary | null;
      mismatchDetail: string;
      reading: boolean;
      readError: string;
    }
  | {
      phase: "unverified_same_actor";
      attempt: DecisionAttempt;
      kind: "closed" | "rejected";
      observedRow: ShortCloseRequestRow;
      observedOrderStatus: string;
      observedSummary: ShortCloseSummary;
      reading: boolean;
      readError: string;
    }
  | {
      phase: "observed_other";
      attempt: DecisionAttempt;
      kind: "closed" | "rejected";
      observedActor: string;
      observedAt: string | null;
      observedReason: string | null;
      observedRow: ShortCloseRequestRow | null;
      observedClosure: ShortCloseRequestRow | null;
      observedOrderStatus: string;
      observedSummary: ShortCloseSummary;
      message: string;
    }
  | { phase: "still_pending"; attempt: DecisionAttempt; serverReq: ShortCloseRequestRow; reading: boolean; readError: string }
  | { phase: "stale"; attempt: DecisionAttempt; message: string }
  | { phase: "resolved"; attempt: DecisionAttempt; kind: "closed" | "rejected"; message: string; summary: ShortCloseSummary };

const ACTIVE_WO_STATUSES = new Set(["Released", "InProduction"]);

const BLOCKER_INFO: Readonly<Record<string, { label: string; step: string }>> = {
  WO_NOT_ACTIVE: {
    label: "WO tidak berada pada status aktif (Dirilis atau Dalam produksi).",
    step: "Periksa status WO; penutupan di bawah target hanya berlaku pada WO yang masih aktif.",
  },
  NO_SHORTFALL: {
    label: "Target meter WO sudah tercapai (tidak ada sisa unit yang belum diproduksi).",
    step: "Jalur tutup di bawah target tidak berlaku; gunakan alur penyelesaian WO normal.",
  },
  MATERIAL_EVIDENCE_REQUIRED: {
    label: "Bukti pengeluaran dan/atau penerimaan material pada MR belum lengkap di server.",
    step: "Lengkapi bukti keluar dan terima material antara Gudang dan Produksi. Data kosong tidak dianggap nol.",
  },
  HANDOVER_VARIANCE: {
    label: "Terdapat selisih serah terima fisik (jumlah keluar melebihi jumlah diterima).",
    step: "Tuntaskan selisih serah terima fisik antara Gudang dan Produksi berdasarkan bukti resmi. Catatan administratif tidak dapat menutup kehilangan fisik.",
  },
  MR_RESOLUTION_REQUIRED: {
    label: "Sisa pasokan material belum memiliki penyelesaian administratif dari Gudang dan Produksi.",
    step: "Catat konfirmasi penyelesaian administratif sisa pasokan dari Gudang dan Produksi (dua aktor berbeda) pada tabel material tanpa membuat mutasi stok fiktif.",
  },
  NO_SUPPLY_SHORTAGE: {
    label: "Tidak ada baris MR dengan kekurangan pasokan material yang terverifikasi.",
    step: "Jika unit tersisa masih akan diproduksi, biarkan WO tetap terbuka dan gunakan alur pelengkapan material biasa.",
  },
  UNIT_REVIEW_REQUIRED: {
    label: "Masih ada unit meter yang sedang diproses atau belum selesai ditinjau.",
    step: "Selesaikan atau tuntaskan status seluruh unit yang sedang diproses sebelum menyetujui penutupan.",
  },
  ACTIVE_REPLACEMENT: {
    label: "Masih ada permohonan penggantian meter yang belum diputuskan.",
    step: "Setujui atau tolak seluruh permohonan penggantian meter aktif pada WO ini terlebih dahulu.",
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIntOrNull(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isSafeInteger(value));
}

function isFiniteNumOrNull(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function isIdOrNull(value: unknown): value is string | number | null {
  return value === null || typeof value === "string" || (typeof value === "number" && Number.isFinite(value));
}

function normalizeIdentity(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function parseActorStamp(raw: unknown): ShortCloseActorStamp | null | "invalid" {
  if (raw === null || raw === undefined) return null;
  if (!isRecord(raw)) return "invalid";
  if (typeof raw.actor_id !== "string" || typeof raw.at !== "string" || typeof raw.reason !== "string") {
    return "invalid";
  }
  return { actor_id: raw.actor_id, at: raw.at, reason: raw.reason };
}

function parseResolutionReceipt(raw: unknown): ShortCloseResolutionReceipt | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.mr_id !== "string" ||
    !raw.mr_id.trim() ||
    typeof raw.material !== "string" ||
    !raw.material.trim() ||
    (raw.side !== "warehouse" && raw.side !== "production") ||
    typeof raw.actor_id !== "string" ||
    !raw.actor_id.trim() ||
    typeof raw.at !== "string" ||
    !raw.at.trim() ||
    typeof raw.reason !== "string" ||
    (typeof raw.evidence_version !== "string" && (typeof raw.evidence_version !== "number" || !Number.isFinite(raw.evidence_version)))
  ) {
    return null;
  }
  return {
    mr_id: raw.mr_id,
    material: raw.material,
    side: raw.side,
    actor_id: raw.actor_id,
    at: raw.at,
    reason: raw.reason,
    evidence_version: raw.evidence_version,
  };
}

function parseMaterialRow(raw: unknown): ShortCloseMaterialRow | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.mr_id !== "string" ||
    !raw.mr_id.trim() ||
    typeof raw.request_no !== "string" ||
    typeof raw.material !== "string" ||
    !raw.material.trim() ||
    typeof raw.match_status !== "string"
  ) {
    return null;
  }
  if (raw.uom !== null && raw.uom !== undefined && typeof raw.uom !== "string") return null;
  if (
    !isFiniteNumOrNull(raw.requested) ||
    !isFiniteNumOrNull(raw.issued) ||
    !isFiniteNumOrNull(raw.received) ||
    !isFiniteNumOrNull(raw.supply_gap) ||
    !isFiniteNumOrNull(raw.handover_gap)
  ) {
    return null;
  }
  if (!isIdOrNull(raw.issue_id ?? null) || !isIdOrNull(raw.receipt_id ?? null) || !isIdOrNull(raw.evidence_version ?? null)) {
    return null;
  }
  const warehouse = parseActorStamp(raw.warehouse);
  const production = parseActorStamp(raw.production);
  if (warehouse === "invalid" || production === "invalid") return null;
  return {
    mr_id: raw.mr_id,
    request_no: raw.request_no,
    material: raw.material,
    uom: typeof raw.uom === "string" ? raw.uom : null,
    requested: raw.requested,
    issued: raw.issued,
    received: raw.received,
    supply_gap: raw.supply_gap,
    handover_gap: raw.handover_gap,
    issue_id: (raw.issue_id ?? null) as string | number | null,
    receipt_id: (raw.receipt_id ?? null) as string | number | null,
    evidence_version: (raw.evidence_version ?? null) as string | number | null,
    warehouse,
    production,
    match_status: raw.match_status,
  };
}

function parseRequestRow(raw: unknown, requireCanDecide: boolean): ShortCloseRequestRow | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.id !== "string" ||
    !raw.id.trim() ||
    typeof raw.order_id !== "string" ||
    typeof raw.mr_id !== "string" ||
    typeof raw.material !== "string" ||
    typeof raw.reason !== "string" ||
    typeof raw.requested_at !== "string" ||
    typeof raw.requested_by !== "string" ||
    typeof raw.status !== "string" ||
    typeof raw.version !== "number" ||
    !Number.isSafeInteger(raw.version)
  ) {
    return null;
  }
  if (
    !isIntOrNull(raw.target_qty ?? null) ||
    !isIntOrNull(raw.actual_qty ?? null) ||
    !isIntOrNull(raw.remaining_qty ?? null)
  ) {
    return null;
  }
  let canDecideState: "true" | "false" | "invalid" = "false";
  if (Object.hasOwn(raw, "can_decide")) {
    if (typeof raw.can_decide === "boolean") {
      canDecideState = raw.can_decide ? "true" : "false";
    } else {
      canDecideState = "invalid";
    }
  } else if (requireCanDecide) {
    canDecideState = "invalid";
  }
  return {
    id: raw.id,
    order_id: raw.order_id,
    mr_id: raw.mr_id,
    material: raw.material,
    reason: raw.reason,
    requested_at: raw.requested_at,
    requested_by: raw.requested_by,
    status: raw.status,
    version: raw.version,
    decision_reason: typeof raw.decision_reason === "string" ? raw.decision_reason : null,
    decided_at: typeof raw.decided_at === "string" ? raw.decided_at : null,
    decided_by: typeof raw.decided_by === "string" ? raw.decided_by : null,
    target_qty: (raw.target_qty ?? null) as number | null,
    actual_qty: (raw.actual_qty ?? null) as number | null,
    remaining_qty: (raw.remaining_qty ?? null) as number | null,
    can_decide_state: canDecideState,
  };
}

export function parseShortCloseSummary(raw: unknown, expectedWoId: string): ShortCloseSummary | null {
  if (!isRecord(raw)) return null;
  if (raw.order_id !== expectedWoId) return null;
  if (typeof raw.site_id !== "number" || !Number.isSafeInteger(raw.site_id) || raw.site_id <= 0) return null;
  if (typeof raw.order_status !== "string" || !raw.order_status.trim()) return null;
  if (!isIntOrNull(raw.target_qty) || !isIntOrNull(raw.actual_qty) || !isIntOrNull(raw.remaining_qty)) return null;
  if (typeof raw.summary_version !== "string" || !raw.summary_version.trim()) return null;
  if (
    typeof raw.can_request !== "boolean" ||
    typeof raw.can_warehouse !== "boolean" ||
    typeof raw.can_production !== "boolean"
  ) {
    return null;
  }
  if (!Array.isArray(raw.blockers) || !raw.blockers.every((b) => typeof b === "string" && b.trim() !== "")) {
    return null;
  }
  if (!Array.isArray(raw.materials) || !Array.isArray(raw.requests)) return null;
  const materials: ShortCloseMaterialRow[] = [];
  for (const item of raw.materials) {
    const parsed = parseMaterialRow(item);
    if (!parsed) return null;
    materials.push(parsed);
  }
  const requests: ShortCloseRequestRow[] = [];
  for (const item of raw.requests) {
    const parsed = parseRequestRow(item, true);
    if (!parsed) return null;
    requests.push(parsed);
  }
  let closure: ShortCloseRequestRow | null = null;
  if (raw.closure !== null && raw.closure !== undefined) {
    const parsedClosure = parseRequestRow(raw.closure, false);
    if (!parsedClosure) return null;
    closure = parsedClosure;
  }
  return {
    order_id: raw.order_id,
    site_id: raw.site_id,
    order_status: raw.order_status,
    target_qty: raw.target_qty,
    actual_qty: raw.actual_qty,
    remaining_qty: raw.remaining_qty,
    summary_version: raw.summary_version,
    materials,
    blockers: raw.blockers,
    can_request: raw.can_request,
    can_warehouse: raw.can_warehouse,
    can_production: raw.can_production,
    requests,
    closure,
  };
}

function isUncertainWriteError(error: unknown): boolean {
  return !(error instanceof CommandError) || error.status >= 500;
}

function isConflictError(error: unknown): error is CommandError {
  return error instanceof CommandError && error.status === 409;
}

function isUnimplementedStatus(status: number | undefined, code: string | undefined): boolean {
  return (status === 404 || status === 405 || status === 501) && code !== "ACCESS_DENIED";
}

function formatShortCloseError(error: unknown): string {
  if (error instanceof CommandError) {
    if (error.code === "WO_NOT_ACTIVE") {
      return "WO tidak sedang aktif (Dirilis atau Dalam produksi). Muat ulang ringkasan sebelum melanjutkan.";
    }
    if (error.code === "SUMMARY_CHANGED") {
      return "Ringkasan WO atau bukti material berubah di server. Muat ulang ringkasan lalu tinjau ulang sebelum mengirim.";
    }
    if (error.code === "REQUEST_EVIDENCE_CHANGED") {
      return "Bukti material atau keluaran aktual berubah sejak permohonan dibuat. Tolak permohonan lama dan buat permohonan baru atas fakta terkini.";
    }
    if (error.code === "SHORT_CLOSE_BLOCKED") {
      return "Penutupan di bawah target masih tertahan kendala di server. Muat ulang ringkasan untuk melihat kendala terkini.";
    }
    if (error.code === "REQUEST_PENDING") {
      return "Sudah ada permohonan penutupan yang menunggu keputusan pada WO ini. Muat ulang ringkasan.";
    }
    if (error.code === "RECORD_CHANGED") {
      return "Versi permohonan berubah di server. Muat ulang ringkasan sebelum mencoba lagi.";
    }
    return error.message;
  }
  return error instanceof Error ? error.message : "Layanan belum dapat memenuhi permintaan.";
}

function formatTimestamp(value: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

function materialOptionKey(row: ShortCloseMaterialRow): string {
  return `${row.mr_id}::${row.material}`;
}

function matchStatusMeta(status: string): { label: string; tone: "unconfirmed" | "verify" | "blocked" } {
  if (status === "matched") return { label: "Cocok (lengkap)", tone: "unconfirmed" };
  if (status === "supply_gap") return { label: "Sisa pasokan", tone: "verify" };
  if (status === "handover_variance") return { label: "Selisih serah terima", tone: "blocked" };
  if (status === "missing_evidence") return { label: "Bukti belum lengkap", tone: "blocked" };
  return { label: status, tone: "verify" };
}

function requestStatusMeta(
  status: string,
  woClosed = false,
): { label: string; tone: "unconfirmed" | "verify" | "blocked" } {
  if (status === "Approved") return { label: "Disetujui (Penutupan sah)", tone: "unconfirmed" };
  if (status === "Rejected") return { label: woClosed ? "Ditolak" : "Ditolak (WO tetap terbuka)", tone: "blocked" };
  return { label: "Menunggu keputusan", tone: "verify" };
}

function matchesRequestReceipt(row: ShortCloseRequestRow, receipt: ShortCloseRequestRow): boolean {
  return (
    row.id === receipt.id &&
    row.order_id === receipt.order_id &&
    row.mr_id === receipt.mr_id &&
    row.material === receipt.material &&
    row.reason === receipt.reason &&
    row.version === receipt.version &&
    normalizeIdentity(row.requested_by) === normalizeIdentity(receipt.requested_by) &&
    row.requested_at === receipt.requested_at
  );
}

function matchesResolutionReceipt(
  row: ShortCloseMaterialRow | undefined,
  side: ResolutionSide,
  receipt: ShortCloseResolutionReceipt,
): boolean {
  if (!row) return false;
  const stamp = side === "warehouse" ? row.warehouse : row.production;
  if (!stamp) return false;
  return (
    row.mr_id === receipt.mr_id &&
    row.material === receipt.material &&
    normalizeIdentity(stamp.actor_id) === normalizeIdentity(receipt.actor_id) &&
    stamp.at === receipt.at &&
    stamp.reason === receipt.reason &&
    row.evidence_version !== null &&
    String(row.evidence_version) === String(receipt.evidence_version)
  );
}

function expectedDecisionStatus(decision: "approve" | "reject"): "Approved" | "Rejected" {
  return decision === "approve" ? "Approved" : "Rejected";
}

function isDecisionReceiptValidForAttempt(
  receipt: ShortCloseRequestRow,
  attempt: DecisionAttempt,
): boolean {
  return (
    receipt.order_id === attempt.orderId &&
    receipt.id === attempt.requestId &&
    normalizeIdentity(receipt.decided_by) === attempt.actorUserId &&
    receipt.status === expectedDecisionStatus(attempt.decision) &&
    receipt.decision_reason === attempt.payload.reason &&
    receipt.version === attempt.version + 1 &&
    typeof receipt.decided_at === "string" &&
    receipt.decided_at.trim() !== ""
  );
}

function matchesDecisionReadback(
  serverRow: ShortCloseRequestRow,
  receipt: ShortCloseRequestRow,
  attempt: DecisionAttempt,
): boolean {
  return (
    isDecisionReceiptValidForAttempt(receipt, attempt) &&
    serverRow.order_id === receipt.order_id &&
    serverRow.id === receipt.id &&
    serverRow.status === receipt.status &&
    serverRow.version === receipt.version &&
    normalizeIdentity(serverRow.decided_by) === normalizeIdentity(receipt.decided_by) &&
    serverRow.decision_reason === receipt.decision_reason &&
    serverRow.decided_at === receipt.decided_at
  );
}

function isSameFinalDecisionRow(a: ShortCloseRequestRow, b: ShortCloseRequestRow): boolean {
  return (
    a.id === b.id &&
    a.order_id === b.order_id &&
    a.status === b.status &&
    a.version === b.version &&
    normalizeIdentity(a.decided_by) === normalizeIdentity(b.decided_by) &&
    a.decided_at === b.decided_at &&
    a.decision_reason === b.decision_reason
  );
}

function isFinalDecisionContextStillConsistent(
  fresh: ShortCloseSummary,
  rec: Extract<DecisionRecovery, { phase: "unverified_same_actor" }>,
): boolean {
  if (rec.kind === "closed") {
    return Boolean(
      fresh.order_status === "Closed" &&
        fresh.closure &&
        fresh.closure.id === rec.attempt.requestId &&
        fresh.closure.status === "Approved" &&
        normalizeIdentity(fresh.closure.decided_by) === rec.attempt.actorUserId &&
        isSameFinalDecisionRow(fresh.closure, rec.observedRow),
    );
  }
  const freshReq = fresh.requests.find((r) => r.id === rec.attempt.requestId) ?? null;
  return Boolean(
    fresh.order_status !== "Closed" &&
      fresh.closure === null &&
      fresh.order_status === rec.observedOrderStatus &&
      freshReq &&
      freshReq.status === "Rejected" &&
      normalizeIdentity(freshReq.decided_by) === rec.attempt.actorUserId &&
      isSameFinalDecisionRow(freshReq, rec.observedRow),
  );
}

type ShortCloseSitePermission =
  | "short_close.request"
  | "short_close.warehouse"
  | "short_close.production"
  | "short_close.decide";

function hasLiveSitePermission(
  session: AccessSessionResponse,
  siteId: number,
  permission: ShortCloseSitePermission,
): boolean {
  if (!Array.isArray(session.sites) || session.sites.length === 0) return false;
  const site = session.sites.find((s) => s.site_id === siteId);
  if (!site || !Array.isArray(site.permissions) || site.permissions.length === 0) return false;
  return site.permissions.includes(permission);
}

function sitePermissionDeniedMessage(permission: ShortCloseSitePermission): string {
  switch (permission) {
    case "short_close.decide":
      return "Sesi terbaru tidak memiliki izin short_close.decide pada lokasi WO ini. Kirim ulang dibatalkan tanpa mengirim transaksi; muat ulang sesi atau minta otorisasi keputusan pada lokasi ini.";
    case "short_close.request":
      return "Sesi terbaru tidak memiliki izin short_close.request pada lokasi WO ini. Kirim ulang dibatalkan tanpa mengirim transaksi; muat ulang sesi atau minta otorisasi pengajuan pada lokasi ini.";
    case "short_close.warehouse":
      return "Sesi terbaru tidak memiliki izin short_close.warehouse pada lokasi WO ini. Kirim ulang dibatalkan tanpa mengirim transaksi; muat ulang sesi atau minta otorisasi Gudang pada lokasi ini.";
    case "short_close.production":
      return "Sesi terbaru tidak memiliki izin short_close.production pada lokasi WO ini. Kirim ulang dibatalkan tanpa mengirim transaksi; muat ulang sesi atau minta otorisasi Produksi pada lokasi ini.";
  }
}

let activeShortClosePanelSeq = 0;
let activeShortClosePanel: { seq: number; orderId: string; actorUserId: string | null } | null = null;

function readRequests(wo: string): ClosureDraft[] {
  try {
    const items: unknown = JSON.parse(localStorage.getItem("mes.wo.closure." + wo) ?? "[]");
    if (Array.isArray(items)) {
      return items.filter(
        (item) =>
          item &&
          (item.decision === "Ditutup" || item.decision === "Dibatalkan") &&
          typeof item.reason === "string" &&
          typeof item.when === "string",
      );
    }
  } catch {
    /* Requests can still be reviewed for the current session. */
  }
  return [];
}

function WorkOrderShortClosePanel({
  woId,
  orderNo,
  woStatus,
  onChanged,
}: {
  woId: string;
  orderNo: string;
  woStatus: string;
  onChanged?: () => void;
}) {
  const { t, number } = useI18n();
  const id = useId();
  const basePath = `planning/work-orders/${encodeURIComponent(woId)}/short-close`;

  const [state, setState] = useState<SummaryLoadState>({ phase: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState("");
  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);

  const sessionQuery = usePlanningData<AccessSessionResponse>("access/session");
  const sessionPending = sessionQuery.refreshing || (sessionQuery.data === undefined && !sessionQuery.error);
  const currentUserId = !sessionPending && !sessionQuery.error ? normalizeIdentity(sessionQuery.data?.user_id) : null;
  const sessionConfirmed = !sessionPending && !sessionQuery.error && currentUserId !== null;
  const actorUnavailable = !sessionConfirmed;
  const lastActorRef = useRef<string | null>(null);
  const woIdRef = useRef(woId);
  const actorRef = useRef<string | null>(currentUserId);
  const sessionConfirmedRef = useRef<boolean>(sessionConfirmed);
  const mountedRef = useRef(true);
  const panelSeqRef = useRef(0);
  const preflightAbortRef = useRef<AbortController | null>(null);
  const preflightGenRef = useRef(0);

  // Sync live context refs synchronously during render before any effect runs
  woIdRef.current = woId;
  actorRef.current = currentUserId;
  sessionConfirmedRef.current = sessionConfirmed;

  // Request submission state (draft preserved on 409 conflicts & 503 uncertain errors; scoped to WO + actor)
  const [selectedMaterialKey, setSelectedMaterialKey] = useState("");
  const [selectedMaterialRef, setSelectedMaterialRef] = useState<SelectedMaterialRef | null>(null);
  const [invalidatedMaterial, setInvalidatedMaterial] = useState<InvalidatedMaterialNotice | null>(null);
  const selectedMaterialRefCurrent = useRef<SelectedMaterialRef | null>(null);
  const invalidatedMaterialRefCurrent = useRef<InvalidatedMaterialNotice | null>(null);

  const [requestReason, setRequestReason] = useState("");
  const [requestDraftActor, setRequestDraftActor] = useState<string | null>(null);
  const [requestFieldError, setRequestFieldError] = useState<{ field: "material" | "reason"; message: string } | null>(null);
  const [requestBusy, setRequestBusy] = useState(false);
  const [requestConflict, setRequestConflict] = useState("");
  const [requestError, setRequestError] = useState("");
  const [requestRecovery, setRequestRecovery] = useState<RequestRecovery | null>(null);
  const requestMaterialRef = useRef<HTMLSelectElement | null>(null);
  const requestReasonRef = useRef<HTMLTextAreaElement | null>(null);

  // Administrative MR resolution dialog state
  const [resModal, setResModal] = useState<{ row: ShortCloseMaterialRow; side: ResolutionSide } | null>(null);
  const [resDraftActor, setResDraftActor] = useState<string | null>(null);
  const [resRowInvalidated, setResRowInvalidated] = useState("");
  const [resReason, setResReason] = useState("");
  const [resFieldError, setResFieldError] = useState("");
  const [resBusy, setResBusy] = useState(false);
  const [resConflict, setResConflict] = useState("");
  const [resError, setResError] = useState("");
  const [resRecovery, setResRecovery] = useState<ResolutionRecovery | null>(null);
  const resReasonRef = useRef<HTMLTextAreaElement | null>(null);
  const resCancelRef = useRef<HTMLButtonElement | null>(null);
  const resTriggerRef = useRef<HTMLButtonElement | null>(null);

  // Approve / Reject decision dialog state
  const [decModal, setDecModal] = useState<{ req: ShortCloseRequestRow; decision: "approve" | "reject" } | null>(null);
  const [decDraftActor, setDecDraftActor] = useState<string | null>(null);
  const [decReason, setDecReason] = useState("");
  const [decFieldError, setDecFieldError] = useState("");
  const [decBusy, setDecBusy] = useState(false);
  const [decConflictCode, setDecConflictCode] = useState("");
  const [decConflict, setDecConflict] = useState("");
  const [decError, setDecError] = useState("");
  const [decRecovery, setDecRecovery] = useState<DecisionRecovery | null>(null);
  const decReasonRef = useRef<HTMLTextAreaElement | null>(null);
  const decCancelRef = useRef<HTMLButtonElement | null>(null);
  const decTriggerRef = useRef<HTMLButtonElement | null>(null);

  const cancelPendingPreflights = useCallback(() => {
    preflightGenRef.current += 1;
    preflightAbortRef.current?.abort();
    preflightAbortRef.current = null;
  }, []);

  // Track active mounted panel instance & abort any in-flight recovery pre-flight on unmount or WO switch
  useEffect(() => {
    mountedRef.current = true;
    const seq = ++activeShortClosePanelSeq;
    panelSeqRef.current = seq;
    activeShortClosePanel = { seq, orderId: woId, actorUserId: actorRef.current };
    return () => {
      mountedRef.current = false;
      cancelPendingPreflights();
      if (activeShortClosePanel?.seq === seq) {
        activeShortClosePanel = null;
      }
    };
  }, [woId, cancelPendingPreflights]);

  useEffect(() => {
    if (activeShortClosePanel && activeShortClosePanel.seq === panelSeqRef.current) {
      activeShortClosePanel.actorUserId = currentUserId;
    }
    if (!sessionConfirmed || currentUserId === null) {
      cancelPendingPreflights();
    }
  }, [sessionConfirmed, currentUserId, cancelPendingPreflights]);

  useEffect(() => {
    selectedMaterialRefCurrent.current = selectedMaterialRef;
  }, [selectedMaterialRef]);
  useEffect(() => {
    invalidatedMaterialRefCurrent.current = invalidatedMaterial;
  }, [invalidatedMaterial]);

  const clearActorScopedDrafts = useCallback(() => {
    setRequestRecovery(null);
    setResRecovery(null);
    setDecRecovery(null);
    setRequestDraftActor(null);
    setResDraftActor(null);
    setDecDraftActor(null);
    setRequestReason("");
    setRequestFieldError(null);
    setRequestConflict("");
    setRequestError("");
    setResModal(null);
    setResReason("");
    setResFieldError("");
    setResConflict("");
    setResError("");
    setResRowInvalidated("");
    setDecModal(null);
    setDecReason("");
    setDecFieldError("");
    setDecConflict("");
    setDecConflictCode("");
    setDecError("");
  }, []);

  // Scope preserved drafts & recovery strictly to the originating confirmed actor context
  useEffect(() => {
    if (!sessionConfirmed || currentUserId === null) return;
    const prev = lastActorRef.current;
    lastActorRef.current = currentUserId;
    if (prev !== null && prev !== currentUserId) {
      cancelPendingPreflights();
      clearActorScopedDrafts();
    }
  }, [sessionConfirmed, currentUserId, clearActorScopedDrafts, cancelPendingPreflights]);

  const reconcileSelectionAgainstSummary = useCallback(
    (
      fresh: ShortCloseSummary,
    ):
      | { outcome: "preserved"; row: ShortCloseMaterialRow }
      | { outcome: "invalidated"; info: InvalidatedMaterialNotice }
      | { outcome: "still_invalidated"; info: InvalidatedMaterialNotice }
      | { outcome: "initialized" } => {
      const nextSelectable = fresh.materials.filter((m) => m.match_status !== "matched");
      const prevSelected = selectedMaterialRefCurrent.current;
      const prevInvalidated = invalidatedMaterialRefCurrent.current;

      if (prevSelected) {
        const stillEligible = nextSelectable.find((m) => materialOptionKey(m) === prevSelected.key);
        if (stillEligible) {
          const updatedRef: SelectedMaterialRef = {
            key: materialOptionKey(stillEligible),
            mr_id: stillEligible.mr_id,
            request_no: stillEligible.request_no,
            material: stillEligible.material,
          };
          selectedMaterialRefCurrent.current = updatedRef;
          invalidatedMaterialRefCurrent.current = null;
          setSelectedMaterialKey(updatedRef.key);
          setSelectedMaterialRef(updatedRef);
          setInvalidatedMaterial(null);
          return { outcome: "preserved", row: stillEligible };
        }
        const stillPresentAsMatched = fresh.materials.some((m) => materialOptionKey(m) === prevSelected.key);
        const info: InvalidatedMaterialNotice = {
          key: prevSelected.key,
          request_no: prevSelected.request_no,
          material: prevSelected.material,
          reason: stillPresentAsMatched ? "ineligible" : "missing",
        };
        selectedMaterialRefCurrent.current = null;
        invalidatedMaterialRefCurrent.current = info;
        setSelectedMaterialKey("");
        setSelectedMaterialRef(null);
        setInvalidatedMaterial(info);
        return { outcome: "invalidated", info };
      }

      if (prevInvalidated) {
        // Keep blocked until the operator makes an explicit new selection (even if only 1 option remains)
        setSelectedMaterialKey("");
        return { outcome: "still_invalidated", info: prevInvalidated };
      }

      if (nextSelectable.length > 0) {
        const first = nextSelectable[0];
        const initRef: SelectedMaterialRef = {
          key: materialOptionKey(first),
          mr_id: first.mr_id,
          request_no: first.request_no,
          material: first.material,
        };
        selectedMaterialRefCurrent.current = initRef;
        setSelectedMaterialKey(initRef.key);
        setSelectedMaterialRef(initRef);
      } else {
        setSelectedMaterialKey("");
      }
      return { outcome: "initialized" };
    },
    [],
  );

  const loadSummary = useCallback(async (): Promise<{
    data: ShortCloseSummary;
    selection: ReturnType<typeof reconcileSelectionAgainstSummary>;
  } | null> => {
    const seq = ++loadSeqRef.current;
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setRefreshing(true);
    try {
      const raw = await request<unknown>(basePath, { signal: controller.signal });
      if (controller.signal.aborted || seq !== loadSeqRef.current) return null;
      const parsed = parseShortCloseSummary(raw, woId);
      if (!parsed) {
        setState({ phase: "malformed" });
        return null;
      }
      const selection = reconcileSelectionAgainstSummary(parsed);
      setState({ phase: "ready", data: parsed });
      return { data: parsed, selection };
    } catch (err) {
      if (controller.signal.aborted || seq !== loadSeqRef.current) return null;
      if (err instanceof CommandError) {
        if (err.status === 403 || err.code === "ACCESS_DENIED") {
          setState({ phase: "access_denied" });
          return null;
        }
        if (isUnimplementedStatus(err.status, err.code)) {
          setState({ phase: "unsupported" });
          return null;
        }
        setState({ phase: "error", message: err.message });
        return null;
      }
      setState({ phase: "error", message: formatShortCloseError(err) });
      return null;
    } finally {
      if (!controller.signal.aborted && seq === loadSeqRef.current) {
        setRefreshing(false);
      }
    }
  }, [basePath, woId, reconcileSelectionAgainstSummary]);

  useEffect(() => {
    setState({ phase: "loading" });
    setNotice("");
    selectedMaterialRefCurrent.current = null;
    invalidatedMaterialRefCurrent.current = null;
    setSelectedMaterialKey("");
    setSelectedMaterialRef(null);
    setInvalidatedMaterial(null);
    setRequestReason("");
    setRequestDraftActor(null);
    setRequestFieldError(null);
    setRequestConflict("");
    setRequestError("");
    setRequestRecovery(null);
    setResModal(null);
    setResDraftActor(null);
    setResRowInvalidated("");
    setResRecovery(null);
    setDecModal(null);
    setDecDraftActor(null);
    setDecRecovery(null);
    void loadSummary();
    return () => {
      loadAbortRef.current?.abort();
    };
  }, [loadSummary]);

  const summary = state.phase === "ready" ? state.data : null;

  const selectableMaterials = useMemo(
    () => (summary ? summary.materials.filter((m) => m.match_status !== "matched") : []),
    [summary],
  );

  const pendingRequest = useMemo(
    () => summary?.requests.find((r) => r.status === "Pending") ?? null,
    [summary],
  );
  const latestRejected = useMemo(
    () => summary?.requests.find((r) => r.status === "Rejected") ?? null,
    [summary],
  );

  const isOfficialClosed = Boolean(
    summary && summary.order_status === "Closed" && summary.closure && summary.closure.status === "Approved",
  );
  const isActiveWo = Boolean(summary && ACTIVE_WO_STATUSES.has(summary.order_status));
  const hasShortfall = Boolean(summary && summary.remaining_qty !== null && summary.remaining_qty > 0);
  const canOpenRequestForm = Boolean(
    summary &&
      summary.can_request === true &&
      isActiveWo &&
      hasShortfall &&
      !pendingRequest &&
      !isOfficialClosed,
  );

  const activeRequestRecovery =
    sessionConfirmed &&
    requestRecovery &&
    requestRecovery.attempt.orderId === woId &&
    requestRecovery.attempt.actorUserId === currentUserId
      ? requestRecovery
      : null;

  const activeResRecovery =
    sessionConfirmed &&
    resRecovery &&
    resRecovery.attempt.orderId === woId &&
    resRecovery.attempt.actorUserId === currentUserId
      ? resRecovery
      : null;

  const activeDecRecovery =
    sessionConfirmed &&
    decRecovery &&
    decRecovery.attempt.orderId === woId &&
    decRecovery.attempt.actorUserId === currentUserId
      ? decRecovery
      : null;

  const canShowRequestDraft =
    sessionConfirmed && (requestDraftActor === null || requestDraftActor === currentUserId);
  const canShowResDraft =
    sessionConfirmed && (resDraftActor === null || resDraftActor === currentUserId);
  const canShowDecDraft =
    sessionConfirmed && (decDraftActor === null || decDraftActor === currentUserId);
  const hasHiddenRequestRecovery = Boolean(
    !sessionConfirmed &&
      ((requestRecovery && requestRecovery.attempt.orderId === woId) ||
        requestReason.trim() !== "" ||
        requestConflict !== ""),
  );

  const panelStateAttr = isOfficialClosed
    ? "closed"
    : pendingRequest
      ? "pending"
      : latestRejected
        ? "rejected"
        : "open";

  function formatNullableNumber(value: number | null): string {
    return value === null ? "—" : number(value);
  }

  function refreshAll() {
    setNotice("");
    sessionQuery.refresh();
    void loadSummary();
  }

  function isPanelStillActive(expectedOrderId: string, expectedActorId: string): boolean {
    if (!mountedRef.current) return false;
    if (woIdRef.current !== expectedOrderId) return false;
    if (
      panelSeqRef.current === 0 ||
      !activeShortClosePanel ||
      activeShortClosePanel.seq !== panelSeqRef.current ||
      activeShortClosePanel.orderId !== expectedOrderId
    ) {
      return false;
    }
    if (!sessionConfirmedRef.current || actorRef.current !== expectedActorId) {
      return false;
    }
    return true;
  }

  function isRecoveryContextActive(
    expectedOrderId: string,
    expectedActorId: string,
    expectedGen: number,
    signal: AbortSignal,
  ): boolean {
    if (signal.aborted) return false;
    if (preflightGenRef.current !== expectedGen) return false;
    return isPanelStillActive(expectedOrderId, expectedActorId);
  }

  async function runLiveRecoveryPreflight(
    expectedOrderId: string,
    expectedActorId: string,
    requiredPermission: ShortCloseSitePermission,
  ): Promise<
    | {
        ok: true;
        session: AccessSessionResponse;
        actorId: string;
        fresh: ShortCloseSummary;
        gen: number;
        signal: AbortSignal;
      }
    | { ok: false; cancelled: true }
    | { ok: false; cancelled: false; actorChanged: boolean; message: string }
  > {
    if (!isPanelStillActive(expectedOrderId, expectedActorId)) {
      if (!mountedRef.current || woIdRef.current !== expectedOrderId) {
        return { ok: false, cancelled: true };
      }
      sessionQuery.refresh();
      return {
        ok: false,
        cancelled: false,
        actorChanged: actorRef.current !== null && actorRef.current !== expectedActorId,
        message: "Identitas sesi aktif belum terkonfirmasi atau berbeda dari aktor asal. Kirim ulang dibatalkan tanpa mengirim POST.",
      };
    }

    cancelPendingPreflights();
    const controller = new AbortController();
    preflightAbortRef.current = controller;
    const gen = preflightGenRef.current;
    const { signal } = controller;

    let live: AccessSessionResponse;
    try {
      live = await request<AccessSessionResponse>("access/session", { signal });
    } catch {
      if (!isRecoveryContextActive(expectedOrderId, expectedActorId, gen, signal)) {
        return { ok: false, cancelled: true };
      }
      sessionQuery.refresh();
      return {
        ok: false,
        cancelled: false,
        actorChanged: false,
        message: "Gagal memverifikasi sesi aktif sebelum mengirim ulang. Aksi dibatalkan tanpa mengirim POST.",
      };
    }

    if (!isRecoveryContextActive(expectedOrderId, expectedActorId, gen, signal)) {
      return { ok: false, cancelled: true };
    }

    const liveActorId = normalizeIdentity(live?.user_id);
    if (!liveActorId) {
      sessionQuery.refresh();
      return {
        ok: false,
        cancelled: false,
        actorChanged: false,
        message: "Sesi aktif tidak mengembalikan identitas aktor yang sah. Kirim ulang dibatalkan tanpa mengirim POST.",
      };
    }
    if (liveActorId !== expectedActorId) {
      lastActorRef.current = liveActorId;
      clearActorScopedDrafts();
      sessionQuery.refresh();
      return {
        ok: false,
        cancelled: false,
        actorChanged: true,
        message: "Akun sesi aktif telah berubah. Draf akun lama dibersihkan dan kirim ulang dibatalkan tanpa mengirim POST.",
      };
    }

    let rawSummary: unknown;
    try {
      rawSummary = await request<unknown>(basePath, { signal });
    } catch (err) {
      if (!isRecoveryContextActive(expectedOrderId, expectedActorId, gen, signal)) {
        return { ok: false, cancelled: true };
      }
      if (err instanceof CommandError && (err.status === 403 || err.code === "ACCESS_DENIED")) {
        return {
          ok: false,
          cancelled: false,
          actorChanged: false,
          message: sitePermissionDeniedMessage(requiredPermission),
        };
      }
      return {
        ok: false,
        cancelled: false,
        actorChanged: false,
        message: "Gagal membaca ringkasan WO terbaru dari server. Muat ulang ringkasan dan periksa izin sebelum mengirim ulang; transaksi tidak dikirim.",
      };
    }

    if (!isRecoveryContextActive(expectedOrderId, expectedActorId, gen, signal)) {
      return { ok: false, cancelled: true };
    }

    const fresh = parseShortCloseSummary(rawSummary, expectedOrderId);
    if (!fresh) {
      return {
        ok: false,
        cancelled: false,
        actorChanged: false,
        message: "Ringkasan WO terbaru dari server tidak valid. Muat ulang ringkasan sebelum mengirim ulang; transaksi tidak dikirim.",
      };
    }

    reconcileSelectionAgainstSummary(fresh);
    setState({ phase: "ready", data: fresh });

    if (!hasLiveSitePermission(live, fresh.site_id, requiredPermission)) {
      sessionQuery.refresh();
      return {
        ok: false,
        cancelled: false,
        actorChanged: false,
        message: sitePermissionDeniedMessage(requiredPermission),
      };
    }

    return { ok: true, session: live, actorId: liveActorId, fresh, gen, signal };
  }

  // ---- MR Administrative Resolution Handlers ----
  function openResolutionModal(row: ShortCloseMaterialRow, side: ResolutionSide, trigger: HTMLButtonElement | null) {
    resTriggerRef.current = trigger;
    setResModal({ row, side });
    setResDraftActor(currentUserId);
    setResRowInvalidated("");
    setResReason("");
    setResFieldError("");
    setResConflict("");
    setResError("");
    setResRecovery(null);
  }

  function closeResolutionModal() {
    if (resBusy || (activeResRecovery && "reading" in activeResRecovery && activeResRecovery.reading)) return;
    setResModal(null);
    setResDraftActor(null);
    setResRowInvalidated("");
    setResRecovery(null);
    setResConflict("");
    setResError("");
    setResFieldError("");
    const trigger = resTriggerRef.current;
    resTriggerRef.current = null;
    if (trigger && trigger.isConnected) {
      window.requestAnimationFrame(() => trigger.focus());
    }
  }

  async function verifyResolutionAgainstReadback(
    attempt: ResolutionAttempt,
    receipt: ShortCloseResolutionReceipt | null,
  ) {
    const loaded = await loadSummary();
    if (!loaded) {
      if (receipt) {
        setResRecovery({
          phase: "verify_readback",
          attempt,
          receipt,
          reading: false,
          readError: "Baca ulang ringkasan belum berhasil. Ulangi baca ulang untuk memverifikasi tanda terima Anda.",
        });
      } else {
        setResRecovery({
          phase: "uncertain",
          attempt,
          message: "Hasil penyimpanan belum diketahui karena balasan server terputus. Baca ulang status server sebelum mengirim ulang.",
          reading: false,
          readError: "Baca ulang ringkasan belum berhasil. Coba baca ulang lagi.",
        });
      }
      return;
    }

    const fresh = loaded.data;
    const row = fresh.materials.find((m) => m.mr_id === attempt.mrId && m.material === attempt.material);
    const stamp = row ? (attempt.side === "warehouse" ? row.warehouse : row.production) : null;
    const sideLabel = attempt.side === "warehouse" ? t("Gudang") : t("Produksi");

    if (receipt) {
      if (matchesResolutionReceipt(row, attempt.side, receipt)) {
        setResModal(null);
        setResRecovery(null);
        setResReason("");
        setNotice(
          t(
            "Penyelesaian administratif sisi {side} untuk {material} terkonfirmasi pada server (aktor {actor}, {when}). Tidak ada transaksi stok fiktif dibuat.",
            {
              side: sideLabel,
              material: receipt.material,
              actor: receipt.actor_id,
              when: formatTimestamp(receipt.at),
            },
          ),
        );
        return;
      }
      setResRecovery({
        phase: "mismatch_after_receipt",
        attempt,
        receipt,
        observedStamp: stamp,
        reading: false,
        readError: "",
      });
      return;
    }

    // No POST receipt (previous response was lost / 503): NEVER confirm from GET alone or text similarity!
    if (stamp) {
      const sameActor = attempt.actorUserId !== null && normalizeIdentity(stamp.actor_id) === attempt.actorUserId;
      if (!sameActor) {
        setResRecovery({
          phase: "observed_other",
          attempt,
          observedStamp: stamp,
          reading: false,
          readError: "",
        });
      } else {
        setResRecovery({
          phase: "unverified_same_actor",
          attempt,
          observedStamp: stamp,
          reading: false,
          readError: "",
        });
      }
      return;
    }

    if (
      row &&
      row.match_status === "supply_gap" &&
      fresh.summary_version === attempt.summaryVersion &&
      (attempt.side === "warehouse" ? fresh.can_warehouse : fresh.can_production)
    ) {
      setResRecovery({ phase: "unproven", attempt, reading: false, readError: "" });
      return;
    }

    setResRecovery({
      phase: "stale",
      attempt,
      message: "Ringkasan WO atau bukti material berubah di server. Draf Anda dipertahankan; tinjau ringkasan terbaru sebelum mengirim.",
    });
  }

  async function executeResolutionAttempt(attempt: ResolutionAttempt) {
    if (!isPanelStillActive(attempt.orderId, attempt.actorUserId)) return;
    setResBusy(true);
    setResConflict("");
    setResError("");
    try {
      if (!isPanelStillActive(attempt.orderId, attempt.actorUserId)) return;
      const rawReceipt = await request<unknown>(`${basePath}/materials/${encodeURIComponent(attempt.mrId)}/resolution`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": attempt.idempotencyKey,
        },
        body: JSON.stringify(attempt.payload),
      });
      const receipt = parseResolutionReceipt(rawReceipt);
      const receiptValidForAttempt = Boolean(
        receipt &&
          receipt.mr_id === attempt.mrId &&
          receipt.material === attempt.material &&
          receipt.side === attempt.side &&
          receipt.reason === attempt.payload.reason &&
          (attempt.evidenceVersion === null || String(receipt.evidence_version) === String(attempt.evidenceVersion)) &&
          normalizeIdentity(receipt.actor_id) === attempt.actorUserId,
      );
      if (!receipt || !receiptValidForAttempt) {
        setResRecovery({
          phase: "uncertain",
          attempt,
          message: "Tanda terima pengesahan material dari server tidak cocok atau tidak lengkap. Baca ulang status server tanpa menganggap berhasil.",
          reading: false,
          readError: "",
        });
        return;
      }
      await verifyResolutionAgainstReadback(attempt, receipt);
    } catch (err) {
      if (isConflictError(err)) {
        setResRecovery(null);
        setResConflict(formatShortCloseError(err));
      } else if (isUncertainWriteError(err)) {
        setResRecovery({
          phase: "uncertain",
          attempt,
          message: formatShortCloseError(err),
          reading: false,
          readError: "",
        });
      } else {
        setResRecovery(null);
        setResError(formatShortCloseError(err));
      }
    } finally {
      if (mountedRef.current) setResBusy(false);
    }
  }

  async function submitResolution(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!summary || !resModal || resBusy || resRowInvalidated) return;
    if (!sessionConfirmed || currentUserId === null) {
      setResError("Identitas sesi aktif belum terkonfirmasi. Muat ulang sesi sebelum mengirim.");
      return;
    }
    const trimmed = resReason.trim();
    if (!trimmed) {
      setResFieldError("Isi alasan penyelesaian administratif sisa pasokan.");
      resReasonRef.current?.focus();
      return;
    }
    setResFieldError("");
    setResDraftActor(currentUserId);
    const attempt: ResolutionAttempt = {
      idempotencyKey: crypto.randomUUID(),
      orderId: woId,
      actorUserId: currentUserId,
      mrId: resModal.row.mr_id,
      requestNo: resModal.row.request_no,
      material: resModal.row.material,
      side: resModal.side,
      evidenceVersion: resModal.row.evidence_version,
      summaryVersion: summary.summary_version,
      payload: {
        side: resModal.side,
        reason: trimmed,
        material: resModal.row.material,
        summary_version: summary.summary_version,
      },
    };
    await executeResolutionAttempt(attempt);
  }

  async function handleVerifiedResolutionResend(
    rec: Extract<ResolutionRecovery, { phase: "unproven" | "unverified_same_actor" }>,
  ) {
    if (resBusy || rec.reading) return;
    setResBusy(true);
    setResError("");
    const requiredPerm: ShortCloseSitePermission =
      rec.attempt.side === "warehouse" ? "short_close.warehouse" : "short_close.production";
    const pre = await runLiveRecoveryPreflight(rec.attempt.orderId, rec.attempt.actorUserId, requiredPerm);
    if (!pre.ok) {
      if (pre.cancelled) return;
      setResBusy(false);
      if (pre.actorChanged) {
        setNotice(t(pre.message));
      } else {
        setResError(pre.message);
      }
      return;
    }
    const hasFreshFlag =
      rec.attempt.side === "warehouse" ? pre.fresh.can_warehouse === true : pre.fresh.can_production === true;
    if (!hasFreshFlag) {
      setResBusy(false);
      setResError(sitePermissionDeniedMessage(requiredPerm));
      return;
    }
    if (rec.phase === "unproven") {
      const freshRow = pre.fresh.materials.find(
        (m) => m.mr_id === rec.attempt.mrId && m.material === rec.attempt.material,
      );
      const freshStamp = freshRow
        ? rec.attempt.side === "warehouse"
          ? freshRow.warehouse
          : freshRow.production
        : null;
      const otherStamp = freshRow
        ? rec.attempt.side === "warehouse"
          ? freshRow.production
          : freshRow.warehouse
        : null;
      const stillEligible = Boolean(
        ACTIVE_WO_STATUSES.has(pre.fresh.order_status) &&
          pre.fresh.summary_version === rec.attempt.summaryVersion &&
          freshRow &&
          freshRow.match_status === "supply_gap" &&
          freshRow.issue_id !== null &&
          freshRow.receipt_id !== null &&
          freshStamp === null &&
          (!otherStamp || normalizeIdentity(otherStamp.actor_id) !== pre.actorId),
      );
      if (!stillEligible) {
        setResBusy(false);
        setResError("Status WO, bukti material, atau versi ringkasan berubah pada data terbaru. Transaksi tidak dikirim; tinjau ringkasan terbaru sebelum mengirim.");
        return;
      }
    }
    if (!isRecoveryContextActive(rec.attempt.orderId, rec.attempt.actorUserId, pre.gen, pre.signal)) {
      return;
    }
    await executeResolutionAttempt(rec.attempt);
  }

  async function readbackResolution() {
    if (!activeResRecovery || activeResRecovery.phase === "resolved" || activeResRecovery.phase === "stale") return;
    const attempt = activeResRecovery.attempt;
    const receipt =
      activeResRecovery.phase === "verify_readback" || activeResRecovery.phase === "mismatch_after_receipt"
        ? activeResRecovery.receipt
        : null;
    setResRecovery({ ...activeResRecovery, reading: true, readError: "" } as ResolutionRecovery);
    await verifyResolutionAgainstReadback(attempt, receipt);
  }

  async function refreshResolutionConflict() {
    const loaded = await loadSummary();
    if (loaded && resModal) {
      const updated = loaded.data.materials.find(
        (m) => m.mr_id === resModal.row.mr_id && m.material === resModal.row.material,
      );
      const existingStamp = updated ? (resModal.side === "warehouse" ? updated.warehouse : updated.production) : null;
      if (updated) {
        setResModal({ row: updated, side: resModal.side });
      }
      if (!updated || updated.match_status !== "supply_gap" || updated.issue_id === null || updated.receipt_id === null) {
        setResRowInvalidated(
          t("Baris MR asal ({mr} · {material}) berubah atau tidak lagi berstatus sisa pasokan yang dapat disahkan. Draf alasan Anda dipertahankan, tetapi penyimpanan ditahan.", {
            mr: resModal.row.request_no,
            material: resModal.row.material,
          }),
        );
      } else if (existingStamp) {
        setResRowInvalidated(
          t("Sisi ini sudah memiliki catatan di server oleh {actor} ({when}). Draf alasan Anda dipertahankan dan penyimpanan ditahan.", {
            actor: existingStamp.actor_id,
            when: formatTimestamp(existingStamp.at),
          }),
        );
      } else {
        setResRowInvalidated("");
        setNotice(t("Ringkasan dimuat ulang. Draf alasan Anda tetap dipertahankan untuk ditinjau ulang."));
      }
      setResConflict("");
      setResRecovery(null);
    }
  }

  // ---- Short-Close Request Submission Handlers ----
  async function verifyRequestAgainstReadback(
    attempt: RequestSubmitAttempt,
    receipt: ShortCloseRequestRow | null,
  ) {
    const loaded = await loadSummary();
    if (!loaded) {
      if (receipt) {
        setRequestRecovery({
          phase: "verify_readback",
          attempt,
          receipt,
          reading: false,
          readError: "Baca ulang ringkasan belum berhasil. Ulangi baca ulang untuk memverifikasi tanda terima pengajuan Anda.",
        });
      } else {
        setRequestRecovery({
          phase: "uncertain",
          attempt,
          message: "Hasil pengajuan belum diketahui karena balasan server terputus. Baca ulang status server sebelum mengirim ulang.",
          reading: false,
          readError: "Baca ulang ringkasan belum berhasil. Coba baca ulang lagi.",
        });
      }
      return;
    }

    const fresh = loaded.data;
    if (receipt) {
      const matched = fresh.requests.find((r) => matchesRequestReceipt(r, receipt));
      if (matched) {
        setRequestReason("");
        setRequestFieldError(null);
        setRequestRecovery(null);
        setNotice(
          t("Permohonan penutupan ({id}) terkonfirmasi pada server (Menunggu keputusan). WO masih terbuka dan target tidak berubah.", {
            id: receipt.id,
          }),
        );
        return;
      }
      const otherPending = fresh.requests.find((r) => r.status === "Pending") ?? null;
      setRequestRecovery({
        phase: "mismatch_after_receipt",
        attempt,
        receipt,
        observedPending: otherPending,
        reading: false,
        readError: "",
      });
      return;
    }

    // No POST receipt (previous response was lost / 503): NEVER confirm from Pending status or text similarity!
    const foundPending = fresh.requests.find((r) => r.status === "Pending") ?? null;
    if (foundPending) {
      const sameActor =
        attempt.actorUserId !== null && normalizeIdentity(foundPending.requested_by) === attempt.actorUserId;
      if (!sameActor) {
        setRequestRecovery({
          phase: "observed_other",
          attempt,
          observedPending: foundPending,
          reading: false,
          readError: "",
        });
      } else {
        setRequestRecovery({
          phase: "unverified_same_actor",
          attempt,
          observedPending: foundPending,
          reading: false,
          readError: "",
        });
      }
      return;
    }

    if (
      fresh.summary_version === attempt.summaryVersion &&
      fresh.can_request === true &&
      sessionConfirmed &&
      currentUserId === attempt.actorUserId
    ) {
      setRequestRecovery({ phase: "unproven", attempt, reading: false, readError: "" });
      return;
    }

    setRequestRecovery({
      phase: "stale",
      attempt,
      message: "Ringkasan WO berubah di server. Draf pengajuan Anda tetap dipertahankan; tinjau angka, referensi MR, dan kendala terbaru sebelum mengirim.",
    });
  }

  async function executeRequestAttempt(attempt: RequestSubmitAttempt) {
    if (!isPanelStillActive(attempt.orderId, attempt.actorUserId)) return;
    setRequestBusy(true);
    setRequestConflict("");
    setRequestError("");
    try {
      if (!isPanelStillActive(attempt.orderId, attempt.actorUserId)) return;
      const rawReceipt = await request<unknown>(`${basePath}/requests`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": attempt.idempotencyKey,
        },
        body: JSON.stringify(attempt.payload),
      });
      const receipt = parseRequestRow(rawReceipt, false);
      const receiptValidForAttempt = Boolean(
        receipt &&
          receipt.order_id === attempt.orderId &&
          receipt.mr_id === attempt.payload.mr_id &&
          receipt.material === attempt.payload.material &&
          receipt.reason === attempt.payload.reason &&
          normalizeIdentity(receipt.requested_by) === attempt.actorUserId,
      );
      if (!receipt || !receiptValidForAttempt) {
        setRequestRecovery({
          phase: "uncertain",
          attempt,
          message: "Tanda terima pengajuan dari server tidak cocok atau tidak lengkap. Baca ulang status server tanpa menganggap berhasil.",
          reading: false,
          readError: "",
        });
        return;
      }
      await verifyRequestAgainstReadback(attempt, receipt);
    } catch (err) {
      if (isConflictError(err)) {
        setRequestRecovery(null);
        setRequestConflict(formatShortCloseError(err));
      } else if (isUncertainWriteError(err)) {
        setRequestRecovery({
          phase: "uncertain",
          attempt,
          message: formatShortCloseError(err),
          reading: false,
          readError: "",
        });
      } else {
        setRequestRecovery(null);
        setRequestError(formatShortCloseError(err));
      }
    } finally {
      if (mountedRef.current) setRequestBusy(false);
    }
  }

  async function submitShortCloseRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!summary || !canOpenRequestForm || requestBusy) return;
    if (!sessionConfirmed || currentUserId === null) {
      setRequestError("Identitas sesi aktif belum terkonfirmasi. Muat ulang sesi sebelum mengirim.");
      return;
    }
    if (invalidatedMaterial || !selectedMaterialKey) {
      setRequestFieldError({
        field: "material",
        message: "Referensi MR asal sudah tidak berlaku. Pilih referensi MR & material baru secara eksplisit.",
      });
      requestMaterialRef.current?.focus();
      return;
    }
    const chosen = selectableMaterials.find((m) => materialOptionKey(m) === selectedMaterialKey);
    if (!chosen) {
      setRequestFieldError({
        field: "material",
        message: "Pilih baris MR dan material dengan kekurangan atau kendala.",
      });
      requestMaterialRef.current?.focus();
      return;
    }
    const trimmed = requestReason.trim();
    if (!trimmed) {
      setRequestFieldError({
        field: "reason",
        message: "Isi alasan penutupan di bawah target karena kekurangan material.",
      });
      requestReasonRef.current?.focus();
      return;
    }
    setRequestFieldError(null);
    setRequestDraftActor(currentUserId);
    const attempt: RequestSubmitAttempt = {
      idempotencyKey: crypto.randomUUID(),
      orderId: woId,
      actorUserId: currentUserId,
      mrRequestNo: chosen.request_no,
      summaryVersion: summary.summary_version,
      payload: {
        reason: trimmed,
        mr_id: chosen.mr_id,
        material: chosen.material,
        summary_version: summary.summary_version,
      },
    };
    await executeRequestAttempt(attempt);
  }

  async function handleVerifiedRequestResend(
    rec: Extract<RequestRecovery, { phase: "unproven" | "unverified_same_actor" }>,
  ) {
    if (requestBusy || rec.reading) return;
    setRequestBusy(true);
    setRequestError("");
    const pre = await runLiveRecoveryPreflight(
      rec.attempt.orderId,
      rec.attempt.actorUserId,
      "short_close.request",
    );
    if (!pre.ok) {
      if (pre.cancelled) return;
      setRequestBusy(false);
      if (pre.actorChanged) {
        setNotice(t(pre.message));
      } else {
        setRequestError(pre.message);
      }
      return;
    }
    if (pre.fresh.can_request !== true) {
      setRequestBusy(false);
      setRequestError(sitePermissionDeniedMessage("short_close.request"));
      return;
    }
    if (rec.phase === "unproven") {
      const freshPending = pre.fresh.requests.some((r) => r.status === "Pending");
      const freshShortfall = pre.fresh.remaining_qty !== null && pre.fresh.remaining_qty > 0;
      const freshMat = pre.fresh.materials.find(
        (m) => m.mr_id === rec.attempt.payload.mr_id && m.material === rec.attempt.payload.material,
      );
      const stillEligible = Boolean(
        ACTIVE_WO_STATUSES.has(pre.fresh.order_status) &&
          freshShortfall &&
          !freshPending &&
          pre.fresh.summary_version === rec.attempt.summaryVersion &&
          freshMat &&
          freshMat.match_status !== "matched",
      );
      if (!stillEligible) {
        setRequestBusy(false);
        setRequestError("Status WO, referensi MR, atau versi ringkasan berubah pada data terbaru. Transaksi tidak dikirim; tinjau ringkasan terbaru sebelum mengirim.");
        return;
      }
    }
    if (!isRecoveryContextActive(rec.attempt.orderId, rec.attempt.actorUserId, pre.gen, pre.signal)) {
      return;
    }
    await executeRequestAttempt(rec.attempt);
  }

  async function readbackRequestSubmit() {
    if (!activeRequestRecovery || activeRequestRecovery.phase === "stale") return;
    const attempt = activeRequestRecovery.attempt;
    const receipt =
      activeRequestRecovery.phase === "verify_readback" || activeRequestRecovery.phase === "mismatch_after_receipt"
        ? activeRequestRecovery.receipt
        : null;
    setRequestRecovery({ ...activeRequestRecovery, reading: true, readError: "" } as RequestRecovery);
    await verifyRequestAgainstReadback(attempt, receipt);
  }

  async function refreshRequestConflict() {
    const loaded = await loadSummary();
    if (loaded) {
      setRequestConflict("");
      setRequestRecovery(null);
      if (loaded.selection.outcome === "preserved") {
        setNotice(
          t("Ringkasan dimuat ulang. Draf alasan dan pilihan MR ({mr} · {material}) masih layak dan dipertahankan.", {
            mr: loaded.selection.row.request_no,
            material: loaded.selection.row.material,
          }),
        );
      } else if (loaded.selection.outcome === "invalidated" || loaded.selection.outcome === "still_invalidated") {
        setNotice(
          t(
            "Ringkasan dimuat ulang. Referensi MR asal ({mr} · {material}) berubah atau tidak lagi layak. Draf alasan disimpan; pilih referensi MR baru secara eksplisit sebelum mengajukan.",
            {
              mr: loaded.selection.info.request_no,
              material: loaded.selection.info.material,
            },
          ),
        );
      } else {
        setNotice(t("Ringkasan dimuat ulang. Draf alasan Anda tetap dipertahankan; periksa pilihan MR sebelum mengirim."));
      }
    }
  }

  // ---- Approve / Reject Decision Handlers ----
  function openDecisionModal(req: ShortCloseRequestRow, decision: "approve" | "reject", trigger: HTMLButtonElement | null) {
    decTriggerRef.current = trigger;
    setDecModal({ req, decision });
    setDecDraftActor(currentUserId);
    setDecReason("");
    setDecFieldError("");
    setDecConflictCode("");
    setDecConflict("");
    setDecError("");
    setDecRecovery(null);
  }

  function closeDecisionModal() {
    if (decBusy || (activeDecRecovery && "reading" in activeDecRecovery && activeDecRecovery.reading)) return;
    setDecModal(null);
    setDecDraftActor(null);
    setDecRecovery(null);
    setDecConflictCode("");
    setDecConflict("");
    setDecError("");
    setDecFieldError("");
    const trigger = decTriggerRef.current;
    decTriggerRef.current = null;
    if (trigger && trigger.isConnected) {
      window.requestAnimationFrame(() => trigger.focus());
    }
  }

  async function verifyDecisionReadback(attempt: DecisionAttempt, receipt: ShortCloseRequestRow | null) {
    const loaded = await loadSummary();
    if (!loaded) {
      if (receipt) {
        if (isDecisionReceiptValidForAttempt(receipt, attempt)) {
          setDecRecovery({
            phase: "verify_readback",
            attempt,
            receipt,
            reading: false,
            readError: "Baca ulang ringkasan dari server gagal. Ulangi baca ulang sebelum mengambil tindakan lain.",
          });
        } else {
          setDecRecovery({
            phase: "mismatch_after_receipt",
            attempt,
            kind: "other",
            receipt,
            observedRow: null,
            observedOrderStatus: summary?.order_status ?? woStatus,
            observedSummary: summary,
            mismatchDetail:
              "Tanda terima POST dari server tidak cocok dengan target WO, ID permohonan, aktor, aksi, alasan, versi, atau waktu keputusan percobaan Anda.",
            reading: false,
            readError: "Baca ulang ringkasan dari server gagal. Ulangi baca ulang untuk melihat fakta WO terbaru.",
          });
        }
      } else {
        setDecRecovery({
          phase: "uncertain",
          attempt,
          message:
            attempt.decision === "reject"
              ? "Hasil penolakan belum terkonfirmasi karena baca ulang gagal."
              : "Hasil keputusan belum terkonfirmasi karena baca ulang gagal.",
          reading: false,
          readError: "Baca ulang ringkasan dari server gagal. Ulangi baca ulang sebelum mengambil tindakan lain.",
        });
      }
      return;
    }

    const fresh = loaded.data;
    const isClosedForReq = Boolean(
      fresh.order_status === "Closed" &&
        fresh.closure &&
        fresh.closure.id === attempt.requestId &&
        fresh.closure.status === "Approved",
    );
    const updatedReq = fresh.requests.find((r) => r.id === attempt.requestId) ?? null;
    const isRejectedForReq = Boolean(!isClosedForReq && updatedReq && updatedReq.status === "Rejected");

    if (isClosedForReq && fresh.closure) {
      onChanged?.();
      if (receipt !== null) {
        if (attempt.decision === "approve" && matchesDecisionReadback(fresh.closure, receipt, attempt)) {
          setDecRecovery({
            phase: "resolved",
            attempt,
            kind: "closed",
            summary: fresh,
            message: t(
              "Penutupan WO sah terkonfirmasi pada server: target {target}, selesai {actual}, tidak diproduksi {remaining}.",
              {
                target: formatNullableNumber(fresh.closure.target_qty ?? fresh.target_qty),
                actual: formatNullableNumber(fresh.closure.actual_qty ?? fresh.actual_qty),
                remaining: formatNullableNumber(fresh.closure.remaining_qty ?? fresh.remaining_qty),
              },
            ),
          });
          setNotice(
            t("Penutupan WO sah tercatat: target {target}, selesai {actual}, tidak diproduksi {remaining}.", {
              target: formatNullableNumber(fresh.closure.target_qty ?? fresh.target_qty),
              actual: formatNullableNumber(fresh.closure.actual_qty ?? fresh.actual_qty),
              remaining: formatNullableNumber(fresh.closure.remaining_qty ?? fresh.remaining_qty),
            }),
          );
        } else {
          setDecRecovery({
            phase: "mismatch_after_receipt",
            attempt,
            kind: "closed",
            receipt,
            observedRow: fresh.closure,
            observedOrderStatus: fresh.order_status,
            observedSummary: fresh,
            mismatchDetail: isDecisionReceiptValidForAttempt(receipt, attempt)
              ? "Baca ulang ringkasan server tidak cocok dengan tanda terima keputusan (status WO, status permohonan, aktor, alasan, versi, atau waktu keputusan berbeda)."
              : "Tanda terima POST dari server tidak cocok dengan target WO, ID permohonan, aktor, aksi, alasan, versi, atau waktu keputusan percobaan Anda.",
            reading: false,
            readError: "",
          });
        }
        window.requestAnimationFrame(() => decCancelRef.current?.focus());
        return;
      }

      // No POST receipt (503 / dropped reply): NEVER confirm own attempt from Closed GET alone, even for same actor or identical reason!
      const sameActor = normalizeIdentity(fresh.closure.decided_by) === attempt.actorUserId;
      if (attempt.decision === "approve" && sameActor) {
        setDecRecovery({
          phase: "unverified_same_actor",
          attempt,
          kind: "closed",
          observedRow: fresh.closure,
          observedOrderStatus: fresh.order_status,
          observedSummary: fresh,
          reading: false,
          readError: "",
        });
      } else {
        setDecRecovery({
          phase: "observed_other",
          attempt,
          kind: "closed",
          observedActor: fresh.closure.decided_by ?? "—",
          observedAt: fresh.closure.decided_at,
          observedReason: fresh.closure.decision_reason,
          observedRow: fresh.closure,
          observedClosure: fresh.closure,
          observedOrderStatus: fresh.order_status,
          observedSummary: fresh,
          message: t(
            "Fakta terbaru WO: WO sudah ditutup sah oleh {actor} ({when}). Pengiriman keputusan Anda sendiri tidak terkonfirmasi; draf alasan Anda dipertahankan tanpa kirim ulang otomatis.",
            {
              actor: fresh.closure.decided_by ?? "—",
              when: formatTimestamp(fresh.closure.decided_at),
            },
          ),
        });
      }
      window.requestAnimationFrame(() => decCancelRef.current?.focus());
      return;
    }

    if (isRejectedForReq && updatedReq) {
      onChanged?.();
      if (receipt !== null) {
        if (
          attempt.decision === "reject" &&
          fresh.order_status !== "Closed" &&
          matchesDecisionReadback(updatedReq, receipt, attempt)
        ) {
          setDecRecovery({
            phase: "resolved",
            attempt,
            kind: "rejected",
            summary: fresh,
            message: t("Terkonfirmasi pada server: permohonan ditolak dan WO tetap terbuka."),
          });
          setNotice(t("Permohonan penutupan ditolak. WO tetap terbuka."));
        } else {
          setDecRecovery({
            phase: "mismatch_after_receipt",
            attempt,
            kind: "rejected",
            receipt,
            observedRow: updatedReq,
            observedOrderStatus: fresh.order_status,
            observedSummary: fresh,
            mismatchDetail: isDecisionReceiptValidForAttempt(receipt, attempt)
              ? "Baca ulang ringkasan server tidak cocok dengan tanda terima keputusan (status WO, status permohonan, aktor, alasan, versi, atau waktu keputusan berbeda)."
              : "Tanda terima POST dari server tidak cocok dengan target WO, ID permohonan, aktor, aksi, alasan, versi, atau waktu keputusan percobaan Anda.",
            reading: false,
            readError: "",
          });
        }
        window.requestAnimationFrame(() => decCancelRef.current?.focus());
        return;
      }

      // No POST receipt (503 / dropped reply): NEVER confirm own attempt from Rejected GET alone, even for same actor or identical reason!
      const sameActor = normalizeIdentity(updatedReq.decided_by) === attempt.actorUserId;
      if (attempt.decision === "reject" && fresh.order_status !== "Closed" && sameActor) {
        setDecRecovery({
          phase: "unverified_same_actor",
          attempt,
          kind: "rejected",
          observedRow: updatedReq,
          observedOrderStatus: fresh.order_status,
          observedSummary: fresh,
          reading: false,
          readError: "",
        });
      } else {
        const closedByOther =
          fresh.order_status === "Closed" && fresh.closure && fresh.closure.id !== attempt.requestId
            ? fresh.closure
            : null;
        setDecRecovery({
          phase: "observed_other",
          attempt,
          kind: closedByOther ? "closed" : "rejected",
          observedActor: (closedByOther ? closedByOther.decided_by : updatedReq.decided_by) ?? "—",
          observedAt: closedByOther ? closedByOther.decided_at : updatedReq.decided_at,
          observedReason: closedByOther ? closedByOther.decision_reason : updatedReq.decision_reason,
          observedRow: updatedReq,
          observedClosure: closedByOther,
          observedOrderStatus: fresh.order_status,
          observedSummary: fresh,
          message: closedByOther
            ? t(
                "Konteks keputusan WO berubah: WO kini sudah ditutup sah melalui permohonan lain ({closureId}) oleh {actor} ({when}). Pengiriman Anda pada permohonan asal ({reqId}) tetap belum terkonfirmasi; transaksi susulan tidak dikirim dan draf alasan Anda dipertahankan.",
                {
                  closureId: closedByOther.id,
                  actor: closedByOther.decided_by ?? "—",
                  when: formatTimestamp(closedByOther.decided_at),
                  reqId: attempt.requestId,
                },
              )
            : fresh.order_status === "Closed"
              ? t(
                  "Fakta terbaru WO: WO berstatus Ditutup dan permohonan asal ({reqId}) tercatat ditolak oleh {actor} ({when}). Keputusan Anda sendiri belum terkonfirmasi; draf alasan Anda dipertahankan tanpa kirim ulang otomatis.",
                  {
                    reqId: attempt.requestId,
                    actor: updatedReq.decided_by ?? "—",
                    when: formatTimestamp(updatedReq.decided_at),
                  },
                )
              : t(
                  "Fakta terbaru WO: permohonan ditolak oleh {actor} ({when}) sehingga WO tetap terbuka. Keputusan Anda sendiri belum terkonfirmasi; draf alasan Anda dipertahankan tanpa kirim ulang otomatis.",
                  {
                    actor: updatedReq.decided_by ?? "—",
                    when: formatTimestamp(updatedReq.decided_at),
                  },
                ),
        });
      }
      window.requestAnimationFrame(() => decCancelRef.current?.focus());
      return;
    }

    if (receipt !== null) {
      setDecRecovery({
        phase: "mismatch_after_receipt",
        attempt,
        kind: "other",
        receipt,
        observedRow: updatedReq,
        observedOrderStatus: fresh.order_status,
        observedSummary: fresh,
        mismatchDetail: isDecisionReceiptValidForAttempt(receipt, attempt)
          ? "Baca ulang ringkasan server tidak cocok dengan tanda terima keputusan (status WO, status permohonan, aktor, alasan, versi, atau waktu keputusan berbeda)."
          : "Tanda terima POST dari server tidak cocok dengan target WO, ID permohonan, aktor, aksi, alasan, versi, atau waktu keputusan percobaan Anda.",
        reading: false,
        readError: "",
      });
      return;
    }

    if (
      updatedReq &&
      updatedReq.status === "Pending" &&
      updatedReq.version === attempt.version &&
      fresh.summary_version === attempt.summaryVersion &&
      updatedReq.can_decide_state === "true" &&
      normalizeIdentity(updatedReq.requested_by) !== attempt.actorUserId &&
      (attempt.decision === "reject" || fresh.blockers.length === 0)
    ) {
      setDecRecovery({
        phase: "still_pending",
        attempt,
        serverReq: updatedReq,
        reading: false,
        readError: "",
      });
      return;
    }

    setDecRecovery({
      phase: "stale",
      attempt,
      message:
        updatedReq && updatedReq.status === "Approved" && fresh.order_status !== "Closed"
          ? "Status WO belum terkonfirmasi Ditutup pada baca ulang server. Baca ulang lagi atau periksa status WO."
          : "Status permohonan, ringkasan WO, atau kendala berubah di server. Draf alasan Anda dipertahankan; muat ulang dan tinjau sebelum memutuskan.",
    });
  }

  async function executeDecisionAttempt(attempt: DecisionAttempt) {
    if (!isPanelStillActive(attempt.orderId, attempt.actorUserId)) return;
    setDecBusy(true);
    setDecConflictCode("");
    setDecConflict("");
    setDecError("");
    try {
      if (!isPanelStillActive(attempt.orderId, attempt.actorUserId)) return;
      const rawReceipt = await request<unknown>(
        `${basePath}/requests/${encodeURIComponent(attempt.requestId)}/decision`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": attempt.idempotencyKey,
          },
          body: JSON.stringify(attempt.payload),
        },
      );
      const receipt = parseRequestRow(rawReceipt, false);
      if (!receipt) {
        setDecRecovery({
          phase: "uncertain",
          attempt,
          message: "Tanda terima keputusan dari server tidak lengkap atau tidak valid. Baca ulang status server tanpa menganggap berhasil.",
          reading: false,
          readError: "",
        });
        return;
      }
      // Mandatory official readback verification + full receipt/readback field matching
      await verifyDecisionReadback(attempt, receipt);
    } catch (err) {
      if (isConflictError(err)) {
        setDecRecovery(null);
        setDecConflictCode(err.code);
        setDecConflict(formatShortCloseError(err));
      } else if (isUncertainWriteError(err)) {
        setDecRecovery({
          phase: "uncertain",
          attempt,
          message: formatShortCloseError(err),
          reading: false,
          readError: "",
        });
      } else {
        setDecRecovery(null);
        setDecError(formatShortCloseError(err));
      }
    } finally {
      if (mountedRef.current) setDecBusy(false);
    }
  }

  async function submitDecision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!summary || !decModal || decBusy) return;
    if (!sessionConfirmed || currentUserId === null) {
      setDecError("Identitas sesi aktif belum terkonfirmasi. Muat ulang sesi sebelum mengirim.");
      return;
    }
    if (decModal.req.can_decide_state !== "true" || normalizeIdentity(decModal.req.requested_by) === currentUserId) {
      setDecError("Anda tidak memiliki izin memutuskan permohonan ini pada konteks sesi aktif.");
      return;
    }
    if (decModal.decision === "approve" && summary.blockers.length > 0) {
      setDecError("Persetujuan terkunci karena masih terdapat kendala aktif pada ringkasan WO.");
      return;
    }
    const trimmed = decReason.trim();
    if (!trimmed) {
      setDecFieldError("Isi alasan keputusan sebelum konfirmasi.");
      decReasonRef.current?.focus();
      return;
    }
    setDecFieldError("");
    setDecDraftActor(currentUserId);
    const attempt: DecisionAttempt = {
      idempotencyKey: crypto.randomUUID(),
      orderId: woId,
      actorUserId: currentUserId,
      requestId: decModal.req.id,
      requestedBy: decModal.req.requested_by,
      hadDecideAuthority: true,
      decision: decModal.decision,
      version: decModal.req.version,
      summaryVersion: summary.summary_version,
      payload: {
        decision: decModal.decision,
        reason: trimmed,
        version: decModal.req.version,
        summary_version: summary.summary_version,
      },
    };
    await executeDecisionAttempt(attempt);
  }

  async function handleVerifiedDecisionResend(
    rec: Extract<DecisionRecovery, { phase: "still_pending" | "unverified_same_actor" }>,
  ) {
    if (decBusy || rec.reading) return;
    setDecBusy(true);
    setDecError("");
    const pre = await runLiveRecoveryPreflight(
      rec.attempt.orderId,
      rec.attempt.actorUserId,
      "short_close.decide",
    );
    if (!pre.ok) {
      if (pre.cancelled) return;
      setDecBusy(false);
      if (pre.actorChanged) {
        setNotice(t(pre.message));
      } else {
        setDecError(pre.message);
      }
      return;
    }
    if (rec.phase === "still_pending") {
      const freshReq = pre.fresh.requests.find((r) => r.id === rec.attempt.requestId);
      if (!freshReq) {
        setDecBusy(false);
        setDecError("Baris permohonan asal tidak lagi ditemukan pada ringkasan terbaru. Transaksi tidak dikirim; tutup dialog dan periksa riwayat WO.");
        return;
      }
      if (freshReq.status !== "Pending" || freshReq.version !== rec.attempt.version) {
        setDecBusy(false);
        setDecError("Status atau versi permohonan di server telah berubah. Transaksi tidak dikirim; baca ulang dan tinjau status permohonan terbaru pada panel WO.");
        return;
      }
      if (freshReq.can_decide_state !== "true" || normalizeIdentity(freshReq.requested_by) === pre.actorId) {
        setDecBusy(false);
        setDecError("Izin keputusan pada baris permohonan ini tidak lagi aktif pada ringkasan terbaru. Transaksi tidak dikirim; muat ulang sesi atau minta otorisasi keputusan.");
        return;
      }
      if (
        pre.fresh.summary_version !== rec.attempt.summaryVersion ||
        (rec.attempt.decision === "approve" && pre.fresh.blockers.length > 0)
      ) {
        setDecBusy(false);
        setDecError("Ringkasan WO atau kendala persetujuan berubah di server. Transaksi tidak dikirim; tinjau ringkasan terbaru sebelum memutuskan.");
        return;
      }
    } else {
      const stillAuthorized =
        rec.attempt.hadDecideAuthority && normalizeIdentity(rec.attempt.requestedBy) !== pre.actorId;
      if (!stillAuthorized) {
        setDecBusy(false);
        setDecError(sitePermissionDeniedMessage("short_close.decide"));
        return;
      }
      if (!isFinalDecisionContextStillConsistent(pre.fresh, rec)) {
        const freshReq = pre.fresh.requests.find((r) => r.id === rec.attempt.requestId) ?? null;
        const freshClosure = pre.fresh.closure;
        const closedByOther =
          pre.fresh.order_status === "Closed" && freshClosure && freshClosure.id !== rec.attempt.requestId
            ? freshClosure
            : null;
        if (pre.fresh.order_status === "Closed") {
          onChanged?.();
        }
        setDecBusy(false);
        setDecRecovery({
          phase: "observed_other",
          attempt: rec.attempt,
          kind: pre.fresh.order_status === "Closed" ? "closed" : rec.kind,
          observedActor: (closedByOther ? closedByOther.decided_by : freshReq?.decided_by) ?? "—",
          observedAt: closedByOther ? closedByOther.decided_at : (freshReq?.decided_at ?? null),
          observedReason: closedByOther ? closedByOther.decision_reason : (freshReq?.decision_reason ?? null),
          observedRow: freshReq,
          observedClosure: freshClosure,
          observedOrderStatus: pre.fresh.order_status,
          observedSummary: pre.fresh,
          message: closedByOther
            ? t(
                "Konteks keputusan WO berubah: WO kini sudah ditutup sah melalui permohonan lain ({closureId}) oleh {actor} ({when}). Pengiriman Anda pada permohonan asal ({reqId}) tetap belum terkonfirmasi; transaksi susulan tidak dikirim dan draf alasan Anda dipertahankan.",
                {
                  closureId: closedByOther.id,
                  actor: closedByOther.decided_by ?? "—",
                  when: formatTimestamp(closedByOther.decided_at),
                  reqId: rec.attempt.requestId,
                },
              )
            : t(
                "Konteks keputusan atau status WO di server berubah dibandingkan observasi awal ({status}). Pengiriman Anda pada permohonan asal ({reqId}) tetap belum terkonfirmasi; transaksi susulan tidak dikirim dan draf alasan Anda dipertahankan.",
                {
                  status: t(statusLabel(pre.fresh.order_status)),
                  reqId: rec.attempt.requestId,
                },
              ),
        });
        window.requestAnimationFrame(() => decCancelRef.current?.focus());
        return;
      }
    }
    if (!isRecoveryContextActive(rec.attempt.orderId, rec.attempt.actorUserId, pre.gen, pre.signal)) {
      return;
    }
    await executeDecisionAttempt(rec.attempt);
  }

  async function handleDecisionReadbackClick() {
    if (
      !activeDecRecovery ||
      activeDecRecovery.phase === "resolved" ||
      activeDecRecovery.phase === "observed_other" ||
      activeDecRecovery.phase === "unverified_same_actor" ||
      activeDecRecovery.phase === "stale"
    ) {
      return;
    }
    const attempt = activeDecRecovery.attempt;
    const receipt =
      activeDecRecovery.phase === "verify_readback" || activeDecRecovery.phase === "mismatch_after_receipt"
        ? activeDecRecovery.receipt
        : null;
    setDecRecovery({ ...activeDecRecovery, reading: true, readError: "" } as DecisionRecovery);
    await verifyDecisionReadback(attempt, receipt);
  }

  async function refreshDecisionConflict() {
    const loaded = await loadSummary();
    if (loaded && decModal) {
      const updated = loaded.data.requests.find((r) => r.id === decModal.req.id);
      if (updated) {
        setDecModal({ req: updated, decision: decModal.decision });
      }
      setDecConflict("");
      setDecConflictCode("");
      setDecRecovery(null);
      setNotice(t("Ringkasan dimuat ulang. Draf alasan keputusan Anda tetap dipertahankan."));
    }
  }

  const reqMaterialErrId = `${id}-sc-mat-err`;
  const reqReasonErrId = `${id}-sc-reason-err`;
  const resReasonErrId = `${id}-sc-res-err`;
  const decReasonErrId = `${id}-sc-dec-err`;

  const renderRequestRecoveryBox = (rec: RequestRecovery, outsideForm: boolean) => (
    <div
      className="wo-replacement-recovery wo-short-close-attempt"
      data-sc-request-recovery={rec.phase}
      data-sc-request-attempt-panel={outsideForm ? "standalone" : "inline"}
    >
      {rec.phase === "uncertain" && (
        <p className="alert" role="alert">
          {t("Hasil pengajuan belum diketahui karena balasan server terputus. Baca ulang status server sebelum mengirim ulang.")} (
          {t(rec.message)})
        </p>
      )}
      {rec.phase === "verify_readback" && (
        <p className="alert" role="alert">
          {t("Pengajuan ({id}) dikirim, menunggu verifikasi baca ulang ringkasan server sebelum dinyatakan selesai.", {
            id: rec.receipt.id,
          })}
        </p>
      )}
      {rec.phase === "mismatch_after_receipt" && (
        <div className="wo-short-close-conflict" role="alert" data-sc-request-mismatch="">
          <p className="alert">
            {t(
              "Pengiriman Anda ({id}) belum ditemukan cocok pada baca ulang ringkasan server. Jangan anggap catatan lain sebagai hasil pengiriman Anda.",
              { id: rec.receipt.id },
            )}
          </p>
          {rec.observedPending && (
            <p className="meta" data-sc-observed-record="">
              {t("Fakta terbaru WO di server: permohonan {id} oleh {actor} ({when}) — {reason}", {
                id: rec.observedPending.id,
                actor: rec.observedPending.requested_by,
                when: formatTimestamp(rec.observedPending.requested_at),
                reason: rec.observedPending.reason,
              })}
            </p>
          )}
        </div>
      )}
      {rec.phase === "observed_other" && (
        <div className="wo-short-close-conflict" role="alert" data-sc-request-observed-other="">
          <p className="alert">
            {t(
              "Pengiriman Anda sendiri belum terkonfirmasi (balasan tidak diterima). Permohonan Menunggu keputusan yang tercatat pada WO saat ini dibuat oleh aktor lain ({actor}), bukan bukti bahwa pengiriman Anda tersimpan.",
              { actor: rec.observedPending.requested_by },
            )}
          </p>
          <p className="meta" data-sc-observed-record="">
            {t("Fakta terbaru WO di server: permohonan {id} oleh {actor} ({when}) — {reason}", {
              id: rec.observedPending.id,
              actor: rec.observedPending.requested_by,
              when: formatTimestamp(rec.observedPending.requested_at),
              reason: rec.observedPending.reason,
            })}
          </p>
          <p className="meta">
            {t("Draf alasan Anda tetap dipertahankan di bawah dalam konteks WO dan aktor asal, tanpa kirim ulang otomatis.")}
          </p>
        </div>
      )}
      {rec.phase === "unverified_same_actor" && (
        <div className="wo-short-close-conflict" role="alert" data-sc-request-unverified-same="">
          <p className="alert">
            {t(
              "Pengiriman Anda sendiri belum terkonfirmasi karena balasan POST sebelumnya tidak diterima. Riwayat WO memang memuat permohonan Menunggu keputusan atas aktor Anda ({actor}), tetapi tanpa tanda terima server catatan itu belum terbukti berasal dari percobaan ini.",
              { actor: rec.observedPending.requested_by },
            )}
          </p>
          <p className="meta" data-sc-observed-record="">
            {t("Fakta terbaru WO di server: permohonan {id} oleh {actor} ({when}) — {reason}", {
              id: rec.observedPending.id,
              actor: rec.observedPending.requested_by,
              when: formatTimestamp(rec.observedPending.requested_at),
              reason: rec.observedPending.reason,
            })}
          </p>
          <p className="meta" data-sc-verify-warning="">
            {t("Draf alasan Anda tetap dipertahankan tanpa kirim ulang otomatis. Jika Anda ingin memeriksa apakah catatan server berasal dari percobaan ini, tombol di bawah mengirim ulang POST dengan kunci permintaan dan isi asli; jika perintah sebelumnya belum tersimpan di server, aksi ini dapat menjalankannya.")}
          </p>
        </div>
      )}
      {rec.phase === "unproven" && (
        <p className="notice" role="status" data-sc-verify-warning="">
          {t("Hasil baca ulang server: belum ada permohonan Menunggu keputusan dan versi ringkasan belum berubah. Tombol kirim ulang di bawah mengirim ulang POST dengan kunci permintaan dan isi asli dan akan menjalankan pengajuan jika belum tersimpan.")}
        </p>
      )}
      {rec.phase === "stale" && (
        <p className="alert" role="alert">
          {t(rec.message)}
        </p>
      )}
      {"readError" in rec && rec.readError && (
        <p className="alert" role="alert">
          {t(rec.readError)}
        </p>
      )}
      {outsideForm && (
        <dl className="wo-draft-legacy-dl" data-sc-preserved-request-draft="">
          <div>
            <dt>{t("Draf alasan Anda yang dipertahankan")}</dt>
            <dd data-sc-preserved-reason-text="">{requestReason || rec.attempt.payload.reason}</dd>
          </div>
          <div>
            <dt>{t("Referensi MR percobaan Anda")}</dt>
            <dd>
              {rec.attempt.mrRequestNo} · <code>{rec.attempt.payload.material}</code>
            </dd>
          </div>
        </dl>
      )}
      {outsideForm && requestError && (
        <p className="alert" role="alert">
          {t(requestError)}
        </p>
      )}
      <div className="wo-replacement-row-actions">
        {(rec.phase === "uncertain" ||
          rec.phase === "verify_readback" ||
          rec.phase === "unproven" ||
          rec.phase === "mismatch_after_receipt") && (
          <button
            type="button"
            className={rec.phase === "unproven" ? "secondary" : "primary"}
            data-sc-action="readback-request"
            disabled={requestBusy || rec.reading}
            aria-busy={rec.reading || undefined}
            onClick={() => void readbackRequestSubmit()}
          >
            {rec.reading ? t("Membaca ulang…") : t("Baca ulang status server")}
          </button>
        )}
        {rec.phase === "unproven" && (
          <PendingButton
            type="button"
            className="primary"
            data-sc-action="resend-request"
            busy={requestBusy}
            disabled={rec.reading}
            onClick={() => void handleVerifiedRequestResend(rec)}
          >
            {t("Kirim ulang permohonan (kunci & isi asli)")}
          </PendingButton>
        )}
        {rec.phase === "unverified_same_actor" && (
          <PendingButton
            type="button"
            className="secondary"
            data-sc-action="verify-request-key"
            busy={requestBusy}
            disabled={rec.reading}
            onClick={() => void handleVerifiedRequestResend(rec)}
          >
            {t("Kirim ulang untuk verifikasi (kunci & isi asli)")}
          </PendingButton>
        )}
        {(rec.phase === "stale" || rec.phase === "observed_other" || rec.phase === "unverified_same_actor" || rec.phase === "mismatch_after_receipt") && (
          <button
            type="button"
            className="secondary"
            data-sc-action="dismiss-request-recovery"
            disabled={requestBusy}
            onClick={() => {
              setRequestRecovery(null);
            }}
          >
            {t(rec.phase === "stale" ? "Tinjau draf pada ringkasan terbaru" : "Tutup status percobaan")}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <section
      className="wo-draft-allocate wo-short-close"
      aria-labelledby={`${id}-sc-heading`}
      data-wo-short-close=""
      data-short-close-state={summary ? panelStateAttr : state.phase}
    >
      <div className="wo-units-head">
        <div>
          <h3 id={`${id}-sc-heading`}>{t("Penutupan WO di bawah target")}</h3>
          <p className="meta">
            {t("Alur resmi server untuk menutup WO dengan kekurangan material setelah bukti material dan keluaran terverifikasi.")}
          </p>
        </div>
        <div className="wo-units-filter-actions">
          <button
            type="button"
            className="secondary"
            data-short-close-action="refresh"
            disabled={refreshing}
            aria-busy={refreshing || undefined}
            onClick={refreshAll}
          >
            {refreshing ? t("Membaca ulang…") : t("Muat ulang ringkasan")}
          </button>
        </div>
      </div>

      {notice && (
        <p className="notice" role="status" data-short-close-notice="">
          {notice}
        </p>
      )}

      {state.phase === "loading" && <LoadStatus label="Memuat ringkasan penutupan WO…" />}

      {state.phase === "unsupported" && (
        <p className="meta" role="status" data-short-close-unsupported="">
          {t("Layanan penutupan WO di bawah target belum tersedia pada server ini.")}
        </p>
      )}

      {state.phase === "access_denied" && (
        <p className="wo-draft-info" role="status" data-short-close-denied="">
          {t("Akses ditolak: Anda tidak memiliki izin membaca ringkasan penutupan untuk lokasi WO ini.")}
        </p>
      )}

      {state.phase === "error" && (
        <div className="wo-short-close-alert-row" role="alert" data-short-close-error="">
          <p className="alert">{t(state.message)}</p>
          <button type="button" className="secondary" data-short-close-action="retry-load" onClick={refreshAll}>
            {t("Coba lagi")}
          </button>
        </div>
      )}

      {state.phase === "malformed" && (
        <div className="wo-short-close-alert-row" role="alert" data-short-close-malformed="">
          <p className="alert">
            {t("Respons izin atau ringkasan penutupan dari server tidak valid. Seluruh aksi pengajuan, rekonsiliasi, dan keputusan ditahan.")}
          </p>
          <button type="button" className="secondary" data-short-close-action="retry-load" onClick={refreshAll}>
            {t("Coba lagi")}
          </button>
        </div>
      )}

      {summary && (
        <>
          {/* 1. Official Closed Banner vs Open Guidance Banner */}
          {isOfficialClosed && summary.closure ? (
            <div className="wo-short-close-official" role="status" data-short-close-official="">
              <div className="wo-short-close-banner-head">
                <span className="wo-unit-status" data-tone="unconfirmed">
                  {t("Penutupan sah (server)")}
                </span>
                <span className="meta">
                  {orderNo} · {t("Status WO")}: <strong>{t(statusLabel(summary.order_status))}</strong>
                </span>
              </div>
              <dl className="wo-draft-legacy-dl">
                <div>
                  <dt>{t("Target asli (meter)")}</dt>
                  <dd data-sc-closed-target="">{formatNullableNumber(summary.closure.target_qty ?? summary.target_qty)}</dd>
                </div>
                <div>
                  <dt>{t("Selesai aktual (meter)")}</dt>
                  <dd data-sc-closed-actual="">{formatNullableNumber(summary.closure.actual_qty ?? summary.actual_qty)}</dd>
                </div>
                <div>
                  <dt>{t("Tidak diproduksi (meter)")}</dt>
                  <dd data-sc-closed-remaining="">
                    {formatNullableNumber(summary.closure.remaining_qty ?? summary.remaining_qty)}
                  </dd>
                </div>
                <div>
                  <dt>{t("Material & MR terkait")}</dt>
                  <dd>
                    <code>{summary.closure.material}</code> · <code>{summary.closure.mr_id}</code>
                  </dd>
                </div>
                <div>
                  <dt>{t("Pengaju & waktu")}</dt>
                  <dd>
                    {summary.closure.requested_by} · {formatTimestamp(summary.closure.requested_at)}
                  </dd>
                </div>
                <div>
                  <dt>{t("Penyetuju & waktu tutup")}</dt>
                  <dd>
                    {summary.closure.decided_by ?? "—"} · {formatTimestamp(summary.closure.decided_at)}
                  </dd>
                </div>
              </dl>
              <p className="meta">
                <strong>{t("Alasan kekurangan")}:</strong> {summary.closure.reason}
              </p>
              {summary.closure.decision_reason && (
                <p className="meta">
                  <strong>{t("Alasan persetujuan")}:</strong> {summary.closure.decision_reason}
                </p>
              )}
              <p className="meta">
                {t("Nomor unit tersisa tetap dapat ditelusuri dan tidak dipakai ulang. Penutupan ini tidak menerbitkan unit pengganti atau mencatat scrap otomatis.")}
              </p>
            </div>
          ) : (
            <p className="wo-draft-info" data-short-close-open-guidance="">
              {t(
                "WO masih terbuka ({status}). Jika unit tersisa masih akan diproduksi, biarkan WO tetap terbuka dan lengkapi material melalui alur MR normal. Mengajukan permohonan tutup tidak mengubah target atau status WO.",
                { status: t(statusLabel(summary.order_status || woStatus)) },
              )}
            </p>
          )}

          {/* 2. Verified Meter Output Summary (strictly separated from material counts) */}
          <section className="wo-short-close-block" aria-labelledby={`${id}-sc-units-title`}>
            <h4 id={`${id}-sc-units-title`}>{t("Ringkasan unit meter terverifikasi")}</h4>
            <dl className="wo-draft-legacy-dl" data-short-close-unit-summary="">
              <div>
                <dt>{t("Target asli (meter)")}</dt>
                <dd data-sc-target="">{formatNullableNumber(summary.target_qty)}</dd>
              </div>
              <div>
                <dt>{t("Selesai aktual (meter)")}</dt>
                <dd data-sc-actual="">{formatNullableNumber(summary.actual_qty)}</dd>
              </div>
              <div>
                <dt>{t("Belum diproduksi (sisa meter)")}</dt>
                <dd data-sc-remaining="">{formatNullableNumber(summary.remaining_qty)}</dd>
              </div>
              <div>
                <dt>{t("Status WO (server)")}</dt>
                <dd data-sc-order-status="">{t(statusLabel(summary.order_status))}</dd>
              </div>
            </dl>
            <p className="meta">
              {t("Angka unit meter berasal dari keluaran produksi terverifikasi server dan tidak disamakan dengan selisih jumlah komponen material.")}
            </p>
          </section>

          {/* 3. Blockers & Operator Next Steps */}
          {!isOfficialClosed && (
            <section className="wo-short-close-block" aria-labelledby={`${id}-sc-blockers-title`}>
              <div className="wo-short-close-banner-head">
                <h4 id={`${id}-sc-blockers-title`}>{t("Kendala persetujuan & langkah operator")}</h4>
                <span
                  className="wo-unit-status"
                  data-tone={summary.blockers.length > 0 ? "blocked" : "unconfirmed"}
                  data-sc-readiness={summary.blockers.length > 0 ? "blocked" : "ready"}
                >
                  {summary.blockers.length > 0
                    ? t("Persetujuan terkunci ({count} kendala)", { count: number(summary.blockers.length) })
                    : t("Siap ditinjau pihak berwenang")}
                </span>
              </div>
              {summary.blockers.length > 0 ? (
                <ul className="wo-short-close-blockers" data-short-close-blockers="">
                  {summary.blockers.map((code) => {
                    const info = Object.hasOwn(BLOCKER_INFO, code) ? BLOCKER_INFO[code] : null;
                    return (
                      <li key={code} data-blocker-code={code}>
                        <strong>{info ? t(info.label) : t("Kendala server: {code}", { code })}</strong>
                        <span className="meta">
                          {" — "}
                          {info
                            ? t(info.step)
                            : t("Periksa kondisi WO dan bukti material di server, lalu muat ulang ringkasan.")}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="meta">
                  {t("Seluruh syarat keluaran, unit, dan pencocokan material telah terpenuhi di server.")}
                </p>
              )}
            </section>
          )}

          {/* 4. Material Reconciliation & Administrative Resolution Table */}
          <section className="wo-short-close-block" aria-labelledby={`${id}-sc-mat-title`}>
            <h4 id={`${id}-sc-mat-title`}>{t("Pencocokan material MR (Gudang & Produksi)")}</h4>
            <p className="meta">
              {t("Nilai kosong (—) berarti bukti belum tersedia dan tidak dianggap nol. Penyelesaian administratif hanya berlaku untuk sisa pasokan (bukan selisih serah terima fisik) dan tidak membuat transaksi stok.")}
            </p>
            {summary.materials.length === 0 ? (
              <p className="pm-empty">{t("Belum ada baris material MR yang tercatat pada WO ini.")}</p>
            ) : (
              <div className="wo-units-scroll">
                <table className="wo-units-table" data-short-close-materials="">
                  <caption className="sr-only">{t("Ringkasan kebutuhan, pengeluaran, penerimaan, dan penyelesaian administratif material MR")}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t("No. MR")}</th>
                      <th scope="col">{t("Material")}</th>
                      <th scope="col">{t("Diminta")}</th>
                      <th scope="col">{t("Dikeluarkan")}</th>
                      <th scope="col">{t("Diterima")}</th>
                      <th scope="col">{t("Sisa pasokan")}</th>
                      <th scope="col">{t("Selisih serah terima")}</th>
                      <th scope="col">{t("Bukti keluar / terima")}</th>
                      <th scope="col">{t("Status kecocokan")}</th>
                      <th scope="col">{t("Penyelesaian administratif")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.materials.map((row) => {
                      const meta = matchStatusMeta(row.match_status);
                      const canResolveRow =
                        isActiveWo &&
                        !isOfficialClosed &&
                        row.match_status === "supply_gap" &&
                        row.issue_id !== null &&
                        row.receipt_id !== null;
                      const sameActorAsProduction =
                        row.production !== null && currentUserId !== null && row.production.actor_id === currentUserId;
                      const sameActorAsWarehouse =
                        row.warehouse !== null && currentUserId !== null && row.warehouse.actor_id === currentUserId;
                      const needsActorCheckForWarehouse = row.production !== null && actorUnavailable;
                      const needsActorCheckForProduction = row.warehouse !== null && actorUnavailable;

                      return (
                        <tr key={materialOptionKey(row)} data-mr-row={row.mr_id} data-match-status={row.match_status}>
                          <th scope="row">{row.request_no}</th>
                          <td>
                            {row.material}
                            {row.uom ? <span className="meta"> ({row.uom})</span> : null}
                          </td>
                          <td>{formatNullableNumber(row.requested)}</td>
                          <td>{formatNullableNumber(row.issued)}</td>
                          <td>{formatNullableNumber(row.received)}</td>
                          <td>{formatNullableNumber(row.supply_gap)}</td>
                          <td>{formatNullableNumber(row.handover_gap)}</td>
                          <td>
                            <span className="meta">
                              {row.issue_id !== null ? String(row.issue_id) : "—"} /{" "}
                              {row.receipt_id !== null ? String(row.receipt_id) : "—"}
                            </span>
                          </td>
                          <td>
                            <span className="wo-unit-status" data-tone={meta.tone}>
                              {t(meta.label)}
                            </span>
                          </td>
                          <td>
                            <div className="wo-short-close-attest">
                              <div>
                                <strong>{t("Gudang")}:</strong>{" "}
                                {row.warehouse ? (
                                  <span>
                                    {row.warehouse.actor_id} ({formatTimestamp(row.warehouse.at)}) — {row.warehouse.reason}
                                  </span>
                                ) : canResolveRow && summary.can_warehouse ? (
                                  sameActorAsProduction ? (
                                    <span className="meta" data-sc-two-actor-blocked="warehouse">
                                      {t("Konfirmasi Gudang dan Produksi harus dilakukan oleh dua aktor berbeda.")}
                                    </span>
                                  ) : needsActorCheckForWarehouse ? (
                                    <button type="button" className="secondary" onClick={refreshAll}>
                                      {t("Coba lagi")}
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      className="secondary"
                                      data-sc-resolve="warehouse"
                                      data-sc-mr={row.mr_id}
                                      onClick={(e) => openResolutionModal(row, "warehouse", e.currentTarget)}
                                    >
                                      {t("Catat penyelesaian Gudang")}
                                    </button>
                                  )
                                ) : (
                                  <span className="meta">
                                    {row.match_status === "handover_variance"
                                      ? t("Terkunci (selisih fisik)")
                                      : row.match_status === "missing_evidence"
                                        ? t("Menunggu bukti")
                                        : row.match_status === "supply_gap"
                                          ? t("Belum tercatat")
                                          : "—"}
                                  </span>
                                )}
                              </div>
                              <div>
                                <strong>{t("Produksi")}:</strong>{" "}
                                {row.production ? (
                                  <span>
                                    {row.production.actor_id} ({formatTimestamp(row.production.at)}) — {row.production.reason}
                                  </span>
                                ) : canResolveRow && summary.can_production ? (
                                  sameActorAsWarehouse ? (
                                    <span className="meta" data-sc-two-actor-blocked="production">
                                      {t("Konfirmasi Gudang dan Produksi harus dilakukan oleh dua aktor berbeda.")}
                                    </span>
                                  ) : needsActorCheckForProduction ? (
                                    <button type="button" className="secondary" onClick={refreshAll}>
                                      {t("Coba lagi")}
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      className="secondary"
                                      data-sc-resolve="production"
                                      data-sc-mr={row.mr_id}
                                      onClick={(e) => openResolutionModal(row, "production", e.currentTarget)}
                                    >
                                      {t("Catat penyelesaian Produksi")}
                                    </button>
                                  )
                                ) : (
                                  <span className="meta">
                                    {row.match_status === "handover_variance"
                                      ? t("Terkunci (selisih fisik)")
                                      : row.match_status === "missing_evidence"
                                        ? t("Menunggu bukti")
                                        : row.match_status === "supply_gap"
                                          ? t("Belum tercatat")
                                          : "—"}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 5. Active Pending Request Card & Decision Controls (Latest WO State) */}
          {pendingRequest && !isOfficialClosed && (
            <section
              className="wo-replacement-detail wo-short-close-pending"
              aria-labelledby={`${id}-sc-pending-title`}
              data-short-close-pending-card={pendingRequest.id}
            >
              <div className="wo-short-close-banner-head">
                <h4 id={`${id}-sc-pending-title`}>{t("Permohonan menunggu keputusan")}</h4>
                <span className="wo-unit-status" data-tone="verify">
                  {t("Menunggu keputusan")} · v{number(pendingRequest.version)}
                </span>
              </div>
              <p className="meta">
                {t("Permohonan ini belum menutup WO. WO tetap terbuka sampai disetujui pihak berwenang setelah seluruh kendala terpenuhi.")}
              </p>
              <dl className="wo-draft-legacy-dl">
                <div>
                  <dt>{t("Material & MR terkait")}</dt>
                  <dd>
                    <code>{pendingRequest.material}</code> · <code>{pendingRequest.mr_id}</code>
                  </dd>
                </div>
                <div>
                  <dt>{t("Snapshot unit saat pengajuan")}</dt>
                  <dd>
                    {t("Target {target} · Selesai {actual} · Sisa {remaining}", {
                      target: formatNullableNumber(pendingRequest.target_qty),
                      actual: formatNullableNumber(pendingRequest.actual_qty),
                      remaining: formatNullableNumber(pendingRequest.remaining_qty),
                    })}
                  </dd>
                </div>
                <div>
                  <dt>{t("Pengaju & waktu")}</dt>
                  <dd>
                    {pendingRequest.requested_by} · {formatTimestamp(pendingRequest.requested_at)}
                  </dd>
                </div>
                <div>
                  <dt>{t("Alasan kekurangan")}</dt>
                  <dd>{pendingRequest.reason}</dd>
                </div>
              </dl>

              <div className="wo-replacement-row-actions" data-sc-decision-controls="">
                {pendingRequest.can_decide_state === "invalid" ? (
                  <div className="wo-replacement-actor-blocked" role="alert" data-sc-decide-invalid="">
                    <span>{t("Status izin keputusan pada permohonan ini tidak valid. Aksi ditahan.")}</span>
                    <button type="button" className="secondary" onClick={refreshAll}>
                      {t("Coba lagi")}
                    </button>
                  </div>
                ) : pendingRequest.can_decide_state === "false" ? (
                  <span className="meta" data-sc-decide-denied="">
                    {t("Hanya baca: Anda tidak memiliki izin memutuskan permohonan penutupan pada WO ini.")}
                  </span>
                ) : actorUnavailable ? (
                  <div className="wo-replacement-actor-blocked" role="alert" data-sc-actor-blocked="">
                    <span>{t("Identitas sesi belum terkonfirmasi — aksi keputusan ditahan.")}</span>
                    <button type="button" className="secondary" onClick={refreshAll}>
                      {t("Coba lagi")}
                    </button>
                  </div>
                ) : currentUserId === normalizeIdentity(pendingRequest.requested_by) ? (
                  <span className="meta wo-replacement-self-note" data-sc-self-blocked="">
                    {t("Permohonan Anda sendiri — keputusan harus dilakukan oleh pihak berwenang lain.")}
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      className="primary"
                      data-sc-decision="approve"
                      disabled={summary.blockers.length > 0}
                      onClick={(e) => openDecisionModal(pendingRequest, "approve", e.currentTarget)}
                    >
                      {t("Setujui penutupan")}
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      data-sc-decision="reject"
                      onClick={(e) => openDecisionModal(pendingRequest, "reject", e.currentTarget)}
                    >
                      {t("Tolak permohonan")}
                    </button>
                    {summary.blockers.length > 0 && (
                      <span className="meta" data-sc-approve-locked="">
                        {t("Persetujuan terkunci hingga seluruh kendala selesai; Anda tetap dapat menolak permohonan agar WO tetap terbuka.")}
                      </span>
                    )}
                  </>
                )}
              </div>
            </section>
          )}

          {/* 5b. Standalone Attempt Status & Preserved Draft (stays visible ONLY for confirmed originating actor!) */}
          {activeRequestRecovery && !canOpenRequestForm && (
            <section className="wo-short-close-block" aria-labelledby={`${id}-sc-attempt-title`}>
              <h4 id={`${id}-sc-attempt-title`}>{t("Status pengiriman pengajuan Anda")}</h4>
              {renderRequestRecoveryBox(activeRequestRecovery, true)}
            </section>
          )}
          {!activeRequestRecovery && hasHiddenRequestRecovery && !canOpenRequestForm && (
            <section className="wo-short-close-block" aria-labelledby={`${id}-sc-attempt-hold-title`}>
              <h4 id={`${id}-sc-attempt-hold-title`}>{t("Status pengiriman pengajuan Anda")}</h4>
              <div className="wo-short-close-conflict" role="status" data-sc-session-hold="request-standalone">
                <p className="meta">
                  {t("Identitas sesi aktif belum terkonfirmasi. Draf pengajuan dan aksi kirim/verifikasi ditahan sampai sesi terverifikasi.")}
                </p>
                <button
                  type="button"
                  className="secondary"
                  data-sc-action="refresh-session"
                  disabled={sessionPending}
                  onClick={() => sessionQuery.refresh()}
                >
                  {t("Muat ulang sesi")}
                </button>
              </div>
            </section>
          )}

          {/* 6. Latest Rejection Notice (when open & no pending request) */}
          {!isOfficialClosed && !pendingRequest && latestRejected && (
            <div className="wo-short-close-rejected" role="status" data-short-close-rejected-notice="">
              <span className="wo-unit-status" data-tone="blocked">
                {t("Permohonan terakhir ditolak — WO tetap terbuka")}
              </span>
              <p className="meta">
                {t("Ditolak oleh {actor} pada {when}: {reason}", {
                  actor: latestRejected.decided_by ?? "—",
                  when: formatTimestamp(latestRejected.decided_at),
                  reason: latestRejected.decision_reason ?? "—",
                })}
              </p>
            </div>
          )}

          {/* 7. Request Short-Close Form (active WO with shortfall, no Pending, authorized) */}
          {!isOfficialClosed && !pendingRequest && isActiveWo && hasShortfall && (
            <section className="wo-short-close-block" aria-labelledby={`${id}-sc-form-title`}>
              <h4 id={`${id}-sc-form-title`}>{t("Ajukan penutupan di bawah target")}</h4>
              {summary.can_request !== true ? (
                <p className="meta" data-sc-request-denied="">
                  {t("Hanya baca: Anda tidak memiliki izin mengajukan penutupan di bawah target untuk WO ini.")}
                </p>
              ) : selectableMaterials.length === 0 ? (
                <p className="meta" data-sc-no-shortage-material="">
                  {t("Belum ada baris material MR bermasalah yang dapat dipilih sebagai referensi pengajuan.")}
                </p>
              ) : !canShowRequestDraft ? (
                <div className="wo-short-close-conflict" role="status" data-sc-session-hold="request">
                  <p className="meta">
                    {t("Identitas sesi aktif belum terkonfirmasi. Draf pengajuan dan aksi kirim/verifikasi ditahan sampai sesi terverifikasi.")}
                  </p>
                  <button
                    type="button"
                    className="secondary"
                    data-sc-action="refresh-session"
                    disabled={sessionPending}
                    onClick={() => sessionQuery.refresh()}
                  >
                    {t("Muat ulang sesi")}
                  </button>
                </div>
              ) : (
                <form
                  className="wo-replacement-form"
                  onSubmit={submitShortCloseRequest}
                  noValidate
                  aria-labelledby={`${id}-sc-form-title`}
                  data-short-close-request-form=""
                >
                  {invalidatedMaterial && (
                    <div
                      className="wo-short-close-conflict"
                      role="alert"
                      data-sc-material-invalidated={invalidatedMaterial.key}
                    >
                      <p className="alert">
                        {t(
                          invalidatedMaterial.reason === "ineligible"
                            ? "Referensi MR asal ({mr} · {material}) kini berstatus cocok dan tidak lagi layak untuk pengajuan kekurangan material."
                            : "Referensi MR asal ({mr} · {material}) tidak lagi tersedia pada ringkasan WO terbaru.",
                          {
                            mr: invalidatedMaterial.request_no,
                            material: invalidatedMaterial.material,
                          },
                        )}
                      </p>
                      <p className="meta">
                        {t("Draf alasan Anda tetap disimpan, tetapi pengajuan diblokir sampai Anda memilih referensi MR & material baru secara eksplisit.")}
                      </p>
                    </div>
                  )}

                  <div className="wo-draft-fields">
                    <div className="wo-field">
                      <label htmlFor={`${id}-sc-material`}>{t("Referensi MR & material bermasalah")} *</label>
                      <select
                        ref={requestMaterialRef}
                        id={`${id}-sc-material`}
                        name="material_ref"
                        className="themed-picker"
                        required
                        value={selectedMaterialKey}
                        disabled={requestBusy || Boolean(activeRequestRecovery)}
                        aria-invalid={
                          requestFieldError?.field === "material" || Boolean(invalidatedMaterial) ? "true" : "false"
                        }
                        aria-describedby={requestFieldError?.field === "material" ? reqMaterialErrId : undefined}
                        onChange={(e) => {
                          const val = e.target.value;
                          const picked = selectableMaterials.find((m) => materialOptionKey(m) === val);
                          setSelectedMaterialKey(val);
                          if (picked) {
                            const nextRef: SelectedMaterialRef = {
                              key: val,
                              mr_id: picked.mr_id,
                              request_no: picked.request_no,
                              material: picked.material,
                            };
                            selectedMaterialRefCurrent.current = nextRef;
                            invalidatedMaterialRefCurrent.current = null;
                            setSelectedMaterialRef(nextRef);
                            setInvalidatedMaterial(null);
                            if (requestFieldError?.field === "material") setRequestFieldError(null);
                          }
                          setRequestError("");
                        }}
                      >
                        {(selectedMaterialKey === "" || Boolean(invalidatedMaterial)) && (
                          <option value="">{t("Pilih referensi MR & material secara eksplisit…")}</option>
                        )}
                        {selectableMaterials.map((row) => (
                          <option key={materialOptionKey(row)} value={materialOptionKey(row)}>
                            {`${row.request_no} · ${row.material} · ${t(matchStatusMeta(row.match_status).label)} (${formatNullableNumber(row.requested)}/${formatNullableNumber(row.issued)}/${formatNullableNumber(row.received)})`}
                          </option>
                        ))}
                      </select>
                      {requestFieldError?.field === "material" && (
                        <p id={reqMaterialErrId} role="alert" className="field-error">
                          {t(requestFieldError.message)}
                        </p>
                      )}
                    </div>
                    <div className="wo-field">
                      <label htmlFor={`${id}-sc-reason`}>{t("Alasan kekurangan material")} *</label>
                      <textarea
                        ref={requestReasonRef}
                        id={`${id}-sc-reason`}
                        name="reason"
                        required
                        maxLength={500}
                        rows={3}
                        value={requestReason}
                        disabled={requestBusy || Boolean(activeRequestRecovery)}
                        aria-invalid={requestFieldError?.field === "reason" ? "true" : "false"}
                        aria-describedby={requestFieldError?.field === "reason" ? reqReasonErrId : undefined}
                        onBlur={() => {
                          if (!requestReason.trim()) {
                            setRequestFieldError({
                              field: "reason",
                              message: "Isi alasan penutupan di bawah target karena kekurangan material.",
                            });
                          }
                        }}
                        onChange={(e) => {
                          setRequestReason(e.target.value);
                          if (currentUserId !== null) setRequestDraftActor(currentUserId);
                          if (requestFieldError?.field === "reason" && e.target.value.trim()) {
                            setRequestFieldError(null);
                          }
                          setRequestError("");
                        }}
                      />
                      {requestFieldError?.field === "reason" && (
                        <p id={reqReasonErrId} role="alert" className="field-error">
                          {t(requestFieldError.message)}
                        </p>
                      )}
                    </div>
                  </div>
                  <p className="meta">
                    {t("Server menghitung target, aktual, sisa unit, aktor, dan lokasi secara otomatis. Pengajuan boleh dibuat sebelum rekonsiliasi selesai dan tidak langsung menutup WO.")}
                  </p>

                  {requestConflict && (
                    <div className="wo-short-close-conflict" role="alert" data-sc-request-conflict="">
                      <p className="alert">{t(requestConflict)}</p>
                      <p className="meta">
                        {t("Draf alasan Anda tetap dipertahankan. Muat ulang ringkasan lalu periksa kembali referensi MR sebelum mengirim.")}
                      </p>
                      <button
                        type="button"
                        className="secondary"
                        data-sc-action="reload-request-conflict"
                        onClick={() => void refreshRequestConflict()}
                      >
                        {t("Muat ulang ringkasan")}
                      </button>
                    </div>
                  )}

                  {requestError && (
                    <p className="alert" role="alert">
                      {t(requestError)}
                    </p>
                  )}

                  {activeRequestRecovery && renderRequestRecoveryBox(activeRequestRecovery, false)}

                  {!activeRequestRecovery && (
                    <div className="pm-footer">
                      <PendingButton
                        type="submit"
                        className="primary"
                        data-sc-action="submit-request"
                        busy={requestBusy}
                        disabled={Boolean(invalidatedMaterial) || !selectedMaterialKey}
                      >
                        {t("Ajukan penutupan di bawah target")}
                      </PendingButton>
                    </div>
                  )}
                </form>
              )}
            </section>
          )}

          {/* 8. Official Request History */}
          <section className="wo-short-close-block" aria-labelledby={`${id}-sc-history-title`}>
            <h4 id={`${id}-sc-history-title`}>
              {t("Riwayat permohonan penutupan ({count})", { count: number(summary.requests.length) })}
            </h4>
            {summary.requests.length === 0 ? (
              <p className="pm-empty">{t("Belum ada permohonan penutupan di bawah target pada WO ini.")}</p>
            ) : (
              <div className="wo-units-scroll">
                <table className="wo-units-table" data-short-close-history="">
                  <caption className="sr-only">{t("Daftar riwayat permohonan, penolakan, dan persetujuan penutupan WO")}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t("Status")}</th>
                      <th scope="col">{t("Target / Selesai / Sisa")}</th>
                      <th scope="col">{t("Material")}</th>
                      <th scope="col">{t("Alasan pengajuan")}</th>
                      <th scope="col">{t("Pengaju & waktu")}</th>
                      <th scope="col">{t("Keputusan & alasan")}</th>
                      <th scope="col">{t("Pemutus & waktu")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.requests.map((req) => {
                      const sm = requestStatusMeta(req.status, isOfficialClosed);
                      return (
                        <tr key={req.id} data-sc-history-row={req.id} data-sc-history-status={req.status}>
                          <th scope="row">
                            <span className="wo-unit-status" data-tone={sm.tone}>
                              {t(sm.label)}
                            </span>
                          </th>
                          <td>
                            {`${formatNullableNumber(req.target_qty)} / ${formatNullableNumber(req.actual_qty)} / ${formatNullableNumber(req.remaining_qty)}`}
                          </td>
                          <td>
                            <code>{req.material}</code>
                          </td>
                          <td>{req.reason}</td>
                          <td>
                            {req.requested_by}
                            <div className="meta">{formatTimestamp(req.requested_at)}</div>
                          </td>
                          <td>{req.decision_reason ?? "—"}</td>
                          <td>
                            {req.decided_by ?? "—"}
                            {req.decided_at ? <div className="meta">{formatTimestamp(req.decided_at)}</div> : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {/* Dialog A: Administrative MR Supply-Gap Resolution */}
      <Dialog.Root
        open={Boolean(resModal)}
        disablePointerDismissal
        onOpenChange={(open) => {
          if (!open) closeResolutionModal();
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="pm-dialog-backdrop" />
          <Dialog.Popup
            className="pm-family-dialog"
            aria-modal="true"
            data-sc-resolution-dialog=""
            initialFocus={resReasonRef}
          >
            {resModal && (
              <form onSubmit={submitResolution} noValidate>
                <div className="pm-dialog-head">
                  <div>
                    <Dialog.Title>
                      {t(
                        resModal.side === "warehouse"
                          ? "Konfirmasi penyelesaian administratif (Gudang)"
                          : "Konfirmasi penyelesaian administratif (Produksi)",
                      )}
                    </Dialog.Title>
                    <Dialog.Description>
                      {t("Catatan ini hanya menyelesaikan sisa pasokan secara administratif pada bukti yang sama dan tidak membuat transaksi penerimaan, retur, atau koreksi stok.")}
                    </Dialog.Description>
                  </div>
                </div>
                <div className="pm-family-fields">
                  <dl className="wo-draft-legacy-dl wo-replacement-dialog-dl">
                    <div>
                      <dt>{t("No. MR")}</dt>
                      <dd>{resModal.row.request_no}</dd>
                    </div>
                    <div>
                      <dt>{t("Material")}</dt>
                      <dd>{resModal.row.material}</dd>
                    </div>
                    <div>
                      <dt>{t("Diminta / Keluar / Terima")}</dt>
                      <dd>
                        {`${formatNullableNumber(resModal.row.requested)} / ${formatNullableNumber(resModal.row.issued)} / ${formatNullableNumber(resModal.row.received)}`}
                      </dd>
                    </div>
                    <div>
                      <dt>{t("Sisa pasokan")}</dt>
                      <dd>{formatNullableNumber(resModal.row.supply_gap)}</dd>
                    </div>
                  </dl>

                  {!canShowResDraft ? (
                    <div className="wo-short-close-conflict" role="status" data-sc-session-hold="resolution">
                      <p className="meta">
                        {t("Identitas sesi aktif belum terkonfirmasi. Draf penyelesaian dan aksi kirim/verifikasi ditahan sampai sesi terverifikasi.")}
                      </p>
                    </div>
                  ) : (
                    <>
                      {activeResRecovery?.phase !== "resolved" && (
                        <div className="wo-field">
                          <label htmlFor={`${id}-sc-res-reason`}>{t("Alasan penyelesaian administratif")} *</label>
                          <textarea
                            ref={resReasonRef}
                            id={`${id}-sc-res-reason`}
                            name="resolution_reason"
                            required
                            maxLength={500}
                            rows={3}
                            value={resReason}
                            disabled={resBusy || Boolean(activeResRecovery && activeResRecovery.phase !== "stale")}
                            aria-invalid={resFieldError ? "true" : "false"}
                            aria-describedby={resFieldError ? resReasonErrId : undefined}
                            onBlur={() => {
                              if (!resReason.trim()) setResFieldError("Isi alasan penyelesaian administratif sisa pasokan.");
                            }}
                            onChange={(e) => {
                              setResReason(e.target.value);
                              if (currentUserId !== null) setResDraftActor(currentUserId);
                              if (resFieldError && e.target.value.trim()) setResFieldError("");
                              setResError("");
                            }}
                          />
                          {resFieldError && (
                            <p id={resReasonErrId} role="alert" className="field-error">
                              {t(resFieldError)}
                            </p>
                          )}
                        </div>
                      )}

                      {resRowInvalidated && (
                        <p className="alert pm-dialog-error" role="alert" data-sc-res-row-invalidated="">
                          {resRowInvalidated}
                        </p>
                      )}

                      {resConflict && (
                        <div className="wo-short-close-conflict" role="alert" data-sc-res-conflict="">
                          <p className="alert pm-dialog-error">{t(resConflict)}</p>
                          <p className="meta">
                            {t("Draf alasan Anda tetap dipertahankan. Muat ulang ringkasan sebelum konfirmasi ulang.")}
                          </p>
                          <button type="button" className="secondary" onClick={() => void refreshResolutionConflict()}>
                            {t("Muat ulang ringkasan")}
                          </button>
                        </div>
                      )}

                      {resError && (
                        <p className="alert pm-dialog-error" role="alert">
                          {t(resError)}
                        </p>
                      )}
                    </>
                  )}

                  {canShowResDraft && activeResRecovery && (
                    <div className="wo-replacement-recovery" data-sc-res-recovery={activeResRecovery.phase}>
                      {activeResRecovery.phase === "uncertain" && (
                        <p className="alert pm-dialog-error" role="alert">
                          {t("Hasil penyimpanan belum diketahui karena balasan server terputus. Baca ulang status server sebelum mengirim ulang.")}{" "}
                          ({t(activeResRecovery.message)})
                        </p>
                      )}
                      {activeResRecovery.phase === "verify_readback" && (
                        <p className="alert pm-dialog-error" role="alert">
                          {t("Pengesahan sisi {side} dikirim, menunggu verifikasi baca ulang ringkasan server.", {
                            side: activeResRecovery.attempt.side === "warehouse" ? t("Gudang") : t("Produksi"),
                          })}
                        </p>
                      )}
                      {activeResRecovery.phase === "mismatch_after_receipt" && (
                        <div className="wo-short-close-conflict" role="alert" data-sc-res-mismatch="">
                          <p className="alert pm-dialog-error">
                            {t(
                              "Tanda terima pengesahan Anda (aktor {actor}, {when}) tidak cocok dengan catatan baca ulang server. Jangan anggap catatan lain sebagai hasil pengiriman Anda.",
                              {
                                actor: activeResRecovery.receipt.actor_id,
                                when: formatTimestamp(activeResRecovery.receipt.at),
                              },
                            )}
                          </p>
                          {activeResRecovery.observedStamp && (
                            <p className="meta" data-sc-observed-stamp="">
                              {t("Fakta terbaru WO di server: tercatat oleh {actor} ({when}) — {reason}", {
                                actor: activeResRecovery.observedStamp.actor_id,
                                when: formatTimestamp(activeResRecovery.observedStamp.at),
                                reason: activeResRecovery.observedStamp.reason,
                              })}
                            </p>
                          )}
                        </div>
                      )}
                      {activeResRecovery.phase === "observed_other" && (
                        <div className="wo-short-close-conflict" role="alert" data-sc-res-observed-other="">
                          <p className="alert pm-dialog-error">
                            {t(
                              "Pengiriman Anda sendiri belum terkonfirmasi (balasan tidak diterima). Pengesahan sisi {side} di server tercatat oleh aktor lain ({actor}), bukan bukti bahwa percobaan Anda tersimpan.",
                              {
                                side: activeResRecovery.attempt.side === "warehouse" ? t("Gudang") : t("Produksi"),
                                actor: activeResRecovery.observedStamp.actor_id,
                              },
                            )}
                          </p>
                          <p className="meta" data-sc-observed-stamp="">
                            {t("Fakta terbaru WO di server: tercatat oleh {actor} ({when}) — {reason}", {
                              actor: activeResRecovery.observedStamp.actor_id,
                              when: formatTimestamp(activeResRecovery.observedStamp.at),
                              reason: activeResRecovery.observedStamp.reason,
                            })}
                          </p>
                          <p className="meta">
                            {t("Draf alasan Anda tetap dipertahankan dalam konteks WO dan aktor asal, tanpa kirim ulang otomatis.")}
                          </p>
                        </div>
                      )}
                      {activeResRecovery.phase === "unverified_same_actor" && (
                        <div className="wo-short-close-conflict" role="alert" data-sc-res-unverified-same="">
                          <p className="alert pm-dialog-error">
                            {t(
                              "Pengiriman Anda sendiri belum terkonfirmasi karena balasan POST sebelumnya tidak diterima. Pengesahan sisi {side} atas aktor Anda ({actor}) tampak di server, tetapi tanpa tanda terima server belum terbukti berasal dari percobaan ini.",
                              {
                                side: activeResRecovery.attempt.side === "warehouse" ? t("Gudang") : t("Produksi"),
                                actor: activeResRecovery.observedStamp.actor_id,
                              },
                            )}
                          </p>
                          <p className="meta" data-sc-observed-stamp="">
                            {t("Fakta terbaru WO di server: tercatat oleh {actor} ({when}) — {reason}", {
                              actor: activeResRecovery.observedStamp.actor_id,
                              when: formatTimestamp(activeResRecovery.observedStamp.at),
                              reason: activeResRecovery.observedStamp.reason,
                            })}
                          </p>
                          <p className="meta" data-sc-verify-warning="">
                            {t("Draf alasan Anda tetap dipertahankan tanpa kirim ulang otomatis. Jika Anda ingin memeriksa apakah catatan server berasal dari percobaan ini, tombol di bawah mengirim ulang POST dengan kunci permintaan dan isi asli; jika perintah sebelumnya belum tersimpan di server, aksi ini dapat menjalankannya.")}
                          </p>
                        </div>
                      )}
                      {activeResRecovery.phase === "unproven" && (
                        <p className="notice" role="status" data-sc-verify-warning="">
                          {t("Hasil baca ulang server: penyelesaian sisi ini belum tercatat dan versi ringkasan masih sama. Tombol kirim ulang di bawah mengirim ulang POST dengan kunci permintaan dan isi asli dan akan menyimpan pengesahan jika belum tercatat.")}
                        </p>
                      )}
                      {activeResRecovery.phase === "stale" && (
                        <p className="alert pm-dialog-error" role="alert">
                          {t(activeResRecovery.message)}
                        </p>
                      )}
                      {activeResRecovery.phase === "resolved" && (
                        <p className="notice" role="status">
                          {t(activeResRecovery.message)}
                        </p>
                      )}
                      {"readError" in activeResRecovery && activeResRecovery.readError && (
                        <p className="alert pm-dialog-error" role="alert">
                          {t(activeResRecovery.readError)}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <footer className="pm-footer">
                  {!canShowResDraft ? (
                    <>
                      <button ref={resCancelRef} type="button" className="pm-link" onClick={closeResolutionModal}>
                        {t("Tutup")}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        data-sc-action="refresh-session"
                        disabled={sessionPending}
                        onClick={() => sessionQuery.refresh()}
                      >
                        {t("Muat ulang sesi")}
                      </button>
                    </>
                  ) : activeResRecovery?.phase === "resolved" || activeResRecovery?.phase === "observed_other" ? (
                    <button ref={resCancelRef} type="button" className="primary" onClick={closeResolutionModal}>
                      {t("Tutup")}
                    </button>
                  ) : activeResRecovery?.phase === "unverified_same_actor" ? (
                    <>
                      <button ref={resCancelRef} type="button" className="pm-link" disabled={resBusy} onClick={closeResolutionModal}>
                        {t("Tutup")}
                      </button>
                      <PendingButton
                        type="button"
                        className="primary"
                        data-sc-action="verify-resolution-key"
                        busy={resBusy}
                        disabled={activeResRecovery.reading}
                        onClick={() => void handleVerifiedResolutionResend(activeResRecovery)}
                      >
                        {t("Kirim ulang untuk verifikasi (kunci & isi asli)")}
                      </PendingButton>
                    </>
                  ) : activeResRecovery && activeResRecovery.phase !== "stale" ? (
                    <>
                      <button
                        ref={resCancelRef}
                        type="button"
                        className="pm-link"
                        disabled={resBusy || activeResRecovery.reading}
                        onClick={closeResolutionModal}
                      >
                        {t("Batal")}
                      </button>
                      <button
                        type="button"
                        className={activeResRecovery.phase === "unproven" ? "secondary" : "primary"}
                        data-sc-action="readback-resolution"
                        disabled={resBusy || activeResRecovery.reading}
                        aria-busy={activeResRecovery.reading || undefined}
                        onClick={() => void readbackResolution()}
                      >
                        {activeResRecovery.reading ? t("Membaca ulang…") : t("Baca ulang status server")}
                      </button>
                      {activeResRecovery.phase === "unproven" && (
                        <PendingButton
                          type="button"
                          className="primary"
                          data-sc-action="resend-resolution"
                          busy={resBusy}
                          disabled={activeResRecovery.reading}
                          onClick={() => void handleVerifiedResolutionResend(activeResRecovery)}
                        >
                          {t("Kirim ulang pengesahan (kunci & isi asli)")}
                        </PendingButton>
                      )}
                    </>
                  ) : (
                    <>
                      <button ref={resCancelRef} type="button" className="pm-link" disabled={resBusy} onClick={closeResolutionModal}>
                        {t("Batal")}
                      </button>
                      <PendingButton
                        type="submit"
                        className="primary"
                        data-sc-action="confirm-resolution"
                        busy={resBusy}
                        disabled={Boolean(resRowInvalidated)}
                      >
                        {t("Simpan penyelesaian administratif")}
                      </PendingButton>
                    </>
                  )}
                </footer>
              </form>
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Dialog B: Approve / Reject Decision */}
      <Dialog.Root
        open={Boolean(decModal)}
        disablePointerDismissal
        onOpenChange={(open) => {
          if (!open) closeDecisionModal();
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="pm-dialog-backdrop" />
          <Dialog.Popup
            className="pm-family-dialog"
            aria-modal="true"
            data-sc-decision-dialog=""
            initialFocus={decReasonRef}
          >
            {decModal && (
              <form onSubmit={submitDecision} noValidate>
                <div className="pm-dialog-head">
                  <div>
                    <Dialog.Title>
                      {t(decModal.decision === "approve" ? "Setujui penutupan WO di bawah target" : "Tolak permohonan penutupan WO")}
                    </Dialog.Title>
                    <Dialog.Description>
                      {t(
                        isOfficialClosed
                          ? "WO kini berstatus Ditutup sah di server; tinjau fakta terbaru di bawah."
                          : decModal.decision === "approve"
                            ? "Persetujuan menutup WO secara atomik di server. Status penutupan sah baru ditampilkan setelah baca ulang server mengonfirmasi WO Ditutup."
                            : "Penolakan menyimpan alasan keputusan dan membiarkan WO tetap terbuka.",
                      )}
                    </Dialog.Description>
                  </div>
                </div>
                <div className="pm-family-fields">
                  <dl className="wo-draft-legacy-dl wo-replacement-dialog-dl">
                    <div>
                      <dt>{t("Target / Selesai / Sisa (meter)")}</dt>
                      <dd>
                        {`${formatNullableNumber(summary?.target_qty ?? decModal.req.target_qty)} / ${formatNullableNumber(summary?.actual_qty ?? decModal.req.actual_qty)} / ${formatNullableNumber(summary?.remaining_qty ?? decModal.req.remaining_qty)}`}
                      </dd>
                    </div>
                    <div>
                      <dt>{t("Material & MR terkait")}</dt>
                      <dd>
                        <code>{decModal.req.material}</code> · <code>{decModal.req.mr_id}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>{t("Pengaju")}</dt>
                      <dd>{decModal.req.requested_by}</dd>
                    </div>
                    <div>
                      <dt>{t("Alasan pengajuan")}</dt>
                      <dd>{decModal.req.reason}</dd>
                    </div>
                  </dl>

                  {!canShowDecDraft ? (
                    <div className="wo-short-close-conflict" role="status" data-sc-session-hold="decision">
                      <p className="meta">
                        {t("Identitas sesi aktif belum terkonfirmasi. Draf keputusan dan aksi kirim/verifikasi ditahan sampai sesi terverifikasi.")}
                      </p>
                    </div>
                  ) : (
                    <>
                      {activeDecRecovery?.phase !== "resolved" && (
                        <div className="wo-field">
                          <label htmlFor={`${id}-sc-dec-reason`}>{t("Alasan keputusan")} *</label>
                          <textarea
                            ref={decReasonRef}
                            id={`${id}-sc-dec-reason`}
                            name="decision_reason"
                            required
                            maxLength={500}
                            rows={3}
                            value={decReason}
                            disabled={decBusy || Boolean(activeDecRecovery && activeDecRecovery.phase !== "stale")}
                            aria-invalid={decFieldError ? "true" : "false"}
                            aria-describedby={decFieldError ? decReasonErrId : undefined}
                            onBlur={() => {
                              if (!decReason.trim()) setDecFieldError("Isi alasan keputusan sebelum konfirmasi.");
                            }}
                            onChange={(e) => {
                              setDecReason(e.target.value);
                              if (currentUserId !== null) setDecDraftActor(currentUserId);
                              if (decFieldError && e.target.value.trim()) setDecFieldError("");
                              setDecError("");
                            }}
                          />
                          {decFieldError && (
                            <p id={decReasonErrId} role="alert" className="field-error">
                              {t(decFieldError)}
                            </p>
                          )}
                        </div>
                      )}

                      {decConflict && (
                        <div className="wo-short-close-conflict" role="alert" data-sc-dec-conflict={decConflictCode || "CONFLICT"}>
                          <p className="alert pm-dialog-error">{t(decConflict)}</p>
                          <p className="meta">
                            {t("Draf alasan keputusan Anda tetap dipertahankan.")}
                          </p>
                          <div className="wo-replacement-row-actions">
                            <button
                              type="button"
                              className="secondary"
                              data-sc-action="reload-decision-conflict"
                              onClick={() => void refreshDecisionConflict()}
                            >
                              {t("Muat ulang ringkasan")}
                            </button>
                            {decConflictCode === "REQUEST_EVIDENCE_CHANGED" && decModal.decision === "approve" && (
                              <button
                                type="button"
                                className="secondary"
                                data-sc-action="switch-to-reject"
                                onClick={() => {
                                  setDecModal({ req: decModal.req, decision: "reject" });
                                  setDecConflict("");
                                  setDecConflictCode("");
                                }}
                              >
                                {t("Ubah ke Tolak permohonan")}
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {decError && (
                        <p className="alert pm-dialog-error" role="alert">
                          {t(decError)}
                        </p>
                      )}
                    </>
                  )}

                  {canShowDecDraft && activeDecRecovery && (
                    <div className="wo-replacement-recovery" data-sc-dec-recovery={activeDecRecovery.phase}>
                      {activeDecRecovery.phase === "uncertain" && (
                        <p className="alert pm-dialog-error" role="alert">
                          {t("Hasil keputusan belum diketahui karena balasan server terputus. Baca ulang status server sebelum mengirim ulang.")}{" "}
                          ({t(activeDecRecovery.message)})
                        </p>
                      )}
                      {activeDecRecovery.phase === "verify_readback" && (
                        <p className="alert pm-dialog-error" role="alert">
                          {t(
                            activeDecRecovery.attempt.decision === "approve"
                              ? "Keputusan dikirim, menunggu verifikasi baca ulang server untuk memastikan WO benar-benar Ditutup."
                              : "Keputusan penolakan dikirim, menunggu verifikasi baca ulang server untuk memastikan status Ditolak dan WO tetap terbuka.",
                          )}
                        </p>
                      )}
                      {activeDecRecovery.phase === "mismatch_after_receipt" && (
                        <div className="wo-short-close-conflict" role="alert" data-sc-dec-mismatch={activeDecRecovery.kind}>
                          <p className="alert pm-dialog-error">
                            {t(
                              "Tanda terima atau hasil baca ulang keputusan dari server tidak cocok dengan pengiriman Anda. Jangan anggap catatan lain sebagai hasil pengiriman Anda; draf alasan dipertahankan tanpa kirim ulang otomatis.",
                            )}
                          </p>
                          <p className="meta">{t(activeDecRecovery.mismatchDetail)}</p>
                          {activeDecRecovery.observedRow && (
                            <p className="meta" data-sc-observed-decision="">
                              {t(
                                "Fakta resmi WO di server: Status {status} · Permohonan {reqStatus} (v{version}) oleh {actor} ({when}) — {reason}",
                                {
                                  status: t(statusLabel(activeDecRecovery.observedOrderStatus)),
                                  reqStatus: t(requestStatusMeta(activeDecRecovery.observedRow.status, activeDecRecovery.observedOrderStatus === "Closed").label),
                                  version: number(activeDecRecovery.observedRow.version),
                                  actor: activeDecRecovery.observedRow.decided_by ?? "—",
                                  when: formatTimestamp(activeDecRecovery.observedRow.decided_at),
                                  reason: activeDecRecovery.observedRow.decision_reason ?? "—",
                                },
                              )}
                            </p>
                          )}
                        </div>
                      )}
                      {activeDecRecovery.phase === "unverified_same_actor" && (
                        <div className="wo-short-close-conflict" role="alert" data-sc-dec-unverified-same={activeDecRecovery.kind}>
                          <p className="alert pm-dialog-error">
                            {activeDecRecovery.kind === "closed"
                              ? t(
                                  "Pengiriman persetujuan Anda sendiri belum terkonfirmasi karena balasan POST sebelumnya tidak diterima. Fakta resmi WO memang sudah Ditutup atas aktor Anda ({actor}), tetapi tanpa tanda terima server catatan itu belum terbukti berasal dari percobaan ini.",
                                  { actor: activeDecRecovery.observedRow.decided_by ?? "—" },
                                )
                              : t(
                                  "Pengiriman penolakan Anda sendiri belum terkonfirmasi karena balasan POST sebelumnya tidak diterima. Fakta resmi WO memang memuat penolakan atas aktor Anda ({actor}) dengan WO tetap terbuka, tetapi tanpa tanda terima server catatan itu belum terbukti berasal dari percobaan ini.",
                                  { actor: activeDecRecovery.observedRow.decided_by ?? "—" },
                                )}
                          </p>
                          <p className="meta" data-sc-observed-decision="">
                            {activeDecRecovery.kind === "closed"
                              ? t(
                                  "Fakta resmi WO di server: Status {status} · Target {target} / Selesai {actual} / Sisa {remaining} · Diputuskan oleh {actor} ({when}, v{version}) — {reason}",
                                  {
                                    status: t(statusLabel(activeDecRecovery.observedOrderStatus)),
                                    target: formatNullableNumber(
                                      activeDecRecovery.observedRow.target_qty ?? activeDecRecovery.observedSummary.target_qty,
                                    ),
                                    actual: formatNullableNumber(
                                      activeDecRecovery.observedRow.actual_qty ?? activeDecRecovery.observedSummary.actual_qty,
                                    ),
                                    remaining: formatNullableNumber(
                                      activeDecRecovery.observedRow.remaining_qty ?? activeDecRecovery.observedSummary.remaining_qty,
                                    ),
                                    actor: activeDecRecovery.observedRow.decided_by ?? "—",
                                    when: formatTimestamp(activeDecRecovery.observedRow.decided_at),
                                    version: number(activeDecRecovery.observedRow.version),
                                    reason: activeDecRecovery.observedRow.decision_reason ?? "—",
                                  },
                                )
                              : t(
                                  "Fakta resmi WO di server: Status {status} (WO tetap terbuka) · Ditolak oleh {actor} ({when}, v{version}) — {reason}",
                                  {
                                    status: t(statusLabel(activeDecRecovery.observedOrderStatus)),
                                    actor: activeDecRecovery.observedRow.decided_by ?? "—",
                                    when: formatTimestamp(activeDecRecovery.observedRow.decided_at),
                                    version: number(activeDecRecovery.observedRow.version),
                                    reason: activeDecRecovery.observedRow.decision_reason ?? "—",
                                  },
                                )}
                          </p>
                          <p className="meta" data-sc-verify-warning="">
                            {t(
                              "Draf alasan Anda tetap dipertahankan tanpa kirim ulang otomatis. Jika Anda ingin memeriksa apakah catatan server berasal dari percobaan ini, tombol di bawah mengirim ulang POST dengan kunci permintaan dan isi asli; jika perintah sebelumnya belum tersimpan di server, aksi ini dapat menjalankannya.",
                            )}
                          </p>
                        </div>
                      )}
                      {activeDecRecovery.phase === "observed_other" && (
                        <div className="wo-short-close-conflict" role="alert" data-sc-dec-observed-other={activeDecRecovery.kind}>
                          <p className="alert pm-dialog-error">{activeDecRecovery.message}</p>
                          {activeDecRecovery.observedClosure &&
                            activeDecRecovery.observedClosure.id !== activeDecRecovery.attempt.requestId && (
                              <p className="meta" data-sc-observed-closure="">
                                {t(
                                  "Fakta penutupan WO terbaru: Status {status} oleh permohonan {closureId} · Target {target} / Selesai {actual} / Sisa {remaining} · Disetujui oleh {actor} ({when}, v{version}) — {reason}",
                                  {
                                    status: t(statusLabel(activeDecRecovery.observedOrderStatus)),
                                    closureId: activeDecRecovery.observedClosure.id,
                                    target: formatNullableNumber(
                                      activeDecRecovery.observedClosure.target_qty ??
                                        activeDecRecovery.observedSummary.target_qty,
                                    ),
                                    actual: formatNullableNumber(
                                      activeDecRecovery.observedClosure.actual_qty ??
                                        activeDecRecovery.observedSummary.actual_qty,
                                    ),
                                    remaining: formatNullableNumber(
                                      activeDecRecovery.observedClosure.remaining_qty ??
                                        activeDecRecovery.observedSummary.remaining_qty,
                                    ),
                                    actor: activeDecRecovery.observedClosure.decided_by ?? "—",
                                    when: formatTimestamp(activeDecRecovery.observedClosure.decided_at),
                                    version: number(activeDecRecovery.observedClosure.version),
                                    reason: activeDecRecovery.observedClosure.decision_reason ?? "—",
                                  },
                                )}
                              </p>
                            )}
                          {activeDecRecovery.observedRow && (
                            <p className="meta" data-sc-observed-decision="">
                              {activeDecRecovery.observedClosure &&
                              activeDecRecovery.observedClosure.id !== activeDecRecovery.attempt.requestId
                                ? t(
                                    "Riwayat permohonan asal ({reqId}): {reqStatus} (v{version}) oleh {actor} ({when}) — {reason}",
                                    {
                                      reqId: activeDecRecovery.observedRow.id,
                                      reqStatus: t(requestStatusMeta(activeDecRecovery.observedRow.status, activeDecRecovery.observedOrderStatus === "Closed").label),
                                      version: number(activeDecRecovery.observedRow.version),
                                      actor: activeDecRecovery.observedRow.decided_by ?? "—",
                                      when: formatTimestamp(activeDecRecovery.observedRow.decided_at),
                                      reason: activeDecRecovery.observedRow.decision_reason ?? "—",
                                    },
                                  )
                                : t(
                                    "Fakta resmi WO di server: Status {status} · Permohonan {reqStatus} (v{version}) oleh {actor} ({when}) — {reason}",
                                    {
                                      status: t(statusLabel(activeDecRecovery.observedOrderStatus)),
                                      reqStatus: t(requestStatusMeta(activeDecRecovery.observedRow.status, activeDecRecovery.observedOrderStatus === "Closed").label),
                                      version: number(activeDecRecovery.observedRow.version),
                                      actor: activeDecRecovery.observedActor,
                                      when: formatTimestamp(activeDecRecovery.observedAt),
                                      reason: activeDecRecovery.observedReason ?? "—",
                                    },
                                  )}
                            </p>
                          )}
                        </div>
                      )}
                      {activeDecRecovery.phase === "still_pending" && (
                        <p className="notice" role="status" data-sc-verify-warning="">
                          {t(
                            "Hasil baca ulang server: permohonan masih Menunggu keputusan (v{version}) dan ringkasan belum berubah. Tombol kirim ulang di bawah mengirim ulang POST dengan kunci permintaan dan isi asli dan akan menjalankan keputusan jika belum tersimpan.",
                            {
                              version: number(activeDecRecovery.serverReq.version),
                            },
                          )}
                        </p>
                      )}
                      {activeDecRecovery.phase === "stale" && (
                        <p className="alert pm-dialog-error" role="alert">
                          {t(activeDecRecovery.message)}
                        </p>
                      )}
                      {activeDecRecovery.phase === "resolved" && (
                        <p className="notice" role="status" data-sc-dec-resolved={activeDecRecovery.kind}>
                          {activeDecRecovery.message}
                        </p>
                      )}
                      {"readError" in activeDecRecovery && activeDecRecovery.readError && (
                        <p className="alert pm-dialog-error" role="alert">
                          {t(activeDecRecovery.readError)}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <footer className="pm-footer">
                  {!canShowDecDraft ? (
                    <>
                      <button ref={decCancelRef} type="button" className="pm-link" onClick={closeDecisionModal}>
                        {t("Tutup")}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        data-sc-action="refresh-session"
                        disabled={sessionPending}
                        onClick={() => sessionQuery.refresh()}
                      >
                        {t("Muat ulang sesi")}
                      </button>
                    </>
                  ) : activeDecRecovery?.phase === "resolved" || activeDecRecovery?.phase === "observed_other" ? (
                    <button ref={decCancelRef} type="button" className="primary" onClick={closeDecisionModal}>
                      {t("Tutup")}
                    </button>
                  ) : activeDecRecovery?.phase === "unverified_same_actor" ? (
                    <>
                      <button ref={decCancelRef} type="button" className="pm-link" disabled={decBusy} onClick={closeDecisionModal}>
                        {t("Tutup")}
                      </button>
                      <PendingButton
                        type="button"
                        className="primary"
                        data-sc-action="verify-decision-key"
                        busy={decBusy}
                        disabled={activeDecRecovery.reading}
                        onClick={() => void handleVerifiedDecisionResend(activeDecRecovery)}
                      >
                        {t("Kirim ulang untuk verifikasi (kunci & isi asli)")}
                      </PendingButton>
                    </>
                  ) : activeDecRecovery && activeDecRecovery.phase !== "stale" ? (
                    <>
                      <button
                        ref={decCancelRef}
                        type="button"
                        className="pm-link"
                        disabled={decBusy || activeDecRecovery.reading}
                        onClick={closeDecisionModal}
                      >
                        {t(activeDecRecovery.phase === "mismatch_after_receipt" ? "Tutup" : "Batal")}
                      </button>
                      <button
                        type="button"
                        className={activeDecRecovery.phase === "still_pending" ? "secondary" : "primary"}
                        data-sc-action="readback-decision"
                        disabled={decBusy || activeDecRecovery.reading}
                        aria-busy={activeDecRecovery.reading || undefined}
                        onClick={() => void handleDecisionReadbackClick()}
                      >
                        {activeDecRecovery.reading ? t("Membaca ulang…") : t("Baca ulang status server")}
                      </button>
                      {activeDecRecovery.phase === "still_pending" && (
                        <PendingButton
                          type="button"
                          className="primary"
                          data-sc-action="resend-decision"
                          busy={decBusy}
                          disabled={activeDecRecovery.reading}
                          onClick={() => void handleVerifiedDecisionResend(activeDecRecovery)}
                        >
                          {t("Kirim ulang keputusan (kunci & isi asli)")}
                        </PendingButton>
                      )}
                    </>
                  ) : (
                    <>
                      <button ref={decCancelRef} type="button" className="pm-link" disabled={decBusy} onClick={closeDecisionModal}>
                        {t("Batal")}
                      </button>
                      <PendingButton
                        type="submit"
                        className="primary"
                        data-sc-action="confirm-decision"
                        busy={decBusy}
                        disabled={decModal.decision === "approve" && Boolean(summary && summary.blockers.length > 0)}
                      >
                        {t(decModal.decision === "approve" ? "Konfirmasi setujui penutupan" : "Konfirmasi tolak permohonan")}
                      </PendingButton>
                    </>
                  )}
                </footer>
              </form>
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}

function SimulatorOrderClosure({
  wo,
  allocated,
  example,
  releases,
}: {
  wo: string;
  allocated: number;
  releases?: MaterialRelease[];
  example?: { stage: OrderStage; started: number; apply: (stage: Decision) => void };
}) {
  const { t, number, locale } = useI18n();
  const [decision, setDecision] = useState<Decision>("Ditutup");
  const [preview, setPreview] = useState("");
  const [feedback, setFeedback] = useState("");
  const [history, setHistory] = useState(() => (example ? [] : readRequests(wo)));
  const openMr = releases?.filter(
    (mr) =>
      mr.status !== "CANCELLED" &&
      (mr.status !== "RECEIVED" || mr.lines.some((line) => (mr.received[line.code] ?? 0) < line.qty)),
  );
  const issued = releases?.some((mr) => mr.status !== "CANCELLED" && Object.values(mr.issued).some((qty) => qty > 0));
  let block = "";
  if (example) {
    if (example.stage === "Ditutup" || example.stage === "Dibatalkan") block = t("WO contoh sudah berstatus akhir.");
    else if (decision === "Ditutup" && example.stage !== "Selesai")
      block = t("Penutupan tersedia sesudah WO mencapai tahap Selesai.");
    else if (decision === "Ditutup" && openMr?.length) block = t("Selesaikan MR dan selisih yang masih terbuka.");
    else if (decision === "Dibatalkan" && (example.started > 0 || issued || example.stage === "Selesai"))
      block = t("WO dengan unit yang sudah diproses atau material aktif memerlukan rekonsiliasi.");
  }
  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason")).trim();
    if (!reason) {
      setFeedback(t("Isi alasan penutupan atau pembatalan."));
      return;
    }
    setPreview(reason);
    setFeedback("");
  }
  function confirm() {
    if (!preview || block) return;
    const item = { decision, reason: preview, when: new Date().toISOString() };
    if (example) {
      example.apply(decision);
      setHistory((old) => [item, ...old]);
      setFeedback(t("Status WO contoh: {decision}.", { decision: t(decision) }));
    } else {
      const next = [item, ...readRequests(wo)];
      try {
        localStorage.setItem("mes.wo.closure." + wo, JSON.stringify(next));
        setFeedback(t("Catatan simulasi tersimpan di browser — bukan penutupan resmi server."));
      } catch {
        setFeedback(t("Catatan simulasi tersedia selama halaman ini terbuka — bukan penutupan resmi server."));
      }
      setHistory(next);
    }
    setPreview("");
  }
  return (
    <section className="panel workflow-panel">
      <div className="panel-heading">
        <h2>{t("Penutupan dan pembatalan WO")}</h2>
        <span className="draft-label">{t(example ? "Data dummy" : "Catatan lokal simulator")}</span>
      </div>
      <p className="meta">
        {t(
          example
            ? "Penutupan menyelesaikan administrasi WO setelah produksi dan rekonsiliasi. Pembatalan mempertahankan riwayat dan nomor yang sudah dialokasikan."
            : "Mode simulator: catatan lokal browser tidak menutup WO secara resmi di server. Gunakan detail WO Planning untuk alur penutupan resmi.",
        )}
      </p>
      <details className="workflow-disclosure">
        <summary>{t("Tutup atau batalkan WO")}</summary>
        <form
          onSubmit={review}
          onChange={() => {
            setPreview("");
            setFeedback("");
          }}
        >
          <div className="fields">
            <label>
              {t("Tindakan WO")}
              <select value={decision} onChange={(e) => setDecision(e.target.value as Decision)}>
                <option value="Ditutup">{t("Tutup WO")}</option>
                <option value="Dibatalkan">{t("Batalkan WO")}</option>
              </select>
            </label>
            <label>
              {t("Alasan penutupan atau pembatalan")}
              <textarea name="reason" required maxLength={500} rows={2} />
            </label>
          </div>
          <div className="form-actions">
            <button className="secondary" disabled={Boolean(block)}>
              {t("Tinjau tindakan WO")}
            </button>
          </div>
        </form>
        {block && (
          <p className="workflow-message" role="status">
            {block}
          </p>
        )}
        {preview && !block && (
          <div className="workflow-message">
            <dl className="workflow-facts">
              <div>
                <dt>{t("Status yang dituju")}</dt>
                <dd>{t(decision)}</dd>
              </div>
              <div>
                <dt>{t(example ? "Identitas yang belum dipakai" : "Seluruh identitas WO")}</dt>
                <dd>{number(allocated - (example?.started ?? 0))}</dd>
              </div>
              <div>
                <dt>{t("MR terbuka")}</dt>
                <dd>{openMr ? number(openMr.length) : t("Belum terverifikasi")}</dd>
              </div>
            </dl>
            <p>{t("Alasan: {reason}", { reason: preview })}</p>
            <p>
              {t(
                example
                  ? "Nomor contoh yang belum dipakai tetap tercatat sebagai batal."
                  : "Jumlah identitas yang memenuhi syarat Void dan persetujuan akhir menunggu pemeriksaan server.",
              )}
            </p>
            <button type="button" className="secondary" onClick={confirm}>
              {t(example ? "Terapkan pada contoh WO" : "Simpan catatan lokal simulator")}
            </button>
          </div>
        )}
        {feedback && (
          <p role="status" className="workflow-message">
            {feedback}
          </p>
        )}
      </details>
      {history.length > 0 && (
        <details className="workflow-disclosure">
          <summary>{t("Riwayat penutupan dan pembatalan ({count})", { count: number(history.length) })}</summary>
          <ol className="pp-history">
            {history.map((item, i) => (
              <li key={item.when + "-" + i}>
                <b>{t(item.decision)}</b>
                <p>{item.reason}</p>
                <time dateTime={item.when}>{new Date(item.when).toLocaleString(locale)}</time>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}

export function OrderClosure({
  wo,
  allocated,
  example,
  releases,
  woId,
  woStatus,
  onChanged,
}: {
  wo: string;
  allocated: number;
  releases?: MaterialRelease[];
  example?: { stage: OrderStage; started: number; apply: (stage: Decision) => void };
  woId?: string;
  woStatus?: string;
  onChanged?: () => void;
}) {
  if (woId && !example) {
    return <WorkOrderShortClosePanel woId={woId} orderNo={wo} woStatus={woStatus ?? ""} onChanged={onChanged} />;
  }
  return <SimulatorOrderClosure wo={wo} allocated={allocated} releases={releases} example={example} />;
}
