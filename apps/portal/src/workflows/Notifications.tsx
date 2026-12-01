import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { simulator } from "../portalMode";
import { useI18n } from "../i18n/Language";
import { ngExampleUrl } from "../data";
import { materialReleasePath, ngPath, productionReportPath } from "../factoryModules";
import {
  eventLabelKey,
  fetchInbox,
  fetchInboxDetail,
  INBOX_REFRESH_EVENT,
  inboxItemHref,
  inboxKindLabelKey,
  inboxWorkOrderHref,
  markInboxRead,
  recipientReasonLabelKey,
  rulePriorityLabelKey,
  type InboxItem,
  type InboxListResponse,
} from "./accessApi";

const simMessages = simulator
  ? [
      { id: "mr", title: "MR menunggu pengeluaran", detail: "Gudang · MR-DEMO-021 menunggu release untuk WO-DEMO-021.", href: "#" + materialReleasePath, action: "Buka Material Release" },
      { id: "ng", title: "Unit menunggu verifikasi QC", detail: "Quality · Tinjau hasil perbaikan sebelum memberi izin retest.", href: ngExampleUrl(ngPath), action: "Buka Unit NG" },
      { id: "wo", title: "Target WO belum tercapai", detail: "PPIC · WO-DEMO-021 masih memiliki sisa target 200 meter.", href: "#" + productionReportPath, action: "Buka laporan WO" },
    ]
  : [];
const readKey = "hexing-mes-notifications-read-v1";
const INBOX_PAGE_SIZE = 10;

function SimulatorNotifications({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, number } = useI18n();
  const [read, setRead] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(readKey) ?? "[]");
      return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : [];
    } catch {
      return [];
    }
  });
  const unread = simMessages.filter((message) => !read.includes(message.id)).length;
  function markRead(ids: string[]) {
    const next = [...new Set([...read, ...ids])];
    setRead(next);
    try {
      sessionStorage.setItem(readKey, JSON.stringify(next));
    } catch {
      /* Status baca tetap tersedia sampai halaman ditutup. */
    }
  }
  return (
    <>
      <button
        type="button"
        className="toolbar-button notification-toggle"
        aria-label={unread ? t("Notifikasi ({value} belum dibaca)", { value: number(unread) }) : t("Notifikasi")}
        aria-expanded={open}
        aria-controls="mes-notifications"
        onClick={() => onOpenChange(!open)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
        </svg>
        {unread > 0 && <span aria-hidden="true">{number(unread)}</span>}
      </button>
      <section id="mes-notifications" className="toolbar-panel notification-inbox" aria-label={t("Kotak notifikasi")} hidden={!open}>
        <div className="panel-heading">
          <h2>{t("Notifikasi")}</h2>
          <button type="button" className="text-action" onClick={() => markRead(simMessages.map((m) => m.id))} disabled={!unread}>
            {t("Tandai semua dibaca")}
          </button>
        </div>
        <p className="meta">{t("Contoh pemberitahuan sesuai tanggung jawab.")}</p>
        <ul>
          {simMessages.map((message) => (
            <li key={message.id}>
              <div>
                <strong>{t(message.title)}</strong>
                {!read.includes(message.id) && <span className="draft-label">{t("Belum dibaca")}</span>}
              </div>
              <p className="meta">{t(message.detail)}</p>
              <a className="text-action" href={message.href} onClick={() => { markRead([message.id]); onOpenChange(false); }}>
                {t(message.action)}
              </a>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function OperationalNotifications({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, number, locale } = useI18n();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<InboxListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [liveStatus, setLiveStatus] = useState("");
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailItem, setDetailItem] = useState<InboxItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const refreshBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevBtnRef = useRef<HTMLButtonElement | null>(null);
  const nextBtnRef = useRef<HTMLButtonElement | null>(null);
  const pageRef = useRef(1);
  const dataRef = useRef<InboxListResponse | null>(null);
  dataRef.current = data;
  const markingRef = useRef<string | null>(null);
  const skipNextPageEffectRef = useRef<number | null>(null);
  const prevOpenRef = useRef(open);
  const pendingReadFocusRef = useRef<{
    itemId: string;
    itemIndex: number;
    triggerEl: HTMLButtonElement;
    userMovedFocus: boolean;
    readyToRestore: boolean;
  } | null>(null);
  const pendingActionFocusRef = useRef<{
    action: "retry" | "prev-page" | "next-page" | "empty-recovery";
    triggerEl: HTMLButtonElement;
    userMovedFocus: boolean;
    readyToRestore: boolean;
  } | null>(null);
  const pendingListFocusRef = useRef<
    | {
        kind: "item";
        itemId: string;
        itemIndex: number;
        sourceEl: HTMLElement;
      }
    | {
        kind: "panel-control";
        sourceEl: HTMLElement;
      }
    | null
  >(null);

  useEffect(() => {
    pageRef.current = page;
  }, [page]);

  function startActionFocus(
    action: "retry" | "prev-page" | "next-page" | "empty-recovery",
    triggerEl: HTMLButtonElement,
  ) {
    pendingActionFocusRef.current = {
      action,
      triggerEl,
      userMovedFocus: false,
      readyToRestore: false,
    };
  }

  function markActionFocusReady() {
    if (pendingActionFocusRef.current) {
      pendingActionFocusRef.current.readyToRestore = true;
    }
  }

  function captureFocusedPanelControl() {
    const panel = panelRef.current;
    const active = document.activeElement;
    if (!panel || panel.hidden || !(active instanceof HTMLElement) || active === document.body || !panel.contains(active)) {
      return;
    }
    const li = active.closest<HTMLLIElement>("li[data-inbox-id]");
    if (li) {
      const allLis = Array.from(panel.querySelectorAll<HTMLLIElement>("li[data-inbox-id]"));
      pendingListFocusRef.current = {
        kind: "item",
        itemId: li.dataset.inboxId ?? "",
        itemIndex: Math.max(0, allLis.indexOf(li)),
        sourceEl: active,
      };
      return;
    }
    pendingListFocusRef.current = {
      kind: "panel-control",
      sourceEl: active,
    };
  }

  const load = useCallback(async (targetPage: number) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    try {
      const next = await fetchInbox(targetPage, INBOX_PAGE_SIZE, controller.signal);
      if (controller.signal.aborted) return;
      const effectivePageSize = next.page_size > 0 ? next.page_size : INBOX_PAGE_SIZE;
      const lastValidPage = next.total > 0 ? Math.max(1, Math.ceil(next.total / effectivePageSize)) : 1;
      if (next.total > 0 && targetPage > lastValidPage) {
        const clamped = await fetchInbox(lastValidPage, INBOX_PAGE_SIZE, controller.signal);
        if (controller.signal.aborted) return;
        const clampedPage = clamped.total === 0 ? 1 : lastValidPage;
        const clampedTotalPages = clamped.total > 0 ? Math.max(1, Math.ceil(clamped.total / (clamped.page_size > 0 ? clamped.page_size : INBOX_PAGE_SIZE))) : 1;
        skipNextPageEffectRef.current = clampedPage;
        pageRef.current = clampedPage;
        captureFocusedPanelControl();
        markActionFocusReady();
        setError("");
        setPage(clampedPage);
        setData(clamped);
        setLiveStatus(
          t("Halaman kotak notifikasi disesuaikan ke halaman {page} dari {pages}.", {
            page: number(clampedPage),
            pages: number(clampedTotalPages),
          }),
        );
        return;
      }
      if (next.total === 0 && targetPage > 1) {
        skipNextPageEffectRef.current = 1;
        pageRef.current = 1;
        setPage(1);
      }
      captureFocusedPanelControl();
      markActionFocusReady();
      setError("");
      setData(next);
    } catch (err) {
      if (!controller.signal.aborted) {
        markActionFocusReady();
        setError(err instanceof Error ? err.message : "Notifikasi gagal dimuat.");
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [number, t]);

  useEffect(() => {
    if (skipNextPageEffectRef.current === page) {
      skipNextPageEffectRef.current = null;
    } else {
      void load(page);
    }
    const onRefresh = () => void load(pageRef.current);
    window.addEventListener(INBOX_REFRESH_EVENT, onRefresh);
    window.addEventListener("focus", onRefresh);
    const timer = window.setInterval(() => void load(pageRef.current), 15000);
    return () => {
      abortRef.current?.abort();
      detailAbortRef.current?.abort();
      window.removeEventListener(INBOX_REFRESH_EVENT, onRefresh);
      window.removeEventListener("focus", onRefresh);
      window.clearInterval(timer);
    };
  }, [load, page]);

  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (open && !wasOpen) {
      void load(pageRef.current);
    }
  }, [open, load]);

  useEffect(() => {
    function onDocumentFocusIn(event: FocusEvent) {
      const pendingRead = pendingReadFocusRef.current;
      if (pendingRead && !pendingRead.readyToRestore && event.target && event.target !== pendingRead.triggerEl) {
        pendingRead.userMovedFocus = true;
      }
      const pendingAction = pendingActionFocusRef.current;
      if (pendingAction && !pendingAction.readyToRestore && event.target && event.target !== pendingAction.triggerEl) {
        pendingAction.userMovedFocus = true;
      }
    }
    document.addEventListener("focusin", onDocumentFocusIn, true);
    return () => {
      document.removeEventListener("focusin", onDocumentFocusIn, true);
    };
  }, []);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const focusFirstIn = (container: Element | null | undefined): boolean => {
      if (!container) return false;
      const target =
        container.querySelector<HTMLElement>('button[data-inbox-action="detail"]:not([disabled])') ??
        container.querySelector<HTMLElement>('a[href], button:not([disabled]), [tabindex="-1"]');
      if (target) {
        target.focus();
        return true;
      }
      return false;
    };
    const isUsableButton = (btn: HTMLButtonElement | null | undefined): btn is HTMLButtonElement =>
      Boolean(btn && btn.isConnected && !btn.disabled && btn.getAttribute("aria-disabled") !== "true");
    const focusPanelFallback = () => {
      if (!panel || panel.hidden) return;
      if (refreshBtnRef.current && refreshBtnRef.current.isConnected) {
        refreshBtnRef.current.focus();
        return;
      }
      headingRef.current?.focus();
    };
    const restoreToItemOrFallback = (itemId: string, itemIndex: number) => {
      if (!panel || panel.hidden) return;
      const allItems = Array.from(panel.querySelectorAll<HTMLLIElement>("li[data-inbox-id]"));
      const sameItem = allItems.find((el) => el.dataset.inboxId === itemId);
      if (focusFirstIn(sameItem)) return;
      const neighbor = allItems[Math.min(itemIndex, allItems.length - 1)];
      if (focusFirstIn(neighbor)) return;
      headingRef.current?.focus();
    };

    const pendingRead = pendingReadFocusRef.current;
    if (pendingRead && pendingRead.readyToRestore) {
      pendingReadFocusRef.current = null;
      if (!pendingRead.userMovedFocus) {
        pendingListFocusRef.current = null;
        if (!panel || panel.hidden) return;
        const active = document.activeElement;
        if (
          active &&
          active !== document.body &&
          active !== document.documentElement &&
          active !== pendingRead.triggerEl &&
          active.isConnected
        ) {
          return;
        }
        restoreToItemOrFallback(pendingRead.itemId, pendingRead.itemIndex);
        return;
      }
    }

    const pendingAction = pendingActionFocusRef.current;
    if (pendingAction && pendingAction.readyToRestore && !loading) {
      pendingActionFocusRef.current = null;
      if (!pendingAction.userMovedFocus) {
        pendingListFocusRef.current = null;
        if (!panel || panel.hidden) return;
        const active = document.activeElement;
        if (
          active &&
          active !== document.body &&
          active !== document.documentElement &&
          active !== pendingAction.triggerEl &&
          active.isConnected
        ) {
          return;
        }
        if (pendingAction.action === "next-page") {
          if (isUsableButton(pendingAction.triggerEl)) {
            pendingAction.triggerEl.focus();
            return;
          }
          if (isUsableButton(prevBtnRef.current)) {
            prevBtnRef.current.focus();
            return;
          }
          focusPanelFallback();
          return;
        }
        if (pendingAction.action === "prev-page") {
          if (isUsableButton(pendingAction.triggerEl)) {
            pendingAction.triggerEl.focus();
            return;
          }
          if (isUsableButton(nextBtnRef.current)) {
            nextBtnRef.current.focus();
            return;
          }
          focusPanelFallback();
          return;
        }
        if (isUsableButton(pendingAction.triggerEl)) {
          pendingAction.triggerEl.focus();
          return;
        }
        focusPanelFallback();
        return;
      }
    }

    const pendingList = pendingListFocusRef.current;
    if (pendingList) {
      pendingListFocusRef.current = null;
      if (!panel || panel.hidden || pendingList.sourceEl.isConnected) return;
      const active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement && active.isConnected) {
        return;
      }
      if (pendingList.kind === "item") {
        restoreToItemOrFallback(pendingList.itemId, pendingList.itemIndex);
      } else {
        focusPanelFallback();
      }
    }
  }, [data, markingId, loading, error, page]);

  async function handleMarkRead(item: InboxItem, itemIndex: number, triggerEl: HTMLButtonElement) {
    if (markingRef.current || markingId) return;
    markingRef.current = item.id;
    pendingReadFocusRef.current = {
      itemId: item.id,
      itemIndex,
      triggerEl,
      userMovedFocus: false,
      readyToRestore: false,
    };
    setMarkingId(item.id);
    setActionError("");
    try {
      const updated = await markInboxRead(item.id);
      const latest = dataRef.current;
      const wasUnread = latest ? latest.items.some((x) => x.id === updated.id && !x.read_at) : !item.read_at;
      const estimatedUnread =
        wasUnread && updated.read_at ? Math.max(0, (latest?.unread ?? 1) - 1) : (latest?.unread ?? 0);
      setData((prev) => {
        if (!prev) return prev;
        const wasUnread = prev.items.some((x) => x.id === updated.id && !x.read_at);
        const nextUnread = wasUnread && updated.read_at ? Math.max(0, prev.unread - 1) : prev.unread;
        return {
          ...prev,
          unread: nextUnread,
          items: prev.items.map((x) => (x.id === updated.id ? updated : x)),
        };
      });
      if (detailItem?.id === updated.id) {
        setDetailItem(updated);
      }
      if (pendingReadFocusRef.current?.itemId === item.id) {
        pendingReadFocusRef.current.readyToRestore = true;
      }
      setLiveStatus(
        t("Notifikasi ditandai dibaca. {count} belum dibaca.", { count: number(estimatedUnread) }),
      );
      void load(pageRef.current);
    } catch (err) {
      if (pendingReadFocusRef.current?.itemId === item.id) {
        pendingReadFocusRef.current = null;
      }
      setActionError(err instanceof Error ? err.message : "Gagal menandai notifikasi dibaca.");
    } finally {
      markingRef.current = null;
      setMarkingId(null);
    }
  }

  async function handleInspectDetail(item: InboxItem) {
    if (detailId === item.id) {
      detailAbortRef.current?.abort();
      setDetailId(null);
      setDetailItem(null);
      setDetailError("");
      return;
    }
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    setDetailId(item.id);
    setDetailItem(null);
    setDetailError("");
    setDetailLoading(true);
    try {
      const verified = await fetchInboxDetail(item.id, controller.signal);
      if (!controller.signal.aborted) {
        setDetailItem(verified);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setDetailError(err instanceof Error ? err.message : "Detail notifikasi tidak tersedia.");
      }
    } finally {
      if (!controller.signal.aborted) {
        setDetailLoading(false);
      }
    }
  }

  const unread = data?.unread ?? 0;
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const effectivePageSize = data && data.page_size > 0 ? data.page_size : INBOX_PAGE_SIZE;
  const totalPages = data ? Math.max(1, Math.ceil(total / effectivePageSize)) : 1;

  return (
    <>
      <button
        type="button"
        className="toolbar-button notification-toggle"
        aria-label={unread ? t("Notifikasi ({value} belum dibaca)", { value: number(unread) }) : t("Notifikasi")}
        aria-expanded={open}
        aria-controls="mes-notifications"
        onClick={() => onOpenChange(!open)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
        </svg>
        {unread > 0 && <span aria-hidden="true">{number(unread)}</span>}
      </button>
      <section
        id="mes-notifications"
        ref={panelRef}
        className="toolbar-panel notification-inbox"
        aria-label={t("Kotak notifikasi")}
        hidden={!open}
      >
        <div className="panel-heading">
          <h2 ref={headingRef} tabIndex={-1}>{t("Notifikasi")}</h2>
          <button
            ref={refreshBtnRef}
            type="button"
            className="text-action"
            data-inbox-action="refresh"
            aria-disabled={loading || undefined}
            aria-busy={loading || undefined}
            onClick={() => {
              if (loading) return;
              void load(page);
            }}
          >
            {t("Muat ulang notifikasi")}
          </button>
        </div>
        <p className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="inbox-live-status">
          {liveStatus}
        </p>
        <p className="meta">
          {t("Kotak notifikasi pribadi dari server (lintas modul & penggantian meter). Membaca tidak membuat keputusan dan tidak menambah izin akses.")}
        </p>
        {error && (
          <div className="alert" role="alert">
            <span>{t(error)}</span>{" "}
            <button
              type="button"
              className="secondary"
              data-inbox-action="retry"
              aria-disabled={loading || undefined}
              aria-busy={loading || undefined}
              onClick={(e) => {
                if (loading) return;
                startActionFocus("retry", e.currentTarget);
                void load(page);
              }}
            >
              {t("Coba lagi")}
            </button>
          </div>
        )}
        {actionError && (
          <p className="alert" role="alert">{t(actionError)}</p>
        )}
        {loading && (!data || items.length === 0) ? (
          <p className="meta" role="status">{t("Memuat notifikasi…")}</p>
        ) : !error && data && total === 0 && items.length === 0 ? (
          <p className="empty" role="status">{t("Belum ada notifikasi pribadi.")}</p>
        ) : !error && data && total > 0 && items.length === 0 ? (
          <div className="meta" role="status" data-testid="inbox-empty-page-recovery">
            <p>
              {t("Terdapat {total} notifikasi pada server, tetapi halaman ini belum memuat baris. Muat ulang untuk mencoba lagi.", {
                total: number(total),
              })}
            </p>
            <button
              type="button"
              className="secondary"
              data-inbox-action="empty-recovery"
              aria-disabled={loading || undefined}
              aria-busy={loading || undefined}
              onClick={(e) => {
                if (loading) return;
                startActionFocus("empty-recovery", e.currentTarget);
                void load(1);
              }}
            >
              {t("Muat ulang notifikasi")}
            </button>
          </div>
        ) : (
          <ul>
            {items.map((item, itemIndex) => {
              const isGenericRule = item.event.startsWith("rule.");
              const primaryHref = inboxItemHref(item);
              const woHref = isGenericRule ? inboxWorkOrderHref(item) : null;
              const isAction = item.kind === "action";
              const isRead = Boolean(item.read_at);
              const isDetailOpen = detailId === item.id;
              const matchedRuleIds = Array.isArray(item.matched_rule_ids)
                ? item.matched_rule_ids
                : item.rule_id
                  ? [item.rule_id]
                  : [];
              return (
                <li
                  key={item.id}
                  data-inbox-id={item.id}
                  data-inbox-kind={item.kind}
                  data-inbox-event={item.event}
                  data-inbox-menu={item.menu ?? ""}
                  data-inbox-read={isRead ? "true" : "false"}
                  data-inbox-matched-rules={matchedRuleIds.join(",")}
                >
                  <div>
                    <strong>{t(eventLabelKey(item.event))}</strong>
                    <span className={isAction ? "status TEST_NG" : "draft-label"}>
                      {t(inboxKindLabelKey(item.kind))}
                    </span>
                    {item.priority && (
                      <span className={`priority-badge priority-${item.priority}`}>
                        {t(rulePriorityLabelKey(item.priority))}
                      </span>
                    )}
                    {isGenericRule && matchedRuleIds.length > 1 && (
                      <span className="draft-label" data-testid="inbox-matched-rules-badge">
                        {t("{count} aturan cocok", { count: number(matchedRuleIds.length) })}
                      </span>
                    )}
                    {!isRead ? (
                      <span className="draft-label">{t("Belum dibaca")}</span>
                    ) : (
                      <span className="meta">{t("Dibaca")}</span>
                    )}
                  </div>
                  <p className="meta">
                    {t("Site {site} · {reason}", {
                      site: number(item.site_id),
                      reason: t(recipientReasonLabelKey(item.reason)),
                    })}
                    {" · "}
                    <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString(locale)}</time>
                  </p>
                  {isGenericRule && (
                    <p className="meta">
                      {item.menu && <code>{item.menu}</code>}
                      {item.source && <> · <code>{item.source}</code></>}
                      {item.value !== undefined && item.value !== null && <> = <strong>{String(item.value)}</strong></>}
                      {item.object_key && <> · <code>{item.object_key}</code></>}
                    </p>
                  )}
                  <div className="notification-actions">
                    {primaryHref ? (
                      <a
                        className="text-action"
                        href={primaryHref}
                        onClick={() => onOpenChange(false)}
                      >
                        {t(isGenericRule ? (item.source === "stock.available" ? "Buka lot terkait" : "Buka menu terkait") : "Buka permohonan")}
                      </a>
                    ) : (
                      <span className="meta">{t("Tautan tidak tersedia")}</span>
                    )}
                    {woHref && (
                      <a
                        className="text-action"
                        href={woHref}
                        onClick={() => onOpenChange(false)}
                      >
                        {t("Buka WO terkait")}
                      </a>
                    )}
                    <button
                      type="button"
                      className="secondary"
                      data-inbox-action="detail"
                      aria-expanded={isDetailOpen}
                      onClick={() => void handleInspectDetail(item)}
                    >
                      {t(isDetailOpen ? "Tutup detail" : "Lihat detail")}
                    </button>
                    {!isRead && (
                      <button
                        type="button"
                        className="secondary"
                        data-inbox-action="mark-read"
                        aria-disabled={markingId === item.id || undefined}
                        aria-busy={markingId === item.id || undefined}
                        onClick={(e) => {
                          if (markingId === item.id) return;
                          void handleMarkRead(item, itemIndex, e.currentTarget);
                        }}
                      >
                        {t("Tandai dibaca")}
                      </button>
                    )}
                  </div>
                  {isDetailOpen && (
                    <div className="inbox-detail-box" data-testid="inbox-detail-box">
                      {detailLoading ? (
                        <p className="meta" role="status">{t("Memuat detail notifikasi…")}</p>
                      ) : detailError ? (
                        <p className="alert" role="alert">{t(detailError)}</p>
                      ) : detailItem ? (
                        <dl className="inbox-detail-list">
                          <div>
                            <dt>{t("ID kejadian")}</dt>
                            <dd><code>{detailItem.id}</code></dd>
                          </div>
                          {detailItem.menu && (
                            <div>
                              <dt>{t("Menu MES")}</dt>
                              <dd><code>{detailItem.menu}</code></dd>
                            </div>
                          )}
                          {detailItem.source && (
                            <div>
                              <dt>{t("Sumber")}</dt>
                              <dd><code>{detailItem.source}</code></dd>
                            </div>
                          )}
                          {detailItem.object_key && (
                            <div>
                              <dt>{t("Kunci objek")}</dt>
                              <dd><code>{detailItem.object_key}</code></dd>
                            </div>
                          )}
                          {detailItem.value !== undefined && detailItem.value !== null && (
                            <div>
                              <dt>{t("Nilai")}</dt>
                              <dd><strong>{String(detailItem.value)}</strong></dd>
                            </div>
                          )}
                          {detailItem.rule_id && (
                            <div>
                              <dt>{t("ID aturan")}</dt>
                              <dd><code>{detailItem.rule_id}</code></dd>
                            </div>
                          )}
                          {Array.isArray(detailItem.matched_rule_ids) && detailItem.matched_rule_ids.length > 0 && (
                            <div data-testid="inbox-detail-matched-rules">
                              <dt>{t("Aturan berkontribusi ({count})", { count: number(detailItem.matched_rule_ids.length) })}</dt>
                              <dd>
                                {detailItem.matched_rule_ids.map((rid, idx) => (
                                  <span key={rid}>
                                    {idx > 0 ? ", " : ""}
                                    <code>{rid}</code>
                                  </span>
                                ))}
                              </dd>
                            </div>
                          )}
                        </dl>
                      ) : null}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {data && totalPages > 1 && (
          <div className="notification-pager">
            <button
              ref={prevBtnRef}
              type="button"
              className="secondary"
              data-inbox-action="prev-page"
              aria-disabled={loading || page <= 1 || undefined}
              aria-busy={loading || undefined}
              onClick={(e) => {
                if (loading || page <= 1) return;
                startActionFocus("prev-page", e.currentTarget);
                setPage((p) => Math.max(1, p - 1));
              }}
            >
              {t("Sebelumnya")}
            </button>
            <span className="meta">
              {t("Halaman {page} dari {pages}", { page: number(page), pages: number(totalPages) })}
            </span>
            <button
              ref={nextBtnRef}
              type="button"
              className="secondary"
              data-inbox-action="next-page"
              aria-disabled={loading || page >= totalPages || undefined}
              aria-busy={loading || undefined}
              onClick={(e) => {
                if (loading || page >= totalPages) return;
                startActionFocus("next-page", e.currentTarget);
                setPage((p) => Math.min(totalPages, p + 1));
              }}
            >
              {t("Berikutnya")}
            </button>
          </div>
        )}
      </section>
    </>
  );
}

export function Notifications(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return simulator ? <SimulatorNotifications {...props} /> : <OperationalNotifications {...props} />;
}
