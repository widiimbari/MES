import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { CommandError } from "../data";
import { Grid } from "../components/table/Grid";
import { LoadStatus, PendingButton } from "../Feedback";
import { useI18n } from "../i18n/Language";
import { usePlanningData } from "../orders/planning";
import { WorkspacePanel } from "./WorkspacePanel";
import {
  eventLabelKey,
  fetchAccessSession,
  fetchNotificationRuleCatalog,
  fetchNotificationRules,
  isSourceConnected,
  notifyInboxRefresh,
  previewNotificationRule,
  recipientReasonLabelKey,
  resolvePreviewMatchStatus,
  ruleHistoryResultLabelKey,
  ruleMenuGapLabelKey,
  ruleModuleLabelKey,
  ruleOperatorLabelKey,
  ruleOperatorSymbol,
  rulePriorityLabelKey,
  ruleSourceKindLabelKey,
  ruleSourceOriginLabelKey,
  ruleSourceReadinessReasonKey,
  ruleStateLabelKey,
  ruleUnitLabelKey,
  saveNotificationRule,
  siteRoleLabelKey,
  type CatalogMenu,
  type CatalogSource,
  type NotificationRule,
  type NotificationRuleCatalog,
  type NotificationRuleConfig,
  type NotificationRulesListResponse,
  type RuleHistoryResponse,
  type RulePreviewResponse,
  type RulePriority,
  type RuleRecipientType,
  type RuleState,
  type SaveNotificationRulePayload,
  type SiteAccountProfile,
} from "./accessApi";

function formatDateTime(value: string | null | undefined, locale: string): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString(locale);
}

function summarizeCondition(config: NotificationRuleConfig, t: (key: string) => string): string {
  if (!config.source) return t("Draf tanpa sumber (belum terhubung)");
  const op = ruleOperatorSymbol(config.operator);
  const val = config.value === null || config.value === undefined ? "—" : String(config.value);
  const unit = config.unit && config.unit !== "status" && config.unit !== "event" ? ` ${t(ruleUnitLabelKey(config.unit))}` : "";
  const key = config.object_key ? ` [${config.object_key}]` : "";
  return `${config.source} ${op} ${val}${unit}${key}`;
}

type PreviewSnapshot = {
  siteId: number;
  contextKey: string;
  config: NotificationRuleConfig;
  response: RulePreviewResponse;
};

type PreviewErrorState = {
  siteId: number;
  contextKey: string;
  messageKey: string;
};

type RulesNoticeState =
  | { kind: "saved"; name: string; version: number; state: RuleState }
  | { kind: "toggled"; name: string; version: number; state: RuleState };

type ToggleTargetState = {
  sessionId: number;
  siteId: number;
  rule: NotificationRule;
  nextState: RuleState;
};

type ToggleSessionContext = {
  sessionId: number;
  siteId: number;
  ruleId: string;
  nextState: RuleState;
};

type ToggleConflictState = {
  sessionId: number;
  siteId: number;
  ruleId: string;
  originalRule: NotificationRule;
  desiredNextState: RuleState;
  messageKey: string;
  phase: "detected" | "loading" | "loaded" | "load_error";
  latestRule?: NotificationRule | null;
  latestCanActivate?: boolean;
  permissionRevoked?: boolean;
  loadErrorKey?: string;
  confirmedLatest: boolean;
};

type RuleChangeRow = {
  id: string;
  labelKey: string;
  before: string;
  after: string;
};

function summarizeConfigRecipient(
  cfg: NotificationRuleConfig,
  resolveUserLabel: (userId: string) => string,
  t: (key: string) => string,
): string {
  if (cfg.recipient === "pic" && cfg.pic_id) {
    return `${t(recipientReasonLabelKey("pic"))}: ${resolveUserLabel(cfg.pic_id)}`;
  }
  if (cfg.recipient === "assigned_role" && cfg.role) {
    return `${t(recipientReasonLabelKey("assigned_role"))}: ${t(siteRoleLabelKey(cfg.role))}`;
  }
  return t(recipientReasonLabelKey(cfg.recipient));
}

function buildRuleChangeRows(
  beforeRule: NotificationRule,
  afterRule: NotificationRule,
  menuMap: Map<string, CatalogMenu>,
  resolveUserLabel: (userId: string) => string,
  t: (key: string, values?: Record<string, string | number>) => string,
  formatNum: (value: number) => string,
): RuleChangeRow[] {
  const rows: RuleChangeRow[] = [];
  const a = beforeRule.config;
  const b = afterRule.config;
  if (a.state !== b.state) {
    rows.push({
      id: "state",
      labelKey: "Status aturan",
      before: t(ruleStateLabelKey(a.state)),
      after: t(ruleStateLabelKey(b.state)),
    });
  }
  if (a.name !== b.name) {
    rows.push({
      id: "name",
      labelKey: "Nama aturan",
      before: a.name,
      after: b.name,
    });
  }
  if (a.menu !== b.menu) {
    const mA = menuMap.get(a.menu);
    const mB = menuMap.get(b.menu);
    rows.push({
      id: "menu",
      labelKey: "Menu MES",
      before: mA ? `${t(mA.label)} (${a.menu})` : a.menu,
      after: mB ? `${t(mB.label)} (${b.menu})` : b.menu,
    });
  }
  if (
    a.source !== b.source ||
    a.operator !== b.operator ||
    a.value !== b.value ||
    a.unit !== b.unit ||
    (a.object_key ?? "") !== (b.object_key ?? "")
  ) {
    rows.push({
      id: "condition",
      labelKey: "Sumber & kondisi",
      before: summarizeCondition(a, t),
      after: summarizeCondition(b, t),
    });
  }
  if (
    a.recipient !== b.recipient ||
    (a.pic_id ?? "") !== (b.pic_id ?? "") ||
    (a.role ?? "") !== (b.role ?? "")
  ) {
    rows.push({
      id: "recipient",
      labelKey: "Penerima notifikasi",
      before: summarizeConfigRecipient(a, resolveUserLabel, t),
      after: summarizeConfigRecipient(b, resolveUserLabel, t),
    });
  }
  if (a.priority !== b.priority) {
    rows.push({
      id: "priority",
      labelKey: "Prioritas",
      before: t(rulePriorityLabelKey(a.priority)),
      after: t(rulePriorityLabelKey(b.priority)),
    });
  }
  if ((a.escalate_minutes ?? null) !== (b.escalate_minutes ?? null)) {
    rows.push({
      id: "escalate",
      labelKey: "Prioritas & eskalasi",
      before: a.escalate_minutes
        ? t("Eskalasi {minutes} mnt", { minutes: formatNum(a.escalate_minutes) })
        : t("Tanpa eskalasi"),
      after: b.escalate_minutes
        ? t("Eskalasi {minutes} mnt", { minutes: formatNum(b.escalate_minutes) })
        : t("Tanpa eskalasi"),
    });
  }
  return rows;
}

export function NotificationRulesEditor({
  siteId,
  canManageRouting,
  canReadAudit,
  accounts,
  onOpenAudit,
  onRefreshSession,
}: {
  siteId: number | null;
  canManageRouting: boolean;
  canReadAudit: boolean;
  accounts: SiteAccountProfile[];
  onOpenAudit?: () => void;
  onRefreshSession?: () => void;
}) {
  const { t, number, locale } = useI18n();
  const id = useId();
  const basePath = siteId !== null ? `access/sites/${encodeURIComponent(String(siteId))}/notification-rules` : null;

  const catalogQuery = usePlanningData<NotificationRuleCatalog>(
    basePath && canManageRouting ? `${basePath}/catalog` : null,
  );
  const rulesQuery = usePlanningData<NotificationRulesListResponse>(
    basePath && canManageRouting ? basePath : null,
  );
  const historyQuery = usePlanningData<RuleHistoryResponse>(
    basePath && canManageRouting ? `${basePath}/history` : null,
  );

  const catalog = catalogQuery.data;
  const rules = rulesQuery.data?.items ?? [];
  const history = historyQuery.data?.items ?? [];

  const menuMap = useMemo(() => {
    const map = new Map<string, CatalogMenu>();
    for (const m of catalog?.menus ?? []) map.set(m.path, m);
    return map;
  }, [catalog?.menus]);

  const sourceMap = useMemo(() => {
    const map = new Map<string, CatalogSource>();
    for (const s of catalog?.sources ?? []) map.set(s.id, s);
    return map;
  }, [catalog?.sources]);

  const accountMap = useMemo(() => {
    const map = new Map<string, SiteAccountProfile>();
    for (const acc of accounts) map.set(acc.user_id, acc);
    return map;
  }, [accounts]);

  const moduleList = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const m of catalog?.menus ?? []) {
      if (!seen.has(m.module)) {
        seen.add(m.module);
        list.push(m.module);
      }
    }
    return list;
  }, [catalog?.menus]);

  // Saved rules filters
  const [listModuleFilter, setListModuleFilter] = useState("all");
  const [listStateFilter, setListStateFilter] = useState<"all" | RuleState>("all");
  const [listSearch, setListSearch] = useState("");

  // Coverage table filters
  const [coverageModuleFilter, setCoverageModuleFilter] = useState("all");
  const [coverageStatusFilter, setCoverageStatusFilter] = useState<"all" | "ready" | "unready" | "draft_only">("all");
  const [coverageSearch, setCoverageSearch] = useState("");

  // Generic single rule editor form state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<NotificationRule | null>(null);
  const [draftId, setDraftId] = useState<string>("");
  const [formModule, setFormModule] = useState<string>("all");
  const [menuPath, setMenuPath] = useState<string>("");
  const [ruleName, setRuleName] = useState<string>("");
  const [sourceId, setSourceId] = useState<string>("");
  const [operator, setOperator] = useState<string>("");
  const [valueInput, setValueInput] = useState<string>("");
  const [objectKey, setObjectKey] = useState<string>("");
  const [recipient, setRecipient] = useState<RuleRecipientType>("pic");
  const [picId, setPicId] = useState<string>("");
  const [roleCode, setRoleCode] = useState<string>("");
  const [priority, setPriority] = useState<RulePriority>("normal");
  const [escalateMinutes, setEscalateMinutes] = useState<string>("");
  const [ruleState, setRuleState] = useState<RuleState>("draft");
  const [reason, setReason] = useState<string>("");

  // Form submission & preview states (store canonical message keys so language switches re-translate live)
  const [invalidFields, setInvalidFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [formErrorKey, setFormErrorKey] = useState("");
  const [conflict, setConflict] = useState(false);
  const [noticeState, setNoticeState] = useState<RulesNoticeState | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewErrorState, setPreviewErrorState] = useState<PreviewErrorState | null>(null);
  const [previewSnapshot, setPreviewSnapshot] = useState<PreviewSnapshot | null>(null);
  const saveAttemptRef = useRef<{ payloadKey: string; key: string } | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewSeqRef = useRef(0);
  const editorHeadingRef = useRef<HTMLHeadingElement | null>(null);

  // Quick toggle active/disabled bar
  const [toggleTarget, setToggleTarget] = useState<ToggleTargetState | null>(null);
  const [toggleReason, setToggleReason] = useState("");
  const [toggleBusy, setToggleBusy] = useState(false);
  const [toggleErrorKey, setToggleErrorKey] = useState("");
  const [toggleConflict, setToggleConflict] = useState<ToggleConflictState | null>(null);
  const toggleAttemptRef = useRef<{ sessionId: number; payloadKey: string; key: string } | null>(null);
  const toggleSessionSeqRef = useRef(0);
  const toggleSubmitSeqRef = useRef(0);
  const activeToggleSessionRef = useRef<ToggleSessionContext | null>(null);
  const toggleReloadAbortRef = useRef<AbortController | null>(null);
  const toggleReloadSeqRef = useRef(0);
  const toggleHeadingRef = useRef<HTMLHeadingElement | null>(null);

  // Canonical key binding preview results & errors strictly to the active site and preview-relevant config
  const previewContextKey = useMemo(
    () =>
      JSON.stringify({
        siteId,
        open: editorOpen,
        menu: menuPath,
        source: sourceId,
        operator,
        value: valueInput.trim(),
        object_key: objectKey.trim(),
        recipient,
        pic_id: recipient === "pic" ? picId : "",
        role: recipient === "assigned_role" ? roleCode : "",
        escalate_minutes: escalateMinutes.trim(),
      }),
    [
      siteId,
      editorOpen,
      menuPath,
      sourceId,
      operator,
      valueInput,
      objectKey,
      recipient,
      picId,
      roleCode,
      escalateMinutes,
    ],
  );
  const previewContextKeyRef = useRef(previewContextKey);
  previewContextKeyRef.current = previewContextKey;
  const siteIdRef = useRef(siteId);
  siteIdRef.current = siteId;
  const canManageRoutingRef = useRef(canManageRouting);
  canManageRoutingRef.current = canManageRouting;

  function invalidatePreview() {
    previewSeqRef.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setPreviewBusy(false);
    setPreviewSnapshot(null);
    setPreviewErrorState(null);
  }

  function cancelToggleReload() {
    toggleReloadSeqRef.current += 1;
    toggleReloadAbortRef.current?.abort();
    toggleReloadAbortRef.current = null;
  }

  function isToggleSessionCurrent(ctx: ToggleSessionContext): boolean {
    const active = activeToggleSessionRef.current;
    return Boolean(
      active &&
      active.sessionId === ctx.sessionId &&
      active.siteId === ctx.siteId &&
      active.ruleId === ctx.ruleId &&
      active.nextState === ctx.nextState &&
      siteIdRef.current === ctx.siteId &&
      canManageRoutingRef.current,
    );
  }

  function matchesToggleConflict(prev: ToggleConflictState | null, ctx: ToggleSessionContext): prev is ToggleConflictState {
    return Boolean(
      prev &&
      prev.sessionId === ctx.sessionId &&
      prev.siteId === ctx.siteId &&
      prev.ruleId === ctx.ruleId &&
      prev.originalRule.id === ctx.ruleId &&
      prev.desiredNextState === ctx.nextState,
    );
  }

  function resetToggleSession() {
    toggleSessionSeqRef.current += 1;
    toggleSubmitSeqRef.current += 1;
    activeToggleSessionRef.current = null;
    cancelToggleReload();
    setToggleTarget(null);
    setToggleReason("");
    setToggleBusy(false);
    setToggleErrorKey("");
    setToggleConflict(null);
    toggleAttemptRef.current = null;
  }

  function openQuickToggle(rule: NotificationRule, nextState: RuleState) {
    if (siteId === null || !canManageRouting) return;
    const current = activeToggleSessionRef.current;
    if (
      current &&
      current.siteId === siteId &&
      current.ruleId === rule.id &&
      current.nextState === nextState &&
      toggleBusy
    ) {
      return;
    }
    const sessionId = ++toggleSessionSeqRef.current;
    toggleSubmitSeqRef.current += 1;
    cancelToggleReload();
    activeToggleSessionRef.current = {
      sessionId,
      siteId,
      ruleId: rule.id,
      nextState,
    };
    setToggleTarget({ sessionId, siteId, rule, nextState });
    setToggleReason("");
    setToggleBusy(false);
    setToggleErrorKey("");
    setToggleConflict(null);
    toggleAttemptRef.current = null;
    window.setTimeout(() => toggleHeadingRef.current?.focus({ preventScroll: true }), 0);
  }

  // Invalidate any in-flight or displayed preview whenever site, editor visibility, permission, or preview config changes
  useEffect(() => {
    invalidatePreview();
  }, [previewContextKey, canManageRouting]);

  // Reset editor and quick-toggle state when switching site or losing permission
  useEffect(() => {
    invalidatePreview();
    resetToggleSession();
    setEditorOpen(false);
    setEditingRule(null);
    setInvalidFields({});
    setFormErrorKey("");
    setConflict(false);
    setNoticeState(null);
    saveAttemptRef.current = null;
    return () => {
      previewSeqRef.current += 1;
      previewAbortRef.current?.abort();
      previewAbortRef.current = null;
      toggleSessionSeqRef.current += 1;
      toggleSubmitSeqRef.current += 1;
      activeToggleSessionRef.current = null;
      toggleReloadSeqRef.current += 1;
      toggleReloadAbortRef.current?.abort();
      toggleReloadAbortRef.current = null;
    };
  }, [siteId, canManageRouting]);

  const selectedMenu = menuPath ? menuMap.get(menuPath) ?? null : null;
  const availableSources: CatalogSource[] = useMemo(() => {
    if (!selectedMenu) return [];
    return selectedMenu.sources
      .map((sid) => sourceMap.get(sid))
      .filter((s): s is CatalogSource => Boolean(s));
  }, [selectedMenu, sourceMap]);

  const selectedSource = sourceId ? sourceMap.get(sourceId) ?? null : null;
  const isSourceReady = isSourceConnected(selectedSource);
  const canActivate = Boolean(selectedMenu && selectedMenu.sources.length > 0 && selectedSource && isSourceReady);

  const allowedRecipients: RuleRecipientType[] = useMemo(() => {
    if (selectedSource?.recipients?.length) return selectedSource.recipients;
    return catalog?.recipients ?? ["pic", "owner", "manager", "delegate", "assigned_role"];
  }, [selectedSource, catalog?.recipients]);

  const menusForModule = useMemo(() => {
    const list = catalog?.menus ?? [];
    if (formModule === "all") return list;
    return list.filter((m) => m.module === formModule);
  }, [catalog?.menus, formModule]);

  function applySourceDefaults(src: CatalogSource | null, currentRecipient: RuleRecipientType) {
    if (!src) {
      setSourceId("");
      setOperator("");
      setValueInput("");
      setRuleState((prev) => (prev === "active" ? "draft" : prev));
      return;
    }
    setSourceId(src.id);
    setOperator(src.operators[0] ?? "eq");
    setValueInput(src.values.length > 0 ? src.values[0] : "");
    const nextRecipients = src.recipients?.length ? src.recipients : (catalog?.recipients ?? ["pic"]);
    if (!nextRecipients.includes(currentRecipient)) {
      setRecipient(nextRecipients[0] ?? "pic");
      setPicId("");
      setRoleCode("");
    }
    if (!isSourceConnected(src)) {
      setRuleState((prev) => (prev === "active" ? "draft" : prev));
    }
  }

  function openNewRule(preselectedMenuPath?: string) {
    if (!catalog || !catalog.menus.length) return;
    invalidatePreview();
    resetToggleSession();
    const chosen = (preselectedMenuPath ? menuMap.get(preselectedMenuPath) : null) ?? catalog.menus[0];
    const firstSource = chosen.sources.length > 0 ? sourceMap.get(chosen.sources[0]) ?? null : null;
    setEditingRule(null);
    setDraftId(crypto.randomUUID());
    setFormModule(preselectedMenuPath ? chosen.module : "all");
    setMenuPath(chosen.path);
    setRuleName("");
    setObjectKey("");
    setRecipient("pic");
    setPicId("");
    setRoleCode(catalog.roles?.[0] ?? "");
    setPriority(catalog.priorities.includes("normal") ? "normal" : (catalog.priorities[0] ?? "normal"));
    setEscalateMinutes("");
    setRuleState("draft");
    setReason("");
    setInvalidFields({});
    setFormErrorKey("");
    setConflict(false);
    setNoticeState(null);
    saveAttemptRef.current = null;
    applySourceDefaults(firstSource, "pic");
    setEditorOpen(true);
    window.setTimeout(() => editorHeadingRef.current?.focus({ preventScroll: true }), 0);
  }

  function openEditRule(rule: NotificationRule) {
    invalidatePreview();
    resetToggleSession();
    const cfg = rule.config;
    const menu = menuMap.get(cfg.menu);
    setEditingRule(rule);
    setDraftId(rule.id);
    setFormModule(menu?.module ?? "all");
    setMenuPath(cfg.menu);
    setRuleName(cfg.name);
    setSourceId(cfg.source ?? "");
    setOperator(cfg.operator ?? "");
    setValueInput(cfg.value === null || cfg.value === undefined ? "" : String(cfg.value));
    setObjectKey(cfg.object_key ?? "");
    setRecipient(cfg.recipient);
    setPicId(cfg.pic_id ?? "");
    setRoleCode(cfg.role ?? (catalog?.roles?.[0] ?? ""));
    setPriority(cfg.priority);
    setEscalateMinutes(cfg.escalate_minutes != null ? String(cfg.escalate_minutes) : "");
    setRuleState(cfg.state);
    setReason("");
    setInvalidFields({});
    setFormErrorKey("");
    setConflict(false);
    setNoticeState(null);
    saveAttemptRef.current = null;
    setEditorOpen(true);
    window.setTimeout(() => editorHeadingRef.current?.focus({ preventScroll: true }), 0);
  }

  function closeEditor() {
    if (busy) return;
    invalidatePreview();
    setEditorOpen(false);
    setEditingRule(null);
    setFormErrorKey("");
    setConflict(false);
    setInvalidFields({});
    saveAttemptRef.current = null;
  }

  function handleMenuChange(nextPath: string) {
    invalidatePreview();
    setMenuPath(nextPath);
    setFormErrorKey("");
    const menu = menuMap.get(nextPath);
    if (!menu || menu.sources.length === 0) {
      applySourceDefaults(null, recipient);
      setRuleState("draft");
      return;
    }
    const firstSource = sourceMap.get(menu.sources[0]) ?? null;
    applySourceDefaults(firstSource, recipient);
  }

  function handleSourceChange(nextSourceId: string) {
    invalidatePreview();
    setFormErrorKey("");
    if (!nextSourceId) {
      applySourceDefaults(null, recipient);
      return;
    }
    const src = sourceMap.get(nextSourceId) ?? null;
    applySourceDefaults(src, recipient);
  }

  function clearFieldError(field: string) {
    setInvalidFields((prev) => {
      if (!Object.hasOwn(prev, field)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function buildValidatedConfig(mode: "save" | "preview"): { config?: NotificationRuleConfig; errors: Record<string, string> } {
    const errors: Record<string, string> = {};
    const trimmedName = ruleName.trim();
    if (!trimmedName) {
      errors.name = "Isi nama aturan notifikasi.";
    }
    if (!selectedMenu) {
      errors.menu = "Pilih menu MES yang dituju.";
    }
    if (mode === "save" && !reason.trim()) {
      errors.reason = "Isi alasan perubahan terlebih dahulu.";
    }

    let parsedEscalate: number | null = null;
    if (escalateMinutes.trim() !== "") {
      const n = Number(escalateMinutes.trim());
      if (!Number.isInteger(n) || n < 1 || n > 43200) {
        errors.escalate_minutes = "Eskalasi harus berupa bilangan bulat 1–43200 menit.";
      } else {
        parsedEscalate = n;
      }
    }

    let finalSource: string | null = null;
    let finalOperator: string | null = null;
    let finalValue: string | number | null = null;
    let finalUnit: string | null = null;

    if (selectedSource) {
      finalSource = selectedSource.id;
      finalUnit = selectedSource.unit;
      if (!operator || !selectedSource.operators.includes(operator)) {
        errors.operator = "Pilih operator yang didukung oleh sumber data ini.";
      } else {
        finalOperator = operator;
      }
      if (selectedSource.values.length > 0) {
        if (!valueInput || !selectedSource.values.includes(valueInput)) {
          errors.value = "Pilih nilai yang tersedia untuk sumber data ini.";
        } else {
          finalValue = valueInput;
        }
      } else {
        const trimmedVal = valueInput.trim();
        const num = Number(trimmedVal);
        if (trimmedVal === "" || !Number.isFinite(num)) {
          errors.value = "Masukkan angka ambang batas yang valid.";
        } else {
          finalValue = num;
        }
      }
    } else if (mode === "preview") {
      errors.source = "Pilih sumber data aktif untuk menjalankan pratinjau.";
    }

    if (ruleState === "active" && !canActivate) {
      errors.state = "Menu atau sumber data ini belum terhubung penuh. Simpan sebagai draf terlebih dahulu.";
    }

    if (!allowedRecipients.includes(recipient)) {
      errors.recipient = "Penerima yang dipilih tidak didukung oleh sumber data ini.";
    }

    if (recipient === "assigned_role" && !roleCode) {
      errors.role = "Pilih peran site untuk penerima berdasarkan peran.";
    }

    if (Object.keys(errors).length > 0 || !selectedMenu) {
      return { errors };
    }

    const config: NotificationRuleConfig = {
      menu: selectedMenu.path,
      name: trimmedName,
      state: ruleState,
      source: finalSource,
      operator: finalOperator,
      value: finalValue,
      unit: finalUnit,
      recipient,
      priority,
      escalate_minutes: parsedEscalate,
    };

    const trimmedObjectKey = objectKey.trim();
    if (trimmedObjectKey) {
      config.object_key = trimmedObjectKey;
    }
    if (recipient === "pic" && picId) {
      config.pic_id = picId;
    }
    if (recipient === "assigned_role" && roleCode) {
      config.role = roleCode;
    }

    return { config, errors };
  }

  function focusFirstInvalid(errors: Record<string, string>) {
    const order = ["menu", "name", "source", "operator", "value", "recipient", "role", "escalate_minutes", "state", "reason"];
    for (const key of order) {
      if (errors[key]) {
        const el = document.getElementById(`${id}-rule-${key}`);
        el?.focus();
        break;
      }
    }
  }

  async function handlePreview() {
    if (siteId === null || !canManageRouting || busy) return;
    setFormErrorKey("");
    const reqSiteId = siteId;
    const reqContextKey = previewContextKey;
    const { config, errors } = buildValidatedConfig("preview");
    if (!config) {
      invalidatePreview();
      setInvalidFields(errors);
      setPreviewErrorState({
        siteId: reqSiteId,
        contextKey: reqContextKey,
        messageKey: "Lengkapi kondisi aturan yang ditandai sebelum pratinjau.",
      });
      focusFirstInvalid(errors);
      return;
    }
    setInvalidFields({});
    // Supersede any in-flight preview request before launching the latest one.
    const seq = ++previewSeqRef.current;
    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;
    setPreviewSnapshot(null);
    setPreviewErrorState(null);
    setPreviewBusy(true);
    try {
      const res = await previewNotificationRule(reqSiteId, config, controller.signal);
      if (
        previewSeqRef.current !== seq ||
        controller.signal.aborted ||
        previewContextKeyRef.current !== reqContextKey ||
        siteIdRef.current !== reqSiteId
      ) {
        return;
      }
      setPreviewSnapshot({
        siteId: reqSiteId,
        contextKey: reqContextKey,
        config,
        response: res,
      });
    } catch (err) {
      if (
        previewSeqRef.current !== seq ||
        controller.signal.aborted ||
        previewContextKeyRef.current !== reqContextKey ||
        siteIdRef.current !== reqSiteId
      ) {
        return;
      }
      const msgKey = err instanceof Error && err.message ? err.message : "Pratinjau aturan gagal dijalankan.";
      setPreviewErrorState({
        siteId: reqSiteId,
        contextKey: reqContextKey,
        messageKey: msgKey,
      });
    } finally {
      if (previewSeqRef.current === seq) {
        if (previewAbortRef.current === controller) {
          previewAbortRef.current = null;
        }
        setPreviewBusy(false);
      }
    }
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (siteId === null || !canManageRouting || busy) return;
    setFormErrorKey("");
    setConflict(false);
    setNoticeState(null);
    const { config, errors } = buildValidatedConfig("save");
    if (!config) {
      setInvalidFields(errors);
      setFormErrorKey("Periksa isian aturan yang ditandai.");
      focusFirstInvalid(errors);
      return;
    }
    setInvalidFields({});
    const payload: SaveNotificationRulePayload = {
      id: editingRule ? editingRule.id : draftId,
      version: editingRule ? editingRule.version : 0,
      reason: reason.trim(),
      config,
    };
    const payloadKey = JSON.stringify(payload);
    if (saveAttemptRef.current?.payloadKey !== payloadKey) {
      saveAttemptRef.current = { payloadKey, key: crypto.randomUUID() };
    }
    setBusy(true);
    try {
      const saved = await saveNotificationRule(siteId, payload, saveAttemptRef.current.key);
      saveAttemptRef.current = null;
      invalidatePreview();
      setEditorOpen(false);
      setEditingRule(null);
      setNoticeState({
        kind: "saved",
        name: saved.config.name,
        version: saved.version,
        state: saved.config.state,
      });
      rulesQuery.refresh();
      historyQuery.refresh();
      notifyInboxRefresh();
    } catch (err) {
      const msgKey = err instanceof Error && err.message ? err.message : "Layanan belum dapat memenuhi permintaan.";
      setFormErrorKey(msgKey);
      if (err instanceof CommandError && err.status === 409) {
        setConflict(true);
      } else if (err instanceof CommandError && err.status === 403) {
        onRefreshSession?.();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleReloadLatestForToggle() {
    if (siteId === null || !canManageRouting || !toggleTarget || !toggleConflict) return;
    const ctx: ToggleSessionContext = {
      sessionId: toggleTarget.sessionId,
      siteId: toggleTarget.siteId,
      ruleId: toggleTarget.rule.id,
      nextState: toggleTarget.nextState,
    };
    if (!isToggleSessionCurrent(ctx) || !matchesToggleConflict(toggleConflict, ctx)) return;
    const originalRule = toggleConflict.originalRule;
    const seq = ++toggleReloadSeqRef.current;
    toggleReloadAbortRef.current?.abort();
    const controller = new AbortController();
    toggleReloadAbortRef.current = controller;
    setToggleErrorKey("");
    setToggleConflict((prev) =>
      matchesToggleConflict(prev, ctx)
        ? { ...prev, phase: "loading", loadErrorKey: undefined, confirmedLatest: false }
        : prev,
    );
    try {
      const latestSession = await fetchAccessSession(controller.signal);
      if (toggleReloadSeqRef.current !== seq || controller.signal.aborted || !isToggleSessionCurrent(ctx)) {
        return;
      }
      onRefreshSession?.();
      const activeSiteEntry = latestSession.sites.find((s) => s.site_id === ctx.siteId);
      const stillCanManage = Boolean(activeSiteEntry?.permissions?.includes("routing.manage"));
      if (!stillCanManage) {
        setToggleConflict((prev) =>
          matchesToggleConflict(prev, ctx)
            ? {
                ...prev,
                phase: "loaded",
                latestRule: null,
                latestCanActivate: false,
                permissionRevoked: true,
                confirmedLatest: false,
              }
            : prev,
        );
        return;
      }

      const [latestRulesRes, latestCatalogRes] = await Promise.all([
        fetchNotificationRules(ctx.siteId, controller.signal),
        fetchNotificationRuleCatalog(ctx.siteId, controller.signal),
      ]);
      if (toggleReloadSeqRef.current !== seq || controller.signal.aborted || !isToggleSessionCurrent(ctx)) {
        return;
      }
      rulesQuery.refresh();
      catalogQuery.refresh();
      historyQuery.refresh();

      const latestRule = latestRulesRes.items.find((r) => r.id === ctx.ruleId && r.id === originalRule.id) ?? null;
      let latestCanActivate = false;
      if (latestRule) {
        const latestMenu = latestCatalogRes.menus.find((m) => m.path === latestRule.config.menu) ?? null;
        const latestSrc = latestRule.config.source
          ? latestCatalogRes.sources.find((s) => s.id === latestRule.config.source) ?? null
          : null;
        latestCanActivate = Boolean(
          latestMenu && latestMenu.sources.length > 0 && latestSrc && isSourceConnected(latestSrc),
        );
      }
      if (toggleAttemptRef.current?.sessionId === ctx.sessionId) {
        toggleAttemptRef.current = null;
      }
      setToggleConflict((prev) =>
        matchesToggleConflict(prev, ctx)
          ? {
              ...prev,
              phase: "loaded",
              latestRule,
              latestCanActivate,
              permissionRevoked: false,
              confirmedLatest: false,
            }
          : prev,
      );
    } catch (err) {
      if (toggleReloadSeqRef.current !== seq || controller.signal.aborted || !isToggleSessionCurrent(ctx)) {
        return;
      }
      if (err instanceof CommandError && err.status === 403) {
        onRefreshSession?.();
        setToggleConflict((prev) =>
          matchesToggleConflict(prev, ctx)
            ? {
                ...prev,
                phase: "loaded",
                latestRule: null,
                latestCanActivate: false,
                permissionRevoked: true,
                confirmedLatest: false,
              }
            : prev,
        );
        return;
      }
      const msgKey = err instanceof Error && err.message ? err.message : "Layanan belum dapat memenuhi permintaan.";
      setToggleConflict((prev) =>
        matchesToggleConflict(prev, ctx)
          ? { ...prev, phase: "load_error", loadErrorKey: msgKey, confirmedLatest: false }
          : prev,
      );
    } finally {
      if (toggleReloadSeqRef.current === seq && toggleReloadAbortRef.current === controller) {
        toggleReloadAbortRef.current = null;
      }
    }
  }

  async function handleQuickToggle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!toggleTarget || siteId === null || !canManageRouting || toggleBusy) return;
    const ctx: ToggleSessionContext = {
      sessionId: toggleTarget.sessionId,
      siteId: toggleTarget.siteId,
      ruleId: toggleTarget.rule.id,
      nextState: toggleTarget.nextState,
    };
    if (!isToggleSessionCurrent(ctx)) return;

    const boundConflict = matchesToggleConflict(toggleConflict, ctx) ? toggleConflict : null;
    if (toggleConflict && !boundConflict) {
      return;
    }
    if (boundConflict?.permissionRevoked) {
      setToggleErrorKey("Izin routing.manage pada site ini tidak lagi tersedia. Mutasi status aturan dibatalkan.");
      return;
    }

    let activeRule = toggleTarget.rule;
    if (boundConflict) {
      if (boundConflict.phase !== "loaded" || !boundConflict.latestRule) {
        return;
      }
      if (boundConflict.latestRule.id !== ctx.ruleId) {
        return;
      }
      if (boundConflict.latestRule.config.state === ctx.nextState) {
        return;
      }
      if (ctx.nextState === "active" && !boundConflict.latestCanActivate) {
        setToggleErrorKey("Versi terbaru aturan belum terhubung penuh pada site ini sehingga tidak dapat diaktifkan.");
        return;
      }
      if (!boundConflict.confirmedLatest) {
        setToggleErrorKey("Konfirmasi terlebih dahulu bahwa Anda telah meninjau aturan terbaru.");
        document.getElementById(`${id}-toggle-confirm`)?.focus();
        return;
      }
      activeRule = boundConflict.latestRule;
    }
    if (activeRule.id !== ctx.ruleId) return;

    const trimmedReason = toggleReason.trim();
    if (!trimmedReason) {
      setToggleErrorKey("Isi alasan perubahan terlebih dahulu.");
      document.getElementById(`${id}-toggle-reason`)?.focus();
      return;
    }
    const payload: SaveNotificationRulePayload = {
      id: activeRule.id,
      version: activeRule.version,
      reason: trimmedReason,
      config: { ...activeRule.config, state: ctx.nextState },
    };
    const payloadKey = JSON.stringify(payload);
    if (
      toggleAttemptRef.current?.sessionId !== ctx.sessionId ||
      toggleAttemptRef.current?.payloadKey !== payloadKey
    ) {
      toggleAttemptRef.current = { sessionId: ctx.sessionId, payloadKey, key: crypto.randomUUID() };
    }
    const idempotencyKey = toggleAttemptRef.current.key;
    const submitSeq = ++toggleSubmitSeqRef.current;
    setToggleBusy(true);
    setToggleErrorKey("");
    setNoticeState(null);
    try {
      const saved = await saveNotificationRule(ctx.siteId, payload, idempotencyKey);
      const stillCurrent = toggleSubmitSeqRef.current === submitSeq && isToggleSessionCurrent(ctx);
      if (!stillCurrent) {
        if (siteIdRef.current === ctx.siteId && canManageRoutingRef.current) {
          rulesQuery.refresh();
          historyQuery.refresh();
          notifyInboxRefresh();
        }
        return;
      }
      toggleAttemptRef.current = null;
      activeToggleSessionRef.current = null;
      cancelToggleReload();
      setToggleConflict(null);
      setToggleTarget(null);
      setToggleReason("");
      setNoticeState({
        kind: "toggled",
        name: saved.config.name,
        version: saved.version,
        state: saved.config.state,
      });
      rulesQuery.refresh();
      historyQuery.refresh();
      notifyInboxRefresh();
    } catch (err) {
      const stillCurrent = toggleSubmitSeqRef.current === submitSeq && isToggleSessionCurrent(ctx);
      if (!stillCurrent) {
        if (err instanceof CommandError && err.status === 403 && siteIdRef.current === ctx.siteId) {
          onRefreshSession?.();
        }
        return;
      }
      const msgKey = err instanceof Error && err.message ? err.message : "Layanan belum dapat memenuhi permintaan.";
      if (err instanceof CommandError && err.status === 409) {
        // Never auto-retry on 409; keep operator's note and require explicit reload + confirmation.
        toggleAttemptRef.current = null;
        setToggleConflict({
          sessionId: ctx.sessionId,
          siteId: ctx.siteId,
          ruleId: ctx.ruleId,
          originalRule: activeRule,
          desiredNextState: ctx.nextState,
          messageKey: msgKey,
          phase: "detected",
          confirmedLatest: false,
        });
      } else {
        if (err instanceof CommandError && err.status === 403) {
          onRefreshSession?.();
        }
        setToggleErrorKey(msgKey);
      }
    } finally {
      if (toggleSubmitSeqRef.current === submitSeq && isToggleSessionCurrent(ctx)) {
        setToggleBusy(false);
      }
    }
  }

  const filteredRules = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return rules.filter((r) => {
      const menu = menuMap.get(r.config.menu);
      if (listModuleFilter !== "all" && menu?.module !== listModuleFilter) return false;
      if (listStateFilter !== "all" && r.config.state !== listStateFilter) return false;
      if (!q) return true;
      return (
        r.config.name.toLowerCase().includes(q) ||
        r.config.menu.toLowerCase().includes(q) ||
        (menu?.label ?? "").toLowerCase().includes(q) ||
        (r.config.source ?? "").toLowerCase().includes(q) ||
        (r.config.object_key ?? "").toLowerCase().includes(q)
      );
    });
  }, [rules, menuMap, listModuleFilter, listStateFilter, listSearch]);

  const filteredCoverage = useMemo(() => {
    const q = coverageSearch.trim().toLowerCase();
    return (catalog?.menus ?? []).filter((m) => {
      if (coverageModuleFilter !== "all" && m.module !== coverageModuleFilter) return false;
      const srcs = m.sources
        .map((sid) => sourceMap.get(sid))
        .filter((s): s is CatalogSource => Boolean(s));
      const connectedCount = srcs.filter((s) => isSourceConnected(s)).length;
      if (coverageStatusFilter === "ready" && connectedCount === 0) return false;
      if (coverageStatusFilter === "unready" && !(m.sources.length > 0 && connectedCount < srcs.length)) return false;
      if (coverageStatusFilter === "draft_only" && m.sources.length > 0) return false;
      if (!q) return true;
      const gapText = m.sources.length === 0 || m.gap ? t(ruleMenuGapLabelKey(m)) : "";
      const readinessText = srcs
        .filter((s) => !isSourceConnected(s))
        .map((s) => t(ruleSourceReadinessReasonKey(s.readiness_code)))
        .join(" ");
      return (
        m.path.toLowerCase().includes(q) ||
        m.label.toLowerCase().includes(q) ||
        t(m.label).toLowerCase().includes(q) ||
        m.module.toLowerCase().includes(q) ||
        t(ruleModuleLabelKey(m.module)).toLowerCase().includes(q) ||
        m.sources.some((s) => s.toLowerCase().includes(q)) ||
        gapText.toLowerCase().includes(q) ||
        readinessText.toLowerCase().includes(q)
      );
    });
  }, [catalog?.menus, sourceMap, coverageModuleFilter, coverageStatusFilter, coverageSearch, t]);

  const catalogStats = useMemo(() => {
    const menus = catalog?.menus ?? [];
    let connectedMenus = 0;
    let unreadyMenus = 0;
    let draftOnly = 0;
    for (const m of menus) {
      if (m.sources.length === 0) {
        draftOnly += 1;
        continue;
      }
      const srcs = m.sources
        .map((sid) => sourceMap.get(sid))
        .filter((s): s is CatalogSource => Boolean(s));
      if (srcs.some((s) => isSourceConnected(s))) connectedMenus += 1;
      else unreadyMenus += 1;
    }
    return { total: menus.length, connectedMenus, unreadyMenus, draftOnly };
  }, [catalog?.menus, sourceMap]);

  function resolveUserLabel(userId: string): string {
    const acc = accountMap.get(userId);
    if (!acc) return userId.slice(0, 8);
    return `${acc.display_name} (${acc.login_name})`;
  }

  const activePreview =
    editorOpen &&
    siteId !== null &&
    canManageRouting &&
    previewSnapshot &&
    previewSnapshot.siteId === siteId &&
    previewSnapshot.contextKey === previewContextKey
      ? previewSnapshot
      : null;

  const activePreviewError =
    editorOpen &&
    siteId !== null &&
    canManageRouting &&
    previewErrorState &&
    previewErrorState.siteId === siteId &&
    previewErrorState.contextKey === previewContextKey
      ? previewErrorState
      : null;

  const noticeText = noticeState
    ? noticeState.kind === "saved"
      ? t("Aturan notifikasi tersimpan: {name} (v{version}, {state}).", {
          name: noticeState.name,
          version: number(noticeState.version),
          state: t(ruleStateLabelKey(noticeState.state)),
        })
      : t("Status aturan diperbarui: {name} → {state} (v{version}).", {
          name: noticeState.name,
          state: t(ruleStateLabelKey(noticeState.state)),
          version: number(noticeState.version),
        })
    : "";

  return (
    <div className="module-workspace" data-testid="notification-rules-workspace">
      <WorkspacePanel title="Aturan notifikasi lintas modul" source="PostgreSQL">
        <div className="workspace-fields">
          <p className="meta">
            {t("Satu editor aturan untuk seluruh modul dan menu MES. Semua sumber, operator, satuan, dan penerima mengikuti katalog server; tidak ada aturan aktif bawaan, broadcast ke seluruh site, atau kanal eksternal.")}
          </p>

          {siteId === null ? (
            <p className="empty" role="status">{t("Tidak ada site yang ditugaskan untuk akun ini.")}</p>
          ) : !canManageRouting ? (
            <p className="empty" role="status">
              {t("Pengelolaan aturan notifikasi memerlukan izin routing.manage pada site ini.")}
            </p>
          ) : catalogQuery.error || rulesQuery.error ? (
            <div className="alert" role="alert">
              <span>{t(catalogQuery.error || rulesQuery.error || "Gagal memuat katalog aturan notifikasi.")}</span>{" "}
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  catalogQuery.refresh();
                  rulesQuery.refresh();
                  historyQuery.refresh();
                }}
              >
                {t("Coba lagi")}
              </button>
            </div>
          ) : !catalog || !rulesQuery.data ? (
            <LoadStatus label="Memuat katalog dan aturan notifikasi…" />
          ) : (
            <>
              <dl className="workflow-facts">
                <div>
                  <dt>{t("Cakupan menu MES")}</dt>
                  <dd>
                    <strong>{number(catalogStats.total)}</strong> {t("menu")} · {number(catalogStats.connectedMenus)}{" "}
                    {t("terhubung")} · {number(catalogStats.unreadyMenus)} {t("belum terhubung")} ·{" "}
                    {number(catalogStats.draftOnly)} {t("draf saja")}
                  </dd>
                </div>
                <div>
                  <dt>{t("Aturan tersimpan")}</dt>
                  <dd>
                    <strong>{number(rules.length)}</strong> ({number(rules.filter((r) => r.config.state === "active").length)}{" "}
                    {t("Aktif")} · {number(rules.filter((r) => r.config.state === "draft").length)} {t("Draf")})
                  </dd>
                </div>
                <div>
                  <dt>{t("Site aktif")}</dt>
                  <dd>#{number(siteId)}</dd>
                </div>
              </dl>

              <div className="form-actions rules-toolbar">
                <button
                  type="button"
                  className="primary"
                  onClick={() => openNewRule()}
                  data-testid="btn-new-notification-rule"
                >
                  {t("Buat aturan notifikasi")}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={rulesQuery.refreshing || catalogQuery.refreshing}
                  onClick={() => {
                    setConflict(false);
                    catalogQuery.refresh();
                    rulesQuery.refresh();
                    historyQuery.refresh();
                  }}
                >
                  {t("Muat ulang")}
                </button>
                {canReadAudit && onOpenAudit && (
                  <button type="button" className="secondary" onClick={onOpenAudit}>
                    {t("Lihat audit konfigurasi")}
                  </button>
                )}
              </div>

              {noticeText && (
                <p className="notice" role="status" data-testid="rules-notice">
                  {noticeText}
                </p>
              )}

              {editorOpen && (
                <form
                  className="admin-form"
                  onSubmit={handleSave}
                  noValidate
                  aria-labelledby={`${id}-editor-heading`}
                  data-testid="notification-rule-form"
                >
                  <h3 id={`${id}-editor-heading`} ref={editorHeadingRef} tabIndex={-1}>
                    {editingRule
                      ? t("Ubah aturan notifikasi · {name} (v{version})", {
                          name: editingRule.config.name,
                          version: number(editingRule.version),
                        })
                      : t("Buat aturan notifikasi baru")}
                  </h3>
                  <p className="meta">
                    {t("Pilih modul dan menu mana pun di MES. Simpan sebagai draf terlebih dahulu, jalankan pratinjau tanpa mengirim notifikasi, lalu aktifkan bila sumber sudah siap.")}
                  </p>

                  <div className="fields">
                    <label htmlFor={`${id}-rule-module`}>
                      {t("Filter modul")}
                      <select
                        id={`${id}-rule-module`}
                        value={formModule}
                        disabled={busy}
                        onChange={(e) => {
                          const nextMod = e.target.value;
                          setFormModule(nextMod);
                          const matching = nextMod === "all"
                            ? catalog.menus
                            : catalog.menus.filter((m) => m.module === nextMod);
                          if (matching.length && !matching.some((m) => m.path === menuPath)) {
                            handleMenuChange(matching[0].path);
                          }
                        }}
                      >
                        <option value="all">{t("Semua modul ({count})", { count: number(catalog.menus.length) })}</option>
                        {moduleList.map((mod) => (
                          <option key={mod} value={mod}>
                            {t(ruleModuleLabelKey(mod))} (
                            {number(catalog.menus.filter((m) => m.module === mod).length)})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label htmlFor={`${id}-rule-menu`}>
                      {t("Menu MES")} *
                      <select
                        id={`${id}-rule-menu`}
                        value={menuPath}
                        disabled={busy}
                        aria-invalid={invalidFields.menu ? "true" : "false"}
                        aria-describedby={[invalidFields.menu ? `${id}-err-menu` : "", selectedMenu && selectedMenu.sources.length === 0 ? `${id}-gap-note` : ""].filter(Boolean).join(" ") || undefined}
                        onChange={(e) => {
                          clearFieldError("menu");
                          handleMenuChange(e.target.value);
                        }}
                      >
                        {menusForModule.map((m) => {
                          const mSources = m.sources
                            .map((sid) => sourceMap.get(sid))
                            .filter((s): s is CatalogSource => Boolean(s));
                          const mConnected = mSources.filter((s) => isSourceConnected(s)).length;
                          const suffix =
                            m.sources.length === 0 || mConnected === 0
                              ? ` — ${t("Belum terhubung")}`
                              : mConnected < mSources.length
                                ? ` — ${t("Sebagian terhubung")}`
                                : "";
                          return (
                            <option key={m.path} value={m.path}>
                              {t(ruleModuleLabelKey(m.module))} · {t(m.label)} ({m.path})
                              {suffix}
                            </option>
                          );
                        })}
                      </select>
                      {invalidFields.menu && (
                        <small id={`${id}-err-menu`} className="field-error">{t(invalidFields.menu)}</small>
                      )}
                    </label>

                    <label htmlFor={`${id}-rule-name`}>
                      {t("Nama aturan")} *
                      <input
                        id={`${id}-rule-name`}
                        type="text"
                        required
                        maxLength={140}
                        value={ruleName}
                        disabled={busy}
                        aria-invalid={invalidFields.name ? "true" : "false"}
                        aria-describedby={invalidFields.name ? `${id}-err-name` : undefined}
                        placeholder={t("Contoh: Stok lot rendah atau WO mendekati tenggat")}
                        onChange={(e) => {
                          clearFieldError("name");
                          setRuleName(e.target.value);
                        }}
                      />
                      {invalidFields.name && (
                        <small id={`${id}-err-name`} className="field-error">{t(invalidFields.name)}</small>
                      )}
                    </label>
                  </div>

                  {selectedMenu && selectedMenu.sources.length === 0 && (
                    <div id={`${id}-gap-note`} className="rules-gap-note" role="status" data-testid="rule-gap-banner">
                      <strong>{t("Belum terhubung (draf saja)")}</strong>
                      <p>{t(ruleMenuGapLabelKey(selectedMenu))}</p>
                    </div>
                  )}

                  {selectedSource && !isSourceReady && (
                    <div
                      className="rules-gap-note"
                      role="status"
                      data-testid="rule-unready-banner"
                      data-readiness-code={selectedSource.readiness_code ?? ""}
                    >
                      <strong>{t("Belum terhubung — {source}", { source: selectedSource.id })}</strong>
                      <p>{t(ruleSourceReadinessReasonKey(selectedSource.readiness_code))}</p>
                      <p className="meta">
                        {t("Simpan sebagai draf terlebih dahulu; aktivasi dibuka setelah prasyarat keterhubungan site terpenuhi.")}
                      </p>
                    </div>
                  )}

                  {selectedSource && isSourceReady && (
                    <div className="workflow-message" data-testid="rule-connected-note">
                      <strong>{t("Terhubung — {source}", { source: selectedSource.id })}</strong>
                      <p className="meta">
                        {t("Relasi server di site ini tersedia sehingga aturan dapat diaktifkan. Status terhubung tidak menjamin ada data cocok atau penerima saat ini; jalankan pratinjau untuk memeriksa sampel yang dapat Anda baca.")}
                      </p>
                    </div>
                  )}

                  <div className="fields">
                    <label htmlFor={`${id}-rule-source`}>
                      {t("Sumber kejadian / metrik")}
                      <select
                        id={`${id}-rule-source`}
                        value={sourceId}
                        disabled={busy}
                        aria-invalid={invalidFields.source ? "true" : "false"}
                        aria-describedby={[invalidFields.source ? `${id}-err-source` : "", selectedSource ? `${id}-source-origin` : ""].filter(Boolean).join(" ") || undefined}
                        onChange={(e) => {
                          clearFieldError("source");
                          handleSourceChange(e.target.value);
                        }}
                      >
                        <option value="">{t("Tanpa sumber (simpan sebagai draf)")}</option>
                        {availableSources.map((src) => (
                          <option key={src.id} value={src.id}>
                            {src.id} · {t(ruleSourceKindLabelKey(src.kind))} ({t(ruleUnitLabelKey(src.unit))}) —{" "}
                            {t(isSourceConnected(src) ? "Terhubung" : "Belum terhubung")}
                          </option>
                        ))}
                      </select>
                      {invalidFields.source && (
                        <small id={`${id}-err-source`} className="field-error">{t(invalidFields.source)}</small>
                      )}
                    </label>

                    {selectedSource && (
                      <>
                        <label htmlFor={`${id}-rule-operator`}>
                          {t("Operator kondisi")} *
                          <select
                            id={`${id}-rule-operator`}
                            value={operator}
                            disabled={busy}
                            aria-invalid={invalidFields.operator ? "true" : "false"}
                            aria-describedby={invalidFields.operator ? `${id}-err-operator` : undefined}
                            onChange={(e) => {
                              clearFieldError("operator");
                              setOperator(e.target.value);
                              invalidatePreview();
                            }}
                          >
                            {selectedSource.operators.map((op) => (
                              <option key={op} value={op}>
                                {t(ruleOperatorLabelKey(op))}
                              </option>
                            ))}
                          </select>
                          {invalidFields.operator && (
                            <small id={`${id}-err-operator`} className="field-error">{t(invalidFields.operator)}</small>
                          )}
                        </label>

                        <label htmlFor={`${id}-rule-value`}>
                          {t("Nilai kondisi")} ({t(ruleUnitLabelKey(selectedSource.unit))}) *
                          {selectedSource.values.length > 0 ? (
                            <select
                              id={`${id}-rule-value`}
                              value={valueInput}
                              disabled={busy}
                              aria-invalid={invalidFields.value ? "true" : "false"}
                              aria-describedby={invalidFields.value ? `${id}-err-value` : undefined}
                              onChange={(e) => {
                                clearFieldError("value");
                                setValueInput(e.target.value);
                                invalidatePreview();
                              }}
                            >
                              {selectedSource.values.map((val) => (
                                <option key={val} value={val}>
                                  {val}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              id={`${id}-rule-value`}
                              type="number"
                              step="any"
                              required
                              value={valueInput}
                              disabled={busy}
                              aria-invalid={invalidFields.value ? "true" : "false"}
                              aria-describedby={invalidFields.value ? `${id}-err-value` : undefined}
                              placeholder={t(ruleUnitLabelKey(selectedSource.unit))}
                              onChange={(e) => {
                                clearFieldError("value");
                                setValueInput(e.target.value);
                                invalidatePreview();
                              }}
                            />
                          )}
                          {invalidFields.value && (
                            <small id={`${id}-err-value`} className="field-error">{t(invalidFields.value)}</small>
                          )}
                        </label>

                        <label htmlFor={`${id}-rule-object-key`}>
                          {t("Kunci objek spesifik (opsional)")}
                          <input
                            id={`${id}-rule-object-key`}
                            type="text"
                            maxLength={140}
                            value={objectKey}
                            disabled={busy}
                            aria-invalid="false"
                            placeholder={t("Kosongkan untuk semua objek di site ini")}
                            onChange={(e) => {
                              setObjectKey(e.target.value);
                              invalidatePreview();
                            }}
                          />
                        </label>
                      </>
                    )}
                  </div>

                  {selectedSource && (
                    <p id={`${id}-source-origin`} className="meta" data-testid="rule-source-origin">
                      {t("Asal data: {origin} · Izin baca wajib: {permission} · Satuan: {unit}", {
                        origin: t(ruleSourceOriginLabelKey(selectedSource.id)),
                        permission: selectedSource.permission,
                        unit: t(ruleUnitLabelKey(selectedSource.unit)),
                      })}
                    </p>
                  )}

                  <div className="fields">
                    <label htmlFor={`${id}-rule-recipient`}>
                      {t("Penerima notifikasi")} *
                      <select
                        id={`${id}-rule-recipient`}
                        value={recipient}
                        disabled={busy}
                        aria-invalid={invalidFields.recipient ? "true" : "false"}
                        aria-describedby={invalidFields.recipient ? `${id}-err-recipient` : undefined}
                        onChange={(e) => {
                          clearFieldError("recipient");
                          const next = e.target.value as RuleRecipientType;
                          setRecipient(next);
                          if (next !== "pic") setPicId("");
                          if (next !== "assigned_role") setRoleCode("");
                          else if (!roleCode && catalog.roles?.length) setRoleCode(catalog.roles[0]);
                          invalidatePreview();
                        }}
                      >
                        {allowedRecipients.map((rc) => (
                          <option key={rc} value={rc}>
                            {t(recipientReasonLabelKey(rc))}
                          </option>
                        ))}
                      </select>
                      {invalidFields.recipient && (
                        <small id={`${id}-err-recipient`} className="field-error">{t(invalidFields.recipient)}</small>
                      )}
                    </label>

                    {recipient === "pic" && (
                      <label htmlFor={`${id}-rule-pic`}>
                        {t("PIC khusus aturan (opsional)")}
                        <select
                          id={`${id}-rule-pic`}
                          value={picId}
                          disabled={busy}
                          aria-invalid="false"
                          onChange={(e) => {
                            setPicId(e.target.value);
                            invalidatePreview();
                          }}
                        >
                          <option value="">{t("Gunakan PIC bawaan site")}</option>
                          {accounts.map((acc) => (
                            <option key={acc.user_id} value={acc.user_id}>
                              {acc.display_name} ({acc.login_name}) · {t(siteRoleLabelKey(acc.role))}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    {recipient === "assigned_role" && (
                      <label htmlFor={`${id}-rule-role`}>
                        {t("Peran site penerima")} *
                        <select
                          id={`${id}-rule-role`}
                          value={roleCode}
                          disabled={busy}
                          aria-invalid={invalidFields.role ? "true" : "false"}
                          aria-describedby={invalidFields.role ? `${id}-err-role` : undefined}
                          onChange={(e) => {
                            clearFieldError("role");
                            setRoleCode(e.target.value);
                            invalidatePreview();
                          }}
                        >
                          {(catalog.roles ?? []).map((rc) => (
                            <option key={rc} value={rc}>
                              {t(siteRoleLabelKey(rc))}
                            </option>
                          ))}
                        </select>
                        {invalidFields.role && (
                          <small id={`${id}-err-role`} className="field-error">{t(invalidFields.role)}</small>
                        )}
                      </label>
                    )}

                    <label htmlFor={`${id}-rule-priority`}>
                      {t("Prioritas")}
                      <select
                        id={`${id}-rule-priority`}
                        value={priority}
                        disabled={busy}
                        aria-invalid="false"
                        onChange={(e) => setPriority(e.target.value as RulePriority)}
                      >
                        {catalog.priorities.map((pr) => (
                          <option key={pr} value={pr}>
                            {t(rulePriorityLabelKey(pr))}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label htmlFor={`${id}-rule-escalate_minutes`}>
                      {t("Eskalasi (menit, opsional)")}
                      <input
                        id={`${id}-rule-escalate_minutes`}
                        type="number"
                        min={1}
                        max={43200}
                        step={1}
                        value={escalateMinutes}
                        disabled={busy}
                        aria-invalid={invalidFields.escalate_minutes ? "true" : "false"}
                        aria-describedby={invalidFields.escalate_minutes ? `${id}-err-escalate` : undefined}
                        placeholder={t("Kosong = tanpa eskalasi")}
                        onChange={(e) => {
                          clearFieldError("escalate_minutes");
                          setEscalateMinutes(e.target.value);
                          invalidatePreview();
                        }}
                      />
                      {invalidFields.escalate_minutes && (
                        <small id={`${id}-err-escalate`} className="field-error">{t(invalidFields.escalate_minutes)}</small>
                      )}
                    </label>

                    <label htmlFor={`${id}-rule-state`}>
                      {t("Status aturan")}
                      <select
                        id={`${id}-rule-state`}
                        value={ruleState}
                        disabled={busy}
                        aria-invalid={invalidFields.state ? "true" : "false"}
                        aria-describedby={invalidFields.state ? `${id}-err-state` : undefined}
                        onChange={(e) => {
                          clearFieldError("state");
                          setRuleState(e.target.value as RuleState);
                        }}
                      >
                        <option value="draft">{t(ruleStateLabelKey("draft"))}</option>
                        <option value="active" disabled={!canActivate}>
                          {t(ruleStateLabelKey("active"))}
                          {!canActivate ? ` (${t("Belum terhubung")})` : ""}
                        </option>
                        <option value="disabled">{t(ruleStateLabelKey("disabled"))}</option>
                      </select>
                      {invalidFields.state && (
                        <small id={`${id}-err-state`} className="field-error">{t(invalidFields.state)}</small>
                      )}
                    </label>

                    <label htmlFor={`${id}-rule-reason`}>
                      {t("Alasan perubahan (wajib)")} *
                      <input
                        id={`${id}-rule-reason`}
                        type="text"
                        required
                        maxLength={250}
                        value={reason}
                        disabled={busy}
                        aria-invalid={invalidFields.reason ? "true" : "false"}
                        aria-describedby={invalidFields.reason ? `${id}-err-reason` : undefined}
                        onChange={(e) => {
                          clearFieldError("reason");
                          setReason(e.target.value);
                        }}
                      />
                      {invalidFields.reason && (
                        <small id={`${id}-err-reason`} className="field-error">{t(invalidFields.reason)}</small>
                      )}
                    </label>
                  </div>

                  {formErrorKey && (
                    <div className="alert" role="alert" data-testid="rule-form-error">
                      <span>{t(formErrorKey)}</span>
                      {conflict && (
                        <>
                          {" "}
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => {
                              setConflict(false);
                              setFormErrorKey("");
                              rulesQuery.refresh();
                              closeEditor();
                            }}
                          >
                            {t("Muat ulang versi terbaru")}
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  {activePreviewError && (
                    <p className="alert" role="alert" data-testid="rule-preview-error">
                      {t(activePreviewError.messageKey)}
                    </p>
                  )}

                  <div className="form-actions">
                    <PendingButton type="submit" className="primary" busy={busy} data-testid="btn-save-notification-rule">
                      {t("Simpan aturan")}
                    </PendingButton>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy || !selectedSource}
                      aria-busy={previewBusy || undefined}
                      onClick={() => void handlePreview()}
                      data-testid="btn-preview-notification-rule"
                    >
                      {previewBusy ? (
                        <>
                          <span className="activity-spinner" aria-hidden="true" />
                          {t("Memuat pratinjau…")}
                        </>
                      ) : (
                        t("Pratinjau tanpa mengirim")
                      )}
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={closeEditor}
                      data-testid="btn-cancel-notification-rule"
                    >
                      {t("Batal")}
                    </button>
                  </div>

                  {activePreview && (() => {
                    const previewResult = activePreview.response;
                    const previewCfg = activePreview.config;
                    const previewStatus = resolvePreviewMatchStatus(previewResult);
                    const previewMenuObj = menuMap.get(previewCfg.menu);
                    const previewMenuLabel = previewMenuObj
                      ? `${t(previewMenuObj.label)} (${previewCfg.menu})`
                      : previewCfg.menu;
                    return (
                      <section
                        className="rules-preview"
                        aria-label={t("Hasil pratinjau aturan")}
                        data-testid="rule-preview-panel"
                        data-preview-status={previewStatus}
                        data-preview-readiness-code={previewResult.readiness_code ?? ""}
                        data-preview-site={String(activePreview.siteId)}
                        data-preview-menu={previewCfg.menu}
                        data-preview-source={previewCfg.source ?? ""}
                        data-preview-value={previewCfg.value === null || previewCfg.value === undefined ? "" : String(previewCfg.value)}
                        data-preview-recipient={previewCfg.recipient}
                      >
                        <h4>{t("Hasil pratinjau (tidak mengirim notifikasi)")}</h4>
                        <p className="meta" data-testid="rule-preview-context">
                          {t("Konteks pratinjau: Site #{site} · {menu} · {condition} · {recipient}", {
                            site: number(activePreview.siteId),
                            menu: previewMenuLabel,
                            condition: summarizeCondition(previewCfg, t),
                            recipient: summarizeConfigRecipient(previewCfg, resolveUserLabel, t),
                          })}
                        </p>
                        <p className="meta">
                          {t("Pratinjau hanya mengambil sampel objek yang dapat Anda baca saat ini (maks. 50) dan tidak mengubah database maupun mengirim kotak masuk.")}
                        </p>
                        {previewStatus === "not_connected" ? (
                          <div className="rules-gap-note" role="status" data-testid="preview-status-not-connected">
                            <strong>{t("Belum terhubung")}</strong>
                            <p>
                              {previewResult.readiness_code
                                ? t(ruleSourceReadinessReasonKey(previewResult.readiness_code))
                                : t(ruleMenuGapLabelKey(selectedMenu ?? { path: menuPath, gap: previewResult.gap, gap_code: previewResult.gap_code }))}
                            </p>
                          </div>
                        ) : previewStatus === "no_visible_match" ? (
                          <div className="workflow-message" role="status" data-testid="preview-status-no-visible-match">
                            <strong>{t("Terhubung — tidak ada data cocok yang dapat Anda baca")}</strong>
                            <p>
                              {t("Sumber data sudah terhubung di site ini, tetapi tidak ada sampel yang dapat Anda baca yang memenuhi kondisi saat ini. Hasil ini tidak mengungkapkan apakah ada objek di luar izin baca Anda.")}
                            </p>
                          </div>
                        ) : (
                          <>
                            <p className="notice" role="status" data-testid="preview-status-matched">
                              {t("Terhubung — {count} objek cocok pada sampel yang dapat Anda baca.", {
                                count: number(previewResult.matches.length),
                              })}
                            </p>
                            {previewResult.truncated && (
                              <p className="meta" role="status">{t("Daftar pratinjau dipotong pada 50 objek pertama.")}</p>
                            )}
                            <Grid
                              caption="Hasil pratinjau aturan"
                              headers={["Kunci objek", "Nilai saat ini", "Penerima memenuhi syarat"]}
                            >
                              {previewResult.matches.map((m) => (
                                <tr key={`${m.object_key}:${String(m.value)}`}>
                                  <th scope="row"><code>{m.object_key}</code></th>
                                  <td>{m.value === null || m.value === undefined ? "—" : String(m.value)}</td>
                                  <td>
                                    {m.recipients.length > 0
                                      ? m.recipients
                                          .map((rc) => `${resolveUserLabel(rc.user_id)} (${t(recipientReasonLabelKey(rc.reason))})`)
                                          .join(", ")
                                      : t("Tidak ada penerima aktif yang berwenang")}
                                  </td>
                                </tr>
                              ))}
                            </Grid>
                          </>
                        )}
                      </section>
                    );
                  })()}
                </form>
              )}

              {toggleTarget && siteId !== null && canManageRouting && toggleTarget.siteId === siteId && (() => {
                const toggleCtx: ToggleSessionContext = {
                  sessionId: toggleTarget.sessionId,
                  siteId: toggleTarget.siteId,
                  ruleId: toggleTarget.rule.id,
                  nextState: toggleTarget.nextState,
                };
                const activeConflict = matchesToggleConflict(toggleConflict, toggleCtx) ? toggleConflict : null;
                const effectiveRule =
                  activeConflict?.phase === "loaded" &&
                  activeConflict.latestRule &&
                  activeConflict.latestRule.id === toggleTarget.rule.id
                    ? activeConflict.latestRule
                    : toggleTarget.rule;
                const alreadyInDesiredState = Boolean(
                  activeConflict?.phase === "loaded" &&
                  activeConflict.latestRule &&
                  activeConflict.latestRule.config.state === toggleTarget.nextState,
                );
                const latestBlockedByReadiness = Boolean(
                  activeConflict?.phase === "loaded" &&
                  activeConflict.latestRule &&
                  toggleTarget.nextState === "active" &&
                  !activeConflict.latestCanActivate,
                );
                const latestMissing = Boolean(
                  activeConflict?.phase === "loaded" &&
                  !activeConflict.permissionRevoked &&
                  !activeConflict.latestRule,
                );
                const canConfirmConflictMutation = Boolean(
                  activeConflict?.phase === "loaded" &&
                  !activeConflict.permissionRevoked &&
                  activeConflict.latestRule &&
                  activeConflict.latestRule.id === toggleTarget.rule.id &&
                  !alreadyInDesiredState &&
                  !latestBlockedByReadiness,
                );
                const changeRows =
                  activeConflict?.phase === "loaded" && activeConflict.latestRule
                    ? buildRuleChangeRows(
                        activeConflict.originalRule,
                        activeConflict.latestRule,
                        menuMap,
                        resolveUserLabel,
                        t,
                        number,
                      )
                    : [];
                const submitBlockedByConflict = Boolean(
                  activeConflict &&
                  (!canConfirmConflictMutation || !activeConflict.confirmedLatest),
                );
                return (
                  <form
                    className="admin-form"
                    onSubmit={handleQuickToggle}
                    noValidate
                    aria-labelledby={`${id}-toggle-heading`}
                    data-testid="rule-toggle-form"
                    data-toggle-session={String(toggleTarget.sessionId)}
                    data-toggle-site={String(toggleTarget.siteId)}
                    data-toggle-rule-id={toggleTarget.rule.id}
                    data-toggle-next-state={toggleTarget.nextState}
                  >
                    <h3 id={`${id}-toggle-heading`} ref={toggleHeadingRef} tabIndex={-1}>
                      {t("{action} aturan: {name}", {
                        action: t(toggleTarget.nextState === "active" ? "Aktifkan" : "Nonaktifkan"),
                        name: effectiveRule.config.name,
                      })}
                    </h3>
                    <div className="fields">
                      <label htmlFor={`${id}-toggle-reason`}>
                        {t("Alasan perubahan (wajib)")} *
                        <input
                          id={`${id}-toggle-reason`}
                          type="text"
                          required
                          maxLength={250}
                          value={toggleReason}
                          disabled={toggleBusy || Boolean(activeConflict?.permissionRevoked)}
                          aria-invalid={toggleErrorKey ? "true" : "false"}
                          aria-describedby={toggleErrorKey ? `${id}-err-toggle` : undefined}
                          onChange={(e) => {
                            setToggleReason(e.target.value);
                            setToggleErrorKey("");
                          }}
                        />
                      </label>
                    </div>

                    {activeConflict && (
                      <div
                        className="alert"
                        role="alert"
                        data-testid="rule-toggle-conflict"
                        data-conflict-phase={activeConflict.phase}
                        data-conflict-rule-id={activeConflict.ruleId}
                        data-permission-revoked={activeConflict.permissionRevoked ? "true" : "false"}
                      >
                        <p>
                          <strong>{t(activeConflict.messageKey)}</strong>
                        </p>
                        <p>
                          {t("Konflik versi aturan: aturan telah berubah sejak daftar dimuat. Muat aturan terbaru untuk meninjau perubahan sebelum mengonfirmasi ulang.")}
                        </p>

                        {(activeConflict.phase === "detected" || activeConflict.phase === "load_error") && (
                          <div className="form-actions">
                            <button
                              type="button"
                              className="secondary"
                              onClick={() => void handleReloadLatestForToggle()}
                              data-testid="btn-toggle-reload-latest"
                            >
                              {t("Muat aturan terbaru")}
                            </button>
                          </div>
                        )}

                        {activeConflict.phase === "loading" && (
                          <p className="meta">{t("Memuat aturan terbaru…")}</p>
                        )}

                        {activeConflict.phase === "load_error" && activeConflict.loadErrorKey && (
                          <p className="meta" data-testid="toggle-conflict-load-error">
                            {t(activeConflict.loadErrorKey)}
                          </p>
                        )}

                        {activeConflict.phase === "loaded" && activeConflict.permissionRevoked && (
                          <p data-testid="toggle-conflict-permission-revoked">
                            {t("Izin routing.manage pada site ini tidak lagi tersedia. Mutasi status aturan dibatalkan.")}
                          </p>
                        )}

                        {latestMissing && (
                          <p data-testid="toggle-conflict-missing">
                            {t("Aturan ini tidak lagi ditemukan pada daftar aturan terbaru site ini.")}
                          </p>
                        )}

                        {activeConflict.phase === "loaded" && activeConflict.latestRule && (
                          <div data-testid="toggle-conflict-diff">
                            <p>
                              <strong>
                                {t("Perubahan relevan pada server (v{from} → v{to})", {
                                  from: number(activeConflict.originalRule.version),
                                  to: number(activeConflict.latestRule.version),
                                })}
                              </strong>
                            </p>
                            {changeRows.length > 0 ? (
                              <ul>
                                {changeRows.map((row) => (
                                  <li key={row.id} data-diff-field={row.id}>
                                    <strong>{t(row.labelKey)}:</strong> {row.before} → {row.after}
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <p className="meta">{t("Tidak ada perbedaan konfigurasi selain nomor versi.")}</p>
                            )}
                            {activeConflict.latestRule.reason && (
                              <p className="meta" data-testid="toggle-conflict-server-reason">
                                <strong>{t("Alasan pembaruan terakhir di server")}:</strong>{" "}
                                {activeConflict.latestRule.reason}
                              </p>
                            )}

                            {alreadyInDesiredState ? (
                              <p data-testid="toggle-conflict-already-state">
                                {t("Aturan pada server sudah berstatus {state} (v{version}). Tidak perlu mengubah status lagi.", {
                                  state: t(ruleStateLabelKey(activeConflict.latestRule.config.state)),
                                  version: number(activeConflict.latestRule.version),
                                })}
                              </p>
                            ) : latestBlockedByReadiness ? (
                              <p data-testid="toggle-conflict-unready">
                                {t("Versi terbaru aturan belum terhubung penuh pada site ini sehingga tidak dapat diaktifkan.")}
                              </p>
                            ) : (
                              <label className="production-checkbox" htmlFor={`${id}-toggle-confirm`}>
                                <input
                                  id={`${id}-toggle-confirm`}
                                  type="checkbox"
                                  checked={activeConflict.confirmedLatest}
                                  disabled={toggleBusy}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    setToggleConflict((prev) =>
                                      matchesToggleConflict(prev, toggleCtx)
                                        ? { ...prev, confirmedLatest: checked }
                                        : prev,
                                    );
                                    if (checked) setToggleErrorKey("");
                                  }}
                                  data-testid="toggle-conflict-confirm"
                                />
                                <span>
                                  {t("Saya telah meninjau aturan terbaru (v{version}) dan mengonfirmasi untuk melanjutkan perubahan status.", {
                                    version: number(activeConflict.latestRule.version),
                                  })}
                                </span>
                              </label>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {toggleErrorKey && (
                      <p id={`${id}-err-toggle`} className="alert" role="alert" data-testid="rule-toggle-error">
                        {t(toggleErrorKey)}
                      </p>
                    )}

                    <div className="form-actions">
                      {!activeConflict?.permissionRevoked && !latestMissing && !alreadyInDesiredState && !latestBlockedByReadiness && (
                        <PendingButton
                          type="submit"
                          className="primary"
                          busy={toggleBusy}
                          disabled={submitBlockedByConflict}
                          data-testid="btn-submit-quick-toggle"
                        >
                          {activeConflict?.phase === "loaded" && activeConflict.latestRule
                            ? t("Konfirmasi ulang: {action} aturan (v{version})", {
                                action: t(toggleTarget.nextState === "active" ? "Aktifkan" : "Nonaktifkan"),
                                version: number(activeConflict.latestRule.version),
                              })
                            : t(toggleTarget.nextState === "active" ? "Aktifkan aturan" : "Nonaktifkan aturan")}
                        </PendingButton>
                      )}
                      <button
                        type="button"
                        className="secondary"
                        onClick={resetToggleSession}
                        data-testid="btn-cancel-quick-toggle"
                      >
                        {t("Batal")}
                      </button>
                    </div>
                  </form>
                );
              })()}

              <div className="fields">
                <label htmlFor={`${id}-filter-mod`}>
                  {t("Filter modul")}
                  <select
                    id={`${id}-filter-mod`}
                    value={listModuleFilter}
                    onChange={(e) => setListModuleFilter(e.target.value)}
                  >
                    <option value="all">{t("Semua modul")}</option>
                    {moduleList.map((mod) => (
                      <option key={mod} value={mod}>{t(ruleModuleLabelKey(mod))}</option>
                    ))}
                  </select>
                </label>
                <label htmlFor={`${id}-filter-state`}>
                  {t("Status aturan")}
                  <select
                    id={`${id}-filter-state`}
                    value={listStateFilter}
                    onChange={(e) => setListStateFilter(e.target.value as "all" | RuleState)}
                  >
                    <option value="all">{t("Semua status")}</option>
                    <option value="active">{t("Aktif")}</option>
                    <option value="draft">{t("Draf")}</option>
                    <option value="disabled">{t("Nonaktif")}</option>
                  </select>
                </label>
                <label htmlFor={`${id}-filter-search`}>
                  {t("Cari aturan")}
                  <input
                    id={`${id}-filter-search`}
                    type="search"
                    value={listSearch}
                    placeholder={t("Nama, menu, sumber, atau kunci objek")}
                    onChange={(e) => setListSearch(e.target.value)}
                  />
                </label>
              </div>

              {filteredRules.length === 0 ? (
                <p className="empty" role="status">
                  {rules.length === 0
                    ? t("Belum ada aturan notifikasi tersimpan untuk site ini.")
                    : t("Tidak ada aturan notifikasi yang cocok dengan filter.")}
                </p>
              ) : (
                <Grid
                  caption="Daftar aturan notifikasi tersimpan"
                  headers={[
                    "Nama aturan",
                    "Modul & menu",
                    "Sumber & kondisi",
                    "Penerima",
                    "Prioritas & eskalasi",
                    "Status",
                    "Versi & pembaruan",
                    "Tindakan",
                  ]}
                >
                  {filteredRules.map((r) => {
                    const menu = menuMap.get(r.config.menu);
                    const src = r.config.source ? sourceMap.get(r.config.source) : null;
                    const rowCanActivate = Boolean(menu && menu.sources.length > 0 && src && isSourceConnected(src));
                    const recipientDetail =
                      r.config.recipient === "pic" && r.config.pic_id
                        ? `${t(recipientReasonLabelKey("pic"))}: ${resolveUserLabel(r.config.pic_id)}`
                        : r.config.recipient === "assigned_role" && r.config.role
                          ? `${t(recipientReasonLabelKey("assigned_role"))}: ${t(siteRoleLabelKey(r.config.role))}`
                          : t(recipientReasonLabelKey(r.config.recipient));
                    return (
                      <tr
                        key={r.id}
                        data-rule-id={r.id}
                        data-rule-menu={r.config.menu}
                        data-rule-state={r.config.state}
                      >
                        <th scope="row">
                          {r.config.name}
                          <div className="meta">{r.reason}</div>
                        </th>
                        <td>
                          <div>{menu ? `${t(ruleModuleLabelKey(menu.module))} · ${t(menu.label)}` : r.config.menu}</div>
                          <small className="meta"><code>{r.config.menu}</code></small>
                        </td>
                        <td>
                          <code>{summarizeCondition(r.config, t)}</code>
                          {menu && menu.sources.length === 0 && (
                            <div className="meta">{t("Belum terhubung (draf saja)")}</div>
                          )}
                          {src && !isSourceConnected(src) && (
                            <div className="meta">
                              {t("Belum terhubung")}: {t(ruleSourceReadinessReasonKey(src.readiness_code))}
                            </div>
                          )}
                        </td>
                        <td>{recipientDetail}</td>
                        <td>
                          <span className={`priority-badge priority-${r.config.priority}`}>
                            {t(rulePriorityLabelKey(r.config.priority))}
                          </span>
                          {r.config.escalate_minutes ? (
                            <div className="meta">
                              {t("Eskalasi {minutes} mnt", { minutes: number(r.config.escalate_minutes) })}
                            </div>
                          ) : null}
                        </td>
                        <td>
                          <span
                            className={`status ${
                              r.config.state === "active"
                                ? "PASS"
                                : r.config.state === "disabled"
                                  ? "TEST_NG"
                                  : "status-warning"
                            }`}
                          >
                            {t(ruleStateLabelKey(r.config.state))}
                          </span>
                        </td>
                        <td>
                          <div>v{number(r.version)}</div>
                          <small className="meta">{formatDateTime(r.updated_at, locale)}</small>
                        </td>
                        <td>
                          <div className="row-actions">
                            <button
                              type="button"
                              className="text-action"
                              aria-label={`${t("Ubah aturan")} ${r.config.name}`}
                              onClick={() => openEditRule(r)}
                            >
                              {t("Ubah")}
                            </button>
                            {r.config.state === "active" ? (
                              <button
                                type="button"
                                className="text-action"
                                aria-label={`${t("Nonaktifkan")} ${r.config.name}`}
                                onClick={() => openQuickToggle(r, "disabled")}
                              >
                                {t("Nonaktifkan")}
                              </button>
                            ) : rowCanActivate ? (
                              <button
                                type="button"
                                className="text-action"
                                aria-label={`${t("Aktifkan")} ${r.config.name}`}
                                onClick={() => openQuickToggle(r, "active")}
                              >
                                {t("Aktifkan")}
                              </button>
                            ) : (
                              <span className="meta">{t("Draf saja")}</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </Grid>
              )}
            </>
          )}
        </div>
      </WorkspacePanel>

      {catalog && canManageRouting && (
        <>
          <WorkspacePanel title="Cakupan seluruh menu MES" source="PostgreSQL">
            <div className="workspace-fields">
              <p className="meta">
                {t("Daftar lengkap {total} menu dari katalog server. Menu yang belum memiliki adapter data operasional ditandai Belum terhubung dan hanya dapat disimpan sebagai draf.", {
                  total: number(catalogStats.total),
                })}
              </p>
              <div className="fields">
                <label htmlFor={`${id}-cov-mod`}>
                  {t("Filter modul")}
                  <select
                    id={`${id}-cov-mod`}
                    value={coverageModuleFilter}
                    onChange={(e) => setCoverageModuleFilter(e.target.value)}
                  >
                    <option value="all">{t("Semua modul")}</option>
                    {moduleList.map((mod) => (
                      <option key={mod} value={mod}>{t(ruleModuleLabelKey(mod))}</option>
                    ))}
                  </select>
                </label>
                <label htmlFor={`${id}-cov-status`}>
                  {t("Kesiapan adapter")}
                  <select
                    id={`${id}-cov-status`}
                    value={coverageStatusFilter}
                    onChange={(e) => setCoverageStatusFilter(e.target.value as "all" | "ready" | "unready" | "draft_only")}
                  >
                    <option value="all">{t("Semua menu")}</option>
                    <option value="ready">{t("Terhubung di site ini")}</option>
                    <option value="unready">{t("Ada adapter, belum terhubung penuh")}</option>
                    <option value="draft_only">{t("Belum terhubung (draf saja)")}</option>
                  </select>
                </label>
                <label htmlFor={`${id}-cov-search`}>
                  {t("Cari menu")}
                  <input
                    id={`${id}-cov-search`}
                    type="search"
                    value={coverageSearch}
                    placeholder={t("Path menu, label, atau sumber")}
                    onChange={(e) => setCoverageSearch(e.target.value)}
                  />
                </label>
              </div>
              <Grid
                caption="Cakupan seluruh menu MES"
                headers={["Modul", "Menu & path", "Sumber adapter", "Kesiapan", "Catatan / langkah lanjut", "Tindakan"]}
              >
                {filteredCoverage.map((m) => {
                  const srcs = m.sources
                    .map((sid) => sourceMap.get(sid))
                    .filter((s): s is CatalogSource => Boolean(s));
                  const connectedCount = srcs.filter((s) => isSourceConnected(s)).length;
                  const unreadySources = srcs.filter((s) => !isSourceConnected(s));
                  const coverageState =
                    m.sources.length === 0
                      ? "draft_only"
                      : connectedCount === srcs.length
                        ? "connected"
                        : connectedCount > 0
                          ? "partial"
                          : "not_connected";
                  const statusText =
                    coverageState === "draft_only"
                      ? t("Belum terhubung (draf saja)")
                      : coverageState === "connected"
                        ? t("Terhubung")
                        : coverageState === "partial"
                          ? t("Sebagian terhubung ({connected}/{total})", {
                              connected: number(connectedCount),
                              total: number(srcs.length),
                            })
                          : t("Belum terhubung");
                  const statusClass = coverageState === "connected" ? "PASS" : "status-warning";
                  const uniqueReadinessNotes = Array.from(
                    new Set(unreadySources.map((s) => t(ruleSourceReadinessReasonKey(s.readiness_code)))),
                  );
                  const noteText =
                    m.sources.length === 0 || m.gap
                      ? t(ruleMenuGapLabelKey(m))
                      : uniqueReadinessNotes.length > 0
                        ? uniqueReadinessNotes.join(" ")
                        : "—";
                  return (
                    <tr
                      key={m.path}
                      data-coverage-menu={m.path}
                      data-coverage-ready={connectedCount > 0 ? "true" : "false"}
                      data-coverage-state={coverageState}
                    >
                      <td>{t(ruleModuleLabelKey(m.module))}</td>
                      <th scope="row">
                        {t(m.label)}
                        <div className="meta"><code>{m.path}</code></div>
                      </th>
                      <td>
                        {srcs.length > 0
                          ? srcs.map((src, idx) => (
                              <span key={src.id}>
                                {idx > 0 ? ", " : ""}
                                <code>{src.id}</code> ({t(isSourceConnected(src) ? "Terhubung" : "Belum terhubung")})
                              </span>
                            ))
                          : "—"}
                      </td>
                      <td>
                        <span className={`status ${statusClass}`}>{statusText}</span>
                      </td>
                      <td>{noteText}</td>
                      <td>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="text-action"
                            onClick={() => openNewRule(m.path)}
                          >
                            {t("Buat aturan")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </Grid>
            </div>
          </WorkspacePanel>

          <WorkspacePanel title="Riwayat penyaluran aturan notifikasi" source="PostgreSQL">
            <div className="workspace-fields">
              <p className="meta">
                {t("Menampilkan hingga 200 hasil penyaluran terakhir per site, termasuk kejadian tanpa penerima aktif (NO_ELIGIBLE_RECIPIENT). Beberapa aturan yang cocok untuk penerima dan kondisi sama merujuk ID pesan pribadi yang sama; ID pesan tidak membuka kotak masuk pengguna lain.")}
              </p>
              {historyQuery.error ? (
                <div className="alert" role="alert">
                  <span>{t(historyQuery.error)}</span>{" "}
                  <button type="button" className="secondary" onClick={historyQuery.refresh}>
                    {t("Coba lagi")}
                  </button>
                </div>
              ) : !historyQuery.data ? (
                <LoadStatus label="Memuat riwayat penyaluran…" />
              ) : history.length === 0 ? (
                <p className="empty" role="status">{t("Belum ada riwayat penyaluran aturan pada site ini.")}</p>
              ) : (
                <Grid
                  caption="Riwayat penyaluran aturan notifikasi"
                  headers={["Waktu", "Menu", "Kejadian", "Versi aturan", "ID pesan tersalur", "Hasil penyaluran"]}
                >
                  {history.map((h) => {
                    const histMenu = menuMap.get(h.menu);
                    const messageIds = Array.isArray(h.message_ids) ? h.message_ids : [];
                    return (
                      <tr
                        key={h.id}
                        data-history-result={h.result}
                        data-history-menu={h.menu}
                        data-history-rule-id={h.rule_id}
                        data-history-message-ids={messageIds.join(",")}
                      >
                        <td>{formatDateTime(h.created_at, locale)}</td>
                        <th scope="row">
                          {histMenu ? <div>{t(histMenu.label)}</div> : null}
                          <code>{h.menu}</code>
                        </th>
                        <td>{t(eventLabelKey(h.event))}</td>
                        <td>
                          <code>{h.rule_id.slice(0, 8)}</code> · v{number(h.rule_version)}
                        </td>
                        <td>
                          {messageIds.length > 0
                            ? messageIds.map((mid, idx) => (
                                <span key={mid}>
                                  {idx > 0 ? ", " : ""}
                                  <code>{mid.slice(0, 8)}</code>
                                </span>
                              ))
                            : "—"}
                        </td>
                        <td>
                          <span className={`status ${h.result === "DELIVERED" ? "PASS" : "TEST_NG"}`}>
                            {t(ruleHistoryResultLabelKey(h.result))}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </Grid>
              )}
            </div>
          </WorkspacePanel>
        </>
      )}
    </div>
  );
}
