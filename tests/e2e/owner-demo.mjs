import assert from "node:assert/strict";

export async function exerciseOwnerDemo(page, pass) {
  const main = page.getByRole("main");
  const link = name => main.getByRole("link", { name, exact: true });
  const button = name => main.getByRole("button", { name, exact: true });
  const heading = name => main.getByRole("heading", { name, level: 1, exact: true });
  const quantity = main.getByRole("spinbutton", { name: /^Jumlah fisik/ });
  const activeModule = name => page.getByRole("navigation", { name: "Modul utama" }).getByRole("link", { name, exact: true });
  const stat = name => main.locator(".metric").filter({ hasText: name }).locator("dd");
  const equalStat = async (name, value) => assert.equal(await stat(name).innerText(), value);
  const writes = [];
  const captureWrite = request => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(request.method());
  };
  page.on("request", captureWrite);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("link", { name: "Hexing MES · Beranda", exact: true }).click();
    const demoEntry=link("Coba alur end-to-end");
    await demoEntry.waitFor();
    assert.ok(await demoEntry.evaluate(element=>{
      const bounds=element.getBoundingClientRect();
      return bounds.top>=0 && bounds.bottom<=innerHeight;
    }));
    await demoEntry.focus();
    await page.keyboard.press("Enter");
    await heading("Incoming & IQC").waitFor();
    assert.equal(await activeModule("Warehouse").getAttribute("aria-current"), "location");
    await quantity.fill("2");
    await button("Simpan hitung fisik").click();
    await main.getByRole("alert").filter({ hasText: "Jumlah fisik harus sesuai" }).waitFor();
    await quantity.fill("3");
    await button("Simpan hitung fisik").click();
    await button("Simpan hasil IQC").click();
    const lot = main.getByRole("row").filter({ hasText: "LOT-E2E-OK" });
    const held = main.getByRole("row").filter({ hasText: "LOT-E2E-HOLD" });
    assert.deepEqual(await lot.getByRole("cell").allTextContents(), ["PCB-METER-01", "2", "2", "—", "0", "0"]);
    assert.deepEqual(await held.getByRole("cell").allTextContents(), ["PCB-METER-01", "1", "—", "1", "—", "—"]);
    await link("Buka Buat WO").click();
    assert.equal(await activeModule("Planning").getAttribute("aria-current"), "location");
    await button("Buat WO dan alokasikan identitas").click();
    for (const serial of ["SN-E2E-001", "SN-E2E-002"]) await main.getByRole("cell", { name: serial }).waitFor();
    await link("Buka MR Harian").click();
    await button("Ajukan MR untuk produksi harian").click();
    await link("Buka Material Release").click();
    await button("Keluarkan lot untuk MR").click();
    assert.deepEqual(await lot.getByRole("cell").allTextContents(), ["PCB-METER-01", "2", "0", "—", "2", "0"]);
    await link("Buka Terima Material (MR)").click();
    await quantity.fill("1");
    await button("Konfirmasi jumlah diterima").click();
    await main.getByRole("alert").filter({ hasText: "Jumlah fisik harus sesuai" }).waitFor();
    await quantity.fill("2");
    await button("Konfirmasi jumlah diterima").click();
    assert.deepEqual(await lot.getByRole("cell").allTextContents(), ["PCB-METER-01", "2", "0", "—", "2", "2"]);
    await link("Buka Mulai Produksi").click();
    await button("Mulai WO pada lini contoh").click();
    pass("Demo owner membawa lot IQC dan identitas WO melalui MR sampai serah terima");

    await link("Buka Uji pertama").click();
    await button("Catat hasil uji pertama").click();
    await link("Cek kesiapan packing").click();
    await main.getByText("Packing ditahan sampai unit lulus retest.", { exact: true }).waitFor();
    assert.equal(await button("Simpan packing list").count(), 0);
    await link("Laporan demo").click();
    await equalStat("Output / Target", "1 / 2");
    await equalStat("NG terbuka", "1");
    await equalStat("FPY", "50%");
    await activeModule("Quality").click();
    await heading("Unit NG").waitFor();
    await main.getByText("Uji pertama NG · Hold", { exact: true }).waitFor();
    await link("Buka Repair Station").click();
    await button("Mulai perbaikan").click();
    await button("Ajukan hasil perbaikan").click();
    await link("Buka Verifikasi perbaikan").click();
    await main.getByText("Perbaikan diajukan ke Quality", { exact: true }).waitFor();
    await button("Setujui retest").click();
    await link("Buka Retest").click();
    await button("Catat retest PASS").click();
    await link("Buka Packing list").click();
    await button("Simpan packing list").click();
    await main.getByRole("rowheader", { name: "PL-E2E-001" }).waitFor();
    await main.getByText("Lihat semua tahap demo", { exact: true }).click();
    await link("Pengiriman barang jadi").click();
    await main.getByText("Pengiriman ditahan sampai OQC lulus.", { exact: true }).waitFor();
    assert.equal(await button("Konfirmasi pengiriman").count(), 0);
    await link("Buka Barang Jadi (OQC)").click();
    await button("Catat OQC PASS").click();
    await link("Buka Pengiriman barang jadi").click();
    await quantity.fill("2");
    await button("Konfirmasi pengiriman").click();
    await main.getByRole("cell", { name: "SJ-E2E-001", exact: true }).waitFor();
    await page.reload();
    await main.getByRole("cell", { name: "SJ-E2E-001", exact: true }).waitFor();
    assert.equal(await button("Konfirmasi pengiriman").count(), 0);
    pass("Demo owner memblokir packing saat NG dan pengiriman sebelum OQC, lalu menyimpan hasil saat dimuat ulang");

    await link("Telusuri unit").first().click();
    await link("SN-E2E-002").click();
    for (const reference of ["LOT-E2E-OK", "WO-E2E-001", "MR-E2E-001", "NG · Hold", "PL-E2E-001", "SJ-E2E-001"]) {
      assert.ok(await main.getByRole("cell", { name: new RegExp(reference.replace(".", "\\.")) }).count(), reference);
    }
    await link("Laporan demo").first().click();
    await equalStat("Output / Target", "2 / 2");
    await equalStat("NG terbuka", "0");
    await equalStat("FPY", "50%");
    await equalStat("Unit dikirim", "2");
    await page.setViewportSize({ width: 375, height: 812 });
    const language=page.locator("#mes-language");
    for (const [languageCode, label, metric] of [
      ["en", "Demo report", "Units shipped"],
      ["zh-CN", "演示报表", "已出货数量"],
      ["id", "Laporan demo", "Unit dikirim"],
    ]) {
      await language.selectOption(languageCode);
      await heading(label).waitFor();
      await equalStat(metric, "2");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await language.press("Escape");
    assert.deepEqual(writes, []);
    pass("Demo owner menguji trace, FPY, tiga bahasa dan 375 px tanpa menulis ke API");
  } finally {
    page.off("request", captureWrite);
  }
}
