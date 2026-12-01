# Runbook rilis dan pemulihan konflik (Engineering MES)

| Atribut | Nilai |
| --- | --- |
| Tanggal | 2026-11-27 |
| Versi dokumen | 0.2-draft |
| Status | Draft untuk review PM/BE/FE/QA/Code Reviewer |
| Pemilik | Documentation Engineer (MES Engineering) |
| Audiens | BE, QA, admin Engineering |
| Lingkup | Prosedur rilis konfigurasi dan pemulihan konflik. Tidak ada deploy, PIMS, perangkat, atau DB operasional. |

Runbook ini menjelaskan **aturan revisi/snapshot** dan **prosedur rilis** yang dapat dibuktikan dari source aktif. Setiap prosedur memakai format: Tujuan → Prasyarat → Langkah → Hasil → Kondisi gagal → Pemulihan.

## 1. Aturan revisi dan snapshot (wajib dipahami sebelum rilis)

| Aturan | Pernyataan | Bukti |
| --- | --- | --- |
| Insert harus `Draft` | Versi baru tidak boleh langsung `Released` | `0002:175-177` (`CREATE_DRAFT_FIRST`) |
| Revisi `Released`/`Retired` tidak dapat diubah | Hanya `Released → Retired` tanpa perubahan kolom lain | `0002:178-183` (`RELEASED_VERSION_IMMUTABLE`) |
| Tidak ada DELETE baris versi | `NO_DATA_DELETION` | `0002:172-174` |
| Digest wajib saat `Released` | `content_sha256` harus terisi | `0002:186-191` (`RELEASE_DIGEST_REQUIRED`) |
| Tabel ber-`version_guard` | `model_revisions`, `recipe_versions`, `route_versions`, `station_operation_profiles`, `serial_profiles`, `driver_packages`, `agent_releases` | `0002:240-250` |
| Snapshot langkah rute | Saat `Draft → Released`, langkah disalin ke `engineering.released_route_steps` (immutable) | `0012:41-52,62-69` |
| Detail rute `Released` dibaca dari snapshot | `route_detail` memakai snapshot bila ada, bukan katalog live | `0012:54-61` |
| Resep draf di dalam rute ikut rilis | Semua `recipe_versions` berstatus `Draft` pada langkah rute ikut menjadi `Released` | `0007:121-128` |
| WO memakai revisi saat dibuat | Rilis baru tidak mengubah WO lama | `0005:31-37`, `0035:51-54`, `0012:35-37` |

**Konsekuensi operasional:** setelah rilis, tidak ada cara mengubah rute/resep/model yang sudah `Released`. Perubahan harus lewat revisi baru. Jangan pernah menyarankan edit langsung pada revisi `Released` atau mutasi WO lama.

**Status kebijakan parity.** Aturan di atas **lebih ketat daripada PIMS** dan itu **disengaja** — kelas **DIPERBAIKI DARI PIMS** (PD-02 immutability, PD-09 snapshot). Perilaku PIMS yang mengizinkan edit in-place tidak boleh dipulihkan demi "kesamaan". Register: `parity-decisions.md` §3.

## 2. Peta gerbang rilis

```mermaid
flowchart LR
  A[Model Draft] --> B{Rilis model + BOM}
  B -->|lulus| C[Model Released]
  B -->|BOM_VERSION_CONFLICT / BOM_WRITE_BUSY| B
  C --> D{Rilis rute}
  D -->|lulus| E[Route Released + snapshot langkah]
  D -->|MODEL_NOT_RELEASED| C
  D -->|REQUIRED_STEP_STATION_MISSING| F[Perbaiki binding]
  D -->|STEP_RECIPE_NOT_RELEASED| G[Perbaiki resep]
  F --> D
  G --> D
  E --> H[WO Draft + alokasi]
  H --> I[Status WO: TIDAK ADA TRANSISI di API - K-03]
```

Dua gerbang ini **independen secara teknis** tetapi **berurutan secara bisnis**: rute tidak dapat rilis sebelum model rilis (`MODEL_NOT_RELEASED`, `0002:206-208`), dan WO tidak dapat dibuat sebelum keduanya rilis.

## 3. Prosedur A — Rilis model + BOM

**Tujuan.** Mengubah revisi model `Draft` menjadi `Released` beserta BOM-nya, dan membekukan isinya.

**Prasyarat**

| Prasyarat | Nilai | Bukti |
| --- | --- | --- |
| Izin | `engineering.release` | `core/commands.rs:188` |
| Endpoint | `POST /api/v1/engineering/model-revisions/{id}/release` | `core/commands.rs:111-114` |
| Status revisi | `Draft` | `0025:33` (`MODEL_REQUIRES_DRAFT`) |
| Token BOM | `bom_version` dari GET detail terbaru | `0025:28` |
| Isi BOM | Minimal satu baris | `0025:34-35` (`BOM_REQUIRED`) |
| Header | `Idempotency-Key` UUID non-nil | `core/commands.rs:226-232` |

**Langkah**

1. `GET /api/v1/engineering/meters/{id}?bom_review=true`. Catat `bom_version` dan `bom_write_pending`.
2. Bila `bom_write_pending = true`, ulangi langkah 1 setelah penulis lain selesai. Jangan mengirim POST selama masih `true`.
3. Bandingkan BOM server dengan draf operator. Perbedaan harus diselesaikan **sebelum** rilis.
4. Kirim `POST /api/v1/engineering/model-revisions/{id}/release` dengan body `{"bom":[…],"bom_version":"<token>"}`.
5. Baca ulang detail model: `status` harus `Released` dan `bom_version` berubah.

**Hasil yang diharapkan**

```json
{"model_revision_id": 41, "status": "Released", "materials": 7}
```

Sumber bentuk respons: `0025:47`. Setelah rilis, `content_sha256` terisi (`0025:44-46`) dan revisi tidak dapat diubah.

**Kondisi gagal**

| Kode | HTTP | Arti | Bukti |
| --- | --- | --- | --- |
| `BOM_VERSION_CONFLICT` | 409 | Token absen atau tidak sama dengan `bom_version()` saat ini | `0025:28,31` |
| `BOM_WRITE_BUSY` | 409 | Transaksi lain memegang kunci revisi/baris BOM | `0025:32`, `0025:3-11` |
| `MODEL_REQUIRES_DRAFT` | 409 | Revisi bukan `Draft` | `0025:33` |
| `BOM_REQUIRED` | 409 | BOM kosong atau bukan array | `0025:34-35` |
| `403` | 403 | Izin kurang / aktor tidak aktif | `core/commands.rs:249-252` |

**Pemulihan**

| Situasi | Tindakan |
| --- | --- |
| `BOM_VERSION_CONFLICT` | GET ulang `?bom_review=true`; bila token berbeda, tampilkan pilihan "Gunakan draf saya" / "Gunakan versi server"; kirim ulang hanya setelah operator memilih |
| `BOM_WRITE_BUSY` | Tunggu; ulangi GET sampai `bom_write_pending=false`; jangan retry POST otomatis |
| `BOM_REQUIRED` | Tambah minimal satu baris BOM pada revisi `Draft` |
| `MODEL_REQUIRES_DRAFT` | Tidak ada pemulihan: rilis tidak dapat diulang. Buat revisi `Draft` baru bila perubahan masih diperlukan |

Sumber perilaku UI: `EngineeringModel.tsx:40-44` (`bomConflictKind`: `busy` untuk `BOM_WRITE_BUSY`, `stale` untuk `BOM_VERSION_CONFLICT`); QA `MES-BOM-retry-focus-qa-20261127.md`.

## 4. Prosedur B — Rilis rute

**Tujuan.** Mengubah rute `Draft` menjadi `Released`, membekukan langkah ke snapshot, dan merilis resep draf di dalamnya.

**Prasyarat**

| Prasyarat | Nilai | Bukti |
| --- | --- | --- |
| Izin | `engineering.release` | `core/commands.rs:186` |
| Endpoint | `POST /api/v1/engineering/routes/edit` dengan `action:"release"` | `core/commands.rs:110`, `0007:121` |
| Model `Released` | `MODEL_NOT_RELEASED` | `0002:206-208` |
| Minimal satu langkah wajib | `ROUTE_NEEDS_REQUIRED_STEP` | `0002:209-211` |
| Tidak ada langkah wajib Control 0 | `OBSERVATION_CANNOT_BE_COMPLETION_REQUIREMENT` | `0002:212-217` |
| Semua resep terikat `Released` | `STEP_RECIPE_NOT_RELEASED` | `0002:218-225` |
| Semua profil terikat `Released` | `STEP_OPERATION_PROFILE_NOT_RELEASED` | `0002:226-233` |
| Cakupan station langkah wajib | `REQUIRED_STEP_STATION_MISSING` | `0012:1-33`, `0015:13-22` |
| Tidak ada langkah Control 3/4 | Diblokir UI | `EngineeringModel.tsx:543,601-602,654-664` |

**Langkah**

1. `GET /api/v1/engineering/routes/{id}`. Catat `edit_version`, daftar `steps`, dan `stations[].release_blocker`.
2. Periksa blocker per langkah wajib: `binding_active`, `active`, `profile_status`.
3. Selesaikan setiap blocker (lihat Prosedur C).
4. Kirim `POST /api/v1/engineering/routes/edit` `{"action":"release","route":<id>,"version":<edit_version>}`.
5. Baca ulang rute: `status` harus `Released`; langkah kini dibaca dari snapshot.
6. Verifikasi resep yang tadinya `Draft` kini `Released`.

**Hasil yang diharapkan.** `200 {"id":<route>}`; `route_versions.status='Released'`; `content_sha256` terisi (`0007:127-128`); baris `released_route_steps` dibuat (`0012:62-69`).

**Kondisi gagal** — semua kode domain di atas dipetakan ke 409 oleh `core/commands.rs:40-47`. `ROUTE_VERSION_CONFLICT` (409) bila `version` tidak sama dengan `edit_version` (`0007:120`).

**Pemulihan**

| Kode | Tindakan |
| --- | --- |
| `ROUTE_VERSION_CONFLICT` | Dialog tetap terbuka, fokus kembali ke ringkasan konflik, tidak ada POST otomatis. GET ulang, bandingkan, konfirmasi ulang |
| `REQUIRED_STEP_STATION_MISSING` | Ikat station+profil `Released` pada setiap langkah wajib; lihat Prosedur C |
| `STEP_OPERATION_PROFILE_NOT_RELEASED` | Lepas binding atau pilih profil `Released` |
| `STEP_RECIPE_NOT_RELEASED` | Lepas resep atau rilis resep sumber lebih dulu |
| `MODEL_NOT_RELEASED` | Jalankan Prosedur A |
| `ROUTE_NEEDS_REQUIRED_STEP` | Tandai minimal satu langkah `required_for_completion` (bukan Control 0) |

Sumber perilaku UI: QA `MES-route-release-conflict-focus-qa-20261127.md`; QA `MES-station-release-independent-qa-20261127.md`.

## 5. Prosedur C — Memperbaiki blocker rilis rute

**Tujuan.** Menghilangkan `release_blocker` tanpa melonggarkan gate.

**Prasyarat.** Rute `Draft`; `edit_version` terbaru; izin `engineering.edit`.

**Langkah**

1. `GET /api/v1/engineering/station-options` — hanya pasangan station aktif + profil `Released` yang pernah dipakai bersama pada rute `Released` (`0013:1-10`).
2. Pilih pasangan untuk setiap langkah wajib.
3. `POST /api/v1/engineering/routes/edit` `{"action":"bind","route":…,"step":…,"station":…,"profile":…,"version":…}`.
4. Bila profil sudah `Retired` dan harus dilepas, gunakan `action:"unbind"` — unbind tetap diizinkan.
5. Ulangi GET rute sampai tidak ada `release_blocker`.

**Hasil yang diharapkan.** `route_binding_state.active = true` untuk setiap langkah wajib (`0015:6`); `release_blocker` bernilai `null`.

**Kondisi gagal**

| Kode | Arti | Bukti |
| --- | --- | --- |
| `STATION_NOT_ACTIVE` | Station dinonaktifkan | `0013:32-33` |
| `STEP_OPERATION_PROFILE_NOT_RELEASED` | Profil bukan `Released` | `0013:34-35` |
| `STATION_PROFILE_INCOMPATIBLE` | Pasangan belum pernah dipakai bersama pada rute `Released` | `0013:36-38` |
| `STATION_ALREADY_BOUND` | Binding sudah ada | `0013:43` |
| `STATION_NOT_BOUND` | Unbind tanpa binding | `0013:47` |
| `ROUTE_VERSION_CONFLICT` | `version` basi | `0013:24-26` |

**Pemulihan.** GET ulang rute + `station-options`; pilih pasangan lain; atau lepas binding. Tombol "Coba lagi" hanya mengirim GET (QA `route-release-dialog-fixture.mjs`).

## 6. Prosedur D — Pemulihan konflik versi (umum)

**Tujuan.** Memulihkan pekerjaan setelah 409 tanpa kehilangan draf operator dan tanpa POST otomatis.

**Prasyarat.** Ada salah satu: `ROUTE_VERSION_CONFLICT`, `RECORD_CHANGED`, `BOM_VERSION_CONFLICT`, `BOM_WRITE_BUSY`, `WORK_ORDER_ATTRIBUTE_CATALOG_CHANGED`.

**Langkah**

1. **Jangan** menutup editor atau memuat ulang halaman.
2. Tekan **Coba lagi** — aksi ini hanya GET.
3. Bandingkan draf lokal dengan versi server yang ditampilkan.
4. Pilih salah satu: **Gunakan draf saya** (kirim ulang dengan versi server terbaru) atau **Gunakan versi server** (buang draf lokal).
5. Tekan **Simpan** eksplisit. Satu POST, satu `Idempotency-Key` baru.

**Hasil yang diharapkan.** Satu POST setelah konfirmasi; fokus kembali ke ringkasan konflik atau tombol aksi; tidak ada POST otomatis dari pilihan/filter/bahasa.

**Kondisi gagal.** Bila GET mengembalikan `503`, tombol Coba lagi tetap tersedia dan tidak ada POST. Bila konflik berulang lebih dari dua kali, hentikan dan eskalasi ke BE.

**Pemulihan.** Tutup editor, GET ulang, mulai dari state server. Jangan menyalin nilai dari tab lain tanpa memeriksa versi.

### 6.1 Tabel kode konflik dan arti

| Kode | Sumber | Pemicu | Pemulihan |
| --- | --- | --- | --- |
| `ROUTE_VERSION_CONFLICT` | `0007:120`, `0013:24-26`, `0020:42-43`, `0039:13` | `edit_version` tidak sama, atau rute bukan `Draft` | GET ulang, konfirmasi, kirim ulang |
| `RECORD_CHANGED` | `0010`, `0037:69` | Token versi baris basi | GET ulang baris, ulangi edit |
| `BOM_VERSION_CONFLICT` | `0025:28,31` | Token BOM basi/absen | GET `?bom_review=true`, konfirmasi |
| `BOM_WRITE_BUSY` | `0025:32` | Kunci BOM dipegang transaksi lain | Tunggu, GET ulang |
| `WORK_ORDER_ATTRIBUTE_CATALOG_CHANGED` | `0036:43` | Versi katalog atribut berubah | GET ulang katalog, kirim ulang |
| `PRODUCT_MASTER_CHANGED` | `0027:36` | `master_version` keluarga berubah | GET ulang keluarga, kirim ulang |
| `ROUTE_STEP_POSITION_CONFLICT` | `core/commands.rs:48-49`, `0023:64-65` | Posisi aktif sudah dipakai | Pilih posisi lain |
| `Idempotency key was used for another request` | `core/commands.rs:267-275` | Key sama, payload beda | Pakai `Idempotency-Key` baru |

## 7. Prosedur E — Menangani kegagalan setelah rilis (tidak ada rollback)

**Tujuan.** Menetapkan jalur resmi bila rilis ternyata salah. **Tidak ada rollback** pada revisi `Released`.

**Prasyarat.** Revisi sudah `Released` dan tidak dapat diubah (`0002:178-183`).

**Langkah**

1. Jangan mencoba `UPDATE` langsung di DB. Trigger akan menolak (`RELEASED_VERSION_IMMUTABLE`).
2. Buat revisi `Draft` baru dari revisi `Released` (model: `0027:129-134`; rute: `0007:37-61`).
3. Perbaiki pada revisi baru.
4. Rilis revisi baru.
5. Bila perlu menghentikan pemakaian revisi lama, gunakan satu-satunya transisi yang diizinkan: `Released → Retired` tanpa perubahan kolom lain (`0002:179-181`).

**Hasil yang diharapkan.** Revisi baru `Released`; revisi lama tetap terbaca untuk histori dan WO lama tetap menunjuk revisi lamanya.

**Kondisi gagal.** `RELEASED_VERSION_IMMUTABLE` bila ada upaya edit; `NO_DATA_DELETION` bila ada upaya hapus.

**Pemulihan.** Tidak ada rollback data. Satu-satunya pemulihan adalah revisi baru + `Retired` pada revisi yang digantikan.

**Catatan penting untuk QA.** Uji "rilis salah lalu perbaiki" harus memakai jalur revisi baru, bukan UPDATE langsung.

## 8. Blocker yang diketahui

| ID | Blocker | Dampak pada runbook | Pemilik |
| --- | --- | --- | --- |
| K-03 | Tidak ada endpoint/command yang menetapkan WO `Released`/`InProduction` | Runbook berhenti di "WO Draft + alokasi". Guard admission (`0002:60-65`) mensyaratkan status itu | PM/BE |
| K-01 | Control 3/4 tidak ada di `flow_policies` | Rute arsip ber-Control 3/4 tidak dapat dirilis tanpa keputusan | PM/BE |
| K-02 | Procedure induk/anak tidak dipetakan | Impor rute arsip gagal pada `UNIQUE (route_version_id, process_id)` | PM/BE/FE |
| K-07 | `sgc`/`krn` dibuang saat Non-STS | Rilis model dapat membekukan nilai yang tidak lengkap | PM/BE |

**K-03 — rincian bukti.** CHECK constraint mengizinkan `Draft`, `Released`, `InProduction`, `Completed`, `Closed`, `Cancelled` (`0001:458-460`). Guard admission mensyaratkan `status IN ('Released','InProduction')` (`0002:60-65`). Hapus WO hanya menetapkan `Cancelled` dan hanya untuk `Draft` (`0010:158-164`). Status `Released`/`InProduction` hanya muncul di fixture uji (`tests/database/engineering-revision.sql:37`, `tests/fixtures/station-fixture-runs.sql:44`, `tests/fixtures/planning-to-delivery.sql:101`). **Audit backend selesai: tidak ada command aman yang dapat ditambahkan tanpa keputusan owner, izin, prasyarat, dan audit transisi (D-01).**

## 9. Checklist rilis (dipakai QA/BE)

| # | Cek | Lulus bila | Bukti |
| --- | --- | --- | --- |
| 1 | Model `Draft` dan BOM tidak kosong | `GET meters/{id}` menunjukkan `status=Draft` dan `bom.length>0` | `0025:33-35` |
| 2 | Token BOM dari GET terbaru | `bom_version` sama dengan yang dikirim | `0025:31` |
| 3 | `bom_write_pending` bukan `true` | GET `?bom_review=true` | `registers.rs:206-208` |
| 4 | Rilis model berhasil | Respons `status=Released`, `materials>0` | `0025:47` |
| 5 | Model `Released` sebelum rute | `GET meters/{id}` | `0002:206-208` |
| 6 | Minimal satu langkah wajib non-0 | `steps[].required_for_completion` | `0002:209-217` |
| 7 | Semua langkah wajib punya binding aktif | `stations[].active=true`, `release_blocker=null` | `0015:6-8` |
| 8 | Semua resep `Released` | `steps[].recipe.status` | `0002:218-225` |
| 9 | Tidak ada Control 3/4 | `steps[].flow_control` ∈ {0,1,2} | `0001:337-343` |
| 10 | `edit_version` cocok | Sama dengan GET terakhir | `0007:120` |
| 11 | Rilis rute berhasil | `status=Released`, snapshot dibuat | `0012:62-69` |
| 12 | WO lama tidak berubah | Revisi rute/model WO lama tetap | `0012:35-37`, QA route release |

## 10. Belum diverifikasi

1. Perilaku `Retired` untuk rute yang sudah dipakai WO — apakah WO lama tetap dapat dibaca penuh. Belum ada uji eksplisit.
2. Perilaku rilis bersamaan dua rute yang memakai resep draf yang sama (fork ganda).
3. Perilaku `BOM_WRITE_BUSY` pada beban nyata (hanya diuji sintetis).
4. Apakah `Retired` dapat dikembalikan ke `Draft`. Source hanya mengizinkan `Released → Retired`, tidak sebaliknya.
5. Kapan `released_route_steps` dibuat untuk rute yang sudah `Released` sebelum migrasi `0012` — backfill ada (`0012:45-47`), tetapi tidak ada uji regresi khusus.

## 11. Keputusan diperlukan

| ID | Pertanyaan | Pemilik | Proposal |
| --- | --- | --- | --- |
| D-01 | Apakah perlu endpoint transisi status WO (`Draft → Released`), atau rilis WO di luar MES? | PM/BE | **P-05 (memblokir)** |
| D-03 | Apakah Control 3/4 perlu didukung, atau hanya read-only? | PM/BE | P-01 |
| D-08 | Apakah perlu jalur `Retired → Draft` (reaktivasi), atau revisi baru selalu dibuat? | PM/BE | — |
| D-09 | Apakah rilis model wajib BOM untuk semua keluarga produk, atau hanya `ELECTRICITY_METER`? | PM/BE | — |
| D-13 | Sahkan `parity-decisions.md` sebagai register resmi agar gate MES yang lebih ketat tidak dilaporkan sebagai defect? | PM/QA | — |

**Catatan untuk QA.** Gate rilis MES (`BOM_REQUIRED`, `REQUIRED_STEP_STATION_MISSING`, `RELEASED_VERSION_IMMUTABLE`, `content_sha256`) **sengaja lebih ketat** daripada PIMS. Rute/model yang di PIMS dapat dirilis tanpa BOM atau tanpa station **harus gagal** di MES. Kegagalan itu adalah **perilaku yang benar**, bukan defect — lihat `parity-decisions.md` PD-02 dan PD-09.

## 12. Sumber

- `services/runtime/migrations/0001_schema_mes_v1.sql`, `0002_guards_and_commands.sql`
- `services/runtime/migrations/0007_engineering_configuration.sql`, `0010_portal_record_controls.sql`, `0012_route_release_integrity.sql`
- `services/runtime/migrations/0013_station_bindings_and_identity.sql`, `0015_route_binding_state.sql`
- `services/runtime/migrations/0023_engineering_bom_version.sql`, `0025_engineering_bom_review.sql`
- `services/runtime/migrations/0027_product_model_master.sql`, `0035_production_order_drafts.sql`, `0036_work_order_attribute_catalog.sql`, `0037_work_order_attribute_draft_edit.sql`
- `services/runtime/src/core/commands.rs`, `registers.rs`
- `apps/portal/src/workflows/EngineeringModel.tsx`
- `docs/design/api-core.md`
- `C:\Users\hexing-9\OpenBot\Shared\MES-BOM-retry-focus-qa-20261127.md`
- `C:\Users\hexing-9\OpenBot\Shared\MES-route-release-conflict-focus-qa-20261127.md`
- `C:\Users\hexing-9\OpenBot\Shared\MES-station-release-independent-qa-20261127.md`
- `C:\Users\hexing-9\OpenBot\Shared\MES-bind-unbind-p3-qa-20261127.md`
- `C:\Users\hexing-9\OpenBot\Shared\qa-mes-web-scope-20261127\qa-scope-contract-20261127.md`
