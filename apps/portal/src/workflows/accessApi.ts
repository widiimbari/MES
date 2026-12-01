import { request } from "../data";
import { workOrderDraftsPath } from "../factoryModules";

export type AccessCatalogEntry = {
  module: string;
  actions: string[];
  scope: string;
  guard: string | null;
  events: string[];
  status: "enforced" | "enforced_writes" | "gap" | "not_connected" | string;
};

export type AccessSiteSession = {
  site_id: number;
  code: string;
  permissions: string[];
};

export type AccessSessionResponse = {
  user_id: string;
  sites: AccessSiteSession[];
  legacy_global: string[];
  events: string[];
  catalog: AccessCatalogEntry[];
};

export type ScopedRoleEntry = {
  role: string;
  site_id: number | null;
  line_id: number | null;
  station_id: number | null;
};

export type SiteRoleCode = "viewer" | "requester" | "decider" | "none";

export type SiteAccountProfile = {
  user_id: string;
  site_id: number;
  login_name: string;
  display_name: string;
  active: boolean;
  enabled: boolean;
  managed_local: boolean;
  role: SiteRoleCode | string;
  manager_id: string | null;
  delegate_id: string | null;
  valid_from: string | null;
  valid_until: string | null;
  permissions: string[];
  legacy_global_roles: string[];
  scoped_roles: ScopedRoleEntry[];
};

export type SiteRoutingRule = {
  manager: boolean;
  pic_id: string | null;
};

export type UndeliveredEvent = {
  event_id: string;
  event: string;
  created_at: string;
  reason: string;
};

export type SiteSettingsResponse = {
  site_id: number;
  version: number;
  accounts: SiteAccountProfile[];
  roles: Record<string, string[]>;
  rule: SiteRoutingRule;
  undelivered: UndeliveredEvent[];
};

export type UpdateAccountPayload = {
  action: "account";
  version: number;
  reason: string;
  user_id?: string;
  login_name?: string;
  display_name?: string;
  active?: boolean;
  enabled: boolean;
  role: SiteRoleCode;
  manager_id: string | null;
  delegate_id: string | null;
  valid_from: string | null;
  valid_until: string | null;
};

export type UpdateRulePayload = {
  action: "rule";
  version: number;
  reason: string;
  manager: boolean;
  pic_id: string | null;
};

export type SiteSettingsWriteResult = {
  site_id: number;
  version: number;
};

export type ConfigAuditEntry = {
  id: string;
  site_id: number;
  actor_id: string;
  action: string;
  reason: string;
  before_value: Record<string, unknown> | null;
  after_value: Record<string, unknown> | null;
  created_at: string;
};

export type RoutingAuditEntry = {
  id: string;
  event: string;
  actor_id: string;
  order_id: string | null;
  request_id: string | null;
  /** Request status when the routing audit was read (additive contract field). */
  current_status?: string | null;
  /** Legacy 0057 compatibility alias for current request status at read time. */
  status?: string | null;
  initial_targets: Record<string, string>;
  created_at: string;
};

export type PagedResponse<T> = {
  items: T[];
  total: number;
  page: number;
  page_size: number;
};

// 0058 Generic Cross-Menu Notification Rules types
export type RulePriority = "low" | "normal" | "high" | "urgent";
export type RuleState = "draft" | "active" | "disabled";
export type RuleRecipientType = "pic" | "owner" | "manager" | "delegate" | "assigned_role";

export type CatalogMenu = {
  path: string;
  module: string;
  group: string | null;
  label: string;
  sources: string[];
  gap: string | null;
  gap_code?: string | null;
};

export type CatalogSourceReadiness = "connected" | "not_connected";

export type CatalogSource = {
  id: string;
  kind: "status" | "threshold" | "deadline" | "event" | string;
  unit: string;
  operators: string[];
  values: string[];
  origin: string;
  permission: string;
  recipients?: RuleRecipientType[];
  ready?: boolean;
  readiness?: CatalogSourceReadiness | string;
  readiness_code?: string | null;
};

export type NotificationRuleCatalog = {
  menus: CatalogMenu[];
  sources: CatalogSource[];
  recipients: RuleRecipientType[];
  roles?: string[];
  priorities: RulePriority[];
};

export type NotificationRuleConfig = {
  menu: string;
  name: string;
  state: RuleState;
  source: string | null;
  operator: string | null;
  value: string | number | null;
  unit: string | null;
  recipient: RuleRecipientType;
  priority: RulePriority;
  escalate_minutes: number | null;
  object_key?: string | null;
  pic_id?: string | null;
  role?: string | null;
};

export type NotificationRule = {
  id: string;
  site_id: number;
  version: number;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
  enabled_since?: string | null;
  reason: string;
  config: NotificationRuleConfig;
};

export type NotificationRulesListResponse = {
  items: NotificationRule[];
};

export type SaveNotificationRulePayload = {
  id: string;
  version: number;
  reason: string;
  config: NotificationRuleConfig;
};

export type RulePreviewRecipient = {
  user_id: string;
  reason: string;
};

export type RulePreviewMatch = {
  object_key: string;
  value: string | number | null;
  recipients: RulePreviewRecipient[];
};

export type RulePreviewMatchStatus = "not_connected" | "no_visible_match" | "matched";

export type RulePreviewResponse = {
  matches: RulePreviewMatch[];
  gap: string | null;
  gap_code?: string | null;
  match_status?: RulePreviewMatchStatus | string;
  readiness_code?: string | null;
  truncated: boolean;
};

export type RuleHistoryEntry = {
  id: string;
  rule_id: string;
  rule_version: number;
  menu: string;
  event: string;
  created_at: string;
  result: string;
  message_ids?: string[];
};

export type RuleHistoryResponse = {
  items: RuleHistoryEntry[];
};

export type InboxItem = {
  id: string;
  request_id: string | null;
  order_id: string | null;
  user_id: string;
  site_id: number;
  event: string;
  kind: "action" | "information" | string;
  reason: string;
  read_at: string | null;
  created_at: string;
  rule_id?: string | null;
  matched_rule_ids?: string[] | null;
  menu?: string | null;
  object_key?: string | null;
  source?: string | null;
  priority?: RulePriority | string | null;
  value?: string | number | null;
};

export type InboxListResponse = {
  items: InboxItem[];
  total: number;
  unread: number;
  page: number;
  page_size: number;
};

export type ReplacementAccessResponse = {
  site_id: number;
  can_read: boolean;
  can_request: boolean;
};

export type StockLotDetail = {
  site_id: number;
  lot_code: string;
  material: string;
  location: string | null;
  uom: string;
  on_hand: number;
  reserved: number;
  available: number;
};

export type InboxStockLotResponse = {
  message_id: string;
  sent_at: string;
  sent_value: number | null;
  lot: StockLotDetail;
};

export const INBOX_REFRESH_EVENT = "mes:inbox-refresh";

export function notifyInboxRefresh() {
  window.dispatchEvent(new CustomEvent(INBOX_REFRESH_EVENT));
}

const SAFE_MENU_PATH = /^[a-z][a-z0-9/-]*$/;

export function inboxMenuHref(menu: string | null | undefined): string | null {
  if (!menu) return null;
  const trimmed = menu.trim();
  if (!SAFE_MENU_PATH.test(trimmed)) return null;
  return `#${trimmed}`;
}

export function stockLotMessageHref(messageId: string): string {
  return `#warehouse/raw-material/stock?${new URLSearchParams({ message: messageId }).toString()}`;
}

export function stockLotDetailHref(siteId: number, lotCode: string): string {
  return `#warehouse/raw-material/stock?${new URLSearchParams({ site: String(siteId), lot: lotCode }).toString()}`;
}

export function inboxItemHref(
  item: Pick<InboxItem, "id" | "order_id" | "request_id" | "menu" | "event" | "source">,
): string | null {
  if (item.event.startsWith("rule.")) {
    if (item.source === "stock.available" && item.id) {
      return stockLotMessageHref(item.id);
    }
    const menuLink = inboxMenuHref(item.menu);
    if (menuLink) return menuLink;
  }
  if (!item.order_id) return inboxMenuHref(item.menu);
  const params = new URLSearchParams({ id: item.order_id });
  if (item.request_id) params.set("request", item.request_id);
  return `#${workOrderDraftsPath}?${params.toString()}`;
}

export function inboxWorkOrderHref(item: Pick<InboxItem, "order_id" | "request_id">): string | null {
  if (!item.order_id) return null;
  const params = new URLSearchParams({ id: item.order_id });
  if (item.request_id) params.set("request", item.request_id);
  return `#${workOrderDraftsPath}?${params.toString()}`;
}

export function postSiteSettings(
  siteId: number,
  payload: UpdateAccountPayload | UpdateRulePayload,
  idempotencyKey: string,
): Promise<SiteSettingsWriteResult> {
  return request<SiteSettingsWriteResult>(`access/sites/${encodeURIComponent(String(siteId))}/settings`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(payload),
  });
}

export function saveNotificationRule(
  siteId: number,
  payload: SaveNotificationRulePayload,
  idempotencyKey: string,
): Promise<NotificationRule> {
  return request<NotificationRule>(`access/sites/${encodeURIComponent(String(siteId))}/notification-rules`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(payload),
  });
}

export function previewNotificationRule(
  siteId: number,
  config: NotificationRuleConfig,
  signal?: AbortSignal,
): Promise<RulePreviewResponse> {
  return request<RulePreviewResponse>(`access/sites/${encodeURIComponent(String(siteId))}/notification-rules/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ config }),
    signal,
  });
}

export function fetchAccessSession(signal?: AbortSignal): Promise<AccessSessionResponse> {
  return request<AccessSessionResponse>("access/session", { signal });
}

export function fetchNotificationRules(
  siteId: number,
  signal?: AbortSignal,
): Promise<NotificationRulesListResponse> {
  return request<NotificationRulesListResponse>(
    `access/sites/${encodeURIComponent(String(siteId))}/notification-rules`,
    { signal },
  );
}

export function fetchNotificationRuleCatalog(
  siteId: number,
  signal?: AbortSignal,
): Promise<NotificationRuleCatalog> {
  return request<NotificationRuleCatalog>(
    `access/sites/${encodeURIComponent(String(siteId))}/notification-rules/catalog`,
    { signal },
  );
}

export function fetchInbox(page = 1, pageSize = 10, signal?: AbortSignal): Promise<InboxListResponse> {
  const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
  return request<InboxListResponse>(`inbox?${params.toString()}`, { signal });
}

export function fetchInboxDetail(id: string, signal?: AbortSignal): Promise<InboxItem> {
  return request<InboxItem>(`inbox/${encodeURIComponent(id)}`, { signal });
}

export function markInboxRead(id: string): Promise<InboxItem> {
  return request<InboxItem>(`inbox/${encodeURIComponent(id)}/read`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
}

export function routingAuditCurrentStatus(
  entry: Pick<RoutingAuditEntry, "current_status" | "status">,
): string | null {
  if (entry.current_status !== undefined) {
    const current = typeof entry.current_status === "string" ? entry.current_status.trim() : "";
    return current || null;
  }
  const legacy = typeof entry.status === "string" ? entry.status.trim() : "";
  return legacy || null;
}

export function routingAuditStatusLabelKey(status: string): string {
  switch (status) {
    case "Pending":
      return "Menunggu keputusan";
    case "Approved":
      return "Disetujui";
    case "Rejected":
      return "Ditolak";
    default:
      return status;
  }
}

export function eventLabelKey(event: string): string {
  switch (event) {
    case "replacement.requested":
      return "Permohonan penggantian meter";
    case "replacement.approved":
      return "Penggantian meter disetujui";
    case "replacement.rejected":
      return "Penggantian meter ditolak";
    case "rule.matched":
      return "Aturan notifikasi terpenuhi";
    case "rule.escalated":
      return "Eskalasi aturan notifikasi";
    default:
      return event;
  }
}

export function inboxKindLabelKey(kind: string): string {
  if (kind === "action") return "Perlu tindakan";
  if (kind === "information") return "Informasi";
  return kind;
}

export function recipientReasonLabelKey(reason: string): string {
  switch (reason) {
    case "manager":
      return "Atasan langsung";
    case "pic":
      return "PIC site";
    case "delegate":
      return "Pengganti berwenang";
    case "requester":
      return "Pemohon";
    case "owner":
      return "Pemilik objek";
    case "assigned_role":
      return "Peran site tertugaskan";
    case "escalated_manager":
      return "Eskalasi ke atasan langsung";
    case "escalated_delegate":
      return "Eskalasi ke pengganti berwenang";
    default:
      return reason;
  }
}

export function ruleStateLabelKey(state: string): string {
  switch (state) {
    case "draft":
      return "Draf";
    case "active":
      return "Aktif";
    case "disabled":
      return "Nonaktif";
    default:
      return state;
  }
}

export function rulePriorityLabelKey(priority: string): string {
  switch (priority) {
    case "low":
      return "Rendah";
    case "normal":
      return "Normal";
    case "high":
      return "Tinggi";
    case "urgent":
      return "Mendesak";
    default:
      return priority;
  }
}

export function ruleOperatorLabelKey(operator: string): string {
  switch (operator) {
    case "lt":
      return "Kurang dari (<)";
    case "lte":
      return "Kurang dari atau sama (≤)";
    case "eq":
      return "Sama dengan (=)";
    case "gte":
      return "Lebih dari atau sama (≥)";
    case "gt":
      return "Lebih dari (>)";
    default:
      return operator;
  }
}

export function ruleOperatorSymbol(operator: string | null): string {
  switch (operator) {
    case "lt":
      return "<";
    case "lte":
      return "≤";
    case "eq":
      return "=";
    case "gte":
      return "≥";
    case "gt":
      return ">";
    default:
      return operator ?? "";
  }
}

export function isSourceConnected(
  src: Pick<CatalogSource, "ready" | "readiness"> | null | undefined,
): boolean {
  if (!src) return false;
  if (typeof src.readiness === "string" && src.readiness.trim() !== "") {
    return src.readiness === "connected";
  }
  return src.ready !== false;
}

export function resolvePreviewMatchStatus(
  preview: Pick<RulePreviewResponse, "match_status" | "matches" | "gap" | "gap_code" | "readiness_code">,
): RulePreviewMatchStatus {
  if (
    preview.match_status === "not_connected" ||
    preview.match_status === "no_visible_match" ||
    preview.match_status === "matched"
  ) {
    return preview.match_status;
  }
  if (preview.matches.length > 0) return "matched";
  if (preview.readiness_code || preview.gap || preview.gap_code) return "not_connected";
  return "no_visible_match";
}

const SOURCE_READINESS_REASON_BY_CODE: Readonly<Record<string, string>> = {
  VERIFIED_LOT_REQUIRED:
    "Belum ada lot stok terverifikasi dan aktif untuk site ini. Hubungkan pemetaan lot ke site terlebih dahulu.",
  WO_ATTRIBUTE_SITE_UNVERIFIED:
    "Cakupan katalog atribut WO belum terverifikasi untuk site ini.",
  MODEL_SCOPE_REQUIRED:
    "Belum ada revisi model produk aktif yang terikat secara eksplisit ke site ini.",
  SCOPED_ROUTE_REQUIRED:
    "Belum ada versi rute produksi pada revisi model yang terikat ke site ini.",
  SCOPED_RECIPE_STEP_REQUIRED:
    "Belum ada langkah rute aktif dengan resep pengujian pada model yang terikat ke site ini.",
  SCOPED_PROCESS_STEP_REQUIRED:
    "Belum ada langkah rute aktif dengan proses baku pada model yang terikat ke site ini.",
  SITE_STATION_REQUIRED:
    "Belum ada stasiun atau bangku uji yang terdaftar pada site ini.",
  SITE_ACCOUNT_REQUIRED:
    "Belum ada akun operasional yang terdaftar pada site ini.",
  WO_SCOPE_REQUIRED:
    "Belum ada Work Order yang terpetakan ke site ini.",
  SCOPED_LASER_STEP_REQUIRED:
    "Belum ada langkah proses laser aktif pada rute Work Order untuk site ini.",
  SOURCE_NOT_CONNECTED:
    "Sumber data ini belum terhubung secara operasional pada site ini.",
};

export function ruleSourceReadinessReasonKey(code: string | null | undefined): string {
  const trimmed = typeof code === "string" ? code.trim() : "";
  if (trimmed && Object.hasOwn(SOURCE_READINESS_REASON_BY_CODE, trimmed)) {
    return SOURCE_READINESS_REASON_BY_CODE[trimmed];
  }
  return "Sumber data ini belum memenuhi prasyarat keterhubungan pada site ini. Simpan sebagai draf dahulu sebelum mengaktifkan.";
}

const MENU_GAP_BY_KEY: Readonly<Record<string, string>> = {
  WO_ATTRIBUTE_SITE_UNVERIFIED:
    "Cakupan katalog atribut WO belum terverifikasi untuk site ini.",
  RAW_IQC_DEMO_ONLY:
    "Data penerimaan material dan IQC masih memakai data demo; sambungkan transaksi penerimaan resmi per site sebelum mengaktifkan.",
  RAW_REPLACEMENT_LEDGER_MISSING:
    "Penggantian material lini masih berupa skenario; perlukan transaksi resmi penggantian lot dan WO per site.",
  SUPPLIER_SITE_REGISTER_MISSING:
    "Belum ada daftar pemasok operasional per site; perlukan data identitas dan status pemasok resmi.",
  PACKING_LIST_DEMO_ONLY:
    "Data packing list dan OQC masih memakai data demo; perlukan persetujuan OQC dan packing list resmi per site.",
  DELIVERY_PROOF_DEMO_ONLY:
    "Data surat jalan pengiriman masih memakai data demo; perlukan transaksi pengiriman dan bukti terima resmi per site.",
  SPKLU_RECEIPT_UNCONNECTED:
    "Integrasi produk SPKLU belum tersedia; perlukan catatan penerimaan resmi terkait produk dan site.",
  RAW_BIN_CAPACITY_MISSING:
    "Belum ada data denah dan batas kapasitas gudang bahan baku resmi; hubungkan lokasi bin, kapasitas, dan site.",
  FG_BIN_CAPACITY_MISSING:
    "Belum ada data denah dan batas kapasitas gudang barang jadi resmi; hubungkan lokasi bin, kapasitas, dan site.",
  LINE_LOT_BALANCE_MISSING:
    "Saldo stok lini produksi belum tersedia di data operasional; perlukan saldo lot per lini beserta satuan ukur.",
  LINE_LOSS_LEDGER_MISSING:
    "Belum ada pencatatan transaksi kehilangan material pada halaman operasional; perlukan catatan kehilangan per material, unit, WO, dan lini.",
  OQC_APPROVAL_DEMO_ONLY:
    "Data packing list dan OQC masih memakai data demo; perlukan persetujuan OQC dan packing list resmi per site.",
  UST_RESULT_UNCONNECTED:
    "Hasil uji UST Jimatek belum tersambung ke data operasional; perlukan identitas hasil uji dan unit terkait.",
  PIMS_ARCHIVE_UNCONNECTED:
    "Arsip hasil uji PIMS belum tersambung; perlukan status impor resmi dan pemilik site.",
  PPM_POPULATION_UNDEFINED:
    "Agregat PPM operasional belum tersedia pada halaman ini; tetapkan pembilang, penyebut, dan periode resmi.",
  DESKTOP_ASSIGNMENT_UNCONNECTED:
    "Belum ada kejadian penugasan akun khusus operator desktop; perlukan penanda platform dan audit site dari subsistem terkait.",
  ANDROID_ASSIGNMENT_UNCONNECTED:
    "Belum ada kejadian penugasan akun khusus akses Android; perlukan penanda platform dan audit site dari subsistem terkait.",
  PLANNING_SIMULATOR_ONLY:
    "Halaman ini adalah rute contoh simulator; gunakan menu transaksi Planning riil sebelum mengaktifkan aturan.",
  "planning/work-order-attributes":
    "Cakupan katalog atribut WO belum terverifikasi untuk site ini.",
  "warehouse/raw-material/receipts":
    "Data penerimaan material dan IQC masih memakai data demo; sambungkan transaksi penerimaan resmi per site sebelum mengaktifkan.",
  "warehouse/raw-material/replacements":
    "Penggantian material lini masih berupa skenario; perlukan transaksi resmi penggantian lot dan WO per site.",
  "warehouse/raw-material/suppliers":
    "Belum ada daftar pemasok operasional per site; perlukan data identitas dan status pemasok resmi.",
  "warehouse/finished-goods/packing-lists":
    "Data packing list dan OQC masih memakai data demo; perlukan persetujuan OQC dan packing list resmi per site.",
  "warehouse/finished-goods/deliveries":
    "Data surat jalan pengiriman masih memakai data demo; perlukan transaksi pengiriman dan bukti terima resmi per site.",
  "warehouse/finished-goods/spklu":
    "Integrasi produk SPKLU belum tersedia; perlukan catatan penerimaan resmi terkait produk dan site.",
  "warehouse/layout/raw-material":
    "Belum ada data denah dan batas kapasitas gudang bahan baku resmi; hubungkan lokasi bin, kapasitas, dan site.",
  "warehouse/layout/finished-goods":
    "Belum ada data denah dan batas kapasitas gudang barang jadi resmi; hubungkan lokasi bin, kapasitas, dan site.",
  "production/execution/line-stock":
    "Saldo stok lini produksi belum tersedia di data operasional; perlukan saldo lot per lini beserta satuan ukur.",
  "production/material-line/loss":
    "Belum ada pencatatan transaksi kehilangan material pada halaman operasional; perlukan catatan kehilangan per material, unit, WO, dan lini.",
  "quality/inspection/oqc":
    "Data packing list dan OQC masih memakai data demo; perlukan persetujuan OQC dan packing list resmi per site.",
  "quality/inspection/ust-jimatek":
    "Hasil uji UST Jimatek belum tersambung ke data operasional; perlukan identitas hasil uji dan unit terkait.",
  "quality/inspection/pims":
    "Arsip hasil uji PIMS belum tersambung; perlukan status impor resmi dan pemilik site.",
  "quality/reports/ppm":
    "Agregat PPM operasional belum tersedia pada halaman ini; tetapkan pembilang, penyebut, dan periode resmi.",
  "accounts/desktop/operators":
    "Belum ada kejadian penugasan akun khusus operator desktop; perlukan penanda platform dan audit site dari subsistem terkait.",
  "accounts/android/access":
    "Belum ada kejadian penugasan akun khusus akses Android; perlukan penanda platform dan audit site dari subsistem terkait.",
  "planning/work-orders/contoh":
    "Halaman ini adalah rute contoh simulator; gunakan menu transaksi Planning riil sebelum mengaktifkan aturan.",
};

export function ruleMenuGapLabelKey(
  menu: Pick<CatalogMenu, "path" | "gap" | "gap_code"> | null | undefined,
): string {
  const code = typeof menu?.gap_code === "string" ? menu.gap_code.trim() : "";
  if (code && Object.hasOwn(MENU_GAP_BY_KEY, code)) return MENU_GAP_BY_KEY[code];
  const routePath = typeof menu?.path === "string" ? menu.path.trim() : "";
  if (routePath && Object.hasOwn(MENU_GAP_BY_KEY, routePath)) return MENU_GAP_BY_KEY[routePath];
  return "Sumber data operasional untuk menu ini belum terhubung per site. Simpan sebagai draf dahulu; aktivasi dibuka setelah integrasi operasional tersedia.";
}

const SOURCE_ORIGIN_BY_ID: Readonly<Record<string, string>> = {
  "wo.status": "Status operasional Work Order pada site aktif.",
  "wo.days_to_due": "Selisih hari menuju tanggal target Work Order berstatus draf (zona waktu Jakarta).",
  "mr.status": "Status permintaan, pengeluaran, dan penerimaan material (MR) per site.",
  "stock.available": "Saldo stok tersedia dikurangi reservasi per lot yang dipetakan ke site aktif.",
  "receipt.variance": "Status selisih penerimaan material produksi pada Work Order yang sudah dikeluarkan.",
  "defect.status": "Status cacat kualitas pada unit produksi di site aktif.",
  "repair.status": "Status tindak perbaikan dan verifikasi cacat unit produksi.",
  "run.outcome": "Hasil akhir proses pengujian produksi yang telah selesai.",
  "laser.outcome": "Hasil akhir stasiun validasi laser yang telah selesai.",
  "unit.status": "Status siklus hidup unit produksi per site.",
  "model.status": "Status revisi model produk yang terikat eksplisit ke site aktif.",
  "route.status": "Status versi rute produksi pada revisi model yang terikat ke site aktif.",
  "daily.target": "Target harian produksi per Work Order pada tanggal bisnis Jakarta (seluruh shift; bukan metrik FPY).",
  "daily.attainment": "Persentase capaian produksi harian dibanding target per Work Order (seluruh shift; bukan metrik FPY).",
  "daily.fpy": "Persentase lulus uji pertama (FPY) harian produksi pada tanggal bisnis Jakarta.",
  "account.changed": "Catatan audit perubahan akun operasional site (tidak termasuk aktivitas aturan atau kotak masuk).",
  "wo_attribute.field_count": "Jumlah bidang pada katalog atribut Work Order dengan cakupan site terverifikasi dan masih berlaku.",
  "recipe.revision": "Nomor revisi resep pengujian yang dipakai langkah aktif pada model terikat site.",
  "function.revision": "Nomor revisi Function Plan rilis pada model yang terikat ke site aktif.",
  "process.sequence": "Urutan proses baku pada model yang terikat ke site aktif.",
  "replacement.status": "Status permohonan penggantian meter sesuai cakupan akses pengguna.",
  "role.permission": "Definisi peran dan izin yang aktif ditugaskan pada site ini.",
  "station.present": "Daftar pendaftaran stasiun dan bangku uji aktif pada site ini (bukan status PLC atau eksekusi lini langsung).",
  "packing.link": "Catatan penautan pengemasan terkini per unit produksi.",
  "model.published": "Revisi rilis terbaru per model produk aktif yang terikat eksplisit ke site.",
};

export function ruleSourceOriginLabelKey(sourceId: string): string {
  if (Object.hasOwn(SOURCE_ORIGIN_BY_ID, sourceId)) return SOURCE_ORIGIN_BY_ID[sourceId];
  return "Sumber data operasional per site dari katalog server.";
}

export function ruleUnitLabelKey(unit: string): string {
  switch (unit) {
    case "status":
      return "Status";
    case "day":
      return "Hari";
    case "pcs":
      return "Unit (pcs)";
    case "meter":
      return "Meter";
    case "percent":
      return "Persen (%)";
    case "event":
      return "Kejadian";
    case "revision":
      return "Revisi";
    case "position":
      return "Urutan";
    case "field":
      return "Bidang";
    default:
      return unit;
  }
}

export function ruleSourceKindLabelKey(kind: string): string {
  switch (kind) {
    case "status":
      return "Status";
    case "threshold":
      return "Ambang batas";
    case "deadline":
      return "Tenggat";
    case "event":
      return "Kejadian";
    default:
      return kind;
  }
}

export function ruleHistoryResultLabelKey(result: string): string {
  switch (result) {
    case "DELIVERED":
      return "Tersalur";
    case "NO_ELIGIBLE_RECIPIENT":
      return "Tidak ada penerima aktif yang berwenang";
    default:
      return result;
  }
}

export function ruleModuleLabelKey(module: string): string {
  switch (module) {
    case "home":
      return "Dashboard";
    case "planning":
      return "Planning";
    case "warehouse":
      return "Warehouse";
    case "production":
      return "Production";
    case "quality":
      return "Quality";
    case "engineering":
      return "Engineering";
    case "reports":
      return "Reports";
    case "accounts":
      return "Manajemen Akun";
    default:
      return module;
  }
}

export function undeliveredReasonLabelKey(reason: string): string {
  if (reason === "NO_ELIGIBLE_RECIPIENT") return "Tidak ada penerima aktif yang berwenang";
  return reason;
}

export function siteRoleLabelKey(role: string): string {
  switch (role) {
    case "viewer":
      return "Pembaca (viewer)";
    case "requester":
      return "Pemohon (requester)";
    case "decider":
      return "Pemberi keputusan (decider)";
    case "none":
      return "Tanpa peran site (none)";
    case "portal.viewer":
      return "Pembaca site (portal.viewer)";
    case "portal.requester":
      return "Pemohon site (portal.requester)";
    case "portal.decider":
      return "Pemberi keputusan site (portal.decider)";
    default:
      return role;
  }
}

export function catalogStatusLabelKey(status: string): string {
  switch (status) {
    case "enforced":
      return "Aktif penuh";
    case "enforced_writes":
      return "Tulis terproteksi";
    case "gap":
      return "Belum per-baris (gap)";
    case "not_connected":
      return "Belum terhubung";
    default:
      return status;
  }
}

export function catalogModuleLabelKey(module: string): string {
  switch (module) {
    case "access":
      return "Akses & Aturan Site";
    case "replacement":
      return "Penggantian Meter";
    case "personal_inbox":
      return "Kotak Notifikasi Pribadi";
    case "engineering":
      return "Engineering";
    case "planning":
      return "Planning";
    case "warehouse":
      return "Warehouse";
    case "production":
      return "Production";
    case "legacy_reporting":
      return "Laporan & Register Lama";
    case "quality_hr_mobile_escalation":
      return "Quality, HR, Mobile & Eskalasi";
    default:
      return module;
  }
}
