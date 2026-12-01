# Revisi 0060: 18 menu yang sebelumnya khusus draf

Satu rute mempunyai transaksi yang bisa dipakai: **Planning → Konfigurasi Atribut WO**. Tujuh belas lainnya tetap khusus draf. Kini ada adapter pada 49 dari 66 rute katalog; kesiapan setiap site diperiksa terpisah. Ini bukan perbaikan temuan deduplikasi lintas aturan, riwayat pesan saat konfigurasi diganti, atau kesiapan sumber Engineering.

## Kontrak FE

`GET /api/v1/access/sites/{site}/notification-rules/catalog` menambahkan `menus[].gap_code: string|null`. `POST .../preview` mengembalikan `gap_code` yang sama untuk pilihan menu dan site. ID di tabel berikut konstan; gunakan sebagai kunci penerjemahan pada waktu render, jangan cocokkan teks `gap`. Jika kode tak dikenal tampilkan alasan umum terjemahan lokal. Tetap perlakukan nama aturan dan alasan yang diketik pengguna sebagai data bebas. `gap` dipertahankan untuk klien lama. Perubahan hanya aditif.

Untuk sumber `wo_attribute.field_count`, menu `planning/work-order-attributes`, objek `wo-attribute-catalog`, jenis `threshold`, satuan `field` (jumlah definisi, bilangan cacah); penerima `pic` atau `assigned_role`. Tanpa penugasan katalog-site yang berlaku, `ready:false`, `gap_code:"WO_ATTRIBUTE_SITE_UNVERIFIED"`; draf dapat disimpan, aktivasi ditolak 422 `SOURCE_SCOPE_REQUIRED`. Dengan penugasan aktif, `ready:true`, `gap_code:null`; pratinjau yang tidak cocok mengembalikan `matches:[]`. Draf tanpa adapter tetap ditolak 422 saat akan diaktifkan. Jangan menyamakan keberadaan `sources[]` dengan kesiapan. Alamat simpan, izin `routing.manage`, versi, kunci pengulangan, dan bentuk item inbox tidak berubah. Contoh konfigurasi latihan (ambang bukan default bisnis):

```json
{"menu":"planning/work-order-attributes","name":"Latihan jumlah atribut","state":"active","source":"wo_attribute.field_count","unit":"field","operator":"gt","value":11,"recipient":"pic","priority":"normal"}
```

**Asal dan izin:** layar `WorkOrderAttributesManager` menampilkan panjang `fields` dari `GET /planning/work-order-attributes`. `POST` ke path yang sama menjalankan `planning.configure_work_order_attributes` (0036) dengan hak edit/hapus yang sudah ada. Jumlah berasal dari `jsonb_array_length(fields)` pada katalog tersebut, bukan dari jumlah WO atau jumlah nilai atribut yang diisi operator. Katalog ini global. `portal.wo_attribute_scope(site_id,singleton,evidence_ref,valid_until)` merupakan penugasan **baca angka katalog** untuk site oleh admin DB tepercaya, berdasarkan dokumen pemilik data. Bukan klaim bahwa definisi katalog dimiliki atau diubah secara independen oleh tiap site. Tidak ada penugasan, akun penerima, atau grant otomatis pada migrasi. Admin terpisah memberi `notification.wo_attribute.read` melalui role scope site penuh untuk penerima sah; hanya jumlah, bukan isi atribut, dikirim. Pengelola aturan tanpa hak ini tidak dapat melihat sampel objek di pratinjau. Kedaluwarsa atau pencabutan akses menutup observasi. Update `fields` dievaluasi di server dalam transaksi yang sama; pengulangan yang sah atau pengeditan label tanpa melewati ambang tidak mengirim lagi. Inbox detail tetap dapat dibaca berdasarkan ID pesan tanpa WO selama izin masih berlaku.

## Matriks sebelum → sesudah

Semua baris sebelumnya `DRAFT_ONLY`. Kolom *Syarat* merinci alasan penolakan ketika tidak siap. Dua halaman platform menautkan matriks akun umum; itu tidak membuktikan penugasan platform.

| Rute | Sesudah | `gap_code` jika belum siap | Sumber yang diperiksa dan syarat aktivasi |
|---|---|---|---|
| `planning/work-order-attributes` | Aktif jika terikat | `WO_ATTRIBUTE_SITE_UNVERIFIED` | Transaksi dan jumlah definisi pada 0036; perlu bukti katalog berlaku untuk site, belum kedaluwarsa, dan penerima berhak. |
| `warehouse/raw-material/receipts` | Draf | `RAW_IQC_DEMO_ONLY` | Register `incoming` membaca `demo_logistics.incoming_lots`; `mes_raw_receipt` milik simulator. Perlu penerimaan dan disposisi IQC resmi yang menautkan lot, kuantitas, satuan dan site. |
| `warehouse/raw-material/replacements` | Draf | `RAW_REPLACEMENT_LEDGER_MISSING` | Skenario `WarehouseExample`, bukan penggantian meter. Perlu keputusan ganti material, pasangan lot dan WO/lini/site. |
| `warehouse/raw-material/suppliers` | Draf | `SUPPLIER_SITE_REGISTER_MISSING` | `mes_raw_supplier` simulator tanpa site; perlu master pemasok operasional, status, referensi material dan cakupan pembaca. |
| `warehouse/finished-goods/packing-lists` | Draf | `PACKING_LIST_DEMO_ONLY` | `warehouse.packing_links` adalah relasi unit–kemasan; daftar bernomor, item daftar dan persetujuan masih `demo_logistics`. Perlu dokumen packing list resmi per site. |
| `warehouse/finished-goods/deliveries` | Draf | `DELIVERY_PROOF_DEMO_ONLY` | Surat jalan dan bukti terima berasal dari `demo_logistics.deliveries`; perlu status pengiriman resmi terkait packing list/site. |
| `warehouse/finished-goods/spklu` | Draf | `SPKLU_RECEIPT_UNCONNECTED` | Register SPKLU portal operasional belum tersedia. Perlu identitas SPKLU resmi terkait unit/WO/packing list dan izin site. |
| `warehouse/layout/raw-material` | Draf | `RAW_BIN_CAPACITY_MISSING` | `stock_lots.location` adalah teks bebas, bukan denah. Perlu bin dan zonanya, kepemilikan site, kapasitas dan satuan yang ditampilkan. |
| `warehouse/layout/finished-goods` | Draf | `FG_BIN_CAPACITY_MISSING` | ID box/pallet pada `packing_links` bukan penempatan fisik. Perlu lokasi dan status penempatan resmi per site. |
| `production/execution/line-stock` | Draf | `LINE_LOT_BALANCE_MISSING` | Material issue/receipt mencatat serah terima, bukan saldo setelah pemakaian dan retur. Perlu pembukuan saldo per lot/lini, unit ukur dan batas kesegaran. |
| `production/material-line/loss` | Draf | `LINE_LOSS_LEDGER_MISSING` | Selisih penerimaan tidak membuktikan material hilang. Perlu transaksi kehilangan yang disahkan, material, kuantitas/satuan, lini dan WO. |
| `quality/inspection/oqc` | Draf | `OQC_APPROVAL_DEMO_ONLY` | Hasil OQC di register `packing` masih contoh. Perlu inspeksi keluar resmi yang mengacu pada daftar/lot, site dan pemeriksa sah. |
| `quality/inspection/ust-jimatek` | Draf | `UST_RESULT_UNCONNECTED` | Revisi model Jimatek tidak menyatakan hasil UST. Perlu hasil uji UST resmi terkait unit dan site. |
| `quality/inspection/pims` | Draf | `PIMS_ARCHIVE_UNCONNECTED` | `PimsArchive` memuat contoh; `migration_batches` dan crosswalk hanya bukti migrasi, bukan arsip hasil uji unit/batch di halaman. Perlu asal hasil, identitas dan scope sah. |
| `quality/reports/ppm` | Draf | `PPM_POPULATION_UNDEFINED` | Simulator menghitung dari `yieldSamples`; belum ada populasi operasional untuk final PASS, aturan retest, penyebut dan periode laporan yang disepakati. |
| `accounts/desktop/operators` | Draf | `DESKTOP_ASSIGNMENT_UNCONNECTED` | Role per station dan penugasan station-agent tidak mengidentifikasi akun Desktop. Perlu penugasan operator-platform dengan masa berlaku, site dan audit akses. |
| `accounts/android/access` | Draf | `ANDROID_ASSIGNMENT_UNCONNECTED` | Hak site Web tidak membuktikan akses Android. Perlu penugasan Android resmi dari penyedia identitas dan audit site. |
| `planning/work-orders/contoh` | Draf | `PLANNING_SIMULATOR_ONLY` | Rute contoh; tombol/navigasi simulator bukan transaksi. Gunakan halaman Planning operasional untuk aturan aktif. |

## Cara QA mengulang

```powershell
$s='C:/Users/hexing-9/OpenBot/Shared'
$p="$s/mes-rule-sources-ee838358"
node tests/e2e/notification-catalog.mjs
python tests/e2e/notification-draft-sources.py "$s/mes-planning-scope-2e16064e/mes-core.exe" $p 'C:/Program Files/PostgreSQL/18/bin' "$env:TEMP/qa-draft-sources-$([guid]::NewGuid()).json"
```

Runner membuat cluster PostgreSQL privat, membaca katalog 0059, meng-upgrade ke 0060 tanpa mengubah 59 checksum sebelumnya, dan memakai aktor sintetis. Tidak ada browser yang dijalankan. Bukti JSON memuat 18 hasil baca/simpan draf, kode alasan dari katalog dan pratinjau, penolakan aktivasi, versi dan kunci transaksi resmi, dua ID pesan untuk dua lintasan ambang yang dipisahkan oleh pemulihan, serta nol item di site lain. Belum ada uji independen atau uji tampilan terjemahan rilis ini.
