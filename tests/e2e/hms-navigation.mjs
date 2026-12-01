import assert from "node:assert/strict";
import path from "node:path";
import {openSectionPage,sections,showPages} from "./section-navigation.mjs";

const coverage = [
  ["Planning","Rencana produksi",[["Jadwal & job produksi","Jadwal & job produksi"]]],
  ["Warehouse","Raw Material",[["Incoming & IQC","Kiriman masuk"],["Retur & Penggantian","Riwayat retur"],["Pemasok","Daftar pemasok"]]],
  ["Warehouse","Finished Goods",[["Produk dan serial","Produk dan serial"],["Packing list","Daftar packing list"],
    ["Produk SPKLU","Produk SPKLU"],["Spesifikasi Jimatek","Spesifikasi Jimatek"],["Pengiriman barang jadi","Antrean pengiriman"]]],
  ["Production","Material Lini",[["Stok lini produksi","Stok lini produksi"]]],
  ["Production","Stations",[["Laser Validation","Validasi serial laser"],["Repair Station","Antrean perbaikan"]]],
  ["Quality","Inspeksi",[["Barang Jadi (OQC)","Catat sampling OQC"],["Proses (PQC)","Daftar temuan PQC"],["UST Jimatek","Catat hasil UST"]]],
  ["Quality","NG & Perbaikan",[["Verifikasi perbaikan","Antrean kasus Quality"]]],
  ["Quality","Penelusuran",[["Hasil uji PIMS","Pencarian arsip PIMS"]]],
  ["Quality","Laporan Mutu",[["FPY & Pass Rate","FPY per lini dan shift"],["Laporan PPM","PPM per lini dan shift"]]],
];
export async function exerciseHmsNavigation(page, folder, pass) {
  const nav = page.getByRole("navigation", {name:"Modul utama"});
  const main = page.getByRole("main");
  async function openPage(module, area, label) {
    await nav.getByRole("link", {name:module, exact:true}).click();
    await openSectionPage(page,module,area,label);
    await main.getByRole("heading", {level:1, name:label, exact:true}).waitFor();
  }
  await page.setViewportSize({width:1440, height:900});
  assert.equal(await nav.getByRole("link", {name:"Inventory", exact:true}).count(), 0);
  for(const [module,overview] of Object.entries({Planning:"Ringkasan Planning",Warehouse:"Ringkasan Warehouse",Production:"Production Output",Quality:/^(Hasil pengujian|Kasus perbaikan per status)$/,Engineering:"Ringkasan Engineering",Reports:"Capaian produksi per WO","Manajemen Akun":"Daftar akses aplikasi"})) {
    await nav.getByRole("link",{name:module,exact:true}).click();
    await main.getByRole("heading",{name:overview,exact:true}).waitFor();
    await main.locator(".factory-hero h1").waitFor();
    await main.getByRole("table").first().waitFor();
    await main.locator(".workspace-comparison figure, .workspace-breakdown").first().waitFor();
  }
  await main.getByRole("combobox",{name:"Aplikasi",exact:true}).selectOption("Android");
  assert.equal(await main.locator("tbody tr").count(),1);
  await main.getByRole("link",{name:"Nisa Kurnia",exact:true}).click();
  await main.getByRole("heading",{name:"Akses Android",level:1,exact:true}).waitFor();
  assert.ok(new URL(page.url()).hash.includes("account=EMP-0285"));
  await main.getByRole("link",{name:"Lihat semua akses",exact:true}).click();
  assert.ok(!new URL(page.url()).hash.includes("account="));
  pass("Tujuh modul membuka tabel operasional dan akses akun mempertahankan identitas");
  await nav.getByRole("link",{name:"Quality",exact:true}).click();
  const qualityAreas=sections(page,"Quality");
  await qualityAreas.getByRole("button",{name:"Laporan Mutu",exact:true}).waitFor();
  assert.deepEqual(await qualityAreas.getByRole("button").allTextContents(),["Inspeksi","NG & Perbaikan","Penelusuran","Laporan Mutu"]);
  assert.equal(await main.locator('a[href*="hexingsystem.my.id"]').count(),0);
  for (const [module, area, pages] of coverage) {
    for (const [label, heading] of pages) {
      await openPage(module, area, label);
      await main.getByRole("heading",{name:heading,level:heading==="Riwayat retur"?3:2,exact:true}).waitFor();
      assert.equal(await main.locator('a[href*="hexingsystem.my.id"]').count(),0);
    }
  }
  await openPage("Production","Pelaksanaan","Terima Material (MR)");
  await main.getByRole("link",{name:"Pemetaan barcode ke MR",exact:true}).click();
  await main.getByRole("heading",{name:"Barcode dan serial teralokasi",exact:true}).waitFor();
  await openPage("Warehouse","Finished Goods","Packing list");
  await main.getByRole("table").first().waitFor();
  await openPage("Quality","NG & Perbaikan","Unit NG");
  const qlink=name=>main.getByRole("link",{name,exact:true});
  const qbutton=name=>main.getByRole("button",{name,exact:true});
  const qfield=name=>main.getByRole("textbox",{name,exact:true});
  await qlink("Contoh alur NG & Perbaikan").click();
  await qlink("MES-QC-DEMO-001").click();
  assert.equal(await qbutton("Catat hasil retest contoh").count(),0);
  await qlink("Buka Repair Station contoh").click();
  await qbutton("Mulai perbaikan contoh").click();
  await qfield("Temuan dan tindakan perbaikan").fill("Sambungan modul diperbaiki");
  await qbutton("Ajukan verifikasi Quality").click();
  await qlink("Buka verifikasi Quality contoh").click();
  await qfield("Alasan keputusan").fill("Temuan dan tindakan sudah dicek");
  await qbutton("Catat keputusan Quality").click();
  await qfield("Bukti atau catatan retest").fill("Pemeriksaan komunikasi lulus");
  await qbutton("Catat hasil retest contoh").click();
  await main.getByText("Retest PASS",{exact:true}).waitFor();
  await page.reload();
  await main.getByText("Uji pertama NG · Hold",{exact:true}).waitFor();
  await qlink("Kembali ke antrean contoh").click();
  await qlink("MES-QC-DEMO-002").waitFor();
  assert.equal(await qlink("MES-QC-DEMO-001").count(),0);
  await main.getByRole("combobox",{name:"Status kasus",exact:true}).selectOption("closed");
  await qlink("MES-QC-DEMO-001").waitFor();
  pass("NG dan retest menyimpan riwayat awal serta memisahkan antrean terbuka dan ditutup");
  await openPage("Quality","Penelusuran","Telusuri unit");
  pass("Halaman MES tersedia sesuai inspeksi, NG, penelusuran dan laporan");

  await openPage("Quality", "Inspeksi", "Proses (PQC)");
  const inspectionPages=await showPages(page,"Quality","Inspeksi");
  assert.deepEqual(await inspectionPages.getByRole("link").allTextContents(),["Proses (PQC)","Barang Jadi (OQC)","UST Jimatek"]);
  await openPage("Warehouse","Raw Material","Incoming & IQC");
  await main.getByRole("link",{name:"Antrean IQC",exact:true}).click();
  await main.getByRole("heading",{name:"Antrean IQC",exact:true}).waitFor();
  assert.match(page.url(),/warehouse\/raw-material\/receipts\?tab=iqc$/);
  await page.goto(new URL("#quality/inspection/incoming",page.url()).href);
  await main.getByRole("heading",{name:"Antrean IQC",exact:true}).waitFor();
  await main.getByRole("link",{name:"Semua kiriman",exact:true}).click();
  await main.getByRole("heading",{name:"Kiriman masuk",exact:true}).waitFor();
  const receivingSteps = main.getByRole("region",{name:"Tahapan penerimaan",exact:true}).getByRole("list");
  await receivingSteps.waitFor();
  const codesByStep = await receivingSteps.getByRole("listitem").evaluateAll(items =>
    items.map(item => Array.from(item.querySelectorAll("code"), code => code.textContent)));
  assert.deepEqual(codesByStep, [["DRAFT"],["QTY_CHECKED"],["COMPLETED"]]);
  await main.getByText(/jumlah diterima menambah stok on-hand/i).waitFor();
  await page.screenshot({path:path.join(folder,"incoming-iqc.png"), fullPage:true});
  await page.setViewportSize({width:375,height:812});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), true);
  await main.getByRole("link", {name:"Lihat stok material", exact:true}).click();
  await main.getByRole("link", {name:"Material Release", exact:true}).click();
  await main.getByRole("heading", {name:"Material Release", level:1, exact:true}).waitFor();
  assert.equal(await main.locator('a[href$="/warehouse/work-orders"], a[href="#work-order"]').count(), 0);
  const rawPages=await showPages(page,"Warehouse","Raw Material");
  assert.deepEqual(await rawPages.getByRole("link").allTextContents(),
    ["Incoming & IQC","Stok & BOM","Material Release","Retur & Penggantian","Mutasi Stok","Pemasok"]);
  const warehouseAreas=sections(page,"Warehouse");
  assert.deepEqual(await warehouseAreas.getByRole("button").allTextContents(),["Raw Material","Finished Goods","Denah Gudang"]);
  const fgPages=await showPages(page,"Warehouse","Finished Goods");
  assert.equal(await rawPages.count(),0);
  assert.deepEqual(await fgPages.getByRole("link").allTextContents(),
    ["Produk dan serial","Packing list","Pengiriman barang jadi","Produk SPKLU","Spesifikasi Jimatek"]);
  await openPage("Warehouse", "Denah Gudang", "Denah Raw Material");
  await main.getByRole("link",{name:"Stok & BOM",exact:true}).waitFor();
  await main.getByRole("link",{name:"Material Release",exact:true}).waitFor();
  const layoutMenu=await showPages(page,"Warehouse","Denah Gudang");
  await layoutMenu.getByRole("link",{name:"Denah Finished Goods",exact:true}).click();
  await main.getByRole("heading",{level:1,name:"Denah Finished Goods",exact:true}).waitFor();
  await main.getByRole("link",{name:"Penempatan barang jadi",exact:true}).waitFor();
  await main.getByRole("link",{name:"Packing list",exact:true}).waitFor();
  pass("Denah Gudang menjadi area Warehouse dengan halaman Raw Material dan Finished Goods yang terpisah");
  await openPage("Planning", "Work Orders", "Daftar WO");
  assert.equal(await main.locator('a[href$="/warehouse/work-orders"]').count(), 0);
  pass("IQC dan gudang membuka daftar penerimaan yang sama, lalu stok mengarah ke Material Release pada ponsel");

  await openPage("Production","Material Lini","Stok lini produksi");
  await main.getByRole("link",{name:"Retur & Penggantian",exact:true}).click();
  await main.getByRole("heading",{name:"Retur & Penggantian",exact:true}).waitFor();
  await main.getByRole("link",{name:"Stok lini produksi",exact:true}).click();
  await main.getByRole("heading",{name:"Stok lini produksi",level:1,exact:true}).waitFor();
  await openPage("Quality","Inspeksi","Barang Jadi (OQC)");
  await main.getByRole("link",{name:"Packing list",exact:true}).click();
  await main.getByRole("link",{name:"Pengiriman barang jadi",exact:true}).click();
  await main.getByRole("heading",{name:"Pengiriman barang jadi",exact:true}).waitFor();
  pass("Permintaan pengganti terhubung ke gudang serta OQC ke packing list dan data pengiriman");

  await openPage("Warehouse", "Finished Goods", "Produk dan serial");
  await main.getByRole("heading", {name:"Produk dan serial",level:2,exact:true}).waitFor();
  await openPage("Warehouse", "Finished Goods", "Packing list");
  await main.getByRole("heading", {name:"Daftar packing list",exact:true}).waitFor();
  assert.equal(await main.getByRole("navigation",{name:"Jenis packing list",exact:true}).count(),0);
  await main.getByRole("combobox",{name:"Status kirim",exact:true}).selectOption("held");
  assert.equal(await main.locator("tbody tr").count(), 2);
  await main.getByRole("link",{name:"PL-DEMO-02",exact:true}).click();
  await main.getByText("SN-DEMO-0201",{exact:true}).waitFor();
  await main.getByRole("link",{name:"Buka referensi UST",exact:true}).click();
  await main.getByRole("heading",{name:"Referensi UST PL-DEMO-02",exact:true}).waitFor();
  await main.getByText("SN-DEMO-0201",{exact:true}).waitFor();
  await main.getByRole("link",{name:"Kembali ke PL-DEMO-02",exact:true}).click();
  await main.getByRole("link",{name:"Tinjau kesiapan kirim",exact:true}).click();
  await main.getByText("OQC belum selesai.",{exact:true}).waitFor();
  await main.getByRole("link",{name:"Kembali ke PL-DEMO-02",exact:true}).click();
  await main.getByRole("link",{name:"PL-DEMO-03",exact:true}).click();
  await main.getByRole("link",{name:"Tinjau kesiapan kirim",exact:true}).click();
  await main.getByText("OQC tidak lulus. Quality perlu menindaklanjuti hasil inspeksi.",{exact:true}).waitFor();
  await main.getByRole("link",{name:"Kembali ke PL-DEMO-03",exact:true}).click();
  await main.getByRole("link",{name:"PL-DEMO-01",exact:true}).click();
  await main.getByRole("link",{name:"Tinjau kesiapan kirim",exact:true}).click();
  const readiness = main.locator("section").filter({has:page.getByRole("heading",{
    name:"Kesiapan kirim PL-DEMO-01",level:2,exact:true})});
  await readiness.getByText("Siap kirim",{exact:true}).waitFor();
  await readiness.getByText("Belum tersedia",{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), true);
  await page.screenshot({path:path.join(folder,"finished-goods-packing-list.png"),fullPage:true});
  pass("Packing list memberi referensi serial yang sama ke UST dan menunjukkan status OQC pada kesiapan kirim");

  await openPage("Warehouse", "Finished Goods", "Spesifikasi Jimatek");
  await main.getByRole("link",{name:"Buat packing list Jimatek",exact:true}).click();
  await main.getByRole("button",{name:"Susun packing list",exact:true}).click();
  await main.getByRole("heading",{name:"Pratinjau 10.000 meter",exact:true}).waitFor();
  assert.equal(await main.locator(".fg-picks tbody tr").count(),25);
  await main.getByRole("button",{name:"Simpan dokumen contoh",exact:true}).click();
  await main.getByRole("heading",{name:"PL-JIM-DEMO-0001",exact:true}).waitFor();
  await main.getByRole("link",{name:"Buka referensi UST",exact:true}).click();
  await main.getByRole("heading",{name:"Referensi UST PL-JIM-DEMO-0001",exact:true}).waitFor();
  await page.reload();
  await main.getByText("10.000 meter",{exact:true}).waitFor();
  await openPage("Warehouse", "Finished Goods", "Produk dan serial");
  await main.getByRole("link",{name:"Penempatan barang jadi",exact:true}).click();
  await main.getByRole("combobox",{name:"Lokasi simpan",exact:true}).selectOption("FG-B-02");
  await main.getByRole("button",{name:"Simpan penempatan",exact:true}).click();
  await main.getByText("PAL-JIM-027 ditempatkan di FG-B-02 dan tersedia untuk alokasi.",{exact:true}).waitFor();
  await main.getByRole("link",{name:"Buat packing list otomatis",exact:true}).click();
  await main.getByText("800 unit",{exact:true}).waitFor();
  await main.getByRole("button",{name:"Susun packing list",exact:true}).click();
  await main.getByText("Stok siap alokasi 800 unit. Kurang 9.200 unit.",{exact:true}).waitFor();
  pass("Packing list otomatis mengalokasikan 10.000 meter dan mengikutsertakan pallet setelah penempatan");

  await nav.getByRole("link",{name:"Production",exact:true}).click();
  assert.deepEqual(await sections(page,"Production").getByRole("button").allTextContents(),
    ["Pelaksanaan","Material Lini","Stations"]);
  await main.getByRole("heading",{name:"Production Output",exact:true}).waitFor();
  await main.getByRole("combobox",{name:"Area produksi",exact:true}).selectOption("WS");
  await main.getByRole("combobox",{name:"Shift",exact:true}).selectOption("2");
  await main.getByRole("cell",{name:"Lebih 40",exact:true}).waitFor();
  pass("Production memiliki tiga bagian dan filter Production Output di overview");

  await openPage("Production", "Material Lini", "Kehilangan & Penggantian");
  await main.getByRole("spinbutton",{name:"Jumlah terdampak (pcs)",exact:true}).fill("2");
  await main.getByRole("textbox",{name:"Alasan dan bukti",exact:true}).fill("Selisih hasil hitung fisik lini");
  await main.getByRole("checkbox",{name:"Perlu material pengganti",exact:true}).check();
  await main.getByRole("button",{name:"Tinjau laporan",exact:true}).click();
  await main.getByText(/Usulan pengganti 2 pcs/).waitFor();

  await openPage("Production", "Stations", "Alur Produksi & AutoLine");
  const press = name => main.getByRole("button",{name,exact:true}).click();
  const heading = name => main.getByRole("heading",{name,exact:true}).waitFor();
  const unit = main.getByRole("combobox",{name:"Unit contoh",exact:true});
  await heading("WVT Unit");
  assert.equal(await main.locator("tbody tr").count(),11);
  await press("PRC-09 Functional Unit");
  assert.equal(await main.getByRole("button",{name:"Simulasikan trigger PLC",exact:true}).count(),0);
  await press("PRC-08 WVT Unit");
  await press("Simulasikan trigger PLC");
  await press("Catat hasil contoh");
  await heading("Functional Unit");
  await press("Simulasikan trigger PLC");
  await main.getByRole("combobox",{name:"Hasil contoh",exact:true}).selectOption("NG");
  await press("Catat hasil contoh");
  await main.getByRole("link",{name:"Buka Repair Station",exact:true}).waitFor();
  await press("PRC-10 Calibration Unit");
  assert.equal(await main.getByRole("button",{name:"Simulasikan trigger PLC",exact:true}).count(),0);
  await unit.selectOption("0");
  await heading("PCBA Inspection");
  await press("Mulai proses manual");
  await press("Catat hasil contoh");
  await heading("Bottom Case Installation");
  await unit.selectOption("2");
  await heading("Final Visual Inspection");
  await press("Mulai proses manual");
  await press("Catat hasil contoh");
  await heading("Packing Software Operator");
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await main.getByRole("link",{name:"Buka Packing list",exact:true}).click();
  await heading("Daftar packing list");
  pass("AutoLine menguji urutan station, PLC, NG tertahan, mulai manual dan handoff Packing");
}

