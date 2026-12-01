# Alur bisnis Engineering MES

| Atribut | Nilai |
| --- | --- |
| Tanggal | 2026-11-27 |
| Versi dokumen | 0.2-draft |
| Status | Draft untuk review PM/BE/FE/QA/Code Reviewer |
| Pemilik | Documentation Engineer (MES Engineering) |
| Sumber utama | `services/runtime/migrations/0001`–`0042`; `services/runtime/src`; `apps/portal/src/workflows/EngineeringModel.tsx`; `docs/design/api-core.md`; QA 2026-11-27 |
| Kebijakan parity | PIMS adalah referensi, bukan oracle. Penyimpangan yang disengaja: `parity-decisions.md` |

Dokumen ini menjelaskan **alur bisnis** dari model produk sampai readback eksekusi. Alur ini menggambarkan apa yang benar-benar dapat dilakukan sistem hari ini, bukan target paritas PIMS. Bila MES berbeda dari PIMS, perbedaan itu dinilai lewat **kelas paritas** (`parity-decisions.md` §1), bukan dianggap cacat otomatis.

## 1. Ringkasan rantai nilai

```mermaid
flowchart TD
  A[Product Model<br/>revisi + identitas] --> B[Technical Flow / Route<br/>Draft]
  B --> C[Working Procedure<br/>langkah + Control 0/1/2]
  C --> D[Function Plan<br/>commands / points / frames]
  C --> E[Station & Operation Profile<br/>binding per langkah]
  D --> F{Rilis rute}
  E --> F
  A --> G{Rilis model + BOM}
  F --> H[Route Released<br/>snapshot]
  G --> H
  H --> I[Work Order<br/>Draft + alokasi barcode/serial]
  I --> J[Produksi: run per langkah<br/>di luar acceptance web]
  J --> K[Readback: rute per WO<br/>snapshot revisi]
```

Keterangan label: kotak di luar `F`/`G` adalah entitas; `J` adalah **OUT OF SCOPE** untuk acceptance web.

## 2. Tahap 1 — Product Model dan revisi

**Tujuan.** Menetapkan identitas model (kode, nama lokal, nama Inggris, kategori 2100, PCB) dan spesifikasi teknis per revisi.

| Aspek | Perilaku terbukti | Sumber |
| --- | --- | --- |
| Status revisi | `Draft`, `Released`, `Retired` | `0001:227` |
| Buat model | `POST /api/v1/engineering/meters`; server dapat membuat kode bila kosong | `core/commands.rs:519-535`; `0027:120-122` |
| Edit revisi `Draft` | Wajib `base` + `previous` (spec GET terakhir) | `0027:126-128` |
| Edit revisi `Released` | Membuat revisi `Draft` turunan; revisi asal tidak berubah | `0027:129-134` |
| Revisi `Retired` | Tidak dapat diedit; UI menolak jalur `edit=1` | `EngineeringModel.tsx:110` |
| Nama/kategori/PCB | Wajib pada model baru; nilai kosong opsional mewarisi sumber | `0027:53-75`, `0032` |
| Batas panjang | Nama 500, PCB 200, kode 50 karakter; dihitung UTF-16 | `0027:44,55,59,66`; `0031:3-7` |

**Hasil yang diharapkan.** Satu revisi model dengan `id` numerik, `status='Draft'`, dan `specification` yang memuat `_product_master`, `product_family`, `master_version`, `field_definitions`.

**Kondisi gagal.** `422 INVALID_PRODUCT_VALUE`, `422 INVALID_PRODUCT_FIELD`, `409 PRODUCT_MASTER_CHANGED`, `409 ROUTE_VERSION_CONFLICT` (revisi sudah dilewati revisi lain), `403` bila izin kurang.

**Pemulihan.** Baca ulang `GET /api/v1/engineering/meters/{id}` dan kirim ulang dengan `previous` yang baru. Jangan mengubah nilai sumber secara manual di DB.

## 3. Tahap 2 — Technical Flow / Route

**Tujuan.** Menyusun urutan langkah proses untuk satu revisi model.

| Aspek | Perilaku terbukti | Sumber |
| --- | --- | --- |
| Draf rute baru | `POST /api/v1/engineering/routes/draft` dengan `model_id` dan opsional `base` (rute `Released` sumber) | `0007:30-63` |
| Salin dari rute `Released` | Langkah dan binding station disalin; kode rute dipertahankan, revisi naik | `0007:41-61` |
| Status rute | `Draft`, `Released`, `Retired` | `0001:385` |
| Versi edit | `edit_version` naik setiap perubahan; wajib cocok saat menulis | `0007:2,120,165` |
| Urutan | `position > 0`; unik per revisi rute | `0001:397,404` |
| Posisi aktif unik | Indeks parsial `WHERE enabled` | `0023:64-65` |
| Proses unik per rute | `UNIQUE (route_version_id, process_id)` | `0001:403` |

**Hasil yang diharapkan.** Rute `Draft` dengan `id`, `edit_version`, dan daftar `steps` yang dapat dibaca lewat `GET /api/v1/engineering/routes/{id}`.

**Kondisi gagal.** `409 ROUTE_VERSION_CONFLICT` (versi draf berubah), `409 ROUTE_STEP_POSITION_CONFLICT` (posisi bentrok), `422` untuk referensi/tipe salah.

**Pemulihan.** GET ulang rute, tampilkan versi server, minta konfirmasi operator, lalu kirim ulang dengan `version` baru. Tidak ada POST otomatis.

## 4. Tahap 3 — Working Procedure dan Control

**Tujuan.** Menetapkan arti setiap langkah: apakah hanya observasi, wajib berurutan, atau boleh masuk langsung.

| Control | Kode kebijakan | Arti | Efek pada admission |
| --- | --- | --- | --- |
| 0 | `observe_only` | Observasi tanpa memajukan route | `OBSERVATION_ONLY`; tidak memajukan route |
| 1 | `sequential` | Urutan wajib berurutan | Langkah sebelumnya wajib punya PASS sah |
| 2 | `direct_entry` | Masuk langsung berizin | `DIRECT_ENTRY_AUTH_REQUIRED` selama kebijakan prinsipal belum ditetapkan |
| 3 | — | Legacy PIMS | **Ditolak 422 `UNSUPPORTED_FLOW_CONTROL`** untuk semua mutasi/readiness; baris legacy tetap terbaca (`0040`) |
| 4 | — | Legacy PIMS | **Ditolak 422 `UNSUPPORTED_FLOW_CONTROL`** untuk semua mutasi/readiness; baris legacy tetap terbaca (`0040`) |

Sumber: `0001:337-343` (CHECK `legacy_code IN (0,1,2)`), `0001:1156-1159` (seed), `0002:645-652` (admission), `0002:650` (`DIRECT_ENTRY_AUTH_REQUIRED`), `apps/portal/src/workflows/EngineeringModel.tsx:59-60`, `0040:1-144` (guard Control 3/4), `commands.rs:36` (pemetaan 422). Kelas paritas: Control 3/4 = **UNSUPPORTED** untuk jalur operasional + **KEPUTUSAN TERBUKA** untuk impor/semantik (**P-01**); Control 0/1/2 = **SAMA DENGAN PIMS** dengan definisi PASS yang diperbaiki (**PD-03**).

Aturan tambahan yang terbukti:

- Langkah Control 0 tidak boleh menjadi `required_for_completion`. Sumber: `0002:212-217` (`OBSERVATION_CANNOT_BE_COMPLETION_REQUIREMENT`).
- Control 3/4 pada langkah membuat rilis diblokir di UI, POST 3/4 ditolak 422, dan sejak migrasi `0040` guard database juga menolak Function Plan/configure/point/expected, bind/unbind, remove/RecordActions, rilis, readiness, dan WO dengan `UNSUPPORTED_FLOW_CONTROL`. Sumber: `EngineeringModel.tsx:543,601-602`; `0040:3-144`; `commands.rs:36`; `tests/database/control-provenance-regression.sql`; artifact `core-38c1372d8f104430b02d22fddfc3c534`.
- Control 2 memerlukan otorisasi tersendiri; sampai kebijakan tersedia, admission mengembalikan `DIRECT_ENTRY_AUTH_REQUIRED`. Sumber: `0002:650`, `0020:181`, `0022:78`, `core/command_preview.rs:58`.

**Belum diverifikasi.** Pemetaan semantik Control 3/4 PIMS (Qty/Inspection) ke domain MES. Guard penolakan sudah berlaku (`0040`), tetapi arti domainnya belum dipetakan. Lihat **Konflik K-01** dan **K-06**.

## 5. Tahap 4 — Function Plan

**Tujuan.** Menyimpan konfigurasi pengujian per langkah: daftar command, item/row parameter, dan frame.

| Aspek | Perilaku terbukti | Sumber |
| --- | --- | --- |
| Endpoint | `POST /api/v1/engineering/routes/edit` dengan `action:"function_plan"` | `core/commands.rs:110` |
| Izin | `engineering.edit`; rilis memakai `engineering.release` | `core/commands.rs:186-187` |
| Prasyarat | Rute `Draft`, `version` = `edit_version` saat ini, langkah `enabled`; `action:add` memulihkan step nonaktif yang didukung sebelum insert | `0039:13-14`; `0041:20-38` |
| Tiga koleksi | `commands`, `points`, `frames`; setiap baris wajib `id` string unik dan `values` objek string | `0039:18-23` |
| Urutan | `CMDGROUP`, lalu `GROUPINDEX` (alias `Execution Order` hanya bila `GROUPINDEX` kosong), lalu `row_id`/`rid` numerik dan C-order; `source_id` hanya authority metadata/provenance | `0039:47-50,87`; `apps/portal/src/parameters/commandSequence.ts:152-188`; `docs/design/api-core.md:144` |
| Kode berulang | Diizinkan bila ID baris berbeda | `0039:24`; QA `function-plan-official-editor.mjs` |
| Wait Time mentah | Teks sumber disimpan persis (`0025`), satuan kosong | `0039:55`; QA 2026-11-27 |
| Metadata runtime | Baris yang identitas + isinya sama mewarisi metadata lama, tetapi `row_id`/`test_item_id` memakai identitas runtime saat ini; `source_id` dan `source_item_id` tetap provenance | `0034`, `0039:59-72`, `0041:77-176` |
| Fork resep | Setiap simpan membuat revisi resep draf untuk langkah tujuan | `0020:34-35` |

**Hasil yang diharapkan.** Respons `{id, step, recipe_id, edit_version}` dan readback `steps[].recipe.parameters.function_plan` pada GET berikutnya.

**Kondisi gagal.** `422 INVALID_FUNCTION_PLAN`, `409 ROUTE_VERSION_CONFLICT`, `409` bila rute sudah `Released`.

**Pemulihan.** Tahan editor, GET ulang rute, tampilkan pilihan "Gunakan draf saya" / "Gunakan versi server", lalu simpan eksplisit. Sumber: QA `function-plan-409-draft-protection.mjs` (PASS 3/3).

**Catatan penting.** Simpan Function Plan **tidak** mengeksekusi perintah dan **tidak** mengevaluasi PASS/NG. Itu lingkup desktop/simulator (OUT OF SCOPE).

## 6. Tahap 5 — Station, bench, dan operation profile

**Tujuan.** Mengikat langkah ke station aktif dan profil operasi `Released`.

| Aspek | Perilaku terbukti | Sumber |
| --- | --- | --- |
| Pilihan station/profil | `GET /api/v1/engineering/station-options` | `registers.rs:116-122` |
| Sumber pilihan | Pasangan station aktif + profil `Released` yang sudah dipakai pada rute `Released` | `0013:1-10` |
| Bind | `POST /engineering/routes/edit` `action:"bind"` dengan `station` dan `profile` | `0013:30-43` |
| Unbind | `action:"unbind"` | `0013:44-48` |
| Station nonaktif | `409 STATION_NOT_ACTIVE` | `0013:32-33` |
| Profil bukan `Released` | `409 STEP_OPERATION_PROFILE_NOT_RELEASED` | `0013:34-35` |
| Pasangan tidak pernah dipakai bersama | `409 STATION_PROFILE_INCOMPATIBLE` | `0013:36-38` |
| Sudah terikat | `409 STATION_ALREADY_BOUND` | `0013:43` |
| Belum terikat | `409 STATION_NOT_BOUND` | `0013:47` |
| Blocker rilis | `STEP_OPERATION_PROFILE_NOT_RELEASED` pada `route_binding_state` | `0015:1-13` |

**Hasil yang diharapkan.** Setiap langkah `enabled` + `required_for_completion` memiliki minimal satu binding `active`. Readback: `steps[].stations[]` dengan `binding_active`, `active`, `profile_status`, `release_blocker`.

**Kondisi gagal.** 409 di atas; `503` bila katalog tidak tersedia (UI menampilkan tombol Coba lagi yang hanya mengirim GET).

**Pemulihan.** GET ulang `station-options` dan detail rute; pilih ulang; konfirmasi eksplisit. Sumber: QA `route-release-dialog-fixture.mjs` (PASS, 2026-11-27).

## 7. Tahap 6 — Rilis

Ada **dua gerbang rilis** yang independen. Keduanya wajib lulus sebelum WO dapat dibuat.

### 7.1 Rilis model + BOM

| Prasyarat | Aturan | Sumber |
| --- | --- | --- |
| Revisi berstatus `Draft` | `MODEL_REQUIRES_DRAFT` bila bukan | `0025:33` |
| Token BOM | `bom_version` wajib dan harus cocok | `0025:28,31` |
| BOM tidak kosong | `BOM_REQUIRED` | `0025:34-35` |
| Kunci baris | `BOM_WRITE_BUSY` bila transaksi lain mengunci | `0025:32` |
| Digest isi | `content_sha256` dihitung saat rilis | `0025:44-46` |

Endpoint: `POST /api/v1/engineering/model-revisions/{id}/release`. Izin: `engineering.release` (`core/commands.rs:188`).

### 7.2 Rilis rute

| Prasyarat | Aturan | Sumber |
| --- | --- | --- |
| Model `Released` | `MODEL_NOT_RELEASED` | `0002:206-208` |
| Minimal satu langkah wajib | `ROUTE_NEEDS_REQUIRED_STEP` | `0002:209-211` |
| Tidak ada langkah wajib Control 0 | `OBSERVATION_CANNOT_BE_COMPLETION_REQUIREMENT` | `0002:212-217` |
| Semua resep terikat `Released` | `STEP_RECIPE_NOT_RELEASED` | `0002:218-225` |
| Tidak ada profil non-`Released` terikat | `STEP_OPERATION_PROFILE_NOT_RELEASED` | `0002:226-233` |
| Cakupan station | `REQUIRED_STEP_STATION_MISSING` | `0012:1-12`, `0015:15-24` |
| Digest isi | `content_sha256` wajib saat `Released` | `0002:186-191` |

Endpoint: `POST /api/v1/engineering/routes/edit` `action:"release"`. Izin: `engineering.release` (`core/commands.rs:186`).

**Efek rilis.** Rute dan resep yang masih `Draft` di dalamnya ikut menjadi `Released`. Sumber: `0007:121-128`.

**Kondisi gagal.** Semua kode di atas dipetakan ke 409 oleh `core/commands.rs:40-47`.

**Pemulihan.** GET ulang detail rute/model, perbaiki prasyarat, lalu kirim ulang. Rilis tidak pernah otomatis diulang oleh UI.

## 8. Tahap 7 — Work Order

**Tujuan.** Membuat WO yang terikat pada snapshot model + rute `Released`, lalu mengalokasikan barcode dan serial.

| Aspek | Perilaku terbukti | Sumber |
| --- | --- | --- |
| Draf WO tanpa model | `POST /api/v1/planning/work-order-drafts` | `0035:85-102` |
| Edit draf | `PUT /api/v1/planning/work-order-drafts/{id}` dengan `version` | `0037:59-69` |
| Alokasi | `POST /api/v1/planning/work-orders/{id}/allocate` | `0035:104-153` |
| WO langsung | `POST /api/v1/planning/work-orders` | `0035:28-83` |
| Model wajib `Released` | `MODEL_NOT_RELEASED` | `0035:51-52` |
| Rute wajib `Released` untuk model itu | `ROUTE_NOT_RELEASED_FOR_MODEL` | `0035:53-54` |
| Seri harus milik revisi model | `IDENTITY_SERIES_MODEL_MISMATCH` | `0035:56` |
| Kapasitas barcode | `BARCODE_RANGE_EXHAUSTED` | `0035:57` |
| Seri/namespace bentrok | `SERIAL_NAMESPACE_RANGE_CONFLICT` | `0029:40-44` |
| Output serial sudah dipakai | `SERIAL_OUTPUT_ALREADY_RESERVED` | `core/commands.rs:50-51` |
| Bentuk draf vs teralokasi | CHECK: semua kolom model/rute/qty NULL atau semua terisi | `0035:13-20` |

**Hasil yang diharapkan.** WO dengan `order_no`, `planned_qty`, `material_qty`, `status='Draft'`, satu unit per barcode + serial terikat, dan `allocated_count` sama dengan quantity.

**Kondisi gagal.** 409 untuk semua kode domain di atas; 422 untuk `INVALID_WORK_ORDER`; 404 bila referensi tidak ada.

**Pemulihan.** Perbaiki seri/rentang atau pilih rute lain, lalu kirim ulang dengan `Idempotency-Key` baru. Pengiriman ulang key yang sama mengembalikan hasil semula.

**Rilis WO (keputusan P-05).** Setelah model, rute dan seluruh barcode/serial dialokasikan, Planning mengonfirmasi **Rilis WO** untuk mengubah `Draft` menjadi `Released`. Permintaan material (MR) adalah transaksi terpisah: untuk WO 10.000 unit, Planning dapat mengajukan komponen bagi 1.000 unit pertama. Penerimaan material itu tidak mengubah status WO. Sebelum menjalankan sesi, periksa jumlah terima setiap komponen pada MR sesi tersebut. Station memeriksa status WO (`Released`/`InProduction`), unit, rute, station dan aturan langkah (`0049`); pemeriksaan status WO saja tidak membuktikan kesiapan material. Lihat [P-05: kontrak dan kriteria uji](parity-decisions.md#p-05--transisi-status-wo-menggantikan-k-03d-01).

## 9. Tahap 8 — Eksekusi dan readback

**OUT OF SCOPE untuk acceptance web.** Yang termasuk lingkup dokumentasi ini hanya readback data yang dikonsumsi desktop.

| Kebutuhan readback | Endpoint | Bentuk |
| --- | --- | --- |
| Rute per WO | `GET /api/v1/registers/wo-routes?wo=<order_no>` | `Work order`, `Rute`, `Urutan`, `Kode proses`, `Flow Control`, `Revisi rute`, `Resep uji` (`registers.rs:238`) |
| Detail rute | `GET /api/v1/engineering/routes/{id}` | `steps[].recipe.parameters.function_plan`, `stations[]` |
| Unit teralokasi | `GET /api/v1/planning/work-orders/{id}/units` | barcode + serial |
| Spesifikasi model per WO | `GET /api/v1/engineering/meter-specification?work_order=<no>` | identitas + spec |
| Spesifikasi per barcode | `GET /api/v1/engineering/meter-specification?barcode=<barcode>` | identitas + spec |

Snapshot yang harus tetap stabil: WO lama tetap menunjuk revisi rute/model saat WO dibuat. TERBUKTI: `0005:31-37` (validasi saat pembuatan), `0015`, QA `engineering-binding-release.mjs` (snapshot WO lama sama setelah rilis baru).

## 10. Aturan lintas tahap

| Aturan | Pernyataan | Sumber |
| --- | --- | --- |
| Tidak ada auto-POST | Pilihan, filter, bahasa, dan perubahan profil hanya mengubah state lokal | QA `model-choice-canonical-picker.mjs`, `product-field-inline-draft.mjs` |
| Idempotency | Setiap POST memerlukan UUID `Idempotency-Key`; key sama + payload beda = 409 | `core/commands.rs:226-232,264-275` |
| Revisi immutability | `Released`/`Retired` tidak dapat diubah; hanya `Released → Retired` | `0002:178-183` |
| Audit | Setiap command sukses menulis `mes.audit_events` | `core/commands.rs:301-305` |
| Snapshot | WO memakai revisi rute/model yang dirilis saat pembuatan | `0005:31-37`, `0035:51-54` |
| Control 3/4 | Ditolak 422 `UNSUPPORTED_FLOW_CONTROL` untuk semua mutasi/readiness; baris legacy tetap terbaca | `0040:1-144`, `commands.rs:36`, `0001:337-343` |
| Mismatch bukan defect | Perbedaan PIMS↔MES dinilai lewat kelas paritas, bukan sebagai cacat otomatis | `parity-decisions.md` §1 |
| PIMS bukan oracle | Perilaku PIMS yang terbukti keliru tidak disalin; MES memakai perilaku yang diperbaiki | `parity-decisions.md` §3 (PD-01…PD-12) + register UNSUPPORTED |

## 11. Belum diverifikasi

1. Bukti penerimaan P-05 harus memakai tombol dan API rilis pada WO yang sama; perubahan status langsung di fixture bukan bukti alur operator.
2. Pemetaan procedure induk/anak PIMS ke struktur flat MES (K-02, proposal **P-02**).
3. Perilaku runtime Control 3/4 dan arti Qty/Inspection (K-01, proposal **P-01**).
4. Pemisahan REDOCHECK vs `allow_retest` (K-06, proposal **P-03**).
5. Paritas picker katalog 3800 dan kontrak frame untuk ekspor balik ke adapter.
6. Komunikasi per model dan Display per model: belum ada padanan MES (D-05, UNSUPPORTED sementara).
7. Apakah konsumen desktop membutuhkan hierarki procedure sebagai struktur, bukan atribut (menentukan P-02).
8. Apakah ada integrasi status WO dengan Planning eksternal (di luar P-05).

## 12. Keputusan diperlukan

Proposal lengkap beserta bukti, risiko, dan pemilik ada di `parity-decisions.md` §4. Tabel ini adalah indeks alur.

| ID | Pertanyaan | Pemilik | Proposal | Blokir alur? |
| --- | --- | --- | --- | --- |
| D-01 | Diputuskan: Planning merilis WO secara eksplisit di MES. | PM/FE/BE/QA | **P-05** | Uji jalur operator diperlukan untuk menerima tahap 7→8. |
| D-02 | Apakah struktur rute MES memakai identitas procedure induk, atau tetap flat dengan kunci sumber terpisah? | PM/BE/FE | P-02 | Tidak |
| D-03 | Apa domain resmi Control 3/4, dan apakah MES perlu mendukung atau hanya menyimpan sebagai referensi read-only? | PM/BE | P-01 | Tidak |
| D-04 | Apakah `REDOCHECK` dipetakan ke field baru, atau tetap tidak dipetakan? | PM/BE | P-03 | Tidak |
| D-05 | Apakah komunikasi/display per model masuk lingkup MES, dan siapa konsumennya? | PM/BE/FE | — (UNSUPPORTED sementara) | Tidak |
| D-13 | Sahkan `parity-decisions.md` sebagai register resmi agar mismatch terdaftar tidak dilaporkan sebagai defect? | PM/QA | — | Tidak |

### 12.1 Penyimpangan yang sudah diputuskan (tidak menunggu keputusan)

Area berikut **sudah diputuskan dan berlaku**; tidak perlu keputusan baru dan tidak boleh dilaporkan sebagai defect paritas:

| Area | Keputusan MES | ID | Bukti |
| --- | --- | --- | --- |
| Duplikat posisi/kode langkah | Ditolak | PD-01 | `0001:403`, `0023:65` |
| Imutabilitas revisi `Released` | Dikunci total | PD-02 | `0002:178-183` |
| PASS langkah wajib tanpa resep | Ditolak | PD-03 | `0024`, `0030` |
| Plan otomatis langkah non-0 | Tidak dibuat | PD-04 | `0020:34-35` |
| Batas panjang teks | UTF-16, bukan code point | PD-05 | `0031:3-6` |
| Bentrok rentang serial | Ditolak | PD-06 | `0029:40-44` |
| Idempotensi tulis | Wajib | PD-07 | `commands.rs:226-232` |
| Konflik versi optimistik | 409 | PD-08 | `0025:31`, `0007:120` |
| Snapshot rute/WO | Dibekukan | PD-09 | `0012:41-69` |
| Aksi salin komunikasi | Tidak ditiru | PD-10 | Matriks Reviewer |

## 13. Sumber

- `services/runtime/migrations/0001_schema_mes_v1.sql` (skema inti, `flow_policies`, `route_steps`, seed 27 PRC)
- `services/runtime/migrations/0002_guards_and_commands.sql` (`version_guard`, admission, rilis rute)
- `services/runtime/migrations/0005_work_order_commands.sql`, `0010_portal_record_controls.sql`
- `services/runtime/migrations/0007_engineering_configuration.sql`, `0012`, `0013`, `0015`, `0023`, `0025`
- `services/runtime/migrations/0020`, `0026`, `0033`, `0034`, `0039` (Function Plan)
- `services/runtime/migrations/0027`, `0031`, `0032` (identitas model)
- `services/runtime/migrations/0029`, `0038` (namespace dan rentang serial)
- `services/runtime/migrations/0035`, `0036`, `0037` (WO draft/atribut)
- `services/runtime/src/core/commands.rs`, `registers.rs`
- `apps/portal/src/workflows/EngineeringModel.tsx`
- `docs/design/api-core.md`, `docs/design/function-plan-command-types.md`
- `C:\Users\hexing-9\OpenBot\Shared\qa-mes-web-scope-20261127\qa-scope-contract-20261127.md`
- Laporan QA 2026-11-27 (lihat `qa-acceptance.md` §4)
