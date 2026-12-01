import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { CommandError, request } from "../data";
import { LoadStatus, PendingButton } from "../Feedback";
import { statusLabel, useI18n } from "../i18n/Language";
import { usePlanningData } from "../orders/planning";
import { useCommand } from "../orders/useEngineeringCommand";
import { useAccess } from "./RecordAccess";
import { notifyInboxRefresh, type AccessSessionResponse, type ReplacementAccessResponse } from "./accessApi";

export type MeterReplacement = {
  id: string;
  order_id: string;
  status: "Pending" | "Approved" | "Rejected" | string;
  version: number;
  can_decide?: boolean;
  source_unit_id: string;
  source_barcode: string;
  source_serial: string | null;
  source_status: string;
  scrap_event_id: number | null;
  scrap_approval_id: string | null;
  scrap_reason: string | null;
  scrapped_at: string | null;
  reason: string;
  requested_by: string;
  requested_at: string;
  decision_reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
  new_unit_id: string | null;
  new_barcode: string | null;
  new_serial: string | null;
};

type ReplacementListResponse = { items: MeterReplacement[]; total: number };
type UnitCandidate = {
  unit_id: string;
  barcode: string;
  serial: string | null;
  unit_status: string;
  usage_status: string;
  usage_basis: string;
};
type UnitLookupResponse = { items: UnitCandidate[]; total: number; page: number; page_size: number };
type SessionActor = { user_id: string | null; login_name: string | null; display_name: string | null };

function replacementStatusMeta(status: string): { label: string; tone: "unconfirmed" | "verify" | "blocked" } {
  if (status === "Approved") return { label: "Disetujui", tone: "unconfirmed" };
  if (status === "Rejected") return { label: "Ditolak", tone: "blocked" };
  return { label: "Menunggu keputusan", tone: "verify" };
}

function formatIso(value: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

function isUncertainWriteError(error: unknown): boolean {
  return !(error instanceof CommandError) || error.status >= 500;
}

function normalizeIdentity(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function parseValidReplacementAccess(data: unknown): ReplacementAccessResponse | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as Record<string, unknown>;
  const siteId = obj.site_id;
  if (typeof siteId !== "number" || !Number.isSafeInteger(siteId) || siteId <= 0) return null;
  if (typeof obj.can_read !== "boolean" || typeof obj.can_request !== "boolean") return null;
  return { site_id: siteId, can_read: obj.can_read, can_request: obj.can_request };
}

function canActOnReplacementDecision(
  item: MeterReplacement,
  canDecide: boolean,
  currentUserId: string | null,
  actorUnavailable: boolean,
): boolean {
  if (!canDecide || actorUnavailable || item.status !== "Pending") return false;
  const requesterId = normalizeIdentity(item.requested_by);
  return currentUserId !== null && requesterId !== null && currentUserId !== requesterId;
}

function decisionBlockedMessage(item: MeterReplacement, currentUserId: string | null): string {
  if (currentUserId === null) return "Identitas sesi belum terkonfirmasi — aksi keputusan ditahan.";
  const requesterId = normalizeIdentity(item.requested_by);
  if (requesterId === null) return "Identitas pemohon belum terkonfirmasi — aksi keputusan ditahan.";
  if (currentUserId === requesterId) {
    return "Permohonan Anda sendiri — keputusan harus dilakukan oleh pengguna berwenang lain.";
  }
  return "Identitas sesi belum terkonfirmasi — aksi keputusan ditahan.";
}

type SubmitAttempt = {
  idempotencyKey: string;
  actorUserId: string | null;
  orderId: string;
  urlPath: string;
  sourceUnitId: string;
  sourceBarcode: string;
  payload: { source_unit_id: string; reason: string };
};

type SubmitRecovery =
  | { phase: "uncertain"; attempt: SubmitAttempt; message: string; reading: boolean; readError: string }
  | {
      phase: "unproven";
      attempt: SubmitAttempt;
      verifiedSessionId: number;
      verifiedOrderId: string;
      verifiedKey: string;
      verifiedActorUserId: string;
      reading: boolean;
      readError: string;
    }
  | { phase: "resolved"; serverItem: MeterReplacement };

type KnownReplacementStatus = "Pending" | "Approved" | "Rejected";

// Authoritative contract (services/runtime/migrations/0056_meter_replacements.sql:9-14):
// only (Pending, 0), (Approved, 1), and (Rejected, 1) are valid status-version pairs.
function isValidReplacementStatusVersion(status: unknown, version: unknown): status is KnownReplacementStatus {
  if (typeof version !== "number" || !Number.isSafeInteger(version)) return false;
  if (status === "Pending") return version === 0;
  if (status === "Approved" || status === "Rejected") return version === 1;
  return false;
}

function isProvenSubmitMatch(item: MeterReplacement | null | undefined, attempt: SubmitAttempt): item is MeterReplacement {
  if (!item || typeof item !== "object") return false;
  if (typeof item.id !== "string" || item.id.trim() === "") return false;
  if (item.order_id !== attempt.orderId || item.source_unit_id !== attempt.sourceUnitId) return false;
  if (normalizeIdentity(item.requested_by) === null) return false;
  if (attempt.actorUserId !== null && normalizeIdentity(item.requested_by) !== attempt.actorUserId) return false;
  if (!isValidReplacementStatusVersion(item.status, item.version)) return false;
  return true;
}

function isValidSubmitResendProof(
  recovery: SubmitRecovery | null,
  sessionId: number,
  currentWoId: string,
): recovery is Extract<SubmitRecovery, { phase: "unproven" }> {
  return Boolean(
    recovery &&
      recovery.phase === "unproven" &&
      !recovery.reading &&
      !recovery.readError &&
      recovery.verifiedSessionId === sessionId &&
      recovery.verifiedOrderId === currentWoId &&
      recovery.attempt.orderId === currentWoId &&
      recovery.verifiedKey === recovery.attempt.idempotencyKey &&
      recovery.attempt.actorUserId !== null &&
      recovery.verifiedActorUserId === recovery.attempt.actorUserId,
  );
}

type DecisionAttempt = {
  idempotencyKey: string;
  actorUserId: string;
  orderId: string;
  requestId: string;
  payload: { decision: "approve" | "reject"; version: number; reason: string };
};

function isValidDecisionReadbackItem(
  item: MeterReplacement | null | undefined,
  attempt: DecisionAttempt,
): item is MeterReplacement {
  if (!item || typeof item !== "object") return false;
  if (item.id !== attempt.requestId || item.order_id !== attempt.orderId) return false;
  if (normalizeIdentity(item.requested_by) === null) return false;
  if (!isValidReplacementStatusVersion(item.status, item.version)) return false;
  return true;
}

type DecisionRecovery =
  | { phase: "uncertain"; attempt: DecisionAttempt; message: string; reading: boolean; readError: string }
  | {
      phase: "still_pending";
      attempt: DecisionAttempt;
      serverItem: MeterReplacement;
      verifiedSessionId: number;
      verifiedOrderId: string;
      verifiedRequestId: string;
      verifiedVersion: number;
      verifiedKey: string;
      verifiedCanDecide: boolean;
      verifiedActorUserId: string;
      reading: boolean;
      readError: string;
    }
  | { phase: "resolved"; serverItem: MeterReplacement };

function isValidDecisionResendProof(
  recovery: DecisionRecovery | null,
  sessionId: number,
  currentWoId: string,
  actorId: string | null,
): recovery is Extract<DecisionRecovery, { phase: "still_pending" }> {
  if (!recovery || recovery.phase !== "still_pending") return false;
  if (recovery.reading || recovery.readError || !recovery.verifiedCanDecide) return false;
  if (
    recovery.verifiedSessionId !== sessionId ||
    recovery.verifiedOrderId !== currentWoId ||
    recovery.attempt.orderId !== currentWoId ||
    recovery.verifiedRequestId !== recovery.attempt.requestId ||
    recovery.verifiedVersion !== recovery.attempt.payload.version ||
    recovery.verifiedKey !== recovery.attempt.idempotencyKey
  ) {
    return false;
  }
  if (
    !isValidDecisionReadbackItem(recovery.serverItem, recovery.attempt) ||
    recovery.serverItem.status !== "Pending" ||
    recovery.serverItem.version !== recovery.attempt.payload.version
  ) {
    return false;
  }
  const requesterId = normalizeIdentity(recovery.serverItem.requested_by);
  return (
    actorId !== null &&
    requesterId !== null &&
    actorId === recovery.attempt.actorUserId &&
    actorId === recovery.verifiedActorUserId &&
    actorId !== requesterId
  );
}

type LiveAccessState =
  | { woId: string; status: "checking" }
  | { woId: string; status: "read_denied" }
  | { woId: string; status: "error" }
  | { woId: string; status: "malformed" }
  | { woId: string; status: "allowed"; access: ReplacementAccessResponse };

export function WorkOrderReplacementsPanel({
  woId,
  orderNo,
  woStatus,
  externalSelectedId = "",
  externalSelectSeq = 0,
  onClearExternalSelection,
  onChanged,
}: {
  woId: string;
  orderNo: string;
  woStatus: string;
  externalSelectedId?: string;
  externalSelectSeq?: number;
  onClearExternalSelection?: () => void;
  onChanged?: () => void;
}) {
  const { t, number } = useI18n();
  const can = useAccess();
  const id = useId();
  const basePath = `planning/work-orders/${encodeURIComponent(woId)}/replacements`;

  const listQuery = usePlanningData<ReplacementListResponse>(basePath);
  const sessionQuery = usePlanningData<AccessSessionResponse>("access/session");
  const accessQuery = usePlanningData<ReplacementAccessResponse>(
    `planning/work-orders/${encodeURIComponent(woId)}/replacement-access`,
  );
  const [selectedId, setSelectedId] = useState(externalSelectedId);
  const lastExternalSeq = useRef(0);
  const lastHistoryTriggerRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!externalSelectedId) return;
    if (externalSelectSeq > 0 && externalSelectSeq === lastExternalSeq.current) return;
    lastExternalSeq.current = externalSelectSeq;
    lastHistoryTriggerRef.current = null;
    setSelectedId(externalSelectedId);
    window.requestAnimationFrame(() => detailHeadingRef.current?.focus());
  }, [externalSelectedId, externalSelectSeq]);
  // Explicit server access capability mode & unified WO replacement permission state:
  // - Never fall back to global planning.create / planning.release on 0057+ scoped servers.
  // - Never use stale data while refreshing, or list-only data before WO replacement-access is confirmed.
  // - Strictly validate /replacement-access runtime shape (positive integer site_id, boolean can_read, boolean can_request).
  const rows = listQuery.data?.items ?? [];
  const isUnimplementedStatus = (status: number | undefined, code: string | undefined) =>
    (status === 404 || status === 405 || status === 501) && code !== "ACCESS_DENIED";
  const isScopeDenialStatus = (status: number | undefined) => status === 403 || status === 404;
  const sessionPending = sessionQuery.refreshing || (sessionQuery.data === undefined && !sessionQuery.error);
  const accessPending = accessQuery.refreshing || (accessQuery.data === undefined && !accessQuery.error);
  const listPending = listQuery.refreshing || (listQuery.data === undefined && !listQuery.error);
  const hasScopedSession = Boolean(
    !sessionPending &&
      !sessionQuery.error &&
      sessionQuery.data &&
      (Array.isArray(sessionQuery.data.sites) || Array.isArray(sessionQuery.data.catalog)),
  );
  const isRowRecord = (r: unknown): r is Record<string, unknown> =>
    typeof r === "object" && r !== null && !Array.isArray(r);
  const hasAnyRowDecideKey =
    !listPending &&
    Array.isArray(listQuery.data?.items) &&
    listQuery.data.items.some((r) => isRowRecord(r) && Object.hasOwn(r, "can_decide"));
  const hasInvalidRowDecideValue =
    !listPending &&
    Array.isArray(listQuery.data?.items) &&
    listQuery.data.items.some(
      (r) => !isRowRecord(r) || (Object.hasOwn(r, "can_decide") && typeof r.can_decide !== "boolean"),
    );
  const hasAnyRowDecideFlag =
    !listPending &&
    Array.isArray(listQuery.data?.items) &&
    listQuery.data.items.some((r) => isRowRecord(r) && typeof r.can_decide === "boolean");
  const listHasValidLegacyHistory = Boolean(
    !listPending &&
      !listQuery.error &&
      listQuery.data !== undefined &&
      Array.isArray(listQuery.data.items) &&
      !hasAnyRowDecideKey &&
      !hasInvalidRowDecideValue,
  );
  const listDeniedAccess = Boolean(
    !listPending &&
      (listQuery.errorStatus === 403 || listQuery.errorCode === "ACCESS_DENIED"),
  );
  const bothAccessEndpointsUnimplemented =
    !sessionPending &&
    !accessPending &&
    isUnimplementedStatus(sessionQuery.errorStatus, sessionQuery.errorCode) &&
    isUnimplementedStatus(accessQuery.errorStatus, accessQuery.errorCode);
  const hasScopedEvidence =
    hasScopedSession ||
    (!accessPending && accessQuery.data !== undefined) ||
    hasAnyRowDecideFlag ||
    hasAnyRowDecideKey ||
    accessQuery.errorStatus === 403 ||
    accessQuery.errorCode === "ACCESS_DENIED" ||
    listDeniedAccess;
  const serverAccessMode: "scoped" | "legacy_0056" | "checking" | "error" =
    sessionPending && !hasScopedEvidence
      ? "checking"
      : hasScopedEvidence
        ? "scoped"
        : bothAccessEndpointsUnimplemented
          ? listPending
            ? "checking"
            : listHasValidLegacyHistory
              ? "legacy_0056"
              : "error"
          : accessPending
            ? "checking"
            : "error";

  const validAccess = !accessPending && !accessQuery.error ? parseValidReplacementAccess(accessQuery.data) : null;
  const accessMalformed = !accessPending && !accessQuery.error && accessQuery.data !== undefined && validAccess === null;

  const sessionSites = !sessionPending && !sessionQuery.error ? (sessionQuery.data?.sites ?? []) : [];
  const hasSitePlanningRead = sessionSites.some((s) => s.permissions.includes("planning.read"));
  const hasSiteReplacementRead = sessionSites.some((s) => s.permissions.includes("replacement.read"));
  const accessCheckSettled = !accessPending && (accessQuery.data !== undefined || Boolean(accessQuery.error));
  const listCheckSettled = !listPending && (listQuery.data !== undefined || Boolean(listQuery.error));

  type WoReplacementAccessState = "checking" | "error" | "malformed" | "read_denied" | "allowed";
  const [liveAccessState, setLiveAccessState] = useState<LiveAccessState | null>(null);
  const liveAccessCheckSeqRef = useRef(0);
  const activeLiveAccess = liveAccessState && liveAccessState.woId === woId ? liveAccessState : null;

  const baseWoAccessState: WoReplacementAccessState =
    serverAccessMode === "legacy_0056"
      ? "allowed"
      : serverAccessMode === "checking" || sessionPending || accessPending
        ? "checking"
        : serverAccessMode === "error"
          ? "error"
          : validAccess !== null && validAccess.can_read === false
            ? "read_denied"
            : listDeniedAccess &&
                (isUnimplementedStatus(accessQuery.errorStatus, accessQuery.errorCode) ||
                  isScopeDenialStatus(accessQuery.errorStatus))
              ? "read_denied"
              : hasScopedSession && isScopeDenialStatus(accessQuery.errorStatus)
              ? !listCheckSettled
                ? "checking"
                : isScopeDenialStatus(listQuery.errorStatus) && (hasSitePlanningRead || !hasSiteReplacementRead)
                  ? "read_denied"
                  : "error"
              : accessQuery.error
                ? "error"
                : accessMalformed
                  ? "malformed"
                  : validAccess !== null && validAccess.can_read === true
                    ? "allowed"
                    : "error";

  const woAccessState: WoReplacementAccessState =
    serverAccessMode === "legacy_0056"
      ? "allowed"
      : activeLiveAccess !== null
        ? activeLiveAccess.status
        : baseWoAccessState;

  const effectiveValidAccess: ReplacementAccessResponse | null =
    activeLiveAccess?.status === "allowed"
      ? activeLiveAccess.access
      : activeLiveAccess !== null
        ? null
        : validAccess;

  const woReadOnlyDenied = woAccessState === "read_denied";
  const canReadReplacements = woAccessState === "allowed";
  const detailQuery = usePlanningData<MeterReplacement>(
    selectedId && canReadReplacements ? `${basePath}/${encodeURIComponent(selectedId)}` : null,
  );

  type RequestAccessState = "checking" | "error" | "missing" | "denied" | "allowed";
  const requestAccessState: RequestAccessState =
    woAccessState === "checking"
      ? "checking"
      : woAccessState === "error"
        ? "error"
        : woAccessState === "malformed"
          ? "missing"
          : woAccessState === "read_denied"
            ? "denied"
            : serverAccessMode === "legacy_0056"
              ? can("planning.create")
                ? "allowed"
                : "denied"
              : effectiveValidAccess !== null && effectiveValidAccess.can_read === true && effectiveValidAccess.can_request === true
                ? "allowed"
                : "denied";
  const canCreate = requestAccessState === "allowed";

  // Unit search for replacement request form
  const [unitSearchInput, setUnitSearchInput] = useState("");
  const [unitSearch, setUnitSearch] = useState("");
  const [sourceUnitId, setSourceUnitId] = useState("");
  const [requestReason, setRequestReason] = useState("");
  const [requestError, setRequestError] = useState<{ field: "unit" | "reason"; message: string } | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const trimmed = unitSearchInput.trim();
    if (trimmed === unitSearch) return;
    const timer = window.setTimeout(() => setUnitSearch(trimmed), 150);
    return () => window.clearTimeout(timer);
  }, [unitSearchInput, unitSearch]);

  const unitParams = new URLSearchParams({ page: "1", page_size: "25" });
  if (unitSearch) unitParams.set("q", unitSearch);
  const unitsLookup = usePlanningData<UnitLookupResponse>(
    canCreate ? `planning/work-orders/${encodeURIComponent(woId)}/units?${unitParams.toString()}` : null,
  );
  const candidates = unitsLookup.data?.items ?? [];
  const chosenUnit = candidates.find((u) => u.unit_id === sourceUnitId) ?? candidates[0];
  const effectiveSourceId = chosenUnit?.unit_id ?? "";

  // Submit request modal state
  const submitCmd = useCommand();
  const [submitModal, setSubmitModal] = useState<{ unit: UnitCandidate; reason: string } | null>(null);
  const [submitErr, setSubmitErr] = useState("");
  const [submitLocked, setSubmitLocked] = useState(false);
  const [submitRecovery, setSubmitRecovery] = useState<SubmitRecovery | null>(null);
  const [submitActorChecking, setSubmitActorChecking] = useState(false);
  const [submitResending, setSubmitResending] = useState(false);
  const submitSessionRef = useRef(0);
  const activeSubmitAttemptKeyRef = useRef<string | null>(null);
  const submitInFlightAbortRef = useRef<AbortController | null>(null);
  const submitCancelRef = useRef<HTMLButtonElement>(null);
  const submitReadbackRef = useRef<HTMLButtonElement>(null);
  const submitBusy =
    submitCmd.busy ||
    submitActorChecking ||
    submitResending ||
    Boolean(submitRecovery && submitRecovery.phase !== "resolved" && submitRecovery.reading);

  // Decision modal state (locked strictly to the reviewed replacement snapshot, version, and current WO)
  const decisionCmd = useCommand();
  const [decisionModal, setDecisionModal] = useState<{ item: MeterReplacement; decision: "approve" | "reject" } | null>(null);
  const [decisionReason, setDecisionReason] = useState("");
  const [decisionErr, setDecisionErr] = useState("");
  const [decisionLocked, setDecisionLocked] = useState(false);
  const [decisionRecovery, setDecisionRecovery] = useState<DecisionRecovery | null>(null);
  const [decisionResending, setDecisionResending] = useState(false);
  const decisionSessionRef = useRef(0);
  const decisionInFlightAbortRef = useRef<AbortController | null>(null);
  const decisionCancelRef = useRef<HTMLButtonElement>(null);
  const decisionReadbackRef = useRef<HTMLButtonElement>(null);
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);
  const decisionBusy =
    decisionCmd.busy ||
    decisionResending ||
    Boolean(decisionRecovery && decisionRecovery.phase !== "resolved" && decisionRecovery.reading);

  const woIdRef = useRef(woId);
  woIdRef.current = woId;
  const canReadReplacementsRef = useRef(canReadReplacements);
  canReadReplacementsRef.current = canReadReplacements;
  const canCreateRef = useRef(canCreate);
  canCreateRef.current = canCreate;
  const listPendingRef = useRef(listPending);
  listPendingRef.current = listPending;
  const submitRecoveryRef = useRef(submitRecovery);
  submitRecoveryRef.current = submitRecovery;
  const decisionRecoveryRef = useRef(decisionRecovery);
  decisionRecoveryRef.current = decisionRecovery;

  function closeDialogsAndResetOnDenial() {
    submitSessionRef.current += 1;
    decisionSessionRef.current += 1;
    activeSubmitAttemptKeyRef.current = null;
    submitInFlightAbortRef.current?.abort();
    submitInFlightAbortRef.current = null;
    decisionInFlightAbortRef.current?.abort();
    decisionInFlightAbortRef.current = null;
    setSubmitModal(null);
    setSubmitRecovery(null);
    setSubmitErr("");
    setSubmitLocked(false);
    setSubmitActorChecking(false);
    setSubmitResending(false);
    setDecisionModal(null);
    setDecisionRecovery(null);
    setDecisionReason("");
    setDecisionErr("");
    setDecisionLocked(false);
    setDecisionResending(false);
  }

  function handleConfirmedReadDenial(targetWoId: string) {
    if (woIdRef.current !== targetWoId) return;
    liveAccessCheckSeqRef.current += 1;
    canReadReplacementsRef.current = false;
    canCreateRef.current = false;
    setLiveAccessState({ woId: targetWoId, status: "read_denied" });
    closeDialogsAndResetOnDenial();
  }

  function refreshAccessAndList() {
    liveAccessCheckSeqRef.current += 1;
    setLiveAccessState(null);
    if (sessionQuery.error || serverAccessMode === "error") sessionQuery.refresh();
    accessQuery.refresh();
    listQuery.refresh();
  }

  useEffect(() => {
    liveAccessCheckSeqRef.current += 1;
    setLiveAccessState(null);
    closeDialogsAndResetOnDenial();
    setSelectedId(externalSelectedId);
    setNotice("");
    return () => {
      liveAccessCheckSeqRef.current += 1;
      submitSessionRef.current += 1;
      decisionSessionRef.current += 1;
      activeSubmitAttemptKeyRef.current = null;
      submitInFlightAbortRef.current?.abort();
      submitInFlightAbortRef.current = null;
      decisionInFlightAbortRef.current?.abort();
      decisionInFlightAbortRef.current = null;
    };
  }, [woId]);

  // On confirmed WO read-only denial, immediately close any open submit/decision recovery dialogs and abort in-flight reads.
  useEffect(() => {
    if (!woReadOnlyDenied) return;
    closeDialogsAndResetOnDenial();
  }, [woReadOnlyDenied]);

  // When WO access becomes failed/malformed/denied OR base access query starts refreshing,
  // abort in-flight detail readbacks and demote any prior unproven/still_pending proof back to uncertain
  // so fresh verified readback is required before resend if access recovers.
  useEffect(() => {
    const isLiveSelfCheck = activeLiveAccess?.status === "checking";
    if (woAccessState === "allowed" && baseWoAccessState === "allowed") return;
    if (!isLiveSelfCheck) {
      submitInFlightAbortRef.current?.abort();
      submitInFlightAbortRef.current = null;
      decisionInFlightAbortRef.current?.abort();
      decisionInFlightAbortRef.current = null;
    }
    if (
      woAccessState === "error" ||
      woAccessState === "malformed" ||
      woAccessState === "read_denied" ||
      baseWoAccessState !== "allowed"
    ) {
      setSubmitRecovery((prev) =>
        prev && prev.phase !== "resolved"
          ? {
              phase: "uncertain",
              attempt: prev.attempt,
              message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
              reading: false,
              readError: "",
            }
          : prev,
      );
      setDecisionRecovery((prev) =>
        prev && prev.phase !== "resolved"
          ? {
              phase: "uncertain",
              attempt: prev.attempt,
              message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
              reading: false,
              readError: "",
            }
          : prev,
      );
    }
  }, [woAccessState, baseWoAccessState, activeLiveAccess?.status]);

  type DecisionPermissionState = "checking" | "error" | "missing" | "denied" | "allowed";
  const decisionPermissionState = (item: MeterReplacement): DecisionPermissionState => {
    if (woAccessState === "checking" || listPending) return "checking";
    if (woAccessState === "error") return "error";
    if (woAccessState === "malformed") return "missing";
    if (woAccessState === "read_denied") return "denied";
    if (item.order_id !== woId) return "denied";
    if (serverAccessMode === "legacy_0056") {
      return can("planning.release") ? "allowed" : "denied";
    }
    if (effectiveValidAccess === null || effectiveValidAccess.can_read !== true) return "error";
    const freshRecoveryFlag =
      decisionRecovery?.phase === "still_pending" &&
      decisionRecovery.serverItem.id === item.id &&
      decisionRecovery.serverItem.order_id === woId &&
      typeof decisionRecovery.serverItem.can_decide === "boolean"
        ? decisionRecovery.serverItem.can_decide
        : undefined;
    const freshDetailFlag =
      !detailQuery.refreshing &&
      !detailQuery.error &&
      detailQuery.data?.id === item.id &&
      detailQuery.data?.order_id === woId &&
      typeof detailQuery.data.can_decide === "boolean"
        ? detailQuery.data.can_decide
        : undefined;
    const resolvedFlag =
      typeof freshRecoveryFlag === "boolean"
        ? freshRecoveryFlag
        : typeof freshDetailFlag === "boolean"
          ? freshDetailFlag
          : typeof item.can_decide === "boolean"
            ? item.can_decide
            : undefined;
    if (typeof resolvedFlag !== "boolean") return "missing";
    return resolvedFlag ? "allowed" : "denied";
  };
  const canDecideRow = (item: MeterReplacement) => decisionPermissionState(item) === "allowed";
  const canDecideAny = canReadReplacements && !listPending && rows.some((r) => r.status === "Pending" && canDecideRow(r));
  const keepActorDuringLiveCheck = !woReadOnlyDenied && activeLiveAccess?.status === "checking" && decisionModal !== null;
  const actorQuery = usePlanningData<SessionActor>(
    (canReadReplacements || keepActorDuringLiveCheck) && (canDecideAny || keepActorDuringLiveCheck || (!listPending && rows.some((r) => r.status === "Pending")))
      ? "session/actor"
      : null,
  );
  const actorLoadingInitial = canDecideAny && actorQuery.data === undefined && !actorQuery.error;
  const actorUnavailable = !canDecideAny || actorQuery.refreshing || Boolean(actorQuery.error) || actorQuery.data === undefined;
  const currentUserId = actorQuery.refreshing || Boolean(actorQuery.error) || actorQuery.data === undefined ? null : normalizeIdentity(actorQuery.data?.user_id);
  const currentUserIdRef = useRef(currentUserId);
  currentUserIdRef.current = currentUserId;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const woActive = woStatus === "Released" || woStatus === "InProduction";

  const liveDecisionItem =
    decisionModal && !listPending
      ? rows.find((r) => r.id === decisionModal.item.id && r.order_id === woId) ?? null
      : null;
  const liveDecisionRowCanDecide = (() => {
    if (!liveDecisionItem || liveDecisionItem.order_id !== woId) return false;
    if (serverAccessMode === "legacy_0056") return can("planning.release");
    const freshRecoveryFlag =
      decisionRecovery?.phase === "still_pending" &&
      decisionRecovery.serverItem.id === liveDecisionItem.id &&
      decisionRecovery.serverItem.order_id === woId &&
      typeof decisionRecovery.serverItem.can_decide === "boolean"
        ? decisionRecovery.serverItem.can_decide
        : undefined;
    const freshDetailFlag =
      !detailQuery.refreshing &&
      !detailQuery.error &&
      detailQuery.data?.id === liveDecisionItem.id &&
      detailQuery.data?.order_id === woId &&
      typeof detailQuery.data.can_decide === "boolean"
        ? detailQuery.data.can_decide
        : undefined;
    const flag =
      typeof freshRecoveryFlag === "boolean"
        ? freshRecoveryFlag
        : typeof freshDetailFlag === "boolean"
          ? freshDetailFlag
          : typeof liveDecisionItem.can_decide === "boolean"
            ? liveDecisionItem.can_decide
            : undefined;
    return flag === true;
  })();
  const liveDecisionRowEligible = Boolean(
    decisionModal &&
      !listPending &&
      decisionModal.item.order_id === woId &&
      liveDecisionItem &&
      liveDecisionItem.version === decisionModal.item.version &&
      canActOnReplacementDecision(liveDecisionItem, liveDecisionRowCanDecide, currentUserId, actorQuery.refreshing || Boolean(actorQuery.error) || actorQuery.data === undefined),
  );
  const liveDecisionRowEligibleRef = useRef(liveDecisionRowEligible);
  liveDecisionRowEligibleRef.current = liveDecisionRowEligible;
  const canConfirmCurrentDecision = Boolean(canReadReplacements && liveDecisionRowEligible);
  const canConfirmCurrentDecisionRef = useRef(canConfirmCurrentDecision);
  canConfirmCurrentDecisionRef.current = canConfirmCurrentDecision;

  const canResendSubmit = Boolean(
    canReadReplacements &&
      canCreate &&
      !accessPending &&
      !sessionPending &&
      isValidSubmitResendProof(submitRecovery, submitSessionRef.current, woId),
  );
  const canResendDecision = Boolean(
    canReadReplacements &&
      canConfirmCurrentDecision &&
      !listPending &&
      !accessPending &&
      !sessionPending &&
      isValidDecisionResendProof(decisionRecovery, decisionSessionRef.current, woId, currentUserId),
  );

  function startDecisionReadController(): AbortController {
    decisionInFlightAbortRef.current?.abort();
    const controller = new AbortController();
    decisionInFlightAbortRef.current = controller;
    return controller;
  }

  async function verifyLiveReadAccess(targetWoId: string, signal: AbortSignal): Promise<"allowed" | "denied" | "error"> {
    if (serverAccessMode === "legacy_0056") return canReadReplacementsRef.current ? "allowed" : "denied";
    if (woIdRef.current !== targetWoId) return "error";
    const checkSeq = ++liveAccessCheckSeqRef.current;
    canReadReplacementsRef.current = false;
    canCreateRef.current = false;
    setLiveAccessState({ woId: targetWoId, status: "checking" });
    try {
      const freshAccess = await request<ReplacementAccessResponse>(
        `planning/work-orders/${encodeURIComponent(targetWoId)}/replacement-access`,
        { signal },
      );
      if (signal.aborted || woIdRef.current !== targetWoId || liveAccessCheckSeqRef.current !== checkSeq) return "error";
      const parsed = parseValidReplacementAccess(freshAccess);
      if (!parsed) {
        setLiveAccessState({ woId: targetWoId, status: "malformed" });
        return "error";
      }
      if (parsed.can_read !== true) {
        handleConfirmedReadDenial(targetWoId);
        return "denied";
      }
      canReadReplacementsRef.current = true;
      canCreateRef.current = parsed.can_request === true;
      setLiveAccessState({ woId: targetWoId, status: "allowed", access: parsed });
      return "allowed";
    } catch (error) {
      if (signal.aborted || woIdRef.current !== targetWoId || liveAccessCheckSeqRef.current !== checkSeq) return "error";
      if (error instanceof CommandError && isScopeDenialStatus(error.status)) {
        handleConfirmedReadDenial(targetWoId);
        return "denied";
      }
      setLiveAccessState({ woId: targetWoId, status: "error" });
      return "error";
    }
  }

  async function verifyLiveCreateAccess(targetWoId: string, signal: AbortSignal): Promise<"allowed" | "denied" | "error"> {
    if (serverAccessMode === "legacy_0056") return canCreateRef.current ? "allowed" : "denied";
    if (woIdRef.current !== targetWoId) return "denied";
    const checkSeq = ++liveAccessCheckSeqRef.current;
    canReadReplacementsRef.current = false;
    canCreateRef.current = false;
    setLiveAccessState({ woId: targetWoId, status: "checking" });
    try {
      const freshAccess = await request<ReplacementAccessResponse>(
        `planning/work-orders/${encodeURIComponent(targetWoId)}/replacement-access`,
        { signal },
      );
      if (signal.aborted || woIdRef.current !== targetWoId || liveAccessCheckSeqRef.current !== checkSeq) return "error";
      const parsed = parseValidReplacementAccess(freshAccess);
      if (!parsed) {
        setLiveAccessState({ woId: targetWoId, status: "malformed" });
        return "error";
      }
      if (parsed.can_read !== true) {
        handleConfirmedReadDenial(targetWoId);
        return "denied";
      }
      canReadReplacementsRef.current = true;
      canCreateRef.current = parsed.can_request === true;
      setLiveAccessState({ woId: targetWoId, status: "allowed", access: parsed });
      if (parsed.can_request !== true) {
        return "denied";
      }
      return "allowed";
    } catch (error) {
      if (signal.aborted || woIdRef.current !== targetWoId || liveAccessCheckSeqRef.current !== checkSeq) return "error";
      if (error instanceof CommandError && isScopeDenialStatus(error.status)) {
        handleConfirmedReadDenial(targetWoId);
        return "denied";
      }
      setLiveAccessState({ woId: targetWoId, status: "error" });
      return "error";
    }
  }

  function openRequestConfirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate || !chosenUnit) {
      setRequestError({ field: "unit", message: "Pilih unit meter asal terlebih dahulu." });
      document.getElementById(`${id}-unit-select`)?.focus();
      return;
    }
    const trimmed = requestReason.trim();
    if (!trimmed) {
      setRequestError({ field: "reason", message: "Isi alasan penggantian meter rusak." });
      document.getElementById(`${id}-request-reason`)?.focus();
      return;
    }
    submitSessionRef.current += 1;
    activeSubmitAttemptKeyRef.current = null;
    submitInFlightAbortRef.current?.abort();
    submitInFlightAbortRef.current = null;
    setRequestError(null);
    setSubmitErr("");
    setSubmitLocked(false);
    setSubmitRecovery(null);
    setSubmitActorChecking(false);
    setSubmitResending(false);
    setSubmitModal({ unit: chosenUnit, reason: trimmed });
  }

  function closeSubmitModal() {
    if (submitCmd.busy || (canReadReplacements && submitBusy)) return;
    submitSessionRef.current += 1;
    activeSubmitAttemptKeyRef.current = null;
    submitInFlightAbortRef.current?.abort();
    submitInFlightAbortRef.current = null;
    setSubmitModal(null);
    setSubmitRecovery(null);
    setSubmitActorChecking(false);
    setSubmitResending(false);
    if (activeLiveAccess?.status === "checking") {
      refreshAccessAndList();
    }
  }

  function isCurrentSubmitContext(sessionId: number, attemptKey: string | null): boolean {
    return submitSessionRef.current === sessionId && activeSubmitAttemptKeyRef.current === attemptKey;
  }

  function startSubmitReadController(): AbortController {
    submitInFlightAbortRef.current?.abort();
    const controller = new AbortController();
    submitInFlightAbortRef.current = controller;
    return controller;
  }

  function submissionReadbackPath(attempt: SubmitAttempt): string {
    return `planning/work-orders/${encodeURIComponent(attempt.orderId)}/replacements/by-submission/${encodeURIComponent(attempt.idempotencyKey)}`;
  }

  function applyProvenSubmitResult(matched: MeterReplacement, sessionId: number, attemptKey: string) {
    if (!isCurrentSubmitContext(sessionId, attemptKey)) return;
    setSubmitRecovery({ phase: "resolved", serverItem: matched });
    setSubmitErr("");
    setRequestReason("");
    setSelectedId(matched.id);
    setNotice(
      matched.status === "Approved" && matched.new_barcode
        ? t("Penggantian disetujui: unit baru {barcode} / {serial} diterbitkan untuk mengganti {oldBarcode}.", {
            barcode: matched.new_barcode,
            serial: matched.new_serial ?? "—",
            oldBarcode: matched.source_barcode,
          })
        : matched.status === "Rejected"
          ? t("Permohonan penggantian untuk {barcode} ditolak tanpa menerbitkan nomor baru.", {
              barcode: matched.source_barcode,
            })
          : t("Permohonan penggantian untuk {barcode} tercatat (Menunggu keputusan pemberi keputusan lain).", {
              barcode: matched.source_barcode,
            }),
    );
    listQuery.refresh();
    detailQuery.refresh();
    unitsLookup.refresh();
    notifyInboxRefresh();
    onChanged?.();
    window.requestAnimationFrame(() => {
      if (isCurrentSubmitContext(sessionId, attemptKey)) submitCancelRef.current?.focus();
    });
  }

  async function executeSubmitAttempt(attempt: SubmitAttempt, isResend: boolean, sessionId: number) {
    if (submitCmd.busy) return;
    if (
      !isCurrentSubmitContext(sessionId, attempt.idempotencyKey) ||
      woIdRef.current !== attempt.orderId ||
      !canCreateRef.current ||
      !canReadReplacementsRef.current
    ) {
      if (isResend && submitSessionRef.current === sessionId) setSubmitResending(false);
      return;
    }
    if (isResend && !isValidSubmitResendProof(submitRecoveryRef.current, sessionId, attempt.orderId)) {
      if (submitSessionRef.current === sessionId) setSubmitResending(false);
      return;
    }
    setSubmitErr("");
    if (isResend) setSubmitResending(true);
    try {
      const created = await submitCmd.run<MeterReplacement>(
        attempt.urlPath,
        attempt.payload,
        "POST",
        attempt.idempotencyKey,
      );
      if (!isCurrentSubmitContext(sessionId, attempt.idempotencyKey)) return;
      if (isResend) {
        // Explicit replay POST returns the initial receipt; verify live read access BEFORE GET by-submission.
        const controller = startSubmitReadController();
        try {
          const postReplayReadStatus = await verifyLiveReadAccess(attempt.orderId, controller.signal);
          if (
            !isCurrentSubmitContext(sessionId, attempt.idempotencyKey) ||
            controller.signal.aborted ||
            woIdRef.current !== attempt.orderId
          ) {
            return;
          }
          if (postReplayReadStatus === "denied") {
            return;
          }
          if (postReplayReadStatus !== "allowed") {
            setSubmitRecovery({
              phase: "uncertain",
              attempt,
              message: "Hasil belum diketahui: server mengembalikan status setelah kirim ulang tidak dapat dibuktikan. Baca ulang untuk memastikan status terkini.",
              reading: false,
              readError: "",
            });
            return;
          }
          if (serverAccessMode !== "legacy_0056" && !canCreateRef.current) {
            setSubmitRecovery({
              phase: "uncertain",
              attempt,
              message: "Hasil belum diketahui: sesi atau izin tidak memenuhi syarat untuk membaca status pengajuan.",
              reading: false,
              readError: "",
            });
            listQuery.refresh();
            unitsLookup.refresh();
            return;
          }
          const fresh = await request<MeterReplacement>(submissionReadbackPath(attempt), { signal: controller.signal });
          if (
            !isCurrentSubmitContext(sessionId, attempt.idempotencyKey) ||
            controller.signal.aborted ||
            !canReadReplacementsRef.current ||
            woIdRef.current !== attempt.orderId
          ) {
            return;
          }
          if (isProvenSubmitMatch(fresh, attempt)) {
            applyProvenSubmitResult(fresh, sessionId, attempt.idempotencyKey);
            return;
          }
        } catch (readErr) {
          if (!isCurrentSubmitContext(sessionId, attempt.idempotencyKey) || controller.signal.aborted) return;
          if (readErr instanceof CommandError && readErr.status === 403) {
            refreshAccessAndList();
            setSubmitRecovery({
              phase: "uncertain",
              attempt,
              message: "Hasil belum diketahui: sesi atau izin tidak memenuhi syarat untuk membaca status pengajuan.",
              reading: false,
              readError: "",
            });
            return;
          }
          // Fall through to fail-closed unknown state below.
        } finally {
          if (submitInFlightAbortRef.current === controller) submitInFlightAbortRef.current = null;
        }
        if (!isCurrentSubmitContext(sessionId, attempt.idempotencyKey)) return;
        setSubmitRecovery({
          phase: "uncertain",
          attempt,
          message: "Hasil belum diketahui: server mengembalikan status setelah kirim ulang tidak dapat dibuktikan. Baca ulang untuk memastikan status terkini.",
          reading: false,
          readError: "",
        });
        listQuery.refresh();
        unitsLookup.refresh();
        window.requestAnimationFrame(() => {
          if (isCurrentSubmitContext(sessionId, attempt.idempotencyKey)) submitReadbackRef.current?.focus();
        });
        return;
      }
      submitSessionRef.current += 1;
      activeSubmitAttemptKeyRef.current = null;
      setSubmitModal(null);
      setSubmitRecovery(null);
      setRequestReason("");
      setSelectedId(created.id);
      setNotice(
        t("Permohonan penggantian untuk {barcode} tercatat (Menunggu keputusan pemberi keputusan lain).", {
          barcode: created.source_barcode,
        }),
      );
      listQuery.refresh();
      unitsLookup.refresh();
      notifyInboxRefresh();
      onChanged?.();
    } catch (error) {
      if (!isCurrentSubmitContext(sessionId, attempt.idempotencyKey)) return;
      setSubmitLocked(true);
      if (isUncertainWriteError(error)) {
        setSubmitErr("");
        setSubmitRecovery({
          phase: "uncertain",
          attempt,
          message: error instanceof Error ? error.message : "Koneksi terputus. Coba lagi.",
          reading: false,
          readError: "",
        });
        window.requestAnimationFrame(() => {
          if (isCurrentSubmitContext(sessionId, attempt.idempotencyKey)) submitReadbackRef.current?.focus();
        });
        return;
      }
      if (!isResend) setSubmitRecovery(null);
      setSubmitErr(error instanceof Error ? error.message : "Layanan belum dapat memenuhi permintaan.");
      if (error instanceof CommandError && error.status === 409) {
        listQuery.refresh();
        unitsLookup.refresh();
        onChanged?.();
      }
    } finally {
      if (isResend && submitSessionRef.current === sessionId) setSubmitResending(false);
    }
  }

  async function confirmSubmitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!submitModal || submitBusy || submitLocked || submitRecovery) return;
    if (!canCreate || !canCreateRef.current) {
      setSubmitErr("Izin pengajuan penggantian pada site WO ini belum dapat dipastikan — pengajuan ditahan.");
      return;
    }
    const sessionId = submitSessionRef.current;
    const targetWoId = woId;
    let actorId = currentUserId;
    const controller = startSubmitReadController();
    setSubmitActorChecking(true);
    let liveAccessStatus: "allowed" | "denied" | "error" = "allowed";
    try {
      if (actorId === null) {
        try {
          const freshActor = await request<SessionActor>("session/actor", { signal: controller.signal });
          actorId = normalizeIdentity(freshActor?.user_id);
        } catch {
          actorId = null;
        }
      }
      if (submitSessionRef.current !== sessionId || woIdRef.current !== targetWoId || controller.signal.aborted) {
        return;
      }
      liveAccessStatus = await verifyLiveCreateAccess(targetWoId, controller.signal);
    } finally {
      if (submitInFlightAbortRef.current === controller) submitInFlightAbortRef.current = null;
      if (submitSessionRef.current === sessionId) setSubmitActorChecking(false);
    }
    if (submitSessionRef.current !== sessionId || woIdRef.current !== targetWoId) return;
    if (liveAccessStatus !== "allowed" || !canCreateRef.current) {
      setSubmitErr("Izin pengajuan penggantian pada site WO ini belum dapat dipastikan — pengajuan ditahan.");
      return;
    }
    const attempt: SubmitAttempt = {
      idempotencyKey: crypto.randomUUID(),
      actorUserId: actorId,
      orderId: targetWoId,
      urlPath: `planning/work-orders/${encodeURIComponent(targetWoId)}/replacements`,
      sourceUnitId: submitModal.unit.unit_id,
      sourceBarcode: submitModal.unit.barcode,
      payload: {
        source_unit_id: submitModal.unit.unit_id,
        reason: submitModal.reason,
      },
    };
    activeSubmitAttemptKeyRef.current = attempt.idempotencyKey;
    await executeSubmitAttempt(attempt, false, sessionId);
  }

  async function readbackSubmit() {
    if (!submitRecovery || submitRecovery.phase === "resolved" || submitBusy) return;
    if (!canReadReplacements || !canReadReplacementsRef.current) return;
    const { attempt } = submitRecovery;
    const sessionId = submitSessionRef.current;
    if (!isCurrentSubmitContext(sessionId, attempt.idempotencyKey) || woIdRef.current !== attempt.orderId) return;
    setSubmitErr("");
    setSubmitRecovery({
      phase: "uncertain",
      attempt,
      message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
      reading: true,
      readError: "",
    });
    const controller = startSubmitReadController();
    try {
      const readStatus = await verifyLiveReadAccess(attempt.orderId, controller.signal);
      if (
        !isCurrentSubmitContext(sessionId, attempt.idempotencyKey) ||
        controller.signal.aborted ||
        woIdRef.current !== attempt.orderId
      ) {
        return;
      }
      if (readStatus === "denied") {
        return;
      }
      if (readStatus !== "allowed") {
        setSubmitRecovery({
          phase: "uncertain",
          attempt,
          message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
          reading: false,
          readError: "Izin pengajuan penggantian pada site WO ini belum dapat dipastikan — pengajuan ditahan.",
        });
        return;
      }
      if (serverAccessMode !== "legacy_0056" && !canCreateRef.current) {
        setSubmitRecovery({
          phase: "uncertain",
          attempt,
          message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
          reading: false,
          readError: "Hasil belum diketahui: sesi atau izin tidak memenuhi syarat untuk membaca status pengajuan.",
        });
        return;
      }
      const matched = await request<MeterReplacement>(submissionReadbackPath(attempt), { signal: controller.signal });
      if (
        !isCurrentSubmitContext(sessionId, attempt.idempotencyKey) ||
        controller.signal.aborted ||
        !canReadReplacementsRef.current ||
        woIdRef.current !== attempt.orderId
      ) {
        return;
      }
      if (!isProvenSubmitMatch(matched, attempt)) {
        setSubmitRecovery({
          phase: "uncertain",
          attempt,
          message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
          reading: false,
          readError: "Hasil belum diketahui: data dari server tidak cocok dengan WO, unit, atau pemohon pengajuan asal.",
        });
        return;
      }
      applyProvenSubmitResult(matched, sessionId, attempt.idempotencyKey);
    } catch (error) {
      if (
        !isCurrentSubmitContext(sessionId, attempt.idempotencyKey) ||
        controller.signal.aborted ||
        !canReadReplacementsRef.current ||
        woIdRef.current !== attempt.orderId
      ) {
        return;
      }
      if (error instanceof CommandError && error.status === 404) {
        if (attempt.actorUserId === null) {
          setSubmitRecovery({
            phase: "uncertain",
            attempt,
            message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
            reading: false,
            readError: "Hasil belum diketahui: aktor sesi tidak terkonfirmasi sama dengan pengajuan asal — kirim ulang dibatalkan.",
          });
          return;
        }
        setSubmitRecovery({
          phase: "unproven",
          attempt,
          verifiedSessionId: sessionId,
          verifiedOrderId: attempt.orderId,
          verifiedKey: attempt.idempotencyKey,
          verifiedActorUserId: attempt.actorUserId,
          reading: false,
          readError: "",
        });
        return;
      }
      if (error instanceof CommandError && (error.status === 403 || error.status === 401)) {
        refreshAccessAndList();
        setSubmitRecovery({
          phase: "uncertain",
          attempt,
          message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
          reading: false,
          readError: "Hasil belum diketahui: sesi atau izin tidak memenuhi syarat untuk membaca status pengajuan.",
        });
        return;
      }
      const errMsg = error instanceof Error ? error.message : "Koneksi terputus. Coba lagi.";
      setSubmitRecovery({
        phase: "uncertain",
        attempt,
        message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
        reading: false,
        readError: errMsg,
      });
    } finally {
      if (submitInFlightAbortRef.current === controller) submitInFlightAbortRef.current = null;
    }
  }

  async function retryIdenticalSubmit() {
    if (!submitRecovery || submitRecovery.phase === "resolved" || submitBusy) return;
    const sessionId = submitSessionRef.current;
    if (
      !canReadReplacements ||
      !canReadReplacementsRef.current ||
      !canCreate ||
      !canCreateRef.current ||
      accessPending ||
      sessionPending ||
      !isValidSubmitResendProof(submitRecovery, sessionId, woIdRef.current)
    ) {
      setSubmitErr("Izin pengajuan penggantian pada site WO ini belum dapat dipastikan — pengajuan ditahan.");
      return;
    }
    const { attempt } = submitRecovery;
    if (!isCurrentSubmitContext(sessionId, attempt.idempotencyKey) || woIdRef.current !== attempt.orderId) return;
    setSubmitErr("");
    if (attempt.actorUserId === null) {
      setSubmitRecovery({
        phase: "uncertain",
        attempt,
        message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
        reading: false,
        readError: "Hasil belum diketahui: aktor sesi tidak terkonfirmasi sama dengan pengajuan asal — kirim ulang dibatalkan.",
      });
      return;
    }
    setSubmitResending(true);
    setSubmitActorChecking(true);
    let liveActorId: string | null = null;
    let liveAccessStatus: "allowed" | "denied" | "error" = "error";
    const controller = startSubmitReadController();
    try {
      const liveActor = await request<SessionActor>("session/actor", { signal: controller.signal });
      liveActorId = normalizeIdentity(liveActor?.user_id);
      if (
        !isCurrentSubmitContext(sessionId, attempt.idempotencyKey) ||
        controller.signal.aborted ||
        woIdRef.current !== attempt.orderId
      ) {
        return;
      }
      liveAccessStatus = await verifyLiveCreateAccess(attempt.orderId, controller.signal);
    } catch {
      if (submitInFlightAbortRef.current === controller) submitInFlightAbortRef.current = null;
      if (submitSessionRef.current === sessionId) {
        setSubmitActorChecking(false);
        setSubmitResending(false);
      }
      if (!isCurrentSubmitContext(sessionId, attempt.idempotencyKey)) return;
      setSubmitRecovery({
        phase: "uncertain",
        attempt,
        message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
        reading: false,
        readError: "Hasil belum diketahui: gagal memverifikasi aktor sesi sebelum kirim ulang.",
      });
      return;
    }
    if (submitInFlightAbortRef.current === controller) submitInFlightAbortRef.current = null;
    if (submitSessionRef.current === sessionId) setSubmitActorChecking(false);
    if (!isCurrentSubmitContext(sessionId, attempt.idempotencyKey) || woIdRef.current !== attempt.orderId) {
      if (submitSessionRef.current === sessionId) setSubmitResending(false);
      return;
    }
    if (liveActorId === null || liveActorId !== attempt.actorUserId) {
      setSubmitResending(false);
      setSubmitRecovery({
        phase: "uncertain",
        attempt,
        message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
        reading: false,
        readError: "Hasil belum diketahui: aktor sesi tidak terkonfirmasi sama dengan pengajuan asal — kirim ulang dibatalkan.",
      });
      return;
    }
    if (
      liveAccessStatus !== "allowed" ||
      !canReadReplacementsRef.current ||
      !canCreateRef.current ||
      !isValidSubmitResendProof(submitRecoveryRef.current, sessionId, woIdRef.current)
    ) {
      setSubmitResending(false);
      setSubmitErr("Izin pengajuan penggantian pada site WO ini belum dapat dipastikan — pengajuan ditahan.");
      return;
    }
    await executeSubmitAttempt(attempt, true, sessionId);
  }

  function openDecision(item: MeterReplacement, decision: "approve" | "reject") {
    if (!canReadReplacements || listPending || item.order_id !== woId) return;
    if (!canActOnReplacementDecision(item, canDecideRow(item), currentUserId, actorUnavailable)) return;
    decisionSessionRef.current += 1;
    setDecisionModal({ item, decision });
    setDecisionReason("");
    setDecisionErr("");
    setDecisionLocked(false);
    setDecisionRecovery(null);
  }

  function closeDecisionModal() {
    if (decisionCmd.busy || (canReadReplacements && decisionBusy)) return;
    decisionSessionRef.current += 1;
    decisionInFlightAbortRef.current?.abort();
    decisionInFlightAbortRef.current = null;
    setDecisionModal(null);
    setDecisionRecovery(null);
    setDecisionResending(false);
    if (activeLiveAccess?.status === "checking") {
      refreshAccessAndList();
    }
  }

  function applyResolvedDecisionResult(fresh: MeterReplacement, sessionId: number) {
    if (decisionSessionRef.current !== sessionId) return;
    setDecisionRecovery({ phase: "resolved", serverItem: fresh });
    setSelectedId(fresh.id);
    if (fresh.status === "Approved" && fresh.new_barcode) {
      setNotice(
        t("Penggantian disetujui: unit baru {barcode} / {serial} diterbitkan untuk mengganti {oldBarcode}.", {
          barcode: fresh.new_barcode,
          serial: fresh.new_serial ?? "—",
          oldBarcode: fresh.source_barcode,
        }),
      );
    } else if (fresh.status === "Rejected") {
      setNotice(
        t("Permohonan penggantian untuk {barcode} ditolak tanpa menerbitkan nomor baru.", {
          barcode: fresh.source_barcode,
        }),
      );
    }
    listQuery.refresh();
    detailQuery.refresh();
    unitsLookup.refresh();
    onChanged?.();
    window.requestAnimationFrame(() => decisionCancelRef.current?.focus());
  }

  async function executeDecisionAttempt(
    attempt: DecisionAttempt,
    sessionId: number,
    isResend = false,
    verifiedLiveActorId?: string | null,
    verifiedLiveItem?: MeterReplacement | null,
  ) {
    if (decisionCmd.busy) return;
    if (decisionSessionRef.current !== sessionId || attempt.orderId !== woIdRef.current) return;
    if (isResend) {
      const effectiveActorId = verifiedLiveActorId ?? currentUserIdRef.current;
      const liveItemValid = Boolean(
        verifiedLiveItem &&
          isValidDecisionReadbackItem(verifiedLiveItem, attempt) &&
          verifiedLiveItem.status === "Pending" &&
          verifiedLiveItem.version === attempt.payload.version &&
          (serverAccessMode === "legacy_0056" ? can("planning.release") : verifiedLiveItem.can_decide === true),
      );
      const liveRow = rowsRef.current.find((r) => r.id === attempt.requestId && r.order_id === attempt.orderId);
      const liveRowConsistent =
        !liveRow ||
        (liveRow.status === "Pending" &&
          liveRow.version === attempt.payload.version &&
          (serverAccessMode === "legacy_0056" || typeof liveRow.can_decide !== "boolean" || liveRow.can_decide === true));
      if (
        !canReadReplacementsRef.current ||
        listPendingRef.current ||
        !liveItemValid ||
        !liveRowConsistent ||
        !isValidDecisionResendProof(decisionRecoveryRef.current, sessionId, attempt.orderId, effectiveActorId)
      ) {
        setDecisionErr("Izin keputusan penggantian pada site WO ini belum dapat dipastikan — aksi keputusan ditahan.");
        return;
      }
    } else if (!canReadReplacementsRef.current || listPendingRef.current || !liveDecisionRowEligibleRef.current) {
      setDecisionErr(
        !canReadReplacementsRef.current || listPendingRef.current
          ? "Izin keputusan penggantian pada site WO ini belum dapat dipastikan — aksi keputusan ditahan."
          : decisionModal
            ? decisionBlockedMessage(decisionModal.item, currentUserIdRef.current)
            : "Izin keputusan penggantian pada site WO ini belum dapat dipastikan — aksi keputusan ditahan.",
      );
      return;
    }
    setDecisionErr("");
    try {
      const decided = await decisionCmd.run<MeterReplacement>(
        `planning/work-orders/${encodeURIComponent(attempt.orderId)}/replacements/${encodeURIComponent(attempt.requestId)}/decision`,
        attempt.payload,
        "POST",
        attempt.idempotencyKey,
      );
      if (decisionSessionRef.current !== sessionId) return;
      decisionSessionRef.current += 1;
      setDecisionModal(null);
      setDecisionRecovery(null);
      setDecisionReason("");
      setSelectedId(decided.id);
      setNotice(
        decided.status === "Approved" && decided.new_barcode
          ? t("Penggantian disetujui: unit baru {barcode} / {serial} diterbitkan untuk mengganti {oldBarcode}.", {
              barcode: decided.new_barcode,
              serial: decided.new_serial ?? "—",
              oldBarcode: decided.source_barcode,
            })
          : t("Permohonan penggantian untuk {barcode} ditolak tanpa menerbitkan nomor baru.", {
              barcode: decided.source_barcode,
            }),
      );
      listQuery.refresh();
      detailQuery.refresh();
      unitsLookup.refresh();
      onChanged?.();
    } catch (error) {
      if (decisionSessionRef.current !== sessionId) return;
      setDecisionLocked(true);
      if (isUncertainWriteError(error)) {
        setDecisionErr("");
        setDecisionRecovery({
          phase: "uncertain",
          attempt,
          message: error instanceof Error ? error.message : "Koneksi terputus. Coba lagi.",
          reading: false,
          readError: "",
        });
        window.requestAnimationFrame(() => decisionReadbackRef.current?.focus());
        return;
      }
      setDecisionRecovery(null);
      setDecisionErr(error instanceof Error ? error.message : "Layanan belum dapat memenuhi permintaan.");
      if (error instanceof CommandError && [403, 404, 409].includes(error.status)) {
        refreshAccessAndList();
        detailQuery.refresh();
        unitsLookup.refresh();
        onChanged?.();
      }
    }
  }

  async function confirmDecision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!decisionModal || decisionBusy || decisionLocked || decisionRecovery) return;
    if (!canConfirmCurrentDecision || currentUserId === null) {
      setDecisionErr(
        !canReadReplacements || listPending
          ? "Izin keputusan penggantian pada site WO ini belum dapat dipastikan — aksi keputusan ditahan."
          : decisionBlockedMessage(decisionModal.item, currentUserId),
      );
      return;
    }
    const trimmed = decisionReason.trim();
    if (!trimmed) {
      setDecisionErr("Isi alasan keputusan persetujuan atau penolakan.");
      document.getElementById(`${id}-decision-reason`)?.focus();
      return;
    }
    const sessionId = decisionSessionRef.current;
    const attempt: DecisionAttempt = {
      idempotencyKey: crypto.randomUUID(),
      actorUserId: currentUserId,
      orderId: woId,
      requestId: decisionModal.item.id,
      payload: {
        decision: decisionModal.decision,
        version: decisionModal.item.version,
        reason: trimmed,
      },
    };
    await executeDecisionAttempt(attempt, sessionId, false);
  }

  async function readbackDecision() {
    if (!decisionRecovery || decisionRecovery.phase === "resolved" || decisionBusy) return;
    if (!canReadReplacements || !canReadReplacementsRef.current) return;
    const sessionId = decisionSessionRef.current;
    const { attempt } = decisionRecovery;
    if (attempt.orderId !== woIdRef.current) return;
    setDecisionErr("");
    setDecisionRecovery({
      phase: "uncertain",
      attempt,
      message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
      reading: true,
      readError: "",
    });
    const controller = startDecisionReadController();
    try {
      const readStatus = await verifyLiveReadAccess(attempt.orderId, controller.signal);
      if (decisionSessionRef.current !== sessionId || controller.signal.aborted || woIdRef.current !== attempt.orderId) {
        return;
      }
      if (readStatus === "denied") {
        return;
      }
      if (readStatus !== "allowed") {
        setDecisionRecovery({
          phase: "uncertain",
          attempt,
          message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
          reading: false,
          readError: "Izin keputusan penggantian pada site WO ini belum dapat dipastikan — aksi keputusan ditahan.",
        });
        return;
      }
      const fresh = await request<MeterReplacement>(
        `planning/work-orders/${encodeURIComponent(attempt.orderId)}/replacements/${encodeURIComponent(attempt.requestId)}`,
        { signal: controller.signal },
      );
      if (
        decisionSessionRef.current !== sessionId ||
        controller.signal.aborted ||
        !canReadReplacementsRef.current ||
        woIdRef.current !== attempt.orderId
      ) {
        return;
      }
      if (!isValidDecisionReadbackItem(fresh, attempt)) {
        setDecisionRecovery({
          phase: "uncertain",
          attempt,
          message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
          reading: false,
          readError: "Data dari server tidak cocok dengan WO atau permohonan yang sedang ditinjau.",
        });
        return;
      }
      const requesterId = normalizeIdentity(fresh.requested_by);
      if (fresh.status !== "Pending" || fresh.version !== attempt.payload.version) {
        applyResolvedDecisionResult(fresh, sessionId);
        return;
      }
      listQuery.refresh();
      detailQuery.refresh();
      if (serverAccessMode !== "legacy_0056" && typeof fresh.can_decide !== "boolean") {
        setDecisionRecovery({
          phase: "uncertain",
          attempt,
          message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
          reading: false,
          readError: "Data dari server tidak cocok dengan WO atau permohonan yang sedang ditinjau.",
        });
        return;
      }
      const freshCanDecide = serverAccessMode === "legacy_0056" ? can("planning.release") : fresh.can_decide === true;
      const actorId = currentUserIdRef.current;
      if (!freshCanDecide || actorId === null || actorId !== attempt.actorUserId || actorId === requesterId) {
        setDecisionRecovery({
          phase: "uncertain",
          attempt,
          message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
          reading: false,
          readError: !freshCanDecide
            ? "Izin keputusan penggantian pada site WO ini belum dapat dipastikan — aksi keputusan ditahan."
            : decisionBlockedMessage(fresh, actorId),
        });
        return;
      }
      setDecisionRecovery({
        phase: "still_pending",
        attempt,
        serverItem: fresh,
        verifiedSessionId: sessionId,
        verifiedOrderId: attempt.orderId,
        verifiedRequestId: attempt.requestId,
        verifiedVersion: fresh.version,
        verifiedKey: attempt.idempotencyKey,
        verifiedCanDecide: true,
        verifiedActorUserId: actorId,
        reading: false,
        readError: "",
      });
    } catch (error) {
      if (
        decisionSessionRef.current !== sessionId ||
        controller.signal.aborted ||
        !canReadReplacementsRef.current ||
        woIdRef.current !== attempt.orderId
      ) {
        return;
      }
      if (error instanceof CommandError && isScopeDenialStatus(error.status)) {
        handleConfirmedReadDenial(attempt.orderId);
        return;
      }
      const errMsg = error instanceof Error ? error.message : "Koneksi terputus. Coba lagi.";
      setDecisionRecovery({
        phase: "uncertain",
        attempt,
        message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
        reading: false,
        readError: errMsg,
      });
    } finally {
      if (decisionInFlightAbortRef.current === controller) decisionInFlightAbortRef.current = null;
    }
  }

  async function retryIdenticalDecision() {
    if (!decisionRecovery || decisionRecovery.phase !== "still_pending" || decisionBusy) return;
    const sessionId = decisionSessionRef.current;
    if (
      !canReadReplacements ||
      !canReadReplacementsRef.current ||
      !canConfirmCurrentDecision ||
      listPending ||
      accessPending ||
      sessionPending ||
      !isValidDecisionResendProof(decisionRecovery, sessionId, woIdRef.current, currentUserIdRef.current)
    ) {
      setDecisionErr("Izin keputusan penggantian pada site WO ini belum dapat dipastikan — aksi keputusan ditahan.");
      return;
    }
    const proof = decisionRecovery;
    const { attempt } = proof;
    if (attempt.orderId !== woIdRef.current) return;
    setDecisionErr("");
    setDecisionResending(true);
    let liveActorId: string | null = null;
    let liveReadStatus: "allowed" | "denied" | "error" = "error";
    let freshBeforeSend: MeterReplacement | null = null;
    const controller = startDecisionReadController();
    try {
      const liveActor = await request<SessionActor>("session/actor", { signal: controller.signal });
      liveActorId = normalizeIdentity(liveActor?.user_id);
      if (
        decisionSessionRef.current !== sessionId ||
        controller.signal.aborted ||
        woIdRef.current !== attempt.orderId
      ) {
        return;
      }
      const requesterId = normalizeIdentity(proof.serverItem.requested_by);
      if (
        liveActorId === null ||
        liveActorId !== attempt.actorUserId ||
        liveActorId !== proof.verifiedActorUserId ||
        liveActorId === requesterId
      ) {
        if (decisionInFlightAbortRef.current === controller) decisionInFlightAbortRef.current = null;
        if (decisionSessionRef.current === sessionId) setDecisionResending(false);
        setDecisionRecovery({
          phase: "uncertain",
          attempt,
          message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
          reading: false,
          readError: decisionBlockedMessage(proof.serverItem, liveActorId),
        });
        return;
      }
      liveReadStatus = await verifyLiveReadAccess(attempt.orderId, controller.signal);
      if (
        decisionSessionRef.current !== sessionId ||
        controller.signal.aborted ||
        woIdRef.current !== attempt.orderId
      ) {
        return;
      }
      if (liveReadStatus !== "allowed") {
        if (decisionInFlightAbortRef.current === controller) decisionInFlightAbortRef.current = null;
        if (decisionSessionRef.current === sessionId) setDecisionResending(false);
        if (liveReadStatus !== "denied") {
          setDecisionErr("Izin keputusan penggantian pada site WO ini belum dapat dipastikan — aksi keputusan ditahan.");
        }
        return;
      }
      // Re-verify live request status, version, and active can_decide right before replay POST.
      freshBeforeSend = await request<MeterReplacement>(
        `planning/work-orders/${encodeURIComponent(attempt.orderId)}/replacements/${encodeURIComponent(attempt.requestId)}`,
        { signal: controller.signal },
      );
    } catch (error) {
      if (decisionInFlightAbortRef.current === controller) decisionInFlightAbortRef.current = null;
      if (decisionSessionRef.current === sessionId) setDecisionResending(false);
      if (decisionSessionRef.current !== sessionId || controller.signal.aborted) return;
      if (error instanceof CommandError && isScopeDenialStatus(error.status)) {
        handleConfirmedReadDenial(attempt.orderId);
        return;
      }
      setDecisionRecovery({
        phase: "uncertain",
        attempt,
        message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
        reading: false,
        readError: "Hasil belum diketahui: gagal memverifikasi aktor sesi sebelum kirim ulang.",
      });
      return;
    }
    if (decisionInFlightAbortRef.current === controller) decisionInFlightAbortRef.current = null;
    if (decisionSessionRef.current !== sessionId || woIdRef.current !== attempt.orderId) {
      if (decisionSessionRef.current === sessionId) setDecisionResending(false);
      return;
    }
    if (!isValidDecisionReadbackItem(freshBeforeSend, attempt)) {
      setDecisionResending(false);
      setDecisionRecovery({
        phase: "uncertain",
        attempt,
        message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
        reading: false,
        readError: "Data dari server tidak cocok dengan WO atau permohonan yang sedang ditinjau.",
      });
      return;
    }
    if (freshBeforeSend.status !== "Pending" || freshBeforeSend.version !== attempt.payload.version) {
      setDecisionResending(false);
      applyResolvedDecisionResult(freshBeforeSend, sessionId);
      return;
    }
    const freshCanDecide =
      serverAccessMode === "legacy_0056"
        ? can("planning.release")
        : typeof freshBeforeSend.can_decide === "boolean" && freshBeforeSend.can_decide === true;
    const freshRequesterId = normalizeIdentity(freshBeforeSend.requested_by);
    if (!freshCanDecide || freshRequesterId === null || liveActorId === freshRequesterId) {
      setDecisionResending(false);
      setDecisionRecovery({
        phase: "uncertain",
        attempt,
        message: "Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.",
        reading: false,
        readError: !freshCanDecide
          ? "Izin keputusan penggantian pada site WO ini belum dapat dipastikan — aksi keputusan ditahan."
          : decisionBlockedMessage(freshBeforeSend, liveActorId),
      });
      listQuery.refresh();
      detailQuery.refresh();
      return;
    }
    if (
      !canReadReplacementsRef.current ||
      listPendingRef.current ||
      !isValidDecisionResendProof(decisionRecoveryRef.current, sessionId, woIdRef.current, liveActorId)
    ) {
      setDecisionResending(false);
      setDecisionErr("Izin keputusan penggantian pada site WO ini belum dapat dipastikan — aksi keputusan ditahan.");
      return;
    }
    try {
      await executeDecisionAttempt(attempt, sessionId, true, liveActorId, freshBeforeSend);
    } finally {
      if (decisionSessionRef.current === sessionId) setDecisionResending(false);
    }
  }

  const total = listQuery.data?.total ?? 0;
  const activeDetail =
    canReadReplacements && !detailQuery.refreshing && detailQuery.data?.id === selectedId && detailQuery.data?.order_id === woId
      ? detailQuery.data
      : canReadReplacements && !listPending
        ? rows.find((r) => r.id === selectedId && r.order_id === woId)
        : undefined;

  const showCountBadge = canReadReplacements && !listPending && listQuery.data !== undefined;
  const replacementAccessAttr =
    woAccessState === "read_denied"
      ? "wo-read-only"
      : woAccessState === "checking"
        ? "checking"
        : woAccessState === "error" || woAccessState === "malformed"
          ? "transient-error"
          : "allowed";

  return (
    <section
      className="wo-draft-allocate wo-replacements-panel"
      aria-labelledby={`${id}-title`}
      data-testid="wo-replacements-panel"
      data-replacement-access={replacementAccessAttr}
      data-server-access-mode={serverAccessMode}
    >
      <div className="wo-units-head">
        <h3 id={`${id}-title`}>{t("Penggantian meter rusak (resmi 0056)")}</h3>
        {showCountBadge && (
          <span className="wo-draft-badge" data-testid="wo-replacements-count">
            {t("{count} permohonan", { count: number(total) })}
          </span>
        )}
      </div>

      {woReadOnlyDenied ? (
        <p className="meta" role="status" data-testid="replacement-read-only-notice">
          {t("Riwayat dan tindakan penggantian meter tidak tersedia untuk peran baca WO pada site ini.")}
        </p>
      ) : (
        <>
          <p className="wo-draft-info">
            {t("Alur resmi server untuk mengajukan satu barcode baru dan satu serial baru pada WO yang sama bagi unit rusak berstatus Scrapped dengan disposisi Scrap resmi. Terpisah dari Supplement lokal dan penelusuran baca-saja; pemohon tidak dapat memutuskan permohonannya sendiri.")}
          </p>

          {!woActive && (
            <p className="meta" role="status">
              {t("Pengajuan dan keputusan penggantian hanya tersedia saat WO berstatus Dirilis atau Dalam Produksi.")}
            </p>
          )}

          {notice && (
            <p className="notice" role="status">
              {notice}
            </p>
          )}

          {canCreate ? (
        <form className="wo-replacement-form" onSubmit={openRequestConfirm} noValidate>
          <fieldset className="form-section">
            <legend>{t("Ajukan penggantian meter rusak")}</legend>
            <div className="wo-draft-fields">
              <div className="wo-field">
                <label htmlFor={`${id}-unit-q`}>{t("Cari meter asal (barcode atau serial)")}</label>
                <div className="wo-replacement-search-row">
                  <input
                    id={`${id}-unit-q`}
                    type="search"
                    value={unitSearchInput}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={t("Sebagian barcode atau serial (seluruh WO)")}
                    onChange={(e) => setUnitSearchInput(e.target.value)}
                  />
                  <button
                    type="button"
                    className="secondary"
                    disabled={unitsLookup.refreshing}
                    onClick={() => {
                      const trimmed = unitSearchInput.trim();
                      if (trimmed !== unitSearch) setUnitSearch(trimmed);
                      else unitsLookup.refresh();
                    }}
                  >
                    {t("Cari")}
                  </button>
                </div>
              </div>
              <div className="wo-field">
                <label htmlFor={`${id}-unit-select`}>{t("Pilih meter asal")} *</label>
                <select
                  id={`${id}-unit-select`}
                  className="themed-picker"
                  value={effectiveSourceId}
                  disabled={unitsLookup.refreshing || candidates.length === 0}
                  aria-invalid={requestError?.field === "unit" || undefined}
                  aria-describedby={requestError?.field === "unit" ? `${id}-req-err` : undefined}
                  onChange={(e) => {
                    setSourceUnitId(e.target.value);
                    if (requestError?.field === "unit") setRequestError(null);
                  }}
                >
                  {candidates.length === 0 && <option value="">{t("Tidak ada unit ditemukan")}</option>}
                  {candidates.map((u) => (
                    <option key={u.unit_id} value={u.unit_id}>
                      {u.barcode} · {u.serial ?? t("Tidak ada serial")} · {t(statusLabel(u.unit_status))}
                    </option>
                  ))}
                </select>
              </div>
              {chosenUnit && (
                <div className="wo-field pm-span wo-replacement-unit-card">
                  <dl className="wo-draft-legacy-dl">
                    <div><dt>{t("Barcode")}</dt><dd><code>{chosenUnit.barcode}</code></dd></div>
                    <div><dt>{t("Serial")}</dt><dd>{chosenUnit.serial ? <code>{chosenUnit.serial}</code> : t("Tidak ada serial")}</dd></div>
                    <div><dt>{t("Status unit")}</dt><dd>{t(statusLabel(chosenUnit.unit_status))}</dd></div>
                  </dl>
                  {chosenUnit.unit_status !== "Scrapped" && (
                    <small className="meta">
                      {t("Unit ini belum berstatus Scrapped; satu NG saja atau label rusak tanpa disposisi Scrap resmi akan ditolak server.")}
                    </small>
                  )}
                </div>
              )}
              <div className="wo-field pm-span">
                <label htmlFor={`${id}-request-reason`}>{t("Alasan penggantian")} *</label>
                <textarea
                  id={`${id}-request-reason`}
                  maxLength={500}
                  value={requestReason}
                  aria-invalid={requestError?.field === "reason" || undefined}
                  aria-describedby={requestError?.field === "reason" ? `${id}-req-err` : undefined}
                  onChange={(e) => {
                    setRequestReason(e.target.value);
                    if (requestError?.field === "reason") setRequestError(null);
                  }}
                />
              </div>
            </div>
            {unitsLookup.error && (
              <p className="alert" role="alert">
                {t(unitsLookup.error)}{" "}
                <button type="button" className="secondary" onClick={unitsLookup.refresh}>{t("Coba lagi")}</button>
              </p>
            )}
            {requestError && (
              <p id={`${id}-req-err`} className="alert" role="alert">
                {t(requestError.message)}
              </p>
            )}
            <div className="wo-draft-links">
              <button type="submit" className="primary" disabled={!effectiveSourceId || submitCmd.busy}>
                {t("Ajukan penggantian")}
              </button>
            </div>
          </fieldset>
        </form>
      ) : requestAccessState === "checking" ? (
        <p className="meta" role="status" data-request-access="pending" data-server-access-mode={serverAccessMode}>
          {t("Memeriksa izin pengajuan penggantian untuk site WO ini…")}
        </p>
      ) : requestAccessState === "error" || requestAccessState === "missing" ? (
        <div className="alert" role="alert" data-request-access={requestAccessState} data-server-access-mode={serverAccessMode}>
          <span>
            {serverAccessMode === "error"
              ? t("Kemampuan izin per-site server belum dapat dipastikan — aksi pengajuan dan keputusan ditahan.")
              : requestAccessState === "missing"
                ? t("Respons izin pengajuan dari server tidak lengkap — pengajuan ditahan.")
                : t("Izin pengajuan penggantian pada site WO ini belum dapat dipastikan — pengajuan ditahan.")}
            {listQuery.error && bothAccessEndpointsUnimplemented && serverAccessMode === "error"
              ? ` (${t(listQuery.error)})`
              : accessQuery.error
                ? ` (${t(accessQuery.error)})`
                : sessionQuery.error && serverAccessMode === "error"
                  ? ` (${t(sessionQuery.error)})`
                  : ""}
          </span>{" "}
          <button
            type="button"
            className="secondary"
            disabled={accessQuery.refreshing || sessionQuery.refreshing || listQuery.refreshing}
            onClick={refreshAccessAndList}
          >
            {t("Coba lagi")}
          </button>
        </div>
      ) : (
        <p className="meta" role="status" data-request-access="denied" data-server-access-mode={serverAccessMode}>
          {t(
            serverAccessMode === "legacy_0056"
              ? "Izin planning.create diperlukan untuk mengajukan penggantian meter."
              : "Izin pengajuan penggantian pada site WO ini belum aktif untuk akun Anda.",
          )}
        </p>
      )}

      <div className="wo-units-head">
        <h4>{t("Riwayat permohonan penggantian")}</h4>
        <button
          type="button"
          className="secondary"
          disabled={!canReadReplacements || listQuery.refreshing || accessQuery.refreshing}
          onClick={() => {
            refreshAccessAndList();
            if (selectedId && canReadReplacements) detailQuery.refresh();
          }}
        >
          {t("Muat ulang riwayat")}
        </button>
      </div>

      {woAccessState === "checking" ? (
        <LoadStatus label="Memuat riwayat penggantian meter…" />
      ) : !canReadReplacements ? (
        <p className="alert" role="alert" data-testid="replacement-history-error">
          {t(
            woAccessState === "malformed"
              ? "Respons izin pengajuan dari server tidak lengkap — pengajuan ditahan."
              : "Izin keputusan penggantian pada site WO ini belum dapat dipastikan — aksi keputusan ditahan.",
          )}{" "}
          <button
            type="button"
            className="secondary"
            disabled={accessQuery.refreshing || sessionQuery.refreshing || listQuery.refreshing}
            onClick={refreshAccessAndList}
          >
            {t("Coba lagi")}
          </button>
        </p>
      ) : listQuery.error ? (
        <p className="alert" role="alert" data-testid="replacement-history-error">
          {t(listQuery.error)}{" "}
          <button
            type="button"
            className="secondary"
            onClick={() => {
              if (sessionQuery.error) sessionQuery.refresh();
              if (accessQuery.error) accessQuery.refresh();
              listQuery.refresh();
            }}
          >
            {t("Coba lagi")}
          </button>
        </p>
      ) : listPending || !listQuery.data ? (
        <LoadStatus label="Memuat riwayat penggantian meter…" />
      ) : rows.length === 0 ? (
        <p className="pm-empty" role="status">
          {t("Belum ada permohonan penggantian meter pada WO ini.")}
        </p>
      ) : (
        <div className="wo-units-scroll" tabIndex={0} role="region" aria-labelledby={`${id}-hist-cap`}>
          <table className="wo-units-table">
            <caption id={`${id}-hist-cap`} className="sr-only">
              {t("Riwayat permohonan penggantian meter WO {wo}", { wo: orderNo })}
            </caption>
            <thead>
              <tr>
                <th scope="col">{t("Unit asal")}</th>
                <th scope="col">{t("Status")}</th>
                <th scope="col">{t("Kerusakan & alasan")}</th>
                <th scope="col">{t("Nomor pengganti")}</th>
                <th scope="col">{t("Tindakan")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => {
                const meta = replacementStatusMeta(item.status);
                return (
                  <tr key={item.id} data-replacement-id={item.id} data-replacement-status={item.status}>
                    <th scope="row">
                      <code>{item.source_barcode}</code>
                      <div><small>{item.source_serial ? <code>{item.source_serial}</code> : t("Tidak ada serial")} · {t(statusLabel(item.source_status))}</small></div>
                    </th>
                    <td>
                      <span className="wo-unit-status" data-tone={meta.tone}>{t(meta.label)}</span>
                    </td>
                    <td>
                      <div>{item.reason}</div>
                      {item.scrap_reason && <small className="meta">{t("Scrap")}: {item.scrap_reason}</small>}
                      {item.decision_reason && <small className="meta"> · {t("Keputusan")}: {item.decision_reason}</small>}
                    </td>
                    <td>
                      {item.new_barcode ? (
                        <>
                          <code>{item.new_barcode}</code>
                          <div><small>{item.new_serial ? <code>{item.new_serial}</code> : "—"}</small></div>
                        </>
                      ) : "—"}
                    </td>
                    <td>
                      <div className="wo-replacement-row-actions">
                        <button
                          type="button"
                          className="text-action"
                          aria-pressed={selectedId === item.id}
                          onClick={(e) => {
                            lastHistoryTriggerRef.current = e.currentTarget;
                            setSelectedId(item.id);
                            window.requestAnimationFrame(() => detailHeadingRef.current?.focus());
                          }}
                        >
                          {t("Lihat detail")}
                        </button>
                        {item.status === "Pending" && (() => {
                          const decPerm = decisionPermissionState(item);
                          if (decPerm === "checking") {
                            return (
                              <span className="meta" role="status" data-decision-blocked="permission-pending">
                                {t("Memeriksa izin keputusan…")}
                              </span>
                            );
                          }
                          if (decPerm === "error" || decPerm === "missing") {
                            return (
                              <span className="wo-replacement-actor-blocked" data-decision-blocked={decPerm === "missing" ? "can-decide-missing" : "permission-error"}>
                                <span className="meta wo-replacement-self-note" role="alert">
                                  {t(
                                    decPerm === "missing"
                                      ? "Hak keputusan pada permohonan ini belum terkonfirmasi dari server — aksi keputusan ditahan."
                                      : "Izin keputusan penggantian pada site WO ini belum dapat dipastikan — aksi keputusan ditahan.",
                                  )}
                                </span>
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={listQuery.refreshing || sessionQuery.refreshing || accessQuery.refreshing}
                                  aria-busy={listQuery.refreshing || sessionQuery.refreshing || accessQuery.refreshing || undefined}
                                  onClick={() => {
                                    if (sessionQuery.error || serverAccessMode === "error") sessionQuery.refresh();
                                    accessQuery.refresh();
                                    listQuery.refresh();
                                    if (selectedId === item.id && canReadReplacements) detailQuery.refresh();
                                  }}
                                >
                                  {listQuery.refreshing || sessionQuery.refreshing || accessQuery.refreshing ? t("Memeriksa izin keputusan…") : t("Coba lagi")}
                                </button>
                              </span>
                            );
                          }
                          if (decPerm === "denied") {
                            if (currentUserId !== null && normalizeIdentity(item.requested_by) === currentUserId) {
                              return (
                                <span className="meta wo-replacement-self-note" data-self-decision-blocked="true">
                                  {t("Permohonan Anda sendiri — keputusan harus dilakukan oleh pengguna berwenang lain.")}
                                </span>
                              );
                            }
                            return (
                              <span className="meta wo-replacement-self-note" data-decision-blocked="denied">
                                {t("Hak keputusan penggantian tidak aktif untuk permohonan ini.")}
                              </span>
                            );
                          }
                          if (actorLoadingInitial) {
                            return (
                              <span className="meta" role="status" data-decision-blocked="actor-pending">
                                {t("Memeriksa sesi…")}
                              </span>
                            );
                          }
                          if (actorQuery.error) {
                            return (
                              <span className="wo-replacement-actor-blocked" data-decision-blocked="actor-error">
                                <span className="meta wo-replacement-self-note" role="alert">
                                  {t("Identitas sesi belum dapat dimuat — aksi keputusan ditahan.")}
                                </span>
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={actorQuery.refreshing}
                                  aria-busy={actorQuery.refreshing || undefined}
                                  onClick={() => actorQuery.refresh()}
                                >
                                  {actorQuery.refreshing ? t("Memeriksa sesi…") : t("Coba lagi")}
                                </button>
                              </span>
                            );
                          }
                          if (actorQuery.refreshing) {
                            return (
                              <span className="meta" role="status" data-decision-blocked="actor-pending">
                                {t("Memeriksa sesi…")}
                              </span>
                            );
                          }
                          const requesterId = normalizeIdentity(item.requested_by);
                          if (currentUserId === null) {
                            return (
                              <span className="meta wo-replacement-self-note" data-decision-blocked="actor-unknown">
                                {t("Identitas sesi belum terkonfirmasi — aksi keputusan ditahan.")}
                              </span>
                            );
                          }
                          if (requesterId === null) {
                            return (
                              <span className="meta wo-replacement-self-note" data-decision-blocked="requester-unknown">
                                {t("Identitas pemohon belum terkonfirmasi — aksi keputusan ditahan.")}
                              </span>
                            );
                          }
                          if (currentUserId === requesterId) {
                            return (
                              <span className="meta wo-replacement-self-note" data-self-decision-blocked="true">
                                {t("Permohonan Anda sendiri — keputusan harus dilakukan oleh pengguna berwenang lain.")}
                              </span>
                            );
                          }
                          return (
                            <>
                              <button type="button" className="secondary" onClick={() => openDecision(item, "approve")}>
                                {t("Setujui")}
                              </button>
                              <button type="button" className="secondary" onClick={() => openDecision(item, "reject")}>
                                {t("Tolak")}
                              </button>
                            </>
                          );
                        })()}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {selectedId && canReadReplacements && (
        <div className="wo-replacement-detail" aria-labelledby={`${id}-detail-title`}>
          <div className="wo-units-head">
            <h4 id={`${id}-detail-title`} ref={detailHeadingRef} tabIndex={-1}>
              {t("Detail permohonan penggantian")}
            </h4>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setSelectedId("");
                const histTrigger = lastHistoryTriggerRef.current;
                lastHistoryTriggerRef.current = null;
                if (histTrigger && histTrigger.isConnected) {
                  onClearExternalSelection?.();
                  window.requestAnimationFrame(() => histTrigger.focus());
                } else {
                  onClearExternalSelection?.();
                }
              }}
            >
              {t("Tutup detail")}
            </button>
          </div>
          {detailQuery.error ? (
            <p className="alert" role="alert">
              {t(detailQuery.error)}{" "}
              <button type="button" className="secondary" onClick={detailQuery.refresh}>{t("Coba lagi")}</button>
            </p>
          ) : !activeDetail ? (
            <LoadStatus label="Memuat detail penggantian…" />
          ) : (
            <dl className="wo-draft-legacy-dl">
              <div><dt>{t("Status")}</dt><dd>{t(replacementStatusMeta(activeDetail.status).label)} · v{number(activeDetail.version)}</dd></div>
              <div><dt>{t("Barcode asal")}</dt><dd><code>{activeDetail.source_barcode}</code></dd></div>
              <div><dt>{t("Serial asal")}</dt><dd>{activeDetail.source_serial ? <code>{activeDetail.source_serial}</code> : t("Tidak ada serial")}</dd></div>
              <div><dt>{t("Status unit asal")}</dt><dd>{t(statusLabel(activeDetail.source_status))}</dd></div>
              <div><dt>{t("Bukti disposisi Scrap")}</dt><dd>{activeDetail.scrap_reason ?? "—"} ({formatIso(activeDetail.scrapped_at)})</dd></div>
              <div><dt>{t("Alasan pengajuan")}</dt><dd>{activeDetail.reason}</dd></div>
              <div><dt>{t("Pemohon & waktu")}</dt><dd><code>{activeDetail.requested_by}</code> · {formatIso(activeDetail.requested_at)}</dd></div>
              <div><dt>{t("Pemberi keputusan & waktu")}</dt><dd>{activeDetail.decided_by ? <><code>{activeDetail.decided_by}</code> · {formatIso(activeDetail.decided_at)}</> : "—"}</dd></div>
              <div><dt>{t("Alasan keputusan")}</dt><dd>{activeDetail.decision_reason ?? "—"}</dd></div>
              <div><dt>{t("Barcode pengganti")}</dt><dd>{activeDetail.new_barcode ? <code>{activeDetail.new_barcode}</code> : "—"}</dd></div>
              <div><dt>{t("Serial pengganti")}</dt><dd>{activeDetail.new_serial ? <code>{activeDetail.new_serial}</code> : "—"}</dd></div>
            </dl>
          )}
        </div>
      )}
        </>
      )}

      {/* Confirmation dialog for submitting a replacement request */}
      <Dialog.Root
        open={submitModal !== null && !woReadOnlyDenied}
        disablePointerDismissal
        onOpenChange={(open) => {
          if (!open) closeSubmitModal();
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="pm-dialog-backdrop" />
          <Dialog.Popup className="pm-family-dialog" aria-modal="true" initialFocus={submitCancelRef}>
            {submitModal && !woReadOnlyDenied && (
              <form onSubmit={confirmSubmitRequest}>
                <div className="pm-dialog-head">
                  <div>
                    <Dialog.Title>{t("Konfirmasi pengajuan penggantian")} · {orderNo}</Dialog.Title>
                    <Dialog.Description>
                      {t("Pengajuan tidak mengubah status unit menjadi scrap dan belum menerbitkan nomor baru sebelum disetujui pemberi keputusan lain.")}
                    </Dialog.Description>
                  </div>
                </div>
                {!canReadReplacements ? (
                  <div className="wo-replacement-recovery" data-testid="submit-dialog-access-blocked" data-dialog-access={woAccessState}>
                    {woAccessState === "checking" ? (
                      <p className="meta" role="status">
                        {t("Memeriksa izin pengajuan penggantian untuk site WO ini…")}
                      </p>
                    ) : (
                      <div className="alert pm-dialog-error" role="alert">
                        <span>
                          {t(
                            woAccessState === "malformed"
                              ? "Respons izin pengajuan dari server tidak lengkap — pengajuan ditahan."
                              : "Izin pengajuan penggantian pada site WO ini belum dapat dipastikan — pengajuan ditahan.",
                          )}
                        </span>{" "}
                        <button
                          type="button"
                          className="secondary"
                          disabled={accessQuery.refreshing || sessionQuery.refreshing}
                          onClick={refreshAccessAndList}
                        >
                          {t("Coba lagi")}
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <dl className="wo-draft-legacy-dl wo-replacement-dialog-dl">
                      <div><dt>{t("Barcode asal")}</dt><dd><code>{submitModal.unit.barcode}</code></dd></div>
                      <div><dt>{t("Serial asal")}</dt><dd>{submitModal.unit.serial ? <code>{submitModal.unit.serial}</code> : t("Tidak ada serial")}</dd></div>
                      <div><dt>{t("Status unit asal")}</dt><dd>{t(statusLabel(submitModal.unit.unit_status))}</dd></div>
                      <div><dt>{t("Alasan pengajuan")}</dt><dd>{submitModal.reason}</dd></div>
                    </dl>
                    {submitRecovery?.phase === "resolved" && (
                      <div className="wo-replacement-recovery" role="status" data-submit-recovery="resolved" data-resolved-id={submitRecovery.serverItem.id} data-resolved-status={submitRecovery.serverItem.status}>
                        <p className="notice">{t("Status dari server telah diperbarui (tidak ada pengiriman ulang otomatis).")}</p>
                        <dl className="wo-draft-legacy-dl wo-replacement-dialog-dl">
                          <div><dt>{t("ID permohonan")}</dt><dd><code>{submitRecovery.serverItem.id}</code></dd></div>
                          <div>
                            <dt>{t("Status permohonan")}</dt>
                            <dd>{t(replacementStatusMeta(submitRecovery.serverItem.status).label)} · v{number(submitRecovery.serverItem.version)}</dd>
                          </div>
                          <div><dt>{t("Pemohon & waktu")}</dt><dd><code>{submitRecovery.serverItem.requested_by}</code> · {formatIso(submitRecovery.serverItem.requested_at)}</dd></div>
                          {(submitRecovery.serverItem.decided_by || submitRecovery.serverItem.status === "Rejected" || submitRecovery.serverItem.status === "Approved") && (
                            <>
                              <div>
                                <dt>{t("Pemberi keputusan & waktu")}</dt>
                                <dd>{submitRecovery.serverItem.decided_by ? <><code>{submitRecovery.serverItem.decided_by}</code> · {formatIso(submitRecovery.serverItem.decided_at)}</> : "—"}</dd>
                              </div>
                              <div><dt>{t("Alasan keputusan")}</dt><dd>{submitRecovery.serverItem.decision_reason ?? "—"}</dd></div>
                            </>
                          )}
                          {submitRecovery.serverItem.new_barcode && (
                            <div><dt>{t("Barcode pengganti")}</dt><dd><code>{submitRecovery.serverItem.new_barcode}</code></dd></div>
                          )}
                          {submitRecovery.serverItem.new_serial && (
                            <div><dt>{t("Serial pengganti")}</dt><dd><code>{submitRecovery.serverItem.new_serial}</code></dd></div>
                          )}
                        </dl>
                      </div>
                    )}
                    {submitRecovery && submitRecovery.phase !== "resolved" && (
                      <div className="wo-replacement-recovery" data-submit-recovery={submitRecovery.phase}>
                        {submitRecovery.phase === "uncertain" ? (
                          <p className="alert pm-dialog-error" role="alert">
                            {submitRecovery.message.startsWith("Hasil ") ? t(submitRecovery.message) : `${t("Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.")} (${t(submitRecovery.message)})`}
                          </p>
                        ) : (
                          <p className="notice" role="status">
                            {t("Hasil belum diketahui: server belum menemukan bukti pengajuan untuk kunci permintaan asli pada WO dan sesi ini. Anda dapat membaca ulang lagi atau mengirim ulang pengajuan yang sama dengan aktor, kunci, dan isi asli.")}
                          </p>
                        )}
                        {submitRecovery.readError && (
                          <p className="alert pm-dialog-error" role="alert">
                            {t(submitRecovery.readError)}
                          </p>
                        )}
                      </div>
                    )}
                    {submitErr && <p className="alert pm-dialog-error" role="alert">{t(submitErr)}</p>}
                  </>
                )}
                <footer className="pm-footer">
                  {!canReadReplacements ? (
                    <button ref={submitCancelRef} type="button" className="primary" disabled={submitCmd.busy} onClick={closeSubmitModal}>
                      {t("Tutup")}
                    </button>
                  ) : submitRecovery?.phase === "resolved" ? (
                    <button ref={submitCancelRef} type="button" className="primary" onClick={closeSubmitModal}>
                      {t("Tutup")}
                    </button>
                  ) : submitRecovery ? (
                    <>
                      <button
                        ref={submitCancelRef}
                        type="button"
                        className="pm-link"
                        disabled={submitBusy}
                        onClick={closeSubmitModal}
                      >
                        {t("Batal")}
                      </button>
                      <button
                        ref={submitReadbackRef}
                        type="button"
                        className={canResendSubmit ? "secondary" : "primary"}
                        disabled={submitBusy || !canReadReplacements}
                        aria-busy={submitRecovery.reading || undefined}
                        onClick={() => void readbackSubmit()}
                      >
                        {submitRecovery.reading ? t("Membaca ulang…") : t("Baca ulang")}
                      </button>
                      {canResendSubmit && (
                        <PendingButton
                          type="button"
                          className="primary"
                          busy={submitCmd.busy || submitActorChecking || submitResending}
                          disabled={submitBusy || !canResendSubmit}
                          onClick={() => void retryIdenticalSubmit()}
                        >
                          {t("Kirim ulang pengajuan yang sama")}
                        </PendingButton>
                      )}
                    </>
                  ) : (
                    <>
                      <button ref={submitCancelRef} type="button" className="pm-link" disabled={submitBusy} onClick={closeSubmitModal}>
                        {t("Batal")}
                      </button>
                      <PendingButton type="submit" className="primary" busy={submitCmd.busy || submitActorChecking || submitResending} disabled={submitLocked || submitBusy || !canCreate}>
                        {t("Konfirmasi ajukan")}
                      </PendingButton>
                    </>
                  )}
                </footer>
              </form>
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Confirmation dialog for approving/rejecting a pending replacement */}
      <Dialog.Root
        open={decisionModal !== null && !woReadOnlyDenied}
        disablePointerDismissal
        onOpenChange={(open) => {
          if (!open) closeDecisionModal();
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="pm-dialog-backdrop" />
          <Dialog.Popup className="pm-family-dialog" aria-modal="true" initialFocus={decisionCancelRef}>
            {decisionModal && !woReadOnlyDenied && (
              <form onSubmit={confirmDecision} noValidate>
                <div className="pm-dialog-head">
                  <div>
                    <Dialog.Title>
                      {t(decisionModal.decision === "approve" ? "Setujui penggantian meter" : "Tolak penggantian meter")} · {orderNo}
                    </Dialog.Title>
                    <Dialog.Description>
                      {t(
                        decisionModal.decision === "approve"
                          ? "Persetujuan menerbitkan tepat satu barcode baru dan satu serial baru pada WO, model, dan rute asal. Target WO tidak berubah dan unit baru belum berstatus PASS."
                          : "Penolakan menyimpan keputusan di riwayat tanpa menerbitkan barcode atau serial baru.",
                      )}
                    </Dialog.Description>
                  </div>
                </div>
                {!canReadReplacements ? (
                  <div className="wo-replacement-recovery" data-testid="decision-dialog-access-blocked" data-dialog-access={woAccessState}>
                    {woAccessState === "checking" ? (
                      <p className="meta" role="status">
                        {t("Memeriksa izin keputusan…")}
                      </p>
                    ) : (
                      <div className="alert pm-dialog-error" role="alert">
                        <span>
                          {t(
                            woAccessState === "malformed"
                              ? "Respons izin pengajuan dari server tidak lengkap — pengajuan ditahan."
                              : "Izin keputusan penggantian pada site WO ini belum dapat dipastikan — aksi keputusan ditahan.",
                          )}
                        </span>{" "}
                        <button
                          type="button"
                          className="secondary"
                          disabled={accessQuery.refreshing || sessionQuery.refreshing}
                          onClick={refreshAccessAndList}
                        >
                          {t("Coba lagi")}
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <dl className="wo-draft-legacy-dl wo-replacement-dialog-dl">
                      <div><dt>{t("Barcode asal")}</dt><dd><code>{decisionModal.item.source_barcode}</code></dd></div>
                      <div><dt>{t("Serial asal")}</dt><dd>{decisionModal.item.source_serial ? <code>{decisionModal.item.source_serial}</code> : t("Tidak ada serial")}</dd></div>
                      <div><dt>{t("Bukti disposisi Scrap")}</dt><dd>{decisionModal.item.scrap_reason ?? "—"}</dd></div>
                      <div><dt>{t("Alasan pengajuan")}</dt><dd>{decisionModal.item.reason}</dd></div>
                      <div><dt>{t("Pemohon")}</dt><dd><code>{decisionModal.item.requested_by}</code> · v{number(decisionModal.item.version)}</dd></div>
                    </dl>
                    <div className="pm-family-fields">
                      <div className="wo-field">
                        <label htmlFor={`${id}-decision-reason`}>{t("Alasan keputusan")} *</label>
                        <textarea
                          id={`${id}-decision-reason`}
                          maxLength={500}
                          value={decisionReason}
                          disabled={decisionBusy || decisionLocked || decisionRecovery !== null}
                          aria-invalid={Boolean(decisionErr) || undefined}
                          aria-describedby={decisionErr ? `${id}-dec-err` : undefined}
                          onChange={(e) => {
                            setDecisionReason(e.target.value);
                            if (decisionErr && !decisionLocked) setDecisionErr("");
                          }}
                        />
                      </div>
                    </div>
                    {decisionRecovery?.phase === "resolved" && (
                      <div className="wo-replacement-recovery" role="status" data-decision-recovery="resolved" data-resolved-id={decisionRecovery.serverItem.id} data-resolved-status={decisionRecovery.serverItem.status}>
                        <p className="notice">{t("Status dari server telah diperbarui (tidak ada pengiriman ulang otomatis).")}</p>
                        <dl className="wo-draft-legacy-dl wo-replacement-dialog-dl">
                          <div>
                            <dt>{t("Status keputusan")}</dt>
                            <dd>{t(replacementStatusMeta(decisionRecovery.serverItem.status).label)} · v{number(decisionRecovery.serverItem.version)}</dd>
                          </div>
                          <div>
                            <dt>{t("Pemberi keputusan & waktu")}</dt>
                            <dd>{decisionRecovery.serverItem.decided_by ? <><code>{decisionRecovery.serverItem.decided_by}</code> · {formatIso(decisionRecovery.serverItem.decided_at)}</> : "—"}</dd>
                          </div>
                          <div><dt>{t("Alasan keputusan")}</dt><dd>{decisionRecovery.serverItem.decision_reason ?? "—"}</dd></div>
                          <div><dt>{t("Barcode pengganti")}</dt><dd>{decisionRecovery.serverItem.new_barcode ? <code>{decisionRecovery.serverItem.new_barcode}</code> : "—"}</dd></div>
                          <div><dt>{t("Serial pengganti")}</dt><dd>{decisionRecovery.serverItem.new_serial ? <code>{decisionRecovery.serverItem.new_serial}</code> : "—"}</dd></div>
                        </dl>
                      </div>
                    )}
                    {decisionRecovery && decisionRecovery.phase !== "resolved" && (
                      <div className="wo-replacement-recovery" data-decision-recovery={decisionRecovery.phase}>
                        {decisionRecovery.phase === "uncertain" ? (
                          <p className="alert pm-dialog-error" role="alert">
                            {decisionRecovery.message.startsWith("Hasil ")
                              ? t(decisionRecovery.message)
                              : `${t("Hasil penyimpanan belum diketahui karena balasan dari server terputus. Baca ulang status dari server sebelum mengirim ulang.")} (${t(decisionRecovery.message)})`}
                          </p>
                        ) : (
                          <p className="notice" role="status">
                            {t("Hasil baca ulang server: permohonan masih berstatus Menunggu keputusan (v{version}) tanpa nomor pengganti. Anda dapat membaca ulang lagi atau mengirim ulang keputusan yang sama dengan kunci permintaan asli.", {
                              version: number(decisionRecovery.serverItem.version),
                            })}
                          </p>
                        )}
                        {decisionRecovery.readError && (
                          <p className="alert pm-dialog-error" role="alert">
                            {t(decisionRecovery.readError)}
                          </p>
                        )}
                      </div>
                    )}
                    {decisionErr && <p id={`${id}-dec-err`} className="alert pm-dialog-error" role="alert">{t(decisionErr)}</p>}
                  </>
                )}
                <footer className="pm-footer">
                  {!canReadReplacements ? (
                    <button ref={decisionCancelRef} type="button" className="primary" disabled={decisionCmd.busy} onClick={closeDecisionModal}>
                      {t("Tutup")}
                    </button>
                  ) : decisionRecovery?.phase === "resolved" ? (
                    <button ref={decisionCancelRef} type="button" className="primary" onClick={closeDecisionModal}>
                      {t("Tutup")}
                    </button>
                  ) : decisionRecovery ? (
                    <>
                      <button
                        ref={decisionCancelRef}
                        type="button"
                        className="pm-link"
                        disabled={decisionBusy}
                        onClick={closeDecisionModal}
                      >
                        {t("Batal")}
                      </button>
                      <button
                        ref={decisionReadbackRef}
                        type="button"
                        className={canResendDecision ? "secondary" : "primary"}
                        disabled={decisionBusy || !canReadReplacements}
                        aria-busy={decisionRecovery.reading || undefined}
                        onClick={() => void readbackDecision()}
                      >
                        {decisionRecovery.reading ? t("Membaca ulang…") : t("Baca ulang")}
                      </button>
                      {canResendDecision && (
                        <PendingButton
                          type="button"
                          className="primary"
                          busy={decisionCmd.busy || decisionResending}
                          disabled={decisionBusy || !canResendDecision}
                          onClick={() => void retryIdenticalDecision()}
                        >
                          {t("Kirim ulang keputusan yang sama")}
                        </PendingButton>
                      )}
                    </>
                  ) : (
                    <>
                      <button ref={decisionCancelRef} type="button" className="pm-link" disabled={decisionCmd.busy} onClick={closeDecisionModal}>
                        {t("Batal")}
                      </button>
                      <PendingButton type="submit" className="primary" busy={decisionCmd.busy} disabled={decisionLocked || !canConfirmCurrentDecision}>
                        {t(decisionModal.decision === "approve" ? "Konfirmasi setujui" : "Konfirmasi tolak")}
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
