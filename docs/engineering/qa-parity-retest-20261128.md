# Retest QA parity Engineering — 28 November 2026

**Regresi prioritas lulus pada lingkup yang diuji; parity PIMS–MES tetap terbuka.** Status di bawah memperbarui bukti, bukan kebijakan domain atau jumlah penutupan seluruh register. Acuan: [mapping PIMS–MES](pims-mes-mapping.md), [register QA](qa-acceptance.md), [keputusan dan pengecualian](parity-decisions.md).

## Web dan API/PostgreSQL

| Kasus | Langkah dan hasil aktual | Putusan |
|---|---|---|
| P1-02, P1-16, P2-15 — metadata, identitas, urutan | Simpan plan dua baris berkode sama, beri metadata sintetis pada satu baris sumber, ubah label/ID runtime/Write Data, tambah baris, lalu cocokkan GET dan PG. Metadata serta tautan item tetap pada baris yang tepat; default baris baru terisolasi dan revisi sumber tidak berubah. Uji urutan FE/PG mencocokkan indeks eksplisit dan `row_id` sebagai pemecah seri, bukan `source_id`/`source_item_id`. | **IMPLEMENTED + PASS** untuk slice teknis; penutupan P2-15 tetap mengikuti review formal. |
| P1-03 / K-07 — SGC/KRN/SPLN | Pindah STS → Non-STS → STS tanpa POST: draf mempertahankan SGC/KRN. Simpan Non-STS secara eksplisit: payload menghilangkan dua field itu; referensi SPLN yang tidak berlaku ditolak sebelum POST; rating dan revisi lama utuh pada fixture UI. | **IMPLEMENTED + PASS** untuk draf dan payload UI. **OPEN DECISION — PM/BE:** apakah revisi Non-STS harus melestarikan nilai lintas sesi ketika model kembali menjadi STS; jangan menyamakan draf yang belum ditutup dengan persistensi DB. |
| P1-14 — fokus dialog WO | Buka detail Function Plan dari WO fixture; 4 tab baca-saja, Tab/Shift+Tab tetap di dialog, Escape/Close mengembalikan fokus, 375 px tanpa overflow, dengan/tanpa plan, tanpa peringatan `aria-hidden` atau permintaan tulis. | **IMPLEMENTED + PASS** pada Chromium, respons sintetis lokal. |
| P2-10 / K-03 — status WO | Retest pemulihan konflik dan status WO yang sama di 375/1280 px: 2/2. Bukti API/PG 0054 yang sudah diverifikasi terpisah menunjukkan Draft → Released, status/versi terbaca ulang, rilis serentak hanya satu audit, tanpa perubahan stok/MR/unit/run. | **IMPLEMENTED + PASS** untuk rilis administratif; **OPEN DECISION — PM/BE** untuk kebijakan transisi `InProduction` dan kuota material per sesi pada station. Tidak ada status otomatis akibat rilis. |
| P2-03 — picker 3800 | Chromium menghitung 117 opsi kode unik; dua kode dengan label Inggris sama dapat dipilih terpisah; label Mandarin ambigu tidak ditebak. Custom/legacy bertahan; klik dan ganti bahasa tidak menulis; hanya Simpan eksplisit menulis ke fixture API. | **IMPLEMENTED + PASS** untuk authoring 117 kode. **OPEN DECISION — PM/BE/FE:** ekspor balik serta identitas label ganda. |
| P2-08 — preview/parser CMDID | Pratinjau baca-saja dari data MES dan banner `UNSUPPORTED` terlihat; 0 POST. Unit menguji urutan, preflight dan pembaca IEC fixture, bukan parser eksternal. | **IMPLEMENTED + PASS** untuk pratinjau data MES; parser server PIMS `FunPlanMxParse` 22 label **UNSUPPORTED** (BE/FE: belum ada kontrak parser/ekspor). |
| P2-09 — salin Function Plan | Salin 3 koleksi ke draf tanpa auto-POST. Simpan eksplisit mempertahankan rujukan sumber; lintas protokol masih `draft_review` dan rilis ditolak, tanpa POST rilis pada browser. | **IMPLEMENTED + PASS** untuk salin ke draf. **OPEN DECISION — PM/BE/FE:** penerjemahan lintas protokol (P-06). |
| P0 — regresi | Runner resmi `core-postgres.py` lulus pada klaster privat: 47 asersi schema, upgrade sejarah PASS dari 0023, immutability/snapshot, provenance, Control 3/4 dan idempotensi. Browser lulus untuk nol auto-POST dan pemulihan 409 tanpa membuang draf. BOM/kapasitas serial punya cakupan API/PG; tidak semua varian UI P0 dijalankan ulang. | Bukti integritas baseline dikuatkan; bukan skor parity atau pengujian semua jalur. |

## Di luar slice yang lulus

| Gap register | Status, pemilik dan dampak |
|---|---|
| P2-01/02 — Komunikasi/Display per model | **UNSUPPORTED** sekarang; **OPEN DECISION D-05 — PM/BE/FE**. Tidak ada klaim konfigurasi setara atau aksi salin semu. |
| P2-04 — Frame/Model Test ekspor balik | **UNSUPPORTED** untuk ekspor; **OPEN DECISION — PM/BE** tentang pemetaan. Menyimpan koleksi tidak membuktikan ekspor. |
| P2-05 — Control 3/4 | **UNSUPPORTED** untuk mutasi/admission (penolakan eksplisit diuji di PG); **OPEN DECISION P-01 — PM/BE** untuk semantik impor. |
| P2-06 — TFCODE→PRC | **OPEN DECISION D-06 — PM/BE**. Alias, konteks departemen/induk dan pemilik mapping belum sah; jangan membuat pemetaan global lewat caption. |
| P2-07 — equipment 4200/manhour | **UNSUPPORTED** sebagai padanan operasional; **OPEN DECISION — PM/BE** untuk pemakai, satuan dan siklus hidup. |
| P2-11/12/13 — status model, procedure induk/anak, REDOCHECK | **OPEN DECISION — PM/BE** (FE untuk procedure). Jangan mengasumsikan empat status, meratakan histori pohon atau mengubah aturan retest. |
| P2-14 — empat deklarasi action tidak ditemukan | **OPEN DECISION — PM/BE** untuk verifikasi arsip tambahan atau keluarkan dari ruang lingkup. Belum ada kontrak dan tidak membuktikan 404 pada PIMS live. |

## Lapisan dan reproduksi

- **Web Chromium:** `node tests/e2e/saved-function-plan-dialog.mjs`; `node tests/e2e/model-choice-canonical-picker.mjs --meter-profile-reset`; `node --test tests/e2e/planning-wo-release-refresh.mjs`; kelompok 56/56 menggunakan `function-plan-3800-preview.mjs`, `function-plan-409-draft-protection.mjs`, `function-plan-save-lock.mjs`, `meter-profile-reset-checks.mjs`, `model-choice-canonical-picker.mjs`, dan `tests/engineering-command-sequence.mjs`. Snapshot `portal.js` SHA-256 `87509069bc07412f9d10daa6eac27add0ddaf331d4c9737d6969f3612e31cb0d`.
- **Build terpisah:** pemeriksaan 2.212 pasangan i18n dan TypeScript lulus. Build portal dan simulator baru berhasil ke folder bukti (`6c90b9b5…`/`7bd4aa97…`); build baru bukan snapshot yang dipakai untuk semua tes Chromium di atas. Tidak menimpa `dist` repo.
- **API/PG privat:** `python tests/e2e/core-postgres.py <mes-core.exe> --postgres-bin <PG18-bin>`; `function-plan-runtime-metadata.py` menggunakan origin loopback dan DSN privat. Biner 0054 SHA-256 `9b3f42415b509d3ca24392dc5f6329d7ef09f75dcf4b6b25e2b0d82fe22b556b`. Percobaan awal menjalankan tiga SQL di fixture yang salah (schema sudah berisi run, WO fixture belum ditanam, seed historis dijalankan setelah upgrade); runner resmi dengan prasyarat yang benar lulus. Ketiga kegagalan awal bukan temuan produk.
- **Simulator/desktop:** uji unit berjalan tanpa perangkat. [Bukti fixture station terdahulu](<C:/Users/hexing-9/OpenBot/Shared/qa-station-lists-20261128/hasil-qa-dan-matriks-browser.md>) membuktikan run sintetis untuk Error Check, FCT dan Calibration, bukan rerun desktop pada kandidat ini atau bukti meter/PIMS. [Rilis WO 0054](<C:/Users/hexing-9/OpenBot/Shared/qa-p05-final-43855b1c/hasil-qa-delta.md>) bukti administratif/API dan kelayakan, bukan run fisik.
- **PIMS arsip:** [pemetaan dan screenshot](station-test-lists.md) digunakan hanya sebagai pembanding struktur dan contoh cabang. Tidak mengakses PIMS live, tidak menguji alat, dan tidak menyatakan parity workflow penuh.

**Lanjut:** selesaikan keputusan K-07 sebelum uji simpan Non-STS → sesi baru → STS dari PostgreSQL; putuskan kontrak parser/ekspor/mapping sebelum implementasi; tetap pisahkan bukti browser, runtime fixture, dan perilaku PIMS/alat. Bukti lokal: `C:/Users/hexing-9/OpenBot/Shared/qa-parity-6e58d62e`.
