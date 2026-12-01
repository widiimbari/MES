# Keputusan paritas PIMS → MES

| Atribut | Nilai |
| --- | --- |
| Tanggal | 2026-11-27 |
| Versi dokumen | 0.2-draft |
| Status | Draft untuk review PM/BE/FE/QA/Code Reviewer |
| Pemilik | Documentation Engineer (MES Engineering) |
| Kebijakan acuan | **PIMS adalah referensi, bukan oracle.** MES wajib memperbaiki perilaku PIMS yang terbukti keliru/berbahaya/tidak konsisten, bukan menyalinnya. |
| Sumber PIMS | Arsip `pims-web`, `pims-backend/decompiled`, dump `pims-database` (6 November 2026) — **tanpa sesi live** |
| Sumber MES | Migrasi `0001`–`0042`, `services/runtime/src`, `apps/portal/src`, `tests/e2e`, laporan QA 2026-11-27 |

Dokumen ini adalah **register penyimpangan yang disengaja** antara PIMS dan MES. Setiap penyimpangan wajib mencatat enam hal: **perilaku PIMS, bukti masalah, keputusan MES, alasan/manfaat, dampak kompatibilitas/import, dan uji regresi**.

Dokumen ini menggantikan pembacaan lama yang memperlakukan setiap perbedaan sebagai defect. Perbedaan yang disengaja adalah **keputusan**, bukan cacat.

## 1. Empat kelas paritas (wajib dipakai di semua dokumen Engineering)

Setiap perbandingan PIMS↔MES harus masuk tepat satu kelas berikut. Dokumen lain di `docs/engineering/` memakai istilah ini apa adanya.

| Kelas | Arti | Tindakan dokumentasi | Boleh disebut defect? |
| --- | --- | --- | --- |
| **SAMA DENGAN PIMS** | Perilaku MES setara PIMS dan kesetaraan itu diuji | Sitasi uji paritas | Tidak |
| **DIPERBAIKI DARI PIMS** | PIMS berperilaku keliru/berbahaya/tidak konsisten; MES sengaja berbeda | Wajib 6 field + uji regresi | **Tidak** — mismatch di sini bukan defect |
| **UNSUPPORTED** | Perilaku PIMS sengaja tidak didukung; MES menolak atau mengabaikan secara eksplisit | Sebut alasan + perilaku penolakan | Tidak, selama penolakan teruji |
| **KEPUTUSAN TERBUKA** | Bukti belum cukup atau risiko tinggi; belum ada dasar untuk memilih | Buat proposal keputusan, lanjutkan gap lain | Tidak |

### 1.1 Hubungan dengan label bukti yang sudah ada

Label `TERBUKTI`/`RANCANGAN`/`GAP`/`KEPUTUSAN TERBUKA`/`OUT OF SCOPE` (lihat `README.md` §3) menyatakan **kekuatan bukti**. Empat kelas di atas menyatakan **sikap terhadap PIMS**. Keduanya dipakai bersama.

| Contoh | Kelas paritas | Label bukti |
| --- | --- | --- |
| Posisi langkah aktif unik per revisi rute | DIPERBAIKI DARI PIMS | TERBUKTI (`0023:65`) |
| Control 3/4 (authoring, binding, rilis, readiness, & WO) | **UNSUPPORTED** | TERBUKTI (`0040`, regresi PostgreSQL privat & `engineering-control-and-ux.mjs`) |
| Control 3/4 (impor arsip & semantik domain) | **KEPUTUSAN TERBUKA** | KEPUTUSAN TERBUKA (`P-01`) |
| Picker katalog 3800 (authoring 117 kode) | **SAMA DENGAN PIMS** | TERBUKTI (`function-plan-3800-preview.mjs`) |
| Katalog 3800 (ekspor balik & identitas label ganda) | **KEPUTUSAN TERBUKA** | KEPUTUSAN TERBUKA |
| Salin Function Plan lintas protokol (`P-06`) | **KEPUTUSAN TERBUKA** (rilis diblokir) | TERBUKTI guard draft-review + release blocker (`function-plan-3800-preview.mjs`, `tests/engineering-command-sequence.mjs`) |
| Revisi `Released` immutable | DIPERBAIKI DARI PIMS | TERBUKTI (`0002:178-183`) |

### 1.2 Aturan untuk QA dan Code Reviewer

1. **Mismatch bukan otomatis defect.** Sebelum mencatat defect paritas, periksa register ini (§3). Bila area tercantum sebagai DIPERBAIKI atau UNSUPPORTED, uji yang benar adalah **uji perilaku MES yang diperbaiki**, bukan uji kesamaan dengan PIMS.
2. **Uji regresi wajib mengunci keputusan.** Setiap entri DIPERBAIKI wajib punya uji yang gagal bila perilaku PIMS yang salah dikembalikan.
3. **Perbedaan tak terdokumentasi tetap defect.** Bila mismatch tidak ada di register ini, itu defect dokumentasi — laporkan agar register diperbarui.

## 2. Matriks keputusan per area

Kolom "Kelas" memakai §1. Rincian 6 field untuk setiap entri DIPERBAIKI ada di §3.

| # | Area | Kelas | Ringkas keputusan MES | Uji |
| --- | --- | --- | --- | --- |
| 1 | Posisi/kode langkah ganda dalam satu rute | **DIPERBAIKI** | Tolak duplikat; identitas sumber disimpan terpisah | `0023:65`, `0001:403` |
| 2 | Imutabilitas revisi `Released` | **DIPERBAIKI** | Kunci total; hanya `Released → Retired` | `0002:178-183` |
| 3 | PASS langkah wajib tanpa resep | **DIPERBAIKI** | Tolak PASS tanpa evaluasi | `0024`, `0030` |
| 4 | Plan otomatis untuk langkah non-0 | **DIPERBAIKI** | Tidak ada pembuatan plan otomatis | `0020:34-35` |
| 5 | Batas panjang teks (UTF-16 vs code point) | **DIPERBAIKI** | Hitung UTF-16, sama seperti form | `0031:3-6` |
| 6 | Bentrok rentang serial/namespace | **DIPERBAIKI** | Tolak bentrok, jangan potong diam-diam | `0029:40-44`, `0038` |
| 7 | Idempotensi tulis | **DIPERBAIKI** | Receipt + payload hash wajib | `0004:77-81`, `commands.rs:264-276` |
| 8 | Konflik versi optimistik | **DIPERBAIKI** | Token versi wajib; 409 | `0007:120`, `0025:31` |
| 9 | Snapshot rute/WO | **DIPERBAIKI** | Snapshot beku; WO lama tidak berubah | `0012:41-69` |
| 10 | Aksi `CopyProCommmx` menyalin salah (`PD-10`) | **DIPERBAIKI** | Tidak ada penyalinan semu; butuh keputusan cakupan | Matriks Reviewer |
| 11 | Urutan & identitas perintah Function Plan: kunci sumber eksplisit hanya bila tersedia, runtime `row_id` untuk baris baru, `group`/`index` bukan identity (`PD-11`) | **DIPERBAIKI** | Kunci sumber eksplisit (`CMDGROUP`, `GROUPINDEX`/`Execution Order`) dipakai hanya bila ada (`NULLS LAST`, tanpa fabrikasi); baris baru & tie-breaker memakai runtime `row_id`, `group`/`index` bukan identity; `source_id` & `source_item_id` terpisah sebagai provenance. `0041` memastikan inheritance menulis kembali `row_id` runtime saat ini dan memetakan `test_item_id` melalui metadata row lama. | `0039:87-91`, `0041:77-176`, `tests/engineering-command-sequence.mjs`, `engineering-control-and-ux.mjs:571-610`, `tests/database/control-provenance-regression.sql`, `function-plan-3800-preview.mjs` |
| 12 | Control 3/4 — runtime, authoring, binding, rilis, & WO | **UNSUPPORTED** | Baris legacy tetap terbaca lewat GET (`registers.rs:238,260`) tetapi seluruh mutasi/readiness & nilai baru 3/4 ditolak **eksplisit** `422 UNSUPPORTED_FLOW_CONTROL` (zero POST/zero revisi); eligibility rilis/readiness gagal eksplisit (`0040:44-56`), bukan lolos diam-diam | `0040:1-144`, `commands.rs:36-37`, `tests/database/control-provenance-regression.sql`, `core-86d61992ad684575a620de8270dbcd09`, `engineering-control-and-ux.mjs` |
| 13 | Control 3/4 — impor arsip & semantik domain (`P-01`) | **KEPUTUSAN TERBUKA** | Impor atribut legacy & arti domain Qty/Inspection 3/4 belum diputuskan; importer tidak boleh mengonversi ke 0/1/2 | `0001:337-343`, `0040:1-2` |
| 14 | Salin Function Plan lintas protokol (`P-06`) | **KEPUTUSAN TERBUKA** (blocked release) | Salinan lintas protokol disimpan ketat sebagai *draft review* dengan `source_item_id`, referensi revisi/protokol sumber, dan peringatan persisten; UI tidak mengklaim kompatibilitas protokol dan rilis rute **diblokir** sampai diselesaikan | `tests/engineering-command-sequence.mjs`, `function-plan-3800-preview.mjs` |
| 15 | Struktur procedure induk/anak (`P-02`) | **KEPUTUSAN TERBUKA** | Flat + kunci sumber; proposal di §4 | `0001:403` |
| 16 | `REDOCHECK` vs `allow_retest` (`P-03`) | **KEPUTUSAN TERBUKA** | Tidak dikonversi | `0001:399` |
| 17 | Empat status model PIMS (`P-04`) | **KEPUTUSAN TERBUKA** | 3 status revisi; proposal di §4 | `0001:227` |
| 18 | Komunikasi/Display per model | **UNSUPPORTED** (sementara) | Tidak ada padanan; menunggu D-05 | — |
| 19 | Picker katalog 3800 — authoring 117 kode | **SAMA DENGAN PIMS** (terbatas pada 117 kode teruji) | Kesamaan terbatas: 117 kode unik & 114 label Inggris unik dari `pims-plan-projects.json` tampil di picker; kode duplikat tidak ada, label duplikat diperingatkan tanpa menebak, teks custom/legacy dipertahankan. **Tidak** diklaim: stabilitas label lintas rilis PIMS, atau kesamaan untuk kode di luar 117 tersebut | `function-plan-3800-preview.mjs:402-414`, `pims-plan-projects.json` |
| 20 | Katalog 3800 — ekspor balik & identitas label ganda | **KEPUTUSAN TERBUKA** | Terpisah dari picker authoring; bentuk ekspor balik PIMS belum ditetapkan | `function-plan-3800-preview.mjs` |
| 21 | Frame/Model Test untuk ekspor balik | **UNSUPPORTED** (sementara) | Simpan koleksi; domain belum ditetapkan | `0039:18-23` |
| 22 | Registry plugin FUNID → driver | **UNSUPPORTED** (sementara) | Driver package terpisah | — |
| 23 | Equipment 4200 + manhour | **UNSUPPORTED** (sementara) | Station/profil MES | `0013` |
| 24 | WO dibuat otomatis membuat rute | **KEPUTUSAN TERBUKA** | MES wajib rute `Released` | `0035:51-54` |
| 25 | Transisi status WO `Released` (`P-05`) | **KEPUTUSAN TERBUKA** untuk paritas PIMS | Keputusan MES: Planning merilis WO secara eksplisit. Kriteria penerimaan di §4. | `0035`, `0049`, P-05 |
| 26 | Parser/preview per CMDID (22 label) | **UNSUPPORTED** (sementara) | Simpan mentah + pratinjau data MES baca-saja; parser server 22 label (`FunPlanMxParse`) `UNSUPPORTED` | `0039`, `function-plan-3800-preview.mjs` |
| 27 | Salin Function Plan lintas protokol — guard (`PD-12`) | **DIPERBAIKI** | Salinan ditandai `draft_review` + `cross_protocol`; rilis rute diblokir selama salinan lintas protokol ada | `commandSequence.ts:565-675`, `EngineeringModel.tsx:421,603,654` |
| 28 | Reaktivasi `Retired → Draft` (`D-08`) | **KEPUTUSAN TERBUKA** | Satu-satunya transisi yang diizinkan dari `Released` adalah `Released → Retired` (`0002:178-183`); tidak ada jalur `Retired → Draft`. Belum diputuskan apakah reaktivasi diperlukan atau revisi baru selalu dibuat | `0002:178-183`, `README.md` §7 `D-08` |

## 3. Register DIPERBAIKI DARI PIMS (6 field wajib)

### PD-01 — Posisi dan kode langkah ganda dalam satu rute

| Field | Isi |
| --- | --- |
| **Perilaku PIMS** | Rute dapat memuat dua langkah dengan kode proses dan posisi sama, dibedakan oleh parent/Control. |
| **Bukti masalah** | Dump: WO **200557** punya ID 204 (`102000` SMT Inspection, posisi **110**, parent 203, **Control 4**) **dan** ID 112 (`102000`, posisi **110**, parent 111, **Control 0**) pada rute yang sama. Dua langkah di posisi identik dengan arti berbeda. Sumber: `Matriks-Audit-Seluruh-Engineering-PIMS-MES-f49a.md:81`. |
| **Keputusan MES** | Tolak duplikat: `UNIQUE (route_version_id, process_id)` (`0001:403`) dan `UNIQUE INDEX route_step_active_position ... WHERE enabled` (`0023:65`). Identitas sumber (parent, TFCODE asli) disimpan sebagai atribut, bukan sebagai kunci unik. |
| **Alasan/manfaat** | Dua langkah di posisi sama membuat urutan eksekusi tidak deterministik dan laporan per posisi ambigu. Kunci unik memaksa operator memilih urutan eksplisit. |
| **Dampak kompatibilitas/import** | Impor rute arsip dengan duplikat akan **ditolak**. Perlu tabel translasi + pemetaan parent sebelum impor. Lihat §4 (proposal K-02). Bukan regresi: penolakan adalah perilaku yang diinginkan. |
| **Uji regresi** | `tests/e2e/engineering-route-integrity.mjs` (konflik posisi/kode), `core/commands.rs:48-49` (`ROUTE_STEP_POSITION_CONFLICT`). |

### PD-02 — Imutabilitas revisi `Released`

| Field | Isi |
| --- | --- |
| **Perilaku PIMS** | Perubahan konfigurasi disimpan pada entitas legacy; tidak ada bukti versi immutable. Lookup WO/TFCODE tidak membuktikan pembekuan versi. |
| **Bukti masalah** | Matriks Reviewer: "Lookup WO/TFCODE tidak membuktikan versi immutable PIMS". WO arsip dapat menunjuk konfigurasi yang berubah setelah WO dibuat. |
| **Keputusan MES** | `version_guard` menolak UPDATE pada `Released`/`Retired`; satu-satunya transisi `Released → Retired` tanpa perubahan kolom lain (`0002:178-183`). Digest `content_sha256` wajib (`0002:186-191`). |
| **Alasan/manfaat** | Histori produksi harus dapat direproduksi. Mengubah rute yang sudah dipakai WO merusak auditability dan membuat hasil uji tidak dapat dipertanggungjawabkan. |
| **Dampak kompatibilitas/import** | Perubahan pada konfigurasi `Released` wajib lewat revisi baru. Alur kerja PIMS yang mengedit in-place harus diubah. Operator perlu edukasi: "ubah = buat revisi". |
| **Uji regresi** | `RELEASED_VERSION_IMMUTABLE` (`0002:182`); QA `MES-route-release-conflict-focus-qa-20261127.md`; `engineering-binding-release.mjs`. |

### PD-03 — PASS langkah wajib tanpa resep/evaluator

| Field | Isi |
| --- | --- |
| **Perilaku PIMS** | Siklus PLC dapat selesai tanpa evaluator; langkah wajib dapat memperoleh PASS tanpa bukti evaluasi. |
| **Bukti masalah** | Komentar migrasi `0024:1`: "A PLC cycle can finish without an evaluator. A mandatory step cannot earn a pass that way." Sebelum `0024`, langkah wajib tanpa resep melewati guard item/sample. |
| **Keputusan MES** | Trigger `required_step_evaluation` menolak `Accepted`+`PASS` dengan `recipe_version_id IS NULL` untuk langkah wajib (`0024:2-15`). `valid_step_pass` (`0030:4-35`) mengecualikan PASS historis tanpa resep dari eligibilitas baru, tetapi tetap menyimpannya untuk retry/histori. |
| **Alasan/manfaat** | PASS tanpa evaluasi adalah klaim kualitas tanpa bukti. Menutupnya mencegah unit cacat lolos gate. PASS historis tetap dibaca agar histori tidak hilang. |
| **Dampak kompatibilitas/import** | Data run historis dengan PASS tanpa resep tetap dapat dibaca dan di-retry, tetapi tidak memenuhi langkah berikutnya. Bila ada fixture lama yang mengandalkan PASS kosong, fixture itu harus diperbaiki — bukan aturannya. |
| **Uji regresi** | QA `MES-P1-PASS-historis-0030-qa-20261127.md` (47 asersi PASS). |

### PD-04 — Plan otomatis untuk langkah non-0 tanpa plan

| Field | Isi |
| --- | --- |
| **Perilaku PIMS** | `Update` pada langkah non-0 tanpa plan dapat **membuat plan IEC otomatis**. |
| **Bukti masalah** | Matriks Reviewer: "Update memetakan DTO dan dapat membuat plan IEC untuk langkah non-0 tanpa plan". Konfigurasi uji terbentuk tanpa aksi eksplisit operator. |
| **Keputusan MES** | Tidak ada pembuatan plan otomatis. Plan hanya tersimpan lewat `POST /engineering/routes/edit` `action:"function_plan"` dengan payload eksplisit (`0020:34-35`, `0039`). |
| **Alasan/manfaat** | Plan yang dibuat otomatis adalah data yang tidak pernah ditinjau manusia. Untuk konfigurasi uji, itu berbahaya: parameter default dapat menutupi parameter yang seharusnya diisi. Melanggar aturan "tidak ada penulisan otomatis". |
| **Dampak kompatibilitas/import** | Rute arsip yang mengandalkan plan otomatis perlu plan eksplisit saat impor. Operator harus mengisi plan manual. Ini penambahan langkah kerja yang disengaja. |
| **Uji regresi** | `function-plan-official-editor.mjs` (simpan/readback eksplisit); QA `MES-function-plan-0026-qa-20261127.md`. Uji negatif: pastikan tidak ada plan terbentuk tanpa POST. |

### PD-05 — Batas panjang teks: UTF-16, bukan code point

| Field | Isi |
| --- | --- |
| **Perilaku PIMS** | Validator ExtJS menghitung **unit UTF-16**. |
| **Bukti masalah** | `length(text)` di PostgreSQL menghitung code point, sedangkan form menghitung unit UTF-16. Karakter di luar BMP dihitung 1 oleh DB dan 2 oleh form — batas berbeda antara UI dan server. Sumber: `0031:1-2`. |
| **Keputusan MES** | `engineering.utf16_units(value)` = `length(value) + regexp_count(value COLLATE "C", [\u010000-\u10FFFF])` (`0031:3-6`). Dipakai pada validasi nama, PCB, dan plan. |
| **Alasan/manfaat** | Server dan form harus memakai batas yang sama. Tanpa ini, teks yang lolos di UI dapat ditolak server (atau sebaliknya) — bug yang sulit dilacak dan bergantung pada karakter yang dipakai. |
| **Dampak kompatibilitas/import** | Teks arsip yang panjangnya berada di batas dapat berubah status valid/tidak valid. Nilai lama yang sudah tersimpan tetap dipertahankan; hanya perubahan baru yang divalidasi. |
| **Uji regresi** | QA `MES-function-plan-0026-qa-20261127.md`; QA `MES-trailing-space-model-code-qa-20261127.md` (UTF-16, legacy nulls, over-limit unchanged values). |

### PD-06 — Bentrok rentang serial/namespace

| Field | Isi |
| --- | --- |
| **Perilaku PIMS** | Alokasi nomor serial/barcode pada rentang yang bertumpuk tidak selalu terdeteksi di muka. |
| **Bukti masalah** | Rentang bertumpuk memungkinkan dua unit menerima nomor identik — duplikat identitas yang tidak dapat dibatalkan setelah tercetak. |
| **Keputusan MES** | View `serial_namespace_conflicts` + penolakan `SERIAL_NAMESPACE_RANGE_CONFLICT` pada seri baru dan alokasi (`0029:25-44,81-88`). Perubahan rentang yang merusak alokasi lama ditolak `SERIAL_NAMESPACE_HAS_ALLOCATIONS` (`0029:57,65`). Batas atas 11-digit dijaga (`0038:1-19`); `next_base` diperlebar ke `numeric(31,0)` agar batas atas tidak overflow (`0016:1-5`). |
| **Alasan/manfaat** | Identitas unit adalah kunci telusur. Bentrok merusak traceability dan tidak dapat diperbaiki setelah barcode tercetak. |
| **Dampak kompatibilitas/import** | Rentang arsip yang bertumpuk harus dirapikan sebelum impor. Konflik lama tetap dapat **diperiksa** (view), tetapi seri/alokasi baru pada namespace yang bentrok ditolak. |
| **Uji regresi** | `engineering-identity-capacity.mjs`, `identity-series-retry.mjs`, QA `MES-serial-namespace-0029-qa-summary.md`. |

### PD-07 — Idempotensi tulis

| Field | Isi |
| --- | --- |
| **Perilaku PIMS** | POST tanpa kunci idempotensi; pengiriman ulang dapat menggandakan data. |
| **Bukti masalah** | Tanpa receipt, retry setelah timeout jaringan tidak dapat dibedakan dari permintaan baru. Ini menghasilkan duplikat pada entitas yang seharusnya unik. |
| **Keputusan MES** | `Idempotency-Key` UUID wajib (`commands.rs:226-232`); receipt + hash payload dalam transaksi yang sama (`0004:77-81`, `commands.rs:264-276,299-306`). Key sama + payload beda = 409. |
| **Alasan/manfaat** | Retry aman. Operator dapat mengulang tanpa takut menggandakan. Prasyarat untuk klien yang tidak andal jaringannya. |
| **Dampak kompatibilitas/import** | Setiap klien (termasuk importer) wajib mengirim UUID. Importer yang mengulang batch harus memakai key stabil per baris agar tidak menggandakan. |
| **Uji regresi** | `engineering-api.mjs` (idempotency replay); `core/commands.rs:267-275`. |

### PD-08 — Konflik versi optimistik

| Field | Isi |
| --- | --- |
| **Perilaku PIMS** | Dua sesi dapat saling menimpa perubahan tanpa peringatan. |
| **Bukti masalah** | Tanpa token versi, penulisan terakhir menang secara diam-diam (*lost update*) — perubahan operator A hilang tanpa jejak. |
| **Keputusan MES** | `edit_version` pada rute (`0007:2,120`), token `version` pada WO draft (`0037:69`), token `bom_version` pada BOM (`0025:28-31`). Semua menghasilkan 409 dan UI menahan draf. |
| **Alasan/manfaat** | Tidak ada kehilangan kerja diam-diam. Konflik menjadi terlihat dan dapat diputuskan operator. |
| **Dampak kompatibilitas/import** | Importer wajib membaca versi terbaru sebelum menulis; tidak dapat menulis buta. Batch impor harus menangani 409 dengan GET ulang. |
| **Uji regresi** | `function-plan-save-lock.mjs` (PASS 4/4), `engineering-bom-conflict.mjs`, QA `MES-route-release-conflict-focus-qa-20261127.md`. |

### PD-09 — Snapshot rute dan WO

| Field | Isi |
| --- | --- |
| **Perilaku PIMS** | WO menunjuk konfigurasi yang dapat berubah setelah WO dibuat. |
| **Bukti masalah** | Tanpa snapshot, rilis rute baru dapat mengubah arti langkah pada WO lama — unit yang sudah diproduksi tidak lagi dapat direproduksi. |
| **Keputusan MES** | Langkah dibekukan ke `engineering.released_route_steps` saat `Draft → Released` (`0012:41-52,62-69`); `route_detail` membaca snapshot (`0012:54-61`). WO memvalidasi revisi `Released` saat dibuat (`0005:31-37`, `0035:51-54`). |
| **Alasan/manfaat** | Reproduksibilitas. WO lama tetap menunjuk revisi lamanya meski ada rilis baru. |
| **Dampak kompatibilitas/import** | Rilis baru tidak "memperbaiki" WO lama. Bila WO lama perlu konfigurasi baru, itu WO baru atau keputusan eksplisit — bukan efek samping. |
| **Uji regresi** | `engineering-binding-release.mjs`; QA `MES-order-route-function-plan-qa-20261127.md` (readback WO-CONTOH-PIMS). |

### PD-10 — Aksi salin yang menyalin field salah

| Field | Isi |
| --- | --- |
| **Perilaku PIMS** | Action `CopyProCommmx` pada controller arsip hanya menyimpan nama, kategori, dan PCB — bukan menyalin konfigurasi komunikasi. |
| **Bukti masalah** | Nama aksi menjanjikan penyalinan komunikasi, tetapi isi yang tersimpan adalah identitas model. Operator yang memakai aksi ini mendapat model dengan nama/kategori/PCB tersalin dan komunikasi **kosong** — kehilangan konfigurasi tanpa peringatan. Sumber: `Matriks-Audit-Seluruh-Engineering-PIMS-MES-f49a.md` (baris Komunikasi per model). |
| **Keputusan MES** | Tidak meniru aksi ini. Tidak ada aksi salin semu; penyalinan harus menyalin apa yang dijanjikan atau tidak ada sama sekali. Cakupan komunikasi per model masih **UNSUPPORTED** sampai D-05. |
| **Alasan/manfaat** | Aksi yang menyalin sebagian lebih berbahaya daripada tidak ada aksi: kegagalan tidak terlihat. |
| **Dampak kompatibilitas/import** | Bila komunikasi per model masuk lingkup, salin harus menyalin seluruh field komunikasi + verifikasi readback. Sampai itu ada, operator menyalin manual dan memverifikasi. |
| **Uji regresi** | Belum ada — bergantung pada D-05. Bila diimplementasikan, wajib ada uji "salin menghasilkan konfigurasi identik pada semua field". |

### PD-11 — Urutan & identitas perintah Function Plan: kunci urutan sumber eksplisit hanya bila tersedia, runtime `row_id` untuk baris baru, `group`/`index` bukan identity

| Field | Isi |
| --- | --- |
| **Perilaku PIMS** | PIMS hanya memiliki satu kolom `ID` pada tabel perintah Function Plan (`CMDGROUP, GROUPINDEX, ID`), tanpa pemisahan antara identitas baris runtime (`row_id`) dan identitas provenance sumber (`source_id`/`source_item_id`). |
| **Bukti masalah** | Di MES (`0020`/`0039`/`0040`), `row_id` (`line.id`) dipisahkan dari `source_id` (`values.ID`) dan `source_item_id` (baik di `values.source_item_id` maupun tingkat baris `line.source_item_id`) agar tautan `test_item_id` (`0039:90-91`) dan metadata runtime tetap utuh saat label sumber diubah. SQL resmi `engineering.save_function_plan` (`0039:87`) menghitung `position` dengan `ORDER BY grp, group_idx, CASE WHEN rid~'^[0-9]+$' THEN rid::numeric END NULLS LAST, rid COLLATE "C"` (`rid = r->>'id'`). Jika FE menyortir dengan `source_id`, memfabrikasi `CMDGROUP`/`GROUPINDEX` untuk baris baru, memperlakukan `group`/`index` sebagai identity, atau menimpa `row_id` saat operator mengubah `ID baris asal`, urutan `recipe_commands.position` dan tautan `test_item_id` akan rusak saat readback. |
| **Keputusan MES** | (1) Kunci urutan sumber eksplisit (`CMDGROUP`, `GROUPINDEX`/`Execution Order`) dipakai **hanya bila tersedia** (`NULLS LAST`, tidak pernah difabrikasi pada baris baru); `GROUPINDEX` menjadi authority atas alias `Execution Order` bila keduanya ada; (2) baris baru & tie-breaker memakai **runtime `row_id`/SQL `rid`** (`numeric row_id` dulu, lalu `C-order row_id`, fallback `originalIndex`) persis seperti SQL `0039:87`, dan suntingan `ID baris asal` di `FunctionPlanEditor` selalu mempertahankan `row_id`; (3) **`source_id` menjadi authority untuk pencocokan metadata/runtime lama**, bukan untuk posisi eksekusi; bila `source_id` tidak ada, provenance fallback ke `row_id`, sementara `row_id` tetap authority urutan; (4) **`group`/`index` bukan identity** — beberapa baris dengan `CMDGROUP`/`GROUPINDEX` sama tetap terpisah oleh `row_id` dan tidak pernah menyimpulkan `test_item_id`; (5) `source_item_id` tidak pernah menjadi kunci urutan atau metadata lintas item, hanya provenance item pada tingkat baris/values; (6) `clonePlanLine`, `copyFunctionPlanToDraft`, `validateOfficialFunctionPlan`, dan `recipeToFunctionPlan` melestarikan `source_item_id` serta provenance salinan. |
| **Alasan/manfaat** | Menjaga kesesuaian antara pratinjau FE dan `position` DB **untuk algoritme yang diuji** (tie-break `grp` → `group_idx` → numerik `row_id` → `C-order row_id` → `originalIndex`), menjaga kaitan `test_item_id` tetap utuh saat label provenance diubah, dan mencegah asumsi semu atas `group`/`index` sebagai kunci identitas. Klaim kesetaraan **terbatas pada urutan yang diuji** (`tests/engineering-command-sequence.mjs`, `engineering-control-and-ux.mjs`); bukan klaim kesetaraan penuh seluruh perilaku PIMS. |
| **Dampak kompatibilitas/import** | Untuk data impor PIMS standar di mana `row_id === source_id` **dan** `CMDGROUP`/`GROUPINDEX` terisi, urutan mengikuti contoh uji `(0,50,2) → (0,50,10) → (1,1,4)`. Ini **contoh yang diuji**, bukan bukti kesetaraan untuk semua kombinasi data. Baris baru dengan UUID `row_id` tanpa `CMDGROUP`/`GROUPINDEX` tetap `null` pada `cmdgroup`/`group_index`/`source_order` dan tersusun deterministik di akhir menurut `row_id`; inheritance tidak menghidupkan kembali metadata `row_id` lama. |
| **Uji regresi** | `tests/engineering-command-sequence.mjs` (51/51: tie-break `CMDGROUP`/`GROUPINDEX`/`row_id` numerik, C-order non-BMP, baris baru, non-identity `group`/`index`, provenance persistence), `tests/e2e/engineering-control-and-ux.mjs` (FE ordering/readback `row_id="10"/"2"`), `tests/e2e/core_commands.py` (API→PostgreSQL ordering, source_id metadata inheritance, source_item_id readback), `tests/database/control-provenance-regression.sql` (runtime row identity + copied `test_item_id`), artifact `core-86d61992ad684575a620de8270dbcd09`, `tests/e2e/function-plan-3800-preview.mjs`, `tests/e2e/function-plan-official-editor.mjs`, `tests/e2e/function-plan-409-draft-protection.mjs`, `tests/e2e/saved-function-plan-dialog.mjs`. **Batas klaim:** yang diuji adalah algoritme tie-break dan preservasi provenance di atas; bukan bukti bahwa setiap kombinasi data PIMS menghasilkan urutan sama. |

### PD-12 — Salin Function Plan lintas protokol harus ditandai tinjauan draf dan memblokir rilis rute

> **Catatan rekonsiliasi.** Area ini juga tercatat sebagai **`P-06`** (§4) karena sebagian keputusannya masih terbuka. Pembagiannya mengikuti pola `P-01`: **guard-nya sudah berlaku dan terdaftar sebagai perilaku MES yang diperbaiki (entri ini)**, sedangkan **kebijakan translasi protokolnya masih KEPUTUSAN TERBUKA (`P-06`)**. Jangan membaca keduanya sebagai kontradiksi.

| Field | Isi |
| --- | --- |
| **Perilaku PIMS** | `SynProFunplan` membersihkan tiga koleksi tujuan (commands, items, frames) lalu menyalin isi plan asal ke `FunplanID` tujuan; nama dan `RuleType` tujuan tidak diubah, dan salinan tidak diberi penanda bahwa protokol asal berbeda dari protokol tujuan (`Engineering-backend-88ac.md:23`). |
| **Bukti masalah** | Menyalin perintah dari plan protokol A ke plan protokol B menghasilkan baris yang **tampak sah** padahal belum pernah diuji pada protokol tujuan. Tanpa penanda, operator dan gerbang rilis memperlakukan salinan sebagai plan normal, sehingga rute dapat dirilis dengan perintah yang tidak kompatibel dengan adapter tujuan. `engineeringRouteMessages.ts:271-276` sudah menyediakan teks peringatan, tetapi teks saja tidak mengikat gerbang rilis. |
| **Keputusan MES** | Salinan lintas protokol diberi `review_status: "draft_review"` dan `cross_protocol: true` beserta `cross_protocol_warning` (`apps/portal/src/parameters/commandSequence.ts:565,595-628,673-675`). Rilis rute **diblokir** selama masih ada langkah dengan salinan lintas protokol: `EngineeringModel.tsx:421` mengembalikan `false` untuk aksi `release`, `:603` menambahkan `crossProtocolCopies.length>0` ke daftar `blocked`, dan `:654` menampilkan alasan blokir. MES **tidak mengklaim** kompatibilitas protokol. |
| **Alasan/manfaat** | Mencegah rilis rute yang berisi perintah hasil salin lintas protokol tanpa tinjauan manusia; menjaga agar ketidakcocokan protokol ditemukan saat authoring, bukan saat eksekusi station. |
| **Dampak kompatibilitas/import** | Salin **dalam protokol yang sama** tetap berjalan seperti sebelumnya (tiga koleksi tersalin, tanpa penanda blokir). Hanya salinan yang protokol asal ≠ protokol tujuan yang ditandai dan memblokir rilis. Impor arsip PIMS yang tidak melalui jalur salin tidak terpengaruh. |
| **Uji regresi** | `tests/engineering-command-sequence.mjs` (`clonePlanLine` & `copyFunctionPlanToDraft` copy+save+reload mempertahankan `source_item_id`, referensi revisi/protokol sumber, & peringatan lintas protokol), `tests/e2e/core_commands.py` + `tests/database/control-provenance-regression.sql` (source revision/protocol wajib, readback persisten, API release gate 409; artifact `core-86d61992ad684575a620de8270dbcd09`) dan `tests/e2e/function-plan-3800-preview.mjs` (banner tinjauan draf persisten setelah copy+save+reload; blokir rilis FE). Status domain translasi lintas protokol tetap **KEPUTUSAN TERBUKA (`P-06`)**, tetapi enforcement server sudah berlaku. |

### UNSUPPORTED — Control 3/4 legacy ditolak di jalur operasional (guard `0040`; impor & semantik tetap `P-01`)

| Field | Isi |
| --- | --- |
| **Perilaku PIMS** | Arsip PIMS menyimpan Control 3/4 dan menghubungkannya ke WO; dropdown historis memuat nilai 0–4 saat `BASEFLOWCONTROL=1`. |
| **Bukti masalah** | MES hanya memiliki kebijakan `flow_policies` untuk 0/1/2 (`0001:337-343`), sedangkan semantik Qty/Inspection untuk 3/4 belum terdokumentasi. Mengonversi 3/4 ke 0/1/2 dapat mengubah arti bisnis dan membuat histori tampak valid padahal tidak. |
| **Keputusan MES** | Kelas paritas jalur operasional: **UNSUPPORTED**. Pertahankan baris legacy untuk readback (**GET tetap berhasil**, `registers.rs:238,260` menampilkan `flow_control` apa adanya), tetapi tolak nilai baru dan seluruh mutasi/readiness terhadap baris 3/4 dengan **penolakan eligibility eksplisit** `UNSUPPORTED_FLOW_CONTROL` (HTTP 422 via `commands.rs:36-37`) serta kunci strict read-only di FE (zero POST/zero revisi): Function Plan/configure, point/expected, bind/unbind (termasuk dialog rilis), remove/RecordActions, release, simulator, dan WO readiness. Guard berada di trigger `0040:3-15` (`route_steps`), `:17-31` (binding), `:33-42` + `:44-56` (coverage/rilis/eligibility), `:76`, `:94-96`. Tidak ada normalisasi diam-diam ke 0/1/2. |
| **Alasan/manfaat** | Mencegah eksekusi dengan semantik yang tidak diketahui, menjaga provenance/histori, dan membuat penolakan eksplisit. |
| **Dampak kompatibilitas/import** | Impor arsip & semantik domain 3/4 tetap **KEPUTUSAN TERBUKA (`P-01`)**. Arsip 3/4 dapat dibaca dan diaudit secara read-only/quarantine; impor tidak boleh mengaktifkan rute, mengonversi otomatis ke 0/1/2, atau membuat WO sampai `P-01` diputuskan. |
| **Uji regresi** | `tests/database/control-provenance-regression.sql`, `tests/e2e/core_commands.py` (bukti `tests/e2e/artifacts/core-86d61992ad684575a620de8270dbcd09`), dan `tests/e2e/engineering-control-and-ux.mjs` (FE strict read-only zero POST/zero revisi). |

## 4. Proposal keputusan (area ambigu/berisiko tinggi)

Proposal ini **tidak memblokir** pekerjaan lain. Gap lain tetap dilanjutkan sambil keputusan diproses.

### P-01 — Control 3/4 (menggantikan K-01/D-03)

**Status per 2026-11-27 — tetap KEPUTUSAN TERBUKA.** Guard penolakan sudah berlaku, tetapi P-01 **tidak ditutup** sampai ada evidence PASS yang disepakati untuk arti domain 3/4 dan jalur impor arsipnya.

| Aspek | Isi |
| --- | --- |
| **Kelas** | **KEPUTUSAN TERBUKA** — bukan SAMA, bukan DIPERBAIKI |
| **Sudah berlaku (bukan penutup P-01)** | Migrasi `0040_control_provenance_guards.sql` menolak **eksplisit** `UNSUPPORTED_FLOW_CONTROL` pada `route_steps` (`:3-15`), binding station (`:17-31`), coverage/rilis (`:33-42`), aksi record (`:76`), dan edit rute (`:94-96`). `0041` menambahkan reaktivasi hanya untuk step nonaktif dengan flow control 0/1/2 dan memperbaiki identitas runtime inheritance; `0042` menambahkan validasi provenance copy dan gate release server-side; `commands.rs:36-37` memetakan error domain ke 422/409. Baris legacy **tetap terbaca** lewat GET (`registers.rs:238,260`). Uji dan bukti cluster PostgreSQL bersih: `tests/database/control-provenance-regression.sql`, artifact `core-86d61992ad684575a620de8270dbcd09`. |
| **Yang masih terbuka** | (1) arti domain Control 3/4 (Qty/Inspection); (2) apakah nilainya perlu disimpan sebagai atribut legacy saat impor; (3) apakah impor arsip 3/4 harus diaktifkan, di-quarantine, atau ditolak. |
| **Syarat menutup P-01** | Diperlukan evidence PASS yang eksplisit untuk ketiga butir di atas — bukan hanya "guard menolak". Selama belum ada, P-01 tetap **KEPUTUSAN TERBUKA** dan tidak boleh dilaporkan sebagai selesai. |
| Bukti PIMS | Control 3/4 tersimpan dan terhubung ke WO arsip; dropdown 0–4 saat `BASEFLOWCONTROL=1`. |
| Bukti masalah | Tidak ada dokumentasi arti domain 3/4 di arsip; MES tidak punya `flow_policies` untuk 3/4 (`0001:338`). Mengonversi ke 0/1/2 akan mengubah arti bisnis secara diam-diam. |
| **Dampak kompatibilitas/import** | Arsip 3/4 tetap dapat dibaca, tetapi tidak dapat dinormalisasi, dirilis, dipakai untuk readiness/WO, atau diubah tanpa keputusan semantik. Importer wajib mempertahankan nilai asal dan menandainya read-only. |
| **Usulan (sisa)** | Bila impor arsip membutuhkan nilai 3/4 tersimpan, tambahkan kolom atribut legacy tanpa semantik admission. Rute yang memuatnya tetap tidak dapat dirilis. |
| Alasan | Memungkinkan pembacaan arsip tanpa mengarang semantik, sekaligus mencegah eksekusi dengan arti yang tidak diketahui. |
| Risiko bila salah | Bila 3/4 punya arti yang dibutuhkan produksi, rute arsip tidak dapat dipakai sampai dipetakan. |
| Pemilik | PM/BE |

### P-02 — Struktur procedure induk/anak (menggantikan K-02/D-02)

| Aspek | Isi |
| --- | --- |
| Bukti PIMS | Procedure induk/anak dipisah `FLAG`; `PROCEDUREID` membentuk hierarki. |
| Bukti masalah | PD-01: duplikat posisi/kode nyata di dump. Struktur datar MES menolaknya. |
| **Usulan** | Pertahankan flat + `UNIQUE` (sudah terbukti mencegah PD-01), tambah kolom `source_parent_ref` + `source_tfcode` untuk melestarikan hierarki sebagai **atribut**. Impor memetakan induk/anak ke urutan eksplisit. |
| Alasan | Menjaga integritas urutan tanpa kehilangan informasi arsip. |
| Risiko bila salah | Bila konsumen desktop membutuhkan hierarki sebagai struktur (bukan atribut), perlu view turunan. |
| Pemilik | PM/BE/FE |

### P-03 — `REDOCHECK` vs `allow_retest` (menggantikan K-06/D-04)

| Aspek | Isi |
| --- | --- |
| Bukti PIMS | `REDOCHECK` = restart komunikasi. |
| Bukti masalah | MES `allow_retest` hanya guard run `Finished` (`0002:637-643`) — semantik berbeda. Konversi 1:1 akan mengubah perilaku retest. |
| **Usulan** | Jangan petakan. Tambah field terpisah `restart_comm_on_retest` hanya bila konsumen desktop membutuhkannya, dengan uji tersendiri. |
| Alasan | Dua konsep berbeda; menyatukan akan menyembunyikan perbedaan. |
| Risiko bila salah | Bila desktop mengandalkan `REDOCHECK`, retest dapat berperilaku beda. Perlu konfirmasi konsumen. |
| Pemilik | PM/BE |

### P-04 — Empat status model PIMS (menggantikan K-05/D-07)

| Aspek | Isi |
| --- | --- |
| Bukti PIMS | Status 360001–360004 dengan label; menentukan model aktif/stop. |
| Bukti masalah | MES hanya punya `Draft`/`Released`/`Retired` (`0001:227`) yang menyatakan **status versi**, bukan status pemakaian model. Dua konsep berbeda. |
| **Usulan** | Petakan sebagai atribut terpisah pada `product_models` (mis. `usage_status`), bukan ke status revisi. Jangan memaksa 4 nilai ke 3. |
| Alasan | Status versi dan status pemakaian punya siklus hidup berbeda; menggabungkannya membuat revisi `Released` tidak dapat "distop" tanpa melanggar immutability. |
| Risiko bila salah | Bila laporan PIMS mengelompokkan menurut status versi, perlu view translasi. |
| Pemilik | PM/BE |

### P-05 — Transisi status WO (menggantikan K-03/D-01)

| Aspek | Isi |
| --- | --- |
| Masalah awal | Membuat/mengalokasikan WO menghasilkan `Draft` (`0035`); station mensyaratkan `Released` atau `InProduction` (`0049`). Fixture lama mengubah status langsung dan tidak membuktikan ada aksi rilis di Planning. |
| **Keputusan MES** | Planning merilis `Draft → Released` dengan izin `planning.release`. Revisi model dan rute terkait harus `Released`; jumlah unit dengan barcode dan serial teralokasi harus sama dengan target WO. Rilis memakai revisi yang sudah dipilih pada WO. |
| Kontrak rilis | `POST /api/v1/planning/work-orders/{id}/release`, `Idempotency-Key` UUID, body `{"version": n}`. Sukses mengembalikan `id`, `order_no`, `status: Released`, `version: n+1`. Pengiriman ulang yang identik tidak menambah versi atau audit. Versi basi, status atau alokasi yang tidak memenuhi syarat ditolak (409); izin diperiksa juga saat pengiriman ulang (403). |
| Material per sesi | WO dan permintaan material (MR) memiliki status terpisah. Rilis tidak membutuhkan MR dan tidak mengeluarkan material. Persiapan material bisa dimulai saat WO masih `Draft`; penerimaan tidak merilis WO. Untuk kesiapan sesi, periksa jumlah yang diterima untuk **setiap** komponen pada MR sesi itu. `Received` saja tidak cukup. |
| Uji penerimaan yang disyaratkan | Pada database privat: alokasikan WO 10.000; ajukan dan terima material untuk MR 1.000; periksa WO masih `Draft` dan station menolak. Konfirmasi **Rilis WO** di Planning, baca ulang detail setelah reload, periksa `Released` dan versi naik satu kali. Dengan station dan langkah yang memenuhi syarat, barcode yang sama lolos pemeriksaan status WO. Uji pula rilis tanpa MR, izin ditolak, alokasi tidak lengkap, konflik versi dan kirim ganda. |
| Batas keputusan | Transisi ke `InProduction` saat run pertama dan penegakan kuota material per sesi pada scan station tidak termasuk dalam aksi rilis ini. Tidak ada klaim kesetaraan PIMS atau uji perangkat fisik. |
| Bukti | [Uji tombol Planning, readback PostgreSQL, dan kelayakan station](../testing/planning-wo-release.md) |
| Pemilik | Planning (keputusan rilis); PM/FE/BE/QA (penerimaan MES) |

### P-06 — Salin Function Plan lintas protokol (OPEN / blocked release)

| Aspek | Isi |
| --- | --- |
| Bukti PIMS | `SynProFunplan` menyalin isi plan asal tanpa penanda beda protokol (`RULETYPE`), sehingga perintah antar protokol (mis. `370043` → `370001`) tampak sah tanpa uji kompatibilitas. |
| **Sudah berlaku (`PD-12`)** | Salinan lintas protokol menyimpan `source_item_id`, referensi revisi/protokol sumber (`copy_provenance` & `source_ref`), serta peringatan persisten setelah copy + save + reload. Migration `0042` memvalidasi source route/recipe revision + source/target protocol sebelum fork, dan `assert_function_plan_release_compatible` memblokir release server-side dengan `CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED`; UI tetap menampilkan tinjauan draf. |
| **Yang masih terbuka** | Apakah MES memerlukan jalur translasi/validasi eksplisit antar protokol tertentu, atau salinan lintas protokol tetap wajib diselaraskan/diganti manual sebelum rilis. |
| **Batas trace** | Fixture browser membuktikan UX FE; fixture PostgreSQL/API membuktikan validasi provenance dan server release gate pada migration `0042`. Translasi protokol tetap perlu keputusan PM/BE/FE (`P-06`), tetapi client lain yang memanggil API langsung tetap mendapat gate server. |
| **Uji regresi** | `tests/engineering-command-sequence.mjs`, `tests/e2e/function-plan-3800-preview.mjs` (copy + save + reload + blocked release zero POST + mobile read-only). |
| Pemilik | PM/BE/FE |

## 5. Ringkasan hitungan

| Kelas | Jumlah | Catatan |
| --- | ---: | --- |
| SAMA DENGAN PIMS | 1 | Picker katalog 3800 — authoring **terbatas pada 117 kode teruji** (`function-plan-3800-preview.mjs:402-414`) |
| DIPERBAIKI DARI PIMS | 12 | `PD-01`…`PD-12` (`PD-11` kunci sumber eksplisit/runtime `row_id`/`group`+`index` bukan identity — **klaim terbatas pada algoritme yang diuji**; `PD-12` guard draft-review & blokir rilis salin lintas protokol) |
| UNSUPPORTED | 6 | Control 3/4 runtime/authoring/binding/rilis/WO (`0040`, penolakan eligibility eksplisit), Komunikasi/Display, Frame/ekspor balik, FUNID→driver, Equipment 4200, Parser server 22 label CMDID |
| KEPUTUSAN TERBUKA | 9 | Impor/semantik Control 3/4 (`P-01`, **tetap terbuka sampai ada evidence PASS**), `P-02`…`P-05`, domain salin lintas protokol (`P-06`, blocked release), ekspor balik/label ganda 3800, WO auto-create rute, reaktivasi `Retired → Draft` (`D-08`) |

Angka ini **bukan** skor kualitas.

**Perubahan sejak versi 0.1.** Migrasi `0040_control_provenance_guards.sql` menetapkan Control 3/4 sebagai **UNSUPPORTED** untuk jalur operasional/mutasi/readiness dengan **penolakan eligibility eksplisit** (`422 UNSUPPORTED_FLOW_CONTROL`, strict read-only di FE), sementara GET tetap menampilkan baris legacy; impor arsip & semantik domain Control 3/4 tetap **KEPUTUSAN TERBUKA (`P-01`)** sampai ada evidence PASS. Picker katalog 3800 authoring dipisahkan sebagai **SAMA DENGAN PIMS terbatas pada 117 kode teruji**, dengan **DIPERBAIKI** untuk penanganan label ambigu (`38HG71`/`38HG82`, `3800DB`/`3800F6`) yang tidak dibedakan PIMS; ekspor balik/label ganda tetap **KEPUTUSAN TERBUKA**. `PD-11` mengunci kunci urutan sumber eksplisit hanya bila tersedia, runtime `row_id` untuk baris baru & edit label, serta `group`/`index` bukan identity — **klaim terbatas pada algoritme yang diuji**, bukan kesetaraan penuh. `PD-12` & `P-06` mencatat salin lintas protokol sebagai **OPEN / blocked release** (tinjauan draf dengan provenance & peringatan persisten tanpa klaim kompatibilitas). Reaktivasi `Retired → Draft` dicatat sebagai **KEPUTUSAN TERBUKA (`D-08`)**.

## 6. Dampak ke dokumen lain

| Dokumen | Perubahan yang diperlukan |
| --- | --- |
| `README.md` §3 | Legenda label ditambah empat kelas paritas |
| `pims-mes-mapping.md` §1 | Tabel status diganti empat kelas + rujukan ke dokumen ini |
| `qa-acceptance.md` §1.3 | Aturan QA: mismatch bukan otomatis defect |
| `business-flow.md` §12 | D-01…D-04 tetap ada; rujuk proposal P-01…P-06 |
| `glossary.md` §10a | Tambah istilah "DIPERBAIKI DARI PIMS", "UNSUPPORTED" |

Semua perubahan di atas **sudah diterapkan** pada versi 0.2-draft dokumen terkait.

## 7. Belum diverifikasi

1. Apakah konsumen desktop membutuhkan hierarki procedure sebagai struktur (bukan atribut) — menentukan P-02.
2. Apakah desktop membaca `REDOCHECK` dari konfigurasi — menentukan P-03.
3. Arti domain Control 3/4 dan jalur pemenuhannya di PIMS — menentukan P-01 (guard penolakan sudah berlaku lewat `0040`, semantiknya belum).
4. Apakah ada laporan PIMS yang mengelompokkan menurut 4 status model — menentukan P-04.
5. Integrasi status WO dengan Planning eksternal; P-05 menetapkan otoritas rilis di dalam MES.
6. Apakah ada perilaku PIMS lain yang juga keliru dan belum ditemukan (register ini dibangun dari audit 32/32 + 27/27, bukan dari seluruh perilaku PIMS).
7. Pengujian pilot/operasional guard `0040` belum dilakukan. Verifikasi privat pada cluster PostgreSQL bersih sampai migration `0042` sudah PASS (`core-86d61992ad684575a620de8270dbcd09`); ini bukan bukti terhadap DB operasional.

## 8. Keputusan diperlukan

| ID | Pertanyaan | Pemilik | Blokir? |
| --- | --- | --- | --- |
| P-01 | Control 3/4: semantik domain 3/4 perlu dipetakan, atau cukup ditolak seperti sekarang (`0040`)? | PM/BE | Tidak — guard sudah berlaku, gap lain lanjut |
| P-02 | Hierarki procedure: atribut atau struktur? | PM/BE/FE | Tidak |
| P-03 | `REDOCHECK`: field baru atau tidak dipetakan? | PM/BE | Tidak |
| P-04 | 4 status model: atribut terpisah atau dipetakan ke revisi? | PM/BE | Tidak |
| P-05 | Rilis di dalam MES telah diputuskan; lihat kontrak dan uji penerimaan §4. | PM/FE/BE/QA | Tidak membutuhkan keputusan tambahan untuk `Draft → Released`. |
| P-06 | Salin Function Plan lintas protokol: perlu translasi eksplisit atau tetap wajib diselaraskan manual sebelum rilis? | PM/BE/FE | **Ya (pada rute bersalinan lintas protokol)** — rilis rute diblokir selama ketidakcocokan protokol belum diselesaikan |
| D-05 | Komunikasi/Display per model masuk lingkup? | PM/BE/FE | Tidak |
| D-13 | Sahkan register DIPERBAIKI ini sebagai acuan resmi agar mismatch tidak dilaporkan sebagai defect? | PM/QA | Tidak |

## 9. Sumber

- `C:\Users\hexing-9\OpenBot\Shared\Matriks-Audit-Seluruh-Engineering-PIMS-MES-f49a.md` (§"Menu, route dan controller PIMS", §"Matriks fungsi Engineering dan status uji", §"Temuan baru dari dump dan konsumen")
- `C:\Users\hexing-9\OpenBot\Shared\Matriks-QA-Audit-Seluruh-Engineering-a814.md`
- `C:\Users\hexing-9\OpenBot\Shared\Matriks-FE-Audit-Engineering-PIMS-MES-f49a.md`
- `services/runtime/migrations/0001`, `0002`, `0004`, `0007`, `0010`, `0012`, `0016`, `0020`, `0023`, `0024`, `0025`, `0026`, `0029`, `0030`, `0031`, `0035`, `0037`, `0038`, `0039`, `0040`, `0041`, `0042`
- `services/runtime/src/core/commands.rs`
- `tests/e2e/engineering-route-integrity.mjs`, `engineering-binding-release.mjs`, `engineering-identity-capacity.mjs`, `engineering-bom-conflict.mjs`, `function-plan-save-lock.mjs`, `function-plan-official-editor.mjs`, `engineering-api.mjs`
- Laporan QA 2026-11-27: `MES-P1-PASS-historis-0030-qa-20261127.md`, `MES-function-plan-0026-qa-20261127.md`, `MES-serial-namespace-0029-qa-summary.md`, `MES-route-release-conflict-focus-qa-20261127.md`, `MES-trailing-space-model-code-qa-20261127.md`, `MES-order-route-function-plan-qa-20261127.md`
