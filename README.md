# Hexing MES

Folder ini adalah sumber portal [Hexing MES lokal](http://127.0.0.1:47131/). Lanjutkan perubahan portal di `apps/portal` dan layanan di `services/runtime`. [Dokumen acuan PIMS dan PRD](../2026-11-06/ssh/README.md) berada di folder referensi.

## Portal web dengan data PostgreSQL

Jalankan `./scripts/Start-Web.ps1 -DemoDatabase` dari folder proyek untuk membuka [dashboard MES](http://127.0.0.1:47131/#beranda). PostgreSQL 18 menyimpan hasil restore secara persisten di `build/local-demo-postgres/data`. Jalankan perintah yang sama sesudah komputer dihidupkan kembali. Dashboard, daftar WO/MR, lot, hasil uji, packing dan pengiriman membaca database ini. [Data dan panduan uji](docs/testing/database-demo.md)

Versi 0.1.0 menjalankan **simulator lokal** pada Windows x64. Setiap WO dapat memuat beberapa unit. Setiap unit mendapat satu pemeriksaan fitur STATUS_READY dan satu hasil akhir. Portal memisahkan scan ditolak dari run. Gate pada trace menggambarkan kelayakan untuk skenario ini.

## Menjalankan simulator

Portal Planning menyediakan pembuatan WO, alokasi barcode/serial uji per unit dan MR harian. Engineering mengelola tipe meter, gudang mencatat pengeluaran, dan produksi memeriksa jumlah diterima. [Aturan WO dan MR harian](docs/design/README.md#wo-identitas-unit-dan-mr-harian).

Untuk meninjau **Web UI tahap M1** di browser, jalankan perintah berikut dari root proyek. Pratinjau ini memakai API simulator lokal dan menyimpan data terpisah di `build/web-preview/data`. Parameter `-ApiExe` pada skrip bisa diarahkan ke executable API yang sudah dibangun.

```powershell
npm.cmd --prefix apps/portal run build:simulator
./scripts/Start-Web.ps1 -Simulator -Port 47132
```

Buka [portal lokal](http://127.0.0.1:47131/). Dari **Engineering**, daftarkan model meter. Buat WO di **Planning**, lalu buka barcode yang dialokasikan untuk menelusuri hasil. [Urutan dan uji Web UI](docs/testing/web-m1.md)

### Simulator desktop 0.1.0

1. Jalankan installer dalam `dist/windows/` sebagai pengguna Windows biasa. Pilih **MES Station** dari Start Menu.
2. Klik **Buka portal PPIC**. Di browser, klik **Daftarkan unit**, isi WO, model, barcode dan profil serial. Pendaftaran unit berikutnya dapat menggunakan WO yang sama.
3. Kembali ke station, pindai atau ketik barcode, pilih nilai simulasi ON atau OFF dan tekan Enter pada kolom barcode atau klik **Jalankan uji**.
4. Klik barcode di portal untuk melihat hasil, nilai aktual, WO, serial dan gate simulasi. Coba barcode lain untuk kasus kedua. **Sinkronkan hasil** mengirim data yang masih tertunda.

API hanya mendengar pada 127.0.0.1. Default installer adalah SQLite lokal, dengan data pengguna di `%LOCALAPPDATA%/Hexing MES/Simulator`. Uninstall mempertahankan riwayat. API lokal berjalan selama sesi Windows setelah dibuka agar portal tetap dapat dipakai saat UI station ditutup. Uji di PostgreSQL menggunakan skema pilot terisolasi. Skema MES v1.0 tersedia melalui migrasi PostgreSQL layanan inti. IAM produksi serta integrasi portal, PLC, packing dan box STS mengikuti milestone masing-masing. Nomor seri yang dihasilkan simulator adalah data uji.

## Layanan inti PostgreSQL

Untuk mencoba alur Planning sampai Delivery dari satu barcode, pulihkan dump lokal dan jalankan portal dengan `-DemoTrace`. [Database contoh dan panduan web](docs/testing/database-demo.md)

Layanan Rust `mes-core` memakai skema MES v1.0 pada PostgreSQL 18+. Perintah `migrate` menerapkan migrasi SQLx. Perintah `serve` memeriksa versi dan checksum, lalu menyediakan API modul di loopback. Siapkan database pengembangan khusus dan isi `MES_CORE_DATABASE_URL` dengan koneksinya sebelum menjalankan perintah berikut dari root.

```powershell
cargo run --locked --manifest-path services/runtime/Cargo.toml --bin mes-core -- migrate
cargo run --locked --manifest-path services/runtime/Cargo.toml --bin mes-core -- serve
```

Layanan mendengar pada `127.0.0.1:47140`. Backend inti mendukung rilis model dan BOM, alokasi identitas saat membuat WO, MR harian, pengeluaran per lot, dan konfirmasi penerimaan produksi. Login ditunda untuk pengembangan lokal. Akses tulis memerlukan pengguna uji aktif yang dipilih di server melalui `MES_LOCAL_ACTOR`. Portal pratinjau masih memakai simulator. [Kontrak API inti dan pengaturan lokal](docs/design/api-core.md)

## Struktur proyek

| Lokasi | Isi |
| --- | --- |
| apps/portal | Portal PPIC dan QC, React, TypeScript, Tailwind |
| apps/station | Desktop Windows Rust dan GPUI |
| apps/portal/src/components/table | Tabel bersama, pencarian, filter, pagination dan gaya kontrol |
| services/runtime/src/core | Endpoint transaksi dan penelusuran workflow inti PostgreSQL |
| services/runtime/src | REST Rust Axum, API simulator dan engine station |
| services/runtime/migrations | Migrasi PostgreSQL berurutan untuk layanan inti MES |
| packaging/windows | Definisi installer Inno Setup |
| scripts | Pembuatan paket rilis |
| docs/product | PRD eksekusi v1.0 dan matriks penerimaan |
| docs/design | Acuan Figma, keputusan warna dan kontrak state |
| docs/testing | Prosedur, kasus dan laporan pengujian |
| tests/database | Uji integritas dan regresi skema MES |
| tests/e2e | Skenario installer, API, database dan browser. Bukti eksekusi masuk ke `artifacts/` |
| dist/windows | Installer rilis dan SHA-256 |
| build | Hasil kompilasi/staging, terpisah dari source |

## Build

Pada Windows x64 siapkan Rust dengan linker Windows dan Windows SDK yang mendukung kompilasi shader GPUI, Node 22.12+ atau 24, npm dan Inno Setup 6. Dua crate Rust memakai lockfile terpisah agar engine dan server dapat dibangun tanpa dependensi GUI. Jalankan dari root proyek.

```powershell
npm.cmd ci --prefix apps/portal
npm.cmd run build --prefix apps/portal
cargo build --release --locked --manifest-path services/runtime/Cargo.toml
cargo build --release --locked --manifest-path apps/station/Cargo.toml
./scripts/package-windows.ps1
```

Jika compiler Inno atau target Rust berada di lokasi berbeda, isi parameter `-Compiler`, `-RuntimeDir` dan `-StationExe`. Untuk toolchain GNU khusus, dukung import library SDK melalui `MES_NATIVE_IMPORTS`, dan tetapkan `GPUI_FXC_PATH` bila dibutuhkan. Instalasi paket menggunakan executable release dan aset portal yang sudah dibangun.

[PRD eksekusi](docs/product/PRD-eksekusi-MES.docx) · [Matriks eksekusi](docs/product/Matriks-eksekusi-MES.xlsx) · [Pengujian end-to-end](docs/testing/README.md) · [Keputusan desain](docs/design/README.md)

