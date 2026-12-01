# API inti MES untuk pengembangan lokal

Layanan `mes-core` memakai satu database PostgreSQL. Engineering memiliki model, BOM per revisi dan aturan identitas. Planning memiliki WO dan MR harian. Warehouse memiliki lot, cadangan dan dokumen pengeluaran. Production memiliki unit, nomor yang dialokasikan, kedatangan material dan catatan proses. Quality memiliki hasil uji, detail accuracy dan keputusan mutu. Tabel lintas fungsi seperti pengguna, station, audit dan integrasi tetap berada di `mes`.

## Menjalankan layanan

Gunakan PostgreSQL 18+ serta database khusus pengembangan. Tetapkan `MES_CORE_DATABASE_URL` untuk koneksi ke database tersebut, lalu jalankan dari root proyek.

```powershell
cargo run --locked --manifest-path services/runtime/Cargo.toml --bin mes-core -- migrate
cargo run --locked --manifest-path services/runtime/Cargo.toml --bin mes-core -- serve
```

Alamat standar adalah `http://127.0.0.1:47140`. Tanpa `MES_LOCAL_ACTOR`, API hanya mengizinkan pembacaan. Untuk menguji transaksi, siapkan pengguna aktif di `mes.users` pada database pengembangan, set `MES_LOCAL_ACTOR` ke `login_name` pengguna itu pada proses server, dan jalankan kembali `serve`. Server mengambil identitas pencatat dari konfigurasi lokal. Identitas ini khusus uji pengembangan. Login karyawan, identitas perangkat, pemeriksaan izin pengguna dan akses jaringan pabrik masuk tahap sebelum pilot bersama.

Pengembangan dapat memakai runner [uji PostgreSQL](../../tests/e2e/core-postgres.py). Runner menyiapkan pengguna, material, model draf, rute, stok awal dan nomor contoh dalam database sementara. Akun, saldo, dan format nomor pabrik harus berasal dari data yang disetujui.

## Batas kontrak MES web

MES web adalah sumber data dan editor. Acceptance web berhenti pada validasi request, authorization, transaksi PostgreSQL, versioning, integrity, idempotensi, snapshot/revisi, dan readback data yang akan dikonsumsi desktop. Endpoint atau CLI yang menjalankan command, dispatch, admission station, adapter, evaluator, PLC, scanner, atau perangkat hanya merupakan konsumen/integrasi desktop dan tidak menjadi kriteria lulus MES web.

## Urutan transaksi

Pada run manual yang sudah diterima, operator run dengan izin `production.create` dapat memakai
`POST /api/v1/production/run-items` dengan UUID `Idempotency-Key`. Kirim
`{"action":"dispatch","run":"<uuid>","item":123}` sebelum memulai item. Respons memuat ID dispatch,
revisi resep, waktu dan ID hasil induk yang membuka item. Gunakan ID dispatch sebagai identitas pekerjaan
pada konsumen. Retry dengan kunci semula mengembalikan tanda terima semula. Dispatch kedua dengan kunci
berbeda ditolak. Untuk item AFTER_ITEM_OK, induk harus PASS pada run dan revisi yang sama.

Kirim `{"action":"result","run":"<uuid>","item":123,"dispatch":456,"observed":"00042"}` dengan kunci baru
untuk hasil EXACT_TEXT_MATCH, atau angka JSON untuk NUMERIC_BOUND dengan satu titik dan satu sampel.
Server memakai aturan revisi run untuk mengembalikan `result` dan `outcome`. Untuk hasil numerik,
sampel dan hasil tersimpan dalam transaksi yang sama. Jalur SQL penerimaan hasil anak juga memerlukan
dispatch tercatat. Konflik urutan memakai 409, operator yang berbeda mendapat 403.

Admission Control 2 mengembalikan `DIRECT_ENTRY_AUTH_REQUIRED` selama kebijakan prinsipal belum ditetapkan.
Jika profil menetapkan `required_bench`, admission mensyaratkan nilai `bench` yang cocok pada snapshot
konfigurasi terikat ke profil dan revisi tersebut.

Semua path berikut berawalan `/api/v1`. Permintaan POST menggunakan JSON dan header `Idempotency-Key` berisi UUID. Untuk commit yang berhasil, simpan kunci dan gunakan kembali saat mencoba ulang: perintah, pengguna, dan isi permintaan yang sama menghasilkan receipt semula. Pemakaian kunci yang sama untuk permintaan berbeda menghasilkan HTTP 409. Penolakan validasi atau konflik domain HTTP 409 tidak membuat receipt; pengiriman ulang key yang sama dievaluasi ulang dan wajib menghasilkan error yang sama selama state belum berubah. Penyimpanan hasil sukses dan transaksi bisnis berada dalam satu commit.

| Langkah | Endpoint | Masukan dan hasil |
| --- | --- | --- |
| Rilis model dan BOM | `POST /engineering/model-revisions/{id}/release` | Kirim `bom_version` dari GET detail yang ditinjau dan `bom` berisi `material`, `per_meter`, serta `scrap_pct` opsional. Baris masukan memperbarui BOM draf. Baris draf lain tetap masuk BOM yang dirilis. |
| Buat WO | `POST /planning/work-orders` | Isi `order_no`, `model_revision_id`, `route_version_id`, `identity_series` dan `quantity`. Opsional `expected_date`, `material_qty` dan `production_type`. Model dan rute harus sudah dirilis. Hasilnya satu WO Draft dengan satu barcode dan serial per unit. |
| Minta material harian | `POST /planning/material-requests` | Isi `request_no`, `order_id`, `production_date` dan `target_qty`. Server menghitung baris dari BOM WO, membulatkan kebutuhan ke atas sampai empat desimal dan membatasi target kumulatif harian sepanjang WO. |
| Setujui permintaan | `POST /warehouse/material-requests/{id}/approve` | Gudang menyetujui MR. Saldo baru berubah ketika material dikeluarkan atau diterima. |
| Keluarkan material | `POST /warehouse/material-issues` | Isi `request_id` dan `lots`, misalnya `{"LOT-A":6,"LOT-B":4}`. Kuantitas per material maksimal sebesar kebutuhan. Server mencadangkan kuantitas aktual per lot. |
| Konfirmasi penerimaan | `POST /production/material-receipts` | Isi `issue_id` dan `lots` untuk seluruh lot yang dikeluarkan. Jumlah 0 dibolehkan. Jumlah diterima mengurangi saldo fisik dan cadangan gudang. Kekurangan tetap dicadangkan. Hasilnya `Received` atau `Variance`. |

GET `/engineering/meters/{id}` dan `/engineering/meter-types/{code}` menyertakan token string `bom_version` sejak migrasi 0023. Setelah migrasi 0025, respons rilis membedakan dua konflik.

- `409 BOM_VERSION_CONFLICT` berarti token absen atau sudah basi. Pertahankan draf operator. Ambil ulang detail melalui GET sampai ada token valid yang berbeda dari token yang ditolak.
- `409 BOM_WRITE_BUSY` berarti token cocok tetapi transaksi lain sedang mengunci revisi atau baris BOM. Ambil ulang detail yang sama dengan `?bom_review=true`. Pada draf, `bom_write_pending: true` menandakan transaksi masih berjalan atau snapshot berubah saat pemeriksaan. Nilai `null` menandakan status tidak dapat dipastikan. Tinjauan dapat dibuka setelah GET mengembalikan `false` dan token terisi. Rollback dapat mempertahankan token semula. Commit yang mengubah BOM menghasilkan token berbeda.

Tombol Coba lagi hanya mengirim GET. Tampilkan BOM server bersama nilai draf, lalu minta konfirmasi eksplisit sebelum POST rilis dengan token yang ditinjau. Penulisan memeriksa token dan kunci kembali dalam transaksi. Jika pemeriksaan kunci tidak tersedia, pertahankan rilis terkunci. GET tanpa parameter memakai bentuk respons sebelumnya.

Posisi langkah unik di antara langkah aktif pada revisi rute yang sama. Benturan menghasilkan 409 `ROUTE_STEP_POSITION_CONFLICT`. Langkah arsip mempertahankan posisi historisnya.

Tahap ini mendukung beberapa MR harian per WO, satu pengeluaran per MR dan satu konfirmasi per pengeluaran. Kuantitas diterima tersedia di `production.material_receipt_lines`. Penyelesaian selisih, pengeluaran lanjutan untuk MR yang sama dan konsumsi stok lini perlu transaksi tersendiri. Pembuatan WO mengalokasikan identitas. Pelepasan WO untuk menguji unit di station tetap merupakan keputusan terpisah.

Nomor barcode memakai prefix, lebar digit dan rentang yang dikonfigurasi melalui `engineering.identity_series`. Setiap seri terhubung ke revisi model dan namespace serial. Reservasi mengikuti profil serial yang telah diverifikasi. Migrasi tidak memasukkan prefix atau panjang produksi default. Benturan dengan nomor lama dan rentang habis membatalkan seluruh pembuatan WO.

### Menyiapkan rute dan seri identitas

Semua path berikut memakai awalan `/api/v1`. Perintah POST memerlukan UUID pada header `Idempotency-Key`.

| Aksi | Path | Kontrak |
|---|---|---|
| Pilih station dan profil | `GET /engineering/station-options` | `{stations:[{id,code,name,line}],profiles:[{station_id,id,code,revision,operation_mode,execution_owner}]}`. Profil yang ditawarkan berasal dari pasangan station aktif dan profil Released yang sudah digunakan bersama pada langkah aktif di rute Released. |
| Pasangkan profil | `POST /engineering/routes/edit` | `{action:"bind",route,version,step,station,profile}`. Gunakan ID numerik. Untuk melepas, kirim `action:"unbind"` dan hilangkan `profile`. Perlu `engineering.edit`. Respons `{id}` adalah ID rute. Muat ulang detail untuk membaca versi draf berikutnya. |
| Pilih namespace serial | `GET /engineering/serial-namespaces` | Array `{namespace,family,profile,revision}` untuk penghitung dengan kapasitas tersisa dan profil terverifikasi yang sudah dirilis. |
| Sediakan seri barcode | `POST /engineering/identity-series` | `{code,model_revision_id,serial_namespace,barcode_prefix,digits,first_base,last_base}`. Kedua batas berupa string digit inklusif. Perlu `engineering.create`, model rilis dan keluarga serial yang cocok. Respons `{code,model_revision_id}`. |

Pada detail langkah draf, `binding_active` menunjukkan status pemasangan. `active` juga mempertimbangkan station aktif dan profil Released. Kegagalan versi, pasangan yang tidak kompatibel, atau rentang barcode bertumpang tindih menghasilkan HTTP 409. Seri baru memakai penghitung serial yang sudah tersedia. Nomor baru dialokasikan saat WO dibuat. Untuk seri lama yang batas awalnya tidak tercatat, pemeriksaan tumpang tindih melindungi rentang dari nol hingga batas akhir.

Pada `steps[].stations[]` respons `GET /engineering/routes/{id}`, draf memuat `station_active` dan `profile_status` dari katalog saat dibaca. Untuk tinjauan rilis, setiap langkah wajib perlu setidaknya satu binding dengan `active: true`. Periksa juga `release_blocker` pada semua binding di langkah yang diaktifkan. Nilai `STEP_OPERATION_PROFILE_NOT_RELEASED` menunjukkan profil Draft atau Retired yang masih terpasang. Profil itu memblokir rilis meski ada alternatif yang layak. Station nonaktif dengan profil Released memiliki `active: false` dan `release_blocker: null`. Jika penilaian berubah setelah tinjauan, POST dapat menghasilkan 409. Baca ulang detail dan tampilkan hasil terbaru. Snapshot historis dapat mendahului penambahan ketiga properti ini.

Alokasi terakhir tetap berlaku hingga 30 digit. Setelah batas inklusif tercapai, WO berikutnya menerima HTTP 409 dengan `BARCODE_RANGE_EXHAUSTED` untuk seri barcode atau `SERIAL_RANGE_EXHAUSTED` untuk namespace serial. Kedua penghitung menyimpan `last_base + 1` sebagai penanda habis. Pengiriman ulang WO sukses dengan payload dan `Idempotency-Key` yang sama mengembalikan hasil semula.

Sejak migrasi 0029, setiap namespace memiliki rentang keluaran serial tersendiri. Beberapa seri barcode boleh berbagi satu namespace dan mengambil serial dari penghitung yang sama. Untuk impor penghitung, `first_base` adalah batas awal inklusif. Jika kolom itu dihilangkan, PostgreSQL memakai `next_base`. Pada upgrade, batas awal diperoleh dari alokasi paling awal yang tercatat untuk namespace dan profil tersebut, atau dari penghitung jika belum ada alokasi.

Pada INSERT, COPY, dan perubahan konfigurasi, PostgreSQL memeriksa hasil pemformatan serial, termasuk nol depan, lebar, dan digit pemeriksa STS. Lihat `production.serial_namespace_conflicts` untuk pasangan lama yang perlu dikoreksi. Kedua namespace disembunyikan dari pilihan seri dan WO selama konflik. Permintaan baru untuk membuat seri atau mengalokasikan WO dari pasangan itu menerima HTTP 409 dengan `{"error":"SERIAL_NAMESPACE_RANGE_CONFLICT"}`. Jika reservasi historis telah memakai serial di luar rentang konfigurasi yang diketahui, WO menerima HTTP 409 dengan `{"error":"SERIAL_OUTPUT_ALREADY_RESERVED"}`. Kedua penolakan membatalkan transaksi dan tidak membuat receipt idempotensi; pengiriman ulang key yang sama pada state yang sama mengembalikan 409 yang sama. Koreksi rentang harus tetap mencakup semua alokasi terdahulu.

## Identitas Model Produk

Migrasi `0027_product_model_master.sql` dan binari runtime dari sumber yang sama menambahkan identitas produk per revisi. Jalankan `mes-core migrate` sebelum memakai binari baru. Migrasi menambahkan katalog kategori tanpa mengisi ulang model historis.

`GET /api/v1/engineering/product-categories` mengembalikan array `{code,name}` menurut kode aktif. Sumbernya `HX.BASE_CODEMX`, grup PIMS `2100`, dengan sembilan kode dari `210001` sampai `210009` dan label Inggris dari arsip. `family` tetap menentukan atribut teknis MES. Instalasi yang mengatur izin per tabel perlu memberi role pembaca dan penulis API akses `SELECT` pada `engineering.product_categories`.

`POST /api/v1/engineering/meters` memakai UUID `Idempotency-Key` dan mengembalikan `200 {"id":…}` berisi ID revisi. Selain spesifikasi teknis dan keluarga, kirim properti berikut di tingkat atas.

| Properti POST | Properti GET | Aturan |
| --- | --- | --- |
| `code` | `code` | Kode baru maksimal 50 karakter sesuai format identitas MES. Server dapat menghasilkan kode saat tambah. Saat edit, kirim kode asal. |
| `model` | `name` | Nama lokal wajib, maksimal 500 karakter. Perubahan nama berlaku pada revisi yang disimpan. |
| `english_name` | `english_name` | Wajib pada model baru, maksimal 500 karakter. `""` menghapus nama Inggris saat edit. |
| `category_code` | `category_code` | Saat tambah atau mengganti, pilih kode aktif dari `product-categories`. |
| `pcb` | `pcb` | Teks wajib pada model baru, maksimal 200 karakter. Server menyimpan ejaan persis, termasuk `"0002"`. |

Saat edit, kirim `base` dan `previous` berisi objek `spec` lengkap dari GET terakhir. Menghilangkan `english_name`, `category_code`, atau `pcb` mempertahankan nilai sumber, termasuk ketiadaan nilai pada revisi lama. GET mengembalikan `null` untuk nilai yang belum tersedia. Kategori dan PCB yang sudah terisi harus tetap valid saat diganti. Edit model Released membuat revisi Draft turunan. WO dan barcode lama tetap membaca identitas dari revisi asal.

`GET /api/v1/engineering/meters/{id}`, `/engineering/meter-types/{code}`, dan `/engineering/meter-specification` mengembalikan keempat properti nama lokal, nama Inggris, kategori dan PCB di tingkat atas. Pada `GET /api/v1/registers/order-options`, indeks `cells[8..11]` berisi `name`, `english_name`, `category_code`, dan `pcb`. Pemilih WO memakai ID revisi di `cells[3]` sebagai `model_revision_id`.

## Daftar pilihan Model Produk

`GET /api/v1/engineering/choice-lists` mengembalikan array daftar aktif. Setiap entri memuat `id`, `name`, `version`, dan `items` berupa array string berurutan. ID stabil saat nama berubah.

`POST` ke path yang sama memakai header UUID `Idempotency-Key` dan mengembalikan `{"id":"…"}`. Tabel berikut menunjukkan isi JSON selain `action`.

| Action | Properti | Izin |
| --- | --- | --- |
| `create` | `name`, `items`, opsional `id` | `engineering.create` |
| `rename` | `id`, `version`, `name` | `engineering.edit` |
| `add_item`, `remove_item` | `id`, `version`, `value` | `engineering.edit` |
| `archive` | `id`, `version` | `engineering.delete` |

Gunakan `field.choice_list_id` pada aksi `field` di `engineering/product-master` untuk memilih sumber atribut teks atau pilihan yang mendukung konfigurasi. Nilai `null` melepas tautan. Klien lama yang menghilangkan properti itu mempertahankan tautan yang ada. Kolom dengan `allowed` tetap menggunakan aturan domain. Model menyimpan nilai string persis. Nilai lama yang sudah dikeluarkan dari daftar boleh dipertahankan ketika revisi asal diedit. Revisi terbit menyimpan nilai historisnya.

Server menolak input tidak valid dengan 422, tulis tanpa izin dengan 403, dan referensi daftar yang tidak aktif dengan 404 `CHOICE_LIST_NOT_FOUND`. Versi usang, nilai duplikat, atau arsip daftar yang masih dirujuk atribut aktif menghasilkan 409 dengan `PRODUCT_MASTER_CHANGED`, `DUPLICATE_CHOICE_ITEM`, atau `CHOICE_LIST_IN_USE`.

## Membaca hasil

| Endpoint GET | Isi |
| --- | --- |
| `/engineering/processes` | Katalog proses. Alias awal `/processes` tetap tersedia. Filter `group` dan cari kode atau nama lewat `q`. |
| `/planning/work-orders/{id}/units` | Barcode dan serial yang dialokasikan. Gabungkan pencarian `q` dengan filter `barcode` dan `serial`. |
| `/planning/material-requests/{id}` | Identitas WO, target harian, status, referensi pengeluaran dan referensi penerimaan. |
| `/planning/material-requests/{id}/lines` | Material, satuan dan kuantitas pada saat MR dibuat. |
| `/warehouse/stock-lots` | Lokasi, stok fisik, jumlah dicadangkan dan stok tersedia per lot. |
| `/warehouse/material-issues/{id}/lines` | Lot, material, jumlah keluar dan jumlah terima. Nilai terima kosong sampai konfirmasi produksi. |

Endpoint daftar menerima `page` mulai dari 1 dan `page_size` dengan default 25 serta batas 100. Respons memuat `items`, `page`, `page_size` dan `total`. Daftar material menerima `q` dan filter kode tepat `material`. Kombinasi pencarian dan filter berlaku pada data sebelum pagination.

## Draf Function Plan pada revisi rute

Mulai migrasi 0020, gunakan ID rute, ID langkah, dan `edit_version` dari `GET /api/v1/engineering/routes/{id}`. Kirim dokumen editor lengkap ke `POST /api/v1/engineering/routes/edit` dengan UUID `Idempotency-Key` dan izin `engineering.edit`.

```json
{"action":"function_plan","route":41,"step":93,"version":2,"plan":{"id":"plan-qa","name":"Synthetic FCT","english":"","protocol":"370001","commands":[{"id":"101","values":{"CMDGROUP":"0","Execution Order":"0","Command ID":"QA","Execution Way":"Check","Write Data":"fixture-ok","Wait Time":"0025"}}],"points":[],"frames":[]}}
```

Respons sukses memuat `id`, `step`, `recipe_id`, dan `edit_version` baru. GET ulang mengembalikan ketiga koleksi dan metadata di `steps[].recipe.parameters.function_plan`. ID baris unik dalam masing-masing koleksi. Teks Wait Time sumber disimpan persis dan satuannya tetap kosong. Server menyusun posisi MES dari `CMDGROUP`, lalu `GROUPINDEX` (alias `Execution Order` hanya bila `GROUPINDEX` kosong), lalu `row_id`/`rid` numerik dan C-order; nilai kosong berada setelah nilai eksplisit. `source_id` menjadi authority untuk pencocokan metadata/runtime lama, bukan untuk posisi; bila tidak ada, provenance fallback ke `row_id`. `source_item_id` hanya provenance item dan tidak ikut menentukan urutan. Kode command boleh berulang. Mode authoring mencakup Run, Check, Write, dan Read. Field tersebut adalah data konfigurasi yang disimpan; dukungan adapter dan eksekusinya diverifikasi oleh desktop, bukan acceptance web.

Untuk menyalin isi plan, kirim metadata plan tujuan dan ketiga array sumber (`commands`, `points`, `frames`) dalam satu aksi `function_plan` dengan versi rute tujuan. Pertahankan setiap `id` baris dan objek `values`. Untuk command, `values.CMDGROUP`, `values["Execution Order"]`, dan `id` mewakili CMDGROUP, GROUPINDEX, dan ID sumber.

CLI sintetis `simulate-plan`, adapter, `events[].observed`, replay, dan evaluasi PASS/NG adalah pemeriksaan desktop/simulator di luar acceptance web. Kontrak web hanya memastikan `parameters.execution_profile`, command, protocol, metadata, dan revisi tersimpan serta terbaca sesuai snapshot. Status replay atau hasil alat tidak boleh dipakai sebagai bukti lulus MES web.

Sejak 0024, finalisasi PASS untuk langkah wajib tanpa resep ditolak dengan `REQUIRED_STEP_RECIPE_MISSING`. Sejak 0030, admission baru dan pemeriksaan kelengkapan rute mengabaikan PASS tanpa resep yang tercatat untuk langkah wajib sebelum 0024. Riwayat run, unit yang sudah selesai, dan keluaran produksi tetap dapat dibaca sebagaimana tercatat. Pengulangan finalisasi dengan hasil dan hash yang sama mengembalikan keputusan awal.

Setiap simpan membuat revisi resep draf untuk langkah tujuan. Konflik versi atau rute yang sudah dirilis menghasilkan 409 `ROUTE_VERSION_CONFLICT`. Plan tidak valid menghasilkan 422 `INVALID_FUNCTION_PLAN`. Rilis tetap memakai aksi `release` dan izin `engineering.release`.

`legacy_provenance.source_structure=command_only` beserta jumlah baris sumber membedakan plan tanpa item. Kriteria MES yang telah dikonfigurasi ikut disalin. Jika belum ada item MES, penanda opsional `MES-SOURCE-MARKER` mencatat provenance; run tersebut tidak dapat memperoleh PASS sampai ada kriteria wajib yang sah. Titik dan frame editor disimpan sebagai data sumber dan tidak dikonversi otomatis menjadi aturan evaluasi. Control 2 memerlukan otorisasi tersendiri dan masukannya ditolak selama kebijakan pemberian izin belum tersedia.
