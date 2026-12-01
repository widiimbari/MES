import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CommandError, request } from "../data";
import { LoadStatus, PendingButton } from "../Feedback";
import { useI18n } from "../i18n/Language";
import { usePlanningData } from "../orders/planning";
import { useCommand } from "../orders/useEngineeringCommand";
import {
  canMovePowerCheckDraftRow,
  isPowerCheckWoWritable,
  movePowerCheckDraftRowByKey,
  nextPowerCheckRunIndex,
  POWER_CHECK_CHANNEL_FLAGS,
  POWER_CHECK_MAX_ROWS,
  POWER_CHECK_PLAIN_FIELDS,
  sortPowerCheckDraftRows,
  toPowerCheckDraftRows,
  validatePowerCheckDraftRows,
  type PowerCheckDraftRow,
  type PowerCheckResponse,
} from "../parameters/powerCheck";
import { useAccess } from "./RecordAccess";

export type PowerCheckDraft = {
  baseRevision: number;
  rows: PowerCheckDraftRow[];
  conflict: boolean;
};

export type PowerCheckDraftProps = {
  draft?: PowerCheckDraft;
  updateDraft: (update: (previous?: PowerCheckDraft) => PowerCheckDraft | undefined) => void;
};

type WoPowerCheckEditorProps = PowerCheckDraftProps & {
  woId: string;
  woOrderNo: string;
  woStatus?: string;
  stepId: number;
  stepProcess: string;
  stepName: string;
};

export function WoPowerCheckEditor({
  woId,
  woOrderNo,
  woStatus,
  stepId,
  stepProcess,
  stepName,
  draft,
  updateDraft,
}: WoPowerCheckEditorProps) {
  const { t, number } = useI18n();
  const can = useAccess();
  const cmd = useCommand();
  const baseId = useId();
  const endpoint = `planning/work-orders/${encodeURIComponent(woId)}/steps/${stepId}/power-check`;

  const [open, setOpen] = useState(false);
  const query = usePlanningData<PowerCheckResponse>(open ? endpoint : null);

  const [serverData, setServerData] = useState<PowerCheckResponse>();
  const dirty = Boolean(draft);
  const baseRevision = draft?.baseRevision ?? serverData?.revision ?? null;
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const [notice, setNotice] = useState("");
  const [reorderAnnouncement, setReorderAnnouncement] = useState("");
  const [localError, setLocalError] = useState("");
  const [validationAttempt, setValidationAttempt] = useState(0);
  const validationSummaryRef = useRef<HTMLParagraphElement>(null);
  const queryErrorRef = useRef<HTMLParagraphElement>(null);
  const summaryBarRef = useRef<HTMLSpanElement>(null);
  const busyStatusRef = useRef<HTMLParagraphElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const rowToggleRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const rowUpRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const rowDownRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingMoveFocusRef = useRef<{ rowKey: string; delta: -1 | 1; prevRows: PowerCheckDraftRow[] } | null>(null);
  const pendingActionFocusRef = useRef<"save-busy" | "save-settle" | "reload-busy" | "reload-settle" | null>(null);

  // Sync refs prevent stale GET responses from rolling back accepted PUT revisions or clobbering drafts.
  const appliedQueryRef = useRef<PowerCheckResponse | undefined>(undefined);
  const minAcceptedRevRef = useRef<number>(0);
  const discardOnReloadRef = useRef<PowerCheckDraft | undefined>(undefined);
  const historyReqIdRef = useRef<number>(0);
  const copyReqIdRef = useRef<number>(0);

  // Historical revision viewer (?revision=N)
  const [historyRev, setHistoryRev] = useState("");
  const [historyData, setHistoryData] = useState<PowerCheckResponse | null>(null);
  const [historyError, setHistoryError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);

  // Copy from another WO explicit revision (GET source -> local draft -> confirmed PUT)
  const [copyWoId, setCopyWoId] = useState("");
  const [copyStepId, setCopyStepId] = useState(String(stepId));
  const [copyRev, setCopyRev] = useState("1");
  const [copyBusy, setCopyBusy] = useState(false);
  const [copyNote, setCopyNote] = useState("");
  const [copyError, setCopyError] = useState("");

  useEffect(() => () => {
    historyReqIdRef.current += 1;
    copyReqIdRef.current += 1;
  }, []);

  useEffect(() => {
    if (query.refreshing) return;
    if (query.error) {
      discardOnReloadRef.current = undefined;
      setReloading(false);
      return;
    }
    if (!query.data || query.data === appliedQueryRef.current) return;

    appliedQueryRef.current = query.data;
    setReloading(false);
    if (query.data.revision < minAcceptedRevRef.current) return;

    minAcceptedRevRef.current = query.data.revision;
    setServerData(query.data);
    const discard = discardOnReloadRef.current;
    discardOnReloadRef.current = undefined;
    if (discard) {
      updateDraft(previous => previous === discard ? undefined : previous);
      setSelectedKey(null);
    }
  }, [query.data, query.error, query.refreshing, updateDraft]);

  useEffect(() => {
    if (validationAttempt) validationSummaryRef.current?.focus();
  }, [validationAttempt]);

  const woWritable = isPowerCheckWoWritable(woStatus);
  const canEdit = can("engineering.edit") && woWritable;
  const isBusy = cmd.busy || reloading || copyBusy;
  const hasConflict = Boolean(draft?.conflict);
  const mutationLocked = !canEdit || isBusy;
  const hasLoaded = baseRevision !== null;
  const latestRevision = Math.max(serverData?.revision ?? 0, baseRevision ?? 0);

  const orderedRows = useMemo(
    () => sortPowerCheckDraftRows(draft?.rows ?? toPowerCheckDraftRows(serverData?.rows ?? [])),
    [draft?.rows, serverData],
  );
  const validation = useMemo(() => validatePowerCheckDraftRows(orderedRows), [orderedRows]);

  useLayoutEffect(() => {
    const pendingMove = pendingMoveFocusRef.current;
    if (!pendingMove || orderedRows === pendingMove.prevRows) return;
    pendingMoveFocusRef.current = null;
    const originBtn = pendingMove.delta === -1
      ? rowUpRefs.current.get(pendingMove.rowKey)
      : rowDownRefs.current.get(pendingMove.rowKey);
    const oppositeBtn = pendingMove.delta === -1
      ? rowDownRefs.current.get(pendingMove.rowKey)
      : rowUpRefs.current.get(pendingMove.rowKey);
    const target =
      (originBtn && !originBtn.disabled ? originBtn : null) ??
      (oppositeBtn && !oppositeBtn.disabled ? oppositeBtn : null) ??
      rowToggleRefs.current.get(pendingMove.rowKey);
    if (target && document.activeElement !== target) target.focus({ preventScroll: true });
  }, [orderedRows]);

  useLayoutEffect(() => {
    const phase = pendingActionFocusRef.current;
    if (!phase) return;
    const active = document.activeElement;
    const focusLost = !active || active === document.body;
    if (phase === "save-busy") {
      if (cmd.busy) {
        if (busyStatusRef.current) {
          busyStatusRef.current.focus({ preventScroll: true });
          pendingActionFocusRef.current = "save-settle";
        }
        return;
      }
      pendingActionFocusRef.current = null;
      if (focusLost) {
        const target = (draft?.conflict || localError ? alertRef.current : noticeRef.current) ?? summaryBarRef.current;
        target?.focus({ preventScroll: true });
      }
      return;
    }
    if (phase === "save-settle") {
      if (cmd.busy) return;
      pendingActionFocusRef.current = null;
      if (focusLost) {
        const target = (draft?.conflict || localError ? alertRef.current : noticeRef.current) ?? summaryBarRef.current;
        target?.focus({ preventScroll: true });
      }
      return;
    }
    if (phase === "reload-busy") {
      if (reloading) {
        if (busyStatusRef.current) {
          busyStatusRef.current.focus({ preventScroll: true });
          pendingActionFocusRef.current = "reload-settle";
        }
        return;
      }
      pendingActionFocusRef.current = null;
      if (focusLost) {
        (query.error ? queryErrorRef.current : summaryBarRef.current)?.focus({ preventScroll: true });
      }
      return;
    }
    if (phase === "reload-settle") {
      if (reloading) return;
      pendingActionFocusRef.current = null;
      if (focusLost) {
        (query.error ? queryErrorRef.current : summaryBarRef.current)?.focus({ preventScroll: true });
      }
    }
  }, [cmd.busy, reloading, draft?.conflict, localError, notice, query.error, hasLoaded]);
  const selectedIdx = useMemo(
    () => (selectedKey ? orderedRows.findIndex(row => row.key === selectedKey) : -1),
    [orderedRows, selectedKey],
  );
  const selectedRow = selectedIdx >= 0 ? orderedRows[selectedIdx] : undefined;
  const selectedIssues = useMemo(
    () => (selectedIdx < 0 ? [] : validation.issues.filter(issue => issue.rowIndex === selectedIdx)),
    [validation.issues, selectedIdx],
  );

  function mutateDraft(nextRows: PowerCheckDraftRow[], nextSelectedKey?: string | null) {
    if (mutationLocked || baseRevision === null) return;
    updateDraft(previous => ({
      baseRevision: previous?.baseRevision ?? baseRevision,
      rows: sortPowerCheckDraftRows(nextRows),
      conflict: previous?.conflict ?? false,
    }));
    setNotice("");
    setLocalError("");
    setValidationAttempt(0);
    if (nextSelectedKey !== undefined) setSelectedKey(nextSelectedKey);
  }

  function addRow() {
    if (mutationLocked || orderedRows.length >= POWER_CHECK_MAX_ROWS) return;
    const nextIdx = nextPowerCheckRunIndex(orderedRows);
    const key = `pc-new-${crypto.randomUUID()}`;
    const entry: PowerCheckDraftRow = {
      key,
      runIndexText: String(nextIdx),
      fields: {},
    };
    mutateDraft([...orderedRows, entry], key);
  }

  function removeRow(rowKey: string) {
    if (mutationLocked) return;
    const index = orderedRows.findIndex(row => row.key === rowKey);
    if (index < 0) return;
    const next = orderedRows.filter(row => row.key !== rowKey);
    let nextSel = selectedKey;
    if (selectedKey === rowKey) {
      nextSel = next.length > 0 ? next[Math.min(index, next.length - 1)].key : null;
    }
    mutateDraft(next, nextSel);
  }

  function reorderRow(rowKey: string, delta: -1 | 1) {
    if (mutationLocked) return;
    const moved = movePowerCheckDraftRowByKey(orderedRows, rowKey, delta);
    if (!moved.changed) return;
    pendingMoveFocusRef.current = { rowKey, delta, prevRows: orderedRows };
    mutateDraft(moved.rows);
    const msg = t("Baris Power Check dipindahkan. Klik Simpan Power Check agar perubahan tersimpan.");
    setNotice(msg);
    setReorderAnnouncement(msg);
  }

  function updateRunIndex(rowKey: string, value: string) {
    if (mutationLocked) return;
    mutateDraft(orderedRows.map(row => (row.key === rowKey ? { ...row, runIndexText: value } : row)));
  }

  function updateField(rowKey: string, fieldKey: string, value: string, deleteWhenEmpty: boolean) {
    if (mutationLocked) return;
    mutateDraft(
      orderedRows.map(row => {
        if (row.key !== rowKey) return row;
        const nextFields = { ...row.fields };
        if (deleteWhenEmpty && value === "") {
          delete nextFields[fieldKey];
        } else {
          nextFields[fieldKey] = value;
        }
        return { ...row, fields: nextFields };
      }),
    );
  }

  function clearField(rowKey: string, fieldKey: string) {
    if (mutationLocked) return;
    mutateDraft(
      orderedRows.map(row => {
        if (row.key !== rowKey) return row;
        const nextFields = { ...row.fields };
        delete nextFields[fieldKey];
        return { ...row, fields: nextFields };
      }),
    );
  }

  function clearAllRows() {
    if (mutationLocked || !orderedRows.length) return;
    if (!window.confirm(t("Kosongkan seluruh baris draf Power Check untuk WO ini? Perubahan baru tersimpan setelah Simpan Power Check diklik."))) {
      return;
    }
    mutateDraft([], null);
  }

  async function saveDraft() {
    if (mutationLocked || !draft || draft.conflict) return;
    setLocalError("");
    setNotice("");
    if (!validation.ok) {
      const first = validation.issues[0];
      if (first.rowIndex >= 0 && orderedRows[first.rowIndex]) {
        setSelectedKey(orderedRows[first.rowIndex].key);
      }
      setValidationAttempt(attempt => attempt + 1);
      return;
    }
    setValidationAttempt(0);
    pendingActionFocusRef.current = "save-busy";
    try {
      const saved = await cmd.run<PowerCheckResponse>(
        endpoint,
        { expected_revision: draft.baseRevision, rows: validation.payloadRows },
        "PUT",
      );
      minAcceptedRevRef.current = Math.max(minAcceptedRevRef.current, saved.revision);
      // Mark pre-save query.data as already consumed so it cannot overwrite the saved revision while follow-up GET is in flight.
      appliedQueryRef.current = query.data;
      historyReqIdRef.current += 1;
      setServerData(saved);
      updateDraft(previous => previous === draft ? undefined : previous);
      setSelectedKey(null);
      setHistoryRev("");
      setHistoryData(null);
      setHistoryError("");
      setHistoryLoading(false);
      setCopyNote("");
      setNotice(
        t("Daftar Power Check WO {wo} tersimpan (revisi {rev}, {count} baris).", {
          wo: woOrderNo,
          rev: number(saved.revision),
          count: number(saved.rows.length),
        }),
      );
      query.refresh();
    } catch (error) {
      if (error instanceof CommandError && error.code === "POWER_CHECK_REVISION_CONFLICT") {
        updateDraft(previous => previous?.baseRevision === draft.baseRevision
          ? { ...previous, conflict: true }
          : previous);
      }
      setLocalError(error instanceof Error ? error.message : t("Layanan belum dapat memenuhi permintaan."));
    }
  }

  function reloadLatest(discardDraft = false) {
    if (isBusy) return;
    if (discardDraft && draft && !window.confirm(
      t("Buang draf Power Check WO ini dan muat revisi terbaru?"),
    )) return;
    discardOnReloadRef.current = discardDraft ? draft : undefined;
    pendingActionFocusRef.current = "reload-busy";
    setReloading(true);
    setLocalError("");
    setNotice("");
    setValidationAttempt(0);
    query.refresh();
  }

  async function loadHistoricalRevision(revText: string) {
    const reqId = ++historyReqIdRef.current;
    setHistoryRev(revText);
    setHistoryError("");
    setHistoryData(null);
    if (!revText) {
      setHistoryLoading(false);
      return;
    }
    setHistoryLoading(true);
    try {
      const data = await request<PowerCheckResponse>(`${endpoint}?revision=${encodeURIComponent(revText)}`);
      if (historyReqIdRef.current !== reqId) return;
      setHistoryData(data);
    } catch (error) {
      if (historyReqIdRef.current !== reqId) return;
      setHistoryError(error instanceof Error ? error.message : t("Layanan belum dapat memenuhi permintaan."));
    } finally {
      if (historyReqIdRef.current === reqId) setHistoryLoading(false);
    }
  }

  async function loadCopySource() {
    if (mutationLocked) return;
    setCopyError("");
    setCopyNote("");
    const srcWo = copyWoId.trim();
    const srcStep = copyStepId.trim();
    const srcRev = copyRev.trim();
    if (!srcWo || !/^[0-9]+$/.test(srcStep) || !/^[1-9][0-9]*$/.test(srcRev)) {
      setCopyError(t("Masukkan UUID WO sumber, ID langkah sumber, dan nomor revisi sumber (≥ 1) secara eksplisit."));
      return;
    }
    const reqId = ++copyReqIdRef.current;
    setCopyBusy(true);
    try {
      const src = await request<PowerCheckResponse>(
        `planning/work-orders/${encodeURIComponent(srcWo)}/steps/${srcStep}/power-check?revision=${encodeURIComponent(srcRev)}`,
      );
      if (copyReqIdRef.current !== reqId) return;
      if (
        orderedRows.length > 0 &&
        !window.confirm(
          t("Ganti draf Power Check WO ini dengan {count} baris dari WO sumber revisi {rev}?", {
            count: number(src.rows.length),
            rev: number(src.revision),
          }),
        )
      ) {
        return;
      }
      mutateDraft(toPowerCheckDraftRows(src.rows), null);
      setCopyNote(
        t("Memuat {count} baris dari WO sumber revisi {rev} ke draf lokal (belum disimpan). Periksa lalu klik Simpan Power Check untuk menulis revisi baru pada WO {wo}.", {
          count: number(src.rows.length),
          rev: number(src.revision),
          wo: woOrderNo,
        }),
      );
    } catch (error) {
      if (copyReqIdRef.current !== reqId) return;
      setCopyError(error instanceof Error ? error.message : t("Layanan belum dapat memenuhi permintaan."));
    } finally {
      if (copyReqIdRef.current === reqId) setCopyBusy(false);
    }
  }

  const historyOptions = Array.from({ length: latestRevision }, (_, idx) => latestRevision - idx);

  return (
    <details
      className="eng-order-recipe-details eng-order-power-check"
      open={open}
      onToggle={event => setOpen(event.currentTarget.open)}
    >
      <summary>
        {t("Daftar Power Check per WO (0052)")} · {stepProcess} ({stepName})
      </summary>
      <div className="eng-power-check-body">
        <p className="sr-only" role="status" aria-live="polite">
          {reorderAnnouncement}
        </p>
        <p className="eng-cmd-note">
          {t("Pemilik daftar adalah WO {wo} (bukan resep master); perubahan hanya disimpan saat Simpan Power Check diklik (tanpa simpan otomatis). Eksekusi bangku metrologi fisik tetap UNSUPPORTED.", {
            wo: woOrderNo,
          })}
        </p>

        {query.error && (
          <p className="alert" role="alert" tabIndex={-1} ref={queryErrorRef}>
            {t(query.error)}{" "}
            <button type="button" className="secondary" disabled={isBusy} onClick={() => reloadLatest(Boolean(draft?.conflict))}>
              {t("Coba lagi")}
            </button>
          </p>
        )}

        {!hasLoaded && !query.error && open && <LoadStatus label="Memuat daftar Power Check WO…" />}

        {hasLoaded && (
          <>
            <div className="eng-power-check-bar">
              <span className="eng-order-sim-schema" tabIndex={-1} ref={summaryBarRef}>
                {t("Revisi tersimpan: {rev} · {count} baris draf", {
                  rev: number(baseRevision ?? 0),
                  count: number(orderedRows.length),
                })}
                {dirty && ` · ${t("Belum disimpan")}`}
              </span>
              {historyOptions.length > 0 && (
                <div className="eng-power-check-rev">
                  <label htmlFor={`${baseId}-history`}>{t("Baca revisi historis")}</label>
                  <select
                    id={`${baseId}-history`}
                    className="themed-picker"
                    value={historyRev}
                    onChange={e => void loadHistoricalRevision(e.target.value)}
                  >
                    <option value="">{t("Revisi aktif ({rev})", { rev: number(latestRevision) })}</option>
                    {historyOptions.map(rev => (
                      <option key={rev} value={String(rev)}>
                        {t("Revisi {rev}", { rev: number(rev) })}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {!woWritable && (
              <p className="alert" role="alert">
                {t("Status WO saat ini ({status}) mengunci daftar Power Check (hanya Draft atau Released yang dapat ditulis).", {
                  status: woStatus || "—",
                })}
              </p>
            )}

            {!can("engineering.edit") && woWritable && (
              <p className="notice" role="status">
                {t("Mode hanya baca: izin engineering.edit diperlukan untuk menyimpan daftar Power Check.")}
              </p>
            )}

            {cmd.busy && (
              <p className="notice" role="status" tabIndex={-1} ref={busyStatusRef}>
                {t("Menyimpan daftar Power Check… Kontrol edit dikunci sementara.")}
              </p>
            )}
            {reloading && !cmd.busy && (
              <p className="notice" role="status" tabIndex={-1} ref={busyStatusRef}>
                {t("Memuat ulang revisi terbaru…")}
              </p>
            )}

            {historyLoading && <LoadStatus label="Memuat revisi historis…" />}
            {historyError && (
              <p className="alert" role="alert">
                {t(historyError)}
              </p>
            )}
            {historyData && (
              <div className="notice eng-power-check-history" role="status">
                <p>
                  <strong>
                    {t("Tinjauan revisi historis {rev} ({count} baris · hanya baca)", {
                      rev: number(historyData.revision),
                      count: number(historyData.rows.length),
                    })}
                  </strong>
                </p>
                {historyData.rows.length > 0 ? (
                  <ul>
                    {historyData.rows.map(row => (
                      <li key={row.run_index}>
                        <code>RUNINDEX {row.run_index}</code>:{" "}
                        {Object.entries(row.fields)
                          .map(([k, v]) => `${k}=${v}`)
                          .join(" · ")}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{t("Revisi ini menyimpan daftar kosong (0 baris).")}</p>
                )}
              </div>
            )}

            {canEdit && (
              <div className="eng-power-check-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={isBusy || orderedRows.length >= POWER_CHECK_MAX_ROWS}
                  onClick={addRow}
                >
                  {t("Tambah baris Power Check")}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={isBusy || orderedRows.length === 0}
                  onClick={clearAllRows}
                >
                  {t("Kosongkan daftar")}
                </button>
                <PendingButton
                  type="button"
                  className="primary"
                  busy={cmd.busy}
                  disabled={!dirty || isBusy || baseRevision === null || hasConflict}
                  onClick={() => void saveDraft()}
                >
                  {t("Simpan Power Check")}
                </PendingButton>
              </div>
            )}

            {notice && (
              <p className="notice" role="status" tabIndex={-1} ref={noticeRef}>
                {notice}
              </p>
            )}
            {copyNote && (
              <p className="notice" role="status">
                {copyNote}
              </p>
            )}
            {validationAttempt > 0 && !validation.ok && (
              <p className="alert" tabIndex={-1} ref={validationSummaryRef}>
                {t(validation.issues[0].messageKey, validation.issues[0].params)}
              </p>
            )}
            {(localError || draft?.conflict) && (
              <div className="alert" role="alert" tabIndex={-1} ref={alertRef}>
                {localError && <p>{t(localError)}</p>}
                {draft?.conflict && (
                  <p>
                    {t("Konflik revisi terdeteksi — draf lokal Anda tetap dipertahankan dan tidak dikirim ulang otomatis.")}{" "}
                    <button type="button" className="secondary" disabled={isBusy} onClick={() => reloadLatest(true)}>
                      {t("Muat ulang revisi terbaru")}
                    </button>
                  </p>
                )}
              </div>
            )}

            {orderedRows.length === 0 ? (
              <p className="empty" role="status">
                {t("Belum ada baris Power Check pada WO ini.")}
              </p>
            ) : (
              <div
                className="eng-cmd-scroll"
                role="group"
                tabIndex={0}
                aria-label={t("Daftar Power Check WO {wo}", { wo: woOrderNo })}
              >
                <table className="eng-cmd-table">
                  <caption className="sr-only">
                    {t("Daftar Power Check WO {wo}", { wo: woOrderNo })}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">RUNINDEX</th>
                      <th scope="col">POINTNAME</th>
                      <th scope="col">POWERFACTOR</th>
                      <th scope="col">{t("Kanal aktif")}</th>
                      <th scope="col">{t("Kolom terisi")}</th>
                      <th scope="col">{t("Tindakan")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orderedRows.map((row, index) => {
                      const activeChannels = POWER_CHECK_CHANNEL_FLAGS.filter(ch => row.fields[ch] === "1");
                      const rowErrors = validation.issues.filter(issue => issue.rowIndex === index);
                      const isSelected = selectedKey === row.key;
                      const canUp = !isBusy && canMovePowerCheckDraftRow(orderedRows, index, -1);
                      const canDown = !isBusy && canMovePowerCheckDraftRow(orderedRows, index, 1);
                      return (
                        <tr key={row.key} data-row-key={row.key} data-selected={isSelected ? "true" : undefined}>
                          <th scope="row">
                            <code>{row.runIndexText || "—"}</code>
                          </th>
                          <td>{row.fields.POINTNAME || "—"}</td>
                          <td>{row.fields.POWERFACTOR || "—"}</td>
                          <td>{activeChannels.length ? activeChannels.join(", ") : "—"}</td>
                          <td>
                            {number(Object.keys(row.fields).length)}
                            {rowErrors.length > 0 && (
                              <span className="status status-warning"> · {t("{count} perlu diperbaiki", { count: number(rowErrors.length) })}</span>
                            )}
                          </td>
                          <td className="eng-power-check-row-actions">
                            <button
                              ref={el => { if (el) rowToggleRefs.current.set(row.key, el); else rowToggleRefs.current.delete(row.key); }}
                              type="button"
                              className="text-action"
                              aria-pressed={isSelected}
                              onClick={() => setSelectedKey(isSelected ? null : row.key)}
                            >
                              {t(isSelected ? "Tutup baris" : canEdit ? "Ubah baris" : "Lihat baris")}
                            </button>
                            {canEdit && (
                              <>
                                <button
                                  ref={el => { if (el) rowUpRefs.current.set(row.key, el); else rowUpRefs.current.delete(row.key); }}
                                  type="button"
                                  className="text-action"
                                  disabled={!canUp}
                                  aria-label={t("Naikkan baris Power Check {row}", { row: number(index + 1) })}
                                  onClick={() => reorderRow(row.key, -1)}
                                >
                                  ↑
                                </button>
                                <button
                                  ref={el => { if (el) rowDownRefs.current.set(row.key, el); else rowDownRefs.current.delete(row.key); }}
                                  type="button"
                                  className="text-action"
                                  disabled={!canDown}
                                  aria-label={t("Turunkan baris Power Check {row}", { row: number(index + 1) })}
                                  onClick={() => reorderRow(row.key, 1)}
                                >
                                  ↓
                                </button>
                                <button
                                  type="button"
                                  className="text-action"
                                  disabled={isBusy}
                                  onClick={() => removeRow(row.key)}
                                >
                                  {t("Hapus")}
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {selectedRow && selectedIdx >= 0 && (
              <fieldset className="form-section eng-power-check-editor" data-row-key={selectedRow.key}>
                <legend>
                  {t("Detail baris Power Check #{row}", { row: number(selectedIdx + 1) })}
                </legend>
                {selectedIssues.length > 0 && (
                  <ul className="alert">
                    {[...new Set(selectedIssues.map(issue => issue.field))].map(field => (
                      <li key={field} id={`${baseId}-issue-${field}`}>
                        {selectedIssues.filter(issue => issue.field === field)
                          .map(issue => t(issue.messageKey, issue.params)).join(" ")}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="eng-power-check-grid">
                  <label htmlFor={`${baseId}-run-index`}>
                    <span>RUNINDEX *</span>
                    <input
                      id={`${baseId}-run-index`}
                      type="text"
                      inputMode="numeric"
                      readOnly={mutationLocked}
                      aria-invalid={selectedIssues.some(i => i.field === "run_index") || undefined}
                      aria-describedby={selectedIssues.some(i => i.field === "run_index") ? `${baseId}-issue-run_index` : undefined}
                      value={selectedRow.runIndexText}
                      onChange={e => updateRunIndex(selectedRow.key, e.target.value)}
                    />
                  </label>
                  {POWER_CHECK_PLAIN_FIELDS.map(fieldKey => {
                    const hasIssue = selectedIssues.some(i => i.field === fieldKey);
                    const hasKey = Object.hasOwn(selectedRow.fields, fieldKey);
                    return (
                      <label key={fieldKey} htmlFor={`${baseId}-f-${fieldKey}`}>
                        <span>{fieldKey}</span>
                        <input
                          id={`${baseId}-f-${fieldKey}`}
                          type="text"
                          readOnly={mutationLocked}
                          aria-invalid={hasIssue || undefined}
                          aria-describedby={hasIssue ? `${baseId}-issue-${fieldKey}` : undefined}
                          value={hasKey ? selectedRow.fields[fieldKey] : ""}
                          onChange={e => updateField(selectedRow.key, fieldKey, e.target.value, true)}
                        />
                      </label>
                    );
                  })}
                </div>
                <details className="eng-order-recipe-details" open>
                  <summary>{t("Kanal Power Check (14 kanal · flag 0/1 & batas UP/DOWN)")}</summary>
                  <div className="eng-power-check-channels">
                    {POWER_CHECK_CHANNEL_FLAGS.map(ch => {
                      const upKey = `${ch}UP`;
                      const downKey = `${ch}DOWN`;
                      const flagVal = selectedRow.fields[ch] ?? "";
                      const flagIssue = selectedIssues.some(i => i.field === ch);
                      const upIssue = selectedIssues.some(i => i.field === upKey);
                      const downIssue = selectedIssues.some(i => i.field === downKey);
                      return (
                        <div key={ch} className="eng-power-check-channel-row">
                          <div className="eng-power-check-field">
                            <label htmlFor={`${baseId}-ch-${ch}`}>{ch}</label>
                            <select
                              id={`${baseId}-ch-${ch}`}
                              disabled={mutationLocked}
                              aria-invalid={flagIssue || undefined}
                              aria-describedby={flagIssue ? `${baseId}-issue-${ch}` : undefined}
                              value={flagVal}
                              onChange={e => {
                                const val = e.target.value;
                                if (val === "") clearField(selectedRow.key, ch);
                                else updateField(selectedRow.key, ch, val, false);
                              }}
                            >
                              <option value="">—</option>
                              <option value="0">0</option>
                              <option value="1">1</option>
                            </select>
                          </div>
                          <label htmlFor={`${baseId}-ch-${upKey}`}>
                            <span>{upKey}</span>
                            <input
                              id={`${baseId}-ch-${upKey}`}
                              type="text"
                              readOnly={mutationLocked}
                              aria-invalid={upIssue || undefined}
                              aria-describedby={upIssue ? `${baseId}-issue-${upKey}` : undefined}
                              value={selectedRow.fields[upKey] ?? ""}
                              onChange={e => updateField(selectedRow.key, upKey, e.target.value, true)}
                            />
                          </label>
                          <label htmlFor={`${baseId}-ch-${downKey}`}>
                            <span>{downKey}</span>
                            <input
                              id={`${baseId}-ch-${downKey}`}
                              type="text"
                              readOnly={mutationLocked}
                              aria-invalid={downIssue || undefined}
                              aria-describedby={downIssue ? `${baseId}-issue-${downKey}` : undefined}
                              value={selectedRow.fields[downKey] ?? ""}
                              onChange={e => updateField(selectedRow.key, downKey, e.target.value, true)}
                            />
                          </label>
                        </div>
                      );
                    })}
                  </div>
                </details>
              </fieldset>
            )}

            {canEdit && (
              <details className="eng-order-recipe-details eng-power-check-copy">
                <summary>{t("Salin dari revisi eksplisit WO lain")}</summary>
                <div className="eng-power-check-grid">
                  <label htmlFor={`${baseId}-copy-wo`}>
                    <span>{t("UUID WO sumber")}</span>
                    <input
                      id={`${baseId}-copy-wo`}
                      type="text"
                      disabled={isBusy}
                      value={copyWoId}
                      onChange={e => setCopyWoId(e.target.value)}
                    />
                  </label>
                  <label htmlFor={`${baseId}-copy-step`}>
                    <span>{t("ID langkah sumber")}</span>
                    <input
                      id={`${baseId}-copy-step`}
                      type="text"
                      inputMode="numeric"
                      disabled={isBusy}
                      value={copyStepId}
                      onChange={e => setCopyStepId(e.target.value)}
                    />
                  </label>
                  <label htmlFor={`${baseId}-copy-rev`}>
                    <span>{t("Revisi sumber")}</span>
                    <input
                      id={`${baseId}-copy-rev`}
                      type="text"
                      inputMode="numeric"
                      disabled={isBusy}
                      value={copyRev}
                      onChange={e => setCopyRev(e.target.value)}
                    />
                  </label>
                  <div className="eng-power-check-copy-btn">
                    <PendingButton
                      type="button"
                      className="secondary"
                      busy={copyBusy}
                      disabled={isBusy}
                      onClick={() => void loadCopySource()}
                    >
                      {t("Muat ke draf lokal")}
                    </PendingButton>
                  </div>
                </div>
                {copyError && (
                  <p className="alert" role="alert">
                    {t(copyError)}
                  </p>
                )}
              </details>
            )}
          </>
        )}
      </div>
    </details>
  );
}
