# Daftar pasangan barcode/serial WO

`GET /api/v1/planning/work-orders/{uuid}/units` tersedia di mes-core dan mes-api dengan koneksi Planning. Contoh: `?q=DEMO&usage_status=needs_verification&page=1&page_size=25`. `q` mencari bagian dari barcode atau serial, tanpa membedakan huruf besar/kecil. Filter `barcode`, `serial`, dan `usage_status` digabung dengan AND sebelum penghitungan total dan pemilihan halaman. Hilangkan `usage_status` untuk semua status. Halaman dimulai dari 1; `page_size` 1–100. WO tidak ditemukan: 404; filter tidak dikenal/nilai tidak sah: 400. Halaman di luar hasil mengembalikan 200 dengan daftar kosong dan total sebenarnya.

Contoh sintetis respons untuk satu hasil:

```json
{"items":[{"unit_id":"00000000-0000-4000-8000-000000000001","barcode":"QA-A01","serial":"00001234","unit_status":"Created","usage_status":"unconfirmed","usage_basis":"planning_allocation"}],"page":1,"page_size":25,"total":1}
```

| usage_status | Label | usage_basis (dasar keputusan) |
|---|---|---|
| `unconfirmed` | Belum ada konfirmasi station | `planning_allocation`: pasangan pada unit cocok dengan reservasi Bound serta event Registered dan BoundSerial untuk WO tersebut. |
| `needs_verification` | Perlu verifikasi | `incomplete_history`: data pengikatan belum lengkap atau riwayat ambigu; `production_history`: status produksi, run, cek barcode atau reservasi offline; `rework_cycle`: unit menjalani siklus ulang. |
| `blocked` | Diblokir | `wo_inactive`: WO batal/ditutup/selesai; `unit_disposition`: lihat `unit_status` (Scrapped/Suspended/AwaitingRepair); `serial_void`: reservasi dibatalkan; `open_defect`: cacat masih terbuka, dalam perbaikan atau verifikasi. |

`serial` dapat null untuk data lama. Gunakan `unit_id` sebagai identitas baris. Unit yang menjalani rework tetap memiliki pasangan semula dan dihitung sekali. `usage_basis` menjelaskan status administratif pada saat GET, bukan bukti kecocokan fisik. Tidak ditemukan rekaman station yang mengesahkan pembacaan serial fisik bersama barcode pada unit yang sama. Tidak ada status tersedia atau terkonfirmasi, aksi pindah nomor, atau aksi rebind.

## Uji ulang

Dari root MES (Windows, PostgreSQL 18):

```powershell
$bin='C:/Users/hexing-9/OpenBot/Shared/mes-wo-units-10f45444'
python tests/e2e/wo-unit-usage.py $bin 'C:/Program Files/PostgreSQL/18/bin' "$env:TEMP/qa-wo-unit-usage.json"
```

Runner menyiapkan dua WO sintetis di cluster baru, mengaktifkan mode baca-saja PostgreSQL, lalu menguji kedua biner lewat HTTP. Tidak ada perubahan skema. Build: `cargo build --locked --offline --bin mes-core --bin mes-api` dari `services/runtime`.
