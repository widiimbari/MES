# Rilis WO dari Planning

**Cara memakai:** buka **Planning**, pilih **Tinjau rilis WO** pada baris WO yang benar, lalu pilih **Rilis WO → Konfirmasi rilis**. Periksa nomor WO dalam dialog. Status `Dirilis` pada detail dan daftar berasal dari PostgreSQL. Aksi ini tidak memulai unit dan tidak mengubah stok atau permintaan material (MR).

## Hasil uji versi Windows 0054

**Lulus dari tombol sampai database.** Setelah upgrade database privat dari 0052, WO 10.000 unit masih `Draft` walaupun material untuk sesi 1.000 unit telah diterima. Satu konfirmasi dari Planning mengubah status menjadi `Released` dan versi menjadi 1. Muat ulang halaman dan membuka kesiapan Produksi menampilkan status yang sama. Station yang sebelumnya menolak barcode kini meloloskan pemeriksaan kelayakan. Satu rilis dicatat, tujuh tabel material tetap identik, dan tidak ada run otomatis.

Waktu pemeriksaan 10.000 alokasi diperbaiki dengan mencari reservasi serial masing-masing melalui indeks. Pada dua pemulihan database yang sama tanpa statistik awal, paket pengembangan lama memerlukan **62,031 detik** dan paket Windows teroptimasi memerlukan **0,216 detik** untuk satu permintaan rilis. Dalam uji terpisah dari browser, permintaan rilis mendapat HTTP 200 dalam **0,144 detik**. Angka ini hasil uji lokal, bukan jaminan waktu pada lini produksi.

Regresi juga memeriksa bahwa dua permintaan identik hanya mencatat satu rilis; alokasi tidak utuh, serial tidak cocok, izin yang tidak ada, dan data versi lama ditolak. Sepanjang transaksi, penulis lain tidak dapat mengubah 10.000 unit maupun 10.000 reservasi terkait. Setelah transaksi dibatalkan pada uji penguncian, semua baris dapat dikunci kembali. ID bukti: portal `1b13303d…`, `mes-api` `628bd83c…`, `mes-core` `9b3f4241…`; seluruh 54 checksum migrasi cocok. Tidak ada pemasangan di produksi atau uji alat fisik.

Regresi database umum (`tests/e2e/core-postgres.py`) lulus dengan `mes-core` yang sama. Cakupan mencakup upgrade database berisi data, alokasi 50.000 identitas unik pada satu WO, pembatalan transaksi saat barcode bentrok, pengeluaran beberapa lot, serta penerimaan material parsial dan penuh. Bukti: `tests/e2e/artifacts/core-a4bcc11188be42d69bfa3f79cb0c45b2/result.json`.

## Uji alur operator

Gunakan database uji privat. Pada WO positif, jangan menetapkan status WO dengan SQL.

1. Buat WO dengan model dan rute yang sudah dirilis, lalu alokasikan 10.000 unit. Periksa status `Draft`, 10.000 barcode dan serial, serta belum ada MR otomatis.
2. Ajukan MR untuk 1.000 unit saja. Setujui, keluarkan, lalu terima kebutuhan setiap komponen. Periksa jumlah per komponen terhadap baris MR, bukan hanya status `Received`.
3. Periksa barcode pertama dengan `mes.check_eligibility` pada station dan langkah pertama dari rute terpilih: WO masih ditolak. Buka konfirmasi rilis lalu batalkan; status, versi, dan jumlah rilis harus tetap sama.
4. Konfirmasi rilis dari layar. Muat ulang dan bandingkan status/versi detail dengan `GET /api/v1/planning/work-orders/{id}` serta baris `planning.production_orders`. Ulangi pemeriksaan barcode pada station dan langkah yang sama. Harus ada tepat satu audit dan satu bukti permintaan rilis, tanpa perubahan MR, stok, ataupun run.
5. Periksa juga draf tanpa alokasi, operator tanpa izin, pengiriman ganda, serta dua operator yang membuka WO yang sama. Operator kedua harus membaca ulang status setelah konflik. Pada halaman kesiapan Produksi, pastikan tautan menuju UUID WO yang benar.

Regresi API terotomasi menggunakan `mes-core.exe` dan `mes-api.exe` yang dibangun dari kandidat yang sama:

```powershell
python tests/e2e/planning-wo-release.py $bin $pgBin $evidenceJson
```

Untuk mengulang pengukuran pada salinan sintetis `private-0052.dump` sebelum rilis:

```powershell
python tests/e2e/planning-wo-release-cold.py $bin $pgBin $dump $coldJson
```

## Hasil lokal — kandidat awal 0053

Portal `1b13303d…`, `mes-api` `666ea771…`, `mes-core` `dc3a4db4…`. Pengujian memakai PostgreSQL 18 privat dan portal web. Ke-53 checksum migrasi pada database setelah upgrade sama dengan sumber. WO dan material berikut sintetis.

| Pemeriksaan | Hasil |
| --- | --- |
| WO sebelum upgrade | 10.000 unit, tanpa MR otomatis. MR sesi 1.000 menerima 1.000 PCB, 1.000 casing, dan 2.000 segel. WO tetap `Draft`, versi 0. |
| Batal atau konfirmasi di Planning | Escape mengembalikan fokus ke tombol; batal tidak mencatat rilis. Setelah konfirmasi, detail dan daftar menampilkan `Released`, versi 1, juga setelah reload. Tepat satu audit dan satu bukti permintaan; tujuh tabel material tetap identik. |
| Station pada barcode dan langkah yang sama | Sebelum: `UNIT_OR_WO_NOT_ADMISSIBLE`. Sesudah: `SEQUENTIAL_OR_RETURN_ALLOWED`. Tidak ada run yang dimulai oleh rilis. |
| Hak akses dan konflik di layar | Tanpa `planning.release` atau alokasi lengkap tombol tidak aktif. Pada dua sesi untuk WO yang sama, konfirmasi dari halaman lama ditolak; **Muat ulang** menampilkan status terbaru. |
| Navigasi dan bahasa | Dari Planning dan dari kesiapan Produksi, tautan membuka WO yang dipilih. Dialog diperiksa dalam Indonesia, Inggris, dan Mandarin; rilis dan baca ulang dicoba pada viewport ponsel 375 px. |
| Temuan performa awal | Pada restore pertama, perintah rilis 10.000 unit masih aktif di database pada detik ke-37 tanpa penunggu lock. Temuan ini diperbaiki dan diuji kembali di 0054 (lihat di atas). |

Pengujian ini membuktikan syarat status WO di station, bukan penegakan batas material sesi pada setiap scan atau pengujian alat fisik. Belum ada deployment produksi.
