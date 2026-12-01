# Pengujian end-to-end MES

## Penerimaan MES web

MES web mengelola model, protokol, WO, data perintah, parameter, metadata, dan konfigurasi. Uji pembuatan, pembacaan, perubahan dan penghapusan atau pengarsipan sesuai status, validasi data, izin, konflik versi, pengiriman ulang, dan pembacaan ulang dari PostgreSQL setelah penyimpanan.

Untuk menguji kontrak data desktop, pilih WO dan langkah proses lalu baca resep Released yang dirujuk revisi rute WO. Cocokkan model, revisi, urutan, ID baris MES, ID sumber, kode protokol, nilai teks mentah, parameter, dan metadata dengan data tersimpan. Ulangi sesudah membuat revisi baru dan pastikan WO lama tetap merujuk revisi sebelumnya.

Eksekusi perintah perangkat berada di luar cakupan penerimaan MES web. Replay sintetis, respons adapter, evaluasi PASS/NG saat menjalankan perintah, dispatch, admission station, dan uji perangkat masuk cakupan desktop atau simulator. [Uji Function Plan](../../tests/e2e/engineering-function-plan.py) mencampur asersi simpan/baca ulang dengan replay dan finalisasi run, sehingga hasilnya wajib dilaporkan terpisah: bagian CRUD/kontrak adalah acceptance web, bagian replay/run adalah bukti non-acceptance. [Uji fixture station](../../tests/e2e/station-fixture-runs.py) dan [uji rantai eksekusi WO](../../tests/e2e/function-plan-wo.py) seluruhnya adalah validasi desktop/simulator, bukan syarat lulus MES web.

### Batas kontrak web → DB → desktop

| Lapisan | Acceptance MES web | Di luar acceptance MES web |
| --- | --- | --- |
| Web → API | CRUD, validasi, izin, konflik versi, idempotensi, dan payload kanonis | Dispatch ke perangkat atau handshake station |
| API → DB | Schema, transaksi atomik, snapshot/pin revisi, integritas, audit, dan readback | Evaluasi hasil alat atau keputusan PASS/NG runtime |
| DB → desktop | Desktop dapat membaca revisi Released, urutan, ID sumber/runtime, protocol, nilai mentah, parameter, dan metadata yang dipin | Keberhasilan adapter, driver, PLC, scanner, bench, atau perangkat fisik |

Uji yang menjalankan replay atau station tetap boleh dipakai sebagai bukti integrasi terpisah, tetapi hasilnya tidak boleh diklaim sebagai penerimaan MES web.

Dashboard dan navbar lokal diperbarui pada 24 November 2026. Uji dashboard PostgreSQL dan angka acuan tersedia di [panduan database demo](database-demo.md#dashboard-dari-postgresql). Bagian verifikasi prototipe di bawah merupakan catatan versi terdahulu.

Untuk mencoba WO, MR, hasil uji meter, packing, stok FG, pengiriman dan bukti terima pelanggan melalui penelusuran barcode, ikuti [panduan database demo](database-demo.md).

## Migrasi modul dan transaksi inti

Uji lokal PostgreSQL 18 pada 24 November 2026 mencakup upgrade dari schema lama berisi data, identitas tabel yang tetap sama setelah dipindahkan, proteksi partisi baru, serta 38 pemeriksaan skema. Runner yang sama menguji alur melalui HTTP dari rilis model sampai penerimaan material. [Hasil eksekusi](../../tests/e2e/artifacts/core-ef62f8ca98244cea90ee09d78438deaa/result.json) · [Skenario transaksi](../../tests/e2e/core_commands.py)

| Kasus | Hasil |
| --- | --- |
| WO non-STS dan retry paralel | Tiga permintaan dengan kunci sama menghasilkan satu WO dan 52 pasang identitas. Perubahan isi dengan kunci sama ditolak. |
| WO STS dengan 50.000 unit | Tercatat 50.000 barcode unik dan 50.000 serial unik. Unit terakhir dapat dibaca pada halaman ke-2.000 dengan ukuran 25. Prefix dan rentang memakai fixture QA. |
| Benturan nomor atau rentang habis | WO gagal tersimpan. Alokasi gagal tidak mengonsumsi counter serial. |
| MR dan pengeluaran multilot | Kebutuhan mengikuti BOM revisi WO. Target harian melebihi saldo target ditolak. Jika satu lot kekurangan stok, seluruh reservasi dibatalkan. |
| Konfirmasi terima | Penerimaan sebagian menyimpan selisih. Retry tidak memotong stok kembali. Penerimaan lengkap berstatus Received. |
| Akses sebelum login | Tanpa aktor lokal aktif, perintah tulis ditolak. Permintaan origin lain ditolak oleh API lokal. |

Gunakan perintah `core-postgres.py` di bawah untuk mengulangi seluruh rangkaian. Pada Windows yang telah memiliki cluster QA berhenti milik `mesqa`, opsi `--qa-template <direktori-cluster-QA>` menyalinnya ke direktori artefak baru untuk pengujian.

## Tabel lintas modul dan layanan inti

Jalankan dari root proyek. Runner database membuat cluster dan database uji terpisah. Artefak eksekusi disimpan di `tests/e2e/artifacts/`.

```powershell
cargo build --release --locked --manifest-path services/runtime/Cargo.toml --bin mes-api --bin mes-core
npm.cmd --prefix apps/portal run build
python tests/e2e/core-postgres.py services/runtime/target/release/mes-core.exe --postgres-bin "C:/Program Files/PostgreSQL/18/bin"
python tests/e2e/identity-allocation.py services/runtime/target/release/mes-api.exe
node tests/e2e/web-m1.mjs services/runtime/target/release/mes-api.exe --planning
```

### Product Model packaging gate

Sebelum mengemas binary `mes-core`, jalankan fixture API pada cluster PostgreSQL sementara:

```powershell
$env:PATH = "C:/Program Files/PostgreSQL/18/bin;$env:PATH"
./tests/e2e/artifacts/product-model-backend-retest.ps1 -CoreExe ./services/runtime/target/release/mes-core.exe
```

Gate acceptance 0041 mencetak dan menegakkan `<max>|<count>|true|<checksum-0040>` dengan `max=count>=41`; nilai max/count dihitung dari migration set binary yang diuji. Untuk regresi kandidat yang lebih luas, jalankan `python tests/e2e/core-postgres.py ...`; fixture itu menjalankan replay migrasi, regresi Control 3/4/provenance, dan kontrak WO/idempotency pada cluster PostgreSQL privat. Gunakan `-CoreExe` untuk menguji binary kandidat, bukan binary lama dari folder `build/`.

Untuk upgrade database lama yang berhenti pada migration 0031, gunakan runner snapshot:

```powershell
./tests/e2e/artifacts/product-model-upgrade-retest.ps1 `
  -LegacyCoreExe ./build/pims-preview-20261126-135925/mes-core.exe `
  -CoreExe ./services/runtime/target/release/mes-core.exe
```

Runner wajib mencetak `SNAPSHOT_GATE=31|31|<checksum-0031>|0` lalu `UPGRADE_GATE=<max>|<count>|true|<checksum-0040>` dengan `max=count>=41`. Migration 0020 dipertahankan byte-for-byte agar checksum database lama tetap valid; perubahan Function Plan yang diperlukan sudah diterapkan oleh migration 0033/0034/0039. Jangan mengubah checksum `_sqlx_migrations` secara manual pada database operasional.

| Kasus | Hasil pemeriksaan lokal 24 November 2026 |
| --- | --- |
| Migrasi PostgreSQL dan integritas | Migrasi dapat diulang. 38 pemeriksaan lulus, termasuk barcode dan serial duplikat, serta penjagaan histori. |
| Katalog proses | 27 proses dalam dua halaman pada ukuran 25. Filter AUTOLINE menghasilkan 11. Permintaan melebihi 100 ditolak. |
| Identitas WO | 10.000 unit menjadi 400 halaman berisi 25. Kombinasi pencarian serial dan filter barcode menemukan unit terakhir. |
| Browser Planning | Pada WO 52 meter, rentang baris berturut-turut 1–25, 26–50 dan 51–52. Pencarian serial terakhir menghasilkan satu baris. Filter yang bertentangan menghasilkan nol. |
| Browser Warehouse | Pada penerimaan 26 material, jumlah material pertama tetap terisi setelah kembali dari halaman kedua. Penyimpanan lintas halaman menolak baris kosong dengan menyebut kode material. Setelah dilengkapi, dokumen berpindah ke IQC. |

Uji browser di atas dijalankan di browser dalam aplikasi. Runner Edge mandiri pada host ini terhenti saat meluncurkan browser dengan `spawn EPERM`.



Hasil terakhir tersedia di [laporan pengujian rilis 0.1.0](hasil-0.1.0.md).

Pengujian Web UI setelah rilis simulator dicatat di [laporan tahap M1](web-m1.md) dengan [skrip browser tahap M1](../../tests/e2e/web-m1.mjs).

## Demo pabrik dari barang masuk sampai pengiriman

Buka **Dashboard → Coba alur end-to-end** untuk memulai skenario UI di tab browser. Satu WO contoh untuk dua unit HXE12CP mengikuti satu lot PCB yang lolos IQC, MR harian, serah terima, produksi, Quality, packing, dan konfirmasi pengiriman. Lot kedua tetap Hold. Barcode dan serial di demo memakai identitas sintetis.

| Pemeriksaan | Hasil yang harus terlihat |
| --- | --- |
| Incoming dan MR | IQC menerima 2 PCB dari `LOT-E2E-OK` dan menahan 1 PCB dari `LOT-E2E-HOLD`. Hanya lot yang lolos IQC masuk `MR-E2E-001`. |
| Serah terima dan produksi | Jumlah fisik 1 ditolak untuk skenario 2 PCB. Sesudah konfirmasi 2 PCB, PPIC dan Production mengikuti `WO-E2E-001` serta dua barcode dan serial yang sama. |
| NG dan retest | Uji pertama menghasilkan 1 PASS dan 1 NG. Packing tertahan sampai Repair Station menyerahkan hasil, Quality mengizinkan retest, dan unit lulus uji ulang. |
| OQC dan pengiriman | Dua serial terikat ke `PL-E2E-001`. Pengiriman tertahan sampai OQC PASS. Sesudah konfirmasi, `SJ-E2E-001` tetap terlihat setelah muat ulang dan tidak dapat dikonfirmasi ulang. |
| Trace dan laporan | Trace `SN-E2E-002` menunjukkan lot, WO, MR, NG awal, retest PASS, packing list, OQC, dan surat jalan. Output berubah dari 1/2 menjadi 2/2, NG terbuka turun dari 1 ke 0, dan FPY tetap 50%. |

[Skrip pengujian demo pabrik](../../tests/e2e/owner-demo.mjs) juga memeriksa pilihan tiga bahasa pada lebar 375 px dan memastikan demo tidak mengirim mutasi API.

Uji browser lokal pada 24 November 2026 menuntaskan skenario di tabel, termasuk muat ulang surat jalan dan pemeriksaan tiga bahasa dengan viewport 375 px. Runner Playwright berbasis Edge terhenti saat meluncurkan browser di lingkungan ini. Verifikasi alur dijalankan melalui browser dalam aplikasi.

```powershell
npm.cmd --prefix apps/portal run build
node tests/e2e/web-m1.mjs --owner-demo
```

Modul [Set Parameter](set-parameter.md) mempunyai skenario untuk resep, bench dan kontrol rute dalam satu sesi browser.

### Halaman operasional di portal MES

[Skrip navigasi portal](../../tests/e2e/hms-navigation.mjs) memeriksa hero pada tujuh Overview, tujuan lokal pada menu yang sebelumnya mengarah ke HMS, penerimaan bersama gudang dan IQC, jalur stok ke MR, retur dari produksi, serta OQC ke packing list dan pengiriman.

Pada 24 November 2026, build portal berhasil dan alur berikut lulus pada preview lokal di browser Codex.

- Hero Dashboard dan tujuh Overview tampil pada desktop dan lebar 375 px. Ringkasan simulator juga memiliki hero. Bahasa hero diperiksa dalam bahasa Inggris, Indonesia, dan Mandarin Sederhana.
- Job lokal menolak jumlah di atas target WO. Laser Validation menerima serial yang sesuai dan menolak serial di luar job.
- Temuan PQC muncul di Repair Station dan dapat dilanjutkan ke verifikasi Quality dan retest. Retur contoh dapat diperiksa dan membuka kebutuhan pengganti pada MR asal.
- Hasil sampling OQC dan nomor dokumen UST terlihat di packing list. Pallet pada lokasi Hold tetap tertahan. Packing list siap kirim dapat dipakai untuk membuat surat jalan contoh.

Runner Playwright mandiri gagal meluncurkan Edge dengan `spawn EPERM`. Pemeriksaan browser di atas menggunakan browser Codex.

Jalankan dari root proyek setelah menyiapkan browser sesuai panduan di bawah.

```powershell
npm.cmd --prefix apps/portal run build
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD 'build/playwright'
$env:MES_BROWSER_CHANNEL = 'headless-shell'
node tests/e2e/web-m1.mjs --parameters --hms
```

Hasil pengujian gabungan pada 20 November 2026 mencakup 23 skenario lulus. [Hasil per skenario](../../tests/e2e/artifacts/web-m1-e8f3a2c9-f8a1-4b83-89f4-e4425bb35828/result.json) · [Tampilan penerimaan dan IQC](../../tests/e2e/artifacts/web-m1-e8f3a2c9-f8a1-4b83-89f4-e4425bb35828/incoming-iqc.png)

### Alokasi WO, MR harian, dan serah terima

[Uji alokasi identitas](../../tests/e2e/identity-allocation.py) membuat database SQLite baru, memasukkan barcode lama, dan mengajukan dua WO bersamaan beserta permintaan ulang. Skrip memeriksa keunikan semua nomor, ketahanan setelah restart, serta pembatalan transaksi saat rentang habis dan saat serial bertabrakan. Pada 20 November 2026, 10.121 unit mempunyai 10.121 barcode dan 10.121 serial unik, termasuk 1 unit lama. [Bukti alokasi SQLite](../../tests/e2e/artifacts/allocation-bdfbf3477a6b4d288e3faf2fb016b39b/result.json)

Pada PostgreSQL 18, dua WO dengan 10.000 dan 120 unit diproses bersamaan dengan pengiriman ulang. Database menghasilkan 10.120 barcode dan 10.120 serial unik. Benturan serial yang disimulasikan menghasilkan HTTP 409, dan WO yang gagal tidak tersimpan. [Bukti PostgreSQL](../../tests/e2e/artifacts/pg-identity-fdf81ea595654812b482e15bf2df8552/result.json) · [Skrip verifikasi pada salinan cluster QA](../../tests/e2e/artifacts/pg-identity-fdf81ea595654812b482e15bf2df8552/verify.py).

[Uji browser Planning](../../tests/e2e/planning.mjs) meliputi pembuatan tipe meter dan WO, enumerasi barcode/serial per halaman, beberapa MR untuk satu WO, serta selisih antara jumlah keluar dan diterima. Seluruh 26 skenario browser gabungan lulus. [Hasil pengujian](../../tests/e2e/artifacts/web-m1-279c7170-5933-4547-b1c1-911cb2ca264a/result.json) · [Tampilan serah terima](../../tests/e2e/artifacts/web-m1-279c7170-5933-4547-b1c1-911cb2ca264a/wo-mr-handover.png).

Jalankan setelah membangun API simulator dan portal. Gunakan variabel browser dari panduan di atas.

```powershell
node tests/e2e/web-m1.mjs --parameters --hms --planning
python tests/e2e/identity-allocation.py services/runtime/target/release/mes-api.exe
```

### Raw Material dan spesifikasi lintas modul

Pada 20 November 2026, seluruh 29 skenario browser gabungan lulus. Skenario stok membuat material dan pemasok, mencatat kiriman dan pemeriksaan fisik, membukukan IQC, menyimpan BOM, membuat MR dan memeriksa jumlah terima. MR yang sudah dibuat mempertahankan kebutuhan awal setelah revisi BOM berubah. Tautan dari WO, BOM, serah terima, trace QC, dan laporan membuka kode tipe yang sama di Engineering. [Hasil uji browser](../../tests/e2e/artifacts/web-m1-6a27beaa-73f5-42ea-bb09-491327b711a6/result.json) · [Tampilan saldo setelah serah terima](../../tests/e2e/artifacts/web-m1-6a27beaa-73f5-42ea-bb09-491327b711a6/raw-material-balances.png).

Uji PostgreSQL mengajukan dua pengeluaran MR bersamaan dengan stok terbatas. Satu berhasil, satu ditolak. Pengiriman ulang IQC serta penerimaan tidak menggandakan keenam mutasi untuk dua bahan. Saldo pecahan, cadangan atas selisih dan stok produksi diperiksa sesudah transaksi. [Bukti PostgreSQL](../../tests/e2e/artifacts/pg-stock-e322f5aa2df040a0bbe93c2de01b9412/result.json) · [Skrip pengujian](../../tests/e2e/artifacts/pg-stock-e322f5aa2df040a0bbe93c2de01b9412/verify.py).

### Contoh Raw Material per lot

[Skrip contoh bahan baku](../../tests/e2e/raw-example.mjs) menguji IQC dua lot, pengeluaran 10 pcs dan penerimaan 9 pcs, penolakan jumlah berlebih, retur dan penggantian, snapshot BOM, kualifikasi pemasok, serta tindak lanjut lot Hold. Skrip memeriksa saldo sesudah muat ulang dan memastikan contoh tidak mengirim mutasi ke API.

```powershell
node tests/e2e/web-m1.mjs --raw-demo
```

### Packing list dan referensi UST

Opsi `--hms` pada [uji browser MES](../../tests/e2e/web-m1.mjs) mencakup **Finished Goods → Packing list → Quality → UST** serta **Packing list → Kesiapan kirim**. Skenario memeriksa referensi packing list dan serial yang sama di Quality, filter status, OQC tertunda atau gagal, status siap kirim, serta layout pada lebar 375 px.

Validasi alokasi Jimatek dan penempatan melalui uji model dengan Node.js 24. Skenario browser terkait berjalan dengan opsi `--hms`.

```powershell
node tests/e2e/finished-goods-allocation.mjs
```

Skenario mencakup CSV dengan 10.000 serial dan barcode unik, pengecualian pallet Hold dan staging, perubahan ketersediaan sesudah penempatan, kekurangan stok, serta penolakan pratinjau yang sudah basi.

### Production dan AutoLine

Skenario `--hms` menguji halaman Production → Stations → Alur Produksi & AutoLine. Uji mencakup proses manual, urutan station PLC, NG yang menahan unit, dan handoff ke Packing. Uji model dapat dijalankan dengan Node.js 24.

```powershell
node tests/e2e/autoline-example.mjs
```

### Pelaksanaan dan output Production

Skenario `--hms` memeriksa tiga bagian Production, pratinjau kejadian material, serta filter Production Output di overview. Skenario `--planning` memeriksa perpindahan WO dan MR dari serah terima sebagian ke Mulai Produksi dengan status selisih yang sama.

### NG dan retest saat verifikasi Quality

Skenario model mencakup kasus yang lama masih terbuka, retest sebelum persetujuan, gagal retest kembali Hold, dan riwayat NG awal setelah retest PASS. Gunakan Node.js 24.

```powershell
node tests/e2e/ng-case-example.mjs
```

## Pengujian installer dan simulator station (di luar acceptance MES web)

Runner memakai **installer rilis** dan membuat folder uji unik di `tests/e2e/artifacts/`. Data, port, instalasi dan profil uji terpisah dari data operator. Opsi installer MESTest melewatkan registrasi uninstall global untuk instalasi QA. Runner membersihkan proses miliknya dan menyimpan bukti. Bagian ini memverifikasi desktop/simulator sebagai konsumen kontrak; hasilnya bukan acceptance MES web. Membuka desktop serta menjalankan browser memerlukan sesi Windows interaktif, GPU/driver yang kompatibel, dan Edge.

## Menjalankan

```powershell
npm.cmd ci --prefix tests/e2e
./docs/testing/Test-Mes.ps1 -Browser -Gui
./docs/testing/Test-Mes.ps1 -PostgresBin "C:/Program Files/PostgreSQL/18/bin"
```

Jika Edge tidak dapat dijalankan pada mesin QA, gunakan Chromium Headless Shell yang sesuai dengan versi Playwright dalam lockfile.

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD 'build/playwright'
./tests/e2e/node_modules/.bin/playwright.cmd install chromium --only-shell
$env:MES_BROWSER_CHANNEL = 'headless-shell'
./docs/testing/Test-Mes.ps1 -Browser -Gui
```

`--installer <path>` memilih installer lain. Opsi PostgreSQL membuat cluster uji baru di folder artefak dan membatasi akses ke loopback. Opsi browser memakai Edge headless lewat Playwright. Set `MES_BROWSER_CHANNEL` ke channel yang terpasang jika perlu. Perintah tanpa flag menguji installer, API, engine, SQLite, replay dan uninstall. Untuk menguji ulang UI secara manual, buka station dari Start Menu menggunakan prosedur README proyek.

| Skenario | Langkah dan hasil yang harus diamati |
| --- | --- |
| SETUP | Pasang rilis per-user. Pastikan station, engine, API serta portal tersedia. Buka jendela GPUI dengan --gui. |
| WO | Daftarkan barcode yang sama empat kali bersamaan. Hanya satu serial STS terikat dan check digit valid. Ubah profil, harapkan konflik. |
| REFUSED | Scan barcode tak terdaftar. Penghitung admission naik satu dan jumlah run tetap. |
| DURABLE | Selesaikan simulasi dengan upload tertunda, hentikan API, periksa antrean melalui proses engine baru. Satu hasil lokal masih ada. |
| RESTORE | Pasang ulang di direktori QA yang sama, jalankan API, sinkronkan. Harapkan satu run dan satu hasil. Ulang commit identik. Kirim actual berbeda dan harapkan 409. |
| TRACE | ON menghasilkan PASS dan gate simulasi terbuka. OFF menghasilkan TEST_NG dan gate tertahan. Periksa hitungan produk dan run. |
| PORTAL | Daftarkan unit dari form browser, buka trace lewat barcode. Periksa layout telepon dan screenshot hasil. |
| UNINSTALL | Jalankan uninstaller. Binary hilang dari direktori instalasi QA, SQLite station tetap tersedia. |

Lihat [script runner](../../tests/e2e/run.py), [script browser](../../tests/e2e/portal.mjs), serta laporan eksekusi pada direktori ini. `result.json` memuat hash installer, backend, opsi, serta hasil setiap assertion. `installer.log` dan `api.log` tersedia pada folder artefak, bersama tangkapan browser ketika diaktifkan. Perangkat fisik, scanner asli, panel PLC dan transaksi packing produksi diperiksa pada pilot tersendiri.

## Reports akun dan notifikasi

Setelah portal dibangun, jalankan `node tests/e2e/web-m1.mjs --admin-reports` dari root proyek. [Skenario uji](../../tests/e2e/admin-reports.mjs) mencakup total laporan dan filter model, akun HRIS ganda, akun web manual, penonaktifan, penugasan per aplikasi, log akun, serta status baca dan navigasi notifikasi pada lebar 375 px. Uji memakai data simulator.

## Beranda MES

[Runner browser](../../tests/e2e/web-m1.mjs) memeriksa rute awal, konsistensi KPI, jumlah batang grafik dan baris tabel, filter antrean, kondisi kosong, serta gerak normal dan reduced motion. Ringkasan teknis simulator dapat diuji terpisah melalui `#ringkasan`.

Pada 24 November 2026, uji browser dalam aplikasi memverifikasi 4 baris lini pada semua shift dan 2 baris pada Shift 1 dengan output 4.910 meter. Kombinasi 22 November dan Shift 2 menampilkan data kosong. Menu akun dapat dibuka dengan keyboard, Escape mengembalikan fokus, dan tautan akun serta peran menuju halaman terkait. Layout diperiksa pada viewport 320, 375, 900, 1440, 1481, dan 1641 px. Build lulus. Runner otomatis terhenti saat Windows menolak peluncuran Edge.

## Halaman awal modul

Uji browser pada 24 November 2026 membuka tujuh modul di desktop dan 375 px. Filter Production dan Reports memutakhirkan grafik bersama tabel. Filter akun Android mempertahankan ID dan cakupan saat masuk detail. Link packing list, repair, dan WO contoh membuka record terkait. Pada basis data simulator terpisah, klik MR dari Planning dan Production menampilkan satu MR yang sama. Production memasukkan MR yang sudah dikeluarkan dan mengecualikan MR yang baru diminta. Klik surat jalan dan tipe meter membuka data yang dipilih. Tampilan Reports diperiksa dalam tiga bahasa dan mode gelap.

[Uji navigasi modul](../../tests/e2e/hms-navigation.mjs) dan [uji dokumen Planning, Production, dan Warehouse](../../tests/e2e/planning.mjs) mencakup alur tersebut.

```powershell
npm.cmd --prefix apps/portal run build
node tests/e2e/web-m1.mjs --hms --planning
```

## Verifikasi UI sebelum backend

Pada 24 November 2026, build portal dan pemeriksaan katalog lulus. Browser dalam aplikasi memverifikasi hasil berikut dengan data simulator terpisah.

| Pemeriksaan | Hasil |
| --- | --- |
| Bahasa dan formulir | Sesi bersih terbuka dalam English. Indonesia dan Mandarin bisa dipilih. Isian nomor WO dan filter model pada Reports bertahan saat bahasa diganti. Bahasa, tema, dan mode bertahan setelah reload. |
| Layout dan keyboard | Navbar dan panel preferensi muat pada viewport 320, 375, 812, 1181, 1281, 1440, dan 1641 px. Delapan menu utama dibuka pada 375 px. Fokus pindah ke judul setelah navigasi. Tabel lebar menerima fokus keyboard, dan Escape menutup panel serta mengembalikan fokus. |
| Tema dan animasi | Empat tema menampilkan warna grafik masing-masing dalam mode Terang dan Gelap. Durasi halaman, form dan tabel 160 ms, batang grafik 220 ms. Animasi bersama mengikuti `prefers-reduced-motion`. |
| Loading dan form | Browser dalam aplikasi memverifikasi transisi Dashboard dan tujuh modul, placeholder tabel katalog model saat respons tertahan, serta satu permintaan simpan WO saat Enter ditekan kembali. Tombol kembali aktif dan isian tetap ada setelah konflik simulasi. |
| Alur operasional | Demo berbahasa Inggris berjalan dari Incoming & IQC sampai surat jalan dengan unit NG ditahan di packing sampai retest. Laporan akhir mencatat Output 2/2, NG terbuka 0, FPY 50%, dan 2 unit dikirim. |
| Aturan contoh | Uji model NG/retest, AutoLine, serta alokasi packing 10.000 unit dan pemeriksaan serial unik lulus. |

Runner [Playwright web](../../tests/e2e/web-m1.mjs) mencakup verifikasi preferensi, viewport, tabel, dan emulasi reduced motion. Windows menolak peluncuran Edge pada sesi ini. Emulasi reduced motion dan paket regresi otomatis penuh masih perlu dijalankan di lingkungan yang dapat meluncurkan browser.

```powershell
npm.cmd --prefix apps/portal run build
node tests/e2e/web-m1.mjs --owner-demo --admin-reports --motion
```

Skenario `--motion` menahan respons katalog dan submit WO, memeriksa caption di tabel saat loading, status aksesibel, dan mode pengurangan gerak. Skenario juga memeriksa fokus pada tipe meter saat validasi gagal, pemulihan pesan setelah pilihan diperbaiki, respons kosong, serta konflik tanpa menulis WO.

Pemeriksaan Modern Web Guidance di browser dalam aplikasi memverifikasi nama aksesibel tabel katalog dan ringkasan Engineering. Pada form WO, pilihan tipe meter kosong mengarahkan fokus ke field, lalu menampilkan pesan dalam English, Indonesia, dan Mandarin Sederhana dengan nomor WO tetap terisi. Pesan dibersihkan setelah tipe meter dipilih.

Setelah pembaruan tampilan portal, Dashboard dan ketujuh modul dibuka lewat navbar pada viewport 1440, 375, dan 320 px. Tidak ditemukan overflow horizontal pada halaman. Pada 375 px, pemeriksaan mencakup form WO, Incoming & IQC, Packing List, AutoLine, verifikasi repair, model meter, Set Parameter, log aktivitas, dan akun Web. Panel preferensi muat saat tema Orbit gelap dan Mandarin aktif. Filter Shift 2 menampilkan 4.890 meter, 47 NG terbuka, dan FPY 96,2% pada data contoh. Navigasi keyboard ke Buat WO memindahkan fokus ke judul.

Pemeriksaan navbar berikutnya membuka semua 14 dropdown pada lebar 320 px di tema Orbit gelap. Hanya satu dropdown terbuka dan semuanya muat tanpa overflow halaman. Work Orders dapat dibuka dengan Enter, Tab mencapai tautan pertama, dan Escape mengembalikan fokus ke tombol. Pemilihan MR Harian dari detail WO mempertahankan nomor WO, lalu breadcrumb dan menu menandai halaman aktif. Klik Overview menutup dropdown meski rute tidak berubah.

Pemeriksaan Engineering memakai model sintetis pada simulator QA. Tautan dari spesifikasi membuka editor dengan model yang dipilih. Rute 27 langkah dapat dipratinjau sebelum ada resep, lalu resep uji status R1 ditautkan ke Functional Unit pada revisi rute R2. Pratinjau menampilkan resep di PRC-09 dan status belum diikat di PRC-01. Pada lebar 375 px, tabel bergulir di dalam panel dan halaman tetap muat.

Pemeriksaan form memverifikasi picker bertema dengan CSS, progres 13 dari 13 kolom wajib, dan penyimpanan isian konstruksi setelah panel opsional ditutup. API simulator QA mengembalikan jumlah sensor 3 dan SGC `001234`. Pada 375 px, form model, resep FCT, dan station dengan pemicu PLC muat tanpa overflow. Tab pada form WO menuju pilihan tipe meter dengan fokus terlihat.

Dropdown fase dan profil serial pada Tambah Model Meter memakai Base UI. Pemeriksaan browser memastikan kolom fase wajib menerima fokus, Arrow Down membuka daftar, Escape menutupnya dan mengembalikan fokus, serta popup muat pada viewport 375 px. Model STS sintetis tersimpan pada simulator QA dengan SGC `001234`.

### Redesign lintas modul

Dashboard dan tujuh modul diperiksa pada viewport 320, 375, dan 1440 px tanpa gulir horizontal pada halaman. Pada 375 px, pemeriksaan mencakup form WO, Receiving & IQC, Packing list, AutoLine, verifikasi repair, Model Meter, Test Parameters, Activity log, dan Web Accounts. Shift 2 menampilkan 4.890 meter selesai, 47 NG terbuka, FPY 96,2%, dua baris hasil, dan satu antrean. Palet Eclipse Terang dan Orbit Gelap serta perubahan bahasa Indonesia dan Mandarin diperiksa di browser.

Pencarian halaman menerima fokus saat dibuka, menampilkan status hasil kosong, dan mengembalikan fokus ke tombol saat Escape. Ctrl+K, panah bawah, dan Enter diperiksa. Istilah `model meter` memprioritaskan Meter model dalam portal berbahasa Inggris. Hasil Packing list dapat dibuka dari pencarian dalam bahasa Inggris dan ditemukan dengan istilah Mandarin.

Form WO menampilkan rating dan SGC setelah model STS sintetis dipilih. Target 100 dalam mode FixedQuantity menghasilkan kuota awal 101. Simulator QA berhasil menyimpan WO dua unit, lalu pencarian Daily material request membawa nomor WO yang sama ke halaman MR. Build portal dan pemeriksaan sintaks runner lulus. Paket Playwright penuh terhenti saat Windows menolak peluncuran Edge dan Chromium headless dengan `spawn EPERM`.

### Pembukaan demo dan konfirmasi transaksi

Tombol demo berada sebelum KPI pada Dashboard. Di browser, tombol terlihat tanpa scroll pada viewport 1280 × 720 dan 375 × 812. KPI Dashboard berlabel data contoh. Uji demo berbahasa Inggris menjalankan penerimaan dan IQC sampai pengiriman. Packing ditahan saat unit NG, lalu laporan akhir menampilkan Output 2/2, NG terbuka 0, FPY 50%, dan 2 unit dikirim setelah retest dan OQC.

Simulator QA menolak IQC saat total tidak sesuai dan mempertahankan isian untuk diperbaiki. Setelah koreksi, surat jalan hilang dari antrean IQC sementara konfirmasi dan tautan detail tetap terlihat. Serah terima MR memberi fokus pada judul review, menahan jumlah 5 dari pengeluaran 4, dan membukukan 3 setelah konfirmasi penerimaan sebagian. Pemeriksaan API menunjukkan 7 tersisa di gudang, 1 masih dicadangkan, dan 3 diterima produksi. Riwayat berisi masing-masing satu transaksi IQC, pengeluaran, dan penerimaan.

Sebelum pilot produksi, jalankan uji scanner dan PLC di station target, putuskan jaringan saat transaksi menunggu konfirmasi, dan cocokkan hasil uji end-to-end dengan saldo serta riwayat audit. Gunakan durasi siklus station dan perangkat operator sebagai acuan penerimaan.

### Grafik, tabel, dan tindakan pada ikhtisar

Pada viewport 1280 × 720, grafik Dashboard lengkap dengan label, empat baris tabel lini, dan tombol demo terlihat tanpa scroll. Filter Shift 2 menampilkan dua baris, empat batang, 4.890 meter, dan FPY 96,2%. Tombol demo membuka Receiving & IQC melalui keyboard.

Ikhtisar Planning, Warehouse, Production, Quality, Engineering, Reports, dan Account Management masing-masing menampilkan grafik, sedikitnya satu tabel, serta satu tindakan utama di judul. Pada 375 px, halaman tidak meluap secara horizontal. Tabel lebar bergulir di dalam panel. Filter Android menampilkan satu baris akses aktif pada grafik dan tabel. Packing list membuka daftar dokumen dan rincian lokal di MES.

### Dashboard Production control

Preview build terbaru menampilkan judul **Production control** dan panel KPI serta grafik gelap. Tekan Enter pada Line 02, Shift 2 untuk menyorot baris dengan realisasi 1.950 dari target 2.000 meter. Filter Shift 2 menghapus sorotan lama, menyaring tabel menjadi dua baris, dan memperbarui output menjadi 4.890 meter. Grafik muat pada 320, 375, dan 1440 px. Pada 320 dan 375 px, gulir horizontal hanya terjadi di dalam tabel.

# Pemeriksaan portal PostgreSQL

Dari folder proyek dengan portal demo aktif, jalankan `node tests/e2e/portal-database.mjs http://127.0.0.1:47131`. Opsi `--api-only` menguji data dan pagination tanpa browser. Pengujian browser memicu kegagalan layanan, mengganti bahasa pada pesan yang sedang terbuka, membandingkan animasi normal dengan reduced motion, lalu mengulangi permintaan. [Skrip regresi](../../tests/e2e/portal-database.mjs)
