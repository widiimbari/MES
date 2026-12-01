import assert from "node:assert/strict";
import {openSectionPage} from "./section-navigation.mjs";

export async function exerciseAdminReports(page, pass) {
  const main = page.getByRole("main");
  const modules = page.getByRole("navigation", { name: "Modul utama" });
  const accounts = page.getByRole("navigation", { name: "Bagian Manajemen Akun" });
  const reports = page.getByRole("navigation", { name: "Bagian Reports" });
  const link = (scope, name) => scope.getByRole("link", { name, exact: true });
  const button = name => main.getByRole("button", { name, exact: true });
  const combo = name => main.getByRole("combobox", { name, exact: true });

  await link(modules, "Reports").click();
  await openSectionPage(page,"Reports","Laporan produksi","Target vs Realisasi");
  await main.getByText("22.000 meter", { exact: true }).waitFor();
  await combo("Model meter").selectOption("HXE12CP");
  await main.getByText("13.500 meter", { exact: true }).waitFor();
  assert.equal(await main.getByRole("rowheader", { name: "WO-DEMO-023", exact: true }).count(), 0);
  pass("Laporan WO merangkum total dan merespons filter model");

  await link(modules, "Manajemen Akun").click();
  await link(accounts, "Akun Web").click();
  await button("Ambil dari HRIS").click();
  assert.notEqual(await main.getByRole("option", {name:/EMP-0069/}).getAttribute("disabled"), null);
  await combo("Karyawan HRIS").selectOption("EMP-0104");
  await combo("Peran").selectOption("PPIC");
  await combo("Cakupan site").selectOption("Site A");
  await button("Simpan akses contoh").click();
  await main.getByText("Identitas ini sudah terdaftar", {exact:false}).waitFor();
  await button("Buat akun manual").click();
  await main.getByRole("textbox", {name:"Nama tampilan",exact:true}).fill("Akun Uji Portal");
  await main.getByRole("textbox", {name:"Username",exact:true}).fill("web-audit.test");
  await combo("Peran").selectOption("Auditor");
  await combo("Cakupan site").selectOption("Site A");
  await button("Simpan akses contoh").click();
  await button("Nonaktifkan Akun Uji Portal").click();
  await button("Aktifkan Akun Uji Portal").waitFor();
  await link(accounts, "Operator Desktop").click();
  await button("Tambah operator").click();
  assert.equal(await combo("Station").count(), 1);
  await link(accounts, "Akses Android").click();
  await button("Beri akses Android").waitFor();
  await link(accounts, "Peran & Izin").click();
  await main.getByRole("heading", {name:"Hak akses menurut peran"}).waitFor();
  await link(modules, "Reports").click();
  await link(reports, "Log aktivitas").click();
  await main.getByRole("searchbox", {name:"Cari aktivitas"}).fill("web-audit.test");
  assert.equal(await main.getByRole("row").count(), 3);
  pass("Akses tiap aplikasi terpisah dan tindakan akun tercatat di log");

  await page.setViewportSize({width:375,height:812});
  const bell=page.getByRole("button",{name:/^Notifikasi/});
  await bell.click();
  const inbox=page.getByRole("region",{name:"Kotak notifikasi"});
  assert.ok(await inbox.evaluate(element=>{
    const bounds=element.getBoundingClientRect();
    return bounds.left>=0 && bounds.right<=innerWidth && document.documentElement.scrollWidth<=innerWidth;
  }));
  await link(inbox,"Buka laporan WO").click();
  await main.getByRole("heading",{name:"Target vs Realisasi",exact:true}).waitFor();
  assert.match(await bell.getAttribute("aria-label"),/2 belum dibaca/);
  await bell.click();
  await inbox.getByRole("button",{name:"Tandai semua dibaca"}).click();
  await page.reload();
  await page.getByRole("button",{name:"Notifikasi",exact:true}).waitFor();
  await page.setViewportSize({width:1440,height:900});
  pass("Notifikasi muat pada ponsel, membuka konteks, dan menyimpan status baca");
}
