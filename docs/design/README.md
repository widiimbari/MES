# Desain pilot MES

## Portal operasional

### Tampilan dan gerak lintas modul

Dashboard, Planning, Warehouse, Production, Quality, Engineering, Reports, dan Manajemen Akun memakai penanda modul aktif, hierarki judul, token tema, dan komponen tabel yang sama. Jarak sisi halaman mengikuti lebar layar, dari 16 px di ponsel hingga 32 px di desktop. Navigasi, judul, dan tabel mengikuti batas yang sama. Panjang teks pengantar dibatasi agar mudah dibaca. Perubahan alur kerja diterapkan per modul. Engineering menjadi modul pertama, dimulai dari pemilihan model dan langkah proses serta pemeriksaan revisi rute per WO. Master Data berada di akhir submenu.

Saat berpindah halaman, konten masuk dari bawah dalam 160 ms dan fokus menuju judul. Panel yang dibuka mengikuti gerak yang sama. Kontrol merespons interaksi dalam 120 ms. Preferensi pengurangan gerak mempertahankan penanda pilihan, fokus, dan teks tanpa perpindahan visual. Pergantian halaman tabel mempertahankan posisi tabel dan fokus pada kontrol.

Tabel berbagi komponen `Grid`. Daftar pendek cukup menampilkan jumlah hasil. Jika data dapat dibagi ke beberapa halaman, footer menampilkan rentang hasil, pilihan ukuran, dan navigasi. Daftar panjang menyediakan masukan nomor halaman. Nomor halaman dan filter untuk register operasional dikirim ke API.

Portal lokal membaca data operasional melalui API PostgreSQL. Database demo menjadi sumber contoh untuk verifikasi dari WO hingga pengiriman. Halaman membedakan daftar yang berhasil dibaca dan kosong, integrasi yang belum tersedia, serta kegagalan layanan yang dapat dicoba kembali. Skenario dengan data di browser tersedia pada build simulator tersendiri.

Bahasa awal portal adalah Inggris. Pesan validasi, kesalahan API, konfirmasi dan tombol pemulihan mengikuti bahasa aktif, termasuk ketika operator menggantinya saat pesan terbuka. Umpan balik memakai animasi masuk selama 160 ms. Pada preferensi reduced motion pesan muncul langsung. Nomor WO, seri dan barcode mempertahankan isi persis yang tercatat. [Kriteria dan pengujian portal](../testing/database-demo.md)

Pemilik produk memilih **Hitam Editorial Ink** pada 20 November 2026. Acuan tampilan ada di [frame hitam](https://www.figma.com/design/gdtXoKTvdXMUB9Hkc183P2/Untitled?node-id=11-1406). [Prototipe alur pilot](https://www.figma.com/design/gdtXoKTvdXMUB9Hkc183P2/Untitled?node-id=21-4) memiliki sembilan frame dengan 13 transisi. [Sesi desain](codex://threads/01a1c386-b724-75a2-9cf4-cda907679b82) memuat konteks historis.

| Pemakaian | Warna |
| --- | --- |
| Bar aplikasi, teks utama, tombol utama | #18181B |
| Kanvas dan panel | #F4F4F2 dan #FFFFFF |
| Teks sekunder, fokus | #52525B |
| Garis dan kontrol sekunder | #D4D4D8 dan #E4E4E7 |
| Hasil proses | Hijau PASS, merah TEST_NG, kuning untuk perhatian atau pemulihan. Setiap state memiliki teks. |

| Pasangan warna pada simulator | Teks | Latar | Kontras |
| --- | --- | --- | --- |
| Tombol utama | #FFFFFF | #18181B | 17,72∶1 |
| Keterangan di kanvas | #52525B | #F4F4F2 | 7,02∶1 |
| Badge PASS pada portal | #245C3B | #DFF3E7 | 6,79∶1 |
| Badge TEST_NG pada portal | #822D41 | #FAE5E9 | 7,27∶1 |
| Hasil menunggu sinkronisasi di station | #795100 | #FFFFFF | 7,02∶1 |

Portal PPIC mendaftarkan unit, station menjalankan satu fitur simulasi, dan QC membuka trace. Selesai lokal dan diterima server mempunyai pesan berbeda. REFUSED adalah peristiwa sebelum uji. PRC-06 pada diagram adalah Loading Arm Unit. Layar uji PRC-09 merupakan ilustrasi Functional Unit. Empat slot, angka throughput dan jenis alat pada mockup memerlukan konfirmasi pilot. Shell operator rilis awal menggabungkan beberapa frame status menjadi satu layar agar barcode tetap berada dalam konteks.

Kesembilan layar menggunakan komponen tombol utama Ink dengan label 15 px dan tinggi 48 px. Pemeriksaan 85 label yang terlihat di prototipe terhadap fill solid di belakangnya menghasilkan rasio kontras terendah 7,15∶1 pada label PASS. Pengukuran ini berlaku untuk frame pilot di Figma.

Operator perlu menguji keterbacaan, keyboard/scanner, DPI, fokus dan ukuran sentuh pada PC station sebelum penerimaan produksi.

![Frame hasil uji diterima dari prototipe Figma](station-hasil-diterima.png)

## Implementasi backend lokal

Pembagian schema, kontrak transaksi WO dan material, serta pengaturan aktor pengembangan tercantum dalam [spesifikasi API inti](api-core.md). Login web/HRIS dan autentikasi station akan dikerjakan sebelum pilot bersama. Pratinjau web saat ini masih menggunakan simulator.

## Navigasi portal pabrik

Navbar atas membuka Dashboard dan tujuh modul. Setiap modul dan bagian memiliki halaman sendiri. Bagian dengan beberapa halaman membuka daftar halaman di bawah tombolnya. Nama menu mengikuti pekerjaan pengguna. Nama teknis PIMS tetap dipakai pada kolom dan parameter yang membutuhkannya.

| Modul | Bagian dan halaman utama |
| --- | --- |
| Planning (PPIC) | Work Orders memuat Daftar WO, Buat WO, MR Harian dan Rute per WO. Rencana produksi membuka jadwal dan job. |
| Warehouse → Raw Material | Memuat Incoming & IQC, Stok & BOM, Material Release, Retur & Penggantian, Mutasi Stok dan Pemasok. |
| Warehouse → Finished Goods | Memuat Produk dan serial, Packing list, Pengiriman barang jadi, Produk SPKLU dan Spesifikasi Jimatek. Packing list menampilkan isi box, pallet dan serial. Quality menggunakan daftar ini sebagai referensi UST. Packing master/detail dan WO khusus SPKLU dibuka dari halaman terkait. |
| Warehouse → Denah Gudang | Bagian khusus dengan halaman Denah Raw Material dan Denah Finished Goods. |
| Production | Overview memuat alur kerja dan Production Output per tanggal, area dan shift. Pelaksanaan berisi Terima Material (MR), Mulai Produksi dan Verifikasi unit. Material Lini berisi Stok lini produksi serta Kehilangan & Penggantian. Stations berisi Alur Produksi & AutoLine, Laser Validation, Test Station dan Repair Station. |
| Quality | Overview menampilkan hasil uji dan pintasan antrean. Inspeksi berisi Proses (PQC), Barang Jadi (OQC), dan UST Jimatek. Antrean IQC ada di Warehouse → Raw Material → Incoming & IQC. NG & Perbaikan berisi Unit NG dan Verifikasi perbaikan. Penelusuran berisi Telusuri unit dan Hasil uji PIMS. Laporan Mutu berisi FPY & Pass Rate dan Laporan PPM. |
| Engineering | Rute model & proses membuka editor rute dan kontrol. Rute per WO menampilkan revisi yang dipakai order dan pilihan pembanding. Konfigurasi Uji mengumpulkan resep, station, dan rilis. Master Data berada terakhir untuk produk, model, proses, dan fungsi uji. |
| Reports | Ringkasan produksi serta hasil uji per WO. |
| Account Management | Akun Web, Operator Desktop, Akses Android, serta Peran & Izin. |

PPIC membuat WO untuk seluruh target dan mengajukan MR per hari produksi. Gudang mencatat pengeluaran per material dan produksi memeriksa jumlah fisik saat serah terima. Halaman kedua pada Terima Material (MR) menampilkan alokasi barcode dan serial per WO beserta konteks MR yang dibuka. Daftar maupun detail WO menyediakan akses langsung ke MR. Tautan lokal mempertahankan konteks WO sampai registrasi unit. Material Release di Warehouse membuka transaksi simulator yang terkait dengan WO Planning. Pemindahan nomor WO lintas aplikasi dan verifikasi stok memerlukan kontrak integrasi MES-D01.

**Dashboard → Coba alur end-to-end** membuka satu skenario UI pada rute Warehouse, Planning, Production, Quality, dan Reports yang sudah ada. Referensi lot, WO, MR, dan packing list bisa dibuka kembali dari tiap tahap. Laporan demo menghitung Output, NG terbuka, FPY, dan unit dikirim dari transaksi contoh dalam tab tersebut. Trace memilih serial dan membuka tahap terkait. Skenario memakai satu komponen PCB dan satu jenis uji sebagai cakupan walkthrough. [Kriteria pengujian demo](../testing/README.md#demo-pabrik-dari-barang-masuk-sampai-pengiriman).

### Acuan HMS dan perpindahan antarbagian

Pemetaan Web UI mengacu pada 27 entri di `hms-frontend/lib/navigation-registry.ts` dari checkout server HMS, revisi `ab73e94`. Warehouse menyumbang 6 entri, Production 6, Quality 8 dan Inventory 7. Detail per kiriman, unit atau packing list dibuka dari record induknya. Halaman MES memakai transaksi simulator atau data contoh yang ditandai di layar. Penyambungan data operasional memerlukan kontrak dan uji integrasi.

| Pekerjaan | Alur pengguna |
| --- | --- |
| Material datang | Warehouse membuat penerimaan. Petugas gudang dan IQC melanjutkan surat jalan yang sama. QC dapat membuka daftar kiriman dari menu inspeksi. |
| Produksi butuh material | PPIC membuat MR harian pada WO. Gudang mencatat jumlah yang keluar per material. Produksi mencatat jumlah diterima dan melihat selisih terhadap pengeluaran. |
| Material perlu diganti | Production membuka kontrol stok dan permintaan pengganti. Warehouse memeriksa retur, menyetujui permintaan dan mencatat pengeluaran saat material diserahkan. |
| Uji dan perbaikan | Operator membuka Test Station atau Repair Station. Quality membuka temuan PQC, antrean verifikasi perbaikan atau hasil uji sesuai pekerjaannya. |
| Pemeriksaan dan pengiriman barang jadi | Quality membuka sesi sampling OQC. Gudang membuka packing list dan data pengiriman dari Finished Goods. Tautan ini membantu penelusuran. Syarat pelepasan pengiriman per produk perlu dikonfirmasi sebelum integrasi transaksi. |

### Aturan penerimaan bahan

Aturan disandingkan dengan formulir penerimaan dan `hms-backend/src/modules/warehouse/incoming/incoming.service.ts` pada revisi server di atas.

| Tahap | Aturan dan hasil |
| --- | --- |
| Registrasi → `DRAFT` | Form meminta nomor surat jalan, pemasok dan setidaknya satu baris material dengan jumlah pesanan positif. Nomor PO dan foto surat jalan opsional. |
| Gudang → `QTY_CHECKED` | Catat jumlah fisik seluruh baris. Sistem merekam petugas serta waktu pemeriksaan. Stok baru bertambah saat IQC selesai. |
| IQC → `COMPLETED` | Cek kuantitas harus selesai terlebih dahulu. Semua baris harus diperiksa tepat sekali dalam kiriman hasil. Untuk tiap baris, diterima + ditahan + ditolak harus sama dengan jumlah fisik dan jumlah sampel tidak boleh melebihi jumlah fisik. |
| Pembukuan | Jumlah diterima menambah on-hand, sedangkan jumlah hold dan reject menambah saldo masing-masing. Pemeriksa dan waktu IQC tercatat. Pembaruan pemeriksaan berikutnya ditolak setelah IQC selesai. |

Contoh untuk 100 komponen yang datang dengan 94 diterima, 4 ditahan, dan 2 ditolak. Setelah IQC selesai, stok on-hand bertambah 94, saldo hold bertambah 4, dan saldo reject bertambah 2. Contoh ini menunjukkan perubahan saldo untuk satu penerimaan.
## WO, identitas unit dan MR harian

1. Engineering mendaftarkan tipe meter beserta kode tipe, model, jumlah fase, profil STS atau non-STS, dan spesifikasi teknis. Tipe di simulator memiliki definisi tetap agar riwayat WO dapat ditelusuri.
2. PPIC memilih tipe dan mengisi target total WO. Saat WO disimpan, simulator membuat satu barcode dan satu serial per unit dalam satu transaksi. WO dapat berdiri sebelum ada MR.
3. PPIC membuat MR untuk tanggal dan target produksi harian. Satu WO dapat mempunyai beberapa MR. Simulator menghitung kebutuhan tiap material dari BOM aktif untuk tipe pada WO. MR menyimpan revisi dan jumlah yang diminta pada saat pembuatannya. Target meter dan jumlah komponen dicatat terpisah.
4. Gudang mencatat jumlah fisik yang dikeluarkan per baris. Produksi kemudian memasukkan jumlah fisik yang diterima. Selisih ditampilkan sebagai jumlah diterima dikurangi jumlah keluar. Kuantitas permintaan, pengeluaran, dan penerimaan tetap dapat diperiksa.
5. Perubahan tahap MR tidak menghasilkan identitas unit baru. Mutasi persediaan operasional masih dicatat di HMS. Simulator mempunyai saldo dan riwayat mutasi lokal untuk uji alur.

**Pengendalian nomor.** Seluruh WO dan kedua profil serial berbagi alokasi dalam satu database simulator. Database menerapkan kunci unik pada barcode dan pada serial. Pengiriman ulang WO dengan isi sama mengembalikan WO dan alokasi semula. Perubahan isi pada nomor WO yang sudah dipakai ditolak. Kegagalan di tengah alokasi membatalkan transaksi. Unit dari registrasi lama tetap dicocokkan ketika mengalokasikan nomor.

**Sebelum produksi.** Pemilik proses akan mengonfirmasi panjang, susunan digit, prefiks, serta aturan pemeriksaan barcode dan serial per profil. Format simulator hanya untuk pengujian. Aktivasi produksi memerlukan satu sumber alokasi, rekonsiliasi dengan nomor lama dari PIMS/HMS/packing, serta bukti audit pengguna dan pemulihan tanpa pemakaian ulang nomor.
## Raw Material dan master tipe meter

Master spesifikasi berada di **Engineering → Master Data → Model produk**. Kode tipe mengikat model, fase, profil serial dan spesifikasi tambahan. Planning memilih satu kode pada WO. Warehouse menyimpan BOM per kode dan revisi. MR dan serah terima, trace barcode di Quality, dan hasil per WO di Reports membuka spesifikasi yang sama. Untuk registrasi lama yang belum memiliki kode tipe, nama model tetap ditampilkan.

### Urutan penyiapan Engineering

Mulai dengan satu model pilot dan satu lintasan uji yang bisa diamati. Model dan station pilot fisik menunggu pilihan Engineering. Gunakan identitas tipe meter yang sama saat menghubungkan Planning dan konfigurasi produksi.

| Urutan | Buka di Engineering | Keputusan yang dicatat |
| --- | --- | --- |
| 1 | Rute model & proses → Rute per model | Pilih model. Bila spesifikasi perlu diperbarui, buka Master Data → Model produk. Konfirmasi kode tipe, fase, tegangan, arus, kelas ketelitian, dan profil serial STS atau non-STS dari spesifikasi model. |
| 2 | Rute model & proses → Rute & kontrol | Susun prosedur sesuai lintasan model. Untuk setiap langkah, catat urutan, syarat mulai, hasil yang dicatat, serta keputusan lanjut, tahan, atau kembali. Pakai 27 proses lini sebagai bahan draf. Verifikasi arti Flow Control PIMS pada proses yang dipilih sebelum menerapkannya sebagai aturan runtime. |
| 3 | Resep & titik uji dan Station & bench | Gunakan hasil yang diharapkan untuk pemeriksaan fitur atau status. Tambahkan titik ukur, satuan, dan batas pada proses pengukuran seperti kalibrasi atau accuracy. Tautkan revisi resep dan profil station pada langkah yang menggunakannya. Langkah perakitan yang hanya mencatat penyelesaian dapat draf tanpa resep ukur. |
| 4 | Rilis konfigurasi | Periksa rute, Flow Control, station, resep, dan Function Plan pada tiap langkah. Coba satu unit melalui jalur lulus, tahan, dan ulang uji bila berlaku, lalu konfirmasi bukti pilot sebelum publikasi. |

Sesudah memilih WO di **Engineering → Rute per WO**, periksa revisi terikat dan urutan langkahnya. Bila ada revisi rilis lain pada model yang sama, pilih sebagai pembanding. Planning menetapkan rute saat membuat WO. Membuka pembanding mempertahankan penugasan WO yang sedang ditinjau.

Untuk station AutoLine, konfirmasi bersama tim lini siapa yang memicu pekerjaan, bagaimana unit dan job dikenali, serta sinyal mulai, selesai, dan gangguan yang disepakati dengan PLC. Catat apakah eksekusi dilakukan operator, perangkat lunak station, atau PLC. Draf preview menampilkan keterkaitan yang tercatat per langkah. Baris dengan tautan kosong belum menyatakan kelayakan produksi. Portal PostgreSQL membuka detail dari revisi model. Engineering menyimpan kode PLN, acuan SPLN, sertifikasi dan profil STS pada revisi itu. Planning mengikat WO ke revisi model dan rute terpilih. Daftar produk FG dan packing list MES membaca identitas melalui unit yang dikemas. Perubahan batas pengukuran pada rute yang telah dirilis memerlukan draf rute dan revisi resep baru.

Menu Raw Material mengacu pada registry HMS `ab73e94` dan mengikuti urutan penerimaan, persediaan, pengeluaran, retur, dan riwayat. **Stok & BOM** memisahkan tab stok bahan baku dan BOM per tipe meter. Master material dan pemasok tersedia di simulator. Retur dan penggantian memakai riwayat dan form per lot pada simulator contoh.

| Peristiwa | Perubahan di simulator |
| --- | --- |
| Incoming dan cek fisik | Pilih pemasok dan material terdaftar. Catat jumlah fisik. Saldo tetap sampai IQC selesai. |
| IQC selesai | Jumlah diterima menambah on-hand. Hold dan reject tersimpan di saldo terpisah. |
| PPIC mengajukan MR | Kebutuhan per material = target harian × jumlah per meter × (1 + scrap/100), dibulatkan ke atas ke empat desimal. MR merekam revisi BOM. Target kumulatif MR dibatasi oleh target WO. |
| Gudang menyetujui lalu mengeluarkan | Persetujuan tidak mengubah stok. Pengeluaran mencadangkan jumlah aktual. Tersedia = on-hand − dicadangkan. |
| Produksi mengonfirmasi | Jumlah diterima mengurangi on-hand dan menambah saldo diterima produksi. Selisih kurang tetap dicadangkan untuk rekonsiliasi. Portal menahan jumlah yang melebihi pengeluaran dan menampilkan selisih untuk diperiksa. Penutupan selisih di Warehouse masih berupa pratinjau. |
| Mutasi Stok | IQC, cadangan MR, dan serah terima mencatat dokumen, waktu, material dan perubahan saldo. Pengiriman ulang identik tidak membukukan mutasi kedua. |

HMS memakai BOM aktif per tipe serta status MR REQUESTED → APPROVED → ISSUED. Pada revisi yang diperiksa, pengeluaran MR di HMS hanya memutakhirkan status dan pemetaan. Pemindahan saldo per material saat penerimaan produksi adalah penyesuaian MES sesuai alur yang diminta. Data BOM operasional dan stok awal pabrik memerlukan pemetaan tersendiri.

## Tema portal dan mode tampilan

Tombol **Display preferences** di navbar membuka pengaturan bahasa, tema, dan mode. Bawaan portal adalah **Eclipse · Terang**, pengembangan dari konsep Hitam Editorial Ink. Preferensi disimpan di browser. PASS, TEST_NG, dan umpan balik formulir mengikuti token semantik mode Terang atau Gelap dan selalu ditampilkan dengan teks.

| Tema | Navbar terang / gelap | Aksi Terang | Kanvas Terang | Aksi Gelap | Kanvas Gelap |
| --- | --- | --- | --- | --- | --- |
| Eclipse | #19191C / #111113 | #303035 | #F6F4F1 | #E8E3DB | #19181B |
| Orbit | #102142 / #0D1830 | #214CB8 | #EFF4FC | #A6BCFF | #111D33 |
| Nebula | #251830 / #18101F | #673B98 | #F8F3FA | #D9B8F3 | #1C1424 |
| Aurora | #162B24 / #0F1D17 | #246046 | #F3F7ED | #B1DCBC | #15231B |

| Tema | Aksen logo dan menu aktif | Grafik realisasi | Grafik target |
| --- | --- | --- | --- |
| Eclipse | Champagne `#E4C9A4` | Grafit atau perak | Tembaga |
| Orbit | Sian `#9ADCF8` | Kobalt atau biru muda | Biru kehijauan atau sian |
| Nebula | Lavender `#D9B8F3` | Violet atau ungu muda | Mauve atau merah muda lembut |
| Aurora | Pistachio `#D2E6AA` | Hijau zamrud atau mint | Zaitun atau kuning kehijauan |

Grafik Quality memakai hijau untuk PASS, merah untuk NG, serta abu-abu untuk pending di setiap tema. Warna kuning pada status menandai kondisi yang perlu diperhatikan. Grafik Dashboard memperlihatkan realisasi dengan batang solid dan target dengan batang berbingkai. Reports memakai penanda target berbingkai agar terlihat di atas batang realisasi.

Gunakan `@theme inline` untuk memetakan peran warna Tailwind CSS ke variabel palet yang dipilih lewat `data-theme` dan `data-appearance`. Grafik Reports memakai satu skala meter untuk seluruh WO yang lolos filter. Batang menampilkan realisasi, garis vertikal menandai target, dan tabel menyediakan angka lengkap. Lihat [desain portal](https://www.figma.com/design/gdtXoKTvdXMUB9Hkc183P2/Untitled?node-id=33-13), [handoff tema](https://www.figma.com/design/gdtXoKTvdXMUB9Hkc183P2/Untitled?node-id=33-2176), dan [perbandingan grafik per tema](https://www.figma.com/design/gdtXoKTvdXMUB9Hkc183P2/Untitled?node-id=34-2652).

### Beranda MES

Menu **Dashboard** dan logo membuka **Production control**. Hero menampilkan Output sebagai angka saja. Grafik dan tabel membandingkan hasil per WO dengan target MR pada tanggal produksi. Memilih batang menyorot WO yang sama di tabel. Antrean saat ini merangkum MR siap dikeluarkan, pengeluaran menunggu penerimaan, serta unit dengan kasus mutu terbuka.

Penyusunan KPI dan akses ke detail merujuk pada dashboard presentasi serta eksplorasi IBM Carbon. Susunan metrik produksi dan tabel eksekusi merujuk pada contoh Operator Dashboard di Siemens Opcenter. [IBM Carbon Dashboards](https://www.carbondesignsystem.com/building-blocks/data-visualization/dashboards) · [Siemens Opcenter Intelligence Cloud](https://static.sw.cdn.siemens.com/siemens-disw-assets/public/6MZMwbgGYSLkY4DlJYM7OO/en-US/Siemens-SW-Opcenter-Intelligence-Cloud-FS-85480-D2.pdf)

Avatar di navbar membuka akun Web simulasi dan pintasan ke Manajemen Akun, Peran & Izin, Log Aktivitas, serta Preferensi Tampilan. Tombol Escape menutup panel dan mengembalikan fokus ke avatar. Identitas serta hak akses produksi mengikuti kontrak akun di PRD.

Tanggal memakai Asia/Jakarta. Output menghitung penyelesaian rute pertama setiap unit. FPY membagi unit yang mendapat PASS pada keputusan produksi pertama dengan semua unit yang mendapat keputusan pertama PASS atau TEST_NG. Target merupakan jumlah target MR harian. Filter shift memakai nilai shift yang dicatat station. Target per shift tampil kosong sampai ada alokasi target per shift. Tanpa koneksi PostgreSQL, dashboard menyediakan pesan dan tombol coba lagi.

[Beranda Eclipse Terang dan Gelap di Figma](https://www.figma.com/design/gdtXoKTvdXMUB9Hkc183P2/Untitled?node-id=35-3156)

### Bahasa dan gerak portal

English adalah bahasa awal pada browser tanpa preferensi. Indonesia dan Mandarin Sederhana tetap tersedia. Perubahan bahasa mempertahankan rute, isian, dan filter. Katalog mencakup navigasi, Dashboard, Reports, akun, notifikasi, demo end-to-end, serta formulir inti Planning, Incoming dan IQC, stok dan BOM, MR, Packing list, spesifikasi meter, dan Set Parameter. Label rinci dan pesan pada simulasi AutoLine, repair, serta builder packing lama masih perlu pemeriksaan lokalisasi terpisah. Nomor dokumen, barcode, serial, dan kode kontrol mengikuti data sumber.

Halaman, form, tabel, panel toolbar, serta pesan tampil dalam 160 ms. Transisi warna kontrol dan baris memakai 120 ms. Batang grafik berubah dalam 220 ms tanpa mengubah ukuran layout. Saat data awal sedang dimuat, tabel mempertahankan judul kolom dan menampilkan baris placeholder. Tombol simpan menunjukkan status dan mencegah pengiriman ulang selama operasi berlangsung. Mode pengurangan gerak dan cetak menampilkan perubahan langsung. Kontainer tabel dapat difokuskan untuk scroll keyboard, dan navbar mempertahankan urutan modul, bagian, serta halaman pada layar kecil.

Konfirmasi jumlah fisik, IQC, persetujuan MR, pengeluaran, dan penerimaan muncul dengan nomor dokumen sesudah API simulator mengonfirmasi penyimpanan. Konfirmasi berada di tingkat antrean agar tetap terbaca saat status atau isi daftar berubah. Input dan tombol transaksi lama terkunci selama pengiriman dan pembacaan ulang. Jika daftar gagal dimuat, petugas dapat mengulang pembacaan data. Review selisih MR menerima fokus pada judul dan menampilkan tindakan sesuai hasil perbandingan jumlah.

Form panjang model meter menampilkan ringkasan dan progres kolom wajib. Konstruksi dan konsumsi daya dapat dibuka saat diperlukan. Bagian STS, isian tegangan yang relevan, panel item resep, serta isian PLC dan port cadangan muncul dengan transisi singkat. Editor Engineering menampilkan area simpan yang mengikuti scroll di layar desktop. Pilihan bertema digunakan pada perangkat dengan pointer presisi dan dukungan picker CSS. Kontrol bawaan tersedia pada layar sentuh dan browser lain.

Standar wajib untuk halaman dan komponen baru ada di [panduan portal](../../apps/portal/AGENTS.md).

### Tampilan operasional portal

Header menempatkan status simulator dan pengaturan akun di baris utilitas. Navbar utama membuka ikhtisar modul. Baris di bawahnya menampilkan bagian dalam modul itu. Bagian dengan satu tujuan membuka halaman secara langsung. Bagian dengan beberapa tujuan membuka daftar halaman di tempat dan menutupnya ketika halaman dipilih. Breadcrumb menampilkan lokasi halaman aktif. Variasi dalam satu pekerjaan, misalnya Semua kiriman dan Antrean IQC, menggunakan tab di halaman.

Navbar menyediakan ikon bahasa, palet tema dan mode terang/gelap. Setiap ikon menerima fokus keyboard dan menampilkan nilai aktif. Modul diakses melalui navbar dan submenu. Pencarian serta filter tabel tersedia di dalam halaman.

Halaman modul menempatkan tindakan utama di samping judul. Tabel lebar memakai area gulir sendiri agar label navigasi, formulir, dan konten lain tetap muat di viewport.

Tiap ikhtisar modul memadukan grafik dan tabel. Planning menampilkan WO serta jumlah MR per status, atau kuantitas pada MR contoh saat daftar kosong. Warehouse menampilkan penerimaan per status, saldo dan packing list. Production dan Reports memasangkan grafik capaian dengan tabel sumber. Quality menunjukkan hasil uji simulator atau status kasus repair contoh. Engineering menampilkan model dan profil konfigurasi per jenis. Account Management menyaring tabel dan ringkasan status melalui pilihan aplikasi yang sama. Data contoh diberi label sumber. Tabel kosong tetap menampilkan judul kolom dan pesan keadaan kosong.

Dashboard dan setiap Overview memiliki hero dengan judul, deskripsi singkat, dan satu tindakan utama. Rute kerja membuka tabel, detail, tab, atau form di dalam MES. Tautan sekunder menuju langkah berikutnya atau data terkait.

Form Buat WO mengelompokkan identitas, jadwal dan volume. Pengguna dapat memeriksa spesifikasi meter serta kuota awal di samping isian pada desktop, atau di akhir form pada layar sempit. Alokasi barcode dan serial dilakukan oleh simulator saat penyimpanan berhasil.

### Acuan implementasi backend

Gunakan [alur demo dan checklist UI](../testing/README.md#verifikasi-ui-sebelum-backend) sebagai skenario penerimaan untuk API. Pertahankan referensi lot, WO, MR, barcode, serial, packing list, dan surat jalan pada respons dan tautan lintas layar. Bedakan hasil uji pertama dari retest untuk FPY. Respons perlu membedakan data kosong, konflik, serta status transaksi yang ditahan supaya portal dapat menampilkan tindakan berikutnya.

API simulasi dan data contoh dapat dikenali melalui label sumber pada layar. Integrasi produksi mengikuti [PRD eksekusi MES](../product/PRD-eksekusi-MES.docx), termasuk konfirmasi format barcode/serial dan aturan PLC sebelum pilot fisik.

## Layar lanjutan pasca review PRD

| Lokasi | Interaksi | Data |
| --- | --- | --- |
| Planning → detail WO | Lihat target, jumlah identitas yang sudah dialokasikan, dan tinjau usulan Supplement dengan alasan. | Target dan identitas dari API simulator. Kuota material dan mutasi Supplement menunggu API produksi. |
| Production → Verifikasi unit | Cari barcode dari alokasi Planning dan buka hasilnya. | Lookup unit pada API. |
| Production → Serah terima → MR | Tinjau selisih per material. Penerimaan lebih besar dari pengeluaran ditahan di portal. Jumlah kurang memerlukan konfirmasi kedua. | Penerimaan normal atau sebagian memakai API simulator. |
| Warehouse → Material Release → MR selisih | Tinjau cek fisik, retur sisa, atau koreksi beserta alasan. | Pratinjau keputusan tanpa mutasi stok. |
| Engineering → Akses & audit | Coba sesi aktif, belum masuk, kedaluwarsa atau dinonaktifkan. Simulasikan cakupan izin per peran dan lihat hasil audit contoh. | Simulasi UI. |
| Engineering → Konfigurasi Uji → Rilis konfigurasi | Pilih revisi rute lalu tinjau Flow Control dan referensi station, resep, serta Function Plan per langkah. | Draf IndexedDB. Publikasi, penugasan dan audit menunggu API. |
| Production → Test Station | Lengkapi profil bench, pilih manual atau PLC, dan peragakan status mulai dari admission hingga ACK server. | Simulasi UI. |
| Quality → Verifikasi perbaikan | Buka barcode dan tinjau keputusan QC untuk hasil TEST_NG. | Hasil uji dari API simulator. Review retest berupa pratinjau. |
| Warehouse → Finished Goods → Packing list | Periksa ulang hasil terakhir per barcode dan status gate simulator. | Gate produksi menunggu bukti rute dan state_rev. |

## Ringkasan Planning per WO

Detail WO menampilkan kesiapan konfigurasi, daftar MR harian dan progres dalam satu halaman. Target diajukan adalah penjumlahan target MR. Target dengan material lengkap hanya mencakup MR yang diterima tanpa selisih dan memenuhi kebutuhan setiap material. Serah terima 8.000 dari kebutuhan 10.000 komponen tetap ditandai kurang, meski jumlah terima cocok dengan jumlah keluar. Hasil uji pada portal saat ini berasal dari paling banyak 100 unit terbaru lintas WO. Output per lini pada Overview Production memakai data contoh.

Form MR menghitung sisa target dan selisih stok terhadap revisi BOM aktif. Keterangan lini, shift dan referensi jadwal bersifat opsional dan tersimpan di browser. Form Supplement, perubahan target dan pembatalan menyimpan usulan lokal. API produksi akan menangani persetujuan dan riwayat resmi sebelum mengubah kuota, target atau nomor unit.

Menu **Contoh alur Planning** menyediakan WO 50.000 meter berlabel **Data dummy**. Enam keadaan dari Disiapkan sampai Ditutup atau Dibatalkan memakai data contoh di frontend. Menjelajahinya tidak membuat WO maupun MR di server.

Form **Buat WO** memisahkan target meter jadi dari kuota barcode komponen, dengan tanggal target dan mode Standard atau FixedQuantity. Pada simulator, tanggal, mode, dan kuota disimpan sebagai catatan lokal. Alur contoh bisa dipakai untuk meninjau serta menerapkan status Ditutup atau Dibatalkan pada data dummy.

Aksi **Perubahan MR** tersedia pada rencana harian di detail WO. Pilih jadwal ulang, penurunan target, atau pembatalan dan isi alasan. Perubahan contoh sebelum pengeluaran terlihat langsung pada jadwal. Perubahan setelah pengeluaran dicatat sebagai usulan rekonsiliasi dengan riwayat jumlah dan status MR awal. Portal operasional menyimpan usulan tersebut secara lokal pada tahap UI.
## Contoh alur bahan baku

Buka **Warehouse → Raw Material → Incoming & IQC**, lalu pilih **Contoh alur bahan baku**. Penanda **Data dummy** mengikuti keenam halaman Raw Material. Data contoh tersimpan selama sesi tab.

1. Simpan cek fisik untuk kedua lot pada SJ-DEMO-001. Terima PCB-2401 dan tahan PCB-2402 dengan alasan. Cek lokasi dan saldo kedua lot di **Stok & BOM**.
2. Setujui MR-DEMO-010 lalu keluarkan 10 pcs dari PCB-2401. Catat penerimaan produksi sebanyak 9 pcs. **Material Release** menunjukkan 1 pcs masih dicadangkan. Buka **Mutasi Stok** dari nomor MR untuk memeriksa perubahan saldo.
3. Konfirmasi sisa diterima atau kembalikan sisa ke gudang dengan alasan. Setelah ada barang diterima produksi, coba **Retur & Penggantian** dari MR asal. Penggantian mengikuti jumlah yang masih dibutuhkan pada MR yang sama.
4. Di **Stok & BOM**, lihat R1 dan R2. Snapshot MR tetap R2. Di **Pemasok**, saring kualifikasi per material. Tindak lanjut lot Hold dan Reject tersedia pada surat jalan contoh.

Aturan produksi dan skenario UAT tercantum pada bagian **Spesifikasi Backend Raw Material** di [PRD eksekusi MES](../product/PRD-eksekusi-MES.docx).
## Finished Goods dan referensi UST

Buka **Warehouse → Finished Goods → Produk dan serial** untuk melihat alur final inspection, packing, OQC/UST, penerimaan gudang, dan pengiriman. Gudang menghitung fisik dan mencatat lokasi. Barang yang masih menunggu bukti Quality ditempatkan pada status tahan.

Buka **Packing list** dan pilih nomor untuk melihat isi box. Dari detail, **Buka referensi UST** membawa nomor packing list, WO, pallet dan serial yang sama ke **Quality → UST Jimatek**. Pilih **Tinjau kesiapan kirim** untuk melihat pelepasan barang. Daftar tambahan memakai **Data dummy**. PL-DEMO-01 siap kirim, PL-DEMO-02 menunggu OQC, dan PL-DEMO-03 tertahan karena OQC gagal. Status dokumen UST ditampilkan sebagai informasi. Pemilik proses menetapkan syarat pengiriman per profil sebelum integrasi.
### Packing list otomatis Jimatek

Buka **Spesifikasi Jimatek → Buat packing list Jimatek** atau **Packing list → Buat packing list otomatis**. Masukkan 10.000 meter, pilih **Susun packing list**, periksa lokasi ambil dan jumlah per pallet, lalu simpan dokumen contoh. Unduh CSV per serial atau cetak ringkasan pallet. Dokumen tersimpan dalam sesi tab dan dapat dibuka dari Quality sebagai sumber serial UST.

Dari **Produk dan serial → Penempatan barang jadi**, coba menerima PAL-JIM-027. Cocokkan 400 meter dan pilih lokasi simpan. Qty berbeda masuk FG-HOLD-01 pada contoh. Alokasi memilih pallet yang tersedia sesuai urutan penerimaan dan hanya memakai box utuh. FIFO dan kapasitas 20 meter per box adalah aturan data contoh. Konfigurasi produksi dan validasi lintas sistem tercantum dalam PRD.
### Rencana Denah Gudang

Menu **Warehouse → Denah Gudang** membuka **Denah Raw Material** dengan pintasan Incoming & IQC, Stok & BOM, dan Material Release. **Denah Finished Goods** memiliki pintasan Penempatan Barang Jadi dan Packing List. Masing-masing denah memakai layout, kode area, dan tampilan stok yang sesuai dengan prosesnya. Rencana implementasi dan skenario penerimaan tercantum dalam PRD.
### Production dan AutoLine

Buka **Production → Stations → Alur Produksi & AutoLine**. Rute menampilkan 27 proses dari diagram dalam empat bagian: Assembly awal (PRC-01–05), AutoLine (PRC-06–16), Finishing (PRC-17–25), dan Packing (PRC-26–27).

Tiga unit contoh memulai rute dari PCBA Inspection, WVT Unit, dan Final Visual Inspection. Pilih proses aktif untuk memulai contoh manual atau trigger PLC, lalu catat PASS, NG, atau gangguan alat. PASS membuka proses berikutnya. NG dan gangguan alat menahan unit dan mengarah ke Repair Station. FCT, Calibration, dan Accuracy / ErrCheck tampil sebagai contoh penggunaan schema. Final Visual Inspection yang lulus membuka rujukan ke Packing list. Mode, pemetaan aplikasi, dan schema per station menunggu verifikasi di lini.
Pada **Terima Material (MR)**, selisih dicatat pada serah terima asal. Aksi **Tinjau kesiapan produksi** membawa WO dan MR yang sama ke **Mulai Produksi**. Halaman tersebut merangkum kondisi material dan membuka rujukan rilis WO, verifikasi unit, dan simulasi AutoLine.

**Kehilangan & Penggantian** menyediakan pratinjau laporan hilang, rusak/NG atau scrap setelah bahan diterima. Retur sisa layak memakai alur Warehouse. **Production Output** berada di overview Production dengan data contoh Assembly, WS dan SMT serta grafik dan tabel per lini.
### Overview tiap modul

Halaman awal pada navbar membuka data dan antrean kerja. Tabel menandai sumber simulator, draf lokal atau contoh. Klik nomor dokumen atau identitas untuk membuka record terkait. Bagian dan submenu tetap di navbar.

| Modul | Isi halaman awal |
| --- | --- |
| Planning | Work order, model, target, tanggal target, serta MR harian dengan status dan tautan ke dokumen. |
| Warehouse | Surat jalan dan status IQC, saldo material, serta packing list dan status OQC. |
| Production | Grafik dan tabel output per area, tanggal, dan shift serta antrean MR yang menunggu serah terima atau punya selisih. |
| Quality | Distribusi hasil uji dari simulator dan daftar barcode NG. Antrean repair contoh tersedia saat daftar NG kosong. |
| Engineering | Model dan rating pelat nama serta revisi konfigurasi lokal atau rute referensi PIMS. |
| Reports | Target versus realisasi per WO dan aktivitas terbaru. |
| Manajemen Akun | Daftar akses Web, Desktop, dan Android dengan filter aplikasi dan tautan yang mempertahankan identitas serta cakupan akun. |

Klik nama modul pada navbar untuk membuka overview. Planning merangkum WO dan MR, Warehouse merangkum bahan baku dan serah terima, Production menampilkan alur serta output, Quality merangkum hasil uji dan antrean tindak lanjut, Engineering merangkum tipe meter, dan Reports memberi akses ke rekap per WO. Halaman kerja detail dibuka dari bagian terkait atau langsung dari baris data yang relevan.
### Navigasi Quality

**Antrean IQC** di Incoming & IQC menampilkan kiriman setelah cek jumlah fisik. Tim Quality mencatat hasil pada dokumen penerimaan yang sama. Pada **Inspeksi**, Proses mengarah ke pencatatan temuan dan Repair Station. Barang Jadi mengarah ke sesi sampling dan packing list. UST Jimatek memakai referensi packing list yang dibawa dari Warehouse.

**NG & Perbaikan** mencakup antrean unit gagal dan keputusan QC untuk retest. **Penelusuran** memisahkan lookup unit MES dari hasil historis PIMS. Overview Quality memuat antrean dan grafik status. FPY dan PPM berada di **Laporan Mutu**.
### Contoh NG dan retest

Buka **Quality → NG & Perbaikan → Unit NG → Contoh alur NG & Perbaikan**. Pilih MES-QC-DEMO-001, catat tindakan di Repair Station contoh, lalu catat keputusan Quality dan hasil retest. Antrean terbuka tetap menampilkan MES-QC-DEMO-002 yang lebih lama. Setelah PASS, kasus pertama dapat dilihat melalui filter **Ditutup**. Riwayat NG pertama tetap tersedia. Catatan contoh tersimpan dalam sesi tab.

