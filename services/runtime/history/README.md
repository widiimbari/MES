# Jalur upgrade 0041 historis

**Pilihan backend: opsi 2 — pulihkan sumber 0041 ke isi yang pernah diterapkan.** Pemulihan sudah diverifikasi terhadap checksum ledger lama. Uji runtime resmi **exact-0041 tetap terbuka**: tidak ada hasil rerun dengan biner yang teridentifikasi hanya memuat 0001–0041. Marker `41|41`, hasil Control 3/4 pada fixture SQL, maupun hasil paket 0047/0049 tidak meluluskan uji tersebut.

Nomor migrasi saja tidak cukup untuk memilih paket. Pada ledger QA lama sampai 0042, checksum SQLx (SHA-384) baris 0041 adalah `92dd9b4303233b97caafb803ca277d909cfc89453ff323f6f8da5a08d53f3e68c98a2536ac5e5a7f53ede2f766cea135`. Salinan historis berada di `services/runtime/history/0041-92dd9b43/` pada repo dan `history/0041-92dd9b43/` pada paket revisi. Checksum salinan itu cocok dengan **kolom applied** pada `tests/e2e/artifacts/migration-ledger-0041-20261128.tsv`.

Sejak 0049, `migrations/0041_reactivate_supported_steps_and_runtime_identity.sql` pada sumber utama telah dipulihkan ke checksum yang diterima. Git mempertahankan akhir baris LF pada arsip SQL agar checkout Windows tidak mengubah checksum. Bangun dengan `cargo build --release --locked --manifest-path services/runtime/Cargo.toml --bin mes-core --bin mes-api`. `mes-core migrate` memvalidasi checksum melalui SQLx; `mes-core serve` membandingkan seluruh ledger dengan migrasi tertanam sebelum menerima permintaan. `mes-api` tidak memeriksa ledger migrasi PostgreSQL.

0042 memeriksa release salinan lintas protokol, 0043 menangani identitas baris, 0044 menolak Control 3/4, 0045 menolak langkah aktif duplikat, 0046 menolak release `draft_review`, dan 0047–0048 memperbaiki penggabungan identitas dan metadata. **0049** menerbitkan definisi lengkap `mes.check_eligibility`: Control 3/4 mengembalikan `UNSUPPORTED_FLOW_CONTROL` sebelum pemeriksaan stasiun dan alur sekuensial. Guard ini bukan bagian dari 0041 yang diterima.

Paket exact-0047 sebelumnya memiliki checksum 0041 `b8836332…`. Jangan memakai kedua paket secara bergantian pada database yang sama. Artefak QA lain dengan 0041 `dbe0838d…` atau `dbd94d0d…` juga bukan jalur `92dd9b43…`; jangan ubah `_sqlx_migrations` untuk memaksakan kecocokan. Cocokkan seluruh ledger, bukan hanya 0041, sebelum menyatakan suatu jalur kompatibel.

Untuk memilih paket pada salinan QA, bandingkan keluaran baca-saja ini dengan `source-checksums.tsv` untuk setiap versi yang sudah diterapkan. Setiap baris harus sukses dan checksum-nya sama. Jika ada satu saja yang tidak cocok, hentikan sebelum menjalankan migrasi.

```sql
SELECT version, success, encode(checksum, 'hex') AS applied_sha384
FROM _sqlx_migrations ORDER BY version;
```

### Dampak pada gate paket dan upgrade

| Paket uji | Hasil pada PostgreSQL kosong | Hasil pada fixture 0042 dengan 0041 historis `92dd9b43…` |
|---|---|---|
| 0047 resmi QA, `mes-core` SHA-256 `e0a44a11…91302ebaa` (0041 `dbd94d0d…`) | QA lulus 47/47 | Ditolak: `migration 41 was previously applied but has been modified`. Seluruh 42 baris ledger tetap sama. |
| Rebuild 0047, `mes-core` SHA-256 `ef95c53b…88fe857c` | Uji langsung: 47/47, checksum 0041 **`b8836332…`**. Ringkasan QA lama mencantumkan `dbd94d0d…` untuk biner ini; gunakan ledger dari biner yang hash-nya diverifikasi. | Ditolak pada 0041; 42 baris tidak berubah. Arah sebaliknya juga diuji: 0049 menolak ledger `b8836332…` hasil rebuild ini dan mempertahankan semua 47 baris. |
| 0049 kanonis (0041 `92dd9b43…`); cocokkan SHA-256 `mes-core` dengan manifest biner paket yang diaudit | Lulus 49/49, seluruh checksum cocok dengan manifest | Lulus 42 → 49. Migrasi 0043–0049 ditambahkan; 42 baris lama tetap identik. Migrasi ulang tidak mengubah ledger. |
| 0048 resmi QA, `mes-core` SHA-256 `80e71ff5…878053c` (0041 `b8836332…`) | Lulus 48/48 | Ditolak pada 0041 sebelum ledger berubah. Arah sebaliknya juga ditolak: 0049 kanonis mempertahankan semua 48 baris ketika dicoba pada ledger ini. |

Lulus pada instalasi kosong tidak meluluskan upgrade. Untuk jalur historis, gate rilis memerlukan **kedua** hasil pada baris 0049, termasuk pembandingan seluruh riwayat lama sebelum dan sesudah upgrade. Harness: `tests/e2e/historical-v41-upgrade.py <baseline-0042> <core-0049> <core-0047-resmi-QA> <postgres-bin> <bukti.json> --expected-last 49`. DB dengan riwayat 0041 `dbd94d0d…` bukan jalur upgrade yang diluluskan untuk 0049.

### Prosedur final QA: riwayat historis → 0049

1. Gunakan PostgreSQL 18 lokal sementara. Verifikasi SHA-256 biner terhadap manifest paket. Untuk jalur historis ini, pastikan semua 42 baris `success=true` dan seluruh checksum 0001–0042 sesuai ledger historis (bukan hanya nomor atau checksum terakhir). Simpan versi, deskripsi, checksum, status, waktu penerapan dan durasi sebelum migrasi.
2. **Tidak ada penggantian checksum 0041.** Nilai sebelum dan sesudah tetap `92dd9b4303233b97caafb803ca277d909cfc89453ff323f6f8da5a08d53f3e68c98a2536ac5e5a7f53ede2f766cea135`. Nilai `b883633235d0dcbc348ab8519a5cff4c6ecff1136a2c9125c69967da7411bda5fd62eaa287cba9ebd87d53d13d2305a0` milik jalur lain. Checksum baru **0049**, bukan pengganti 0041, adalah `9f4b5efa9b2a4cbfbfcf2651ea4ed3be742d60a77b0ed157916b72a53d9d0c38577e0c830c5411c14f6a6948e319ded3`.
3. Jalankan `mes-core migrate` dari paket kanonis pada fixture tersebut. SQLx memvalidasi riwayat dan menjalankan 0043–0049. Baca kembali ledger: semua 42 baris lama identik, ketujuh baris baru sukses, dan 49 checksum cocok dengan manifest. Pada pemanggilan kedua, seluruh 49 baris, termasuk waktu penerapan dan durasi, harus tetap identik.
4. Untuk uji negatif, gunakan biner pembuat fixture berisi satu migrasi 0041 sintetis (hanya komentar SQL ditambahkan di salinan build). SQLx sendiri merekam checksum tersebut di database sementara baru. Paket kanonis harus keluar nonnol pada migrasi 41 dan pembacaan ulang harus menunjukkan 42 baris yang sama. Perlakukan checksum yang tidak dikenal sebagai ketidakcocokan, bukan izin untuk menimpa ledger. Biner berlabel `QA-ONLY` hanya untuk menyiapkan fixture pengujian.

Perintah dari direktori paket QA setelah diekstrak (gunakan nama file keluaran baru):

```powershell
python historical-v41-upgrade.py fixtures/QA-only-baseline42.exe ./mes-core.exe fixtures/QA-ONLY-other-0048.exe 'C:/Program Files/PostgreSQL/18/bin' qa-independent.json --expected-last 49 --unknown-fixture fixtures/QA-ONLY-unknown-v41.exe
```

Catatan audit untuk dibandingkan: `baseline_ledger`, `ledger`, `fresh_applied`, `unknown_test`, dan penolakan silang pada laporan JSON. Untuk gate akhir, `unknown_test` wajib terisi: cocokkan `sha384` dengan `fixtures/unknown-v41.sha384`, pastikan `exit_code` bukan nol dan `rows_unchanged` bernilai 42. Simpan hasil uji independen dalam `qa-independent.json` baru. Bukti ini berlaku untuk riwayat yang diuji; penerapan ke database operasional memerlukan persetujuan terpisah.
