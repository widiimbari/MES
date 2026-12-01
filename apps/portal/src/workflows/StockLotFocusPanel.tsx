import { useEffect, useId, useRef } from "react";
import { LoadStatus } from "../Feedback";
import { useI18n } from "../i18n/Language";
import { usePlanningData } from "../orders/planning";
import { WorkspacePanel } from "./WorkspacePanel";
import type { InboxStockLotResponse, StockLotDetail } from "./accessApi";

export type SelectedStockLot = {
  siteId: number;
  lotCode: string;
};

export type StockLotTargetQuery = {
  messages: string[];
  sites: string[];
  lots: string[];
  siteIds?: string[];
  lotCodes?: string[];
};

type ParsedStockLotTarget =
  | { kind: "none" }
  | { kind: "message"; messageId: string }
  | { kind: "direct"; siteId: number; lotCode: string }
  | { kind: "ambiguous"; detailReason: "duplicate" | "mixed" | "incomplete" | "invalid" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SITE_ID = 32767; // Matches Rust i16 site_id contract in registers.rs

function formatDateTime(value: string | null | undefined, locale: string): string {
  if (!value) return "\u2014";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString(locale);
}

function parsePositiveSiteId(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= 1 && n <= MAX_SITE_ID ? n : null;
}

function parseStockLotTarget(q: StockLotTargetQuery): ParsedStockLotTarget {
  const { messages, sites, lots } = q;
  const extraAliases = (q.siteIds?.length ?? 0) + (q.lotCodes?.length ?? 0);

  if (messages.length === 0 && sites.length === 0 && lots.length === 0 && extraAliases === 0) {
    return { kind: "none" };
  }
  if (extraAliases > 0) {
    return { kind: "ambiguous", detailReason: "invalid" };
  }
  if (messages.length > 0 && (sites.length > 0 || lots.length > 0)) {
    return { kind: "ambiguous", detailReason: "mixed" };
  }
  if (messages.length > 1 || sites.length > 1 || lots.length > 1) {
    return { kind: "ambiguous", detailReason: "duplicate" };
  }
  if (messages.length === 1) {
    const trimmed = messages[0].trim();
    if (!UUID_RE.test(trimmed)) {
      return { kind: "ambiguous", detailReason: "invalid" };
    }
    return { kind: "message", messageId: trimmed };
  }
  if (sites.length !== 1 || lots.length !== 1) {
    return { kind: "ambiguous", detailReason: "incomplete" };
  }
  const parsedSiteId = parsePositiveSiteId(sites[0]);
  const rawLot = lots[0];
  if (parsedSiteId === null || rawLot.trim() === "" || rawLot.includes("\0")) {
    return { kind: "ambiguous", detailReason: "invalid" };
  }
  return { kind: "direct", siteId: parsedSiteId, lotCode: rawLot };
}

export function StockLotFocusPanel({
  targetQuery,
  onResolved,
  onFilterLot,
  onClear,
}: {
  targetQuery: StockLotTargetQuery;
  onResolved: (selected: SelectedStockLot | null) => void;
  onFilterLot?: (lotCode: string) => void;
  onClear: () => void;
}) {
  const { t, number, locale } = useI18n();
  const id = useId();
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const parsed = parseStockLotTarget(targetQuery);
  const hasMessage = parsed.kind === "message";
  const hasDirect = parsed.kind === "direct";

  const messageEndpoint = hasMessage ? `inbox/${encodeURIComponent(parsed.messageId)}/stock-lot` : null;
  const directEndpoint = hasDirect
    ? `warehouse/stock-lots/detail?${new URLSearchParams({ site_id: String(parsed.siteId), lot_code: parsed.lotCode }).toString()}`
    : null;

  const messageQuery = usePlanningData<InboxStockLotResponse>(messageEndpoint);
  const directQuery = usePlanningData<StockLotDetail>(directEndpoint);

  const resolvedLot: StockLotDetail | null = hasMessage
    ? !messageQuery.refreshing && !messageQuery.error
      ? (messageQuery.data?.lot ?? null)
      : null
    : hasDirect
      ? !directQuery.refreshing && !directQuery.error
        ? (directQuery.data ?? null)
        : null
      : null;

  useEffect(() => {
    if (resolvedLot) {
      onResolved({ siteId: resolvedLot.site_id, lotCode: resolvedLot.lot_code });
      window.requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }));
    } else {
      onResolved(null);
    }
  }, [resolvedLot, onResolved]);

  if (parsed.kind === "none") return null;

  const activeError = hasMessage ? messageQuery.error : hasDirect ? directQuery.error : undefined;
  const activeStatus = hasMessage ? messageQuery.errorStatus : hasDirect ? directQuery.errorStatus : undefined;
  const activeRefresh = hasMessage ? messageQuery.refresh : directQuery.refresh;
  const loading = hasMessage
    ? messageQuery.refreshing || (!messageQuery.data && !messageQuery.error)
    : hasDirect
      ? directQuery.refreshing || (!directQuery.data && !directQuery.error)
      : false;

  const isTransientError = Boolean(
    activeError && (activeStatus === undefined || activeStatus === 429 || activeStatus >= 500),
  );
  const isInvalidParam = Boolean(
    parsed.kind === "ambiguous" || (activeError && activeStatus === 400),
  );

  return (
    <WorkspacePanel title="Fokus lot stok" source="PostgreSQL">
      <div className="workspace-fields">
        {loading ? (
          <LoadStatus label="Memuat detail lot stok\u2026" />
        ) : isInvalidParam ? (
          <div
            className="workflow-message"
            role="status"
            data-testid="stock-lot-safe-state"
            data-safe-reason={parsed.kind === "ambiguous" ? "ambiguous" : "invalid"}
            data-safe-detail={parsed.kind === "ambiguous" ? parsed.detailReason : "server_400"}
          >
            <h3 id={`${id}-heading`} ref={headingRef} tabIndex={-1}>
              {t("Lot tujuan tidak dapat dipastikan")}
            </h3>
            <p>
              {t("Penunjuk lot pada tautan tidak lengkap atau tidak unik; pilih lot dari daftar stok yang sah.")}
            </p>
            <div className="form-actions">
              <button type="button" className="secondary" onClick={onClear} data-testid="btn-clear-stock-focus">
                {t("Kembali ke daftar stok")}
              </button>
            </div>
          </div>
        ) : activeError && isTransientError ? (
          <div
            className="alert"
            role="alert"
            data-testid="stock-lot-safe-state"
            data-safe-reason="transient"
          >
            <span>{t("Detail lot stok sementara tidak dapat dimuat.")} ({t(activeError)})</span>{" "}
            <button type="button" className="secondary" onClick={activeRefresh} data-testid="btn-retry-stock-focus">
              {t("Coba lagi")}
            </button>{" "}
            <button type="button" className="secondary" onClick={onClear} data-testid="btn-clear-stock-focus">
              {t("Kembali ke daftar stok")}
            </button>
          </div>
        ) : activeError ? (
          <div
            className="workflow-message"
            role="status"
            data-testid="stock-lot-safe-state"
            data-safe-reason="unavailable"
          >
            <h3 id={`${id}-heading`} ref={headingRef} tabIndex={-1}>
              {t("Lot tidak tersedia dalam cakupan Anda")}
            </h3>
            <p>
              {t(
                hasMessage
                  ? "Lot asal dari pesan ini tidak tersedia dalam cakupan izin baca Anda saat ini."
                  : "Lot yang diminta tidak tersedia dalam cakupan izin baca Anda saat ini.",
              )}
            </p>
            <div className="form-actions">
              <button type="button" className="secondary" onClick={onClear} data-testid="btn-clear-stock-focus">
                {t("Kembali ke daftar stok")}
              </button>
            </div>
          </div>
        ) : resolvedLot ? (
          <div
            data-testid="stock-lot-focus-panel"
            data-focus-mode={hasMessage ? "message" : "direct"}
            data-focus-site={String(resolvedLot.site_id)}
            data-focus-lot={resolvedLot.lot_code}
          >
            <h3 id={`${id}-heading`} ref={headingRef} tabIndex={-1}>
              {t("Lot terpilih: {lot} (Site #{site})", {
                lot: resolvedLot.lot_code,
                site: number(resolvedLot.site_id),
              })}
            </h3>
            <dl className="workflow-facts">
              <div>
                <dt>{t("Lot")}</dt>
                <dd data-testid="stock-lot-code"><code>{resolvedLot.lot_code}</code></dd>
              </div>
              <div>
                <dt>{t("Site")}</dt>
                <dd data-testid="stock-lot-site">#{number(resolvedLot.site_id)}</dd>
              </div>
              <div>
                <dt>{t("Material")}</dt>
                <dd>{resolvedLot.material} ({resolvedLot.uom})</dd>
              </div>
              <div>
                <dt>{t("Lokasi")}</dt>
                <dd>{resolvedLot.location || "\u2014"}</dd>
              </div>
              {hasMessage && messageQuery.data && (
                <div>
                  <dt>{t("Tersedia saat pesan dikirim")}</dt>
                  <dd data-testid="stock-lot-sent-value">
                    <strong>
                      {messageQuery.data.sent_value !== null && messageQuery.data.sent_value !== undefined
                        ? `${number(messageQuery.data.sent_value)} ${resolvedLot.uom}`
                        : "\u2014"}
                    </strong>
                    <div className="meta">
                      {t("Dikirim pada {time}", { time: formatDateTime(messageQuery.data.sent_at, locale) })}
                    </div>
                  </dd>
                </div>
              )}
              <div>
                <dt>{t("Tersedia sekarang")}</dt>
                <dd data-testid="stock-lot-current-available">
                  <strong>{number(resolvedLot.available)} {resolvedLot.uom}</strong>
                  <div className="meta">
                    {t("On-hand {onHand} \u00b7 Dicadangkan {reserved}", {
                      onHand: number(resolvedLot.on_hand),
                      reserved: number(resolvedLot.reserved),
                    })}
                  </div>
                </dd>
              </div>
            </dl>
            <div className="form-actions">
              {onFilterLot && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => onFilterLot(resolvedLot.lot_code)}
                  data-testid="btn-filter-stock-table"
                >
                  {t("Saring tabel ke lot ini")}
                </button>
              )}
              <button
                type="button"
                className="secondary"
                onClick={onClear}
                data-testid="btn-clear-stock-focus"
              >
                {t("Tutup fokus lot")}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </WorkspacePanel>
  );
}
