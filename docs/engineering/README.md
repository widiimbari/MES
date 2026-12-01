# Dokumentasi Engineering MES â€” indeks baseline

| Atribut | Nilai |
| --- | --- |
| Tanggal | 2026-11-27 |
| Versi dokumen | 0.2-draft |
| Status | Draft untuk review PM/BE/FE/QA/Code Reviewer |
| Pemilik | Documentation Engineer (MES Engineering) |
| Lingkup | Dokumentasi. Tidak ada perubahan source produk, migrasi, DB operasional, PIMS, perangkat, atau deploy. |
| Repo acuan | `C:\Users\hexing-9\Documents\Codex\MES` (bukan repositori git; tidak ada commit) |

Dokumen ini adalah **baseline dokumentasi**, bukan klaim bahwa MES sudah setara PIMS. Paritas data dan paritas alur bisnis dipisahkan secara eksplisit di setiap dokumen.

**Kebijakan parity yang berlaku:** PIMS adalah **referensi, bukan oracle**. Bila rule/perilaku PIMS terbukti keliru, berbahaya, tidak konsisten, atau merusak histori/UX, MES **boleh dan harus** memakai perilaku yang diperbaiki â€” bukan menyalin bug demi kesamaan. Register keputusan tersebut ada di [parity-decisions.md](parity-decisions.md).

## 1. Peta dokumen

| Dokumen | Isi | Pembaca utama |
| --- | --- | --- |
| [README.md](README.md) | Indeks, lingkup, tangga bukti, legenda label, daftar konflik | Semua |
| [business-flow.md](business-flow.md) | Alur Product Model â†’ Route â†’ Procedure â†’ Function Plan â†’ Station/Profile â†’ Release â†’ WO â†’ Execution/Readback | PM, BE, FE, QA |
| [user-guide.md](user-guide.md) | Prosedur operasional per peran: tujuan, prasyarat, langkah, hasil, kegagalan, pemulihan | Engineer, operator, admin, QA |
| [api-data-contract.md](api-data-contract.md) | Kontrak endpoint, header, izin, idempotency, pemetaan error, bentuk data | BE, FE, QA, Code Reviewer |
| [pims-mes-mapping.md](pims-mes-mapping.md) | Pemetaan fungsi PIMS â†’ MES, kelas paritas, delta, pemilik | PM, BE, FE |
| [parity-decisions.md](parity-decisions.md) | **Register penyimpangan yang disengaja**: PD-01â€¦PD-12 serta register UNSUPPORTED/KEPUTUSAN TERBUKA (6 field wajib), proposal P-01â€¦P-06, aturan QA bahwa mismatch bukan defect | PM, BE, FE, QA, Code Reviewer |
| [release-runbook.md](release-runbook.md) | Aturan revisi/snapshot, gerbang rilis, prosedur rilis, pemulihan konflik | BE, QA, admin |
| [qa-acceptance.md](qa-acceptance.md) | Batas acceptance web vs desktop, matriks bukti, register P0/P1/P2 | QA, PM |
| [glossary.md](glossary.md) | Istilah baku (Draft, Released, Retired, revision, readback, idempotency, Control) + empat kelas paritas | Semua |

## 2. Lingkup dan batas

**Termasuk lingkup dokumentasi ini**

- Alur bisnis Engineering dan Planning yang sudah ada di source aktif MES.
- Kontrak API/DB yang dapat dibuktikan dari migrasi `0001`â€“`0042` dan `services/runtime/src`.
- Perilaku revisi, rilis, snapshot WO, dan readback.
- Bukti uji yang tersedia per 2026-11-27 (e2e repo + laporan QA di `C:\Users\hexing-9\OpenBot\Shared`).

**Di luar lingkup (OUT OF SCOPE) tanpa keputusan lingkup baru**

- Eksekusi perangkat, PLC, adapter, replay, evaluasi PASS/NG saat run, dispatch station, admission station.
- PIMS live, DB operasional, dan sesi Edge operator.
- Deploy, packaging, installer, dan perubahan build.
- Terminal sekrup, perangkat fisik, dan pengukuran lini.

Batas ini mengikuti `C:\Users\hexing-9\OpenBot\Shared\qa-mes-web-scope-20261127\qa-scope-contract-20261127.md` dan `docs/testing/README.md:3-9`.

## 3. Tangga bukti dan legenda label

Setiap pernyataan diberi salah satu label berikut. Label menempel pada **pernyataan**, bukan pada dokumen.

| Label | Arti | Contoh pemakaian |
| --- | --- | --- |
| **TERBUKTI** | Ada source/migrasi/uji yang dapat dirujuk dengan file dan baris, atau laporan QA bertanggal. | "Posisi langkah aktif unik per revisi rute" â€” `0023:64-65` |
| **RANCANGAN** | Ada di desain/source tetapi belum diuji end-to-end atau belum ada bukti lulus. | Pemisahan konsep REDOCHECK vs `allow_retest` |
| **GAP** | Perilaku PIMS atau kebutuhan operator belum punya padanan di MES. | Komunikasi per model, Display per model |
| **KEPUTUSAN TERBUKA** | Butuh keputusan PM/owner sebelum dapat diimplementasikan atau didokumentasikan sebagai aturan. | Domain Control 3/4 |
| **OUT OF SCOPE** | Sengaja tidak dibahas sebagai kriteria lulus dokumen ini. | Eksekusi PLC, deploy |
| **Belum diverifikasi** | Tidak ada bukti yang cukup untuk menyatakan lulus maupun gagal. | Paritas picker 3800, frame adapter |

### 3.1 Empat kelas paritas (sikap terhadap PIMS)

Label di atas menyatakan **kekuatan bukti**. Empat kelas berikut menyatakan **sikap MES terhadap perilaku PIMS**. Keduanya dipakai bersama: satu pernyataan punya satu label bukti **dan** satu kelas paritas. Register lengkap: [parity-decisions.md](parity-decisions.md) Â§1â€“Â§3.

| Kelas | Arti | Boleh disebut defect? |
| --- | --- | --- |
| **SAMA DENGAN PIMS** | Perilaku MES setara PIMS dan kesetaraan itu diuji | Tidak |
| **DIPERBAIKI DARI PIMS** | PIMS terbukti keliru/berbahaya/tidak konsisten; MES sengaja berbeda | **Tidak** â€” mismatch di sini adalah keputusan, bukan cacat |
| **UNSUPPORTED** | Perilaku PIMS sengaja tidak didukung; MES menolak/mengabaikan secara eksplisit | Tidak, selama penolakan teruji |
| **KEPUTUSAN TERBUKA** | Bukti belum cukup atau risiko tinggi; belum ada dasar memilih | Tidak |

Setiap entri **DIPERBAIKI DARI PIMS** wajib mencatat enam hal: perilaku PIMS, bukti masalah, keputusan MES, alasan/manfaat, dampak kompatibilitas/import, dan uji regresi. Lihat `parity-decisions.md` Â§3.

Aturan sitasi:

1. Fakta skema/API wajib menyebut `file:baris`.
2. Fakta perilaku UI wajib menyebut komponen dan baris, atau laporan QA bertanggal.
3. Fakta PIMS wajib menyebut arsip PIMS atau matriks Reviewer (`Matriks-Audit-Seluruh-Engineering-PIMS-MES-f49a.md`).
4. Bila dua sumber bertentangan, tulis di bagian **Konflik** dokumen terkait dan minta keputusan; jangan memilih salah satu secara diam-diam.

## 4. Ringkasan status (bukan skor paritas)

| Area | Status ringkas | Kelas paritas | Rujukan |
| --- | --- | --- | --- |
| Model produk, identitas, BOM, rilis | TERBUKTI untuk CRUD/validasi/readback/revisi | SAMA DENGAN PIMS (field) + DIPERBAIKI (immutability, PD-02) | `0027`, `0031`, `0032`, `0023`, `0025`; `docs/engineering/api-data-contract.md` |
| Rute, langkah, Control 0/1/2 | TERBUKTI untuk draf, posisi unik, rilis dengan gerbang station | DIPERBAIKI (PD-01 posisi/kode unik) | `0007`, `0012`, `0015`, `0023` |
| Control 3/4 | TERBUKTI ditolak 422 `UNSUPPORTED_FLOW_CONTROL` untuk semua mutasi/readiness; baris legacy tetap terbaca | UNSUPPORTED (jalur operasional) + KEPUTUSAN TERBUKA (impor/semantik, P-01) | `0040:1-144`, `tests/database/control-provenance-regression.sql`, `core-86d61992ad684575a620de8270dbcd09` |
| Function Plan (3 koleksi) | TERBUKTI untuk simpan/readback/konflik dan warisan metadata runtime | DIPERBAIKI (PD-04 tanpa plan otomatis) | `0020`, `0033`, `0034`, `0039`; rerun PostgreSQL privat 2026-11-27 |
| Station/profile binding | TERBUKTI untuk bind/unbind 409/503 dan release blocker | Belum diverifikasi terhadap PIMS | `0013`, `0015`; QA 2026-11-27 |
| Seri identitas & namespace serial | TERBUKTI untuk benturan rentang dan kapasitas | DIPERBAIKI (PD-06) | `0004`, `0016`, `0029`, `0038` |
| Work Order (draft, alokasi, atribut) | TERBUKTI untuk pembuatan dan alokasi; **transisi status ke `Released` tidak ada di API** | KEPUTUSAN TERBUKA (P-05 â€” gap MES, bukan PIMS) | `0035`, `0036`, `0037`; lihat Konflik K-03 |
| Rute per WO (readback snapshot) | TERBUKTI untuk pembacaan snapshot | DIPERBAIKI (PD-09) | `registers.rs:238`, QA 2026-11-27 |
| Komunikasi/Display per model, Equipment 4200, picker 3800, frame contract | Picker 3800 authoring/readback PASS; komunikasi/display/equipment dan frame export masih GAP/KEPUTUSAN TERBUKA | UNSUPPORTED sementara / KEPUTUSAN TERBUKA | `pims-mes-mapping.md`; `planProjectCatalog.ts`; `commandSequence.ts` |

Ringkasan ini **bukan** persentase paritas. Jumlah berkas yang diaudit (32/32 ProMgr, 27/27 di luar ProMgr) mengukur cakupan inventaris, bukan kesetaraan fungsi. Kelas paritas lengkap per area: [parity-decisions.md](parity-decisions.md) Â§2.

## 5. Konflik yang wajib diputuskan

Rincian bukti ada di dokumen masing-masing. Daftar ini adalah indeks.

| ID | Konflik | Kelas paritas | Dampak | Pemilik keputusan | Rujukan |
| --- | --- | --- | --- | --- | --- |
| K-01 | Control 3 dan 4 ada di PIMS (satu record masing-masing di dump) tetapi tidak ada di `flow_policies` MES | **UNSUPPORTED** (jalur operasional `0040`) + KEPUTUSAN TERBUKA (impor/semantik, P-01) | Nilai 3/4 ditolak 422 untuk semua mutasi/readiness; baris legacy tetap terbaca. Rute arsip yang memuatnya belum dapat dipakai | PM/BE | `0040:1-144`, `tests/database/control-provenance-regression.sql`; `parity-decisions.md` Â§2 #12-13 / P-01 |
| K-02 | PIMS memisahkan procedure induk/anak dan mengizinkan TFCODE berulang di posisi sama; MES memakai `UNIQUE (route_version_id, process_id)` dan posisi aktif unik | **DIPERBAIKI DARI PIMS** (PD-01) + KEPUTUSAN TERBUKA **P-02** | Duplikat PIMS sengaja ditolak; impor butuh tabel translasi | PM/BE/FE | `0001:403-404`, `0023:65`; `parity-decisions.md` PD-01 |
| K-03 | Status WO `Released`/`InProduction` ada di CHECK constraint dan dibaca guard, tetapi tidak ada endpoint/command yang menetapkannya | KEPUTUSAN TERBUKA â†’ proposal **P-05** (gap MES sendiri, bukan perbedaan PIMS) | Alur "rilis WO" belum dapat dijalankan lewat API MES | PM/BE | `0001:458-460`, `0002:60-65`, `0010:163`, `0035:28-83` |
| K-04 | Empat deklarasi action PIMS tidak ditemukan pada arsip (186/190 cocok) | Belum diverifikasi | Pemetaan controller tidak lengkap | PM/BE | Matriks Reviewer Â§3, Matriks QA Â§1 |
| K-05 | Empat status model PIMS (360001â€“360004) tidak dipetakan ke tiga status revisi MES | KEPUTUSAN TERBUKA â†’ proposal **P-04** | Arti "model aktif/stop" berbeda | PM/BE | `pims-mes-mapping.md` Â§3; `parity-decisions.md` P-04 |
| K-06 | `REDOCHECK` PIMS (restart komunikasi) berbeda dari `allow_retest` MES (guard run `Finished`) | KEPUTUSAN TERBUKA â†’ proposal **P-03** | Salah konversi akan mengubah perilaku retest | PM/BE | `0001:399`, `0002:637-643`; `parity-decisions.md` P-03 |
| K-07 | Nilai `sgc`/`krn` di PIMS bertahan lintas profil; aturan validasi MES membuangnya saat Non-STS | Belum diverifikasi | Nilai dapat hilang bila aturan tidak diselaraskan | PM/BE | `0027:78-80`; QA SGC/KRN 2026-11-27 |

**Catatan pembacaan.** K-02, K-05, dan K-06 semula ditulis sebagai "perbedaan = cacat". Di bawah kebijakan parity saat ini, ketiganya dipindahkan ke kelas **KEPUTUSAN TERBUKA** dengan proposal keputusan (P-02, P-04, P-03). Hanya K-02 yang sekaligus punya keputusan **DIPERBAIKI** yang sudah berlaku (PD-01: duplikat ditolak).

## 6. Aturan yang berlaku untuk semua dokumen

1. **Tidak ada penulisan otomatis.** Perubahan pilihan, filter, atau bahasa tidak pernah mengirim POST. Penulisan hanya lewat aksi eksplisit dengan `Idempotency-Key`. TERBUKTI: `core/commands.rs:226-232`; QA `product-field-inline-draft.mjs`, `model-choice-canonical-picker.mjs`.
2. **Revisi `Released` tidak boleh diubah.** Satu-satunya transisi yang diizinkan adalah `Released â†’ Retired` tanpa perubahan kolom lain. TERBUKTI: `0002:178-183`.
3. **WO tidak boleh dimutasi ulang setelah memakai snapshot.** Revisi baru tidak mengubah WO lama. TERBUKTI: `0005:31-37`, `0015`, QA route release 2026-11-27.
4. **Control 3/4 = legacy read-only, ditolak 422.** Baris legacy tetap terbaca; semua mutasi/readiness (Function Plan, configure, point/expected, bind/unbind, remove/RecordActions, rilis, dan WO) ditolak `UNSUPPORTED_FLOW_CONTROL` (`0040:1-144`). Jangan mengonversi ke 0/1/2. Semantik domain masih **P-01**, tetapi penolakannya sudah berlaku â€” bukan sekadar proposal.
5. **Tidak ada rahasia, token, kata sandi, data personal, atau data operasional** di dokumen. Contoh memakai nilai sintetis.
6. **Setiap prosedur** wajib memuat tujuan, prasyarat, langkah, hasil yang diharapkan, kondisi gagal, dan pemulihan.
7. **Setiap field/API** wajib menyebut sumber atau bukti uji bila tersedia.
8. **Mismatch PIMSâ†”MES bukan otomatis defect.** Periksa [parity-decisions.md](parity-decisions.md) lebih dulu. Bila area terdaftar sebagai DIPERBAIKI atau UNSUPPORTED, uji yang benar adalah uji perilaku MES yang diperbaiki. Mismatch yang **tidak** terdaftar justru defect dokumentasi â€” laporkan agar register diperbarui.
9. **PIMS bukan oracle.** Dokumentasi tidak boleh menyarankan menyalin perilaku PIMS hanya agar "sama". Setiap perbaikan wajib punya bukti masalah + uji regresi.

## 7. Keputusan diperlukan (indeks lintas dokumen)

Daftar keputusan ini tersebar di dokumen masing-masing. Tabel berikut adalah indeks agar PM/BE dapat memutuskan sekali untuk semua dokumen.

| ID | Pertanyaan | Pemilik | Muncul di |
| --- | --- | --- | --- |
| D-01 | Perlu endpoint transisi status WO (`Draft â†’ Released`), atau rilis WO di luar MES? | PM/BE | `business-flow.md` Â§12, `release-runbook.md` Â§11, `qa-acceptance.md` Â§9 |
| D-02 | Struktur rute memakai identitas procedure induk, atau tetap flat + kunci sumber? | PM/BE/FE | `business-flow.md` Â§12, `pims-mes-mapping.md` Â§8 |
| D-03 | Domain resmi Control 3/4: dukung, atau simpan read-only? | PM/BE | `business-flow.md` Â§12, `release-runbook.md` Â§11, `pims-mes-mapping.md` Â§8 |
| D-04 | `REDOCHECK` dipetakan ke field baru, atau tidak dipetakan? | PM/BE | `business-flow.md` Â§12, `pims-mes-mapping.md` Â§8 |
| D-05 | Komunikasi/Display per model masuk lingkup MES? Siapa konsumennya? | PM/BE/FE | `pims-mes-mapping.md` Â§8, `qa-acceptance.md` Â§9 |
| D-06 | Translasi TFCODEâ†’PRC: siapa pemilik tabel translasi dan konteks parent/departemen? | PM/BE | `pims-mes-mapping.md` Â§8 |
| D-07 | Empat status model PIMS: dipetakan ke revisi MES atau menjadi atribut terpisah? | PM/BE | `pims-mes-mapping.md` Â§8, `glossary.md` Â§13 |
| D-08 | Perlu jalur `Retired â†’ Draft` (reaktivasi), atau revisi baru selalu dibuat? | PM/BE | `release-runbook.md` Â§11 |
| D-09 | Rilis model wajib BOM untuk semua keluarga produk, atau hanya `ELECTRICITY_METER`? | PM/BE | `release-runbook.md` Â§11 |
| D-10 | Sahkan register P0/P1/P2 sebagai register prioritas resmi? | PM/QA | `qa-acceptance.md` Â§9 |
| D-11 | Tetapkan definisi "PASS" acceptance web yang mengikat untuk pilot | PM/QA | `qa-acceptance.md` Â§9 |
| D-12 | Sahkan `glossary.md` sebagai daftar istilah baku? | PM | `glossary.md` Â§13 |
| D-13 | Sahkan [parity-decisions.md](parity-decisions.md) sebagai register resmi, sehingga mismatch yang terdaftar sebagai DIPERBAIKI/UNSUPPORTED tidak dilaporkan sebagai defect oleh QA/reviewer? | PM/QA | `parity-decisions.md` Â§8, `qa-acceptance.md` Â§1.2 |
| D-14 | Packaging migration gate | Acceptance fixture requires actual `max=count>=41|true` and the official migration 0040 checksum on fresh PostgreSQL. | PM/BE/QA | qa-acceptance.md section 5 |
| P-01â€¦P-06 | Proposal untuk area ambigu/berisiko tinggi (Control 3/4, hierarki procedure, `REDOCHECK`, 4 status model, transisi status WO, salin lintas protokol). **P-05 memblokir alur WO end-to-end**; **P-06 memblokir rilis rute yang memuat salinan lintas protokol**; P-01â€¦P-04 tidak memblokir. | PM/BE | `parity-decisions.md` Â§4, Â§8 |

## 8. Cara memperbarui dokumen ini

| Langkah | Aksi | Hasil |
| --- | --- | --- |
| 1 | Ubah source/migrasi di branch terpisah | Perubahan kode tidak menyentuh dokumen ini secara otomatis |
| 2 | Perbarui dokumen terkait dan naikkan `Versi dokumen` | Versi 0.1-draft â†’ 0.2-draft dst. |
| 3 | Jalankan pemeriksaan konsistensi (tautan, heading, blok kode, istilah) | Bagian 9 |
| 4 | Minta review PM/BE/FE/QA/Code Reviewer | Status berubah menjadi `Reviewed` hanya setelah review tercatat |

Versi dokumen **bukan** versi produk MES dan bukan versi migrasi.

## 9. Pemeriksaan konsistensi

Pemeriksaan yang dijalankan pada baseline ini:

| Pemeriksaan | Metode | Hasil |
| --- | --- | --- |
| Tautan antar dokumen | Semua tautan relatif menunjuk berkas di `docs/engineering/` | Lulus â€” 14 tautan, 0 rusak |
| Heading | Setiap dokumen punya H1 tunggal dan metadata tabel | Lulus â€” 9/9 |
| Blok kode | Semua blok berpagar bahasa (`powershell`, `json`, `mermaid`) | Lulus â€” 6 pagar, semua berbahasa |
| Tabel | Setiap baris punya jumlah kolom sama dengan header | Lulus setelah perbaikan â€” 1 baris rusak di `qa-acceptance.md` Â§5 diperbaiki |
| Istilah | Memakai `glossary.md`; tidak memakai sinonim liar | Lulus |
| Sitasi | Setiap klaim skema/API menyebut file:baris | Lulus |
| Klaim terlarang | Tidak ada klaim "100% setara PIMS", tidak ada klaim implementasi baru | Lulus |
| Kebijakan parity | Setiap perbedaan PIMSâ†”MES terdaftar sebagai SAMA / DIPERBAIKI / UNSUPPORTED / KEPUTUSAN TERBUKA di `parity-decisions.md` | Lulus â€” 28 area terdaftar (SAMA 1, DIPERBAIKI 12, UNSUPPORTED 6, KEPUTUSAN TERBUKA 9); 0 rujukan `PD-xx`/`P-xx` menggantung |

Rincian 14 pemeriksaan (termasuk cek kolom tabel, definisi `PD-xx`, dan cakupan kelas paritas) ada di `qa-acceptance.md` Â§7.

## 10. Sumber

**Source aktif MES**

- `services/runtime/migrations/0001_schema_mes_v1.sql` â€¦ `0042_function_plan_copy_release_gate.sql`
- `services/runtime/src/core/commands.rs`, `core/tracking.rs`, `core/command_preview.rs`
- `services/runtime/src/registers.rs`, `server.rs`, `planning.rs`
- `apps/portal/src/workflows/EngineeringModel.tsx`, `EngineeringStart.tsx`, `DatabaseWorkspace.tsx`
- `apps/portal/src/factoryModules.ts`
- `tests/e2e/*` (daftar di `qa-acceptance.md`)

**Dokumen internal MES**

- `docs/design/api-core.md`
- `docs/design/function-plan-command-types.md`
- `docs/design/README.md` (bagian "Urutan penyiapan Engineering")
- `docs/testing/README.md`, `docs/testing/set-parameter.md`, `docs/testing/hasil-0.1.0.md`

**Bukti audit/QA (Shared)**

- `C:\Users\hexing-9\OpenBot\Shared\Matriks-Audit-Seluruh-Engineering-PIMS-MES-f49a.md`
- `C:\Users\hexing-9\OpenBot\Shared\Matriks-QA-Audit-Seluruh-Engineering-a814.md`
- `C:\Users\hexing-9\OpenBot\Shared\Matriks-FE-Audit-Engineering-PIMS-MES-f49a.md`
- `C:\Users\hexing-9\OpenBot\Shared\qa-mes-web-scope-20261127\qa-scope-contract-20261127.md`
- Laporan QA 2026-11-27 (daftar di `qa-acceptance.md` Â§4)
