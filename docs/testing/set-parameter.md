# Web UI MES · Set Parameter

## Kode otomatis dan hak mengubah data

Jalankan `node tests/e2e/record-permissions.mjs http://127.0.0.1:47138 http://127.0.0.1:47139` pada dua instance portal yang memakai database QA yang sama. Instance pertama memakai akun demo dengan izin tulis, instance kedua memakai akun aktif tanpa izin. Pengujian membuat data fixture dan menolak port portal utama.

Skenario mencakup enam kode otomatis, pengiriman ganda, konflik versi, arsip atribut dengan snapshot historis, modifikasi BOM dan rute draf, penolakan akses API, dan pembatalan MR serta WO. Periksa pula bahwa tombol yang memerlukan izin menghilang atau dinonaktifkan pada sesi baca-saja.


## Master Data Produk dan Model Produk

Pilih Panduan di toolbar untuk melihat alur Engineering dan contoh kWh Meter serta DCU. Setiap atribut bawaan memiliki keterangan fungsi tepat di bawah judul editor. Pada Tambah keluarga, nama adalah label yang dilihat pengguna dan kode adalah identitas permanen. Pada desktop, pastikan input nama dan kode sejajar. Pada layar ponsel, periksa urutan nama lalu kode. Escape atau Batal menutup dialog dan mengembalikan fokus ke tombol pembukanya.

Di Engineering → Model & proses → Master Data Produk, pilih keluarga kWh Meter dan atribut Jumlah fase untuk melihat konfigurasi 1 dan 3 fase. Untuk keluarga baru, tambahkan kode dan nama keluarga, lalu tentukan atribut, jenis isian, satuan, kewajiban pengisian dan pilihan yang diizinkan. Di Model Produk, pilih keluarga sebelum mengisi spesifikasi. Periksa bahwa DCU menampilkan catu daya dan kapasitas serta bahwa fase dan profil STS hanya diminta pada meter.

Daftar protokol DCU dimulai kosong. Pilih keluarga DCU, cari Protokol komunikasi, lalu ketik nama protokol sesuai dokumen perangkat. Tekan Enter atau Tambah untuk memasukkannya ke daftar. Buka Pratinjau di Model Produk, periksa pilihan, lalu tekan Simpan atribut. Muat ulang dan periksa kembali nilainya.

Untuk memeriksa editor pada database QA, cari `phases` pada daftar kWh Meter. Ubah satu pilihan, pindah atribut, kembali, lalu pilih Batalkan perubahan. Kedua pilihan awal harus kembali dan tombol simpan menjadi nonaktif. Pada panel sempit, buka pemilih atribut di atas editor untuk mencari kode yang sama. Ganti bahasa portal dan pastikan nama atribut bawaan mengikuti bahasa aktif.

Jalankan `node tests/e2e/product-master.mjs http://127.0.0.1:47138` terhadap portal QA dengan salinan database. Uji ini menyimpan keluarga, atribut dan model, menolak pilihan tidak aktif, memeriksa konflik versi, lalu membaca kembali revisi lama setelah konfigurasi diubah. Gunakan `tests/e2e/engineering-api.mjs` pada salinan yang sama untuk memeriksa BOM, spesifikasi PLN, rute dan keterikatan WO.

Navbar atas memuat Planning, Warehouse, Production, Quality, Engineering dan Reports. Modul Set Parameter memuat tiga editor dengan tautan antarbagian. Profil dan revisinya disimpan di IndexedDB pada browser dan alamat portal yang digunakan. Formulir yang sedang diedit dipulihkan di tab yang sama. Menyimpan menghasilkan revisi draf. Penerbitan ke server dan penerapan ke perangkat merupakan tahap integrasi berikutnya.

| Submenu | Alur yang bisa dicoba | Acuan |
| --- | --- | --- |
| [Resep & titik uji](http://127.0.0.1:47131/#set-parameter/resep) | Isi model, susun urutan item, pilih fitur/status, FCT, ModelTest 22 kanal, ErrCheck atau Calibration. Pada fitur, isi status harapan. Pada pengukuran, isi batas dan parameter sesuai jenis. | FunPlanItemInfoList, frmSetPara dan pemetaan schema station MES. |
| [Station & bench](http://127.0.0.1:47131/#set-parameter/station) | Atur station, tipe bench, jumlah slot, fase, port bench/RS-485/optik/inframerah, empat port cadangan dan waktu bench. Pilih manual atau pemicu PLC. | frmNewparaSetup dan profil operasi station MES. |
| [Rute & kontrol](http://127.0.0.1:47131/#set-parameter/alur) | Pilih model dan process plan. Buka prosedur, subproses, lalu Function Plan. Model baru dapat memakai alur kosong atau 27 proses lini MES. | Layar ProductModel → Technics dan contoh HXE12CP yang dibuka di PIMS. |

Resep disaring menurut model meter saat diikat ke proses. Relasi menunjuk ID profil dan revisi tertentu. Menyalin revisi membuat profil terpisah. Konflik simpan dari dua tab memerlukan pembukaan revisi terbaru. Nama controller dan referensi handshake adalah data konfigurasi draf.

## Contoh yang diperiksa di PIMS

Pilih **HXE12CP → HXE12-1 Technical process plan → Inspection → Err cek**. Pada contoh model, Inspection memakai Control 0 dengan urutan 600. Err cek memakai Control 1 dengan urutan 610 dan function software powerchecksoftware. Function Plan bertipe IEC menampilkan Plan Detail, Parameter List, Row Parameter List dan Model Test. Ketiga daftar data kosong pada contoh tersebut. Salinan lokal memuat struktur yang diamati.

Operator dapat mengatur kontrol 0–4 per prosedur atau subproses. Label PIMS untuk 3 dan 4 adalah Control (Qty) dan Control (Inspection). Perilaku penolakan, perhitungan kuantitas, pihak yang berwenang dan dampaknya pada penyelesaian unit masih memerlukan konfirmasi produksi/QC. Revisi menyimpan parameter di browser. Pengguna dapat mengikat Function Plan tersimpan dari model yang sama ke revisi tertentu, atau memakai salinan untuk perubahan.

## Hubungan dengan order, repair dan laporan

| Layar PIMS yang dibuka | Hasil observasi | Acuan pada MES v1.0 |
| --- | --- | --- |
| Order → ProductionOrders | Daftar menampilkan nomor dan nama order, kuantitas, tanggal order dan target, batas awal/akhir barcode dan status. | PIMS-010/075/080, keputusan MES-D01 tentang pemilik master WO. |
| Order → OrderTechnics | Order membuka detail model, Technicsflow, spesifikasi meter dan rentang nomor. Pohon memperlihatkan plan, prosedur dan subproses. Cabang HXE12CP di sini memperlihatkan SMT sebagai prosedur pertama. Contoh di ProductModel memakai OtherProcess. | PIMS-008/009/010. Operator harus dapat menelusuri revisi rute yang dikunci saat WO dirilis. Mekanisme salin atau override legacy masih perlu diuji. |
| System → Process, Function, Equipment | Master proses memuat kode, nama dan departemen. Function mencantumkan fungsi software dan versi. Equipment mengaitkan peralatan dengan lini, proses, dan station. | Definisi master proses dan pemetaan station pada MES-115/116 serta inventaris perangkat MES-D03. |
| Quality → Send Repair / Repair Complete | Pengiriman menggunakan barcode, kode proses dan gejala. Penyelesaian menampilkan penyebab, petugas dan ReturnProcess. | PIMS-021/022 dan MES-D04. Kasus uji perlu mencatat tahap tujuan dan pass yang masih berlaku setelah retest. |
| Report → Process Report | Laporan per order dan proses memiliki kolom target, produksi, pass, fail dan sisa. | Rekonsiliasi per order/proses perlu membedakan unit dari percobaan uji ulang. |

Layar tersebut diperiksa secara baca-saja. Penerimaan web mencakup simpan dan baca ulang data transaksi serta revisi yang terikat ke WO. Eksekusi perintah perangkat dan integrasi fisik dengan packing HMS berada di luar cakupan [penerimaan MES web](README.md#penerimaan-mes-web). Catatan ini mendokumentasikan observasi dan hasil uji UI lokal.

## Navigasi antar-menu di simulator

| Mulai di | Aksi dan hasil yang bisa diperiksa |
| --- | --- |
| Planning → Work Orders → Daftar WO | Pilih WO untuk membuka OrderTechnics. Unit yang dibuka dari daftar atau trace membawa nomor WO dan barcode asal. Daftar mencakup WO dari 100 unit terkini beserta ikatan yang sudah tersimpan pada browser ini. |
| Planning → Work Orders → Rute per WO | Pilih salah satu revisi rute tersimpan yang sesuai dengan model WO. Tombol Material Release membuka halaman Warehouse dengan nomor WO asal. Ikatan di IndexedDB menunjuk satu ID dan revisi. WO model sama dapat memakai revisi berbeda, dan pembuatan revisi baru tidak mengubah WO terdahulu. |
| Rute per WO → Engineering | Buka prosedur atau Function Plan, pilih **Lihat revisi rute model** dan kembali. Nomor WO, revisi dan proses terpilih ikut pada tautan. Jika rute belum ada, **Atur rute model** membuka katalog untuk model WO tersebut. |
| Engineering → Model & proses | Pilih kode atau fungsi untuk membuka langkah terkait pada revisi model. Daftar berasal dari rute lokal dan satu contoh PIMS. Engineering → Parameter pengujian membuka editor station dan bench. |
| Reports → Hasil per WO → Quality | Laporan menghitung unit dengan hasil STATUS_READY pada 100 unit terakhir simulator. Angka NG membuka daftar barcode NG untuk WO yang dipilih. Trace barcode menyediakan tautan kembali ke WO. |

[Contoh OrderTechnics](http://127.0.0.1:47131/#work-order/technics?contoh=1) memperlihatkan WO sintetis yang memakai template model HXE12CP. Membuka contoh tidak membuat transaksi WO. Pengikatan ini tersedia sebagai simulasi Web UI lokal. Kontrak release WO, eksekusi fisik dan sinkronisasi HMS mengikuti verifikasi produksi.

## Uji browser

Pada 20 November 2026, **20 dari 20 kelompok uji lulus**, termasuk pengikatan dua WO, WO → MR → registrasi unit, dan navigasi lintas modul pada ponsel. [Hasil eksekusi](../../tests/e2e/artifacts/web-m1-8f8f45ea-2df9-4370-ba26-74eff9eef4e2/result.json) · [Navbar dan Warehouse](../../tests/e2e/artifacts/web-m1-8f8f45ea-2df9-4370-ba26-74eff9eef4e2/warehouse-navbar.png) · [Tampilan rute WO](../../tests/e2e/artifacts/web-m1-8f8f45ea-2df9-4370-ba26-74eff9eef4e2/ordertechnics-wo.png) · [Tampilan Function Plan](../../tests/e2e/artifacts/web-m1-8f8f45ea-2df9-4370-ba26-74eff9eef4e2/technics-function-plan.png) · [Tampilan alur](../../tests/e2e/artifacts/web-m1-8f8f45ea-2df9-4370-ba26-74eff9eef4e2/parameter-alur.png) · [Tampilan ponsel](../../tests/e2e/artifacts/web-m1-8f8f45ea-2df9-4370-ba26-74eff9eef4e2/parameter-ponsel.png)

Dari root proyek, gunakan [panduan penyiapan browser](README.md), lalu jalankan:

```powershell
npm.cmd --prefix apps/portal run build
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD 'build/playwright'
$env:MES_BROWSER_CHANNEL = 'headless-shell'
node tests/e2e/web-m1.mjs --parameters
```

[Skrip pengujian modul](../../tests/e2e/parameters.mjs) memeriksa navigasi, kelima jenis item, urutan, nilai nol, batas tidak valid, mode operasi, kontrol proses, pengikatan revisi, pemulihan formulir dan konflik antar-tab. Browser uji menggunakan data QA terisolasi. Setiap eksekusi menghasilkan `result.json`, `parameter-alur.png` dan `parameter-ponsel.png` di `tests/e2e/artifacts/`. Verifikasi hardware memerlukan bench serta profil produksi yang disahkan.



## Engineering PostgreSQL dan identitas PLN

Dari **Engineering → Models & Processes → Meter model**, tambahkan model atau buka nomor revisinya. Form menyimpan spesifikasi teknik, kode PLN dan prefiks tambahan ekspor sebagai teks. SGC dan KRN mengikuti pilihan STS. Detail Model menampilkan BOM, rute, prosedur, langkah, Flow Control, Function Plan, titik ukur dan station yang terikat. Revisi yang dirilis dapat disalin menjadi draf. Perubahan batas pada draf menghasilkan revisi resep tersendiri dan mempertahankan keterikatan WO lama. Nomor seri dan barcode untuk tipe baru memerlukan seri identitas yang telah disetujui. Perangkat lunak packing HMS yang terpasang masih menggunakan masternya sendiri.

Pengujian regresi pada database fixture mencakup pemisahan WO A/B, konflik penyimpanan, serta dua sampel accuracy dan hasil PASS yang terikat ke revisi B. Jalankan `tests/database/engineering-revision.sql` melalui psql pada dump demo. Skrip menggunakan transaksi dengan rollback. Uji HTTP `node tests/e2e/engineering-api.mjs <URL-portal-QA>` dan uji browser `npm run test:engineering -- --qa-url=<URL-portal-QA>` (dari tests/e2e) memerlukan salinan database demo tersendiri karena membuat dokumen uji. URL QA harus menggunakan loopback dan port selain 47131.

Contoh dokumen Jimatek HXE128-KP memiliki 16 kolom. Data Engineering meliputi tipe, sertifikasi material, SPLN, pengawatan, sensor dan relai, tegangan, arus, frekuensi, konstanta, kelas dan SGC. Serial lengkap, box, nomor produksi, tanggal produksi dan masa garansi berasal dari transaksi. Kode PLN digunakan untuk menyusun serial lengkap. Konfirmasi pemetaan tipe dan sertifikat sebelum mencetak label produksi.

Portal menyediakan spesifikasi yang sama saat memilih konfigurasi WO, membuka detail WO, menelusuri barcode unit dan melihat katalog Spesifikasi Jimatek di Warehouse. Modul lain dapat menggunakan `GET /api/v1/engineering/meter-specification` dengan satu parameter. `type` membaca revisi rilis terbaru dari tipe aktif. `revision` membaca revisi tertentu yang telah dirilis. `work_order` dan `barcode` membaca revisi yang terikat pada transaksi. Uji HTTP di atas merilis revisi dengan kode PLN baru dan memeriksa bahwa WO serta barcode lama tetap membaca spesifikasi semula. Periksa juga bahwa kode dengan nol awal tetap utuh, data yang belum dicatat ditandai sesuai bahasa portal, dan konfigurasi STS hanya tampil untuk tipe STS.
