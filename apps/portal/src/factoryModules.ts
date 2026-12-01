export type Action = { label:string; href:string };
export type FactoryPage = { label:string; path:string; description:string; actions?:Action[] };
export type Area = { label:string; path:string; startPage?:string; pages:FactoryPage[] };
export type FactoryModule = { label:string; path:string; areas:Area[] };
export const homePath="beranda";
const homeModule:FactoryModule={label:"Kontrol produksi",path:homePath,areas:[]};

const local=(label:string,path:string):Action=>({label,href:"#"+path});

export const rawMaterialPath="warehouse/raw-material";
export const receiptsPath=rawMaterialPath+"/receipts";
export const qualityOverviewPath="quality";
const qualityInspectionPath=qualityOverviewPath+"/inspection";
const processQualityPath=qualityInspectionPath+"/pqc";
export const qualityRepairPath=qualityOverviewPath+"/repair";
export const ngPath=qualityOverviewPath+"/ng";
const qualityTracePath=qualityOverviewPath+"/traceability";
const qualityReportsPath=qualityOverviewPath+"/reports";
export const accountWebPath="accounts/web/manage";
export const accountDesktopPath="accounts/desktop/operators";
export const accountAndroidPath="accounts/android/access";
export const accessPath="accounts/permissions/roles";
export const productionReportPath="reports/production/wo";
export const activityLogPath="reports/activity/log";
export const releaseConfigPath="engineering/parameters/release";
export const engineeringOrderPath="engineering/work-orders/technics";
export const productionReceiptPath="production/execution/barcode-sync";
export const productionStartPath="production/execution/start";
export const productionOverviewPath="production";
export const productionStockPath="production/execution/line-stock";
export const lineLossPath="production/material-line/loss";
export const autoLinePath="production/stations/autoline";
export const laserStationPath="production/stations/laser";
export const testStationPath="production/stations/test";
export const repairStationPath="production/stations/repair";
export const repairReviewPath="quality/inspection/repair-review";
export const finishedGoodsPath="warehouse/finished-goods";
export const finishedProductsPath=finishedGoodsPath+"/products";
export const packingListPath=finishedGoodsPath+"/packing-lists";
export const packingListCreatePath=packingListPath+"?buat=1";
export const deliveriesPath=finishedGoodsPath+"/deliveries";
export const oqcPath="quality/inspection/oqc";
export const ustQualityPath="quality/inspection/ust-jimatek";
export const materialReleasePath=rawMaterialPath+"/material-release";
export const workOrderDraftsPath="planning/work-orders/drafts";
export const workOrderAttributesPath="planning/work-order-attributes";
const warehouseLayoutPath="warehouse/layout";
const rawLayoutPath=warehouseLayoutPath+"/raw-material";
export const finishedGoodsLayoutPath=warehouseLayoutPath+"/finished-goods";

export const modules:FactoryModule[]=[
  {label:"Planning",path:"planning",areas:[
    {label:"Work Orders",path:"planning/work-orders",startPage:"work-order",pages:[
      {label:"Daftar WO",path:"work-order",description:"Cari order dan model meter, lalu lanjutkan ke rute atau material release."},
      {label:"Buat WO",path:"planning/work-orders/create",description:"Pilih tipe meter dan alokasikan barcode serta serial untuk seluruh target WO."},
      {label:"MR Harian",path:"planning/work-orders/daily-mr",description:"Ajukan raw material untuk target produksi harian dari WO yang sudah dibuat."},
      {label:"Rute per WO",path:"work-order/technics",description:"Telusuri revisi rute, prosedur, dan parameter untuk satu order."}]},
    {label:"Rencana produksi",path:"planning/schedule",startPage:"planning/schedule/jobs",pages:[
      {label:"Jadwal & job produksi",path:"planning/schedule/jobs",description:"Tinjau rencana pekerjaan dan alokasinya ke bagian produksi.",actions:[local("Daftar WO","work-order"),local("Production Output",productionOverviewPath)]}]},
    {label:"Draf & Atribut WO",path:"planning/work-order-setup",startPage:workOrderDraftsPath,pages:[
      {label:"Draf WO",path:workOrderDraftsPath,description:"Susun dan buka ulang draf WO dengan atribut PIMS serta definisi versi dokumen."},
      {label:"Konfigurasi Atribut WO",path:workOrderAttributesPath,description:"Atur isian tambahan form WO melalui katalog berversi tanpa mengubah Master Data Produk."}]},
  ]},
  {label:"Warehouse",path:"warehouse",areas:[
    {label:"Raw Material",path:rawMaterialPath,startPage:receiptsPath,pages:[
      {label:"Incoming & IQC",path:receiptsPath,description:"Catat surat jalan, periksa jumlah fisik, lalu bukukan hasil IQC.",actions:[
        local("Lihat stok material","warehouse/raw-material/stock")]},
      {label:"Stok & BOM",path:"warehouse/raw-material/stock",description:"Lihat saldo gudang dan daftar komponen per tipe meter.",actions:[
        local("Mutasi Stok","warehouse/raw-material/movements"),local("Material Release",materialReleasePath)]},
      {label:"Material Release",path:materialReleasePath,description:"Setujui permintaan material harian dan catat jumlah yang keluar dari gudang.",actions:[
        local("Serah terima ke produksi",productionReceiptPath)]},
      {label:"Retur & Penggantian",path:"warehouse/raw-material/replacements",description:"Terima retur dari produksi dan tindak lanjuti permintaan pengganti.",actions:[
        local("Stok lini produksi",productionStockPath)]},
      {label:"Mutasi Stok",path:"warehouse/raw-material/movements",description:"Telusuri perubahan saldo dari IQC, pengeluaran MR, dan penerimaan produksi.",actions:[]},
      {label:"Pemasok",path:"warehouse/raw-material/suppliers",description:"Periksa pemasok dan material yang dipasok untuk penerimaan.",actions:[
        local("Incoming & IQC",receiptsPath)]}]},
    {label:"Finished Goods",path:finishedGoodsPath,startPage:finishedProductsPath,pages:[
      {label:"Produk dan serial",path:finishedProductsPath,description:"Temukan produk jadi berdasarkan nomor seri.",actions:[local("Telusuri hasil uji unit","trace")]},
      {label:"Packing list",path:packingListPath,description:"Telusuri pallet, box, serial, dan referensi untuk Quality.",actions:[local("Sampling barang jadi",oqcPath),local("Pengiriman barang jadi",deliveriesPath)]},
      {label:"Pengiriman barang jadi",path:deliveriesPath,description:"Periksa data pengiriman dan telusuri dokumen packing barang jadi.",actions:[
        local("Packing list",packingListPath)]},
      {label:"Produk SPKLU",path:"warehouse/finished-goods/spklu",description:"Telusuri unit SPKLU, work order, dan packing list terkait.",actions:[
        ]},
      {label:"Spesifikasi Jimatek",path:"warehouse/finished-goods/jimatek",description:"Buka spesifikasi produk Jimatek yang dipakai dalam pemeriksaan.",actions:[
        local("Buat packing list Jimatek",packingListCreatePath),local("UST Jimatek",ustQualityPath)]}]},
    {label:"Denah Gudang",path:warehouseLayoutPath,startPage:rawLayoutPath,pages:[
      {label:"Denah Raw Material",path:rawLayoutPath,description:"Rencana lokasi incoming, karantina IQC, rak bahan baku, dan titik serah terima Material Release.",actions:[
        local("Incoming & IQC",receiptsPath),local("Stok & BOM",rawMaterialPath+"/stock"),local("Material Release",materialReleasePath)]},
      {label:"Denah Finished Goods",path:finishedGoodsLayoutPath,description:"Rencana lokasi staging, rak barang jadi, area Hold, dan jalur pengambilan pallet.",actions:[
        local("Penempatan barang jadi",finishedProductsPath+"?penempatan=1"),local("Packing list",packingListPath)]}]},
  ]},
  {label:"Production",path:"production",areas:[
    {label:"Pelaksanaan",path:"production/execution",startPage:productionReceiptPath,pages:[
      {label:"Terima Material (MR)",path:productionReceiptPath,description:"Cocokkan jumlah fisik dengan pengeluaran gudang per MR. Tinjau selisih di dokumen penerimaan.",actions:[
        local("Material Release",materialReleasePath),local("Verifikasi unit","work-order/baru")]},
      {label:"Mulai Produksi",path:productionStartPath,description:"Tinjau kesiapan WO, penerimaan material, dan identitas unit sebelum masuk station.",actions:[]},
      {label:"Verifikasi unit",path:"work-order/baru",description:"Periksa barcode, serial, dan WO dari alokasi Planning."}]},
    {label:"Material Lini",path:"production/material-line",startPage:productionStockPath,pages:[
      {label:"Stok lini produksi",path:productionStockPath,description:"Periksa material yang telah diterima, pemakaian, dan sisa per lini.",actions:[
        local("Retur & Penggantian","warehouse/raw-material/replacements")]},
      {label:"Kehilangan & Penggantian",path:lineLossPath,description:"Tinjau loss, material rusak, atau scrap setelah serah terima. Kaitkan pengganti dengan kejadian asal.",actions:[]}]},
    {label:"Stations",path:"production/stations",startPage:autoLinePath,pages:[
      {label:"Alur Produksi & AutoLine",path:autoLinePath,description:"Lihat urutan perakitan dan coba station manual serta AutoLine dari barcode contoh.",actions:[]},
      {label:"Laser Validation",path:laserStationPath,description:"Validasi serial terhadap WO dan job sebelum engraving. Tinjau impor serial serta daftar mesin.",actions:[
        ]},
      {label:"Test Station",path:testStationPath,description:"Periksa rute dan parameter sebelum pengujian. Lihat hasil station melalui barcode.",actions:[
        local("Rute per WO","work-order/technics"),local("Resep dan titik uji","set-parameter/resep"),local("Telusuri unit","trace")]},
      {label:"Repair Station",path:repairStationPath,description:"Perbaiki unit NG, catat tindakan dan komponen yang diganti, lalu ajukan verifikasi QC dan retest.",actions:[
        local("Lihat unit NG",ngPath),local("Verifikasi perbaikan","quality/inspection/repair-review"),local("Kejadian komponen",lineLossPath)]}]},
  ]},
  {label:"Quality",path:qualityOverviewPath,areas:[
    {label:"Inspeksi",path:qualityInspectionPath,startPage:processQualityPath,pages:[
      {label:"Proses (PQC)",path:processQualityPath,description:"Catat temuan cacat selama proses produksi dan telusuri unit yang memerlukan perbaikan.",actions:[
        local("Repair Station",repairStationPath)]},
      {label:"Barang Jadi (OQC)",path:oqcPath,description:"Buka sesi sampling barang jadi dan periksa packing list terkait.",actions:[
        local("Packing list",packingListPath)]},
      {label:"UST Jimatek",path:ustQualityPath,description:"Siapkan dokumen uji Jimatek dari sampel dan data hasil ukur.",actions:[
        local("Spesifikasi Jimatek","warehouse/finished-goods/jimatek"),local("Daftar packing list",packingListPath)]}]},
    {label:"NG & Perbaikan",path:qualityRepairPath,startPage:ngPath,pages:[
      {label:"Unit NG",path:ngPath,description:"Temukan barcode yang gagal uji dan buka WO asal."},
      {label:"Verifikasi perbaikan",path:repairReviewPath,description:"Tinjau tindakan Repair Station dan putuskan apakah unit perlu retest atau tetap Hold.",actions:[
        local("Repair Station",repairStationPath)]}]},
    {label:"Penelusuran",path:qualityTracePath,startPage:"trace",pages:[
      {label:"Telusuri unit",path:"trace",description:"Cari identitas, WO, dan hasil uji berdasarkan barcode."},
      {label:"Hasil uji PIMS",path:"quality/inspection/pims",description:"Cari hasil historis PIMS per unit atau gunakan pencarian batch.",actions:[
        local("Telusuri unit MES","trace")]}]},
    {label:"Laporan Mutu",path:qualityReportsPath,startPage:"quality/reports/fpy",pages:[
      {label:"FPY & Pass Rate",path:"quality/reports/fpy",description:"Tinjau kelulusan pada pengujian pertama dan tingkat kelulusan produksi.",actions:[]},
      {label:"Laporan PPM",path:"quality/reports/ppm",description:"Periksa jumlah cacat per sejuta unit dan rincian perbaikan dari laporan.",actions:[]}]},
  ]},
  {label:"Engineering",path:"engineering",areas:[
    {label:"Rute model & proses",path:"engineering/routes",startPage:"product-model",pages:[
      {label:"Rute per model",path:"product-model",description:"Lihat Technical Process Plan dan rute yang terikat ke model meter."},
      {label:"Rute & kontrol",path:"set-parameter/alur",description:"Susun urutan langkah, Control 0/1/2, dan Function Plan pada revisi rute."}]},
    {label:"Rute per WO",path:"engineering/work-orders",startPage:engineeringOrderPath,pages:[
      {label:"Rute per WO",path:engineeringOrderPath,description:"Telusuri revisi rute, prosedur, dan parameter untuk satu order."}]},
    {label:"Konfigurasi Uji",path:"engineering/parameters",startPage:"set-parameter/resep",pages:[
      {label:"Resep & titik uji",path:"set-parameter/resep",description:"Atur jenis uji, parameter ukur, dan batas penerimaan."},
      {label:"Station & bench",path:"set-parameter/station",description:"Atur bench, komunikasi perangkat, dan mode operasi station."},
      {label:"Rilis konfigurasi",path:releaseConfigPath,description:"Tinjau revisi rute dan resep untuk model yang sama.",actions:[]}]},
    {label:"Master Data",path:"engineering/models",startPage:"engineering/models/meter-types",pages:[
      {label:"Master Data Produk",path:"engineering/models/product-master",description:"Atur keluarga produk, atribut spesifikasi, dan pilihan form."},
      {label:"Model produk",path:"engineering/models/meter-types",description:"Kelola spesifikasi dan revisi model per keluarga produk."},
      {label:"Katalog proses",path:"system/process",description:"Cari kode proses dan langkah terkait pada rute model."},
      {label:"Katalog fungsi uji",path:"system/function",description:"Temukan Function Plan dan perangkat lunak yang dipakai suatu proses."}]},
  ]},
  {label:"Reports",path:"reports",areas:[
    {label:"Laporan produksi",path:"reports/production",startPage:productionReportPath,pages:[
      {label:"Target vs Realisasi",path:productionReportPath,description:"Bandingkan target dan meter selesai per WO, tanggal target, dan model.",actions:[]},
      {label:"Ringkasan",path:"ringkasan",description:"Pantau jumlah unit, hasil uji, dan pemindaian yang ditolak."},
      {label:"Hasil per WO",path:"report/process",description:"Tinjau ringkasan uji STATUS_READY per WO pada 100 unit terakhir."}]},
    {label:"Log aktivitas",path:"reports/activity",startPage:activityLogPath,pages:[
      {label:"Log aktivitas",path:activityLogPath,description:"Telusuri aktivitas, aktor, aplikasi, dan objek yang terkait.",actions:[]}]},
  ]},
  {label:"Manajemen Akun",path:"accounts",areas:[
    {label:"Akun Web",path:"accounts/web",startPage:accountWebPath,pages:[
      {label:"Akun Web",path:accountWebPath,description:"Tautkan karyawan HRIS atau buat akun Web manual.",actions:[]}]},
    {label:"Operator Desktop",path:"accounts/desktop",startPage:accountDesktopPath,pages:[
      {label:"Operator Desktop",path:accountDesktopPath,description:"Atur operator yang boleh menggunakan station tertentu.",actions:[]}]},
    {label:"Akses Android",path:"accounts/android",startPage:accountAndroidPath,pages:[
      {label:"Akses Android",path:accountAndroidPath,description:"Atur akses mobile berdasarkan peran dan site.",actions:[]}]},
    {label:"Peran & Izin",path:"accounts/permissions",startPage:accessPath,pages:[
      {label:"Peran & Izin",path:accessPath,description:"Tinjau tindakan per peran dan simulasi akses.",actions:[]}]},
  ]},
];

export function findLocation(screen:string) {
  if(screen===homePath)return {module:homeModule};
  for(const module of modules) {
    if(module.path===screen)return {module};
    for(const area of module.areas) {
      if(area.path===screen)return {module,area};
      const page=area.pages.find(p=>p.path===screen);
      if(page)return {module,area,page};
    }
  }
}

