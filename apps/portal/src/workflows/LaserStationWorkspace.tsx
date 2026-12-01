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
import { statusLabel, useI18n } from "../i18n/Language";
import { WorkspacePanel } from "./WorkspacePanel";
import {
  describeStationError,
  fetchLaserJobs,
  fetchLaserLookup,
  formatStationTimestamp,
  getReasonGuidance,
  isAbortError,
  normalizeScanInput,
  type LaserJobRow,
  type LaserJobsPage,
  type LaserLookupResponse,
  type StationErrorInfo,
} from "./productionStationApi";
import "./productionStations.css";

type SessionCheckEntry = {
  key: string;
  jobId: string;
  scan: string;
  status: string;
  reason: string;
  barcode: string | null;
  scanCount: number;
  lastCheckedAt: string;
};

function readInitialJobId(): string {
  const rawHash = window.location.hash.slice(1);
  const queryIdx = rawHash.indexOf("?");
  if (queryIdx < 0) return "";
  return new URLSearchParams(rawHash.slice(queryIdx + 1)).get("job_id") || "";
}

export function LaserStationWorkspace() {
  const { t, locale, number } = useI18n();
  const scanInputId = useId();
  const scanHintId = useId();
  const scanErrorId = useId();
  const jobsHeadingId = useId();
  const sessionLogHeadingId = useId();

  const scanInputRef = useRef<HTMLInputElement>(null);
  const submitButtonRef = useRef<HTMLButtonElement>(null);
  const inputVersionRef = useRef(0);
  const mountedRef = useRef(true);
  const jobsSeqRef = useRef(0);
  const jobsAbortRef = useRef<AbortController | null>(null);
  const lookupSeqRef = useRef(0);
  const lookupAbortRef = useRef<AbortController | null>(null);
  const inflightLookupKeyRef = useRef<string | null>(null);

  const [jobsPage, setJobsPage] = useState(1);
  const [jobsData, setJobsData] = useState<LaserJobsPage | null>(null);
  const [jobsBusy, setJobsBusy] = useState(true);
  const [jobsError, setJobsError] = useState<StationErrorInfo | null>(null);

  const [selectedJob, setSelectedJob] = useState<LaserJobRow | null>(null);
  const [scanInput, setScanInput] = useState("");
  const [inputInvalid, setInputInvalid] = useState(false);
  const [inputErrorText, setInputErrorText] = useState("");
  const [lastScannedSerial, setLastScannedSerial] = useState("");
  const [pendingScanSerial, setPendingScanSerial] = useState("");

  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupData, setLookupData] = useState<LaserLookupResponse | null>(null);
  const [lookupError, setLookupError] = useState<StationErrorInfo | null>(null);
  const [lastQuery, setLastQuery] = useState<{ jobId: string; scan?: string } | null>(null);
  const [repeatNotice, setRepeatNotice] = useState<{ scan: string; count: number } | null>(null);
  const [sessionEntries, setSessionEntries] = useState<SessionCheckEntry[]>([]);

  const runJobLookup = useCallback(
    async (
      jobId: string,
      scan?: string,
      options?: {
        force?: boolean;
        focusMode?: "select-if-unedited" | "focus-only" | "restore-no-select";
        expectedInputValue?: string;
      },
    ) => {
      const normalizedScan = scan ? normalizeScanInput(scan) : "";
      const key = `${jobId}::${normalizedScan}`;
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
      const expectedInput =
        options?.expectedInputValue ??
        (normalizedScan ? (scanInputRef.current?.value ?? normalizedScan) : "");

      setInputInvalid(false);
      setInputErrorText("");
      setLookupBusy(true);
      setLookupData(null);
      setLookupError(null);
      setRepeatNotice(null);
      setPendingScanSerial(normalizedScan);
      setLastScannedSerial("");
      setLastQuery({ jobId, scan: normalizedScan || undefined });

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
        const result = await fetchLaserLookup(
          { jobId, scan: normalizedScan || undefined },
          controller.signal,
        );
        if (!mountedRef.current || seq !== lookupSeqRef.current) return;
        setLookupData(result);

        if (normalizedScan) {
          setLastScannedSerial(normalizedScan);
          const nowIso = new Date().toISOString();
          const entryKey = `${jobId}::${normalizedScan}`;
          setSessionEntries((prev) => {
            const existingIndex = prev.findIndex((item) => item.key === entryKey);
            if (existingIndex >= 0) {
              const existing = prev[existingIndex];
              const nextCount = existing.scanCount + 1;
              setRepeatNotice({ scan: normalizedScan, count: nextCount });
              const updated: SessionCheckEntry = {
                ...existing,
                status: result.status,
                reason: result.reason,
                barcode: result.unit?.barcode ?? null,
                scanCount: nextCount,
                lastCheckedAt: nowIso,
              };
              return [updated, ...prev.filter((_, idx) => idx !== existingIndex)];
            }
            setRepeatNotice(null);
            return [
              {
                key: entryKey,
                jobId,
                scan: normalizedScan,
                status: result.status,
                reason: result.reason,
                barcode: result.unit?.barcode ?? null,
                scanCount: 1,
                lastCheckedAt: nowIso,
              },
              ...prev,
            ].slice(0, 25);
          });
        }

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
        } else if (options?.focusMode === "focus-only") {
          requestAnimationFrame(() => {
            if (!mountedRef.current || seq !== lookupSeqRef.current) return;
            const input = scanInputRef.current;
            if (!input || input.disabled) return;
            if (inputVersionRef.current !== startInputVersion || input.value !== expectedInput) return;
            const active = document.activeElement;
            if (active !== null && active !== document.body && active !== input) return;
            input.focus();
          });
        } else if (options?.focusMode === "restore-no-select") {
          restoreFocusIfLost();
        }
      } catch (error) {
        if (isAbortError(error) || !mountedRef.current || seq !== lookupSeqRef.current) return;
        setLookupData(null);
        setLastScannedSerial("");
        setRepeatNotice(null);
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

  const selectJob = useCallback(
    (job: LaserJobRow) => {
      inputVersionRef.current += 1;
      const versionAtSelect = inputVersionRef.current;
      setSelectedJob(job);
      setScanInput("");
      setLastScannedSerial("");
      setPendingScanSerial("");
      setRepeatNotice(null);
      setLookupData(null);
      setLookupError(null);
      void runJobLookup(job.job_id, undefined, {
        force: true,
        focusMode: "focus-only",
        expectedInputValue: "",
      });
      requestAnimationFrame(() => {
        if (!mountedRef.current || inputVersionRef.current !== versionAtSelect) return;
        const input = scanInputRef.current;
        if (!input || input.disabled || input.value !== "") return;
        input.focus();
      });
    },
    [runJobLookup],
  );

  const loadJobs = useCallback(
    async (page: number, autoSelectJobId?: string) => {
      jobsAbortRef.current?.abort();
      const controller = new AbortController();
      jobsAbortRef.current = controller;
      const seq = ++jobsSeqRef.current;
      setJobsBusy(true);
      setJobsError(null);
      try {
        const result = await fetchLaserJobs(page, controller.signal);
        if (!mountedRef.current || seq !== jobsSeqRef.current) return;
        setJobsData(result);
        setJobsPage(result.page);

        if (autoSelectJobId) {
          const matched = result.items.find((item) => item.job_id === autoSelectJobId);
          if (matched) {
            inputVersionRef.current += 1;
            const versionAtSelect = inputVersionRef.current;
            setSelectedJob(matched);
            setScanInput("");
            void runJobLookup(matched.job_id, undefined, {
              force: true,
              focusMode: "focus-only",
              expectedInputValue: "",
            });
            requestAnimationFrame(() => {
              if (!mountedRef.current || inputVersionRef.current !== versionAtSelect) return;
              const input = scanInputRef.current;
              if (!input || input.disabled || input.value !== "") return;
              input.focus();
            });
          }
        }
      } catch (error) {
        if (isAbortError(error) || !mountedRef.current || seq !== jobsSeqRef.current) return;
        setJobsError(describeStationError(error));
      } finally {
        if (mountedRef.current && seq === jobsSeqRef.current) {
          setJobsBusy(false);
        }
      }
    },
    [runJobLookup],
  );

  useEffect(() => {
    mountedRef.current = true;
    const initialJobId = readInitialJobId();
    void loadJobs(1, initialJobId || undefined);
    return () => {
      mountedRef.current = false;
      jobsAbortRef.current?.abort();
      lookupAbortRef.current?.abort();
    };
  }, [loadJobs]);

  function handleScanSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedJob) {
      setInputInvalid(true);
      setInputErrorText("Pilih penugasan job laser terlebih dahulu sebelum memindai serial.");
      return;
    }
    const scan = normalizeScanInput(scanInput);
    if (!scan) {
      setInputInvalid(true);
      setInputErrorText("Masukkan atau pindai serial unit terlebih dahulu.");
      scanInputRef.current?.focus();
      return;
    }
    void runJobLookup(selectedJob.job_id, scan, { focusMode: "select-if-unedited" });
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
    void runJobLookup(lastQuery.jobId, lastQuery.scan, {
      force: true,
      focusMode: "restore-no-select",
    });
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

  function handleClearScan() {
    inputVersionRef.current += 1;
    setScanInput("");
    setInputInvalid(false);
    setInputErrorText("");
    setRepeatNotice(null);
    setLastScannedSerial("");
    setPendingScanSerial("");
    if (selectedJob) {
      scanInputRef.current?.focus();
      void runJobLookup(selectedJob.job_id, undefined, {
        force: true,
        focusMode: "focus-only",
        expectedInputValue: "",
      });
    }
  }

  const guidance = lookupData ? getReasonGuidance(lookupData.reason, lookupData.status) : null;
  const currentJobEntries = selectedJob
    ? sessionEntries.filter((entry) => entry.jobId === selectedJob.job_id)
    : [];
  const activeWorkOrder = lookupData?.work_order ?? selectedJob?.work_order ?? null;
  const activeStation = lookupData?.station ?? selectedJob?.station ?? null;
  const activeProfile = lookupData?.profile ?? selectedJob?.profile ?? null;
  const hasJobs = Boolean(jobsData && jobsData.items.length > 0);

  return (
    <div className="station-workspace" data-testid="laser-station-workspace">
      <WorkspacePanel
        title="Penugasan Job Laser Aktif"
        source="PostgreSQL · API 0065"
        actions={
          <button
            type="button"
            className="secondary"
            disabled={jobsBusy}
            onClick={() => void loadJobs(jobsPage)}
          >
            {t("Muat ulang job")}
          </button>
        }
      >
        <p className="station-boundary-note">
          {t(
            "Menampilkan penugasan job laser eksplisit pada site aktif. Alokasi serial diambil langsung dari WO MES sehingga impor ulang daftar serial tidak diperlukan. Status ukir tidak diperiksa oleh halaman ini dan pemindaian tidak menjalankan mesin laser.",
          )}
        </p>

        {jobsError ? (
          <div className="station-card-body">
            <div className="station-banner" data-tone="negative" role="alert" data-testid="laser-jobs-error">
              <div className="station-banner-head">
                <span className="station-badge">{t("Daftar job gagal dimuat")}</span>
                <span className="station-code-pill">
                  {jobsError.status ? `HTTP ${jobsError.status} · ` : ""}
                  {jobsError.code}
                </span>
              </div>
              <h3 className="station-banner-title">{t(jobsError.title)}</h3>
              <p className="station-banner-text">{t(jobsError.detail)}</p>
              {jobsError.retryable && (
                <div className="station-banner-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => void loadJobs(jobsPage)}
                  >
                    {t("Coba lagi")}
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : jobsBusy && !jobsData ? (
          <div className="station-loading">
            <LoadStatus />
          </div>
        ) : jobsData && jobsData.items.length === 0 ? (
          <p className="station-empty" role="status" data-testid="laser-jobs-empty">
            {t(
              "Belum ada penugasan job laser eksplisit pada site ini. Daftar tidak dibuat dari riwayat laser.",
            )}
          </p>
        ) : jobsData ? (
          <>
            <div
              className="station-table-wrap"
              tabIndex={0}
              role="region"
              aria-labelledby={jobsHeadingId}
              data-testid="laser-jobs-table"
            >
              <span id={jobsHeadingId} className="sr-only">
                {t("Penugasan Job Laser Aktif")}
              </span>
              <table className="station-table">
                <thead>
                  <tr>
                    <th scope="col">{t("Kode Job")}</th>
                    <th scope="col">{t("Work order")}</th>
                    <th scope="col">{t("Model & Revisi Terpin")}</th>
                    <th scope="col">{t("Rute & Revisi Terpin")}</th>
                    <th scope="col">{t("Mesin / Station")}</th>
                    <th scope="col">{t("Profil Operasi")}</th>
                    <th scope="col">{t("Tindakan")}</th>
                  </tr>
                </thead>
                <tbody>
                  {jobsData.items.map((job) => {
                    const isSelected = selectedJob?.job_id === job.job_id;
                    return (
                      <tr
                        key={job.job_id}
                        data-job-id={job.job_id}
                        data-selected={isSelected ? "true" : undefined}
                      >
                        <th scope="row" data-label={t("Kode Job")} className="station-mono">
                          {job.job_code}
                        </th>
                        <td data-label={t("Work order")} className="station-mono">
                          {job.work_order.order_no} ({t(statusLabel(job.work_order.status))})
                        </td>
                        <td data-label={t("Model & Revisi Terpin")} className="station-mono">
                          {job.work_order.model_code} · Rev {job.work_order.model_revision}
                        </td>
                        <td data-label={t("Rute & Revisi Terpin")} className="station-mono">
                          ID {job.work_order.route_id} · Rev {job.work_order.route_revision}
                        </td>
                        <td data-label={t("Mesin / Station")} className="station-mono">
                          {job.station ? job.station.code : t("Belum ditetapkan")}
                        </td>
                        <td data-label={t("Profil Operasi")} className="station-mono">
                          {job.profile
                            ? `${job.profile.code} · Rev ${job.profile.revision}`
                            : t("Belum ditetapkan")}
                        </td>
                        <td className="station-action-cell">
                          <button
                            type="button"
                            className="secondary station-row-btn"
                            onClick={() => selectJob(job)}
                          >
                            {isSelected ? t("Job aktif") : t("Pilih job")}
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
                {t("Halaman {page} · {count} penugasan job ditampilkan", {
                  page: jobsData.page,
                  count: jobsData.items.length,
                })}
              </span>
              <div className="station-pager-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={jobsBusy || jobsData.page <= 1}
                  onClick={() => void loadJobs(jobsData.page - 1)}
                >
                  {t("Sebelumnya")}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={jobsBusy || !jobsData.more}
                  onClick={() => void loadJobs(jobsData.page + 1)}
                >
                  {t("Berikutnya")}
                </button>
              </div>
            </div>
          </>
        ) : null}
      </WorkspacePanel>

      <WorkspacePanel
        title="Validasi Serial Laser Station"
        source="PostgreSQL · API 0065"
        actions={
          <button
            type="button"
            className="secondary"
            disabled={!selectedJob}
            onClick={() => {
              scanInputRef.current?.focus();
              scanInputRef.current?.select();
            }}
          >
            {t("Fokus pindai")}
          </button>
        }
      >
        <div className="station-search-block">
          <search>
            <form className="station-search-form" onSubmit={handleScanSubmit} noValidate>
              <div className="station-field">
                <label htmlFor={scanInputId}>
                  {selectedJob
                    ? t("Pindai serial untuk job {jobCode}", { jobCode: selectedJob.job_code })
                    : t("Pindai serial unit")}
                </label>
                <input
                  ref={scanInputRef}
                  id={scanInputId}
                  name="serial"
                  type="text"
                  className="station-scan-input"
                  disabled={!selectedJob}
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
                  placeholder={
                    selectedJob
                      ? t("Contoh: 000901 atau SN-000901")
                      : t("Pilih penugasan job terlebih dahulu")
                  }
                  aria-invalid={inputInvalid ? "true" : "false"}
                  aria-describedby={inputInvalid ? scanErrorId : scanHintId}
                />
              </div>
              <button
                ref={submitButtonRef}
                type="submit"
                className="primary station-primary-action"
                disabled={!selectedJob}
                aria-busy={lookupBusy || undefined}
                data-testid="laser-validate-submit"
              >
                {lookupBusy ? t("Memeriksa...") : t("Validasi serial")}
              </button>
            </form>
          </search>

          {inputInvalid ? (
            <p id={scanErrorId} className="station-field-error" role="alert">
              {t(inputErrorText)}
            </p>
          ) : (
            <p id={scanHintId} className="station-field-hint">
              {selectedJob
                ? t(
                    "Nol depan dipertahankan apa adanya. Validasi memeriksa kesesuaian serial terhadap alokasi WO dan profil mesin Engineering.",
                  )
                : hasJobs
                  ? t("Pilih salah satu penugasan job pada tabel di atas untuk mengaktifkan pemindai.")
                  : t("Pemindai nonaktif karena belum ada penugasan job laser eksplisit.")}
            </p>
          )}

          {selectedJob && (lookupBusy || lastScannedSerial || lookupError) && (
            <div className="station-secondary-row">
              <button type="button" className="secondary" onClick={handleClearScan}>
                {t("Bersihkan pindai")}
              </button>
              {(lookupBusy || lookupError) && pendingScanSerial ? (
                <span className="station-field-hint" data-testid="laser-active-scan">
                  {t("Serial diperiksa")}: <strong className="station-mono">{pendingScanSerial}</strong>
                </span>
              ) : lastScannedSerial ? (
                <span className="station-field-hint" data-testid="laser-active-scan">
                  {t("Serial aktif")}: <strong className="station-mono">{lastScannedSerial}</strong>
                </span>
              ) : null}
              {repeatNotice && (
                <span className="station-repeat-pill" data-testid="laser-repeat-notice" role="status">
                  {t("Pemindaian berulang (ke-{count}) — tidak menggandakan pencatatan", {
                    count: repeatNotice.count,
                  })}
                </span>
              )}
            </div>
          )}
        </div>
      </WorkspacePanel>

      {selectedJob && lookupBusy && !lookupData && (
        <WorkspacePanel title="Hasil Validasi Laser Station" source="PostgreSQL · API 0065">
          <div className="station-loading" data-testid="laser-loading-panel" role="status">
            <p className="station-field-hint">
              {pendingScanSerial
                ? t("Memeriksa serial terbaru: {serial}", { serial: pendingScanSerial })
                : t("Memuat konteks job laser: {jobCode}", { jobCode: selectedJob.job_code })}
            </p>
            <LoadStatus />
          </div>
        </WorkspacePanel>
      )}

      {lookupError && (
        <section
          className="station-banner"
          data-tone="negative"
          data-testid="laser-error-banner"
          role="alert"
        >
          <div className="station-banner-head">
            <span className="station-badge">{t("Validasi gagal")}</span>
            <span className="station-code-pill">
              {lookupError.status ? `HTTP ${lookupError.status} · ` : ""}
              {lookupError.code}
            </span>
          </div>
          <h3 className="station-banner-title">{t(lookupError.title)}</h3>
          <p className="station-banner-text">{t(lookupError.detail)}</p>
          {pendingScanSerial && (
            <p className="station-banner-next">
              {t("Serial gagal diverifikasi")}: <span className="station-mono">{pendingScanSerial}</span>.{" "}
              {t("Hasil aktif dikosongkan sampai pemindaian baru berhasil diverifikasi.")}
            </p>
          )}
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

      {selectedJob && lookupData && guidance && (
        <>
          <section
            className="station-banner"
            data-tone={guidance.tone}
            data-status={lookupData.status}
            data-reason={lookupData.reason}
            data-testid="laser-status-banner"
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

          <div className="station-detail-grid">
            <WorkspacePanel title="Konteks Job & Unit Terverifikasi" source="PostgreSQL · API 0065">
              <div className="station-card-body" data-testid="laser-job-card">
                <dl className="station-kv">
                  <div>
                    <dt>{t("Kode Job")}</dt>
                    <dd className="station-mono">{lookupData.job_code}</dd>
                  </div>
                  <div>
                    <dt>{t("Work order")}</dt>
                    <dd>
                      {activeWorkOrder ? (
                        <a
                          className="text-action station-mono"
                          href={orderUrl(
                            activeWorkOrder.order_no,
                            lookupData.unit?.barcode,
                            activeWorkOrder.id,
                          )}
                        >
                          {activeWorkOrder.order_no}
                        </a>
                      ) : (
                        "—"
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Status WO")}</dt>
                    <dd>{activeWorkOrder ? t(statusLabel(activeWorkOrder.status)) : "—"}</dd>
                  </div>
                  <div>
                    <dt>{t("Mesin / Station")}</dt>
                    <dd className="station-mono">
                      {activeStation ? `${activeStation.code} (ID ${activeStation.id})` : t("Belum ditetapkan")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Profil Mesin Job")}</dt>
                    <dd className="station-mono">
                      {activeProfile
                        ? `${activeProfile.code} · Rev ${activeProfile.revision}`
                        : t("Belum ditetapkan")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("ID Site")}</dt>
                    <dd className="station-mono">{number(lookupData.site_id)}</dd>
                  </div>
                </dl>

                <div className="station-subcard" data-testid="laser-unit-card">
                  <h3>{t("Unit hasil pindai")}</h3>
                  {lookupData.unit ? (
                    <>
                      <dl className="station-kv">
                        <div>
                          <dt>{t("Serial")}</dt>
                          <dd className="station-mono">{lookupData.unit.serial ?? "—"}</dd>
                        </div>
                        <div>
                          <dt>{t("Barcode unit")}</dt>
                          <dd className="station-mono">{lookupData.unit.barcode}</dd>
                        </div>
                        <div>
                          <dt>{t("Status unit")}</dt>
                          <dd>{t(statusLabel(lookupData.unit.status))}</dd>
                        </div>
                        <div>
                          <dt>{t("Status ukir / mesin")}</dt>
                          <dd>{t("Status ukir tidak diperiksa; pemindaian ini tidak menjalankan mesin")}</dd>
                        </div>
                      </dl>
                      <div className="station-handoff-links">
                        <a className="text-action" href={traceUrl(lookupData.unit.barcode)}>
                          {t("Telusuri riwayat unit")}
                        </a>
                      </div>
                    </>
                  ) : (
                    <p>
                      {lastScannedSerial
                        ? t(
                            "Tidak ada unit terverifikasi untuk serial ini pada job aktif. Data unit dari WO lain tidak ditampilkan.",
                          )
                        : t("Pindai serial unit untuk memverifikasi kecocokan alokasi WO.")}
                    </p>
                  )}
                </div>
              </div>
            </WorkspacePanel>

            <WorkspacePanel title="Acuan Engineering Terpin (Baca-saja)" source="Revisi terpin WO">
              <div className="station-card-body" data-testid="laser-engineering-card">
                <dl className="station-kv">
                  <div>
                    <dt>{t("Model & Revisi Terpin")}</dt>
                    <dd className="station-mono">
                      {activeWorkOrder
                        ? `${activeWorkOrder.model_code} · Rev ${activeWorkOrder.model_revision} (ID ${activeWorkOrder.model_revision_id})`
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Rute & Revisi Terpin")}</dt>
                    <dd className="station-mono">
                      {activeWorkOrder
                        ? `ID ${activeWorkOrder.route_id} · Rev ${activeWorkOrder.route_revision}`
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Langkah laser rute")}</dt>
                    <dd>
                      {lookupData.step
                        ? `#${lookupData.step.position} · ${lookupData.step.process} · ${lookupData.step.name} (ID ${lookupData.step.id})`
                        : t("Belum terpetakan")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Station acuan langkah")}</dt>
                    <dd className="station-mono">
                      {lookupData.step?.station ? lookupData.step.station.code : t("Belum terpetakan")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Profil acuan langkah")}</dt>
                    <dd className="station-mono">
                      {lookupData.step?.profile
                        ? `${lookupData.step.profile.code} · Rev ${lookupData.step.profile.revision}`
                        : t("Belum terpetakan")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Resep uji")}</dt>
                    <dd className="station-mono">
                      {lookupData.step?.recipe
                        ? `${lookupData.step.recipe.code} · Rev ${lookupData.step.recipe.revision}`
                        : t("Tidak ada")}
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
              </div>
            </WorkspacePanel>
          </div>
        </>
      )}

      {selectedJob && currentJobEntries.length > 0 && (
        <WorkspacePanel title="Riwayat Validasi Sesi (Terpisah dari Hasil Aktif)" source="Sesi layar lokal">
          <p className="station-boundary-note">
            {t(
              "Riwayat sementara per serial yang sebelumnya sudah mendapat respons server pada job ini — terpisah dari hasil aktif di atas. Pemindaian ulang serial yang sama memperbarui hitungan tanpa menggandakan baris dan tidak menjalankan mesin.",
            )}
          </p>
          <div
            className="station-table-wrap"
            tabIndex={0}
            role="region"
            aria-labelledby={sessionLogHeadingId}
            data-testid="laser-session-log"
          >
            <span id={sessionLogHeadingId} className="sr-only">
              {t("Riwayat Validasi Sesi (Terpisah dari Hasil Aktif)")}
            </span>
            <table className="station-table">
              <thead>
                <tr>
                  <th scope="col">{t("Serial")}</th>
                  <th scope="col">{t("Barcode unit")}</th>
                  <th scope="col">{t("Hasil")}</th>
                  <th scope="col">{t("Kode alasan")}</th>
                  <th scope="col">{t("Jumlah pindai")}</th>
                  <th scope="col">{t("Waktu terakhir")}</th>
                </tr>
              </thead>
              <tbody>
                {currentJobEntries.map((entry) => {
                  const entryGuidance = getReasonGuidance(entry.reason, entry.status);
                  return (
                    <tr key={entry.key} data-serial={entry.scan}>
                      <th scope="row" data-label={t("Serial")} className="station-mono">
                        {entry.scan}
                      </th>
                      <td data-label={t("Barcode unit")} className="station-mono">
                        {entry.barcode ?? "—"}
                      </td>
                      <td data-label={t("Hasil")}>{t(entryGuidance.badge)}</td>
                      <td data-label={t("Kode alasan")} className="station-mono">
                        {entry.reason}
                      </td>
                      <td data-label={t("Jumlah pindai")} className="station-mono">
                        {number(entry.scanCount)}
                      </td>
                      <td data-label={t("Waktu terakhir")} className="station-mono">
                        {formatStationTimestamp(entry.lastCheckedAt, locale)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </WorkspacePanel>
      )}
    </div>
  );
}
