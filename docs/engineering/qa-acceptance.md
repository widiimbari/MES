# QA acceptance Engineering MES

| Atribut | Nilai |
| --- | --- |
| Tanggal | 2026-11-27 |
| Versi dokumen | 0.2-draft |
| Status | Draft untuk review PM/BE/FE/QA/Code Reviewer |
| Pemilik | Documentation Engineer (MES Engineering) |
| Audiens | QA, PM, BE, FE |
| Lingkup | Batas acceptance web, inventaris uji, register P0/P1/P2, hasil pemeriksaan konsistensi |

Dokumen ini **tidak** menyatakan kelulusan produk. Dokumen ini menetapkan **apa yang boleh disebut lulus** untuk MES web, bukti apa yang tersedia per 2026-11-27, dan apa yang masih terbuka.

## 1. Batas acceptance web vs desktop

**Koreksi Engineering, 28 November:** gunakan [matriks titik masuk WO/rute/prosedur/plan, screenshot asli dan tiga konsumen](station-test-lists.md). Jangan menguji urutan layar wajib. Pada API draf, buktikan daftar dapat disimpan dan dibaca ulang sebelum binding; pada fixture station, uji resep dan profil yang dipin, respons/sampel, serta nol run untuk evaluator yang tidak didukung. Satu rute fixture hanya satu contoh urutan. Acceptance ini tidak membuktikan semua plugin, ambang atau perangkat PIMS.

Sumber: `C:\Users\hexing-9\OpenBot\Shared\qa-mes-web-scope-20261127\qa-scope-contract-20261127.md`; `docs/testing/README.md:3-9`.

### 1.1 Termasuk acceptance MES web (TERBUKTI)

| Kategori | Kriteria | Contoh bukti |
| --- | --- | --- |
| CRUD | Create/read/update/arsip pada model, rute, resep, pilihan, WO | `engineering-api.mjs`, `engineering-choice-lists.mjs` |
| Validasi | 422 untuk nilai/struktur tidak valid; batas panjang UTF-16 | `engineering-product-model.py`, `0031` |
| Otorisasi | 403 tanpa izin/aktor; izin per command | `core/commands.rs:249-252`; `record-permissions.mjs` |
| Idempotency | Key sama + payload sama = hasil sama; payload beda = 409 | `core/commands.rs:264-276`; `engineering-api.mjs` |
| Konflik versi optimistik | 409 `*_VERSION_CONFLICT`, `RECORD_CHANGED` | `0025:31`, `0007:120`, `0037:69` |
| Persistensi | Data tetap ada setelah reload sesi baru | `function-plan-official-editor.mjs` |
| Readback PostgreSQL | Nilai terbaca kembali sama dengan yang ditulis | `engineering-product-model.py`, `function-plan-runtime-metadata.py` |
| Kontrak webâ†’DBâ†’desktop | Bentuk data yang dikonsumsi desktop benar | `docs/design/api-core.md:132-150` |
| Snapshot/histori | WO lama tetap menunjuk revisi lama | `engineering-binding-release.mjs` |

### 1.2 Di luar acceptance MES web (OUT OF SCOPE)

| Kategori | Alasan | Pemilik bukti |
| --- | --- | --- |
| Eksekusi perangkat, PLC, scanner, adapter | Bukan tanggung jawab web | Desktop/simulator/pilot |
| Evaluasi PASS/NG saat run | Butuh runtime station | Desktop/simulator |
| Replay perintah dan respons adapter | Bukan kontrak web | Desktop |
| Dispatch/admission station | Butuh station aktif | Desktop |
| Throughput dan pengukuran lini | Butuh perangkat | Pilot |
| Installer dan packaging | Bukan acceptance web | Release engineering |

**Aturan pelaporan.** Uji yang memuat asersi perangkat **tidak boleh** dihitung sebagai bukti acceptance web. Uji campuran (mis. `function-plan-wo.py`) hanya boleh dikutip pada bagian simpan/readback/otorisasi/versi, bukan pada bagian replay/evaluasi.

### 1.3 Aturan parity untuk QA dan Code Reviewer

Acuan: `parity-decisions.md` Â§1.2. Kebijakan yang berlaku: **PIMS adalah referensi, bukan oracle.**

1. **Mismatch bukan otomatis defect.** Sebelum mencatat defect paritas, periksa `parity-decisions.md` Â§2â€“Â§3. Bila area terdaftar sebagai **DIPERBAIKI DARI PIMS** atau **UNSUPPORTED**, uji yang benar adalah **uji perilaku MES yang diperbaiki**, bukan uji kesamaan dengan PIMS.
2. **Jangan menguji MES agar sama dengan bug PIMS.** Contoh: jangan menulis uji yang menuntut MES menerima dua langkah di posisi 110 (PD-01), atau menuntut PASS tanpa resep (PD-03).
3. **Uji regresi wajib mengunci keputusan.** Setiap entri DIPERBAIKI wajib punya uji yang **gagal** bila perilaku PIMS yang salah dikembalikan. Uji tanpa asersi semacam itu belum memenuhi syarat.
4. **Perbedaan tak terdokumentasi tetap defect** â€” tetapi defect **dokumentasi**, bukan defect produk. Laporkan agar register diperbarui, jangan langsung mengubah MES agar sama dengan PIMS.
5. **Penyimpangan tanpa bukti masalah adalah defect.** Bila MES berbeda dari PIMS tanpa entri register dan tanpa alasan tertulis, itu cacat produk.

| Kelas | Yang diuji QA |
| --- | --- |
| SAMA DENGAN PIMS | Uji kesamaan nilai/urutan/readback terhadap PIMS |
| DIPERBAIKI DARI PIMS | Uji bahwa perilaku **MES yang diperbaiki** berlaku, plus uji negatif bahwa perilaku PIMS ditolak |
| UNSUPPORTED | Uji bahwa MES **menolak/mengabaikan secara eksplisit**, bukan gagal diam-diam |
| KEPUTUSAN TERBUKA | Jangan jadikan kriteria lulus; catat sebagai "Belum diverifikasi" |

### 1.4 Kebijakan urutan dan identitas perintah Function Plan (acuan: `parity-decisions.md` PD-11)

Aturan yang berlaku, dan yang harus diuji QA:

| Situasi baris | Kunci urutan | Kunci identitas | Catatan |
| --- | --- | --- | --- |
| Baris impor/fork yang membawa `CMDGROUP`/`GROUPINDEX`/`Execution Order` eksplisit | Nilai eksplisit itu, `NULLS LAST` | `source_id` / `source_item_id` sebagai provenance | Jangan memfabrikasi nilai yang tidak ada |
| Baris baru tanpa kunci eksplisit | runtime `row_id` (numerik lalu C-order) | `row_id` | Selaras `0039:87-91` |
| `CMDGROUP` / `GROUPINDEX` | **Bukan** identitas | â€” | Hanya kunci urutan; jangan dipakai sebagai identitas baris |

**Aturan uji.** Jangan menuntut MES memakai `source_id` sebagai tie-breaker (itu perilaku PIMS yang diperbaiki). Uji yang benar: pratinjau FE harus sama dengan `position` tersimpan di PostgreSQL, dan `row_id` tidak boleh berubah saat `ID baris asal` diedit.

### 1.5 Pemisahan picker 3800 vs ekspor balik 3800

Dua hal ini **kelas paritasnya berbeda** dan tidak boleh digabung dalam satu kriteria lulus:

| Area | Kelas | Yang diuji |
| --- | --- | --- |
| Picker katalog 3800 (authoring, 117 kode) | **SAMA DENGAN PIMS** (terbatas pada 117 kode teruji) + **DIPERBAIKI** (label ambigu) | Kesamaan: 117 kode unik & 114 label Inggris unik tampil dan dapat dipilih. Perbaikan yang disengaja: label duplikat (`38HG71`/`38HG82`, `3800DB`/`3800F6`) **diperingatkan tanpa menebak**, teks custom/legacy dipertahankan â€” PIMS tidak membedakannya karena `CODENAME` dipakai sebagai nilai sekaligus label. **Jangan** menguji MES agar menyamakan label duplikat secara diam-diam, dan **jangan** mengklaim stabilitas label di luar 117 kode itu |
| Katalog 3800 ekspor balik & identitas label ganda | **KEPUTUSAN TERBUKA** | Jangan dijadikan kriteria lulus; bentuk ekspor balik PIMS belum ditetapkan |
| Frame/Model Test untuk ekspor balik | **UNSUPPORTED** (sementara) | MES menyimpan koleksi, domain belum ditetapkan |
| Parser/preview per CMDID (22 label) | **UNSUPPORTED** (sementara) | Simpan mentah + pratinjau baca-saja; parser server belum ada |

### 1.6 Control 3/4: penolakan eligibility eksplisit, dan batas GET vs mutasi

Control 3/4 **tetap UNSUPPORTED**. Yang harus diuji adalah **penolakan eksplisit**, bukan ketiadaan jalur.

| Jalur | Perilaku MES | Bukti | Yang diuji QA |
| --- | --- | --- | --- |
| **GET / baca** (register `routes`, `wo-routes`, detail rute/WO) | Baris 3/4 **tetap terbaca**; `flow_control` ditampilkan apa adanya, tanpa normalisasi ke 0/1/2 | `registers.rs:238,260` (kolom `Flow Control` dibaca langsung dari `route_steps`) | Nilai 3/4 tampil sebagai 3/4, bukan 0/1/2; halaman tidak error |
| **Mutasi** (`engineering/routes/edit`, `routes/draft`, `meters`, `identity-series`, `records/actions`, rilis model/rute) | Ditolak **eksplisit** `422 UNSUPPORTED_FLOW_CONTROL`; zero POST tersimpan | `0040:3-15` (trigger `route_steps`), `:17-31` (binding), `:33-42` (coverage/rilis), `:76`, `:94-96`; pemetaan 422 di `commands.rs:36-37` | Status 422 + kode `UNSUPPORTED_FLOW_CONTROL`, **bukan** 500/400/diam-diam sukses; tidak ada revisi baru |
| **Eligibility** (rilis rute, readiness WO, binding station) | Baris 3/4 **tidak memenuhi syarat**; `route_has_station_coverage` menganggap baris non-0/1/2 selalu gagal | `0040:44-56` | Rilis/readiness **gagal dengan alasan eksplisit**, bukan lolos |

**Aturan uji.** Jangan menulis uji yang mengharapkan MES menerima nilai 3/4, dan jangan menulis uji yang mengharapkan baris 3/4 **hilang** dari GET. Yang benar: GET berhasil menampilkan baris legacy, dan setiap upaya mutasi/eligibility ditolak dengan kode eksplisit.

## 2. Inventaris uji (`tests/e2e`)

Total berkas: 61 (46 `.mjs`, 12 `.py`, 1 `.sql`, plus fixture/pendukung). Berikut yang relevan untuk Engineering.

### 2.1 Dalam lingkup acceptance web

| Berkas | Cakupan | Kelas |
| --- | --- | --- |
| `engineering-api.mjs` | Model CRUD, idempotency replay, persistensi PLN/SGC/PCB, rilis/BOM, revisi/histori, readback WO/barcode | TERBUKTI |
| `engineering-product-model.py` | Field model, auth, nilai invalid, idempotency, legacy preservation, readback PG | TERBUKTI |
| `engineering-choice-lists.mjs` | CRUD katalog pilihan, nilai, izin, versi basi, validasi, readback | TERBUKTI |
| `engineering-choice-normalization.mjs` | Normalisasi nilai pilihan | TERBUKTI |
| `engineering-provisioning.mjs` | Konfigurasi seri identitas | TERBUKTI |
| `engineering-identity-capacity.mjs` | Integritas rentang dan kapasitas | TERBUKTI |
| `identity-series-retry.mjs` | Retry setelah konflik seri | TERBUKTI |
| `engineering-route-integrity.mjs` | CRUD rute, integritas langkah, blocker rilis, konflik versi | TERBUKTI |
| `engineering-binding-release.mjs` | Binding station/profil, snapshot WO lama | TERBUKTI |
| `route-release-dialog-checks.mjs` | Dialog rilis rute dan blocker | TERBUKTI |
| `route-release-dialog-fixture.mjs` | Fixture dialog rilis + retry GET | TERBUKTI |
| `route-binding-lock-targeted.mjs` | Kunci binding terarah | TERBUKTI |
| `engineering-bom-conflict.mjs` | Konflik BOM (stale/busy) | TERBUKTI |
| `engineering-bom-lock.mjs` | Kunci tulis BOM | TERBUKTI |
| `engineering-bom-version.py` | Token versi BOM | TERBUKTI |
| `engineering-control-and-ux.mjs` | Control 0/1/2 dan penolakan 3/4 | TERBUKTI |
| `function-plan-official-editor.mjs` | Editor resmi, ID baris, WAITTIME mentah, lookup 3700/3800, salin 3 koleksi, readback sesi baru | TERBUKTI |
| `function-plan-3800-preview.mjs` | Picker 3800 117 kode (`38HG71`/`38HG82`), pratinjau data MES + banner `UNSUPPORTED` parser 22 label CMDID, peringatan lintas protokol salin plan, 375px/1440px, nol auto-POST | TERBUKTI |
| `saved-function-plan-dialog.mjs` | Dialog read-only Function Plan per WO: fokus Tab/Shift+Tab terkurung di modal, 0 warning `aria-hidden`, 4 tab, Escape restore fokus, 375px tanpa overflow, WO tanpa plan, nol tulis | TERBUKTI |
| `function-plan-409-draft-protection.mjs` | Perlindungan draf saat 409 | TERBUKTI |
| `function-plan-save-lock.mjs` | Kunci simpan vs GET; otoritas route/version | TERBUKTI |
| `function-plan-recovery-focus.mjs` | Fokus pemulihan | TERBUKTI |
| `engineering-function-plan.py` | Simpan/readback plan (bagian replay di luar scope) | TERBUKTI (parsial) |
| `engineering-command-preview.py` | Preview command (bagian eksekusi di luar scope) | TERBUKTI (parsial) |
| `product-field-inline-draft.mjs` | Draf inline, tanpa auto-POST | TERBUKTI |
| `model-choice-canonical-picker.mjs` | Picker kanonik, tanpa auto-POST | TERBUKTI |
| `model-choice-legacy-tab.mjs` | Tab pilihan legacy | TERBUKTI |
| `product-master.mjs` | Master data produk | TERBUKTI |
| `product-model-identity-checks.mjs` | Identitas model | TERBUKTI |
| `meter-profile-reset-checks.mjs` | Reset profil meter | TERBUKTI |
| `order-model-labels.mjs` | Label model WO + nol POST saat ganti bahasa | TERBUKTI |
| `choice-list-dialog-conflicts.mjs` | Konflik dialog choice list | TERBUKTI |
| `master-data-catalog-focus.mjs` | Fokus katalog master data | TERBUKTI |
| `grid-ime.mjs` | Input IME pada grid | TERBUKTI |
| `parameters.mjs` | Halaman parameter | TERBUKTI |
| `planning.mjs` | WO/MR CRUD, alokasi idempoten, unik barcode/serial | TERBUKTI |
| `core-postgres.py`, `core_commands.py` | WO/MR CRUD, kuantitas turunan BOM, persistensi stok/MR | TERBUKTI |
| `web-m1.mjs` | Alur web M1 | TERBUKTI |
| `identity-allocation.py` | Alokasi identitas | TERBUKTI |

### 2.2 Di luar acceptance web (tetap bukti desktop/simulator)

| Berkas | Alasan |
| --- | --- |
| `station-fixture-runs.py` | Eksekusi fixture station, respons adapter, dispatch, evaluasi FCT/Calibration |
| `function-plan-wo.py` | Bagian `dispatch`, `result`, `simulate-plan`, evaluasi item |
| `engineering-function-plan.py` (bagian replay) | Replay sintetis, event list, PASS/NG |
| `engineering-command-preview.py` (bagian eksekusi) | Respons adapter, mismatch |
| `station-retry-focus.mjs`, `run.py` | Perilaku desktop station, GUI, installer |
| `autoline-example.mjs`, `ng-case-example.mjs`, `delivery-trace.mjs`, `finished-goods-allocation.mjs`, `admin-reports.mjs`, `hms-navigation.mjs`, `motion.mjs`, `portal.mjs`, `portal-database.mjs`, `owner-demo.mjs`, `engineering.mjs` | Demo/simulator/end-to-end lain; bukan acceptance Engineering web |

## 3. Register prioritas P0/P1/P2

**Peringatan metodologi.** Label `P0`/`P1`/`P2` **tidak** berasal dari register prioritas formal di repo MES. Label ini disusun dari bukti audit/QA per 2026-11-27 dan hanya muncul di nama berkas Shared. Register ini adalah **usulan** yang perlu disahkan PM.

Definisi yang dipakai di sini:

| Prioritas | Definisi | Kriteria lulus |
| --- | --- | --- |
| **P0** | Pelanggaran integritas data atau kebenaran yang dapat merusak histori/kontrak | Ada uji otomatis yang membuktikan perilaku benar **dan** tidak ada regresi terbuka |
| **P1** | Regresi yang sudah ditugaskan dengan bukti PASS/FAIL sebagian | Ada bukti PASS berulang di build kandidat |
| **P2** | Gap paritas atau UX yang tidak memblokir integritas | Ada keputusan lingkup + uji setelah keputusan |

### 3.1 P0 â€” integritas dan kebenaran

| ID | Item | Bukti benar | Status | Pemilik |
| --- | --- | --- | --- | --- |
| P0-01 | Idempotency: key sama + payload sama = hasil sama; payload beda = 409 | `core/commands.rs:264-276`; `engineering-api.mjs` | TERBUKTI | BE |
| P0-02 | Revisi `Released`/`Retired` immutable; hanya `Released â†’ Retired` | `0002:178-183` | TERBUKTI | BE |
| P0-03 | Snapshot rute saat rilis; WO lama tidak berubah setelah rilis baru | `0012:41-69`; `engineering-binding-release.mjs` | TERBUKTI | BE |
| P0-04 | Langkah wajib harus punya PASS sah; `0030` menutup celah historis | `0024`, `0030`; QA `MES-P1-PASS-historis-0030-qa-20261127.md` (47 asersi) | TERBUKTI | BE/QA |
| P0-05 | Konflik BOM tidak boleh menimpa data (`BOM_VERSION_CONFLICT`, `BOM_WRITE_BUSY`) | `0025:28-32`; `engineering-bom-conflict.mjs`, `engineering-bom-lock.mjs` | TERBUKTI | BE |
| P0-06 | Kapasitas dan benturan rentang serial/barcode ditolak, bukan dipotong diam-diam | `0004:26-33`, `0016`, `0029:40-44`, `0038`; `engineering-identity-capacity.mjs` | TERBUKTI | BE |
| P0-07 | Tidak ada auto-POST dari pilihan/filter/bahasa/profil | `model-choice-canonical-picker.mjs`, `product-field-inline-draft.mjs`, `order-model-labels.mjs` | TERBUKTI | FE |
| P0-08 | Control 3/4 legacy read-only; semua mutasi/readiness dan nilai baru ditolak | `0040:1-144`; `tests/database/control-provenance-regression.sql`; artifact `core-86d61992ad684575a620de8270dbcd09` | TERBUKTI | BE/FE |
| P0-09 | Tidak ada DELETE baris versi/histori | `0002:172-174`; `0004:82-93` | TERBUKTI | BE |

### 3.2 P1 â€” regresi yang sudah ditugaskan

| ID | Item | Bukti | Status | Pemilik |
| --- | --- | --- | --- | --- |
| P1-01 | Kunci GET setelah POST 200 Function Plan (stale same-version GET) | `function-plan-save-lock.mjs` PASS 4/4 | TERBUKTI | FE/BE |
| P1-02 | Warisan metadata runtime Function Plan per baris saat hanya metadata berubah | `0034`, `0039:59-72`, `0040`, `0041`; `tests/e2e/function-plan-runtime-metadata.py`, `tests/database/control-provenance-regression.sql`, `tests/e2e/core_commands.py`; artifact `core-86d61992ad684575a620de8270dbcd09` | **TERBUKTI** â€” row cocok mewarisi metadata/source authority, `row_id` mengikuti runtime saat ini, `test_item_id` tetap tertaut, ordering APIâ†’PG sama dengan FE, `row_id/source_id/source_item_id` tetap terpisah, row baru/default terisolasi | BE/QA |
| P1-03 | Nilai `sgc`/`krn`/`spln` bertahan saat bolak-balik profil | QA `MES-meter-sgc-krn-spln-qa-20261127.md`; QA `MES-meter-profile-p2-qa-20261127.md` | PARSIAL â€” UI PASS, aturan payload masih K-07 | PM/BE |
| P1-04 | PASS historis untuk langkah (migrasi `0030`) | `MES-P1-PASS-historis-0030-qa-20261127.md` (47 asersi) | TERBUKTI | BE/QA |
| P1-05 | Metadata Function Plan `0026` (batas UTF-16, 27 kode) | `MES-function-plan-0026-qa-20261127.md` | TERBUKTI | BE |
| P1-06 | Kode model dengan spasi akhir dipertahankan persis | `MES-trailing-space-model-code-qa-20261127.md` | TERBUKTI | FE/BE |
| P1-07 | Fokus dialog rilis rute setelah konflik | `MES-route-release-conflict-focus-qa-20261127.md` | TERBUKTI | FE |
| P1-08 | Fokus retry BOM | `MES-BOM-retry-focus-qa-20261127.md` | TERBUKTI | FE |
| P1-09 | Fokus 409 Function Plan | `MES-function-plan-409-focus-qa-20261127.md` | TERBUKTI | FE |
| P1-10 | Rilis station independen dari rilis rute | `MES-station-release-independent-qa-20261127.md` | TERBUKTI | BE/FE |
| P1-11 | Bind/unbind 409/503 | `MES-bind-unbind-p3-qa-20261127.md` | TERBUKTI | BE/FE |
| P1-12 | Fokus dialog `CHOICE_LIST_IN_USE` tidak mengirim POST kedua | `MES-choice-list-291d-p3-qa-20261127.md` PASS 17/17 | TERBUKTI | FE |
| P1-13 | Label model lokal/Inggris pada WO tanpa mengubah kode | `MES-wo-labels-p3-qa-20261127.md` PASS 1/1 | TERBUKTI | FE |
| P1-14 | Fokus dialog read-only Function Plan per WO | `qa-saved-function-plan-focus-containment-20261127`; `saved-function-plan-dialog.mjs` | **TERBUKTI** â€” 20x Tab/Shift+Tab tetap di dialog, Escape/Close restore focus, zero write | FE/QA |
| P1-15 | Katalog pilihan 291d (dialog, target berubah/hilang) | `MES-choice-dialog-291d-qa-20261127.md` | TERBUKTI | FE |
| P1-16 | Identitas runtime `row_id` Function Plan tetap utuh saat `ID baris asal` (`source_id`) diedit | `engineering-control-and-ux.mjs:571-610`; `FunctionPlanEditor.tsx:161-170`; `0041:160-171`; `tests/database/control-provenance-regression.sql`; artifact `core-86d61992ad684575a620de8270dbcd09` | **TERBUKTI** â€” editor mempertahankan `row_id`, backend inheritance menulis `row_id` runtime saat ini dan memetakan `test_item_id` dari row sumber; duplicate/invalid runtime ID ditolak sebelum POST | FE/BE |

### 3.3 P2 â€” gap paritas dan UX

| ID | Item | Status | Pemilik | Keputusan |
| --- | --- | --- | --- | --- |
| P2-01 | Komunikasi per model (105/107) | GAP | PM/BE/FE | D-05 |
| P2-02 | Display/nilai tampilan per model (105/108) | GAP | PM/BE/FE | D-05 |
| P2-03 | Picker katalog 3800 penuh (117 kode unik) | IMPLEMENTED + PASS untuk authoring/readback pada **117 kode teruji**; label duplikat diperingatkan tanpa menebak | FE/BE | Klaim kesamaan **terbatas pada 117 kode** di `pims-plan-projects.json`; stabilitas label di luar itu tidak diklaim. Ekspor PIMS dengan CODENAME/label ganda tetap OPEN DECISION (`P-06`/ekspor balik) |
| P2-04 | Kontrak frame/Model Test untuk ekspor balik | Belum diverifikasi | PM/BE | â€” |
| P2-05 | Control 3/4 domain | KEPUTUSAN TERBUKA | PM/BE | D-03 |
| P2-06 | Translasi TFCODEâ†’PRC | OPEN DECISION | PM/BE | D-06; konteks parent/departemen dan alias belum disahkan |
| P2-07 | Equipment 4200 dan standard manhour | OPEN DECISION | PM/BE | consumer, unit, lifecycle, dan pemilik belum disahkan |
| P2-08 | Parser/preview per CMDID (22 label) | IMPLEMENTED parsial + PASS untuk preview authoring/simulator inert | FE/BE | parser ekspor balik dan adapter runtime tetap OUT/OPEN |
| P2-09 | Salin Function Plan antar langkah | IMPLEMENTED + PASS untuk copy tiga koleksi ke draft | FE/BE | auto-sync tidak ada. Salinan **lintas protokol** ditandai `draft_review` + `cross_protocol`, source revision/protocol divalidasi dan dipersistenkan, serta release diblokir di FE dan server (`0042`, `core_commands.py`, artifact `core-86d61992ad684575a620de8270dbcd09`). Kebijakan translasi protokol masih terbuka (`P-06`) |
| P2-10 | Transisi status WO (`Released`/`InProduction`) | KEPUTUSAN TERBUKA | PM/BE | D-01 |
| P2-11 | Empat status model PIMS (360001â€“360004) | KEPUTUSAN TERBUKA | PM/BE | D-07 |
| P2-12 | Struktur procedure induk/anak rute | KEPUTUSAN TERBUKA | PM/BE/FE | D-02 |
| P2-13 | `REDOCHECK` vs `allow_retest` | KEPUTUSAN TERBUKA | PM/BE | D-04 |
| P2-14 | Empat deklarasi action PIMS tidak ditemukan | Belum diverifikasi | PM/BE | â€” |
| P2-15 | Kontrak ordering Function Plan: group/index, `source_id` authority metadata, `row_id` tie-break, `source_item_id` provenance | **IMPLEMENTED + PASS pada slice FE/API/PG; REVIEW PENDING** â€” belum ditutup | BE/FE/QA/Code Reviewer | `PD-11`; `tests/engineering-command-sequence.mjs` 51/51; `tests/e2e/core_commands.py`; artifact `core-86d61992ad684575a620de8270dbcd09` |

**Aturan penutupan P2-15.** Bukti teknis di atas membuktikan kontrak dan readback, tetapi P2-15 tetap terbuka sampai Code Reviewer dan QA menyetujui authority `source_id` untuk metadata, fallback `row_id/rid` untuk urutan, serta preservation `source_item_id`.

### 3.4 Ringkasan hitungan

| Prioritas | Jumlah | TERBUKTI | PARSIAL | Belum diverifikasi / GAP / Keputusan |
| --- | ---: | ---: | ---: | ---: |
| P0 | 9 | 9 | 0 | 0 |
| P1 | 15 | 14 | 1 | 0 |
| P2 | 15 | 2 | 1 | 12 |

Angka ini **bukan** skor kelayakan rilis. P0 lulus berarti integritas terlindungi, bukan bahwa MES setara PIMS.

## 4. Bukti PASS per 2026-11-27

| Laporan | Hasil | Catatan |
| --- | --- | --- |
| `MES-bind-unbind-p3-qa-20261127.md` | PASS | 409/503, release blocker |
| `MES-BOM-retry-focus-qa-20261127.md` | PASS | Fokus retry BOM |
| `MES-choice-dialog-291d-qa-20261127.md` | PASS | Dialog pilihan |
| `MES-choice-list-291d-p3-qa-20261127.md` | PASS 17/17 | `CHOICE_LIST_IN_USE`, satu POST |
| `MES-choice-list-in-use-qa-20261127.md` | PASS | Blokir arsip daftar terpakai |
| `MES-function-plan-0026-qa-20261127.md` | PASS | Batas UTF-16, 27 kode |
| `MES-function-plan-409-focus-qa-20261127.md` | PASS | Perlindungan draf + fokus |
| `qa-function-plan-p2-20261127/hasil-qa-function-plan-p2-20261127.md` | PASS PostgreSQL/API + Chromium | P1-02 rerun privat lulus: metadata match/default isolation/source immutable |
| `MES-meter-profile-p2-qa-20261127.md` | PASS | Provenance profil, nol POST |
| `MES-meter-sgc-krn-spln-qa-20261127.md` | PASS (UI) | Aturan payload masih K-07 |
| `qa-saved-function-plan-focus-containment-20261127/hasil-qa-saved-function-plan-focus-containment-20261127.md` | PASS | 20x Tab/Shift+Tab containment, restore focus, zero write |
| `MES-P1-PASS-historis-0030-qa-20261127.md` | PASS 47 asersi | PASS historis |
| `MES-product-field-inline-qa-20261127.md` | PASS | Draf inline, tanpa POST |
| `MES-route-release-conflict-focus-qa-20261127.md` | PASS | Fokus konflik rilis |
| `MES-station-release-independent-qa-20261127.md` | PASS | Rilis station independen |
| `MES-trailing-space-model-code-qa-20261127.md` | PASS | Spasi akhir dipertahankan |
| `MES-wo-labels-p3-qa-20261127.md` | PASS 1/1 | Tiga bahasa, nol POST |
| `MES-serial-namespace-0029-qa-summary.md` | PASS | Integritas rentang serial |
| `engineering-qa-coverage-follow-up-20261127.md` | **CAMPURAN (historical)** â€” desktop/simulator PASS; browser PARTIAL; PostgreSQL **BLOCKED**; trace terpadu BLOCKED | Laporan lanjutan lama; bukti backend terbaru ada pada `core-86d61992ad684575a620de8270dbcd09` |

Semua laporan di atas berjalan pada build lokal/privat, bukan PIMS live dan bukan perangkat fisik. Laporan historical yang masih BLOCKED tidak boleh dipakai sebagai bukti terbaru; bukti backend terbaru adalah regresi privat pada artifact `core-86d61992ad684575a620de8270dbcd09`.

## 5. Gate build dan migrasi

| Gate | Perintah | Nilai lulus | Sumber |
| --- | --- | --- | --- |
| Build runtime | `cargo build --release --locked --manifest-path services/runtime/Cargo.toml --bin mes-api --bin mes-core` | Sukses tanpa error | `docs/testing/README.md` |
| Build portal | `npm.cmd --prefix apps/portal run build` | i18n + `tsc --noEmit` + production + simulator sukses | `apps/portal/package.json` |
| Migrasi | fixture `product-model-backend-retest.ps1` | `MIGRATION_GATE=<max>\|<count>\|true\|<checksum-0040>`, `max=count>=41` | `docs/testing/README.md:61` |
| Regresi core | `python tests/e2e/core-postgres.py â€¦` | PASS | `docs/testing/README.md` |
| Regresi web | `node tests/e2e/web-m1.mjs â€¦ --planning` | PASS | `docs/testing/README.md` |

**Gate migrasi.** `product-model-backend-retest.ps1` membuat cluster PostgreSQL fresh, menjalankan binary kandidat `migrate`, memeriksa max/count aktual (`max=count>=41`), status sukses, dan checksum resmi 0040, lalu menjalankan smoke API.

Fixture packaging menegakkan checksum 0040 di `tests/e2e/artifacts/product-model-backend-retest.ps1`:

```powershell
$expected0040 = 'ba07209c374c8d0f5208432fbabb578294b413d09f036eadbe9574b586b049abbf8b6b468c51a02ee53daacab6aeb49c'
# Kandidat boleh memiliki migration setelah 0040; versi 0040 dan checksumnya wajib.
```

Query gate menghasilkan `<max>|<count>|true|<checksum-0040>` dengan max=count aktual dan minimal 41; binary kandidat dengan migration lanjutan tetap diterima bila seluruh migration sukses dan checksum 0040 cocok.

**Bukti backend P0 terbaru.** Build `mes-core` release lulus, lalu `core-postgres.py` lulus pada cluster PostgreSQL privat bersih dengan migration replay sampai `0042`, regresi Control 3/4/provenance, reaktivasi step supported, runtime row identity/test-item mapping, source revision/protocol validation, server release gate copy lintas protokol, API-to-PostgreSQL Function Plan ordering/readback, mismatch pin WO model/rute/seri, concurrent idempotency, replay, readback, dan receipt tunggal. Artifact: `tests/e2e/artifacts/core-86d61992ad684575a620de8270dbcd09`.

## 6. Matriks acceptance per area

| Area | Kriteria acceptance web | Bukti | Status | Kelas paritas |
| --- | --- | --- | --- | --- |
| Model produk | CRUD, validasi UTF-16, PCB, spasi akhir, readback, revisi | `engineering-product-model.py`, QA 2026-11-27 | LULUS | DIPERBAIKI (PD-02, PD-05) |
| Master data produk | CRUD keluarga/atribut, pilihan, 409/503 | `product-master.mjs`, `MES-choice-*` | LULUS | Belum diverifikasi |
| Rute + langkah | CRUD, posisi unik, Control 0/1/2, konflik versi | `engineering-route-integrity.mjs` | LULUS | DIPERBAIKI (PD-01) |
| Function Plan | Simpan/readback, ID baris, urutan, WAITTIME mentah, 409, metadata runtime | `function-plan-*`, `function-plan-runtime-metadata.py` | LULUS | DIPERBAIKI (PD-04) |
| Station binding | Bind/unbind, 409/503, blocker | `engineering-binding-release.mjs` | LULUS | Belum diverifikasi |
| Rilis model + BOM | Gate BOM, token, busy | `engineering-bom-*` | LULUS | DIPERBAIKI (PD-02, PD-08) |
| Rilis rute | Gate station/resep, snapshot | `route-release-dialog-*` | LULUS | DIPERBAIKI (PD-09) |
| Seri identitas | Kapasitas, benturan rentang | `engineering-identity-capacity.mjs` | LULUS | DIPERBAIKI (PD-06) |
| WO | Buat, alokasi, atribut, readback | `planning.mjs`, `core-postgres.py` | LULUS untuk `Draft` | DIPERBAIKI (PD-09) |
| Status WO `Released` | Tidak ada endpoint | â€” | **BLOKIR (K-03)** | KEPUTUSAN TERBUKA (P-05) |
| Komunikasi/Display per model | Tidak ada padanan | â€” | GAP | UNSUPPORTED sementara (D-05) |

**Cara membaca kolom Kelas.** Baris DIPERBAIKI **tidak boleh** dinilai dengan membandingkan MES ke PIMS. Kriteria lulusnya adalah perilaku MES yang diperbaiki (mis. duplikat posisi ditolak dengan 409), bukan kesamaan dengan PIMS. Lihat Â§1.3.

## 7. Hasil pemeriksaan konsistensi dokumen

Pemeriksaan dijalankan pada **9 berkas** `docs/engineering/` (8 dokumen baseline + `parity-decisions.md`) setelah propagasi kebijakan parity. Semua hasil di bawah adalah keluaran pemeriksaan otomatis pada berkas aktual, bukan perkiraan.

| # | Pemeriksaan | Metode | Hasil |
| --- | --- | --- | --- |
| 1 | Tautan relatif antar dokumen menunjuk berkas yang ada | Ekstraksi semua target tautan relatif dan pencocokan nama berkas di `docs/engineering/` | **Lulus** â€” 14 tautan, 0 rusak |
| 2 | Setiap dokumen punya tepat satu H1 | Hitung baris berawalan `# ` | **Lulus** â€” 9/9 berkas H1=1 |
| 3 | Setiap dokumen punya tabel metadata (Tanggal, Versi, Status, Pemilik) | Pencarian kunci di baris awal | **Lulus** â€” 9/9 |
| 4 | Setiap blok kode berpagar punya bahasa | Hitung pagar pembuka tanpa tag bahasa | **Lulus** â€” 6 pagar pembuka, semuanya berbahasa (`mermaid`, `json`, `powershell`); pagar penutup seimbang |
| 5 | Rujukan bagian (`file.md Â§N`) menunjuk heading yang ada | Pencocokan setiap rujukan silang ke peta heading target (termasuk sub-bagian `Â§N.M`) | **Lulus** â€” 62 rujukan, 0 rusak |
| 6 | Istilah konsisten dengan `glossary.md` | Cari sinonim liar: "rilis" sebagai status, "versi" untuk revisi, "control" huruf kecil | **Lulus** â€” tidak ada pelanggaran; semua kemunculan "rilis" adalah kata kerja atau larangan |
| 7 | Tidak ada klaim "100% setara PIMS" atau klaim implementasi baru | Pencarian frasa terlarang; klasifikasi setiap kemunculan | **Lulus** â€” semua kemunculan adalah nama kelas paritas, definisi, atau kalimat larangan; 0 klaim kesetaraan |
| 8 | Tidak ada rahasia/token/kata sandi/data personal | Pencarian pola `password`, `token=`, `Bearer`, email | **Lulus** â€” 0 kemunculan |
| 9 | Setiap prosedur punya 6 bagian wajib | Hitung kemunculan Tujuan/Prasyarat/Langkah/Hasil/Kondisi gagal/Pemulihan per prosedur | **Lulus** â€” 15/15 prosedur `user-guide.md` (15Ã—6), 5/5 `release-runbook.md` (5Ã—6) |
| 10 | Encoding berkas | Hitung U+FFFD dan validasi UTF-8 | **Lulus** â€” 0 karakter pengganti di 9 berkas |
| 11 | Sitasi `file:baris` masih menunjuk baris yang benar setelah working tree berubah | Verifikasi ulang manual setiap sitasi pada `commands.rs`, `registers.rs`, `server.rs`, `tracking.rs`, `factoryModules.ts`, `EngineeringModel.tsx`, `EngineeringStart.tsx`, migrasi `0001`/`0002`/`0012`/`0020`/`0023`/`0025`/`0029` | **Lulus setelah perbaikan** â€” 3 sitasi basi diperbaiki (`factoryModules.ts:126-141`â†’`131-145`, `server.rs:351-353`â†’`397`, `EngineeringStart.tsx:8-12`â†’`8-12,30-34`) |
| 12 | Table rows have the same column count as their header | Count unescaped pipes per row and compare with the previous row | PASS after gate-value escaping and separating gate prose from the table |
| 13 | Setiap rujukan `PD-xx` dan `P-xx` punya definisi | Ekstraksi heading `### PD-xx`/`### P-0x` di `parity-decisions.md` dan pencocokan semua rujukan | **Lulus setelah perbaikan** â€” PD-01â€¦PD-12 dan P-01â€¦P-06 semua terdefinisi; 0 rujukan menggantung |
| 14 | Setiap perbedaan PIMSâ†”MES punya kelas paritas | Cek keempat istilah kelas muncul dan dipakai konsisten di seluruh berkas | **Lulus** â€” 4 kelas terdefinisi di `parity-decisions.md` Â§1, `README.md` Â§3.1, `glossary.md` Â§10a, dan dipakai di `pims-mes-mapping.md`, `qa-acceptance.md`, `business-flow.md` |

### 7.1 Struktur berkas

| Berkas | H1 tunggal | Metadata | Blok kode berbahasa | Tautan internal valid |
| --- | --- | --- | --- | --- |
| `README.md` | Ya | Ya | Ya | Ya |
| `business-flow.md` | Ya | Ya | Ya | Ya |
| `user-guide.md` | Ya | Ya | Ya | Ya |
| `api-data-contract.md` | Ya | Ya | Ya | Ya |
| `pims-mes-mapping.md` | Ya | Ya | Ya | Ya |
| `release-runbook.md` | Ya | Ya | Ya | Ya |
| `qa-acceptance.md` | Ya | Ya | Ya | Ya |
| `glossary.md` | Ya | Ya | Ya | Ya |
| `parity-decisions.md` | Ya | Ya | Ya | Ya |

### 7.2 Istilah dan klaim

| Pemeriksaan | Hasil |
| --- | --- |
| Istilah baku dipakai (Draft, Released, Retired, revision, readback, idempotency, 409 conflict, 422 validation) | Lulus |
| "rilis" hanya dipakai sebagai kata kerja berbahasa Indonesia untuk aksi `release`, bukan sebagai nama status | Lulus â€” status selalu `Released` |
| Control ditulis sebagai "Control 0/1/2" dan "Control 3/4 unsupported" | Lulus |
| Tidak ada frasa "100% setara", "identik dengan PIMS", "menggantikan PIMS" | Lulus â€” frasa "SAMA DENGAN PIMS" hanya dipakai sebagai **nama kelas paritas** yang mensyaratkan uji kesetaraan, bukan sebagai klaim |
| Tidak ada klaim endpoint/fitur baru yang belum ada di source | Lulus â€” semua endpoint bersitasi `file:baris` |
| Tidak ada token, kata sandi, kredensial, atau data personal | Lulus â€” contoh memakai nilai sintetis |
| Setiap perbedaan PIMSâ†”MES punya kelas paritas (SAMA / DIPERBAIKI / UNSUPPORTED / KEPUTUSAN TERBUKA) | Lulus â€” register `parity-decisions.md` Â§2 mencakup 28 area |
| Tidak ada saran menyalin perilaku PIMS yang terbukti keliru | Lulus â€” PD-01â€¦PD-12 dan register UNSUPPORTED/KEPUTUSAN TERBUKA terdokumentasi |

### 7.3 Kelengkapan prosedur

| Dokumen | Jumlah prosedur | Punya 6 bagian |
| --- | ---: | --- |
| `user-guide.md` | 15 (13 prosedur bernomor + 2 sub-prosedur sesi) | 15 |
| `release-runbook.md` | 5 (Aâ€“E) | 5 |
| `business-flow.md` | 8 tahap (format ringkas: tujuan, hasil, gagal, pemulihan) | 8 |

### 7.4 Catatan hasil

| Temuan | Tindakan |
| --- | --- |
| `business-flow.md` memakai format tahap, bukan prosedur operator penuh | Dapat diterima: prosedur operator ada di `user-guide.md`; tahap bisnis memuat tujuan/hasil/gagal/pemulihan |
| Beberapa baris source bersitasi rentang (`0002:206-233`) bukan baris tunggal | Dapat diterima untuk blok gerbang; baris tunggal dipakai bila mengutip satu pesan galat |
| Label P0/P1/P2 adalah usulan, bukan register resmi | Dicatat di Â§3; butuh pengesahan PM |
| Satu temuan FE FAIL (fokus modal, P1-14) tercatat terbuka | Tidak disembunyikan; pemilik FE |

### 7.5 Peringatan snapshot: working tree berubah saat dokumen ini ditulis

Baseline dokumen ini memakai **bukti laporan QA 2026-11-27** dan source yang dibaca selama penulisan. Selama penulisan berlangsung, working tree MES diubah oleh proses lain (bukan oleh penulisan dokumen ini). Berkas berikut memiliki waktu modifikasi setelah pembacaan source:

| Berkas | Waktu modifikasi | Relevansi | Status dalam baseline ini |
| --- | --- | --- | --- |
| `apps/portal/src/workflows/OrderRouteReview.tsx` | 2026-11-27 15:09 | Berkas yang sama dengan temuan P1-14 (fokus dialog read-only) | **IMPLEMENTED+PASS (verifikasi FE)** â€” lulus `saved-function-plan-dialog.mjs` 3/3 berulang di 1440px & 375px; menunggu konfirmasi rerun QA |
| `apps/portal/src/parameters/FunctionPlanEditor.tsx` | 2026-11-27 (diperbarui v0.2) | Editor Function Plan (P2-03 picker 3800 117 kode, P2-08 pratinjau MES + `UNSUPPORTED` banner, P2-09 peringatan lintas protokol) | **IMPLEMENTED+PASS (verifikasi FE)** â€” lulus `function-plan-3800-preview.mjs`, `function-plan-official-editor.mjs`, dan regresi 409/save-lock |
| `apps/portal/src/workflows/engineering-order-route.css` | 2026-11-27 15:09 | Gaya dialog rute per WO | **IMPLEMENTED+PASS (verifikasi FE)** â€” 0 overflow di 375px pada `saved-function-plan-dialog.mjs` |
| `tests/e2e/saved-function-plan-dialog.mjs` | 2026-11-27 15:09 | Uji dialog Function Plan tersimpan | **PASS 3/3 (verifikasi FE)** â€” dijalankan pada build portal terbaru |
| `services/runtime/migrations/0020_function_plan_authoring.sql` | 2026-11-27 14:51 | Fork resep / simpan plan | **Belum diverifikasi** â€” butuh rerun PostgreSQL privat oleh BE/QA |

**Konsekuensi.** P1-14 (`saved-function-plan-dialog.mjs` PASS 3/3 berulang), P2-03 (picker 3800 117 kode), P2-09 (salin 3 koleksi + peringatan lintas protokol), pratinjau baca-saja data MES pada P2-08 (`function-plan-3800-preview.mjs` PASS), dan slice backend `0020`/`0035`/`0040`/`0041`/`0042` pada PostgreSQL privat (`core-86d61992ad684575a620de8270dbcd09`) telah diverifikasi. Parser server 22 label `CMDID`, gate packaging migration 40, trace terpadu, serta item `UNSUPPORTED` / `OPEN DECISION` tetap tercatat terbuka secara jujur. Dokumen ini tidak mengklaim kesetaraan penuh dengan PIMS.

**Catatan metodologi.** Dokumen tidak dapat menjamin source tidak berubah setelah pembacaan. Setiap rilis dokumen berikutnya wajib mencatat commit/hash atau waktu baca source. Repo MES bukan repositori git, sehingga tidak ada hash yang dapat dirujuk â€” lihat Â§8 butir 9.

## 8. Belum diverifikasi

1. Gate packaging `product-model-backend-retest.ps1` menegakkan migration boundary 0041 dan checksum 0040 pada fresh PostgreSQL; regresi backend privat dijalankan terpisah oleh `core-postgres.py`.
2. Perilaku `Retired` pada rute/model yang sudah dipakai WO.
3. Perilaku `GET /engineering/choice-lists` untuk daftar yang diarsipkan.
4. Perilaku `bom_write_pending = null` saat izin tidak mencukupi.
5. Pagination register dengan `q` + filter sekaligus untuk semua nama register.
6. Uji beban nyata untuk `BOM_WRITE_BUSY` dan `STATION_ALREADY_BOUND`.
7. Cakupan frame/Model Test (dump memuat nol frame).
8. Perubahan frontend/backend pada working tree tetap perlu acceptance gabungan terjadwal; slice backend `0040`/`0041`/`0042`, provenance, reaktivasi step, canonical row identity, copy release gate, dan APIâ†’PostgreSQL ordering sudah diuji pada artifact `core-86d61992ad684575a620de8270dbcd09`.
9. Tidak ada hash commit yang dapat dirujuk: repo MES bukan repositori git. Baseline memakai tanggal laporan QA dan waktu baca source.
10. **Gate packaging migration boundary 0041.** Fixture membuat PostgreSQL fresh, menjalankan `migrate`, memeriksa max/count aktual (`max=count>=41`) dan checksum resmi migration 0040, menyalakan `mes-core serve`, dan menjalankan smoke API. Regresi `core-postgres.py` membuktikan replay penuh pada cluster privat; bukti ini bukan pilot/operasional.
11. **Trace end-to-end terpadu belum ada.** Binary terbaru menolak start pada cluster riwayat lama dengan `Error: Database migration history differs from this build` (`tests/e2e/artifacts/function-plan-p2-20261127-134803/mes-core-restart.err.log`, 2026-11-27 18:40), sehingga klaim "Chromium â†’ API â†’ PostgreSQL" tunggal belum dapat dibuat. Berkas `qa-restart.log` yang dikutip laporan lanjutan **tidak ada** di direktori tersebut â€” sitasi itu **Belum diverifikasi**. Rincian batas per slice ada di `parity-slice-trace-20261127.md`.
12. Blokir rilis lintas protokol kini teruji di FE dan API/PG. Fixture browser mempertahankan nol POST rilis; `0042` + `core_commands.py` membuktikan provenance source revision/protocol wajib dan API release mengembalikan 409 `CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED`.
13. Cabang `row_id` tidak valid/ganda pada `ID baris asal` kini ditolak oleh validasi editor sebelum POST (`FunctionPlanEditor.tsx:162-170`, P1-16); backend `0041` juga tidak mewariskan `row_id` lama ketika metadata cocok.
14. Tidak ada bukti uji pada PIMS live, DB operasional, perangkat, atau deployment; itu tetap di luar scope slice ini.

## 9. Keputusan diperlukan

| ID | Pertanyaan | Pemilik |
| --- | --- | --- |
| D-01 | Perlu endpoint transisi status WO, atau rilis WO di luar MES? | PM/BE |
| D-03 | Semantik domain Control 3/4 dan kebutuhan impor/read-only perlu dipetakan lebih lanjut; guard penolakan (`0040`) sudah berlaku | PM/BE |
| D-05 | Komunikasi/Display per model masuk lingkup? | PM/BE/FE |
| D-10 | Sahkan register P0/P1/P2 ini sebagai register prioritas resmi? | PM/QA |
| D-11 | Tetapkan definisi "PASS" acceptance web yang mengikat untuk pilot (kriteria mana yang wajib sebelum pilot)? | PM/QA |
| D-13 | Sahkan `parity-decisions.md` sebagai register resmi, sehingga mismatch yang terdaftar sebagai DIPERBAIKI/UNSUPPORTED tidak dilaporkan sebagai defect oleh QA/reviewer? | PM/QA |
| D-14 | Packaging migration gate | Migration boundary 0041+: fresh PostgreSQL, API smoke, actual `max=count>=41`, and official migration 0040 checksum. | PM/BE/QA |

## 10. Sumber

- `C:\Users\hexing-9\OpenBot\Shared\qa-mes-web-scope-20261127\qa-scope-contract-20261127.md`
- `C:\Users\hexing-9\OpenBot\Shared\Matriks-QA-Audit-Seluruh-Engineering-a814.md`
- `C:\Users\hexing-9\OpenBot\Shared\Matriks-Audit-Seluruh-Engineering-PIMS-MES-f49a.md`
- `C:\Users\hexing-9\OpenBot\Shared\Matriks-FE-Audit-Engineering-PIMS-MES-f49a.md`
- Laporan QA 2026-11-27 (18 berkas, daftar di Â§4)
- `engineering-qa-coverage-follow-up-20261127.md` (laporan lanjutan historical, kini di root repo MES; PostgreSQL/trace BLOCKED pada run lama â€” disuperseded oleh artifact `core-86d61992ad684575a620de8270dbcd09`)
- `docs/testing/README.md`, `docs/testing/hasil-0.1.0.md`, `docs/testing/web-m1.md`
- `tests/e2e/*` (daftar di Â§2)
- `tests/database/control-provenance-regression.sql` (uji regresi guard `0040`)
- `services/runtime/src/core/commands.rs`, `services/runtime/migrations/0001`â€“`0042`
