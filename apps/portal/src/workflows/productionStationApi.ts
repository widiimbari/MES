export type StationTone = "positive" | "warning" | "negative" | "neutral";

export type StationWorkOrder = {
  id: string;
  order_no: string;
  status: string;
  model_id: number;
  model_code: string;
  model_revision_id: number;
  model_revision: number;
  route_id: number;
  route_revision: number;
};

export type StationUnit = {
  id: string;
  barcode: string;
  serial: string | null;
  status: string;
};

export type StationRecipeRef = {
  id: number;
  code: string;
  revision: number;
};

export type StationRef = {
  id: number;
  code: string;
};

export type StationProfileRef = {
  id: number;
  code: string;
  revision: number;
};

export type StationPlanRef = {
  name: string;
  protocol: string;
};

export type StationStepRef = {
  id: number;
  position: number;
  process: string;
  name: string;
  allow_retest: boolean;
  recipe: StationRecipeRef | null;
  station: StationRef | null;
  profile: StationProfileRef | null;
  plan: StationPlanRef | null;
};

export type RepairCaseRow = {
  case_id: string;
  unit_id: string;
  barcode: string;
  serial: string | null;
  order_no: string;
  code: string;
  status: string;
};

export type RepairCasesPage = {
  site_id: number;
  items: RepairCaseRow[];
  page: number;
  page_size: number;
  more: boolean;
};

export type RepairSelectedCase = {
  case_id: string;
  code: string;
  status: string;
  notes: string | null;
  run_id: string | null;
};

export type RepairHistoryItem = {
  run_id: string;
  step_id: number;
  outcome: string;
  cycle: number;
  finished_at: string | null;
};

export type RepairRetestRef = {
  step_id: number;
  requires_quality: boolean;
};

export type RepairProcedureRef = string | Record<string, unknown> | null;

export type RepairLookupStatus = "review" | "held" | "select_case";

export type RepairLookupResponse = {
  site_id: number;
  status: RepairLookupStatus;
  reason: string;
  unit: StationUnit | null;
  work_order: StationWorkOrder | null;
  cases: RepairCaseRow[];
  selected_case: RepairSelectedCase | null;
  step: StationStepRef | null;
  history: RepairHistoryItem[];
  procedure: RepairProcedureRef;
  retest: RepairRetestRef | null;
};

export type LaserJobRow = {
  job_id: string;
  job_code: string;
  work_order: StationWorkOrder;
  station: StationRef | null;
  profile: StationProfileRef | null;
  step_id: number | null;
};

export type LaserJobsPage = {
  site_id: number;
  items: LaserJobRow[];
  page: number;
  page_size: number;
  more: boolean;
};

export type LaserLookupStatus = "awaiting_scan" | "matched" | "held";

export type LaserLookupResponse = {
  site_id: number;
  job_id: string;
  job_code: string;
  work_order: StationWorkOrder | null;
  station: StationRef | null;
  profile: StationProfileRef | null;
  step: StationStepRef | null;
  unit: StationUnit | null;
  status: LaserLookupStatus;
  reason: string;
};

export type ReasonGuidance = {
  tone: StationTone;
  badge: string;
  title: string;
  detail: string;
  nextStep: string;
};

export type StationErrorInfo = {
  status: number;
  code: string;
  title: string;
  detail: string;
  retryable: boolean;
};

export class StationApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = "StationApiError";
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

/** Trim outer whitespace only; never parse as number so leading zeros stay intact. */
export function normalizeScanInput(raw: string): string {
  return raw.trim();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asIdString(value: unknown): string | null {
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  return null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseWorkOrder(raw: unknown): StationWorkOrder | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = asString(rec.id);
  const order_no = asString(rec.order_no);
  const status = asString(rec.status);
  const model_id = asNumber(rec.model_id);
  const model_code = asString(rec.model_code);
  const model_revision_id = asNumber(rec.model_revision_id);
  const model_revision = asNumber(rec.model_revision);
  const route_id = asNumber(rec.route_id);
  const route_revision = asNumber(rec.route_revision);
  if (
    !id || !order_no || !status || model_id === null || !model_code ||
    model_revision_id === null || model_revision === null ||
    route_id === null || route_revision === null
  ) {
    return null;
  }
  return {
    id,
    order_no,
    status,
    model_id,
    model_code,
    model_revision_id,
    model_revision,
    route_id,
    route_revision,
  };
}

function parseUnit(raw: unknown): StationUnit | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = asString(rec.id);
  const barcode = asString(rec.barcode);
  const status = asString(rec.status);
  if (!id || !barcode || !status) return null;
  return {
    id,
    barcode,
    serial: asString(rec.serial),
    status,
  };
}

function parseStationRef(raw: unknown): StationRef | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = asNumber(rec.id);
  const code = asString(rec.code);
  if (id === null || !code) return null;
  return { id, code };
}

function parseProfileRef(raw: unknown): StationProfileRef | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = asNumber(rec.id);
  const code = asString(rec.code);
  const revision = asNumber(rec.revision);
  if (id === null || !code || revision === null) return null;
  return { id, code, revision };
}

function parseRecipeRef(raw: unknown): StationRecipeRef | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = asNumber(rec.id);
  const code = asString(rec.code);
  const revision = asNumber(rec.revision);
  if (id === null || !code || revision === null) return null;
  return { id, code, revision };
}

function parsePlanRef(raw: unknown): StationPlanRef | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const name = asString(rec.name);
  const protocol = asString(rec.protocol);
  if (!name || !protocol) return null;
  return { name, protocol };
}

function parseStepRef(raw: unknown): StationStepRef | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = asNumber(rec.id);
  const position = asNumber(rec.position);
  const process = asString(rec.process);
  const name = asString(rec.name);
  if (id === null || position === null || !process || !name) return null;
  return {
    id,
    position,
    process,
    name,
    allow_retest: Boolean(rec.allow_retest),
    recipe: parseRecipeRef(rec.recipe),
    station: parseStationRef(rec.station),
    profile: parseProfileRef(rec.profile),
    plan: parsePlanRef(rec.plan),
  };
}

function parseRepairCaseRow(raw: unknown): RepairCaseRow | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const case_id = asIdString(rec.case_id);
  const unit_id = asString(rec.unit_id);
  const barcode = asString(rec.barcode);
  const order_no = asString(rec.order_no);
  const code = asString(rec.code);
  const status = asString(rec.status);
  if (!case_id || !unit_id || !barcode || !order_no || !code || !status) return null;
  return {
    case_id,
    unit_id,
    barcode,
    serial: asString(rec.serial),
    order_no,
    code,
    status,
  };
}

function parseSelectedCase(raw: unknown): RepairSelectedCase | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const case_id = asIdString(rec.case_id);
  const code = asString(rec.code);
  const status = asString(rec.status);
  if (!case_id || !code || !status) return null;
  return {
    case_id,
    code,
    status,
    notes: asString(rec.notes),
    run_id: asString(rec.run_id),
  };
}

function parseHistoryItem(raw: unknown): RepairHistoryItem | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const run_id = asString(rec.run_id);
  const step_id = asNumber(rec.step_id);
  const outcome = asString(rec.outcome);
  const cycle = asNumber(rec.cycle);
  if (!run_id || step_id === null || !outcome || cycle === null) return null;
  return {
    run_id,
    step_id,
    outcome,
    cycle,
    finished_at: asString(rec.finished_at),
  };
}

function parseRetestRef(raw: unknown): RepairRetestRef | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const step_id = asNumber(rec.step_id);
  if (step_id === null) return null;
  return {
    step_id,
    requires_quality: rec.requires_quality !== false,
  };
}

function parseProcedure(raw: unknown): RepairProcedureRef {
  if (raw == null) return null;
  if (typeof raw === "string") return raw.trim() ? raw : null;
  const rec = asRecord(raw);
  return rec ? rec : null;
}

export function parseRepairCasesPage(raw: unknown): RepairCasesPage {
  const rec = asRecord(raw);
  if (!rec || !Array.isArray(rec.items)) {
    throw new StationApiError("Respons antrean kasus perbaikan tidak lengkap.", 502, "INVALID_RESPONSE");
  }
  const site_id = asNumber(rec.site_id);
  const page = asNumber(rec.page) ?? 1;
  const page_size = asNumber(rec.page_size) ?? 50;
  if (site_id === null) {
    throw new StationApiError("Respons antrean kasus perbaikan tidak lengkap.", 502, "INVALID_RESPONSE");
  }
  const items = rec.items.map(parseRepairCaseRow).filter((item): item is RepairCaseRow => item !== null);
  return {
    site_id,
    items,
    page,
    page_size,
    more: Boolean(rec.more),
  };
}

export function parseRepairLookup(raw: unknown): RepairLookupResponse {
  const rec = asRecord(raw);
  if (!rec) {
    throw new StationApiError("Respons pemeriksaan Repair Station tidak lengkap.", 502, "INVALID_RESPONSE");
  }
  const site_id = asNumber(rec.site_id);
  const rawStatus = asString(rec.status);
  const reason = asString(rec.reason);
  if (
    site_id === null ||
    !reason ||
    (rawStatus !== "review" && rawStatus !== "held" && rawStatus !== "select_case")
  ) {
    throw new StationApiError("Respons pemeriksaan Repair Station tidak lengkap.", 502, "INVALID_RESPONSE");
  }
  const cases = Array.isArray(rec.cases)
    ? rec.cases.map(parseRepairCaseRow).filter((item): item is RepairCaseRow => item !== null)
    : [];
  const history = Array.isArray(rec.history)
    ? rec.history.map(parseHistoryItem).filter((item): item is RepairHistoryItem => item !== null)
    : [];
  return {
    site_id,
    status: rawStatus,
    reason,
    unit: parseUnit(rec.unit),
    work_order: parseWorkOrder(rec.work_order),
    cases,
    selected_case: parseSelectedCase(rec.selected_case),
    step: parseStepRef(rec.step),
    history,
    procedure: parseProcedure(rec.procedure),
    retest: parseRetestRef(rec.retest),
  };
}

function parseLaserJobRow(raw: unknown): LaserJobRow | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const job_id = asString(rec.job_id);
  const job_code = asString(rec.job_code);
  const work_order = parseWorkOrder(rec.work_order);
  if (!job_id || !job_code || !work_order) return null;
  return {
    job_id,
    job_code,
    work_order,
    station: parseStationRef(rec.station),
    profile: parseProfileRef(rec.profile),
    step_id: asNumber(rec.step_id),
  };
}

export function parseLaserJobsPage(raw: unknown): LaserJobsPage {
  const rec = asRecord(raw);
  if (!rec || !Array.isArray(rec.items)) {
    throw new StationApiError("Respons daftar penugasan job laser tidak lengkap.", 502, "INVALID_RESPONSE");
  }
  const site_id = asNumber(rec.site_id);
  const page = asNumber(rec.page) ?? 1;
  const page_size = asNumber(rec.page_size) ?? 50;
  if (site_id === null) {
    throw new StationApiError("Respons daftar penugasan job laser tidak lengkap.", 502, "INVALID_RESPONSE");
  }
  const items = rec.items.map(parseLaserJobRow).filter((item): item is LaserJobRow => item !== null);
  return {
    site_id,
    items,
    page,
    page_size,
    more: Boolean(rec.more),
  };
}

export function parseLaserLookup(raw: unknown): LaserLookupResponse {
  const rec = asRecord(raw);
  if (!rec) {
    throw new StationApiError("Respons validasi Laser Station tidak lengkap.", 502, "INVALID_RESPONSE");
  }
  const site_id = asNumber(rec.site_id);
  const job_id = asString(rec.job_id);
  const job_code = asString(rec.job_code);
  const rawStatus = asString(rec.status);
  const reason = asString(rec.reason);
  if (
    site_id === null ||
    !job_id ||
    !job_code ||
    !reason ||
    (rawStatus !== "awaiting_scan" && rawStatus !== "matched" && rawStatus !== "held")
  ) {
    throw new StationApiError("Respons validasi Laser Station tidak lengkap.", 502, "INVALID_RESPONSE");
  }
  return {
    site_id,
    job_id,
    job_code,
    work_order: parseWorkOrder(rec.work_order),
    station: parseStationRef(rec.station),
    profile: parseProfileRef(rec.profile),
    step: parseStepRef(rec.step),
    unit: parseUnit(rec.unit),
    status: rawStatus,
    reason,
  };
}

async function stationGet<T>(
  path: string,
  parser: (raw: unknown) => T,
  signal?: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/v1/production/" + path, {
      method: "GET",
      cache: "no-store",
      signal,
    });
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) throw error;
    throw new StationApiError("Koneksi ke layanan station terputus. Periksa jaringan lalu coba lagi.", 0, "NETWORK_ERROR");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const code = typeof body?.error === "string" ? body.error : "";
    const detail = describeStationError(new StationApiError("", response.status, code));
    throw new StationApiError(detail.detail, response.status, detail.code);
  }
  const payload = await response.json().catch(() => {
    throw new StationApiError("Respons layanan station tidak dapat dibaca.", 502, "INVALID_RESPONSE");
  });
  return parser(payload);
}

export function fetchRepairCases(page: number, signal?: AbortSignal): Promise<RepairCasesPage> {
  const params = new URLSearchParams({ page: String(page) });
  return stationGet("repair-station/cases?" + params.toString(), parseRepairCasesPage, signal);
}

export function fetchRepairLookup(
  query: { scan?: string; caseId?: string },
  signal?: AbortSignal,
): Promise<RepairLookupResponse> {
  const params = new URLSearchParams();
  if (query.scan) params.set("scan", query.scan);
  if (query.caseId) params.set("case_id", query.caseId);
  return stationGet("repair-station/lookup?" + params.toString(), parseRepairLookup, signal);
}

export function fetchLaserJobs(page: number, signal?: AbortSignal): Promise<LaserJobsPage> {
  const params = new URLSearchParams({ page: String(page) });
  return stationGet("laser-station/jobs?" + params.toString(), parseLaserJobsPage, signal);
}

export function fetchLaserLookup(
  query: { jobId: string; scan?: string },
  signal?: AbortSignal,
): Promise<LaserLookupResponse> {
  const params = new URLSearchParams({ job_id: query.jobId });
  if (query.scan) params.set("scan", query.scan);
  return stationGet("laser-station/lookup?" + params.toString(), parseLaserLookup, signal);
}

const REASON_GUIDANCE: Readonly<Record<string, ReasonGuidance>> = {
  SCAN_SERIAL: {
    tone: "neutral",
    badge: "Menunggu pindai serial",
    title: "Job siap menerima pemindaian serial",
    detail: "Penugasan mesin, WO, dan konfigurasi Engineering telah terbaca. Alokasi serial berasal dari WO MES sehingga impor ulang daftar serial tidak diperlukan.",
    nextStep: "Pindai atau masukkan serial unit yang termasuk dalam alokasi WO ini.",
  },
  SERIAL_MATCH: {
    tone: "positive",
    badge: "Serial cocok",
    title: "Serial cocok dengan alokasi WO dan konfigurasi Engineering",
    detail: "Status ini hanya memastikan kecocokan alokasi serial dan konfigurasi job. Status ukir tidak diperiksa dan pemindaian tidak menjalankan mesin laser.",
    nextStep: "Lanjutkan validasi serial berikutnya atau ikuti prosedur fisik mesin sesuai arahan leader.",
  },
  SERIAL_NOT_ALLOCATED: {
    tone: "negative",
    badge: "Tertahan · Serial tidak cocok",
    title: "Serial tidak termasuk alokasi WO untuk job ini",
    detail: "Serial yang dipindai tidak terdaftar pada alokasi WO terpilih. Data unit dari WO atau job lain tidak ditampilkan.",
    nextStep: "Periksa ulang label serial atau pilih job penugasan yang sesuai sebelum memindai ulang.",
  },
  SERIAL_BINDING_UNVERIFIED: {
    tone: "negative",
    badge: "Tertahan · Ikatan serial",
    title: "Ikatan serial dan barcode unit belum terverifikasi",
    detail: "Identitas unit pada alokasi WO belum memiliki ikatan barcode-serial yang sah untuk diproses.",
    nextStep: "Periksa identitas unit pada halaman Penelusuran Unit atau konfirmasi ke Leader Produksi.",
  },
  UNIT_STATE_BLOCKED: {
    tone: "negative",
    badge: "Tertahan · Status unit",
    title: "Status unit saat ini tidak mengizinkan proses di station ini",
    detail: "Unit berada pada status yang tertahan, selesai, atau di luar kondisi yang diizinkan untuk langkah ini.",
    nextStep: "Buka Penelusuran Unit atau alur Quality terkait untuk memastikan status unit terbaru.",
  },
  WO_NOT_ACTIVE: {
    tone: "warning",
    badge: "Tertahan · WO belum aktif",
    title: "Status WO belum aktif untuk pelaksanaan station",
    detail: "WO berada dalam status Draf, Ditutup, atau Dibatalkan sehingga tidak boleh diproses pada station operasional.",
    nextStep: "Konfirmasi status rilis WO dengan Planning sebelum melanjutkan pekerjaan.",
  },
  JOB_MACHINE_UNVERIFIED: {
    tone: "negative",
    badge: "Tertahan · Mesin job",
    title: "Penugasan mesin atau station laser belum terverifikasi",
    detail: "Job laser belum terikat ke station mesin aktif yang sah pada site ini.",
    nextStep: "Minta Leader Produksi atau Engineering melengkapi penugasan station aktif pada job.",
  },
  LASER_SCOPE_UNVERIFIED: {
    tone: "negative",
    badge: "Tertahan · Cakupan Laser",
    title: "Pemetaan Laser belum terverifikasi untuk revisi, langkah, station, dan profil ini",
    detail: "Pasangan langkah dan profil yang sah untuk proses lain tidak membuktikan penugasan fungsi Laser. Data unit tidak ditampilkan sampai pengesahan khusus Laser dari Engineering tersedia.",
    nextStep: "Minta Engineering memeriksa penugasan dan mengesahkan pemetaan fungsi Laser pada revisi WO ini.",
  },
  PROFILE_MISMATCH: {
    tone: "negative",
    badge: "Tertahan · Profil tidak cocok",
    title: "Profil operasi mesin pada job tidak cocok dengan rute WO",
    detail: "Revisi profil operasi mesin yang ditugaskan berbeda dari acuan langkah rute Engineering yang terpin pada WO.",
    nextStep: "Hentikan validasi untuk job ini dan konfirmasi keselarasan profil ke Engineering.",
  },
  STEP_UNVERIFIED: {
    tone: "negative",
    badge: "Tertahan · Langkah rute",
    title: "Langkah rute Engineering untuk WO belum dapat diverifikasi",
    detail: "Revisi rute yang terpin pada WO tidak memiliki pemetaan langkah yang sah untuk station ini.",
    nextStep: "Buka Rute per WO dan minta Engineering memverifikasi pemetaan langkah sebelum melanjutkan.",
  },
  PLAN_REQUIRED: {
    tone: "warning",
    badge: "Tertahan · Function Plan",
    title: "Function Plan pada langkah rute belum tersedia",
    detail: "Langkah rute yang terpin pada WO belum memiliki acuan Function Plan aktif yang terkonfirmasi.",
    nextStep: "Hubungi Engineering untuk memastikan Function Plan aktif dipetakan pada revisi rute terkait.",
  },
  NO_OPEN_CASE: {
    tone: "warning",
    badge: "Tertahan · Tanpa kasus terbuka",
    title: "Tidak ada kasus Quality/NG terbuka untuk unit ini",
    detail: "Repair Station hanya menangani unit dengan kasus Quality/NG aktif dan tidak membuat kasus perbaikan secara otomatis.",
    nextStep: "Jika ditemukan cacat, rujuk unit ke Quality/PQC atau buka daftar Unit NG.",
  },
  SELECT_CASE: {
    tone: "warning",
    badge: "Pilih satu kasus",
    title: "Unit memiliki lebih dari satu kasus Quality/NG terbuka",
    detail: "Pilih kasus spesifik terlebih dahulu agar acuan langkah rute, riwayat uji, dan rujukan retest ditampilkan secara tepat.",
    nextStep: "Klik salah satu kasus pada daftar pilihan kasus di bawah.",
  },
  FAILED_RUN_UNVERIFIED: {
    tone: "negative",
    badge: "Tertahan · Uji gagal asal",
    title: "Riwayat uji gagal asal pada kasus belum dapat diverifikasi",
    detail: "Kasus terbuka belum terhubung ke riwayat pengujian gagal yang sah pada rute WO terpin.",
    nextStep: "Periksa riwayat uji di Penelusuran Unit dan konfirmasi ke Quality sebelum perbaikan.",
  },
  REPAIR_MAPPING_REQUIRED: {
    tone: "warning",
    badge: "Tertahan · Pemetaan Engineering",
    title: "Pemetaan perbaikan atau retest Engineering belum lengkap",
    detail: "Langkah asal, resep, atau aturan retest pada revisi rute WO belum lengkap sehingga station tidak dapat mengarang langkah perbaikan.",
    nextStep: "Laporkan ke pemilik proses Engineering untuk melengkapi pemetaan perbaikan dan retest.",
  },
  QUALITY_RETEST_REVIEW: {
    tone: "warning",
    badge: "Perlu tinjauan Quality",
    title: "Acuan perbaikan & retest tersedia · wajib melalui tinjauan Quality",
    detail: "Tampilan ini adalah acuan baca-saja dari revisi Engineering terpin. Pindai di Repair Station tidak menyatakan PASS dan tidak memulai pengujian ulang secara langsung.",
    nextStep: "Selesaikan pemeriksaan fisik sesuai acuan lalu lanjutkan ke halaman Verifikasi Perbaikan Quality.",
  },
};

export function getReasonGuidance(reason: string, fallbackStatus?: string): ReasonGuidance {
  if (Object.hasOwn(REASON_GUIDANCE, reason)) {
    return REASON_GUIDANCE[reason];
  }
  if (fallbackStatus === "matched") {
    return REASON_GUIDANCE.SERIAL_MATCH;
  }
  if (fallbackStatus === "awaiting_scan") {
    return REASON_GUIDANCE.SCAN_SERIAL;
  }
  if (fallbackStatus === "select_case") {
    return REASON_GUIDANCE.SELECT_CASE;
  }
  return {
    tone: "warning",
    badge: "Tertahan",
    title: "Status station memerlukan pemeriksaan lanjut",
    detail: "Layanan mengembalikan kode alasan yang belum dipetakan pada tampilan ini. Jangan lanjutkan proses tanpa konfirmasi.",
    nextStep: "Catat kode alasan lalu konfirmasi dengan Quality atau Engineering.",
  };
}

export function describeStationError(error: unknown): StationErrorInfo {
  if (error instanceof StationApiError) {
    if (error.status === 400 || error.code === "INVALID_STATION_QUERY") {
      return {
        status: 400,
        code: "INVALID_STATION_QUERY",
        title: "Permintaan pencarian tidak valid",
        detail: "Periksa kembali barcode, serial, atau ID kasus yang dimasukkan. Nol depan dipertahankan apa adanya.",
        retryable: false,
      };
    }
    if (error.status === 403 || error.code === "ACCESS_DENIED") {
      return {
        status: 403,
        code: "ACCESS_DENIED",
        title: "Akses station belum tersedia",
        detail: "Akun aktif belum memiliki izin baca station untuk site ini. Hubungi administrator akses MES.",
        retryable: false,
      };
    }
    if (error.status === 404 || error.code === "RECORD_NOT_FOUND") {
      return {
        status: 404,
        code: "RECORD_NOT_FOUND",
        title: "Data tidak ditemukan pada site aktif",
        detail: "Unit, kasus, atau job tidak ditemukan di site aktif, atau kombinasi kasus dan hasil pindai tidak cocok. Tidak ada kasus atau hasil yang dibuat otomatis.",
        retryable: false,
      };
    }
    if (error.status === 409 || error.code === "IDENTITY_AMBIGUOUS") {
      return {
        status: 409,
        code: "IDENTITY_AMBIGUOUS",
        title: "Identitas pindai merujuk lebih dari satu unit",
        detail: "Gunakan barcode atau nomor serial yang spesifik, atau pilih langsung kasus terbuka dari antrean Quality/NG.",
        retryable: false,
      };
    }
    if (error.status === 503 || error.code === "STATION_UNAVAILABLE") {
      return {
        status: 503,
        code: "STATION_UNAVAILABLE",
        title: "Layanan baca station sementara tidak tersedia",
        detail: "Server tidak dapat membaca data station saat ini. Tidak ada perubahan yang disimpan.",
        retryable: true,
      };
    }
    if (error.code === "NETWORK_ERROR") {
      return {
        status: 0,
        code: "NETWORK_ERROR",
        title: "Koneksi ke layanan station terputus",
        detail: "Periksa sambungan jaringan lokal lalu coba muat ulang.",
        retryable: true,
      };
    }
    return {
      status: error.status,
      code: error.code || "STATION_ERROR",
      title: "Layanan station mengembalikan gangguan",
      detail: error.message || "Permintaan baca station belum dapat diselesaikan saat ini.",
      retryable: error.status >= 500 || error.status === 0,
    };
  }
  return {
    status: 0,
    code: "STATION_ERROR",
    title: "Layanan station mengembalikan gangguan",
    detail: "Permintaan baca station belum dapat diselesaikan saat ini.",
    retryable: true,
  };
}

export function formatProcedureLines(procedure: RepairProcedureRef): string[] {
  if (!procedure) return [];
  if (typeof procedure === "string") return [procedure];
  return Object.entries(procedure)
    .filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== "")
    .map(([key, value]) => `${key}: ${typeof value === "object" ? JSON.stringify(value) : String(value)}`);
}

export function formatStationTimestamp(value: string | null, locale: string): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "short",
    timeStyle: "medium",
  }).format(parsed);
}
