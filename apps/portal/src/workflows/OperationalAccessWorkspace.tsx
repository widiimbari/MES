import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { CommandError, planningWoUrl } from "../data";
import { Grid } from "../components/table/Grid";
import { LoadStatus, PendingButton } from "../Feedback";
import { useI18n } from "../i18n/Language";
import { usePlanningData } from "../orders/planning";
import { WorkspacePanel } from "./WorkspacePanel";
import { NotificationRulesEditor } from "./NotificationRulesEditor";
import {
  catalogModuleLabelKey,
  catalogStatusLabelKey,
  eventLabelKey,
  notifyInboxRefresh,
  postSiteSettings,
  recipientReasonLabelKey,
  routingAuditCurrentStatus,
  routingAuditStatusLabelKey,
  siteRoleLabelKey,
  undeliveredReasonLabelKey,
  type AccessSessionResponse,
  type ConfigAuditEntry,
  type PagedResponse,
  type RoutingAuditEntry,
  type SiteAccountProfile,
  type SiteRoleCode,
  type SiteSettingsResponse,
  type UpdateAccountPayload,
  type UpdateRulePayload,
} from "./accessApi";

const ASSIGNABLE_ROLES: readonly SiteRoleCode[] = ["viewer", "requester", "decider", "none"];

function toDatetimeLocal(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromDatetimeLocal(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

function formatDateTime(value: string | null, locale: string): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString(locale);
}

function summarizeAuditSnapshot(snapshot: Record<string, unknown> | null): string {
  if (!snapshot) return "—";
  const parts: string[] = [];
  if (typeof snapshot.login_name === "string") parts.push(snapshot.login_name);
  if (typeof snapshot.role === "string") parts.push(`role=${snapshot.role}`);
  if (typeof snapshot.enabled === "boolean") parts.push(`enabled=${snapshot.enabled}`);
  if (typeof snapshot.active === "boolean") parts.push(`active=${snapshot.active}`);
  if (typeof snapshot.manager === "boolean") parts.push(`manager=${snapshot.manager}`);
  if ("manager_id" in snapshot && snapshot.manager_id) parts.push(`manager_id=${String(snapshot.manager_id).slice(0, 8)}`);
  if ("delegate_id" in snapshot && snapshot.delegate_id) parts.push(`delegate_id=${String(snapshot.delegate_id).slice(0, 8)}`);
  if ("pic_id" in snapshot) parts.push(`pic_id=${snapshot.pic_id ? String(snapshot.pic_id).slice(0, 8) : "null"}`);
  return parts.length ? parts.join(" · ") : JSON.stringify(snapshot).slice(0, 120);
}

type ViewTab = "accounts" | "rules" | "matrix" | "audit";
const TAB_ORDER: readonly ViewTab[] = ["accounts", "rules", "matrix", "audit"];

export function OperationalAccessWorkspace({ initialTab = "accounts" }: { initialTab?: ViewTab }) {
  const { t, number, locale } = useI18n();
  const id = useId();
  const [tab, setTab] = useState<ViewTab>(initialTab);
  const tabRefs = useRef<Partial<Record<ViewTab, HTMLButtonElement | null>>>({});

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const currentIdx = TAB_ORDER.indexOf(
      (document.activeElement?.getAttribute("data-tab") as ViewTab) || tab,
    );
    if (currentIdx === -1) return;
    let nextIdx = -1;
    if (event.key === "ArrowRight") nextIdx = (currentIdx + 1) % TAB_ORDER.length;
    else if (event.key === "ArrowLeft") nextIdx = (currentIdx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
    else if (event.key === "Home") nextIdx = 0;
    else if (event.key === "End") nextIdx = TAB_ORDER.length - 1;
    if (nextIdx >= 0) {
      event.preventDefault();
      const targetTab = TAB_ORDER[nextIdx];
      tabRefs.current[targetTab]?.focus();
      tabRefs.current[targetTab]?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }
  const sessionQuery = usePlanningData<AccessSessionResponse>("access/session");
  const session = sessionQuery.data;
  const sites = session?.sites ?? [];
  const [selectedSiteId, setSelectedSiteId] = useState<number | null>(null);

  const activeSite = useMemo(() => {
    if (!sites.length) return null;
    if (selectedSiteId !== null) {
      const match = sites.find((s) => s.site_id === selectedSiteId);
      if (match) return match;
    }
    return sites[0];
  }, [sites, selectedSiteId]);

  const siteId = activeSite?.site_id ?? null;
  const sitePerms = activeSite?.permissions ?? [];
  const canManageAccess = sitePerms.includes("access.manage");
  const canManageRouting = sitePerms.includes("routing.manage");
  const canReadSettings = canManageAccess || canManageRouting;
  const canReadAudit = sitePerms.includes("access.audit");

  const settingsQuery = usePlanningData<SiteSettingsResponse>(
    siteId !== null && canReadSettings ? `access/sites/${encodeURIComponent(String(siteId))}/settings` : null,
  );
  const settings = settingsQuery.data;

  // Audit pagination state
  const [auditPage, setAuditPage] = useState(1);
  const [routingAuditPage, setRoutingAuditPage] = useState(1);
  const configAuditQuery = usePlanningData<PagedResponse<ConfigAuditEntry>>(
    siteId !== null && canReadAudit && tab === "audit"
      ? `access/sites/${encodeURIComponent(String(siteId))}/audit?page=${auditPage}&page_size=25`
      : null,
  );
  const routingAuditQuery = usePlanningData<PagedResponse<RoutingAuditEntry>>(
    siteId !== null && canReadAudit && tab === "audit"
      ? `access/sites/${encodeURIComponent(String(siteId))}/routing-audit?page=${routingAuditPage}&page_size=25`
      : null,
  );

  // Account form state
  const [accountFormMode, setAccountFormMode] = useState<"create" | "edit" | null>(null);
  const [editingAccount, setEditingAccount] = useState<SiteAccountProfile | null>(null);
  const [loginName, setLoginName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [activeMes, setActiveMes] = useState(true);
  const [role, setRole] = useState<SiteRoleCode>("viewer");
  const [managerId, setManagerId] = useState("");
  const [delegateId, setDelegateId] = useState("");
  const [validFrom, setValidFrom] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [accountReason, setAccountReason] = useState("");
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountError, setAccountError] = useState("");
  const [accountConflict, setAccountConflict] = useState(false);
  const [accountNotice, setAccountNotice] = useState("");
  const accountAttemptRef = useRef<{ payloadKey: string; key: string } | null>(null);

  // Rule form state
  const [ruleManager, setRuleManager] = useState(true);
  const [rulePicId, setRulePicId] = useState("");
  const [ruleReason, setRuleReason] = useState("");
  const [ruleBusy, setRuleBusy] = useState(false);
  const [ruleError, setRuleError] = useState("");
  const [ruleConflict, setRuleConflict] = useState(false);
  const [ruleNotice, setRuleNotice] = useState("");
  const ruleAttemptRef = useRef<{ payloadKey: string; key: string } | null>(null);
  const lastSyncedRuleKeyRef = useRef("");

  useEffect(() => {
    if (!settings) return;
    const key = `${settings.site_id}:${settings.version}:${settings.rule.manager}:${settings.rule.pic_id ?? ""}`;
    if (lastSyncedRuleKeyRef.current === key) return;
    lastSyncedRuleKeyRef.current = key;
    setRuleManager(settings.rule.manager);
    setRulePicId(settings.rule.pic_id ?? "");
  }, [settings]);

  const accountMap = useMemo(() => {
    const map = new Map<string, SiteAccountProfile>();
    for (const acc of settings?.accounts ?? []) map.set(acc.user_id, acc);
    return map;
  }, [settings?.accounts]);

  function openCreateAccount() {
    setAccountFormMode("create");
    setEditingAccount(null);
    setLoginName("");
    setDisplayName("");
    setEnabled(true);
    setActiveMes(true);
    setRole("viewer");
    setManagerId("");
    setDelegateId("");
    setValidFrom("");
    setValidUntil("");
    setAccountReason("");
    setAccountError("");
    setAccountConflict(false);
    setAccountNotice("");
    accountAttemptRef.current = null;
  }

  function openEditAccount(account: SiteAccountProfile) {
    setAccountFormMode("edit");
    setEditingAccount(account);
    setLoginName(account.login_name);
    setDisplayName(account.display_name);
    setEnabled(account.enabled);
    setActiveMes(account.active);
    setRole(ASSIGNABLE_ROLES.includes(account.role as SiteRoleCode) ? (account.role as SiteRoleCode) : "none");
    setManagerId(account.manager_id ?? "");
    setDelegateId(account.delegate_id ?? "");
    setValidFrom(toDatetimeLocal(account.valid_from));
    setValidUntil(toDatetimeLocal(account.valid_until));
    setAccountReason("");
    setAccountError("");
    setAccountConflict(false);
    setAccountNotice("");
    accountAttemptRef.current = null;
  }

  function closeAccountForm() {
    if (accountBusy) return;
    setAccountFormMode(null);
    setEditingAccount(null);
    setAccountError("");
    setAccountConflict(false);
    accountAttemptRef.current = null;
  }

  async function submitAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || siteId === null || !canManageAccess || accountBusy || !accountFormMode) return;
    const trimmedReason = accountReason.trim();
    if (!trimmedReason) {
      setAccountError(t("Isi alasan perubahan terlebih dahulu."));
      return;
    }
    if (accountFormMode === "create" && (!loginName.trim() || !displayName.trim())) {
      setAccountError(t("Isi nama login dan nama tampilan untuk akun manual baru."));
      return;
    }
    const payload: UpdateAccountPayload = {
      action: "account",
      version: settings.version,
      reason: trimmedReason,
      enabled,
      role,
      manager_id: managerId || null,
      delegate_id: delegateId || null,
      valid_from: fromDatetimeLocal(validFrom),
      valid_until: fromDatetimeLocal(validUntil),
    };
    if (accountFormMode === "edit" && editingAccount) {
      payload.user_id = editingAccount.user_id;
      if (editingAccount.managed_local) payload.active = activeMes;
    } else {
      payload.login_name = loginName.trim();
      payload.display_name = displayName.trim();
      payload.active = activeMes;
    }
    const payloadKey = JSON.stringify(payload);
    if (accountAttemptRef.current?.payloadKey !== payloadKey) {
      accountAttemptRef.current = { payloadKey, key: crypto.randomUUID() };
    }
    setAccountBusy(true);
    setAccountError("");
    setAccountConflict(false);
    setAccountNotice("");
    try {
      const saved = await postSiteSettings(siteId, payload, accountAttemptRef.current.key);
      accountAttemptRef.current = null;
      setAccountFormMode(null);
      setEditingAccount(null);
      setAccountNotice(t("Profil akun tersimpan (versi {version}).", { version: number(saved.version) }));
      settingsQuery.refresh();
      sessionQuery.refresh();
      if (canReadAudit) configAuditQuery.refresh();
      notifyInboxRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Layanan belum dapat memenuhi permintaan.";
      setAccountError(t(msg));
      if (err instanceof CommandError && err.status === 409) {
        setAccountConflict(true);
      }
    } finally {
      setAccountBusy(false);
    }
  }

  async function submitRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || siteId === null || !canManageRouting || ruleBusy) return;
    const trimmedReason = ruleReason.trim();
    if (!trimmedReason) {
      setRuleError(t("Isi alasan perubahan terlebih dahulu."));
      return;
    }
    const payload: UpdateRulePayload = {
      action: "rule",
      version: settings.version,
      reason: trimmedReason,
      manager: ruleManager,
      pic_id: rulePicId || null,
    };
    const payloadKey = JSON.stringify(payload);
    if (ruleAttemptRef.current?.payloadKey !== payloadKey) {
      ruleAttemptRef.current = { payloadKey, key: crypto.randomUUID() };
    }
    setRuleBusy(true);
    setRuleError("");
    setRuleConflict(false);
    setRuleNotice("");
    try {
      const saved = await postSiteSettings(siteId, payload, ruleAttemptRef.current.key);
      ruleAttemptRef.current = null;
      setRuleReason("");
      setRuleNotice(t("Aturan penerima tersimpan (versi {version}).", { version: number(saved.version) }));
      settingsQuery.refresh();
      if (canReadAudit) configAuditQuery.refresh();
      notifyInboxRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Layanan belum dapat memenuhi permintaan.";
      setRuleError(t(msg));
      if (err instanceof CommandError && err.status === 409) {
        setRuleConflict(true);
      }
    } finally {
      setRuleBusy(false);
    }
  }

  const candidateOthers = (settings?.accounts ?? []).filter(
    (a) => !editingAccount || a.user_id !== editingAccount.user_id,
  );

  return (
    <div className="module-workspace">
      <WorkspacePanel title="Sesi & izin efektif saya" source="PostgreSQL">
        <div className="workspace-fields">
          {sessionQuery.error ? (
            <div className="alert" role="alert">
              <span>{t("Izin sesi site belum dapat dimuat.")} · {t(sessionQuery.error)}</span>{" "}
              <button type="button" className="secondary" onClick={sessionQuery.refresh}>
                {t("Coba lagi")}
              </button>
            </div>
          ) : !session ? (
            <LoadStatus label="Memuat sesi akses…" />
          ) : (
            <>
              <dl className="workflow-facts">
                <div>
                  <dt>{t("Identitas aktif")}</dt>
                  <dd><code>{session.user_id}</code></dd>
                </div>
                <div>
                  <dt>{t("Izin global lama")}</dt>
                  <dd>
                    {session.legacy_global.length
                      ? session.legacy_global.join(", ")
                      : t("Tidak ada izin global lama.")}
                  </dd>
                </div>
                <div>
                  <dt>{t("Kejadian notifikasi aktif")}</dt>
                  <dd>{session.events.length ? session.events.map((ev) => t(eventLabelKey(ev))).join(" · ") : "—"}</dd>
                </div>
              </dl>
              <p className="meta">{t("Grant global lama saja tidak otomatis membuka cakupan site atau objek.")}</p>

              {sites.length > 0 ? (
                <>
                  <div className="fields">
                    <label htmlFor={`${id}-site`}>
                      {t("Pilih site")}
                      <select
                        id={`${id}-site`}
                        value={siteId ?? ""}
                        onChange={(e) => {
                          setSelectedSiteId(Number(e.target.value));
                          setAuditPage(1);
                          setRoutingAuditPage(1);
                          closeAccountForm();
                        }}
                      >
                        {sites.map((s) => (
                          <option key={s.site_id} value={s.site_id}>
                            #{s.site_id} · {s.code} ({s.permissions.length})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <Grid headers={["Site", "Kode", "Izin efektif per site"]}>
                    {sites.map((s) => (
                      <tr key={s.site_id} data-selected={s.site_id === siteId}>
                        <th scope="row">#{number(s.site_id)}</th>
                        <td><code>{s.code}</code></td>
                        <td>{s.permissions.length ? s.permissions.join(", ") : "—"}</td>
                      </tr>
                    ))}
                  </Grid>
                </>
              ) : (
                <p className="empty" role="status">{t("Tidak ada site yang ditugaskan untuk akun ini.")}</p>
              )}
            </>
          )}
        </div>
      </WorkspacePanel>

      <div
        className="plan-tabs access-tabs"
        role="tablist"
        aria-label={t("Manajemen Akun")}
        onKeyDown={handleTabKeyDown}
      >
        <button
          ref={(el) => { tabRefs.current.accounts = el; }}
          id={`${id}-tab-accounts`}
          type="button"
          role="tab"
          data-tab="accounts"
          tabIndex={tab === "accounts" ? 0 : -1}
          aria-selected={tab === "accounts"}
          onClick={() => setTab("accounts")}
        >
          {t("Pengaturan akun, atasan & pengganti site")}
        </button>
        <button
          ref={(el) => { tabRefs.current.rules = el; }}
          id={`${id}-tab-rules`}
          type="button"
          role="tab"
          data-tab="rules"
          tabIndex={tab === "rules" ? 0 : -1}
          aria-selected={tab === "rules"}
          onClick={() => setTab("rules")}
        >
          {t("Aturan notifikasi")}
        </button>
        <button
          ref={(el) => { tabRefs.current.matrix = el; }}
          id={`${id}-tab-matrix`}
          type="button"
          role="tab"
          data-tab="matrix"
          tabIndex={tab === "matrix" ? 0 : -1}
          aria-selected={tab === "matrix"}
          onClick={() => setTab("matrix")}
        >
          {t("Matriks izin & cakupan server")}
        </button>
        <button
          ref={(el) => { tabRefs.current.audit = el; }}
          id={`${id}-tab-audit`}
          type="button"
          role="tab"
          data-tab="audit"
          tabIndex={tab === "audit" ? 0 : -1}
          aria-selected={tab === "audit"}
          onClick={() => setTab("audit")}
        >
          {t("Audit perubahan akses & aturan")}
        </button>
      </div>

      {tab === "rules" && (
        <div role="tabpanel" aria-labelledby={`${id}-tab-rules`}>
          <NotificationRulesEditor
            siteId={siteId}
            canManageRouting={canManageRouting}
            canReadAudit={canReadAudit}
            accounts={settings?.accounts ?? []}
            onOpenAudit={() => setTab("audit")}
            onRefreshSession={sessionQuery.refresh}
          />
        </div>
      )}

      {tab === "accounts" && (
        <div role="tabpanel" aria-labelledby={`${id}-tab-accounts`}>
          <WorkspacePanel title="Pengaturan akun, atasan & pengganti site" source="PostgreSQL">
            <div className="workspace-fields">
              {!session ? (
                <LoadStatus label="Memuat sesi akses…" />
              ) : siteId === null ? (
                <p className="empty" role="status">{t("Tidak ada site yang ditugaskan untuk akun ini.")}</p>
              ) : !canReadSettings ? (
                <p className="empty" role="status">
                  {t("Pengaturan site memerlukan izin access.manage atau routing.manage.")}
                </p>
              ) : settingsQuery.error ? (
                <div className="alert" role="alert">
                  <span>{t(settingsQuery.error)}</span>{" "}
                  <button type="button" className="secondary" onClick={settingsQuery.refresh}>
                    {t("Coba lagi")}
                  </button>
                </div>
              ) : !settings ? (
                <LoadStatus label="Memuat…" />
              ) : (
                <>
                  <div className="form-actions">
                    <span className="draft-label">
                      Site #{number(settings.site_id)} · {t("Versi konfigurasi")} v{number(settings.version)}
                    </span>
                    <button
                      type="button"
                      className="secondary"
                      disabled={settingsQuery.refreshing}
                      onClick={() => {
                        setAccountConflict(false);
                        setRuleConflict(false);
                        settingsQuery.refresh();
                      }}
                    >
                      {t("Muat ulang")}
                    </button>
                    {canManageAccess && (
                      <button type="button" className="primary" onClick={openCreateAccount}>
                        {t("Tambah akun manual")}
                      </button>
                    )}
                  </div>
                  <p className="meta">
                    {t("Hak admin akses, pengelola aturan, dan auditor tidak dapat diberikan melalui formulir ini.")}{" "}
                    {t("Pengganti hanya bertindak dalam rentang waktu aktif dan wajib memiliki izin keputusan sendiri (tidak menyalin hak atasan).")}
                  </p>
                  {!canManageAccess && (
                    <p className="meta" role="status">
                      {t("Hanya pengguna dengan access.manage yang dapat mengubah akun site.")}
                    </p>
                  )}
                  {accountNotice && (
                    <p className="notice" role="status">{accountNotice}</p>
                  )}

                  {accountFormMode && canManageAccess && (
                    <form className="admin-form" onSubmit={submitAccount} noValidate>
                      <h3>
                        {accountFormMode === "create"
                          ? t("Tambah akun manual")
                          : `${t("Ubah profil akun")} · ${editingAccount?.display_name} (${editingAccount?.login_name})`}
                      </h3>
                      <div className="fields">
                        {accountFormMode === "create" && (
                          <>
                            <label htmlFor={`${id}-acc-login`}>
                              {t("Nama login")} *
                              <input
                                id={`${id}-acc-login`}
                                type="text"
                                required
                                maxLength={64}
                                value={loginName}
                                disabled={accountBusy}
                                onChange={(e) => setLoginName(e.target.value)}
                              />
                            </label>
                            <label htmlFor={`${id}-acc-display`}>
                              {t("Nama tampilan")} *
                              <input
                                id={`${id}-acc-display`}
                                type="text"
                                required
                                maxLength={120}
                                value={displayName}
                                disabled={accountBusy}
                                onChange={(e) => setDisplayName(e.target.value)}
                              />
                            </label>
                          </>
                        )}
                        <label htmlFor={`${id}-acc-role`}>
                          {t("Role site")}
                          <select
                            id={`${id}-acc-role`}
                            value={role}
                            disabled={accountBusy}
                            onChange={(e) => setRole(e.target.value as SiteRoleCode)}
                          >
                            {ASSIGNABLE_ROLES.map((code) => (
                              <option key={code} value={code}>
                                {t(siteRoleLabelKey(code))}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label htmlFor={`${id}-acc-manager`}>
                          {t("Atasan langsung")}
                          <select
                            id={`${id}-acc-manager`}
                            value={managerId}
                            disabled={accountBusy}
                            onChange={(e) => setManagerId(e.target.value)}
                          >
                            <option value="">{t("Tanpa atasan")}</option>
                            {candidateOthers.map((a) => (
                              <option key={a.user_id} value={a.user_id}>
                                {a.display_name} ({a.login_name}) · {a.role}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label htmlFor={`${id}-acc-delegate`}>
                          {t("Pengganti berwenang")}
                          <select
                            id={`${id}-acc-delegate`}
                            value={delegateId}
                            disabled={accountBusy}
                            onChange={(e) => setDelegateId(e.target.value)}
                          >
                            <option value="">{t("Tanpa pengganti")}</option>
                            {candidateOthers.map((a) => (
                              <option key={a.user_id} value={a.user_id}>
                                {a.display_name} ({a.login_name}) · {a.role}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label htmlFor={`${id}-acc-from`}>
                          {t("Berlaku dari")}
                          <input
                            id={`${id}-acc-from`}
                            type="datetime-local"
                            value={validFrom}
                            disabled={accountBusy}
                            onChange={(e) => setValidFrom(e.target.value)}
                          />
                        </label>
                        <label htmlFor={`${id}-acc-until`}>
                          {t("Berlaku sampai")}
                          <input
                            id={`${id}-acc-until`}
                            type="datetime-local"
                            value={validUntil}
                            disabled={accountBusy}
                            onChange={(e) => setValidUntil(e.target.value)}
                          />
                        </label>
                        <label htmlFor={`${id}-acc-reason`}>
                          {t("Alasan perubahan (wajib)")} *
                          <input
                            id={`${id}-acc-reason`}
                            type="text"
                            required
                            maxLength={250}
                            value={accountReason}
                            disabled={accountBusy}
                            onChange={(e) => setAccountReason(e.target.value)}
                          />
                        </label>
                      </div>
                      <label className="production-checkbox">
                        <input
                          type="checkbox"
                          checked={enabled}
                          disabled={accountBusy}
                          onChange={(e) => setEnabled(e.target.checked)}
                        />
                        {t("Aktif di site")}
                      </label>
                      {(accountFormMode === "create" || editingAccount?.managed_local) && (
                        <label className="production-checkbox">
                          <input
                            type="checkbox"
                            checked={activeMes}
                            disabled={accountBusy}
                            onChange={(e) => setActiveMes(e.target.checked)}
                          />
                          {t("Aktifkan akun MES (khusus akun manual lokal)")}
                        </label>
                      )}
                      {accountError && (
                        <div className="alert" role="alert">
                          <span>{accountError}</span>
                          {accountConflict && (
                            <>
                              {" "}
                              <button
                                type="button"
                                className="secondary"
                                onClick={() => {
                                  setAccountConflict(false);
                                  setAccountError("");
                                  settingsQuery.refresh();
                                }}
                              >
                                {t("Muat ulang versi terbaru")}
                              </button>
                            </>
                          )}
                        </div>
                      )}
                      <div className="form-actions">
                        <PendingButton type="submit" className="primary" busy={accountBusy}>
                          {t("Simpan profil akun")}
                        </PendingButton>
                        <button type="button" className="secondary" disabled={accountBusy} onClick={closeAccountForm}>
                          {t("Batal")}
                        </button>
                      </div>
                    </form>
                  )}

                  <Grid
                    headers={[
                      "Nama dan identitas",
                      "Sumber identitas",
                      "Status",
                      "Role site",
                      "Izin efektif",
                      "Atasan & pengganti",
                      "Grant lama / terbatas",
                      "Tindakan",
                    ]}
                  >
                    {settings.accounts.map((acc) => {
                      const mgr = acc.manager_id ? accountMap.get(acc.manager_id) : null;
                      const del = acc.delegate_id ? accountMap.get(acc.delegate_id) : null;
                      const scopedNotes = [
                        ...acc.legacy_global_roles.map((r) => `global:${r}`),
                        ...acc.scoped_roles
                          .filter((sr) => sr.line_id !== null || sr.station_id !== null)
                          .map((sr) => `${sr.role} (L:${sr.line_id ?? "-"} / S:${sr.station_id ?? "-"})`),
                      ];
                      return (
                        <tr key={acc.user_id} data-account-login={acc.login_name}>
                          <th scope="row">
                            {acc.display_name}
                            <div className="meta">
                              <code>{acc.login_name}</code>
                            </div>
                          </th>
                          <td>{t(acc.managed_local ? "Manual lokal" : "Identitas terprovisi")}</td>
                          <td>
                            <div>{t(acc.active ? "Aktif" : "Nonaktif")}</div>
                            <small className="meta">{t(acc.enabled ? "Aktif di site" : "Nonaktif di site")}</small>
                          </td>
                          <td>{t(siteRoleLabelKey(acc.role))}</td>
                          <td>{acc.permissions.length ? acc.permissions.join(", ") : "—"}</td>
                          <td>
                            <div>
                              {mgr ? `${mgr.display_name} (${mgr.login_name})` : t("Tanpa atasan")}
                            </div>
                            {del && (
                              <small className="meta">
                                {t("Pengganti berwenang")}: {del.display_name} ({del.login_name})
                                {(acc.valid_from || acc.valid_until) &&
                                  ` · ${formatDateTime(acc.valid_from, locale)} → ${formatDateTime(acc.valid_until, locale)}`}
                              </small>
                            )}
                          </td>
                          <td>{scopedNotes.length ? scopedNotes.join(", ") : "—"}</td>
                          <td>
                            <div className="row-actions">
                              {canManageAccess ? (
                                <button
                                  type="button"
                                  className="text-action"
                                  aria-label={`${t("Ubah profil akun")} ${acc.login_name}`}
                                  onClick={() => openEditAccount(acc)}
                                >
                                  {t("Ubah profil akun")}
                                </button>
                              ) : (
                                <span className="meta">{t("Hanya baca")}</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </Grid>
                </>
              )}
            </div>
          </WorkspacePanel>

          {settings && (
            <>
              <WorkspacePanel title="Aturan penerima notifikasi (Penggantian meter)" source="PostgreSQL">
                <div className="workspace-fields">
                  <p className="meta">
                    {t("Hanya 3 kejadian penggantian meter yang aktif. Tidak ada broadcast ke seluruh site, eskalasi SLA otomatis, atau kanal eksternal (email/WhatsApp).")}
                  </p>
                  {!canManageRouting && (
                    <p className="meta" role="status">
                      {t("Hanya pengguna dengan routing.manage yang dapat mengubah aturan penerima.")}
                    </p>
                  )}
                  <form onSubmit={submitRule} noValidate>
                    <fieldset className="form-section" disabled={!canManageRouting || ruleBusy}>
                      <legend>{t("Aturan penerima notifikasi (Penggantian meter)")}</legend>
                      <label className="production-checkbox">
                        <input
                          type="checkbox"
                          checked={ruleManager}
                          onChange={(e) => setRuleManager(e.target.checked)}
                        />
                        {t("Kirim tugas keputusan ke atasan langsung pemohon")}
                      </label>
                      <div className="fields">
                        <label htmlFor={`${id}-rule-pic`}>
                          {t("PIC site penerima notifikasi")}
                          <select
                            id={`${id}-rule-pic`}
                            value={rulePicId}
                            onChange={(e) => setRulePicId(e.target.value)}
                          >
                            <option value="">{t("Tanpa PIC site")}</option>
                            {settings.accounts.map((acc) => {
                              const eligible =
                                acc.active &&
                                acc.enabled &&
                                acc.permissions.includes("replacement.decide") &&
                                acc.permissions.includes("planning.release");
                              return (
                                <option key={acc.user_id} value={acc.user_id}>
                                  {acc.display_name} ({acc.login_name}) · {t(eligible ? "Berwenang memutus" : "Belum berwenang memutus")}
                                </option>
                              );
                            })}
                          </select>
                        </label>
                        {canManageRouting && (
                          <label htmlFor={`${id}-rule-reason`}>
                            {t("Alasan perubahan (wajib)")} *
                            <input
                              id={`${id}-rule-reason`}
                              type="text"
                              required
                              maxLength={250}
                              value={ruleReason}
                              onChange={(e) => setRuleReason(e.target.value)}
                            />
                          </label>
                        )}
                      </div>
                    </fieldset>
                    {ruleError && (
                      <div className="alert" role="alert">
                        <span>{ruleError}</span>
                        {ruleConflict && (
                          <>
                            {" "}
                            <button
                              type="button"
                              className="secondary"
                              onClick={() => {
                                setRuleConflict(false);
                                setRuleError("");
                                settingsQuery.refresh();
                              }}
                            >
                              {t("Muat ulang versi terbaru")}
                            </button>
                          </>
                        )}
                      </div>
                    )}
                    {ruleNotice && (
                      <p className="notice" role="status">{ruleNotice}</p>
                    )}
                    {canManageRouting && (
                      <div className="form-actions">
                        <PendingButton type="submit" className="primary" busy={ruleBusy}>
                          {t("Simpan aturan penerima")}
                        </PendingButton>
                      </div>
                    )}
                  </form>
                </div>
              </WorkspacePanel>

              <WorkspacePanel title="Kejadian belum tersalur" source="PostgreSQL">
                <div className="workspace-fields">
                  <p className="meta">
                    {t("Kejadian tanpa penerima aktif dicatat di sini untuk pengelola tanpa membocorkan isi transaksi atau menyiarkannya ke seluruh site.")}
                  </p>
                  {settings.undelivered.length === 0 ? (
                    <p className="empty" role="status">
                      {t("Tidak ada kejadian belum tersalur pada site ini.")}
                    </p>
                  ) : (
                    <Grid headers={["Waktu", "Kejadian", "ID kejadian", "Alasan"]}>
                      {settings.undelivered.map((u) => (
                        <tr key={u.event_id} data-undelivered-event={u.event_id}>
                          <td>{formatDateTime(u.created_at, locale)}</td>
                          <th scope="row">{t(eventLabelKey(u.event))}</th>
                          <td><code>{u.event_id}</code></td>
                          <td>{t(undeliveredReasonLabelKey(u.reason))}</td>
                        </tr>
                      ))}
                    </Grid>
                  )}
                </div>
              </WorkspacePanel>
            </>
          )}
        </div>
      )}

      {tab === "matrix" && (
        <div role="tabpanel" aria-labelledby={`${id}-tab-matrix`}>
          <WorkspacePanel title="Matriks izin & cakupan server" source="PostgreSQL">
            <div className="workspace-fields">
              <p className="meta">
                {t("Daftar modul, aksi, penjaga server, dan status keterhubungan aktual dari GET /access/session.")}
              </p>
              {session ? (
                <Grid headers={["Modul", "Status", "Aksi didukung", "Cakupan", "Penjaga server", "Kejadian"]}>
                  {session.catalog.map((row) => (
                    <tr key={row.module} data-catalog-status={row.status}>
                      <th scope="row">{t(catalogModuleLabelKey(row.module))}</th>
                      <td>
                        <span className={`status ${row.status === "enforced" ? "PASS" : ""}`}>
                          {t(catalogStatusLabelKey(row.status))}
                        </span>
                      </td>
                      <td>{row.actions.length ? row.actions.join(", ") : "—"}</td>
                      <td><code>{row.scope}</code></td>
                      <td>{row.guard ?? "—"}</td>
                      <td>{row.events.length ? row.events.map((ev) => t(eventLabelKey(ev))).join(", ") : "—"}</td>
                    </tr>
                  ))}
                </Grid>
              ) : (
                <LoadStatus label="Memuat sesi akses…" />
              )}
            </div>
          </WorkspacePanel>

          {settings && (
            <WorkspacePanel title="Definisi peran site" source="PostgreSQL">
              <div className="workspace-fields">
                <Grid headers={["Role site", "Izin efektif"]}>
                  {Object.entries(settings.roles).map(([roleCode, perms]) => (
                    <tr key={roleCode}>
                      <th scope="row">{t(siteRoleLabelKey(roleCode))}</th>
                      <td>{perms.length ? perms.join(", ") : "—"}</td>
                    </tr>
                  ))}
                </Grid>
              </div>
            </WorkspacePanel>
          )}
        </div>
      )}

      {tab === "audit" && (
        <div role="tabpanel" aria-labelledby={`${id}-tab-audit`}>
          <WorkspacePanel title="Audit perubahan akses & aturan" source="PostgreSQL">
            <div className="workspace-fields">
              {!session ? (
                <LoadStatus label="Memuat sesi akses…" />
              ) : siteId === null ? (
                <p className="empty" role="status">{t("Tidak ada site yang ditugaskan untuk akun ini.")}</p>
              ) : !canReadAudit ? (
                <p className="empty" role="status">
                  {t("Audit perubahan akses dan perutean memerlukan izin access.audit pada site ini.")}
                </p>
              ) : configAuditQuery.error ? (
                <div className="alert" role="alert">
                  <span>{t(configAuditQuery.error)}</span>{" "}
                  <button type="button" className="secondary" onClick={configAuditQuery.refresh}>
                    {t("Coba lagi")}
                  </button>
                </div>
              ) : !configAuditQuery.data ? (
                <LoadStatus label="Memuat…" />
              ) : configAuditQuery.data.items.length === 0 ? (
                <p className="empty" role="status">{t("Belum ada catatan audit konfigurasi.")}</p>
              ) : (
                <>
                  <Grid headers={["Waktu", "Aksi", "Aktor", "Alasan", "Sebelum → Sesudah"]}>
                    {configAuditQuery.data.items.map((item) => (
                      <tr key={item.id}>
                        <td>{formatDateTime(item.created_at, locale)}</td>
                        <th scope="row"><code>{item.action}</code></th>
                        <td><code>{item.actor_id}</code></td>
                        <td>{item.reason}</td>
                        <td>
                          <div>{summarizeAuditSnapshot(item.before_value)}</div>
                          <small className="meta">→ {summarizeAuditSnapshot(item.after_value)}</small>
                        </td>
                      </tr>
                    ))}
                  </Grid>
                  {configAuditQuery.data.total > configAuditQuery.data.page_size && (
                    <div className="form-actions">
                      <button
                        type="button"
                        className="secondary"
                        disabled={auditPage <= 1}
                        onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                      >
                        {t("Sebelumnya")}
                      </button>
                      <span className="meta">
                        {t("Halaman {page} dari {pages}", {
                          page: number(auditPage),
                          pages: number(Math.max(1, Math.ceil(configAuditQuery.data.total / configAuditQuery.data.page_size))),
                        })}
                      </span>
                      <button
                        type="button"
                        className="secondary"
                        disabled={auditPage * configAuditQuery.data.page_size >= configAuditQuery.data.total}
                        onClick={() => setAuditPage((p) => p + 1)}
                      >
                        {t("Berikutnya")}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </WorkspacePanel>

          {canReadAudit && siteId !== null && (
            <WorkspacePanel title="Audit perutean notifikasi" source="PostgreSQL">
              <div className="workspace-fields">
                <p className="meta">
                  {t("Audit perutean menampilkan kejadian dan target awal historis saat transaksi tersimpan serta status permohonan saat ini ketika dibaca — bukan status baca pribadi penerima.")}
                </p>
                {routingAuditQuery.error ? (
                  <div className="alert" role="alert">
                    <span>{t(routingAuditQuery.error)}</span>{" "}
                    <button type="button" className="secondary" onClick={routingAuditQuery.refresh}>
                      {t("Coba lagi")}
                    </button>
                  </div>
                ) : !routingAuditQuery.data ? (
                  <LoadStatus label="Memuat…" />
                ) : routingAuditQuery.data.items.length === 0 ? (
                  <p className="empty" role="status">{t("Belum ada catatan audit perutean.")}</p>
                ) : (
                  <>
                    <Grid
                      caption="Audit perutean notifikasi"
                      headers={["Waktu", "Kejadian", "Status permohonan saat ini", "Aktor", "Work order", "Target awal"]}
                    >
                      {routingAuditQuery.data.items.map((row) => {
                        const currentStatus = routingAuditCurrentStatus(row);
                        return (
                          <tr key={row.id} data-routing-event={row.event} data-current-status={currentStatus ?? ""}>
                            <td>{formatDateTime(row.created_at, locale)}</td>
                            <th scope="row">{t(eventLabelKey(row.event))}</th>
                            <td>{currentStatus ? t(routingAuditStatusLabelKey(currentStatus)) : "—"}</td>
                          <td><code>{row.actor_id}</code></td>
                          <td>
                            {row.order_id ? (
                              <a
                                className="text-action"
                                href={
                                  row.request_id
                                    ? `${planningWoUrl(row.order_id)}&request=${encodeURIComponent(row.request_id)}`
                                    : planningWoUrl(row.order_id)
                                }
                              >
                                {row.order_id.slice(0, 8)}
                              </a>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td>
                            {Object.keys(row.initial_targets).length
                              ? Object.entries(row.initial_targets)
                                  .map(([uid, rsn]) => `${uid.slice(0, 8)} (${t(recipientReasonLabelKey(rsn))})`)
                                  .join(", ")
                              : "—"}
                          </td>
                        </tr>
                        );
                      })}
                    </Grid>
                    {routingAuditQuery.data.total > routingAuditQuery.data.page_size && (
                      <div className="form-actions">
                        <button
                          type="button"
                          className="secondary"
                          disabled={routingAuditPage <= 1}
                          onClick={() => setRoutingAuditPage((p) => Math.max(1, p - 1))}
                        >
                          {t("Sebelumnya")}
                        </button>
                        <span className="meta">
                          {t("Halaman {page} dari {pages}", {
                            page: number(routingAuditPage),
                            pages: number(Math.max(1, Math.ceil(routingAuditQuery.data.total / routingAuditQuery.data.page_size))),
                          })}
                        </span>
                        <button
                          type="button"
                          className="secondary"
                          disabled={routingAuditPage * routingAuditQuery.data.page_size >= routingAuditQuery.data.total}
                          onClick={() => setRoutingAuditPage((p) => p + 1)}
                        >
                          {t("Berikutnya")}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </WorkspacePanel>
          )}
        </div>
      )}
    </div>
  );
}
