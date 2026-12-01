# Function Plan Engineering, katalog dan kontrak web → DB → desktop

## Bukti dan batas cakupan

Gambar yang diberikan operator menunjukkan WO 200504 untuk HXE118-KP, ManualWelding → FCT, urutan prosedur 210, Control 2, FunctionTest, IEC dan 25 baris pada Parameter List. Gambar membuktikan konfigurasi yang ditampilkan. Acceptance MES web mencakup CRUD, validasi, konflik, persistensi, readback, dan bentuk data yang dikonsumsi desktop. Pemilihan driver, replay, evaluasi PASS/NG, dan urutan eksekusi hanya validasi desktop/simulator di luar scope web.

## Matriks keempat layar

| Layar dan aksi | Field dan sumber arsip | Penyimpanan, pembacaan, dan hasil MES |
| --- | --- | --- |
| Plan Detail · buka, ubah, simpan | `FUNPLANNAME`, `FUNPLANNAMEENGLISH` wajib hingga 200. Pilihan wajib `RULETYPE` menampilkan `CODENAME` dan menyimpan `CODEVALUE`. Form `FunPlanInfo.js:133–165,298–324`. Controller `GetComboRULETYPE` dan `SaveProFunplan` di baris 163 dan 232. | `plan.name`, `english`, `protocol` pada draf resmi. Nilai protokol harus string anggota katalog. Field nama baru atau berubah menerima 1–200 unit UTF-16, sama dengan batas isian web. Spasi luar pada teks yang sah tetap tersimpan. |
| Plan Detail · salin ke tujuan | `CopyProFunplan(ORGID,DESID)` di controller baris 775–794 dan `ProFunplanManager.cs:195` menyalin anak ke ID tujuan. | Ambil metadata tujuan dan kirim tiga koleksi sumber melalui aksi simpan yang sama. Baca ulang dari sesi baru memverifikasi ID, nama, nama Inggris dan Command Type tujuan. Baris mempertahankan ID asal, sementara MES membuat revisi tersendiri. |
| Parameter List · tambah, ubah, hapus dan urut | `FunPlanMxListNew.js`, `FunPlanMxInfo.js`, `FunPlanMxParse.js`. Controller baris 255, 376, 608–656, 799 dst. mengelola detail dan mengurai format menurut CMDID. Kueri station di `CSWebServerV1.cs:923` memakai CMDGROUP, GROUPINDEX, ID. | Draf `commands` menyimpan ID, grup/indeks, kode, mode, data, panjang, register, serial dan WAITTIME. `request_template` menjaga data teks dan nol depan. Pemetaan ke posisi MES 1…N mengurutkan tuple numerik, mempertahankan celah nomor asal serta dua baris berkode sama. Uji dua grup memberi (0,50,2), (0,50,10), (1,1,4). Satuan jeda kosong. Kesetaraan parser per CMDID dan impor Excel belum diverifikasi. |
| Row Parameter List · pilih parameter, simpan, salin | `FunPlanItemInfoList.js:263–326,345–550` memuat project/item, faktor daya, beban, fase, voltase, arus, pulsa, frekuensi, batas galat, pengulangan dan grup. `GetComboITEMNAME` di controller baris 477–495 membaca katalog **3800**. `ProMgr_LocalResources_EN.js:79–80,96–97` menetapkan arti kode. Station mengurutkan GROUPINDEX/FUNPLANITEMID (baris 924). | `points[].id/values` menyimpan atribut sumber. `Phase Sequence` menyimpan `"0"` Reverse atau `"1"` Positive. `IsWork` (ISNOWORK) menyimpan `"0"` daya reaktif atau `"1"` daya aktif. API memeriksa nilai baru atau yang diubah. Hasil uji MES memakai evaluator dan dependensi terpisah. Kesamaan indeks tidak menetapkan item pemilik command. Paritas daftar lookup proyek 3800 pada portal belum diverifikasi. |
| Model Test · buat, ubah, hapus dan baca frame | `ModelTestType.js:139–163` mewajibkan TYPEINDEX, TYPEFRAME, TYPEDATA. Controller baris 279–352, 657–675. Station memuat tabel frame tersendiri terurut TYPEINDEX di baris 925. | `frames[].values` menyimpan `Sequence number`, `Frame`, `Data` sebagai teks wajib, maksimum 30/120/120 unit UTF-16. Nomor seperti `"01"` dipertahankan. Penggunaan frame oleh plugin station dan evaluasinya masih memerlukan bukti runtime. |

Lokasi sumber relatif terhadap arsip `2026-11-06/ssh/work`. Form berada di `pims-web/deployment/normalized-js/Webapp2/Views/ProMgr/FunplanMg/`. Controller berada di `pims-backend/decompiled/Webapp2__bin__DirectCenter.Controllers.dll/DirectCenter.Controllers.ProMgr/ProFunplanController.cs` dan `DirectCenter.Controllers/CSWebServerV1.cs`. Implementasi salin berada di assembly `Webapp2__bin__DirectCenter.BLL.dll`, kelas `DirectCenter.BLL/ProFunplanManager.cs`.

### Pemetaan field anak

Nama field arsip di tabel berikut mengikuti ejaan sumber, termasuk `ERRUPVAULE` dan `PHEASENAME`. Urutan pasangannya sama dari kiri ke kanan. Semua nilai form dipertahankan pada JSON draf. Hanya field command yang dipakai untuk membuat template replay.

| Daftar dan sumber | Field arsip | Field MES dan pemakaiannya |
| --- | --- | --- |
| Parameter List · `FunPlanMxListNew.js:59–119` dan kueri station baris 923 | ID, CMDGROUP, GROUPINDEX | ID baris sumber, grup sumber, Execution Order. Tuple dipakai sebelum penetapan posisi. Serial number tetap tersedia sebagai teks bila dikirim oleh form. |
| Parameter List | CMDID, CMDTITLE, RUNMODEL | Command ID, Command title, Execution Way. Kode boleh berulang. Mode menentukan perilaku adapter. |
| Parameter List | WRITELEN, WRITEDATA, WAITTIME | Data Length, Write Data, Wait Time. Simpan teks mentah. Check membandingkan observasi dan Write Data sebagai string. |
| Parameter List | REGID, REGLEN, REGDATA, CTLCODEID, REMARK | Register ID, Register Length, Register, Control ID, Remark. Disimpan untuk pembacaan revisi. Penguraian seluruh format register PIMS masih terbuka. |
| Row Parameter · `FunPlanItemInfoList.js:86–186` | OPERATITEMNAME, ITEMNAME, PF, IB | Action Name, Project Name, Power Factor, Load. Lookup ITEMNAME 3800 memakai CODENAME untuk nilai dan label. |
| Row Parameter | PHASEQUENCE, RAISEVNAME, RAISEVOLTAGE, CURRENTREVERS, RAISEINAME, RAISECURRENT | Phase Sequence, Voltage Options, Voltage, Current Direction, Current Entries, Current Value. |
| Row Parameter | PULSECONSTAND, FREQ, ERRORROUND, MESSINFO, GROUPINDEX | Pulse Constant, Frequency, Error Range, Message Information, Group Index. ID item dan urutan terbaca masing-masing. |
| Row Parameter | ISNOWORK, ROUNDCOUNT, ERRUPVAULE, ERRDOWNVAULE, PHEASENAME, AUTORUN | IsWork, Round Count, Error Upper, Error Lower, Phase Name, Dealing Mode. Konversi seluruh nilai ini menjadi evaluator MES masih memerlukan bukti per jenis item. |
| Model Test · `ModelTestType.js:35–55` | MXID, FUNPLANID, TYPEINDEX, TYPEFRAME, TYPEDATA | ID baris, plan induk, Sequence number, Frame, Data. GET draf mengembalikan koleksi frame terpisah dari command. |

## Katalog dan dua rantai produksi

`GET /api/v1/engineering/command-types` mengembalikan `{source,code_id,archive_date,items:[{code,name,english_name}]}`. Katalog lengkap memuat 27 dari 268 record HX.BASE_CODEMX pada ekspor 6 November 2026, dipilih menurut CODEID 3700. Offset awal pernyataan INSERT tabel pada stream Oracle yang didekompresi adalah 1537733. Kolomnya CODEID, CODENAME, CODENAMEENGLISH, CODEVALUE. Pilihan IEC, 645, None pada `pims-desktop/decompiled/ModelTestV1.dll/ModelTestV1/frmParamSet.cs:1221` berlaku pada konfigurasi plugin tersebut. [Seluruh 27 kode dan label asli](../../services/runtime/reference/pims-rule-types.json)

| Model → rute → prosedur | PRO_FUNPLAN dan struktur arsip | Pemilihan adapter pada fixture |
| --- | --- | --- |
| HXE118-KP → 5552 → prosedur 405652, order 210 FCT | Plan 22601, offset byte 17358433946, FunctionTest, `370001` IEC. Ada 25 command dan nol item sumber. Dua baris memakai kode yang sama pada nomor asal 22 dan 46. | Kontrak web menyimpan/readback 25 command, urutan, ID sumber/runtime, protocol, dan metadata. `fixture-iec-v1`/event/replay adalah validasi desktop/simulator di luar acceptance. |
| HXE300CTPT → 5378 → prosedur 403183, order 540, TFCODE 240040 Calibration | Plan 21450, offset byte 17358347767, FUNID 14, `370018` DLMS mode E dengan enkripsi. Dua item berurutan 5/10. Tiga command mempunyai tuple (0,3,411315), (0,5,411317), (0,10,411316). | Kontrak web menyimpan/readback tuple sumber dan konfigurasi. `fixture-dlms-e-encrypted-v1`/event/replay adalah validasi desktop/simulator di luar acceptance. |
| Uji penolakan | Kode `370006` merupakan opsi katalog. Validasi web menolak protocol/mode/payload yang tidak sah sebelum simpan. | Replay dengan protocol campuran, adapter keliru, dan nol event adalah validasi desktop/simulator di luar acceptance. |

Ekspor 6 November menghubungkan model 647 HXE118-KP ke rute 5552 **melalui WO 200504**. Header rute itu menyimpan PRODUCTMODELID 0. Langkah 405652 memiliki TFCODE 130010, FUNID 18 dan Control 2. Pada contoh kedua, header rute 5378 menyimpan PRODUCTMODELID 617 untuk HXE300CTPT. Langkah 403183 memiliki FUNID 14 dan Control 1. Dari 36 baris ORD_PRODUCE pada ekspor, tidak ada WO yang memakai rute 5378. Hubungan kedua ini terbukti sampai tingkat templat rute.

Katalog 3800 berisi 117 kode berbeda, dengan 114 nama lokal dan 114 nama Inggris yang unik. Form arsip mengirim teks CODENAME sebagai Project Name. Item 400856 pada plan 21450 menyimpan `TDK6513_标准DLMS校正`, nama yang dipakai bersama oleh `38HG54` dan `38HG81`. Pertahankan teks tersebut saat menyalin atau menyimpan revisi. Kode asalnya tidak dapat ditentukan dari nama. Untuk Command Type, form mengirim CODEVALUE. [117 proyek beserta kode dan kedua label arsip](../../services/runtime/reference/pims-plan-projects.json)

Dalam bahasa Inggris, controller arsip menampilkan CODENAMEENGLISH pada daftar dan saat baca. Saat tambah atau ubah, ia mencari teks Inggris dan memakai nama lokal dari hasil pertama bila ditemukan (`ProFunplanController.cs` baris 461–464, 477–494, 510–519, 537–541, 565–574). Misalnya, `38HG71` dan `38HG82` memiliki label Inggris identik tetapi nama lokal berbeda. Pada pilihan katalog baru di MES, identitas opsi yang dipilih operator menentukan nama lokal yang dikirim sebagai `points[].values["Project Name"]`. Nilai lama atau manual tetap dibaca dan disalin persis. API menerima teks mentah dan tidak menebak pilihan katalog dari nama.

Arsip `GetTFConfiguration` baris 917–926 memetakan Production ID dan TFCODE melalui ORD_PRODUCE.TECHNICSFLOW, PRO_TECHNICSFLOWMX dan TFFUNPLAN. Station membaca tiga tabel anak. CLI MES mengambil langkah dan resep dari revisi rute yang terikat pada WO. Log mencatat WO, model, langkah, revisi rute/resep, identitas sumber serta adapter. Cabang dispatch dalam arsip .72 dan .50 berbeda. Versi yang dipasang di station belum diketahui.

## Kontrak simpan dan regresi

`POST /api/v1/engineering/routes/edit` memakai izin `engineering.edit`, UUID `Idempotency-Key`, route, step dan versi draf. Contoh permintaan sintetis untuk draf yang sudah memiliki langkah berikut memakai satu kode katalog.

```json
{"action":"function_plan","route":12,"step":34,"version":3,"plan":{"id":"QA-A","name":"Kalibrasi","english":"Calibration","protocol":"370018","commands":[],"points":[],"frames":[]}}
```

Contoh respons sukses `{"id":12,"step":34,"recipe_id":56,"edit_version":4}`. GET detail rute mengembalikan `steps[].recipe.parameters.function_plan` serta `parameters.rule_type`. Tulis tanpa izin mendapat 403, versi basi atau rute terbit mendapat 409, isian yang tidak sah mendapat 422 `INVALID_FUNCTION_PLAN`. Penyimpanan metadata dan ketiga koleksi berada dalam satu transaksi. Aturan 0026 membandingkan field dengan salinan revisi sumber pada ID plan/baris yang sama. Isian lama yang tidak lengkap bisa dibaca, dikoreksi, atau dipertahankan saat operator mengubah field lain. Penyalinan ke baris baru mengikuti validasi baru. Migrasi tidak mengubah data lama.

`mes-core simulate-plan WO STEP_ID` dan respons sintetis adalah harness desktop/simulator, bukan acceptance MES web. Acceptance web memeriksa snapshot/revisi serta payload yang dibaca desktop; status `COMPLETED`, event, evaluasi, adapter, dan hasil alat tidak menjadi bukti lulus web.

Untuk mengulang kontrak web, gunakan sesi penulis/pembaca terpisah pada PostgreSQL privat dan klaim hanya asersi CRUD, validasi, izin, konflik, persistensi, serta readback dari [uji simpan, salin, riwayat dan batas field](../../tests/e2e/engineering-function-plan.py). [Uji urutan dan pemilihan adapter dari WO](../../tests/e2e/engineering-command-preview.py) adalah laporan desktop/simulator di luar acceptance web. Tes Rust/CLI replay tidak diperlukan untuk penerimaan MES web.
