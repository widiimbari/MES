# Glosarium Engineering MES

| Atribut | Nilai |
| --- | --- |
| Tanggal | 2026-11-27 |
| Versi dokumen | 0.2-draft |
| Status | Draft untuk review PM/BE/FE/QA/Code Reviewer |
| Pemilik | Documentation Engineer (MES Engineering) |
| Audiens | Semua pembaca `docs/engineering/` |
| Fungsi | Istilah baku. Dokumen lain wajib memakai istilah di sini dan tidak membuat sinonim liar. |

Glosarium ini menetapkan **satu istilah baku per konsep**. Bila istilah PIMS berbeda dari istilah MES, keduanya dicatat dan hubungannya dinyatakan eksplisit.

## 1. Cara memakai glosarium

1. Istilah berbahasa Inggris yang merupakan **nama status, kode, atau field** ditulis apa adanya: `Draft`, `Released`, `Retired`, `readback`, `idempotency`.
2. Istilah berbahasa Indonesia dipakai untuk **kata kerja dan penjelasan**: "merilis", "membaca ulang", "menyimpan".
3. Status selalu ditulis dalam bentuk kode Inggris. **Jangan** menerjemahkan `Released` menjadi "Rilis" atau "Dirilis" saat menunjuk status.
4. Setiap istilah menyebut sumber bila istilah itu berasal dari source/skema.

## 2. Status dan siklus hidup

| Istilah | Definisi | Sumber | Jangan disamakan dengan |
| --- | --- | --- | --- |
| **Draft** | Status satu-satunya yang boleh dibuat dan diubah. Insert non-`Draft` ditolak. | `0002:175-177` (`CREATE_DRAFT_FIRST`) | "aktif", "baru" |
| **Released** | Status terkunci. Isi tidak dapat diubah; digest `content_sha256` wajib ada. | `0002:178-191` | "approved", "final" |
| **Retired** | Status terkunci yang menandai revisi tidak dipakai lagi. Hanya dapat dicapai dari `Released` tanpa perubahan kolom lain. | `0002:179-181` | "deleted", "archived" (kecuali untuk entitas non-versi) |
| **revision** | Nomor urut perubahan untuk satu entitas logis (model, rute, resep, profil). Revisi baru dibuat dari revisi sumber; revisi sumber tidak berubah. | `0001` (kolom `revision`), `0027:129-134`, `0007:41-61` | "version" (dipakai untuk token optimistik), "release" |
| **snapshot** | Salinan beku isi rute pada saat `Draft → Released`, disimpan di `engineering.released_route_steps` dan dibaca oleh `route_detail`. | `0012:41-69` | "backup", "copy" |
| **archived / arsip** | Penonaktifan entitas non-versi (`active=false`, `archived=true`, `cancelled_at`). Bukan penghapusan. | `0010:114-117,139-141,157,163,169` | `Retired` |

**Aturan.** `Draft`/`Released`/`Retired` adalah status **versi**. `archived`/`cancelled` adalah penonaktifan **entitas**. Jangan menukar keduanya.

## 3. Versi dan konkurensi

| Istilah | Definisi | Sumber |
| --- | --- | --- |
| **edit_version** | Penghitung perubahan pada `route_versions`; wajib dikirim balik saat menulis. Naik setiap perubahan. | `0007:2,120`; `0020:104` |
| **version** (token) | Nilai pembanding optimistik pada payload tulis. Tidak sama dengan `revision`. | `0007:120`, `0013:24`, `0037:69` |
| **version guard** | Trigger yang menolak INSERT non-`Draft`, UPDATE pada `Released`/`Retired`, dan DELETE. | `0002:169-250` |
| **optimistic conflict** | Penolakan tulis karena token versi tidak sama dengan state server. | `ROUTE_VERSION_CONFLICT`, `RECORD_CHANGED` |
| **409 conflict** | HTTP untuk konflik domain/versi/idempotency. Dipakai untuk semua kode `P0001` huruf besar. | `core/commands.rs:40-47` |
| **422 validation** | HTTP untuk validasi bentuk/nilai. Hanya kode yang didaftarkan eksplisit. | `core/commands.rs:36-39` |
| **stale** | Kondisi token yang dikirim lebih lama daripada state server. | `EngineeringModel.tsx:40-44` |

## 4. Idempotency dan penulisan

| Istilah | Definisi | Sumber |
| --- | --- | --- |
| **idempotency** | Sifat command yang menghasilkan efek sama bila diulang dengan key yang sama. | `core/commands.rs:264-276` |
| **Idempotency-Key** | Header wajib berisi UUID non-nil untuk setiap POST/PUT. | `core/commands.rs:226-232` |
| **command receipt** | Baris `mes.command_receipts` yang menyimpan hash payload + hasil, dipakai untuk replay. | `0004:77-81`; `core/commands.rs:299-306` |
| **payload hash** | `sha256` dari JSON ternormalisasi; urutan kunci tidak memengaruhi hasil. | `core/commands.rs:258-263` |
| **replay (idempotent)** | Pengembalian hasil tersimpan untuk key yang sama. **Bukan** replay perintah ke perangkat. | `core/commands.rs:266-276` |
| **auto-POST** | POST yang dikirim tanpa aksi eksplisit operator. **Dilarang** untuk pilihan/filter/bahasa/profil. | QA `model-choice-canonical-picker.mjs` |

**Peringatan istilah.** "Replay" punya dua arti berbeda: (a) replay idempoten command HTTP, (b) replay perintah ke adapter perangkat. Dokumen ini selalu menyebut **replay (idempotent)** atau **replay perangkat**. Replay perangkat = OUT OF SCOPE.

## 5. Rilis dan gerbang

| Istilah | Definisi | Sumber |
| --- | --- | --- |
| **release (aksi)** | Tindakan eksplisit mengubah `Draft → Released`. Kata kerja Indonesia: "merilis". | `0007:121-128`, `0025:24-48` |
| **release gate** | Sekumpulan prasyarat yang wajib lulus sebelum `Released`. | `0002:186-233`, `0012:31-37` |
| **release blocker** | Kondisi yang mencegah rilis; ditampilkan sebagai `release_blocker` pada `route_binding_state`. | `0015:7-8` |
| **content_sha256** | Digest isi yang dihitung saat rilis dan disimpan pada baris versi. | `0002:186-191`; `0007:124-128`; `0025:44-46` |
| **BOM version token** | Hash dari `(revision id, xmin, generation)` yang mendeteksi perubahan BOM. | `0023:27-31` |
| **BOM generation** | Penghitung perubahan keanggotaan BOM, termasuk insert lalu delete yang memulihkan isi lama. | `0023:2-13` |

## 6. Control dan langkah

| Istilah | Definisi | Sumber |
| --- | --- | --- |
| **Control** | Kebijakan alur per langkah. Ditulis `Control 0`, `Control 1`, dst. | `0001:396` |
| **Control 0** | `observe_only` — observasi tanpa memajukan rute. Tidak boleh `required_for_completion`. | `0001:337-343`; `0002:212-217` |
| **Control 1** | `sequential` — urutan wajib; langkah sebelumnya butuh PASS sah. | `0001:337-343`; `0002:645-652` |
| **Control 2** | `direct_entry` — masuk langsung, butuh otorisasi. | `0002:650` (`DIRECT_ENTRY_AUTH_REQUIRED`) |
| **Control 3/4** | **Legacy PIMS, unsupported/read-only** di MES. Tidak ada di `flow_policies`; rilis diblokir bila ada. | `0001:337-343`; `EngineeringModel.tsx:59-60,543,601-602` |
| **flow_control** | Nama kolom penyimpan Control pada `route_steps`. | `0001:396` |
| **required_for_completion** | Tanda langkah wajib untuk menyelesaikan rute. Minimal satu harus ada saat rilis. | `0001:398`; `0002:209-211` |
| **allow_retest** | Flag MES yang hanya mengizinkan retest pada run berstatus `Finished`. **Bukan** `REDOCHECK`. | `0001:399`; `0002:637-643` |
| **REDOCHECK** | Istilah PIMS untuk restart komunikasi. Tidak ada padanan langsung di MES. | Matriks Reviewer; lihat K-06 |
| **binding** | Ikatan antara `route_step` dan (`station`, `operation_profile`). | `0001:408-411`; `0013` |
| **release blocker profile** | Profil operasi terikat yang bukan `Released`. | `0015:7-8` |
| **station coverage** | Setiap langkah `enabled` + `required_for_completion` punya minimal satu binding `active`. | `0012:1-14`; `0015:13-22` |

## 7. Data dan katalog

| Istilah | Definisi | Sumber |
| --- | --- | --- |
| **PRC** | Kode proses MES (`PRC-01`–`PRC-27`) pada `process_definitions`. | `0001` (seed 27 PRC) |
| **TFCODE** | Kode proses PIMS. Translasi TFCODE→PRC belum ada. | Matriks Reviewer; D-06 |
| **CMDGROUP** | Kolom pengelompokan command PIMS; bagian pertama urutan eksekusi. | `0039:47-50` |
| **GROUPINDEX** | Urutan sumber PIMS. Alias MES: `Execution Order`. | `0033:1-2` |
| **Command ID** | Identitas command pada Parameter List; wajib tidak kosong. | `0039:26` |
| **Execution Way** | Mode command: `Run`, `Check`, `Write`, `Read`. | `0039:26` |
| **Wait Time** | Teks waktu tunggu mentah dari sumber, disimpan persis termasuk nol depan. | `0039:55`; QA 2026-11-27 |
| **protocol** | Kode tipe plan (`3700xx`), wajib salah satu dari 27 kode. | `0039:17` |
| **Function Plan** | Konfigurasi uji per langkah: tiga koleksi `commands`, `points`, `frames` + metadata. | `0020`, `0033`, `0034`, `0039` |
| **row id vs source id** | `id` baris runtime MES vs ID baris sumber PIMS. Keduanya dipertahankan. | `0034`, `0039` |
| **frame / Model Test** | Koleksi frame uji dengan nomor urut, frame, dan data. | `0039:18-23` |
| **3800** | Grup kamus PIMS untuk Row Parameter List (117 kode unik). Picker penuh belum ada di MES. | Matriks Reviewer |
| **4200** | Grup kamus PIMS untuk equipment. Belum ada padanan MES. | Matriks Reviewer |
| **2100** | Grup kamus kategori model. MES memakai `engineering.product_categories`. | `0027:2-18` |
| **product family** | Keluarga produk (`ELECTRICITY_METER`, dst.) dengan `fields` dinamis dan `version`. | `0008`, `0027:35-39` |
| **master_version** | Token versi katalog keluarga; perubahan menghasilkan `PRODUCT_MASTER_CHANGED`. | `0027:36` |
| **choice list** | Daftar nilai pilihan yang dapat ditautkan ke atribut produk. | `0014`, `0017`–`0021` |

## 8. Identitas dan serial

| Istilah | Definisi | Sumber |
| --- | --- | --- |
| **identity series** | Konfigurasi rentang barcode/serial yang menghubungkan revisi model ke namespace serial. | `0004:26-33` |
| **serial namespace** | Ruang nomor serial dengan profil `Released` + `Verified`; tidak boleh bentrok. | `0001:438-445`; `0029` |
| **serial counter** | Penghitung `next_base`/`last_base` per namespace. | `0001:438-445` |
| **barcode_prefix** | Awalan barcode pada seri identitas. | `0004:29` |
| **allocation** | Tindakan mencadangkan satu barcode + satu serial per unit saat WO dibuat. | `0035:104-153` |
| **serial reservation** | Baris `production.serial_reservations`; duplikat menghasilkan `SERIAL_OUTPUT_ALREADY_RESERVED`. | `core/commands.rs:50-51` |
| **INNER_CTRL / METER_SN** | Jenis identitas unit: barcode dan serial. | `0013`, `0029` |

## 9. Work Order

| Istilah | Definisi | Sumber |
| --- | --- | --- |
| **Work Order (WO)** | Entitas `planning.production_orders`; terikat pada revisi model + rute. | `0001:447-467` |
| **WO draft** | WO tanpa model/rute/qty (`NULL` semua) yang dapat diedit dengan `version`. | `0035:13-20,85-102` |
| **WO status** | `Draft`, `Released`, `InProduction`, `Completed`, `Closed`, `Cancelled`. **Hanya `Draft` dan `Cancelled` dapat dicapai lewat API MES.** | `0001:458-460`; `0010:158-164`; lihat K-03 |
| **pinned revision** | Revisi model/rute yang ditunjuk WO saat dibuat; tidak berubah saat ada rilis baru. | `0005:31-37`; `0012:35-37` |
| **allocated_count** | Jumlah unit teralokasi pada WO. | `registers.rs:32-33` |
| **wo-routes** | Register readback yang menampilkan langkah rute menurut snapshot WO. | `registers.rs:238` |

## 10. UI dan bukti

| Istilah | Definisi | Sumber |
| --- | --- | --- |
| **readback** | Membaca ulang data yang baru ditulis untuk membuktikan persistensi. Selalu lewat GET, tidak pernah POST. | `docs/design/api-core.md:132-150` |
| **read-only** | Mode tanpa kemampuan menulis; tidak ada POST. | QA `MES-order-route-function-plan-qa-20261127.md` |
| **focus recovery** | Pemulihan fokus keyboard ke ringkasan konflik/tombol aksi setelah 409. | QA `MES-*-focus-qa-20261127.md` |
| **TERBUKTI** | Label bukti: ada source/uji dengan file:baris atau laporan QA bertanggal. | `README.md` §3 |
| **RANCANGAN** | Label bukti: ada di desain/source tetapi belum diuji end-to-end. | `README.md` §3 |
| **GAP** | Label bukti: perilaku PIMS/kebutuhan belum punya padanan MES. | `README.md` §3 |
| **KEPUTUSAN TERBUKA** | Label bukti: butuh keputusan PM/owner. | `README.md` §3 |
| **Belum diverifikasi** | Label bukti: bukti tidak cukup untuk lulus maupun gagal. | `README.md` §3 |
| **OUT OF SCOPE** | Label bukti: sengaja tidak dinilai. | `README.md` §3 |

## 10a. Kelas paritas (sikap terhadap PIMS)

Empat istilah ini menyatakan **sikap MES terhadap perilaku PIMS**. Berbeda dari label bukti di §10 yang menyatakan **kekuatan bukti**. Acuan: `parity-decisions.md` §1.

| Istilah | Definisi | Konsekuensi |
| --- | --- | --- |
| **SAMA DENGAN PIMS** | Perilaku MES setara PIMS dan kesetaraan itu diuji secara eksplisit. | Boleh menyebut paritas; wajib menyitasi uji paritas |
| **DIPERBAIKI DARI PIMS** | PIMS terbukti keliru/berbahaya/tidak konsisten; MES sengaja memakai perilaku yang diperbaiki. | Wajib 6 field (perilaku PIMS, bukti masalah, keputusan MES, alasan, dampak impor, uji regresi) + ID `PD-xx` |
| **UNSUPPORTED** | Perilaku PIMS sengaja tidak didukung; MES menolak atau mengabaikan secara eksplisit. | Wajib menyebut alasan + perilaku penolakan; bukan defect selama penolakan teruji |
| **KEPUTUSAN TERBUKA** | Bukti belum cukup atau risiko tinggi; belum ada dasar untuk memilih. | Wajib proposal `P-xx`; gap lain tetap dilanjutkan |

**Aturan pemakaian.** Setiap perbandingan PIMS↔MES wajib masuk tepat satu kelas. Bila sebuah area belum diberi kelas, statusnya **belum dinilai** — bukan berarti "sama dengan PIMS". Mismatch yang terdaftar sebagai DIPERBAIKI atau UNSUPPORTED **bukan defect**.

## 11. Istilah yang dilarang atau harus dihindari

| Jangan pakai | Pakai ini | Alasan |
| --- | --- | --- |
| "Rilis" sebagai nama status | `Released` | Status adalah kode; "rilis" hanya kata kerja |
| "Versi" untuk nomor revisi | **revision** | "versi" dipakai untuk token optimistik |
| "Hapus" untuk versi | `Retired` atau `archived` | Tidak ada DELETE pada baris versi |
| "Approved" | `Released` | Tidak ada konsep approval terpisah |
| "Sama dengan PIMS" sebagai klaim bebas / "100% paritas" | Kelas **SAMA DENGAN PIMS** (wajib uji kesetaraan) atau "paritas data"/"paritas alur" + status | Klaim kesetaraan tanpa uji tidak didukung bukti |
| "Otomatis tersimpan" | "tersimpan setelah aksi eksplisit" | Tidak ada auto-POST |
| "Konversi Control 3/4 ke 2" | "Control 3/4 ditolak `UNSUPPORTED_FLOW_CONTROL` (422); semantik belum dipetakan" | Mengubah arti bisnis |
| "Replay" tanpa kualifikasi | "replay (idempotent)" atau "replay perangkat" | Dua arti berbeda |
| "Retest" untuk `REDOCHECK` | `allow_retest` atau `REDOCHECK` sesuai konteks | Semantik berbeda (K-06) |
| **"Mismatch PIMS" sebagai defect** | Kelas paritas + ID `PD-xx`/`P-xx` | Perbedaan yang disengaja adalah keputusan, bukan cacat |
| **"Bug PIMS harus disalin"** / "harus sama seperti PIMS" | "MES memakai perilaku yang diperbaiki (PD-xx)" | PIMS adalah referensi, bukan oracle |
| **"Belum paritas"** untuk area DIPERBAIKI | "DIPERBAIKI DARI PIMS — sengaja berbeda" | Menyesatkan; menyiratkan cacat |

## 12. Belum diverifikasi

1. Padanan istilah Indonesia resmi yang disetujui PM untuk istilah Inggris di atas (glosarium ini usulan).
2. Istilah baku untuk `typeframe`/sequence number Model Test.
3. Istilah baku untuk empat status model PIMS (360001–360004) — menunggu D-07.
4. Istilah resmi untuk menu 107 (komunikasi) dan 108 (display) bila masuk lingkup.

## 13. Keputusan diperlukan

| ID | Pertanyaan | Pemilik |
| --- | --- | --- |
| D-12 | Sahkan glosarium ini sebagai daftar istilah baku untuk dokumen Engineering? | PM |
| D-07 | Istilah dan pemetaan empat status model PIMS | PM/BE |
| D-05 | Istilah resmi untuk komunikasi/display per model bila masuk lingkup | PM/BE/FE |
| D-13 | Sahkan empat kelas paritas (§10a) sebagai istilah baku, sehingga "mismatch PIMS" tidak dipakai sebagai sinonim defect? | PM/QA |

## 14. Sumber

- `services/runtime/migrations/0001_schema_mes_v1.sql`, `0002_guards_and_commands.sql`, `0004_work_order_materials.sql`
- `services/runtime/migrations/0007`, `0010`, `0012`, `0013`, `0014`, `0015`, `0016`, `0017`–`0021`
- `services/runtime/migrations/0023`, `0024`, `0025`, `0026`, `0027`, `0029`, `0030`, `0033`, `0034`, `0035`, `0039`
- `services/runtime/src/core/commands.rs`, `registers.rs`
- `apps/portal/src/workflows/EngineeringModel.tsx`
- `docs/design/api-core.md`, `docs/design/function-plan-command-types.md`
- `docs/engineering/README.md` §3 (legenda label bukti dan empat kelas paritas)
- `docs/engineering/parity-decisions.md` §1 (definisi kelas paritas)
- `C:\Users\hexing-9\OpenBot\Shared\Matriks-Audit-Seluruh-Engineering-PIMS-MES-f49a.md`
