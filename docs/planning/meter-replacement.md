# Penggantian meter rusak, kontrak 0056

Basis URL: `/api/v1/planning/work-orders/{wo_uuid}/replacements`. Semua POST memerlukan JSON dan `Idempotency-Key` UUID non-nil. Identitas pemohon/pemberi keputusan diambil dari aktor server, bukan dari payload. Pada runtime lokal dengan satu `MES_LOCAL_ACTOR` per proses, uji dua aktor dengan dua proses loopback pada DB privat yang sama. Jangan mengganti identitas lewat header browser.

| Aksi | Metode dan path relatif | Body / hasil |
|---|---|---|
| Daftar satu WO | `GET /` (gunakan basis URL tanpa slash terakhir) | `{items:[...],total}`; terbaru dahulu |
| Detail | `GET /{id}` | Satu objek permohonan |
| Ajukan | `POST` ke basis URL | `{"source_unit_id":"<uuid unit>","reason":"Casing pecah"}`; izin global `planning.create` |
| Putuskan | `POST /{id}/decision` | `{"decision":"approve","version":0,"reason":"Disposisi diperiksa"}` atau `decision:"reject"`; izin global `planning.release`, aktor harus berbeda dari pemohon |

Sukses 200 mengembalikan objek yang sama bentuknya dengan detail: `id`, `order_id`, `status`, `version`, `source_unit_id`, `source_barcode`, `source_serial`, `source_status`, `scrap_event_id`, `scrap_approval_id`, `scrap_reason`, `scrapped_at`, `reason`, `requested_by`, `requested_at`, `decision_reason`, `decided_by`, `decided_at`, `new_unit_id`, `new_barcode`, `new_serial`. Nomor berupa **string**; pertahankan nol depan. Contoh respons lengkap sintetis ada dalam `evidence.json` (`approved`, `rejected`).

`Pending` versi 0 belum menerbitkan nomor. `Approved` versi 1 mempunyai tepat satu pasangan baru. `Rejected` versi 1 menyimpan keputusan tetapi ketiga field `new_*` tetap null. Permohonan ditolak tetap muncul di riwayat; permohonan baru dapat diajukan setelah penolakan. Tidak boleh ada permohonan Pending atau Approved kedua untuk unit asal. Permohonan lain tidak boleh mengambil nomor lama.

Pengajuan dan persetujuan memerlukan WO `Released`/`InProduction`, unit `Scrapped`, serta event resmi `Scrap` pada unit dan WO itu yang terhubung ke approval `Scrap` berstatus `Consumed`. Pengajuan tidak mengubah disposisi. Unit baru bermodel/rute sama, berstatus `Created`. Perbarui daftar setelah keputusan. `GET .../units?q=...` mengembalikan `replacements:[]` atau daftar relasi per unit: `id,status,source_unit_id,source_barcode,source_serial,new_unit_id,new_barcode,new_serial`. ID di situ dapat dibuka melalui GET detail. Daftar unit bisa lebih panjang dari target karena unit rusak tetap terlacak; jangan hitung unit atau pengajuan sebagai hasil PASS.

Error: 400 untuk kunci hilang/tidak valid, 422 untuk payload/alasan/keputusan tidak valid, 403 untuk izin atau `REPLACEMENT_SELF_DECISION`, 404 bila unit/permohonan bukan milik WO. Konflik 409 dapat berarti `RECORD_CHANGED`, `WO_NOT_ACTIVE`, `APPROVED_SCRAP_REQUIRED`, `REPLACEMENT_ALREADY_REQUESTED`, atau `BARCODE_RANGE_EXHAUSTED`/`SERIAL_RANGE_EXHAUSTED`. Setelah konflik baca ulang, jangan mengirim ulang keputusan secara otomatis. Untuk respons jaringan yang hilang, gunakan kunci dan payload yang identik pada aktor yang sama.

### Baca ulang pengajuan setelah balasan hilang

Simpan UUID aktor, WO, `Idempotency-Key` dan body asli ketika mengirim. Untuk Baca ulang, gunakan `GET /api/v1/planning/work-orders/{wo}/replacements/by-submission/{key}`. `key` adalah UUID non-nil dari POST pengajuan asli. Respons 200 adalah **objek detail saat ini** untuk ID yang tercatat pada tanda terima pengajuan itu, termasuk jika statusnya sekarang `Rejected`. Respons tidak disimpan dalam cache. `403` berarti aktor tidak aktif/tidak mempunyai `planning.create`; `404` berarti tidak ada bukti pengajuan milik aktor sesi dengan kunci tersebut di WO ini (termasuk perintah lain atau transaksi belum tersimpan); UUID tidak valid mendapat `400`.

Jika bukti belum didapat, pertahankan **Hasil belum diketahui**. Jangan menebak dari daftar WO atau mengirim POST saat Baca ulang. Pengiriman ulang hanya lewat aksi pengguna setelah memastikan aktor sama, menggunakan kunci, URL dan isi asli. Balasan replay POST menunjukkan hasil *awal*; untuk menampilkan status terkini gunakan GET di atas.

Uji A/B (aktor, WO, unit, dan alasan sama) dari root MES:

```powershell
$p='C:/Users/hexing-9/OpenBot/Shared/mes-replacement-recovery-bfd1af09'
python tests/e2e/meter-replacement.py $p 'C:/Program Files/PostgreSQL/18/bin' "$env:TEMP/qa-request-recovery.json" --recovery
```

## Uji ulang dari root MES

```powershell
$p='C:/Users/hexing-9/OpenBot/Shared/mes-replacement-7bd67159'
$pg='C:/Program Files/PostgreSQL/18/bin'
python tests/e2e/meter-replacement.py $p $pg "$env:TEMP/qa-replacement.json"
python tests/e2e/wo-unit-usage.py $p $pg "$env:TEMP/qa-trace-0056.json"
```

Runner membuat cluster PostgreSQL 18 privat dan fixture sintetis; menutup proses dan membersihkan cluster setelah uji. Build Windows: `cargo build --locked --offline --bin mes-core --bin mes-api` dari `services/runtime`. Migrasi baru: `0056_meter_replacements.sql`, sesudah 0055. Bukti ini mencakup HTTP dan database; klik konfirmasi di portal diuji terpisah dengan build FE.
