# Panduan pengguna Engineering MES

| Atribut | Nilai |
| --- | --- |
| Tanggal | 2026-11-28 |
| Versi dokumen | 0.3-draft |
| Status | Draft untuk review PM/BE/FE/QA/Code Reviewer |
| Pemilik | Documentation Engineer (MES Engineering) |
| Peran yang dilayani | Engineer, operator/admin, QA, developer |
| Prasyarat umum | Lihat §1 |

Panduan ini memakai format tetap untuk setiap prosedur: **Tujuan → Prasyarat → Langkah → Hasil yang diharapkan → Kondisi gagal → Pemulihan**. Tidak ada prosedur di sini yang mengubah PIMS, perangkat, atau database operasional.

**Baru memakai MES?** Buka [Tur MES: dari model ke riwayat meter](tur-mes.html) langsung di browser. Tur mandiri ini punya daftar isi per peran dan 10 pemberhentian dengan contoh sintetis satu tipe meter, dua WO, dan satu meter yang ditelusuri. Gunakan tur untuk langkah layar berbasis database dan batas build lokal; dokumen ini tetap menjadi rujukan prosedur dan teknis.

**Penting untuk operator yang terbiasa dengan PIMS.** Beberapa langkah di MES **sengaja lebih ketat** daripada PIMS: revisi `Released` tidak dapat diedit, rilis model wajib BOM, rilis rute wajib station, dan setiap penyimpanan memerlukan aksi eksplisit. Perbedaan ini adalah **perbaikan yang disengaja** (kelas **DIPERBAIKI DARI PIMS**), bukan kerusakan. Daftar lengkap: `parity-decisions.md` §3.

## 1. Prasyarat umum

| Prasyarat | Nilai yang dipakai baseline | Sumber |
| --- | --- | --- |
| Database | PostgreSQL 18+ khusus pengembangan/pilot | `docs/design/api-core.md:7` |
| Migrasi | `mes-core migrate`; source lokal mencakup sampai `0056` (bukan versi produksi terverifikasi) | [`0056_meter_replacements.sql`](../../services/runtime/migrations/0056_meter_replacements.sql) |
| Layanan API | `mes-core serve` pada `127.0.0.1:47140` | `docs/design/api-core.md:14` |
| Aktor lokal | Variabel `MES_LOCAL_ACTOR` diisi `login_name` pengguna aktif | `bin/mes-core.rs:171`; `docs/design/api-core.md:14` |
| Izin | `{engineering\|planning\|warehouse\|production}.{create\|edit\|delete\|release}` lewat `mes.portal_role_grants` | `0010_portal_record_controls.sql:3-24` |
| Portal | `npm.cmd --prefix apps/portal run build`, lalu sajikan `apps/portal/dist` | `apps/portal/package.json` |
| Header tulis | `Idempotency-Key` berisi UUID v4 non-nil | `core/commands.rs:226-232` |

Tanpa `MES_LOCAL_ACTOR`, API hanya mengizinkan pembacaan dan setiap POST mengembalikan `403 "Local command actor is not configured"`.

## 2. Menyiapkan sesi kerja

### 2.1 Masuk ke portal Engineering

**Tujuan.** Membuka area Engineering dan memastikan data termuat.

**Prasyarat.** Build portal tersedia; API berjalan; aktor lokal aktif.

**Langkah**

1. Buka `#engineering`. Halaman awal menampilkan tiga tugas: Buka rute model, Rute per WO, Konfigurasi Uji, serta tautan Master Data. Sumber: `EngineeringStart.tsx:8-12,30-34`.
2. Pilih menu **Rute model & proses → Rute per model** untuk katalog model, atau **Master Data → Model produk** untuk mengelola identitas.
3. Periksa indikator status di kanan atas halaman detail.

**Hasil yang diharapkan.** Halaman awal Engineering tampil dengan tiga tautan tugas dan satu tautan Master Data; tidak ada POST yang terkirim saat navigasi.

**Kondisi gagal.** Halaman kosong atau galat `503` → API atau database belum siap. Galat `403` → aktor lokal tidak aktif atau izin kurang.

**Pemulihan.** Pastikan `MES_CORE_DATABASE_URL` dan `MES_LOCAL_ACTOR` diset pada proses server, jalankan `mes-core migrate`, lalu muat ulang. Navigasi saja tidak pernah menulis data.

### 2.2 Memeriksa izin yang dimiliki

**Tujuan.** Mengetahui aksi yang boleh dilakukan sebelum memulai.

**Prasyarat.** Aktor lokal aktif.

**Langkah**

1. Panggil `GET /api/v1/session/permissions`.
2. Cocokkan hasil dengan kebutuhan prosedur.

**Hasil yang diharapkan.** Array kode izin, misalnya `["engineering.edit","engineering.release"]`. Sumber: `core/commands.rs:555-559`, `0010:6-12`.

**Kondisi gagal.** `403` bila aktor tidak dikenal/aktif.

**Pemulihan.** Minta admin menambahkan grant di `mes.portal_role_grants`. Jangan menambah grant langsung di DB operasional.

## 3. Prosedur: membuat model produk baru

**Tujuan.** Mendaftarkan identitas model (kode, nama lokal, nama Inggris, kategori, PCB) sebagai revisi 1 `Draft`.

**Prasyarat**

- Izin `engineering.create`.
- Katalog kategori tersedia: `GET /api/v1/engineering/product-categories` (kode `210001`–`210009`).
- Katalog keluarga produk tersedia: `GET /api/v1/engineering/product-families`.
- Untuk keluarga `ELECTRICITY_METER`: `phases`, `profile` (`STS`/`NON_STS`), dan `ratings` wajib. Sumber: `core/commands.rs:526-531`.

**Langkah**

1. Buka **Master Data → Model produk**, tekan **Tambah model produk**.
2. Isi nama lokal (maks 500), nama Inggris (wajib, maks 500), kategori, PCB (maks 200), fase, profil serial, dan rating.
3. Biarkan kode kosong bila ingin server membuat kode `MDL…`. Sumber: `core/commands.rs:203`.
4. Tekan **Simpan** satu kali. UI mengirim satu POST dengan `Idempotency-Key` baru.
5. Setelah notifikasi sukses, buka detail model dan periksa nilai yang terbaca.

**Hasil yang diharapkan.** Respons `200 {"id":<revisi>}`; detail model menampilkan `status='Draft'`, `revision=1`, dan empat properti identitas di tingkat atas.

**Kondisi gagal**

| Kode | Arti | Sumber |
| --- | --- | --- |
| `422 INVALID_PRODUCT_VALUE` | Nilai tidak sesuai aturan field | `0027:42-117` |
| `422 INVALID_PRODUCT_FIELD` | Field tidak dikenal untuk keluarga | `core/commands.rs:38-39` |
| `409 PRODUCT_MASTER_CHANGED` | `master_version` tidak cocok | `0027:36` |
| `403` | Izin kurang | `core/commands.rs:252` |

**Pemulihan.** Baca pesan galat, perbaiki field yang ditandai, lalu simpan ulang. Jangan mengirim ulang dengan `Idempotency-Key` lama bila payload berubah (akan menghasilkan 409 "Idempotency key was used for another request").

## 4. Prosedur: mengubah model dan membuat revisi turunan

**Tujuan.** Mengubah identitas/spesifikasi tanpa merusak revisi `Released` dan WO lama.

**Prasyarat**

- Izin `engineering.edit`.
- Sudah membuka detail model dan memiliki objek `spec` lengkap dari GET terakhir.
- Revisi sumber bukan `Retired`. Sumber: `EngineeringModel.tsx:110`, `0027:124-125`.

**Langkah**

1. Buka detail model, tekan **Ubah data**.
2. Ubah field yang diperlukan. Field yang tidak diubah tidak dikirim; server mewarisi nilai sumber. Sumber: `0027:53-75`.
3. Tekan **Simpan** satu kali.
4. Periksa readback: revisi baru bertambah bila sumber `Released`; bila sumber `Draft`, revisi yang sama diperbarui.

**Hasil yang diharapkan.** `200 {"id":…}`. Bila sumber `Released`, terbentuk revisi `Draft` baru dengan nomor `revisi+1`, dan BOM draf disalin. Sumber: `0027:129-134`.

**Kondisi gagal**

| Kode | Arti |
| --- | --- |
| `409 ROUTE_VERSION_CONFLICT` | Sumber `Retired`, atau sudah ada revisi lebih tinggi, atau `previous` tidak sama dengan state server |
| `422 INVALID_PRODUCT_VALUE` | Nilai baru tidak valid |
| `404` | Revisi sumber tidak ditemukan |

**Pemulihan.** GET ulang detail model, salin `spec` terbaru ke `previous`, lalu ulangi. Bila konflik karena revisi lain lebih dulu, buat revisi dari revisi terbaru.

## 5. Prosedur: menyiapkan rute dan langkah

**Tujuan.** Membuat rute `Draft` untuk satu revisi model dan menyusun langkah proses.

**Prasyarat**

- Izin `engineering.create` (draf rute) dan `engineering.edit` (ubah langkah).
- Model berstatus `Draft` atau `Released`. Sumber: `0007:35-36`.
- Katalog proses tersedia: `GET /api/v1/engineering/processes` (27 kode `PRC-01`–`PRC-27`).

**Langkah**

1. Buka **Rute model & proses → Rute per model**, pilih model.
2. Tekan **Buat draf rute**. Untuk menyalin dari rute `Released`, sertakan `base`.
3. Tambahkan langkah dengan `action:"add"` dan `process` (ID numerik dari katalog).
4. Atur setiap langkah dengan `action:"configure"`: `position`, `control` (0/1/2), `required`, `recipe`, `procedure`, `software`.
5. Simpan dan baca ulang detail rute.

**Hasil yang diharapkan.** Rute `Draft` dengan `edit_version` yang naik setiap perubahan dan langkah terurut menurut `position`.

**Kondisi gagal**

| Kode | Arti | Sumber |
| --- | --- | --- |
| `409 ROUTE_VERSION_CONFLICT` | `version` tidak sama dengan `edit_version` server | `0007:120` |
| `409 ROUTE_STEP_POSITION_CONFLICT` | Posisi aktif sudah dipakai | `core/commands.rs:48-49`; `0023:64-65` |
| `409` duplikat proses | Proses sudah ada di rute yang sama | `0001:403` |
| `422 INVALID_ROUTE` | `procedure` > 100 atau `software` > 160 karakter | `0007:140` |
| `409 STEP_RECIPE_NOT_RELEASED` | Resep yang dipilih belum `Released` | `0007:136-138` |

**Pemulihan.** GET ulang rute, gunakan `edit_version` terbaru, dan pilih posisi/proses lain. Untuk rute arsip PIMS yang memakai TFCODE berulang, lihat **Konflik K-02** — jangan menggabungkan baris secara otomatis.

## 6. Prosedur: menetapkan Control dan memahami artinya

**Tujuan.** Memberi arti pada langkah: observasi, berurutan, atau masuk langsung.

**Prasyarat.** Rute `Draft`; izin `engineering.edit`.

**Langkah**

1. Pada editor langkah, pilih **Flow Control**: `0 Observasi`, `1 Berurutan`, `2 Masuk langsung`. Sumber: `EngineeringModel.tsx:59`.
2. Bila langkah bertanda Control 3/4 dari data arsip, editor menampilkan **Tidak didukung MES** dan memblokir simpan/rilis. Sumber: `EngineeringModel.tsx:601-602,654-664`.
3. Tandai **Wajib untuk selesai** hanya untuk langkah non-0.
4. Simpan langkah.

**Hasil yang diharapkan.** Langkah tersimpan dengan `flow_control` 0/1/2; langkah Control 0 tidak dapat diwajibkan.

**Kondisi gagal**

| Kode | Arti |
| --- | --- |
| `422` nilai 3/4 | Tidak ada padanan di `flow_policies` |
| `409 OBSERVATION_CANNOT_BE_COMPLETION_REQUIREMENT` | Control 0 ditandai wajib |
| `409 ROUTE_VERSION_CONFLICT` | Versi draf berubah |

**Pemulihan.** Ubah ke 0/1/2 hanya bila arti bisnisnya setara. **Jangan** mengonversi 3/4 secara diam-diam; lihat **Keputusan diperlukan D-03**.

## 7. Prosedur: menulis Function Plan

**Tujuan.** Menyimpan tiga koleksi konfigurasi uji (commands, points, frames) pada satu langkah.

**Prasyarat**

- Rute `Draft` dan `edit_version` terbaru.
- Izin `engineering.edit`.
- Protocol termasuk katalog 27 kode `3700xx`. Sumber: `0039:17`.
- Setiap baris punya `id` string unik dan `values` objek berisi string. Sumber: `0039:18-23`.

**Langkah**

1. Buka langkah, tekan **Function Plan**.
2. Isi **Plan Detail**: `id`, `name`, `english`, `protocol`.
3. Isi **Parameter List** (commands): minimal `Command ID` dan `Execution Way` (`Run`/`Check`/`Write`/`Read`).
4. Isi **Row Parameter List** (points) dan **Model Test** (frames) bila diperlukan.
5. Tekan **Simpan** satu kali. Jangan menekan Enter berulang.
6. Baca ulang di sesi baru untuk memastikan data tersimpan.

**Hasil yang diharapkan.** Respons memuat `edit_version` baru; readback memuat `parameters.function_plan` dengan tiga koleksi dan ID baris yang sama.

**Kondisi gagal**

| Kode | Arti | Sumber |
| --- | --- | --- |
| `422 INVALID_FUNCTION_PLAN` | Struktur/nilai tidak valid | `0039:15-30` |
| `409 ROUTE_VERSION_CONFLICT` | Rute sudah `Released` atau versi berubah | `0039:13` |
| `409` idempotency | Key sama, payload beda | `core/commands.rs:266-275` |

**Pemulihan.** Editor menahan input; tekan **Coba lagi** (hanya GET) lalu pilih **Gunakan draf saya** atau **Gunakan versi server**, dan simpan eksplisit. Sumber: QA `function-plan-409-draft-protection.mjs` (PASS 3/3, 2026-11-27).

**Batas.** Menyimpan plan tidak mengeksekusi perintah dan tidak mengevaluasi PASS/NG. Itu lingkup desktop/simulator (OUT OF SCOPE).

## 8. Prosedur: mengikat station dan profil operasi

**Tujuan.** Memastikan setiap langkah wajib punya station aktif dan profil `Released` sebelum rilis.

**Prasyarat**

- Rute `Draft`.
- Station aktif dan profil `Released` tersedia pada `GET /api/v1/engineering/station-options`.
- Izin `engineering.edit`.

**Langkah**

1. Buka editor rute, pilih langkah.
2. Pada bagian **Station**, pilih station lalu profil operasi.
3. Tekan **Simpan ikatan station**. Satu POST per aksi.
4. Ulangi untuk setiap langkah wajib.
5. Periksa badge: `binding_active` dan `active` harus `true`; `release_blocker` harus `null`.

**Hasil yang diharapkan.** `steps[].stations[]` memuat binding aktif; daftar blocker rilis kosong.

**Kondisi gagal**

| Kode | Arti |
| --- | --- |
| `409 STATION_NOT_ACTIVE` | Station dinonaktifkan |
| `409 STEP_OPERATION_PROFILE_NOT_RELEASED` | Profil `Draft`/`Retired` |
| `409 STATION_PROFILE_INCOMPATIBLE` | Pasangan belum pernah dipakai bersama pada rute `Released` |
| `409 STATION_ALREADY_BOUND` | Station sudah terikat pada langkah itu |
| `409 STATION_NOT_BOUND` | Unbind pada binding yang tidak ada |
| `503` | Katalog station tidak tersedia |

**Pemulihan.** Tekan **Coba lagi** (GET saja), pilih pasangan lain, atau lepas binding yang memblokir. Unbind tetap dimungkinkan meski profil sudah `Retired`. Sumber: QA `MES-station-release-independent-qa-20261127.md`.

## 9. Prosedur: merilis model + BOM

**Tujuan.** Mengubah revisi model `Draft` menjadi `Released` beserta BOM-nya.

**Prasyarat**

- Izin `engineering.release`.
- Revisi `Draft`.
- Token `bom_version` dari GET detail yang baru saja ditinjau.
- Minimal satu baris BOM.

**Langkah**

1. Buka **Tinjau rilis model & BOM**.
2. Tekan **Coba lagi** bila ada konflik; ini hanya GET.
3. Bandingkan nilai draf dengan BOM server yang ditampilkan.
4. Tekan **Rilis model dan BOM** dan konfirmasi.

**Hasil yang diharapkan.** `200 {"model_revision_id":…,"status":"Released","materials":N}`; `content_sha256` terisi; revisi tidak dapat diubah lagi.

**Kondisi gagal**

| Kode | Arti | Tindakan |
| --- | --- | --- |
| `409 BOM_VERSION_CONFLICT` | Token absen/basi | GET ulang sampai token berbeda, lalu konfirmasi |
| `409 BOM_WRITE_BUSY` | Transaksi lain mengunci | GET `?bom_review=true`, tunggu `bom_write_pending=false` |
| `409 BOM_REQUIRED` | BOM kosong | Tambah baris BOM |
| `409 MODEL_REQUIRES_DRAFT` | Revisi sudah `Released` | Tidak ada aksi; gunakan revisi draf |

**Pemulihan.** Pertahankan draf operator; jangan mengirim ulang tanpa konfirmasi. Rollback dapat mempertahankan token semula. Sumber: `docs/design/api-core.md:52-57`.

## 10. Prosedur: merilis rute

**Tujuan.** Mengubah rute `Draft` menjadi `Released` sebagai snapshot yang dipakai WO.

**Prasyarat**

- Model `Released`.
- Izin `engineering.release`.
- Minimal satu langkah `enabled` + `required_for_completion`.
- Semua langkah wajib punya binding aktif.
- Semua resep terikat `Released`.

**Langkah**

1. Buka **Tinjau rilis rute**.
2. Periksa daftar blocker: langkah tanpa station, profil non-`Released`, langkah Control 3/4.
3. Tekan **Konfirmasi rilis** dan konfirmasi pada dialog.

**Hasil yang diharapkan.** `200 {"id":…}`; status rute `Released`; resep draf di dalamnya ikut `Released`.

**Kondisi gagal**

| Kode | Arti |
| --- | --- |
| `409 MODEL_NOT_RELEASED` | Model belum rilis |
| `409 ROUTE_NEEDS_REQUIRED_STEP` | Tidak ada langkah wajib |
| `409 OBSERVATION_CANNOT_BE_COMPLETION_REQUIREMENT` | Langkah wajib Control 0 |
| `409 STEP_RECIPE_NOT_RELEASED` | Resep belum rilis |
| `409 STEP_OPERATION_PROFILE_NOT_RELEASED` | Profil terikat bukan `Released` |
| `409 REQUIRED_STEP_STATION_MISSING` | Langkah wajib tanpa binding aktif |
| `409 ROUTE_VERSION_CONFLICT` | Versi draf berubah saat dialog terbuka |

**Pemulihan.** Dialog tetap terbuka, fokus dipulihkan ke ringkasan konflik, dan tidak ada POST otomatis. GET ulang, perbaiki blocker, lalu konfirmasi ulang. Sumber: QA `MES-route-release-conflict-focus-qa-20261127.md`.

## 11. Prosedur: menyediakan seri identitas

**Tujuan.** Membuat seri barcode yang menghubungkan revisi model dengan namespace serial.

**Prasyarat**

- Izin `engineering.create`.
- Model `Released`.
- Namespace tersedia: `GET /api/v1/engineering/serial-namespaces` (profil `Released` + `Verified`, kapasitas tersisa, tanpa konflik).
- Keluarga serial cocok dengan profil.

**Langkah**

1. Buka form **Seri identitas** pada detail model.
2. Isi `code`, `barcode_prefix`, `digits` (1–30), `first_base`, `last_base`, dan pilih `serial_namespace`.
3. Tekan **Simpan**.

**Hasil yang diharapkan.** `200 {"code":…,"model_revision_id":…}`. Nomor baru dialokasikan saat WO dibuat, bukan saat seri dibuat.

**Kondisi gagal**

| Kode | Arti | Sumber |
| --- | --- | --- |
| `422 INVALID_IDENTITY_SERIES` | Field tidak valid | `core/commands.rs:38-39` |
| `409 SERIAL_NAMESPACE_RANGE_CONFLICT` | Rentang bertumpuk | `0029:40-44` |
| `409 SERIAL_NAMESPACE_HAS_ALLOCATIONS` | Perubahan merusak alokasi lama | `0029:57,65` |
| `409 IDENTITY_SERIES_MODEL_MISMATCH` | Seri milik model lain | `0035:56` |

**Pemulihan.** Pilih namespace lain atau koreksi rentang sehingga semua alokasi terdahulu tetap tercakup. Lihat `qa-serial-namespace-0029-current`.

## 12. Prosedur: membuat Work Order dan mengalokasikan nomor

**Tujuan.** Membuat WO `Draft` dengan satu barcode dan satu serial per unit.

**Prasyarat**

- Izin `planning.create`.
- Model `Released` dan rute `Released` untuk model itu.
- Seri identitas milik revisi model tersebut.
- Kapasitas rentang mencukupi `quantity` (1–50000).

**Langkah**

1. Buka **Planning → Work Orders → Buat WO**.
2. Pilih model, revisi rute, dan seri identitas pada tabel **Model, rute, dan seri identitas**. Isi **Tanggal target selesai**, **Target**, dan tinjau **Mode WO** serta kuota material bila relevan. Nomor WO diterbitkan dari jalur ini; bukan isian form ini. Sumber: `apps/portal/src/workflows/DatabaseWorkspace.tsx:178-211`.
3. Tekan **Buat WO dan alokasikan nomor** satu kali.
4. Periksa readback `allocated_count`, `barcode_start`, `barcode_end`, `serial_start`, `serial_end`.

**Hasil yang diharapkan.** WO `Draft` dengan unit sejumlah quantity; setiap unit punya `INNER_CTRL` (barcode) dan `METER_SN` (serial).

**Kondisi gagal**

| Kode | Arti |
| --- | --- |
| `422 INVALID_WORK_ORDER` | Field wajib/panjang tidak valid |
| `409 MODEL_NOT_RELEASED` | Model belum rilis |
| `409 ROUTE_NOT_RELEASED_FOR_MODEL` | Rute bukan milik model atau belum rilis |
| `409 IDENTITY_SERIES_MODEL_MISMATCH` | Seri milik model lain |
| `409 BARCODE_RANGE_EXHAUSTED` | Rentang barcode habis |
| `409 SERIAL_RANGE_EXHAUSTED` | Namespace serial habis |
| `409 SERIAL_NAMESPACE_RANGE_CONFLICT` | Namespace bentrok |
| `409 SERIAL_OUTPUT_ALREADY_RESERVED` | Serial sudah dipakai alokasi historis |

**Pemulihan.** Seluruh transaksi dibatalkan; tidak ada receipt. Perbaiki penyebab, lalu kirim ulang dengan `Idempotency-Key` **baru**. Pengiriman ulang key lama dengan payload sama mengembalikan hasil semula.

**Rilis WO adalah langkah terpisah.** Setelah alokasi WO tetap `Draft`. Dari hasil simpan atau **Daftar WO**, pilih **Tinjau rilis WO**; di detail, cocokkan nomor WO, rute, target, dan alokasi barcode/serial. Dengan izin `planning.release` serta alokasi lengkap, klik **Rilis WO → Konfirmasi rilis** sekali, lalu baca ulang status `Released`. Bila tombol tidak tersedia, periksa izin/alokasi; bila ada konflik versi, muat ulang dan tinjau lagi. Rilis tidak mengeluarkan material atau langsung menetapkan `InProduction`. **TERBUKTI lokal:** uji independen browser dan API/PG pada paket `0054`; status produksi aktual **Belum diverifikasi**. Sumber: `WorkOrderDraftWorkspace.tsx:810-832`, `commands.rs:630`, dan `Shared/qa-release-0054-8c0e9717/hasil-qa.md`. [Ikuti layar Planning pada tur](tur-mes.html#planning).

## 13. Prosedur: membaca rute per WO (readback)

**Tujuan.** Memastikan data yang dikonsumsi desktop sesuai snapshot WO.

**Prasyarat.** WO sudah ada; sesi hanya membaca.

**Langkah**

1. Buka **Rute per WO**, pilih WO.
2. Periksa tabel: Work order, Rute, Urutan, Kode proses, Flow Control, Revisi rute, Resep uji.
3. Buka detail langkah untuk membaca Function Plan.
4. Bandingkan dengan data tersimpan.

**Hasil yang diharapkan.** Revisi rute/model yang ditampilkan sama dengan revisi saat WO dibuat, meskipun sudah ada rilis baru. Tidak ada POST selama penelusuran.

**Kondisi gagal.** WO tidak muncul → belum teralokasi. Plan tidak muncul → langkah tidak punya `function_plan`. `404` → WO tidak ada.

**Pemulihan.** Muat ulang halaman; bila tetap kosong, periksa `GET /api/v1/registers/wo-routes?wo=<order_no>` langsung.

**Belum diverifikasi.** Fokus keyboard pada dialog read-only Function Plan dapat keluar dari modal setelah 13–16 kali Tab (QA `MES-order-route-function-plan-qa-20261127.md`). Ini temuan FE, bukan kegagalan data.

## 14. Prosedur: menangani konflik versi

**Tujuan.** Memulihkan pekerjaan setelah `409` tanpa kehilangan draf operator.

**Prasyarat.** Ada konflik `ROUTE_VERSION_CONFLICT`, `RECORD_CHANGED`, `BOM_VERSION_CONFLICT`, atau `BOM_WRITE_BUSY`.

**Langkah**

1. Jangan menutup editor.
2. Tekan **Coba lagi** — aksi ini hanya mengirim GET.
3. Bandingkan draf lokal dengan versi server.
4. Pilih **Gunakan draf saya** (simpan ulang dengan versi server terbaru) atau **Gunakan versi server** (buang draf lokal).
5. Tekan **Simpan** eksplisit.

**Hasil yang diharapkan.** Satu POST setelah konfirmasi; fokus kembali ke ringkasan konflik atau tombol aksi; tidak ada POST otomatis.

**Kondisi gagal.** Bila GET mengembalikan `503`, tombol Coba lagi tetap tersedia dan tidak ada POST.

**Pemulihan.** Bila konflik berulang, tutup editor, GET ulang rute, dan mulai dari state server. Jangan menyalin nilai dari tab lain tanpa memeriksa versi.

## 15. Prosedur: mengarsipkan/menonaktifkan data

**Tujuan.** Menghentikan pemakaian data tanpa menghapus histori.

**Prasyarat.** Izin `engineering.delete` atau domain terkait.

**Langkah**

1. Buka baris yang akan diarsipkan.
2. Pilih aksi hapus/arsip.
3. Konfirmasi.

**Hasil yang diharapkan**

| Objek | Efek | Sumber |
| --- | --- | --- |
| Model | `product_models.active=false` (bukan hapus) | `0010:139-141` |
| Station | `active=false` | `0010:157` |
| WO `Draft` | `status='Cancelled'` | `0010:163` |
| MR belum disetujui | `cancelled_at=now()` | `0010:169` |
| Choice list | `archived` | `0010:114-117` |

**Kondisi gagal.** `409 RECORD_IN_USE` bila masih dirujuk; `409 RECORD_CHANGED` bila token versi basi; `409 CHOICE_LIST_IN_USE` bila masih dipakai atribut aktif.

**Pemulihan.** Lepas referensi lebih dulu. Data historis tidak dihapus; `no_row_delete` mencegah DELETE pada tabel kunci. Sumber: `0004:82-93`.

## 16. Tabel ringkas kegagalan dan pemulihan

| HTTP | Kelas | Contoh kode | Tindakan operator |
| --- | --- | --- | --- |
| 400 | Request tidak lengkap | `Idempotency-Key` bukan UUID | Muat ulang UI; UI selalu membuat UUID baru |
| 403 | Izin/aktor | `Permission denied`, `ACTOR_INACTIVE` | Minta grant; jangan mengubah DB |
| 404 | Referensi tidak ada | `CHOICE_LIST_NOT_FOUND` | Pilih ulang dari katalog |
| 409 | Konflik domain | `ROUTE_VERSION_CONFLICT`, `BOM_VERSION_CONFLICT`, `REQUIRED_STEP_STATION_MISSING` | GET ulang, bandingkan, konfirmasi eksplisit |
| 422 | Validasi | `INVALID_FUNCTION_PLAN`, `INVALID_PRODUCT_VALUE`, `INVALID_WORK_ORDER` | Perbaiki field yang ditandai |
| 503 | Layanan tidak siap | DB/`station-options` tidak tersedia | Coba lagi (GET) setelah layanan pulih |

Sumber pemetaan: `core/commands.rs:29-76`.

## 17. Larangan eksplisit

1. Jangan mengedit revisi `Released` atau memutasi WO lama. Sumber: `0002:178-183`.
2. Jangan mengonversi Control 3/4 menjadi 0/1/2 tanpa keputusan resmi.
3. Pemilihan biasa, filter, dan bahasa tidak otomatis menulis. Gunakan aksi tulis eksplisit. Di bawah **Tambah langkah proses**, klik kode proses adalah aksi tambah langsung pada draf, bukan filter (`EngineeringModel.tsx:507-514`).
4. Jangan memakai PIMS live, DB operasional, atau perangkat fisik dalam lingkup dokumen ini.
5. Jangan menaruh token, kata sandi, atau data personal di contoh maupun tiket.

## 18. Sumber

- `services/runtime/src/core/commands.rs` (izin, idempotency, pemetaan error)
- `services/runtime/src/registers.rs`, `services/runtime/src/server.rs`
- `services/runtime/migrations/0001`, `0002`, `0004`, `0007`, `0010`, `0012`, `0013`, `0015`, `0023`, `0025`, `0027`, `0029`, `0031`, `0032`, `0035`, `0037`, `0039`, `0040`, `0041`, `0042`
- `apps/portal/src/workflows/EngineeringModel.tsx`, `EngineeringStart.tsx`
- Tur pengguna baru: [cakupan dan sumber lokal](tur-mes.html#sumber), termasuk penelusuran WO, penggantian resmi, dan temuan dialog rilis salinan.
- `docs/design/api-core.md`
- Laporan QA 2026-11-27: `MES-bind-unbind-p3-qa-20261127.md`, `MES-route-release-conflict-focus-qa-20261127.md`, `MES-station-release-independent-qa-20261127.md`, `MES-function-plan-409-focus-qa-20261127.md`, `MES-BOM-retry-focus-qa-20261127.md`, `MES-order-route-function-plan-qa-20261127.md`, `MES-serial-namespace-0029-qa-summary.md`
