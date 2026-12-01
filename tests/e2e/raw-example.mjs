import assert from "node:assert/strict";
import path from "node:path";
import {openSectionPage} from "./section-navigation.mjs";

export async function exerciseRawExample(page, folder, pass) {
  const writes = [];
  const trackWrite = request => {
    if (request.url().includes("/api/v1/") && !["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      writes.push(request.method() + " " + request.url());
    }
  };
  const link = name => page.getByRole("link", { name, exact: true });
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const field = name => page.getByLabel(name, { exact: true });
  const choose = (name, value) => page.getByRole("combobox", { name, exact: true }).selectOption(value);
  const text = (value, exact = true) => page.getByText(value, { exact }).waitFor();
  const rows = () => page.locator("tbody tr").evaluateAll(items =>
    items.map(row => Array.from(row.cells, cell => cell.textContent)));
  const visit = name => openSectionPage(page,"Warehouse","Raw Material",name);

  page.on("request", trackWrite);
  try {
    await page.getByRole("navigation", { name: "Modul utama", exact: true }).getByRole("link", { name: "Warehouse", exact: true }).click();
    await link("Contoh alur bahan baku").click();
    await text("Data dummy");
    await click("Simpan cek fisik per lot");
    await field("Alasan IQC PCB-2402").fill("Label lot perlu verifikasi");
    await click("Selesaikan IQC per lot");
    await text("IQC selesai");
    await link("Lihat saldo per lot").click();
    await text("QC-HOLD");
    assert.deepEqual((await rows()).map(row => row.slice(1)), [
      ["PCB-2401", "RM-A-01", "100", "0", "100", "0", "0", "0"],
      ["PCB-2402", "QC-HOLD", "0", "0", "0", "20", "0", "0"],
    ]);
    pass("Raw Material memisahkan saldo dua lot pada satu surat jalan");

    await visit("Material Release");
    await click("Setujui MR contoh");
    const options = page.getByRole("combobox", { name: "Lot tersedia untuk MR", exact: true }).getByRole("option");
    assert.deepEqual(await options.allTextContents(), ["Pilih lot", "PCB-2401 · RM-A-01 · 100 pcs"]);
    await choose("Lot tersedia untuk MR", "PCB-2401");
    await field("Jumlah keluar (pcs)").fill("10");
    await click("Catat pengeluaran per lot");
    await field("Jumlah terima kiriman 1").fill("11");
    await click("Catat penerimaan produksi");
    await text("Jumlah terima melebihi sisa pengeluaran. Periksa ulang; saldo belum berubah.");
    assert.deepEqual((await rows())[0], ["10", "90", "10", "0", "0", "10", "10"]);
    await field("Jumlah terima kiriman 1").fill("9");
    await click("Catat penerimaan produksi");
    await text("Sisa pengeluaran 1 pcs masih dicadangkan pada lot ini.");
    assert.deepEqual((await rows())[0], ["10", "90", "10", "9", "0", "1", "1"]);
    await page.screenshot({ path: path.join(folder, "raw-material-serah-terima.png"), fullPage: true });
    await link("Mutasi untuk MR-DEMO-010").click();
    await text("2 mutasi ditemukan");
    assert.deepEqual((await rows()).map(row => row.slice(1, 5)), [
      ["MR-DEMO-010", "Terima produksi", "PCB-METER-01", "PCB-2401"],
      ["MR-DEMO-010", "Pengeluaran MR", "PCB-METER-01", "PCB-2401"],
    ]);
    await visit("Stok & BOM");
    await page.reload();
    await text("QC-HOLD");
    assert.deepEqual((await rows())[0].slice(3), ["91", "1", "90", "0", "0", "9"]);
    pass("Raw Material menolak lebih terima dan menelusuri sisa 1 pcs setelah terima 9");

    await link("Riwayat BOM").click();
    await choose("Revisi BOM contoh", "1");
    await text("Riwayat R1");
    await text("Snapshot MR-DEMO-010 menggunakan BOM R2", false);
    await link("Kembali ke MR-DEMO-010").click();
    await page.getByText("Kembalikan sisa ke gudang", { exact: true }).click();
    await field("Alasan pengembalian sisa").fill("Sisa fisik ditemukan di gudang");
    await click("Selesaikan pengembalian sisa");
    await text("Kurang material");
    assert.deepEqual((await rows())[0], ["10", "91", "10", "9", "0", "0", "1"]);
    await visit("Retur & Penggantian");
    await choose("Lot untuk retur", "PCB-2401");
    await field("Jumlah retur (pcs)").fill("1");
    await choose("Kondisi barang", "Rusak");
    await field("Alasan retur").fill("PCB rusak saat inspeksi");
    await click("Ajukan retur contoh");
    await click("Selesaikan pemeriksaan RT-DEMO-001");
    await text("Kebutuhan tersisa 2 pcs setelah retur.", false);
    assert.equal((await rows())[0][5], "Hold");
    await link("Proses penggantian di MR asal").click();
    await choose("Lot tersedia untuk MR", "PCB-2401");
    await field("Jumlah keluar (pcs)").fill("2");
    await click("Catat pengeluaran per lot");
    await field("Jumlah terima kiriman 2").fill("2");
    await click("Catat penerimaan produksi");
    await text("Material lengkap");
    pass("Raw Material mempertahankan BOM MR dan memenuhi retur dari MR asal");

    await visit("Pemasok");
    await choose("Status pemasok", "Ditahan");
    assert.deepEqual((await rows()).map(row => row[3]), ["Ditahan"]);
    await visit("Incoming & IQC");
    await page.getByText("Tindak lanjut IQC PCB-2402", { exact: true }).click();
    await choose("Keputusan Hold", "reject");
    await field("Alasan tindak lanjut").fill("Dokumen lot tidak cocok");
    await click("Catat keputusan Hold");
    await field("Alasan tindak lanjut").fill("Dikembalikan dengan surat retur");
    await click("Catat retur ke pemasok");
    await text("Lot sudah dikembalikan ke pemasok.");
    await link("Keluar dari contoh").click();
    await link("Contoh alur bahan baku").waitFor();
    assert.deepEqual(writes, []);
    pass("Raw Material menyaring pemasok dan menyelesaikan Hold tanpa mutasi melalui API");
  } finally {
    page.off("request", trackWrite);
  }
}
