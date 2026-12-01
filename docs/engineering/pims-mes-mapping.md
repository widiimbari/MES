# Pemetaan PIMS → MES (Engineering)

| Atribut | Nilai |
| --- | --- |
| Tanggal | 2026-11-27 |
| Versi dokumen | 0.2-draft |
| Status | Draft untuk review PM/BE/FE/QA/Code Reviewer |
| Pemilik | Documentation Engineer (MES Engineering) |
| Sumber PIMS | Arsip `pims-web/deployment/normalized-js`, `pims-backend/decompiled`, dump `pims-database` (6 November 2026) — **tanpa sesi live** |
| Sumber MES | Migrasi `0001`–`0042`, `services/runtime/src`, `apps/portal/src`, `tests/e2e` |
| Sumber audit | `Matriks-Audit-Seluruh-Engineering-PIMS-MES-f49a.md`, `Matriks-QA-Audit-Seluruh-Engineering-a814.md`, `Matriks-FE-Audit-Engineering-PIMS-MES-f49a.md` |

Dokumen ini memetakan **fungsi PIMS ke padanan MES** beserta status buktinya. Pemetaan ini **bukan** klaim kesetaraan. Dua jenis paritas dipisahkan:

- **Paritas data** — field/nilai yang dibaca-tulis dan bentuk readback-nya sama atau dapat ditranslasikan.
- **Paritas alur bisnis** — urutan tindakan, gate, dan konsekuensi operasional sama.

Satu area dapat berstatus paritas data **kuat** sekaligus paritas alur bisnis **belum ada**.

**Kebijakan parity:** PIMS adalah **referensi, bukan oracle**. Bila perilaku PIMS terbukti keliru/berbahaya/tidak konsisten, MES **wajib** memakai perilaku yang diperbaiki. Register penyimpangan yang disengaja: `parity-decisions.md` (PD-01…PD-12, register UNSUPPORTED/KEPUTUSAN TERBUKA, proposal P-01…P-06).

## 1. Arti status pada dokumen ini

Dokumen ini memakai **dua sumbu** yang tidak boleh dicampur:

- **Kekuatan bukti** — seberapa kuat klaim itu didukung source/uji.
- **Kelas paritas** — sikap MES terhadap perilaku PIMS.

### 1.1 Kekuatan bukti

| Status | Arti | Konsekuensi dokumentasi |
| --- | --- | --- |
| **TERBUKTI (data)** | Field dan readback punya padanan yang diuji di MES | Boleh dipakai sebagai acuan kerja |
| **TERBUKTI (alur)** | Urutan tindakan dan gate punya padanan yang diuji | Boleh dipakai sebagai acuan kerja |
| **PARSIAL** | Sebagian field/alur ada; sebagian hilang atau belum diuji | Wajib menyebut delta |
| **GAP** | Tidak ada padanan di MES | Wajib keputusan lingkup |
| **Belum diverifikasi** | Tidak ada bukti cukup untuk menyatakan ada atau tidak | Jangan diasumsikan |

### 1.2 Kelas paritas (acuan: `parity-decisions.md` §1)

PIMS adalah **referensi, bukan oracle**. Perbedaan tidak otomatis berarti MES cacat.

| Kelas | Arti | Tindakan dokumentasi |
| --- | --- | --- |
| **SAMA DENGAN PIMS** | Perilaku MES setara PIMS dan kesetaraan itu diuji | Sitasi uji paritas |
| **DIPERBAIKI DARI PIMS** | PIMS terbukti keliru/berbahaya/tidak konsisten; MES sengaja berbeda | Wajib 6 field (PD-xx) + uji regresi |
| **UNSUPPORTED** | Perilaku PIMS sengaja tidak didukung; MES menolak/mengabaikan secara eksplisit | Sebut alasan + perilaku penolakan |
| **KEPUTUSAN TERBUKA** | Bukti belum cukup atau risiko tinggi | Proposal P-xx; gap lain tetap lanjut |

Kolom **Status** pada tabel §2 dan §3 tetap memakai §1.1. Kolom **Kelas** memakai §1.2. Bila sebuah baris tidak punya kelas, artinya **belum dinilai** — bukan berarti "sama dengan PIMS".

**Konvensi penulisan kolom Kelas.** Nama kelas ditulis singkat tanpa awalan "DARI PIMS" (mis. `DIPERBAIKI (PD-01)` = **DIPERBAIKI DARI PIMS**, rujuk `parity-decisions.md` §3 PD-01). Bila satu area memuat beberapa sikap sekaligus, semuanya ditulis dan dipisah `+` (mis. `DIPERBAIKI (PD-01) + UNSUPPORTED (Control 3/4 runtime)`); kelas pertama adalah sikap dominan. Sel bertuliskan `Belum diverifikasi` berarti **belum dinilai** — itu label bukti, bukan kelas paritas, dan tidak boleh dibaca sebagai SAMA DENGAN PIMS. Sel `OUT OF SCOPE` berarti area di luar lingkup dokumen ini, juga bukan kelas paritas.

**Mismatch bukan otomatis defect.** Sebelum mencatat defect paritas, periksa register `parity-decisions.md` §3. Bila area terdaftar sebagai DIPERBAIKI atau UNSUPPORTED, uji yang benar adalah **uji perilaku MES yang diperbaiki**.

## 2. Sepuluh tujuan resmi Engineering MES

Sumber: `apps/portal/src/factoryModules.ts:131-145`. Kolom "PIMS" menunjuk grup/berkas arsip yang dipetakan.

| # | Tujuan MES (menu) | Path | PIMS | Status | Kelas | Catatan |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Rute per model | `engineering/routes → product-model` | 105 Model, 106 Technics (`ProProductModel`, `ProTechnicsflow`) | PARSIAL | KEPUTUSAN TERBUKA (P-02) | Katalog + rute per model ada; struktur procedure induk/anak PIMS tidak dipetakan (K-02) |
| 2 | Rute & kontrol | `engineering/routes → set-parameter/alur` | 106 Technics, `TechnicsFlowInfo_child.js` | PARSIAL | DIPERBAIKI (PD-01) + UNSUPPORTED (Control 3/4 runtime) + KEPUTUSAN TERBUKA (impor/semantik P-01) | Control 0/1/2 ada; Control 3/4 ditolak `UNSUPPORTED` (`0040`) & read-only, impor/semantik masih terbuka; duplikat posisi/kode sengaja ditolak |
| 3 | Rute per WO | `engineering/work-orders → …/technics` | 321/37 `OrdTechnicsflow`, `TechnicsFlowManage.js` | PARSIAL | DIPERBAIKI (PD-09) + UNSUPPORTED | Readback snapshot ada; tindakan send/restart/hebing tidak ada |
| 4 | Resep & titik uji | `engineering/parameters → set-parameter/resep` | 180 `ProFunplan`, `FunplanMg` | PARSIAL | SAMA DENGAN PIMS (picker 3800 authoring) + DIPERBAIKI (PD-04, PD-11) + UNSUPPORTED (parser server 22 label CMDID) + KEPUTUSAN TERBUKA (ekspor 3800 & salin lintas protokol P-06 / blocked release) | Editor 4 tab, picker 3800 117 kode, salin 3 koleksi dengan provenance & peringatan lintas protokol persisten (tinjauan draf, rilis diblokir), dan pratinjau data MES tersedia; parser server 22 label CMDID `UNSUPPORTED` (lihat §3.5) |
| 5 | Station & bench | `engineering/parameters → set-parameter/station` | 106 Equipment tab, `TechnicsFlowEquipment` | PARSIAL | UNSUPPORTED (katalog 4200) | Bind/profil ada; katalog alat 4200 dan manhour tidak ada |
| 6 | Rilis konfigurasi | `engineering/parameters → release` | 106 rilis legacy | TERBUKTI (alur) | DIPERBAIKI (PD-02, PD-09) | Gerbang rilis MES lebih ketat daripada PIMS; lihat §5 |
| 7 | Master Data Produk | `engineering/models → product-master` | 105 ProductMg, `BASE_CODEMX` | PARSIAL | Belum diverifikasi | Keluarga + atribut dinamis MES; pemetaan ke kolom tetap PIMS belum |
| 8 | Model produk | `engineering/models → meter-types` | 105 ProductMg | PARSIAL | KEPUTUSAN TERBUKA (P-04) | Identitas + revisi ada; empat status PIMS tidak dipetakan (K-05) |
| 9 | Katalog proses | `system/process` | 28/121 `Code`/`CodeMX`, `TechnicsflowMgController` | PARSIAL | Belum diverifikasi | 27 proses lini MES vs 38 proses dasar PIMS; translasi TFCODE→PRC belum (D-06) |
| 10 | Katalog fungsi uji | `system/function` | SYS_FUN, `feature_plugins.tsv`, `CSWebServerV1.cs` | PARSIAL | UNSUPPORTED (registry plugin FUNID) | Register resep/driver ada; registry plugin FUNID belum dipetakan |

Di luar sepuluh tujuan tetapi tercakup audit: **Komunikasi per model (105/107)** dan **Nilai tampilan per model (105/108)**. Keduanya GAP (§3.3, §3.4), kelas **UNSUPPORTED sementara** sampai D-05.

## 3. Matriks per area

### 3.1 Model produk dan identitas

| Aspek | PIMS | MES | Status | Kelas | Delta | Pemilik |
| --- | --- | --- | --- | --- | --- | --- |
| Kode model | Terkunci saat Ubah; dapat memuat spasi akhir | `product_models.code` unik; trailing space dipertahankan dan diuji | TERBUKTI (data) | SAMA DENGAN PIMS | Perilaku kunci saat Ubah tidak identik | BE |
| Nama lokal + Inggris | Dua kolom (`FUNPLANNAME`, `FUNPLANNAMEENGLISH` pola sama pada plan) | `name` + `english_name`, batas 500 UTF-16 | TERBUKTI (data) | DIPERBAIKI (PD-05) | Batas dihitung UTF-16 di server dan form, bukan code point | BE |
| Kategori | Kode grup 2100 | `category_code` dari `engineering.product_categories` (`0027:2-18`) | TERBUKTI (data) | Belum diverifikasi | Daftar kategori MES adalah seed, bukan impor PIMS | PM |
| PCB | Teks bebas | `pcb` maks 200, ejaan persis (`0032`) | TERBUKTI (data) | SAMA DENGAN PIMS | — | — |
| Empat status model | 360001–360004 dengan label | `model_revisions.status` hanya `Draft`/`Released`/`Retired` | **KEPUTUSAN TERBUKA (K-05)** | KEPUTUSAN TERBUKA (P-04) | Tidak ada translasi resmi | PM/BE |
| Tanggal berlaku | Server membuat mulai/akhir +10 tahun | Tidak ada kolom tanggal model | GAP | KEPUTUSAN TERBUKA | Perlu keputusan apakah diadopsi | PM |
| Revisi | Revisi tersimpan pada entitas legacy | `revision` per `model_id`, immutability `Released` | TERBUKTI (alur) | DIPERBAIKI (PD-02) | PIMS tidak membuktikan versi immutable | BE |
| SGC/KRN | Bertahan lintas profil | `0027:78-80` membuang `sgc`/`krn` saat Non-STS | **KEPUTUSAN TERBUKA (K-07)** | Belum diverifikasi | Nilai dapat hilang saat bolak-balik profil | PM/BE |
| Sensor/relai manual | Tidak ada konsep template | Template + nilai manual dengan provenance | RANCANGAN | Belum diverifikasi | Bukan paritas; patch 248e mencegah reset | FE |

### 3.2 Rute, langkah, dan Control

| Aspek | PIMS | MES | Status | Kelas | Delta | Pemilik |
| --- | --- | --- | --- | --- | --- | --- |
| Pohon rute | Tree menurut produk; procedure induk/anak dipisah `FLAG` | Daftar datar `route_steps` per `route_version_id` | **KEPUTUSAN TERBUKA (K-02)** | KEPUTUSAN TERBUKA (P-02) | Identitas procedure induk tidak ada | PM/BE/FE |
| TFCODE berulang | WO 200557 punya dua langkah `102000` di posisi 110 dengan parent/Control berbeda | `UNIQUE (route_version_id, process_id)` (`0001:403`) dan posisi aktif unik (`0023:65`) | TERBUKTI (alur) | **DIPERBAIKI (PD-01)** | PIMS mengizinkan duplikat; MES menolaknya. Impor arsip butuh translasi | PM/BE |
| Tambah/salin rute | Add + copy dari rute lain | `route_draft` dengan `base` (harus `Released`) | TERBUKTI (alur) | SAMA DENGAN PIMS | Copy MES hanya dari `Released`, bukan dari `Draft` | BE |
| Urutan langkah | `position` | `position > 0`, unik per revisi | TERBUKTI (data) | DIPERBAIKI (PD-01) | — | — |
| Control 0 | Observasi | `observe_only`; tidak boleh `required_for_completion` | TERBUKTI (alur) | SAMA DENGAN PIMS | — | — |
| Control 1 | Berurutan | `sequential`; langkah sebelumnya wajib PASS sah | TERBUKTI (alur) | DIPERBAIKI (PD-03) | Definisi PASS MES lebih eksplisit (`0030`) | BE |
| Control 2 | Masuk langsung | `direct_entry`; butuh otorisasi | TERBUKTI (alur) | SAMA DENGAN PIMS | Selalu `DIRECT_ENTRY_AUTH_REQUIRED` sampai kebijakan ada | PM/BE |
| Control 3/4 | Tersimpan dan terhubung ke WO arsip; dropdown 0–4 saat `BASEFLOWCONTROL=1` | Penolakan 422 `UNSUPPORTED_FLOW_CONTROL` pada **endpoint mutasi** (`0040`) & kegagalan eligibility readiness + strict read-only di FE; jalur baca (GET) tetap mengembalikan baris legacy | TERBUKTI (alur) | **UNSUPPORTED** (runtime/authoring/binding/rilis/WO) + KEPUTUSAN TERBUKA (impor/semantik, P-01) | Impor arsip & semantik domain 3/4 tetap keputusan terbuka; importer wajib mempertahankan nilai asal tanpa mengaktifkannya | PM/BE |
| Plan default untuk langkah non-0 | Update dapat membuat plan IEC otomatis | MES tidak membuat plan otomatis | TERBUKTI (alur) | **DIPERBAIKI (PD-04)** | Plan otomatis PIMS sengaja tidak diadopsi | PM/BE |
| REDOCHECK | Restart komunikasi | `allow_retest` hanya guard run `Finished` (`0001:399`, `0002:637-643`) | **KEPUTUSAN TERBUKA (K-06)** | KEPUTUSAN TERBUKA (P-03) | Semantik berbeda; jangan dikonversi | PM/BE |
| Procedure/software per langkah | Teks bebas | `procedure` ≤100, `software` ≤160 (`0007:140`) | TERBUKTI (data) | Belum diverifikasi | Batas panjang adalah aturan MES | BE |

### 3.3 Komunikasi per model (105/107)

| Aspek | PIMS | MES | Status | Kelas |
| --- | --- | --- | --- | --- |
| Daftar komunikasi | `GetCommListTable` membaca `ProCommMX` menurut model di sesi | Tidak ada endpoint/register | GAP | UNSUPPORTED sementara |
| Lookup | `BaseCommMX`, grup 3000, 2101 | Grup 3000/2101 tidak ditemukan dalam dump kamus | Belum diverifikasi | Belum diverifikasi |
| Field | Kode, panjang, format, mode, nilai default | Tidak ada padanan per model | GAP | UNSUPPORTED sementara |
| Simpan/hapus | `PRODID, CODEID` | Tidak ada | GAP | UNSUPPORTED sementara |
| Konsumen | Planner/Function Plan dan station | `station_operation_profiles` mencakup pengaturan berbeda | GAP | UNSUPPORTED sementara |
| QA | — | Belum ada QA (review kode saja) | Belum diverifikasi | Belum diverifikasi |

**Keputusan diperlukan (D-05).** Apakah komunikasi per model masuk lingkup MES, siapa konsumennya, dan apakah aksi salin (`CopyProCommmx`) diperlukan. Catatan: action arsip `CopyProCommmx` hanya menyimpan nama, kategori, dan PCB — bukan menyalin komunikasi. Perilaku itu **tidak boleh** disalin; lihat **PD-10**.

### 3.4 Nilai tampilan per model (105/108)

| Aspek | PIMS | MES | Status | Kelas |
| --- | --- | --- | --- | --- |
| Daftar display | `DisplayList.js`, kode/nilai + deskripsi lokal/EN | Tidak ada | GAP | UNSUPPORTED sementara |
| Persistensi | Controller baca/simpan/hapus `ProDisplayMX` | Tidak ada | GAP | UNSUPPORTED sementara |
| Skema | HBM tersedia; tabel/record tidak dijumpai pada daftar HX yang diekspor | — | Belum diverifikasi | Belum diverifikasi |
| QA | — | Belum ada QA | Belum diverifikasi | Belum diverifikasi |

Peringatan sumber: `DisplayMg/DisplayList.js` menampilkan nama rute dan memanggil `AddTechnicsFlow` pada controller yang tidak mendeklarasikannya. **Jangan** jadikan berkas ini contoh perilaku utama.

### 3.5 Function Plan / Resep

| Aspek | PIMS | MES | Status | Kelas | Delta | Pemilik |
| --- | --- | --- | --- | --- | --- | --- |
| Plan Detail | `FUNPLANNAME`, `FUNPLANNAMEENGLISH` ≤200; `RULETYPE` wajib | `plan.id` 1–128, `plan.name` trim 1–200, `plan.protocol` dari 27 kode (`0039:15-17`) | TERBUKTI (data) | SAMA DENGAN PIMS | `id` wajib di MES, tidak ada di form PIMS | BE |
| Salin ke tujuan (protokol sama) | Ada (copy) | Editor menyalin tiga koleksi ke draft tujuan dan melestarikan `source_item_id` serta referensi revisi/protokol sumber tanpa auto-sync | TERBUKTI (data) | DIPERBAIKI (snapshot, no auto-sync) | Tampil sebagai tinjauan draf salinan dengan provenance sumber | FE/BE |
| Salin lintas protokol (`P-06`) | Tidak mencegah ketidakcocokan `RULETYPE` | Salinan lintas protokol menyimpan `source_item_id`, referensi revisi/protokol sumber, & peringatan persisten setelah copy+save; UI menandai tinjauan draf tanpa klaim kompatibilitas dan **memblokir rilis rute** | KEPUTUSAN TERBUKA | **KEPUTUSAN TERBUKA** (blocked release, `P-06`) | Rilis rute diblokir sampai ketidakcocokan protokol diselesaikan | FE/BE/PM |
| Parameter List | Tabel command; urutan `CMDGROUP/GROUPINDEX/ID`; mode, register, `WAITTIME`, format ekspor | Kunci urutan sumber eksplisit (`CMDGROUP`/`GROUPINDEX`) dipakai hanya bila tersedia (`NULLS LAST`); baris baru & tie-breaker memakai runtime `row_id` (utuh saat edit `ID baris asal`); `group`/`index` bukan identity; `Wait Time` mentah disimpan persis | TERBUKTI (data) | **DIPERBAIKI (PD-11)** | Selaras SQL `0039`/`0040`; parser ekspor balik belum dikontrak | FE/BE |
| 22 label CMDID | Switch parser dengan 22 label | Pratinjau data MES baca-saja tersedia; parser server 22 label (`FunPlanMxParse`) `UNSUPPORTED` | PARSIAL | UNSUPPORTED | Parser server/ekspor balik belum dikontrak | FE/BE |
| Row Parameter List — picker 3800 (authoring 117 kode teruji) | Grup 3800, 117 kode unik; `CODENAME` sebagai nilai dan label; PIMS **tidak** membedakan label duplikat | Terbatas pada 117 kode teruji (114 label Inggris unik) dari `pims-plan-projects.json`; **label duplikat diperingatkan tanpa menebak** (`38HG71`/`38HG82`, `3800DB`/`3800F6`), teks custom/legacy dipertahankan; tidak mengklaim stabilitas label lintas rilis PIMS atau kode di luar 117 tersebut | TERBUKTI (data) | **SAMA DENGAN PIMS** (terbatas 117 kode teruji) + **DIPERBAIKI** (penanganan label ambigu) | **Beda yang disengaja:** PIMS memakai `CODENAME` sebagai nilai sekaligus label sehingga dua kode berlabel sama tidak dapat dibedakan di UI; MES menampilkan kode + label dan memperingatkan ambiguitas. Uji: `function-plan-3800-preview.mjs:402-414` | FE |
| Row Parameter List — ekspor balik & label ganda 3800 | Ekspor ke kolom PIMS berlabel duplikat (`38HG71`/`38HG82`, `38HG54`/`38HG81`) | Terpisah dari authoring; bentuk ekspor balik & identitas label ganda belum dikontrak | KEPUTUSAN TERBUKA | **KEPUTUSAN TERBUKA** | Butuh keputusan kontrak ekspor PIMS | PM/BE/FE |
| Model Test / frame | Batas 30/120/120; DDL `TYPEINDEX NUMBER(2)`, `TYPEFRAME VARCHAR2(20)`, `TYPEDATA VARCHAR2(1000)` | Validasi batas widget; simpan urutan `0001`, data `00042` | PARSIAL | UNSUPPORTED sementara | Domain `typeframe`/sequence untuk ekspor balik belum ditetapkan | PM/BE |
| Metadata runtime | Tidak ada konsep terpisah | `0034`/`0039` mewarisi metadata per baris | TERBUKTI (data) | DIPERBAIKI (snapshot) | Rerun PostgreSQL privat lulus; source recipe immutable | BE/QA |
| Revisi resep | Perubahan pada entitas legacy | Setiap simpan mem-fork resep draf (`0020:34-35`) | TERBUKTI (alur) | DIPERBAIKI (PD-04) | Model revisi MES berbeda dari PIMS; tidak ada plan otomatis | BE |

### 3.6 Station, equipment, dan fungsi uji

| Aspek | PIMS | MES | Status | Kelas | Delta | Pemilik |
| --- | --- | --- | --- | --- | --- | --- |
| Katalog station | `TechnicsFlowEquipment` CODEID 4200 + standard manhour | `mes.stations` + `engineering.station_operation_profiles` | OPEN DECISION | KEPUTUSAN TERBUKA | Equipment 4200, manhour, unit, dan consumer belum punya kontrak MES | PM/BE |
| Menu plugin per langkah | Memilih FUNID dari rute (`CSWebServerV1.cs:886`) | Tidak ada pemilihan plugin per langkah | GAP | UNSUPPORTED sementara | — | PM/BE |
| Binding langkah→station | Konfigurasi station mengambil WO/TFCODE, plan, 3 koleksi | `step_station_bindings` + profil `Released` (`0013`) | TERBUKTI (alur) | Belum diverifikasi | MES lebih ketat: pasangan harus pernah dipakai bersama | BE |
| Mode operasi | Tersimpan pada alat | `operation_mode`, `execution_owner` pada profil | TERBUKTI (data) | Belum diverifikasi | — | — |
| Registry FUNID → driver | SYS_FUN: fungsi web, plugin DLL, versi, tipe kontrol | Driver package + agent release terpisah | PARSIAL | UNSUPPORTED sementara | Pemetaan FUNID→driver belum lengkap | PM/BE |
| Perangkat produksi | Ada | Tidak ada (OUT OF SCOPE) | OUT OF SCOPE | UNSUPPORTED | — | — |

### 3.7 Work Order dan rute per WO

| Aspek | PIMS | MES | Status | Kelas | Delta | Pemilik |
| --- | --- | --- | --- | --- | --- | --- |
| Hubungan WO→rute | `ORD_PRODUCE.TECHNICSFLOW` (3 WO dari dump, termasuk 200504) | `production_orders.route_version_id` FK | TERBUKTI (data) | SAMA DENGAN PIMS | — | — |
| Snapshot | Tidak membuktikan versi immutable | WO menunjuk revisi `Released` saat dibuat; rilis baru tidak mengubah WO lama | TERBUKTI (alur) | **DIPERBAIKI (PD-09)** | MES lebih ketat | BE |
| Tambah WO membuat rute | `ProductionOrderController.cs:524` dapat membuat rute | MES mensyaratkan rute `Released` sudah ada | TERBUKTI (alur) | **DIPERBAIKI (PD-09)** | Rute implisit PIMS sengaja tidak diadopsi | PM/BE |
| Tindakan send/restart/hebing | Ada pada jalur OrderTechnics | Tidak ada | GAP | OUT OF SCOPE | OUT OF SCOPE web | PM |
| Status WO | Siklus legacy | CHECK mengizinkan 6 status; **tidak ada API yang menetapkan `Released`/`InProduction`** | **KEPUTUSAN TERBUKA (K-03)** | KEPUTUSAN TERBUKA (P-05) | Alur rilis WO belum dapat dijalankan | PM/BE |
| Replay tanpa PASS untuk command-only | — | `0030` membuktikan `valid_step_pass` | TERBUKTI (alur) | **DIPERBAIKI (PD-03)** | — | — |

### 3.8 Katalog proses dan katalog fungsi

| Aspek | PIMS | MES | Status | Kelas | Delta | Pemilik |
| --- | --- | --- | --- | --- | --- | --- |
| Jumlah proses | 38 baris tabel dasar, asosiasi departemen 32 | 27 seed `PRC-01`–`PRC-27` | PARSIAL | Belum diverifikasi | Tidak 1:1 | PM/BE |
| Atribut proses | Kode, nama, departemen, allowed control/scheme, pohon `BASE_TECHNICSFLOW` | `process_definitions` (`code`, `name`, grup, urutan) | PARSIAL | Belum diverifikasi | Departemen dan allowed control tidak ada | BE |
| Translasi TFCODE→PRC | FCT `130010`, Calibration `240040` | Tidak ada tabel translasi | OPEN DECISION | KEPUTUSAN TERBUKA (D-06) | Pemilik mapping, parent/departemen, dan alias `240080` belum disahkan | PM/BE |
| CRUD proses | Ada | Katalog baca + aksi terbatas | PARSIAL | Belum diverifikasi | CRUD penuh belum | BE |

## 4. Register konflik (indeks)

Rincian bukti ada di `business-flow.md`, `api-data-contract.md`, dan `release-runbook.md`. Register keputusan parity lengkap: `parity-decisions.md`.

| ID | Konflik | Kelas paritas | Pemilik | Dampak bila tidak diputuskan |
| --- | --- | --- | --- | --- |
| K-01 | Control 3/4 ada di PIMS, tidak ada di `flow_policies` MES | **UNSUPPORTED** (`0040`, jalur operasional) + KEPUTUSAN TERBUKA (impor/semantik, **P-01**) | PM/BE | Rute arsip dengan Control 3/4 tetap read-only dan tidak dapat dipakai sampai impor/semantik diputuskan |
| K-02 | Procedure induk/anak + TFCODE berulang vs flat unique | **DIPERBAIKI (PD-01)** + KEPUTUSAN TERBUKA **P-02** | PM/BE/FE | Duplikat ditolak (disengaja); impor butuh translasi |
| K-03 | Status WO `Released`/`InProduction` tidak dapat dicapai lewat API | KEPUTUSAN TERBUKA → **P-05** (gap MES, bukan PIMS) | PM/BE | Alur rilis WO buntu |
| K-04 | 4 deklarasi action PIMS tidak ditemukan (186/190 cocok) | Belum diverifikasi | PM/BE | Pemetaan controller tidak lengkap |
| K-05 | 4 status model PIMS (360001–360004) vs 3 status revisi MES | KEPUTUSAN TERBUKA → **P-04** | PM/BE | Arti "model aktif" berbeda |
| K-06 | `REDOCHECK` vs `allow_retest` | KEPUTUSAN TERBUKA → **P-03** | PM/BE | Perilaku retest berubah |
| K-07 | `sgc`/`krn` lintas profil | Belum diverifikasi | PM/BE | Nilai hilang saat bolak-balik profil |

**K-04 — empat deklarasi yang belum ditemukan:** `ProProductModel.GetProProductListNewTable` (tiga varian daftar), `ProProductModel.AddTechnicsFlow` (varian Display), `OrdTechnicsflow.TFProductInfoListNewIndex` (cabang UpdateTab), `InsertOrder.DeleteOrderProductList` (detail WO). `GetPage`, `ProTechnicsflow.AddTechnicsFlow`, dan `ProTechnicsflow.TFProductInfoListNewIndex` ditemukan pada jalur lain. Arsip belum cukup untuk menyatakan respons 404 live.

## 5. Perbedaan aturan rilis PIMS vs MES

| Aturan | PIMS | MES | Kelas | Konsekuensi |
| --- | --- | --- | --- | --- |
| Status immutable | Lookup WO/TFCODE tidak membuktikan versi immutable | `RELEASED_VERSION_IMMUTABLE` (`0002:178-183`) | **DIPERBAIKI (PD-02)** | MES menolak edit yang PIMS izinkan |
| Digest isi | Tidak ada | `content_sha256` wajib saat `Released` (`0002:186-191`) | **DIPERBAIKI (PD-02)** | Tidak dapat melewati gerbang |
| Rilis model butuh BOM | Tidak ada gate BOM | `BOM_REQUIRED` (`0025:34-35`) | **DIPERBAIKI** | Model tanpa BOM tidak dapat rilis |
| Rilis rute butuh station | Tidak ada gate station | `REQUIRED_STEP_STATION_MISSING` (`0012`) | **DIPERBAIKI** | Rute tanpa binding tidak dapat rilis |
| Plan default otomatis | Update dapat membuat plan IEC | Tidak ada pembuatan otomatis | **DIPERBAIKI (PD-04)** | Operator harus mengisi manual |
| Idempotensi tulis | Tidak ada kunci idempotensi | `Idempotency-Key` UUID wajib (`commands.rs:226-232`) | **DIPERBAIKI (PD-07)** | Klien wajib mengirim key |
| Konflik versi | Tidak ada token versi | `edit_version`, `version`, `bom_version` → 409 | **DIPERBAIKI (PD-08)** | Tidak ada lost update diam-diam |
| Salin plan lintas protokol | Salin antar plan tanpa penanda kompatibilitas protokol | Salinan ditandai `review_status: "draft_review"` + `cross_protocol: true`; rilis rute diblokir selama salinan lintas protokol ada | **DIPERBAIKI (PD-12)** + KEPUTUSAN TERBUKA (`P-06`) | Salinan tidak boleh diam-diam dianggap setara; kebijakan translasi protokol masih terbuka |

Rilis MES **lebih ketat** daripada PIMS. Ini **keputusan desain MES yang disengaja**, bukan gap dan bukan defect. Jangan melonggarkan gate tanpa keputusan PM/BE, dan jangan melaporkan gate yang lebih ketat ini sebagai "mismatch paritas".

## 6. Ringkasan paritas

| Kelompok | Paritas data | Paritas alur bisnis | Status ringkas | Kelas dominan |
| --- | --- | --- | --- | --- |
| Model produk + identitas | Kuat | Parsial (tanpa 4 status) | PARSIAL | DIPERBAIKI (PD-02, PD-05) + KEPUTUSAN TERBUKA (P-04) |
| Rute + langkah | Parsial | Kuat untuk 0/1/2 | PARSIAL | DIPERBAIKI (PD-01, PD-04) |
| Control | Parsial (0/1/2) | Kuat untuk 0/1/2 | UNSUPPORTED (runtime 3/4) + KEPUTUSAN TERBUKA (impor/semantik) | DIPERBAIKI (PD-03) + UNSUPPORTED (Control 3/4 `0040`) + KEPUTUSAN TERBUKA (P-01) |
| Function Plan | Kuat | Kuat untuk simpan/readback, picker 3800 117 kode, dan salin 3 koleksi | PARSIAL (parser server 22 label `CMDID` `UNSUPPORTED`; ekspor 3800 & lintas protokol terbuka/blocked release) | SAMA DENGAN PIMS (picker 3800 authoring) + DIPERBAIKI (PD-04, PD-11) + UNSUPPORTED (parser 22 label) + KEPUTUSAN TERBUKA (ekspor 3800, lintas protokol P-06 blocked release) |
| Station + profil | Kuat | Kuat | PARSIAL (equipment 4200) | UNSUPPORTED sementara |
| Rilis konfigurasi | Kuat | Kuat (lebih ketat) | TERBUKTI | DIPERBAIKI (PD-02, PD-08, PD-09) |
| Work Order | Kuat | **Buntu pada status** | KEPUTUSAN TERBUKA (K-03) | DIPERBAIKI (PD-09) + KEPUTUSAN TERBUKA (P-05) |
| Komunikasi per model | Tidak ada | Tidak ada | GAP | UNSUPPORTED sementara (D-05) |
| Display per model | Tidak ada | Tidak ada | GAP | UNSUPPORTED sementara (D-05) |

**Bukan skor.** Tabel ini tidak boleh dikonversi menjadi persentase paritas. Cakupan audit 32/32 ProMgr dan 27/27 di luar ProMgr mengukur **inventaris berkas**, bukan kesetaraan fungsi. Nol baris **SAMA DENGAN PIMS** berarti belum ada uji paritas eksplisit — bukan berarti semua perilaku berbeda.

## 7. Belum diverifikasi

1. Peran dan entry point live untuk menu 107 (`Comm.CommManageIndex`) dan 180 (`ProFunplan.ProFunplanManageIndex`) — leaf tidak ada pada `SYS_MENU` arsip.
2. Grup kamus 3000/2101 (lookup komunikasi) — tidak ditemukan dalam dump kamus.
3. Skema tabel `ProDisplayMX` — HBM ada, tabel/record tidak dijumpai.
4. Respons HTTP live untuk empat deklarasi K-04.
5. Cakupan resmi frame/Model Test — dump memuat nol frame.
6. Pemetaan seluruh FUNID ke driver MES.
7. Alias `Function Check 240080` vs `FCT 130010`.
8. Hak peran akun PIMS yang dipakai saat audit.

## 8. Keputusan diperlukan

| ID | Pertanyaan | Pemilik | Blokir apa | Proposal |
| --- | --- | --- | --- | --- |
| D-01 | Tambah transisi status WO eksplisit, atau rilis WO di luar MES? | PM/BE | Alur Planning→Production | **P-05 (memblokir)** |
| D-02 | Struktur rute memakai identitas procedure induk, atau tetap flat + kunci sumber? | PM/BE/FE | Impor rute arsip | P-02 |
| D-03 | Domain resmi Control 3/4: dukung, atau simpan read-only? | PM/BE | Reproduksi rute arsip | P-01 |
| D-04 | `REDOCHECK` dipetakan ke field baru atau tidak dipetakan? | PM/BE | Perilaku retest | P-03 |
| D-05 | Komunikasi/Display per model masuk lingkup MES? Siapa konsumen? | PM/BE/FE | Cakupan fitur | — (UNSUPPORTED sementara) |
| D-06 | Translasi TFCODE→PRC: siapa pemilik tabel translasi dan konteks parent/departemen? | PM/BE | Katalog proses | — |
| D-07 | Empat status model PIMS: dipetakan ke revisi MES atau menjadi atribut terpisah? | PM/BE | Arti status model | P-04 |
| D-13 | Sahkan `parity-decisions.md` sebagai register resmi agar mismatch terdaftar tidak dilaporkan sebagai defect? | PM/QA | Cara QA menilai paritas | — |

## 9. Sumber

- `C:\Users\hexing-9\OpenBot\Shared\Matriks-Audit-Seluruh-Engineering-PIMS-MES-f49a.md` (§"Menu, route dan controller PIMS", §"Matriks fungsi Engineering dan status uji", §"Temuan baru dari dump dan konsumen")
- `C:\Users\hexing-9\OpenBot\Shared\Matriks-QA-Audit-Seluruh-Engineering-a814.md`
- `C:\Users\hexing-9\OpenBot\Shared\Matriks-FE-Audit-Engineering-PIMS-MES-f49a.md`
- `C:\Users\hexing-9\OpenBot\Shared\qa-mes-web-scope-20261127\qa-scope-contract-20261127.md`
- Arsip PIMS: `C:\Users\hexing-9\Documents\Codex\2026-11-06\ssh\work\pims-web\deployment\normalized-js\Webapp2\Views\ProMgr`, `pims-backend\decompiled\Webapp2__bin__DirectCenter.Controllers.dll`, `pims-database\{columns.tsv,menu.tsv,row_counts.tsv,feature_plugins.tsv,export.log}`
- MES: `services/runtime/migrations/0001`, `0002`, `0007`, `0012`, `0013`, `0015`, `0020`, `0023`, `0025`, `0026`, `0027`, `0029`, `0030`, `0031`, `0032`, `0033`, `0034`, `0035`, `0036`, `0037`, `0039`, `0040`, `0041`, `0042`; `services/runtime/src/core/commands.rs`, `registers.rs`; `apps/portal/src/factoryModules.ts`, `workflows/EngineeringModel.tsx`, `orders/MeterCatalog.tsx`, `parameters/technics.ts`
- `docs/design/api-core.md`, `docs/design/function-plan-command-types.md`
