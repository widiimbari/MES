import { accessPath, engineeringOrderPath, findLocation, finishedGoodsLayoutPath, finishedGoodsPath, homePath, materialReleasePath, ngPath, productionOverviewPath, qualityOverviewPath, rawMaterialPath, receiptsPath, repairReviewPath, repairStationPath, workOrderDraftsPath } from "./factoryModules";
import { sections, type Section } from "./parameters/catalog";
import { messages } from "./i18n/messages";

export type Unit = {
  meter_type?:string; barcode:string; wo:string; model:string; serial:string; profile:string;
  actual:string; outcome:string; run_id:string; simulated_gate:boolean;
};
export type Overview = {
  units: Unit[]; registered:number; runs:number; passed:number; failed:number; refused:number;
};
export const formatCount = new Intl.NumberFormat("id-ID").format;
const commandErrors:Readonly<Record<string,string>>={
  "ROUTE_VERSION_CONFLICT":"Muat ulang revisi sebelum menyimpan.",
  "OBSERVATION_CANNOT_BE_COMPLETION_REQUIREMENT":"Langkah observasi tidak dapat diwajibkan.",
  "ROUTE_NEEDS_REQUIRED_STEP":"Rute perlu satu langkah wajib.",
  "DAILY_TARGET_EXCEEDS_WO":"Target harian melebihi sisa kuantitas WO.",
  "WORK_ORDER_CLOSED":"WO ini sudah ditutup.",
  "WORK_ORDER_ALREADY_ALLOCATED":"WO ini sudah dialokasikan.",
  "WORK_ORDER_NOT_DRAFT":"Hanya WO berstatus draf yang dapat dirilis.",
  "WORK_ORDER_ALLOCATION_INCOMPLETE":"Lengkapi alokasi barcode dan serial untuk seluruh target WO.",
  "WORK_ORDER_ATTRIBUTE_CATALOG_CHANGED":"Katalog atribut WO berubah. Muat ulang sebelum menyimpan.",
  "INVALID_WORK_ORDER_ATTRIBUTE":"Periksa definisi atau nilai atribut WO.",
  "INVALID_WORK_ORDER":"Periksa nomor WO, jumlah, mode, dan kuota material.",
  "INVALID_MATERIAL_REQUEST":"Periksa nomor MR, WO, tanggal dan jumlah permintaan.",
  "BARCODE_RANGE_EXHAUSTED":"Rentang barcode sudah habis.",
  "IDENTITY_SERIES_MODEL_MISMATCH":"Seri identitas tidak sesuai dengan model.",
  "MODEL_NOT_RELEASED":"Revisi model belum dirilis.",
  "RECORD_IN_USE":"Data terkunci atau sudah dipakai oleh proses lain.",
  "RECORD_CHANGED":"Data telah berubah. Muat ulang sebelum mencoba lagi.",
  "PRODUCT_MASTER_CHANGED":"Master produk berubah. Muat ulang sebelum menyimpan.",
  "INVALID_PRODUCT_VALUE":"Periksa nilai spesifikasi terhadap master keluarga produk.",
  "INVALID_PRODUCT_FIELD":"Periksa jenis isian dan daftar pilihan atribut.",
  "ROUTE_NOT_RELEASED_FOR_MODEL":"Rute belum dirilis untuk model ini.",
  "WORK_ORDER_BOM_REQUIRED":"WO memerlukan BOM yang dirilis.",
  "Local command actor is not configured":"Operator lokal belum dikonfigurasi.",
  "Local command actor is inactive or unknown":"Operator lokal tidak aktif atau belum terdaftar.",
  "Document or identifier already exists":"Nomor dokumen atau identitas sudah digunakan.",
  "REQUIRED_STEP_STATION_MISSING":"Lengkapi station aktif pada langkah wajib sebelum rilis.",
  "STEP_RECIPE_NOT_RELEASED":"Resep uji pada langkah rute belum dirilis.",
  "STEP_OPERATION_PROFILE_NOT_RELEASED":"Profil operasi station pada langkah rute belum dirilis.",
  "MODEL_NOT_FOUND":"Revisi model tidak ditemukan.",
  "MODEL_REQUIRES_DRAFT":"Hanya revisi model berstatus Draf yang dapat dirilis.",
  "BOM_VERSION_CONFLICT":"BOM atau revisi model berubah. Tinjau ulang sebelum merilis.",
  "BOM_WRITE_BUSY":"Status penulisan BOM belum dapat dipastikan. Coba lagi sebelum merilis.",
  "BOM_REQUIRED":"BOM wajib memiliki minimal satu material sebelum rilis.",
  "INVALID_ROUTE":"Periksa data rute atau langkah proses yang dikirim.",
  "INVALID_FUNCTION_PLAN":"Periksa nama, protokol, dan baris Function Plan.",
  "INVALID_FUNCTION_PLAN_COPY_PROVENANCE":"Salinan Function Plan harus menyimpan revisi dan protokol sumber yang lengkap.",
  "CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED":"Rilis rute memerlukan tinjauan ulang salinan Function Plan pada revisi terbaru (salinan lintas protokol tetap diblokir).",
  "FUNCTION_PLAN_COPY_SOURCE_UNVERIFIED":"Sumber atau revisi asal salinan Function Plan tidak dapat diverifikasi (atau salinan bertingkat). Rilis rute ditolak.",
  "FUNCTION_PLAN_COPY_ROWS_UNVERIFIED":"Isi, identitas, atau rujukan baris salinan Function Plan tidak cocok dengan revisi sumber yang disahkan. Hanya pengurutan salinan langsung yang dapat dirilis.",
  "FUNCTION_PLAN_COPY_REVIEW_MISMATCH":"Daftar langkah salinan yang ditinjau tidak sesuai dengan draf rute terbaru. Tutup, muat ulang, lalu tinjau ulang sebelum merilis.",
  "POINT_NOT_FOUND":"Titik uji tidak ditemukan pada resep ini.",
  "INVALID_EXPECTED":"Masukkan objek JSON yang valid.",
  "INVALID_RECORD_ACTION":"Tindakan tidak didukung untuk data ini.",
  "RECIPE_NEEDS_AT_LEAST_ONE_ITEM":"Resep uji memerlukan minimal satu item uji.",
  "FEATURE_ONLY_CANNOT_HAVE_TEST_POINTS":"Resep mode fitur saja tidak boleh memiliki titik ukur.",
  "INVALID_CHOICE_LIST":"Periksa nama dan nilai daftar pilihan.",
  "CHOICE_LIST_NOT_FOUND":"Daftar pilihan tidak ditemukan.",
  "CHOICE_LIST_IN_USE":"Daftar pilihan sedang dipakai oleh atribut produk.",
  "DUPLICATE_CHOICE_ITEM":"Nilai tersebut sudah ada di daftar pilihan.",
  "STATION_NOT_ACTIVE":"Station tidak aktif atau tidak ditemukan.",
  "STATION_PROFILE_INCOMPATIBLE":"Profil operasi tidak kompatibel dengan station terpilih.",
  "STATION_ALREADY_BOUND":"Station ini sudah terhubung pada langkah tersebut.",
  "STATION_NOT_BOUND":"Ikatan station pada langkah ini tidak ditemukan.",
  "INVALID_IDENTITY_SERIES":"Periksa kode, namespace serial, prefiks, dan rentang seri identitas.",
  "IDENTITY_NAMESPACE_UNAVAILABLE":"Namespace serial tidak tersedia atau tidak cocok dengan keluarga serial model.",
  "IDENTITY_BARCODE_RANGE_CONFLICT":"Rentang barcode bertabrakan dengan seri identitas yang sudah ada.",
  "SERIAL_NAMESPACE_RANGE_CONFLICT":"Rentang serial keluaran pada namespace bertabrakan dengan namespace lain.",
  "SERIAL_OUTPUT_ALREADY_RESERVED":"Nomor serial keluaran sudah digunakan.",
  "UNSUPPORTED_FLOW_CONTROL":"Flow Control di luar 0, 1, atau 2 tidak didukung MES. Data ini bersifat hanya baca.",
  "ROUTE_STEP_POSITION_CONFLICT":"Urutan langkah tersebut sudah dipakai oleh langkah lain. Muat ulang revisi lalu periksa urutan langkah.",
  "STEP_RECIPE_CONFLICT":"Revisi resep pada langkah ini berubah. Muat ulang revisi sebelum menyimpan.",
  "INVALID_TEST_ITEM":"Periksa kode unik (1–128 karakter) dan label (1–200 karakter) item uji.",
  "UNSUPPORTED_ITEM_COPY":"Hanya item pengukuran independen (tanpa induk dan tanpa perintah tertaut) yang dapat disalin.",
  "INVALID_ITEM_ORDER":"Daftar urutan item uji harus memuat seluruh item resep secara lengkap tanpa duplikat.",
  "ITEM_DEPENDENCY_ORDER":"Item turunan tidak dapat ditempatkan sebelum item induknya.",
  "ITEM_COMMAND_ORDER":"Urutan item uji bertentangan dengan urutan perintah yang tertaut pada item tersebut.",
  "POWER_CHECK_UNSUPPORTED":"Langkah ini tidak dikonfigurasi dengan function_software powerchecksoftware untuk daftar Power Check per WO.",
  "INVALID_POWER_CHECK":"Periksa RUNINDEX, nama kolom arsip uppercase, dan batas atas/bawah kanal aktif Power Check.",
  "POWER_CHECK_REVISION_CONFLICT":"Revisi daftar Power Check WO berubah di server. Muat ulang revisi terbaru sebelum menyimpan ulang.",
  "POWER_CHECK_WO_LOCKED":"Daftar Power Check hanya dapat ditulis saat WO berstatus Draft atau Released.",
  "REPLACEMENT_SELF_DECISION":"Pemohon tidak dapat menyetujui atau menolak permohonan penggantiannya sendiri. Diperlukan pemberi keputusan lain yang berizin.",
  "WO_NOT_ACTIVE":"WO harus berstatus Dirilis atau Dalam Produksi untuk mengajukan atau memutuskan penggantian meter.",
  "APPROVED_SCRAP_REQUIRED":"Penggantian hanya diizinkan untuk unit berstatus Scrapped dengan disposisi Scrap resmi yang telah disetujui.",
  "REPLACEMENT_ALREADY_REQUESTED":"Unit asal ini sudah memiliki permohonan penggantian yang menunggu keputusan atau telah disetujui.",
  "SERIAL_RANGE_EXHAUSTED":"Rentang serial resmi pada seri WO sudah habis. Tidak ada nomor pengganti yang diterbitkan.",
  "INVALID_REPLACEMENT":"Periksa unit asal, alasan, dan pilihan keputusan penggantian meter.",
  "ACCESS_DENIED":"Akses ditolak: izin atau cakupan site tidak mencukupi.",
  "INVALID_ACCESS_SETTINGS":"Periksa data akun, peran, rentang delegasi, dan alasan perubahan.",
  "ACCESS_RELATION_CYCLE":"Hubungan atasan tidak boleh melingkar atau menunjuk diri sendiri.",
  "INVALID_NOTIFICATION_RULE":"Periksa menu, sumber data, operator, nilai, satuan, penerima, dan alasan aturan notifikasi.",
  "SOURCE_SCOPE_REQUIRED":"Sumber data ini belum memiliki pemetaan site yang sah. Simpan sebagai draf terlebih dahulu sebelum mengaktifkan.",
  "SUMMARY_CHANGED":"Ringkasan WO atau bukti material berubah di server. Muat ulang ringkasan lalu tinjau ulang sebelum mengirim.",
  "REQUEST_EVIDENCE_CHANGED":"Bukti material atau keluaran aktual berubah sejak permohonan dibuat. Tolak permohonan lama dan buat permohonan baru atas fakta terkini.",
  "SHORT_CLOSE_BLOCKED":"Penutupan di bawah target masih tertahan kendala di server. Muat ulang ringkasan untuk melihat kendala terkini.",
  "REQUEST_PENDING":"Sudah ada permohonan penutupan yang menunggu keputusan pada WO ini. Muat ulang ringkasan.",
  "INVALID_SHORT_CLOSE":"Periksa referensi MR, alasan, versi, dan pilihan keputusan penutupan WO.",
  "WO_SHORT_CLOSED":"WO sudah ditutup di bawah target dan tidak menerima perubahan produksi lagi.",
};

export function commandErrorMessage(code:string){return Object.hasOwn(commandErrors,code)?commandErrors[code]:code;}

export class CommandError extends Error {
  constructor(message:string, readonly status:number, readonly code:string){
    super(message);
  }
}

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  let response:Response;
  try { response=await fetch("/api/v1/"+path,{cache:"no-store",...options}); }
  catch(error) {
    if(options?.signal?.aborted)throw error;
    throw new Error("Koneksi terputus. Coba lagi.");
  }
  if (!response.ok) {
    const detail=(await response.json().catch(()=>null))?.error;
    if(typeof detail==="string" && Object.hasOwn(commandErrors,detail))throw new CommandError(commandErrors[detail],response.status,detail);
    const code=typeof detail==="string"?detail:"";
    if(code && Object.hasOwn(messages,code))throw new CommandError(code,response.status,code);
    if(response.status===404 && (path==="database-status" || path.startsWith("dashboard?")))throw new CommandError("Layanan portal perlu diperbarui.",response.status,code);
    const failures:Record<number,string> = {
      400:"Periksa isian yang dikirim.",401:"Masuk untuk melanjutkan.",403:"Akses untuk tindakan ini belum tersedia.",
      404:"Data atau layanan yang diminta tidak ditemukan.",409:"Data berubah atau nomor sudah digunakan.",
      422:"Periksa isian yang dikirim.",503:"Layanan data sementara tidak tersedia.",
    };
    throw new CommandError(failures[response.status]??"Layanan belum dapat memenuhi permintaan.",response.status,code);
  }
  if(response.status===204)return undefined as T;
  return response.json().catch(()=>{throw new Error("Layanan belum dapat memenuhi permintaan.");});
}
export function traceUrl(barcode:string) { return "#trace?"+new URLSearchParams({barcode}); }
export function planningWoUrl(id="") { return "#"+workOrderDraftsPath+(id?"?"+new URLSearchParams({id}):""); }
export function releaseUrl(wo:string,barcode="") { return materialRouteUrl(materialReleasePath,{wo,barcode}); }
export function materialRouteUrl(path:string,{wo="",mr="",barcode=""}:{wo?:string;mr?:string;barcode?:string}) {
  const params=new URLSearchParams();
  if(wo)params.set("wo",wo);
  if(barcode)params.set("barcode",barcode);
  if(mr)params.set("mr",mr);
  return "#"+path+(params.size?"?"+params:"");
}
export function orderUrl(wo:string,barcode?:string,orderId?:string) {
  const query=new URLSearchParams({wo});
  if(barcode)query.set("barcode",barcode);if(orderId)query.set("id",orderId);
  return "#work-order/technics?"+query;
}
export function rawExampleUrl(path:string,filters:Record<string,string>={}) {
  return "#"+path+"?"+new URLSearchParams({...filters,demo:"raw"});
}
export function ngExampleUrl(path:string,barcode="") {
  const query=new URLSearchParams({demo:"ng"});
  if(barcode)query.set("barcode",barcode);
  return "#"+path+"?"+query;
}
export function readRoute() {
  const rawHash=window.location.hash.slice(1);
  const queryIdx=rawHash.indexOf("?");
  const hashPath=queryIdx>=0?rawHash.slice(0,queryIdx):rawHash;
  const query=queryIdx>=0?rawHash.slice(queryIdx+1):"";
  const legacyIqc=hashPath==="quality/inspection/incoming";
  const path=legacyIqc?receiptsPath:hashPath===finishedGoodsPath+"/layout"?finishedGoodsLayoutPath:
    hashPath==="production/execution/output"?productionOverviewPath:
    hashPath==="engineering/access" || hashPath==="engineering/access/roles"?accessPath:
    hashPath==="quality/reports/overview"?qualityOverviewPath:hashPath||homePath;
  const entry=findLocation(path);
  const screen=entry?.area?.path===path ? entry.area.startPage??path : path;
  const location=screen===path?entry:findLocation(screen);
  const orderTechnics=screen==="work-order/technics"||screen===engineeringOrderPath;
  const page = screen===homePath ? "home" : screen==="planning/work-orders/contoh" ? "planningExample" : screen==="planning/work-orders/create" ? "createOrder" : screen==="planning/work-orders/daily-mr" ? "dailyMr" : screen==="planning/work-orders/drafts" ? "workOrderDrafts" : screen==="planning/work-order-attributes" ? "workOrderAttributes" : screen==="engineering/models/product-master" ? "productMaster" : screen==="engineering/models/meter-types" ? "meterTypes" : location && (!location.page || location.page.actions) ? "directory" : screen==="report/process" ? "reportProcess" : screen==="product-model" ? "models" : screen==="product-model/technics" ? "modelRoute"
    : screen==="system/process" ? "process" : screen==="system/function" ? "function" : screen===ngPath ? "ng" : screen==="work-order" || screen==="work-order/baru" || orderTechnics ? "orders"
    : screen==="trace" ? "trace" : screen.split("/")[0]==="set-parameter" ? "parameters" : "overview";
  const segment=screen.split("/")[1];
  const section:Section=Object.hasOwn(sections,segment)?segment as Section:"alur";
  const search=new URLSearchParams(query);
  const stockTargetQuery={
    messages:search.getAll("message"),
    sites:search.getAll("site"),
    lots:search.getAll("lot"),
    siteIds:search.getAll("site_id"),
    lotCodes:search.getAll("lot_code"),
  };
  return {page,section,screen,tab:search.get("tab")||"",ownerDemo:search.get("demo")==="alur",ownerPhase:search.get("phase"),ngExample:[ngPath,repairReviewPath,repairStationPath].includes(screen)&&search.get("demo")==="ng",incomingQueue:screen===receiptsPath&&(legacyIqc||search.get("tab")==="iqc"),rawExample:location?.area?.path===rawMaterialPath&&search.get("demo")==="raw",typeCode:search.get("type")||"",mr:search.get("mr")||"",openFunction:search.get("tab")==="function",model:search.get("model")||"",routeId:search.get("plan")||"",revision:search.get("revision")||"",step:search.get("step")||"",draft:search.get("id")||"",request:search.get("request")||"",message:search.get("message")||"",site:search.get("site")||"",lot:search.get("lot")||"",stockTargetQuery,orderTechnics,wo:search.get("wo")||"",example:search.get("contoh")==="1",registering:screen==="work-order/baru",barcode:search.get("barcode")||""};
}
export function unitStatus(unit:Unit) {return unit.outcome || (unit.run_id?"Sedang diuji":"Menunggu scan");}
