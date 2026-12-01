import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { LoadStatus } from "../Feedback";
import { orderUrl, traceUrl } from "../data";
import { ngPath, repairReviewPath } from "../factoryModules";
import { statusLabel, useI18n } from "../i18n/Language";
import { WorkspacePanel } from "./WorkspacePanel";
import {
  describeStationError,
  fetchRepairCases,
  fetchRepairLookup,
  formatProcedureLines,
  formatStationTimestamp,
  getReasonGuidance,
  isAbortError,
  normalizeScanInput,
  type RepairCasesPage,
  type RepairLookupResponse,
  type StationErrorInfo,
} from "./productionStationApi";
import "./productionStations.css";

function readInitialCaseId(): string {
  const rawHash = window.location.hash.slice(1);
  const queryIdx = rawHash.indexOf("?");
  if (queryIdx < 0) return "";
  return new URLSearchParams(rawHash.slice(queryIdx + 1)).get("case_id") || "";
}

export function RepairStationWorkspace({ initialBarcode = "" }: { initialBarcode?: string }) {
  const { t, locale, number } = useI18n();
  const scanInputId = useId();
  const scanHintId = useId();
  const scanErrorId = useId();
  const queueHeadingId = useId();
  const historyHeadingId = useId();

  const scanInputRef = useRef<HTMLInputElement>(null);
  const submitButtonRef = useRef<HTMLButtonElement>(null);
  const inputVersionRef = useRef(0);
  const mountedRef = useRef(true);
  const queueSeqRef = useRef(0);
  const queueAbortRef = useRef<AbortController | null>(null);
  const lookupSeqRef = useRef(0);
  const lookupAbortRef = useRef<AbortController | null>(null);
  const inflightLookupKeyRef = useRef<string | null>(null);

  const [scanInput, setScanInput] = useState(initialBarcode);
  const [inputInvalid, setInputInvalid] = useState(false);
  const [inputErrorText, setInputErrorText] = useState("");
  const [activeScan, setActiveScan] = useState("");
  const [activeCaseId, setActiveCaseId] = useState("");

  const [queuePage, setQueuePage] = useState(1);
  const [queueData, setQueueData] = useState<RepairCasesPage | null>(null);
  const [queueBusy, setQueueBusy] = useState(true);
  const [queueError, setQueueError] = useState<StationErrorInfo | null>(null);

  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupData, setLookupData] = useState<RepairLookupResponse | null>(null);
  const [lookupError, setLookupError] = useState<StationErrorInfo | null>(null);
  const [lastQuery, setLastQuery] = useState<{ scan?: string; caseId?: string } | null>(null);

  const loadQueue = useCallback(async (page: number) => {
    queueAbortRef.current?.abort();
    const controller = new AbortController();
    queueAbortRef.current = controller;
    const seq = ++queueSeqRef.current;
    setQueueBusy(true);
    setQueueError(null);
    try {
      const result = await fetchRepairCases(page, controller.signal);
      if (!mountedRef.current || seq !== queueSeqRef.current) return;
      setQueueData(result);
      setQueuePage(result.page);
    } catch (error) {
      if (isAbortError(error) || !mountedRef.current || seq !== queueSeqRef.current) return;
      setQueueError(describeStationError(error));
    } finally {
      if (mountedRef.current && seq === queueSeqRef.current) {
        setQueueBusy(false);
      }
    }
  }, []);

  const runLookup = useCallback(
    async (
      query: { scan?: string; caseId?: string },
      options?: {
        force?: boolean;
        focusMode?: "select-if-unedited" | "restore-no-select";
        expectedInputValue?: string;
      },
    ) => {
      const scan = query.scan ? normalizeScanInput(query.scan) : "";
      const caseId = query.caseId ? query.caseId.trim() : "";
      if (!scan && !caseId) {
        setInputInvalid(true);
        setInputErrorText("Masukkan atau pindai barcode/serial unit terlebih dahulu.");
        scanInputRef.current?.focus();
        return;
      }

      const key = `${scan}::${caseId}`;
      if (!options?.force && inflightLookupKeyRef.current === key) {
        return;
      }

      lookupAbortRef.current?.abort();
      const controller = new AbortController();
      lookupAbortRef.current = controller;
      const seq = ++lookupSeqRef.current;
      inflightLookupKeyRef.current = key;
      // Snapshot input edit version at request start so late responses never alter newer input.
      const startInputVersion = inputVersionRef.current;
      const expectedInput = options?.expectedInputValue ?? scanInputRef.current?.value ?? scan;

      setInputInvalid(false);
      setInputErrorText("");
      setLookupBusy(true);
      setLookupData(null);
      setLookupError(null);
      setLastQuery({ scan: scan || undefined, caseId: caseId || undefined });
      setActiveScan(scan);
      setActiveCaseId(caseId);

      const restoreFocusIfLost = () => {
        requestAnimationFrame(() => {
          if (!mountedRef.current || seq !== lookupSeqRef.current) return;
          const input = scanInputRef.current;
          if (!input || input.disabled) return;
          const active = document.activeElement;
          if (active !== null && active !== document.body) return;
          input.focus();
          if (inputVersionRef.current === startInputVersion && input.selectionStart !== input.selectionEnd) {
            const end = input.value.length;
            input.setSelectionRange(end, end);
          }
        });
      };

      try {
        const result = await fetchRepairLookup(
          { scan: scan || undefined, caseId: caseId || undefined },
          controller.signal,
        );
        if (!mountedRef.current || seq !== lookupSeqRef.current) return;
        setLookupData(result);
        setActiveCaseId(result.selected_case?.case_id ?? caseId);
        if (options?.focusMode === "select-if-unedited") {
          requestAnimationFrame(() => {
            if (!mountedRef.current || seq !== lookupSeqRef.current) return;
            const input = scanInputRef.current;
            if (!input || input.disabled) return;
            if (inputVersionRef.current !== startInputVersion || input.value !== expectedInput) return;
            const active = document.activeElement;
            if (
              active !== null &&
              active !== document.body &&
              active !== input &&
              active !== submitButtonRef.current
            ) {
              return;
            }
            input.focus();
            input.select();
          });
        } else if (options?.focusMode === "restore-no-select") {
          restoreFocusIfLost();
        }
      } catch (error) {
        if (isAbortError(error) || !mountedRef.current || seq !== lookupSeqRef.current) return;
        setLookupData(null);
        setLookupError(describeStationError(error));
        if (options?.focusMode === "restore-no-select") {
          restoreFocusIfLost();
        }
      } finally {
        if (mountedRef.current && seq === lookupSeqRef.current) {
          inflightLookupKeyRef.current = null;
          setLookupBusy(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    void loadQueue(1);
    const initialCase = readInitialCaseId();
    const trimmedBarcode = normalizeScanInput(initialBarcode);
    if (trimmedBarcode || initialCase) {
      inputVersionRef.current += 1;
      setScanInput(trimmedBarcode);
      void runLookup({
        scan: trimmedBarcode || undefined,
        caseId: initialCase || undefined,
      });
    } else {
      scanInputRef.current?.focus();
    }
    return () => {
      mountedRef.current = false;
      queueAbortRef.current?.abort();
      lookupAbortRef.current?.abort();
    };
  }, [initialBarcode, loadQueue, runLookup]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const scan = normalizeScanInput(scanInput);
    if (!scan) {
      setInputInvalid(true);
      setInputErrorText("Masukkan atau pindai barcode/serial unit terlebih dahulu.");
      scanInputRef.current?.focus();
      return;
    }
    void runLookup({ scan }, { focusMode: "select-if-unedited" });
  }

  function handleRetryLookup() {
    if (!lastQuery) return;
    const input = scanInputRef.current;
    if (input && !input.disabled) {
      input.focus();
      if (input.selectionStart !== input.selectionEnd) {
        const end = input.value.length;
        input.setSelectionRange(end, end);
      }
    }
    void runLookup(lastQuery, { force: true, focusMode: "restore-no-select" });
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && event.nativeEvent.isComposing) {
      event.preventDefault();
      return;
    }
    if (
      event.key !== "Enter" &&
      event.key !== "Tab" &&
      event.key !== "Shift" &&
      event.key !== "Control" &&
      event.key !== "Alt" &&
      event.key !== "Meta"
    ) {
      inputVersionRef.current += 1;
    }
  }

  function handleClearResult() {
    lookupAbortRef.current?.abort();
    lookupSeqRef.current += 1;
    inflightLookupKeyRef.current = null;
    inputVersionRef.current += 1;
    setLookupBusy(false);
    setLookupData(null);
    setLookupError(null);
    setLastQuery(null);
    setActiveScan("");
    setActiveCaseId("");
    setScanInput("");
    setInputInvalid(false);
    setInputErrorText("");
    scanInputRef.current?.focus();
  }

  const guidance = lookupData ? getReasonGuidance(lookupData.reason, lookupData.status) : null;
  const procedureLines = lookupData ? formatProcedureLines(lookupData.procedure) : [];
  const showCasePicker = Boolean(
    lookupData &&
      (lookupData.status === "select_case" ||
        (lookupData.cases.length > 1 && !lookupData.selected_case)),
  );

  return (
    <div className="station-workspace" data-testid="repair-station-workspace">
      <WorkspacePanel
        title="Repair Station"
        source="PostgreSQL · API 0065"
        actions={
          <button
            type="button"
            className="secondary"
            onClick={() => {
              scanInputRef.current?.focus();
              scanInputRef.current?.select();
            }}
          >
            {t("Fokus pindai")}
          </button>
        }
      >
        <p className="station-boundary-note">
          {t(
            "Menampilkan kasus Quality/NG terbuka dan acuan revisi Engineering terpin (baca-saja). Pindai di Repair Station tidak membuat kasus otomatis, tidak menyatakan PASS, dan tidak memulai retest langsung.",
          )}
        </p>

        <div className="station-search-block">
          <search>
            <form className="station-search-form" onSubmit={handleSubmit} noValidate>
              <div className="station-field">
                <label htmlFor={scanInputId}>{t("Pindai barcode atau serial unit")}</label>
                <input
                  ref={scanInputRef}
                  id={scanInputId}
                  name="scan"
                  type="text"
                  className="station-scan-input"
                  value={scanInput}
                  onChange={(event) => {
                    inputVersionRef.current += 1;
                    setScanInput(event.target.value);
                    if (inputInvalid) {
                      setInputInvalid(false);
                      setInputErrorText("");
                    }
                  }}
                  onPointerDown={() => {
                    inputVersionRef.current += 1;
                  }}
                  onKeyDown={handleInputKeyDown}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="search"
                  placeholder={t("Contoh: 000123 atau SN-000123")}
                  aria-invalid={inputInvalid ? "true" : "false"}
                  aria-describedby={inputInvalid ? scanErrorId : scanHintId}
                />
              </div>
              <button
                ref={submitButtonRef}
                type="submit"
                className="primary station-primary-action"
                aria-busy={lookupBusy || undefined}
                data-testid="repair-lookup-submit"
              >
                {lookupBusy ? t("Memeriksa...") : t("Periksa unit")}
              </button>
            </form>
          </search>

          {inputInvalid ? (
            <p id={scanErrorId} className="station-field-error" role="alert">
              {t(inputErrorText)}
            </p>
          ) : (
            <p id={scanHintId} className="station-field-hint">
              {t(
                "Nol depan dipertahankan apa adanya. Anda juga dapat memilih langsung kasus terbuka dari antrean Quality/NG di bawah.",
              )}
            </p>
          )}

          {(lookupBusy || lookupData || lookupError) && (
            <div className="station-secondary-row">
              <button type="button" className="secondary" onClick={handleClearResult}>
                {t("Bersihkan hasil")}
              </button>
              {(activeScan || activeCaseId) && (
                <span className="station-field-hint" data-testid="repair-active-lookup">
                  {t("Pencarian aktif")}:{" "}
                  <strong className="station-mono">
                    {activeScan || `#${activeCaseId}`}
                  </strong>
                </span>
              )}
            </div>
          )}
        </div>
      </WorkspacePanel>

      {lookupBusy && !lookupData && (
        <WorkspacePanel title="Hasil Pemeriksaan Repair Station" source="PostgreSQL · API 0065">
          <div className="station-loading" data-testid="repair-loading-panel" role="status">
            <p className="station-field-hint">
              {t("Memeriksa identitas terbaru: {target}", {
                target: activeScan || (activeCaseId ? `#${activeCaseId}` : "—"),
              })}
            </p>
            <LoadStatus />
          </div>
        </WorkspacePanel>
      )}

      {lookupError && (
        <section
          className="station-banner"
          data-tone="negative"
          data-testid="repair-error-banner"
          role="alert"
        >
          <div className="station-banner-head">
            <span className="station-badge">{t("Pemeriksaan gagal")}</span>
            <span className="station-code-pill">
              {lookupError.status ? `HTTP ${lookupError.status} · ` : ""}
              {lookupError.code}
            </span>
          </div>
          <h3 className="station-banner-title">{t(lookupError.title)}</h3>
          <p className="station-banner-text">{t(lookupError.detail)}</p>
          {lookupError.retryable && lastQuery && (
            <div className="station-banner-actions">
              <button
                type="button"
                className="secondary"
                onClick={handleRetryLookup}
              >
                {t("Coba lagi")}
              </button>
            </div>
          )}
        </section>
      )}

      {lookupData && guidance && (
        <>
          <section
            className="station-banner"
            data-tone={guidance.tone}
            data-status={lookupData.status}
            data-reason={lookupData.reason}
            data-testid="repair-status-banner"
            role="status"
          >
            <div className="station-banner-head">
              <span className="station-badge">{t(guidance.badge)}</span>
              <span className="station-code-pill">
                {lookupData.status} · {lookupData.reason}
              </span>
            </div>
            <h3 className="station-banner-title">{t(guidance.title)}</h3>
            <p className="station-banner-text">{t(guidance.detail)}</p>
            <p className="station-banner-next">
              {t("Langkah lanjut")}: {t(guidance.nextStep)}
            </p>
          </section>

          {showCasePicker && (
            <WorkspacePanel title="Pilih Satu Kasus Quality/NG Terbuka" source="PostgreSQL · API 0065">
              <div className="station-card-body" data-testid="repair-case-picker">
                <p className="station-field-hint">
                  {t(
                    "Unit ini memiliki beberapa kasus Quality/NG terbuka. Pilih satu kasus spesifik untuk melihat acuan langkah dan riwayat terkait.",
                  )}
                </p>
                <div className="station-case-choices">
                  {lookupData.cases.map((item) => (
                    <div
                      key={item.case_id}
                      className="station-case-choice"
                      data-case-id={item.case_id}
                    >
                      <div className="station-case-choice-meta">
                        <strong className="station-mono">
                          #{item.case_id} · {item.code}
                        </strong>
                        <span>
                          {t("Status")}: {t(statusLabel(item.status))} · {t("Work order")}:{" "}
                          {item.order_no} · {t("Barcode")}: {item.barcode}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="secondary station-row-btn"
                        onClick={() =>
                          void runLookup({
                            scan: activeScan || item.barcode,
                            caseId: item.case_id,
                          })
                        }
                      >
                        {t("Pilih kasus")}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </WorkspacePanel>
          )}

          <div className="station-detail-grid">
            <WorkspacePanel title="Identitas Unit & Kasus Quality" source="PostgreSQL · API 0065">
              <div className="station-card-body" data-testid="repair-unit-card">
                <dl className="station-kv">
                  <div>
                    <dt>{t("Barcode unit")}</dt>
                    <dd className="station-mono">{lookupData.unit?.barcode ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>{t("Serial")}</dt>
                    <dd className="station-mono">{lookupData.unit?.serial ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>{t("Status unit")}</dt>
                    <dd>{lookupData.unit ? t(statusLabel(lookupData.unit.status)) : "—"}</dd>
                  </div>
                  <div>
                    <dt>{t("Work order")}</dt>
                    <dd>
                      {lookupData.work_order ? (
                        <a
                          className="text-action station-mono"
                          href={orderUrl(
                            lookupData.work_order.order_no,
                            lookupData.unit?.barcode,
                            lookupData.work_order.id,
                          )}
                        >
                          {lookupData.work_order.order_no}
                        </a>
                      ) : (
                        "—"
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Status WO")}</dt>
                    <dd>
                      {lookupData.work_order ? t(statusLabel(lookupData.work_order.status)) : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("ID Site")}</dt>
                    <dd className="station-mono">{number(lookupData.site_id)}</dd>
                  </div>
                </dl>

                <div className="station-subcard" data-testid="repair-selected-case">
                  <h3>{t("Kasus Quality/NG terpilih")}</h3>
                  {lookupData.selected_case ? (
                    <dl className="station-kv">
                      <div>
                        <dt>{t("ID Kasus")}</dt>
                        <dd className="station-mono">{lookupData.selected_case.case_id}</dd>
                      </div>
                      <div>
                        <dt>{t("Kode temuan")}</dt>
                        <dd className="station-mono">{lookupData.selected_case.code}</dd>
                      </div>
                      <div>
                        <dt>{t("Status kasus")}</dt>
                        <dd>{t(statusLabel(lookupData.selected_case.status))}</dd>
                      </div>
                      <div>
                        <dt>{t("ID Sesi Uji Gagal")}</dt>
                        <dd className="station-mono">{lookupData.selected_case.run_id ?? "—"}</dd>
                      </div>
                      <div>
                        <dt>{t("Catatan temuan")}</dt>
                        <dd>{lookupData.selected_case.notes || t("Tidak ada catatan tambahan.")}</dd>
                      </div>
                    </dl>
                  ) : (
                    <p>
                      {showCasePicker
                        ? t("Belum ada kasus dipilih. Pilih satu kasus terbuka dari daftar di atas.")
                        : t("Tidak ada kasus terbuka yang terpilih pada unit ini.")}
                    </p>
                  )}
                </div>

                <div className="station-handoff-links" aria-label={t("Tautan alur lanjutan Quality")}>
                  <a className="text-action" href={"#" + repairReviewPath}>
                    {t("Buka Verifikasi Perbaikan Quality")}
                  </a>
                  <a className="text-action" href={"#" + ngPath}>
                    {t("Buka Daftar Unit NG")}
                  </a>
                  {lookupData.unit && (
                    <a className="text-action" href={traceUrl(lookupData.unit.barcode)}>
                      {t("Telusuri riwayat unit")}
                    </a>
                  )}
                </div>
              </div>
            </WorkspacePanel>

            <WorkspacePanel title="Acuan Engineering Terpin (Baca-saja)" source="Revisi terpin WO">
              <div className="station-card-body" data-testid="repair-engineering-card">
                <dl className="station-kv">
                  <div>
                    <dt>{t("Model & Revisi Terpin")}</dt>
                    <dd className="station-mono">
                      {lookupData.work_order
                        ? `${lookupData.work_order.model_code} · Rev ${lookupData.work_order.model_revision} (ID ${lookupData.work_order.model_revision_id})`
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Rute & Revisi Terpin")}</dt>
                    <dd className="station-mono">
                      {lookupData.work_order
                        ? `ID ${lookupData.work_order.route_id} · Rev ${lookupData.work_order.route_revision}`
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Langkah rute asal")}</dt>
                    <dd>
                      {lookupData.step
                        ? `#${lookupData.step.position} · ${lookupData.step.process} · ${lookupData.step.name} (ID ${lookupData.step.id})`
                        : t("Belum terpetakan")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Aturan retest langkah")}</dt>
                    <dd>
                      {lookupData.step
                        ? lookupData.step.allow_retest
                          ? t("Diizinkan di rute (bukan keputusan Quality)")
                          : t("Tidak diizinkan pada langkah ini")
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Resep uji")}</dt>
                    <dd className="station-mono">
                      {lookupData.step?.recipe
                        ? `${lookupData.step.recipe.code} · Rev ${lookupData.step.recipe.revision}`
                        : t("Belum terpetakan")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Station uji gagal & Profil Operasi")}</dt>
                    <dd className="station-mono">
                      {lookupData.step?.station || lookupData.step?.profile
                        ? `${lookupData.step.station?.code ?? "—"} / ${
                            lookupData.step.profile
                              ? `${lookupData.step.profile.code} · Rev ${lookupData.step.profile.revision}`
                              : "—"
                          }`
                        : t("Belum terpetakan")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Function Plan")}</dt>
                    <dd className="station-mono">
                      {lookupData.step?.plan
                        ? `${lookupData.step.plan.name} (${lookupData.step.plan.protocol})`
                        : t("Belum terpetakan")}
                    </dd>
                  </div>
                </dl>

                <div className="station-subcard" data-testid="repair-procedure-card">
                  <h3>{t("Prosedur perbaikan spesifik")}</h3>
                  {procedureLines.length > 0 ? (
                    <ul className="station-procedure-list">
                      {procedureLines.map((line, index) => (
                        <li key={index}>{line}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>
                      {t(
                        "Prosedur perbaikan spesifik belum dipetakan pada Engineering (tidak dikarang oleh station).",
                      )}
                    </p>
                  )}
                </div>

                <div className="station-subcard" data-testid="repair-retest-card">
                  <h3>{t("Acuan retest Engineering")}</h3>
                  {lookupData.retest ? (
                    <p>
                      {t(
                        "Langkah acuan retest ID {stepId}. Acuan ini hanya referensi baca-saja dari Engineering, wajib melalui tinjauan Quality, dan bukan izin memulai uji langsung.",
                        { stepId: lookupData.retest.step_id },
                      )}
                    </p>
                  ) : (
                    <p>
                      {t(
                        "Belum ada acuan retest yang dapat diverifikasi pada revisi Engineering WO ini.",
                      )}
                    </p>
                  )}
                </div>
              </div>
            </WorkspacePanel>
          </div>

          <WorkspacePanel title="Riwayat Pengujian Unit" source="PostgreSQL · API 0065">
            {lookupData.history.length > 0 ? (
              <div
                className="station-table-wrap"
                tabIndex={0}
                role="region"
                aria-labelledby={historyHeadingId}
                data-testid="repair-history-table"
              >
                <span id={historyHeadingId} className="sr-only">
                  {t("Riwayat Pengujian Unit")}
                </span>
                <table className="station-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("Siklus")}</th>
                      <th scope="col">{t("ID Langkah")}</th>
                      <th scope="col">{t("Hasil")}</th>
                      <th scope="col">{t("Waktu selesai")}</th>
                      <th scope="col">{t("ID Sesi Uji")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lookupData.history.map((item) => (
                      <tr key={item.run_id}>
                        <th scope="row" data-label={t("Siklus")} className="station-mono">
                          #{number(item.cycle)}
                        </th>
                        <td data-label={t("ID Langkah")} className="station-mono">
                          {number(item.step_id)}
                        </td>
                        <td data-label={t("Hasil")}>{t(statusLabel(item.outcome))}</td>
                        <td data-label={t("Waktu selesai")} className="station-mono">
                          {formatStationTimestamp(item.finished_at, locale)}
                        </td>
                        <td data-label={t("ID Sesi Uji")} className="station-mono">
                          {item.run_id}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="station-empty" role="status">
                {t("Belum ada riwayat pengujian unit yang tercatat untuk unit ini.")}
              </p>
            )}
          </WorkspacePanel>
        </>
      )}

      <WorkspacePanel
        title="Antrean Kasus Quality/NG Terbuka"
        source="PostgreSQL · API 0065"
        actions={
          <button
            type="button"
            className="secondary"
            disabled={queueBusy}
            onClick={() => void loadQueue(queuePage)}
          >
            {t("Muat ulang antrean")}
          </button>
        }
      >
        {queueError ? (
          <div className="station-card-body">
            <div className="station-banner" data-tone="negative" role="alert" data-testid="repair-queue-error">
              <div className="station-banner-head">
                <span className="station-badge">{t("Antrean gagal dimuat")}</span>
                <span className="station-code-pill">
                  {queueError.status ? `HTTP ${queueError.status} · ` : ""}
                  {queueError.code}
                </span>
              </div>
              <h3 className="station-banner-title">{t(queueError.title)}</h3>
              <p className="station-banner-text">{t(queueError.detail)}</p>
              {queueError.retryable && (
                <div className="station-banner-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => void loadQueue(queuePage)}
                  >
                    {t("Coba lagi")}
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : queueBusy && !queueData ? (
          <div className="station-loading">
            <LoadStatus />
          </div>
        ) : queueData && queueData.items.length === 0 ? (
          <p className="station-empty" role="status" data-testid="repair-queue-empty">
            {t("Tidak ada kasus Quality/NG terbuka pada site ini.")}
          </p>
        ) : queueData ? (
          <>
            <div
              className="station-table-wrap"
              tabIndex={0}
              role="region"
              aria-labelledby={queueHeadingId}
              data-testid="repair-queue-table"
            >
              <span id={queueHeadingId} className="sr-only">
                {t("Antrean Kasus Quality/NG Terbuka")}
              </span>
              <table className="station-table">
                <thead>
                  <tr>
                    <th scope="col">{t("ID Kasus")}</th>
                    <th scope="col">{t("Barcode unit")}</th>
                    <th scope="col">{t("Serial")}</th>
                    <th scope="col">{t("Work order")}</th>
                    <th scope="col">{t("Kode temuan")}</th>
                    <th scope="col">{t("Status")}</th>
                    <th scope="col">{t("Tindakan")}</th>
                  </tr>
                </thead>
                <tbody>
                  {queueData.items.map((row) => {
                    const isSelected = activeCaseId === row.case_id;
                    return (
                      <tr
                        key={row.case_id}
                        data-case-id={row.case_id}
                        data-selected={isSelected ? "true" : undefined}
                      >
                        <th scope="row" data-label={t("ID Kasus")} className="station-mono">
                          {row.case_id}
                        </th>
                        <td data-label={t("Barcode unit")} className="station-mono">
                          {row.barcode}
                        </td>
                        <td data-label={t("Serial")} className="station-mono">
                          {row.serial ?? "—"}
                        </td>
                        <td data-label={t("Work order")} className="station-mono">
                          {row.order_no}
                        </td>
                        <td data-label={t("Kode temuan")} className="station-mono">
                          {row.code}
                        </td>
                        <td data-label={t("Status")}>{t(statusLabel(row.status))}</td>
                        <td className="station-action-cell">
                          <button
                            type="button"
                            className="secondary station-row-btn"
                            onClick={() => {
                              inputVersionRef.current += 1;
                              setScanInput(row.barcode);
                              void runLookup({ scan: row.barcode, caseId: row.case_id });
                            }}
                          >
                            {isSelected ? t("Terpilih") : t("Periksa")}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="station-pager">
              <span>
                {t("Halaman {page} · {count} kasus terbuka ditampilkan", {
                  page: queueData.page,
                  count: queueData.items.length,
                })}
              </span>
              <div className="station-pager-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={queueBusy || queueData.page <= 1}
                  onClick={() => void loadQueue(queueData.page - 1)}
                >
                  {t("Sebelumnya")}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={queueBusy || !queueData.more}
                  onClick={() => void loadQueue(queueData.page + 1)}
                >
                  {t("Berikutnya")}
                </button>
              </div>
            </div>
          </>
        ) : null}
      </WorkspacePanel>
    </div>
  );
}
