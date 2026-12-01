# Daftar tes langkah dan pemakaian oleh station lokal

**Kontrak backend untuk FE/QA, 28 November 2026.** Identitas pemilik daftar adalah `route.id + step.id + recipe.id` (ID *revisi* resep). `model_revision_id` menunjuk model pada rute. `station_id` menunjuk bench fisik; `operation_profile_id` menunjuk konfigurasi bench. Beberapa bench alternatif pada **langkah yang sama** memang menjalankan daftar yang sama. Untuk dua daftar berbeda, gunakan dua langkah berbeda. Belum ada kontrak untuk dua kemunculan proses yang sama pada satu rute.

## Titik masuk sesuai objek yang sedang dibuka

Pada layar PIMS **OrderTechnics**, satu klik pada node memanggil [handler pohon], yang memilih tampilan berdasarkan jenis node. Server [membangun anak pohon] dari rute WO, `ProcedureID`/`FLAG`, dan referensi `TFFUNPLAN` bila ada. Cabang di bawah adalah alternatif, bukan wizard. Bukti layar menunjukkan keadaan yang ditampilkan; handler, query, dan guard masing-masing menjadi bukti tindakan, penyimpanan dan validasi.

| Objek | Layar dan perilaku arsip | Kontrak MES yang relevan |
|---|---|---|
| WO yang sudah ada | [OrderTechnics / header WO][wo]; handler baris 292–310 membuka daftar/detail order dengan ID order. | Detail WO mengandung revisi rute yang dipin. GET detail rute itu untuk membaca langkah/resep; tidak perlu memilih ulang protokol atau station. |
| Rute | [Technicsflow Detail][route], [Working procedure detail][steps] dan [Controled Process List][controlled]; handler 344–371 membedakan detail dan dua daftar berdasarkan ID rute/`ctl`. | `GET engineering/routes/{id}` atau `POST engineering/routes/draft` dari revisi model (rute baru/fork). `add` menambah/mengaktifkan langkah berdasarkan ID proses. Tidak ada protokol pada kedua permintaan rute. |
| Prosedur | [Working procedure detail FCT][procedure]; handler 401–416 dan [pohon sumber] meneruskan ID kemunculan, rute dan kode proses. | `configure` pada draf memakai `route,step,version` serta konfigurasi pilihan. `bind` terpisah, untuk memasangkan bench dan profil yang tersedia; bukan membuat proses atau master station. Coverage diuji saat rilis/alokasi. |
| Function Plan | [Plan Detail][plan] dan [Parameter List][cmd]; handler 446–474 membuka tab dengan `FUNPLANID`. [Form RULETYPE] memuat pilihan 3700 dan menetapkan aturan **form plan**. | Simpan `function_plan` pada langkah draf. `plan.protocol` milik Function Plan, bukan syarat membuka WO, model, pohon rute atau mengedit titik pengukuran. `commands` menentukan posisi sesuai PD-11; `plan.points` sumber berbeda dari `test_points` milik evaluator. |

`copy_test_item`, `order_items`, dan `point` adalah tindakan **MES** terhadap revisi resep eksplisit. Masing-masing dapat dilakukan sebelum binding bench. `point` mengubah batas/sampel yang dipilih; tidak mengonversi ambang dari layar PIMS.

**Contoh satu langkah — nilai sintetis, bukan ID yang harus diketik operator.** Pada `GET /api/v1/engineering/routes/21`: `model_revision_id=7`, `edit_version=8`, langkah `id=31,process="PRC-15",process_id=15`, `stations[0].station_id=12`, `operation_profile_id=5`, `recipe.id=44`, `recipe.template_kind="ERROR_CHECK"`, `recipe.parameters.rule_type="370018"`. Satu item yang sudah tersedia berkode `ACTIVE_ERROR`, dengan `evaluator_code="NUMERIC_BOUND"`, `evaluator_version=1` dan titik/parameter tersimpan. Untuk menambah pengukuran sejenis, kirim berikut **hanya setelah konfirmasi Simpan**:

```http
POST /api/v1/engineering/routes/edit
Content-Type: application/json
Idempotency-Key: fdd32083-b4b1-4311-ae5b-203e4ca0bd4f

{"action":"copy_test_item","route":21,"step":31,"version":8,"recipe_version_id":44,"source_code":"ACTIVE_ERROR","code":"CHECK-B","label":"Pengukuran kedua"}
```

Contoh respons 200: `{"id":21,"step":31,"recipe_id":45,"edit_version":9}`. `copy_test_item` menyalin satu item pengukuran independen dan titik, satuan, kondisi, evaluator serta batasnya. Kode baru harus unik di dalam resep. Item dependen atau yang memiliki command tertaut tidak dapat disalin lewat aksi ini. Tidak ada default ambang. Gunakan `GET` baru untuk memperoleh versi yang sah. Untuk menukar urutan, kirim aksi baru dengan UUID baru:

```json
{"action":"order_items","route":21,"step":31,"version":9,"recipe_version_id":45,"item_codes":["CHECK-B","ACTIVE_ERROR"]}
```

Hasil 200 berbentuk sama (ID revisi baru). Pada GET, `steps[].recipe.items[]` berurutan `position=1,2`, kode item tetap dan ID FK item/titik baru khusus revisi. `order_items` mewajibkan permutasi lengkap, serta menolak urutan yang bertentangan dengan prasyarat item atau urutan command milik item. **403** izin `engineering.edit`; **404** langkah/item sumber tidak ada; **409** `ROUTE_VERSION_CONFLICT`/`STEP_RECIPE_CONFLICT`, rute Released, atau key yang dipakai untuk payload lain; **422** `INVALID_TEST_ITEM`, `UNSUPPORTED_ITEM_COPY`, `INVALID_ITEM_ORDER`, `ITEM_DEPENDENCY_ORDER`, `ITEM_COMMAND_ORDER`, `UNSUPPORTED_FLOW_CONTROL`. Setelah 409 baca ulang; jangan mengirim POST kedua otomatis. Hanya commit berhasil membuat audit/receipt.

## Tiga skema — bukti dan batas

[Lookup station] baris 903–909 memilih `FUNID` dari proses pada rute WO dan mengambil DLL/form dari registri, bukan dari teks TFCODE atau nama skema. Baris 917–927 memuat header dan tiga daftar: command (`CMDGROUP,GROUPINDEX,ID`), item (`GROUPINDEX,FUNPLANITEMID`), frame (`TYPEINDEX`). Plugin menentukan daftar mana yang benar-benar dibaca. Berikut bukti arsip statis, bukan pengamatan alat.

| Cabang | Layar dan pemakaian daftar tersimpan di arsip | Batas bukti |
|---|---|---|
| FCT | HXE118-KP: [prosedur][procedure] menampilkan FunctionTest, [plan][plan] IEC, dan [daftar][cmd] 25 command. [Pemetaan arsip] mengidentifikasi plan 22601, nol item; [BatchCommu] membaca ID, mode, data, panjang, WAITTIME. HXE310: [baris 405672][controlled] justru menampilkan `ModelTestSetting`; [form registri 34][registry] membaca model-test menurut `TYPENAME`/`TYPEINDEX` ([kode][modeltest]). | Urutan kolom di layar bukan bukti urutan eksekusi. Tidak ada dasar untuk mengirim seluruh FCT ke FunctionTest/IEC, atau menyamakan konfigurasi ModelTestSetting dengan run yang dinilai. |
| Error Check | HXE310: [baris 405676][controlled] = `400010 / Err cek / powerchecksoftware`. HXE118-KP: [pohon][tree] menempatkan Err cek di Inspection, terpisah dari Function Check. Registri FUNID 16/17 [memisahkan plugin eksekusi dan konfigurasi][registry]. [Editor Power Check] menyimpan item per `PRODUCEID,RUNINDEX`. [Konsumen Power Check] mengambil WO dari konfigurasi, membaca `PP_POWER_CHECK_ITEM` per WO menurut `RUNINDEX`; baris 757–817 memetakan parameter, batas dan kanal aktif; 2903–2932 menyimpan `PP_ERRORDATA` dengan barcode, TFCODE dan RunIndex. | [API dan simulasi per WO](#power-check-per-wo--api-lokal-0052) tersedia untuk konfigurasi eksplisit. [Hitungan tabel arsip] mencatat 0 pada kedua tabel: data impor aktual, layar detail item, dan hasil fisik belum terbukti. |
| Calibration | [Pohon HXE118-KP][tree] menunjukkan cabang Assembly/Calibration; [baris 405675 HXE310][controlled] = `240040 / Calibration / FunctionTest`. Untuk **template lain**, HXE300CTPT: [pemetaan plan 21450][pemetaan arsip] memberi FUNID 14 BenchTest, dua item (5/10), tiga command dan `370018`. [Konsumen BenchTest] membaca item, tegangan, arus, PF, fase dan batas; baris 1076–1154 memilih sumber plan dan membaca rule. | Screenshot HXE310 bukan screenshot plan HXE300CTPT. Tidak ada WO rute 5378 dalam pemetaan dump tersebut. Detail layar Calibration BenchTest, konfigurasi bench produksi, urutan pemakaian aktual dan metrologi tetap terbuka. |

**Cakupan MES yang diuji.** Satu fixture FCT menggunakan daftar command dengan pemeriksaan respons; satu fixture Error Check membandingkan sampel sintetis dengan batas tersimpan; satu fixture Calibration memakai pemeriksaan teks dan evaluasi numerik setelah induk lulus. Fixture memilih adapter dan kemampuan bench secara eksplisit. Yang membatasi eksekusi adalah pin revisi/profil, adapter, evaluator serta dependensi pada data tersimpan, bukan daftar pasangan `PRC-*`/protokol berdasarkan contoh. Kombinasi yang lulus pemeriksaan ini membuktikan kemampuan simulator, bukan persetujuan proses industri.

[wo]: <C:/Users/hexing-9/OpenBot/Shared/Transfers/3ceef42d-0a9c-4b22-a297-3c702d8f2a15/image-2.png>
[tree]: <C:/Users/hexing-9/OpenBot/Shared/Transfers/3ceef42d-0a9c-4b22-a297-3c702d8f2a15/image.png>
[procedure]: <C:/Users/hexing-9/OpenBot/Shared/Transfers/3ceef42d-0a9c-4b22-a297-3c702d8f2a15/image-3.png>
[plan]: <C:/Users/hexing-9/OpenBot/Shared/Transfers/3ceef42d-0a9c-4b22-a297-3c702d8f2a15/image-4.png>
[cmd]: <C:/Users/hexing-9/OpenBot/Shared/Transfers/3ceef42d-0a9c-4b22-a297-3c702d8f2a15/image-5.png>
[route]: <C:/Users/hexing-9/OpenBot/Shared/Transfers/25979f8f-a856-4d82-a16c-b17d5058f525/image-2.png>
[steps]: <C:/Users/hexing-9/OpenBot/Shared/Transfers/25979f8f-a856-4d82-a16c-b17d5058f525/image-3.png>
[controlled]: <C:/Users/hexing-9/OpenBot/Shared/Transfers/25979f8f-a856-4d82-a16c-b17d5058f525/image-4.png>
[handler pohon]: <C:/Users/hexing-9/Documents/Codex/2026-11-06/ssh/work/pims-web/deployment/normalized-js/Webapp2/Views/OrderMgr/TechnicsFlow/TechnicsFlowManage.js:177>
[membangun anak pohon]: <C:/Users/hexing-9/Documents/Codex/2026-11-06/ssh/work/pims-backend/decompiled/Webapp2__bin__DirectCenter.Controllers.dll/DirectCenter.Controllers.OrderMgr/OrdTechnicsflowController.cs:124>
[pohon sumber]: <C:/Users/hexing-9/Documents/Codex/2026-11-06/ssh/work/pims-backend/decompiled/Webapp2__bin__DirectCenter.Controllers.dll/DirectCenter.Controllers.OrderMgr/OrdTechnicsflowController.cs:148>
[form RULETYPE]: <C:/Users/hexing-9/Documents/Codex/2026-11-06/ssh/work/pims-web/deployment/normalized-js/Webapp2/Views/ProMgr/FunplanMg/FunPlanInfo.js:150>
[lookup station]: <C:/Users/hexing-9/Documents/Codex/2026-11-06/ssh/work/pims-backend/decompiled/Webapp2__bin__DirectCenter.Controllers.dll/DirectCenter.Controllers/CSWebServerV1.cs:903>
[registry]: <C:/Users/hexing-9/Documents/Codex/2026-11-06/ssh/work/pims-database/feature_plugins.tsv:32>
[hitungan tabel arsip]: <C:/Users/hexing-9/Documents/Codex/2026-11-06/ssh/work/pims-database/row_counts.tsv:31>
[pemetaan arsip]: ../design/function-plan-command-types.md
[BatchCommu]: <C:/Users/hexing-9/Documents/Codex/2026-11-06/ssh/work/pims-desktop/decompiled/BatchCommu.dll/BatchCommu/frmBatchCommu.cs:1655>
[modeltest]: <C:/Users/hexing-9/Documents/Codex/2026-11-06/ssh/work/pims-desktop/decompiled/ModelTestV1.dll/ModelTestV1/frmParamSet.cs:673>
[editor Power Check]: <C:/Users/hexing-9/Documents/Codex/2026-11-06/ssh/work/pims-desktop/decompiled/HxPowerCheckSetFunPlan.dll/HxPowerCheckSetFunPlan/frmSetPlan.cs:707>
[konsumen Power Check]: <C:/Users/hexing-9/Documents/Codex/2026-11-06/ssh/work/pims-desktop/decompiled/HxPowerCheckSoftWare.dll/HxPowerCheckSoftWare/clsMainForm.cs:735>
[konsumen BenchTest]: <C:/Users/hexing-9/Documents/Codex/2026-11-06/ssh/work/pims-desktop/decompiled/calCommonTest.dll/calCommonTest/FormCommonTestV01.cs:665>

## Power Check per WO — API lokal 0052

Pemilik daftar adalah **UUID WO**; langkah pada URL hanya menentukan apakah konfigurasi dalam rute terpin mendukung daftar itu. Dua WO dengan rute, langkah, dan resep yang sama memiliki daftar independen. Dua langkah Power Check pada WO yang sama menggunakan daftar WO yang sama. `step_settings.function_software` pada snapshot langkah aktif harus bernilai `powerchecksoftware` (abaikan kapital dan spasi luar). Nama proses, caption `Error Check`, protokol dan template resep saja tidak cukup. Tidak ada pengisian balik atas WO lama.

`GET /api/v1/planning/work-orders/{wo_uuid}/steps/{step_id}/power-check` mengembalikan `{wo_id,step_id,revision,rows}`. Daftar yang belum disimpan adalah revisi 0 dengan `rows:[]`. Tanpa query, GET membaca revisi terbaru; `?revision=N` membaca revisi tersebut. `PUT` pada URL yang sama menyimpan daftar lengkap lewat `mes-core` dengan izin `engineering.edit`, header `Idempotency-Key: <UUID>` dan revisi yang dibaca sebelumnya. Contoh badan permintaan **sintetis**, bukan parameter uji meter:

```json
{"expected_revision":0,"rows":[{"run_index":20,"fields":{"POINTNAME":"QA A","ACURRERR":"1","ACURRERRUP":"0.0250","ACURRERRDOWN":"-0.0150"}},{"run_index":5,"fields":{"POINTNAME":"QA awal","PULSECONSTANT":"0000"}}]}
```

Respons 200 memuat revisi `1` dan baris yang sama, diurutkan menjadi `5,20`. Tambah/edit satu entri, hapus, ubah `run_index`, atau kosongkan daftar dengan `rows:[]`; simpan hanya setelah konfirmasi. Untuk menyalin, baca **revisi eksplisit** WO sumber lalu kirim `rows` ke WO target dengan `expected_revision` **target** dan key baru. API tidak memilih sumber dengan mencocokkan nama plan. Simpan menghasilkan revisi append-only serta audit dan receipt dalam transaksi yang sama. Key yang diulang dengan payload identik mengembalikan respons sebelumnya tanpa revisi baru.

| Status | Arti bagi editor |
|---|---|
| 400/403 | Key bukan UUID/izin edit tidak ada. GET lokal mengikuti pola baca register. |
| 404 | WO, langkah terpin, atau revisi yang diminta tidak ditemukan. |
| 409 | `POWER_CHECK_REVISION_CONFLICT`: muat ulang sebelum simpan ulang; `POWER_CHECK_WO_LOCKED`: hanya Draft/Released dapat ditulis. Key identik dengan payload lain juga konflik. |
| 422 | `POWER_CHECK_UNSUPPORTED`, `UNSUPPORTED_FLOW_CONTROL`, atau data daftar tidak valid. |

**Pemetaan arsip.** `PRODUCEID` adalah identitas sumber yang harus direkonsiliasi ke UUID WO oleh pemanggil; bukan ID resep. `RUNINDEX` menjadi `run_index` integer, unik per daftar, urutan numerik tanpa penomoran ulang. `ID` internal tidak disalin. `fields` menyimpan teks eksplisit dari kolom editor: `FUNPLANNAME`, `METERTYPE`, `POINTNAME`, `VOLTAGEPERCENT`, `CURRENTPERCENT`, `POWERFACTOR`, `PULSECONSTANT`, `VOLTAGEPHASE`, `CURRENTPHASE`, `METERFREQUENCY`, `YOUWUGONG`, `IBBURDEN`, `INTSEQUENCE`, `CURRENTREVERSE`, `ERRORLIMITUP`, `ERRORLIMITDOWN`, `ERRORNUMBER`, `DOUBLELOOP`. Kanal `[ZABC]YOUGONG`, `[ZABC]WUGONG`, `[ABC]VOLERR` dan `[ABC]CURRERR` mempunyai flag `"0"`/`"1"` dan kolom `UP`/`DOWN`. Kanal yang diaktifkan memerlukan kedua batas desimal, atas ≥ bawah (editor baris 595–620). Tanpa default: kolom yang tidak diberikan tetap tidak ada, nilai string termasuk nol depan dipertahankan. Batas MES: 256 baris, indeks 0–2147483647, maksimum 512 karakter per nilai. Daftar tidak menerima kolom hasil atau identitas WO lain. Ini pemetaan baris, bukan format file impor: tidak ada spesifikasi impor CSV/XLS/INI atau data produksi untuk menyatakan kompatibilitas file. `PP_ERRORDATA` adalah keluaran terpisah.

**Batas HTTP.** Hanya PUT daftar Power Check menerima badan JSON hingga 80 MiB agar baris dengan banyak teks atau Unicode ter-escape bisa disimpan. Aturan isi tetap 256 baris dan 512 karakter per nilai; melebihi batas badan HTTP menghasilkan 413, sedangkan 257 baris dalam badan yang dapat dibaca menghasilkan 422.

**Simulasi.** `mes-core simulate-plan <order_no> <step_id> [revisi]` membaca daftar tersimpan melalui fungsi PostgreSQL yang sama dengan GET. Dalam alur Power Check Control 0/1, `power_check` pada stdout sama dengan respons GET, dan `simulation.status=CONFIGURATION_PREVIEW`. Tidak memerlukan respons perangkat, tidak menghitung hasil dan tidak membuat run. `fixture-scan` tidak menjalankan resep master sebagai pengganti daftar Power Check. Revisi sebelumnya tetap bisa dibaca walau daftar saat ini berubah.

**Uji backend:** `python tests/e2e/wo-power-check.py <mes-core.exe> <postgres-bin> <evidence.json>` menjalankan dua WO pada rute dan resep yang sama, menguji urutan, edit/hapus, simpan ulang, baca historis, salinan data, izin, konflik dua penulis, audit, dan perbandingan API dengan simulator pada PostgreSQL sementara.

## Handoff QA

**WO yang dirilis pada 0049.** GET detail rute tetap mengembalikan snapshot lama apa adanya. Pada scan fixture saja, server mencocokkan WO → revisi rute → langkah → ID revisi resep, ID keluarga resep dan nomor revisi. Jika format lama tidak memiliki `template_kind`, server membaca tipe keluarga lewat FK tersebut. Jika kedua field `evaluator_code` dan `evaluator_version` belum ada, server mencocokkan ID item, revisi resep, kode item dan FK evaluator pada snapshot dengan item pada revisi itu serta definisi evaluator aktif yang didukung. Referensi hilang, versi yang tidak didukung, atau metadata parsial/bertentangan ditolak sebelum dispatch. Check, batas/sampel, dependensi, adapter terpin dan `POWER_CHECK_PREVIEW_ONLY` tetap berlaku. Bukti run baru menandai `context.metadata_source="pinned_recipe_refs"` untuk jalur ini. Tidak ada migrasi/backfill atau perubahan payload scan.

**Uji upgrade pada satu DB:** `python tests/e2e/station-fixture-upgrade.py --legacy-core <mes-core-0049.exe> --unfixed-core <mes-core-0052-R2.exe> --candidate-core services/runtime/target/release/mes-core.exe --postgres-bin "C:/Program Files/PostgreSQL/18/bin"`. Runner mencetak ID WO/revisi/run dan SHA-256 semua snapshot rute sebelum upgrade, sesudah upgrade dan sesudah scan. Selain dua scan PASS, Calibration harus menghasilkan NG untuk sampel di luar batas; percobaan dengan bukti tak cukup tidak boleh membuat run/dispatch/receipt.

**Retest portal (terpisah):** simpan daftar sebelum binding, catat `recipe_id` dari respons dan GET baru, lalu bind, rilis, buat WO, buka WO langsung. Cocokkan `model_revision_id`, `route_version_id`, `step.id`, `recipe.id` dan urutan command/item dengan GET dan konsumen WO. Cek Control 2 tanpa otorisasi: `DIRECT_ENTRY_AUTH_REQUIRED`, nol event. Cek Calibration dengan `AFTER_ITEM_OK`: replay tanpa dispatch ditolak meski scan station dengan prasyarat sah dapat lulus. Tidak ada izin untuk memilih adapter pembaca lain atau menebak plugin FCT dari nama proses.

`python tests/e2e/station-fixture-runs.py --bin-dir services/runtime/target/release --postgres-bin "C:/Program Files/PostgreSQL/18/bin"` memakai cluster PostgreSQL baru di loopback dan driver inert. Data `DEMO-E2E` dan konfigurasi bench adalah fixture. SQL test-only memberi WO status `Released` untuk menguji admission, bukan transisi status Planning. Lihat `engineering_station_lists.py` untuk nilai aktual dari GET, dua bench, tiga langkah, isolasi, simpan ulang, reorder, resep terpin, bukti per unit dan penolakan skema yang keliru. Negative scan harus menghasilkan **nol run/dispatch**; `simulate-plan` hanya replay perintah, `COMPLETED` bukan PASS. Snapshot lama tanpa `template_kind`/evaluator terversi tetap dapat dibaca; jangan mengisi histori dari label. Eksekusi fixture baru membutuhkan kontrak yang lengkap. Guard rilis, Control 2 dan Control 3/4 tetap berlaku.
