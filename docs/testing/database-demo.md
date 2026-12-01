# Mencoba database demo MES

Dump PostgreSQL 18 ini berisi 3 WO, 98 meter, 6 MR dan 8 lot raw material. Skenario WO-DEMO-E2E mengikuti satu pesanan dari Planning, incoming dan IQC hingga bukti terima pelanggan. Semua identitas, spesifikasi, hasil dan kuantitas adalah data sintetis. [Unduh dump SQL](../../dist/database/mes-demo.sql)

## Pulihkan dari PowerShell

Untuk portal uji lokal, jalankan `./scripts/Start-Web.ps1 -DemoDatabase` dari folder proyek. Skrip membuat cluster PostgreSQL 18 yang hanya mendengarkan di `127.0.0.1:47141`. Restore hanya berjalan pada database kosong. Data baru bertahan setelah proses berhenti. Buka [dashboard di port standar](http://127.0.0.1:47131/#beranda). Untuk instalasi PostgreSQL yang dikelola sendiri, ikuti langkah manual berikut.

Jalankan dari folder proyek MES. Contoh ini memakai PostgreSQL lokal di port 5432 dan pengguna `postgres`. Ganti nama database jika `mes_demo` sudah dipakai. Perintah berhenti bila gagal membuat database baru.

```powershell
$pg = Join-Path $env:ProgramFiles 'PostgreSQL/18/bin'
$db = 'mes_demo'
$pgArgs = @('-h', '127.0.0.1', '-p', '5432', '-U', 'postgres')
& "$pg/createdb.exe" @pgArgs -T template0 $db
if ($LASTEXITCODE -ne 0) { throw 'Pembuatan database baru gagal. Periksa nama dan koneksi.' }
& "$pg/psql.exe" @pgArgs -X -d $db -v ON_ERROR_STOP=1 --single-transaction -f './dist/database/mes-demo.sql'
if ($LASTEXITCODE -ne 0) { throw 'Restore gagal. Lihat pesan PostgreSQL di atas.' }
& "$pg/psql.exe" @pgArgs -X -d $db -c 'SELECT count(*) AS unit, count(DISTINCT primary_barcode) AS barcode_unik, count(DISTINCT bound_serial) AS serial_unik FROM production.units'
```

Ketiga hasil hitung harus bernilai **98**. Melalui pgAdmin, buka database baru di Query Tool sesudah restore untuk menjalankan kueri SELECT.

## Telusuri satu WO sampai Delivery

WO-DEMO-E2E memakai 6 PCB, 6 casing dan 12 segel dari MR-DEMO-E2E. Tiap meter melewati pemeriksaan fungsi, pengukuran error energi, verifikasi serial laser dan inspeksi visual. Tiga packing list masing-masing mengikat dua serial ke box, pallet, OQC, referensi UST dan lokasi penerimaan FG.

| Barcode | Status logistik | Dokumen pembeda |
| --- | --- | --- |
| DEMO-E2E-0001 dan DEMO-E2E-0002 | Diterima pelanggan | SJ-DEMO-E2E-1 dan POD-DEMO-1 |
| DEMO-E2E-0003 dan DEMO-E2E-0004 | Dalam perjalanan | SJ-DEMO-E2E-2, menunggu bukti terima |
| DEMO-E2E-0005 dan DEMO-E2E-0006 | Tersedia di gudang FG | FGIN-DEMO-3, lokasi FG-A03 |

Mulai dengan barcode **DEMO-E2E-0002**, serial **03040000618**. Unit ini gagal pada pengujian komunikasi pertama, menjalani perbaikan dan retest, lalu diterima pelanggan.

```sql
SELECT barcode, serial, mr, packing_no, box, pallet, oqc_result,
       current_fg_location, delivery_no, pod_no, stage
FROM demo_logistics.unit_trace
WHERE wo = 'WO-DEMO-E2E'
ORDER BY barcode;
```

Riwayat station, hasil ukur, perbaikan, barcode dan packing link memakai tabel modul inti. Skema khusus fixture `demo_logistics` menghubungkannya dengan contoh dokumen incoming/IQC, pemakaian per unit, OQC, penerimaan FG, surat jalan dan bukti terima. Skenario ini memakai bench simulasi. Referensi UST dan aturan PLC pabrik tetap memerlukan konfigurasi pilot.

## Data yang bisa dicoba

| WO | Model | Jumlah | Contoh barcode | Serial pasangannya |
| --- | --- | ---: | --- | --- |
| WO-DEMO-1P | 1 fasa, STS | 60 | DEMO-1P-00001 | 03040000006 |
| WO-DEMO-3P | 3 fasa, non-STS | 32 | DEMO-3P-00001 | 00420001 |
| WO-DEMO-E2E | 1 fasa, STS | 6 | DEMO-E2E-0001 | 03040000600 |

Setiap meter memakai satu PCB, satu casing dan dua segel pada BOM contoh. PCB dan casing berbeda per model. Segel dipakai bersama. Tiga lot berkode E2E mencatat pasokan untuk WO-DEMO-E2E.

| MR | WO | Target meter | Status | Skenario uji |
| --- | --- | ---: | --- | --- |
| MR-DEMO-01 | WO-DEMO-1P | 10 | Received | Cocokkan kuantitas keluar dengan kuantitas terima. |
| MR-DEMO-02 | WO-DEMO-1P | 8 | Variance | Gudang mengeluarkan 8 PCB. Produksi menerima 7. |
| MR-DEMO-03 | WO-DEMO-1P | 12 | Issued | Konfirmasi penerimaan 12 PCB, 12 casing dan 24 segel. |
| MR-DEMO-04 | WO-DEMO-1P | 6 | Requested | Tinjau kebutuhan BOM dan setujui MR. |
| MR-DEMO-05 | WO-DEMO-3P | 10 | Approved | Pilih lot dan buat pengeluaran gudang. |
| MR-DEMO-E2E | WO-DEMO-E2E | 6 | Received | Telusuri pemakaian tiap material sampai barcode yang dikirim. |

## Dashboard dari PostgreSQL

Pilih 24 November 2026 dan semua shift. Output menunjukkan **6**, target harian **16**, FPY **83,3%** dan NG terbuka **0**. Target mencakup MR untuk 10 meter pada WO-DEMO-1P dan 6 pada WO-DEMO-E2E. Lima dari enam unit lulus pada keputusan uji produksi pertamanya. Grafik dan tabel menunjukkan perincian per WO.

Dump ini menyertakan migrasi 0006. Untuk database demo yang sudah dipulihkan dari dump lama, jalankan `mes-core migrate` memakai build terbaru terhadap database yang sama. Migrasi mencatat penyelesaian pertama dari riwayat yang sudah ada. Setelah koneksi `MES_CORE_DATABASE_URL` diisi, dashboard membaca PostgreSQL saat portal dijalankan dengan `Start-Web.ps1`. Opsi `-DemoTrace` juga mengaktifkan penelusuran barcode.

## Sambungkan portal atau API ke hasil restore

Jalankan dari folder proyek. Contoh ini meminta kredensial PostgreSQL pemilik database hasil restore. Windows menyembunyikan kata sandi saat diketik.

```powershell
$db = 'mes_demo'
$credential = Get-Credential -UserName 'postgres' -Message 'Koneksi PostgreSQL lokal untuk demo MES'
$dbUser = [Uri]::EscapeDataString($credential.UserName)
$dbPass = [Uri]::EscapeDataString($credential.GetNetworkCredential().Password)
$env:MES_CORE_DATABASE_URL = "postgresql://${dbUser}:${dbPass}@127.0.0.1:5432/$db"
```

Untuk menelusuri unit dari web, jalankan di terminal yang sama.

```powershell
./scripts/Start-Web.ps1 -DemoTrace
```

Buka **Quality → Traceability → Trace unit**, masukkan `DEMO-E2E-0002`, lalu pilih **Find unit**. Planning, Warehouse, Production, Quality, Engineering dan Reports membaca daftar operasional dari PostgreSQL. Dokumen logistik contoh berasal dari schema `demo_logistics` pada dump ini. Halaman yang masih menunggu integrasi menampilkan status koneksi tersendiri. [Buka trace pada port standar](http://127.0.0.1:47131/#trace?barcode=DEMO-E2E-0002)

Untuk mencoba transaksi API inti, gunakan terminal dengan variabel koneksi yang sama lalu jalankan layanan berikut. Portal penelusuran juga dapat berjalan sendiri.

```powershell
$env:MES_LOCAL_ACTOR = 'demo-ppic'
$env:MES_CORE_PORT = '47140'
& './build/runtime-dashboard/release/mes-core.exe' serve
```

Biarkan terminal API berjalan. Di terminal kedua, cari satu barcode, lihat halaman kedua daftar unit, lalu periksa selisih serah terima.

```powershell
$api = 'http://127.0.0.1:47140/api/v1'
$wo = '01a20cb9-927b-795a-b692-c8d2c26be68f'
(Invoke-RestMethod "$api/planning/work-orders/$wo/units?q=DEMO-1P-00001").items
(Invoke-RestMethod "$api/planning/work-orders/$wo/units?page=2").items
$mr = Invoke-RestMethod "$api/planning/material-requests/01a20cb9-9548-7cac-b3ca-d35cde2d7e4a"
(Invoke-RestMethod "$api/warehouse/material-issues/$($mr.issue_id)/lines?q=LOT-PCB-1P").items
```

Untuk mencoba transaksi, terima **MR-DEMO-03** pada database demo. Simpan kunci idempotensi yang sama untuk mengulangi pengiriman jika respons pertama terputus.

```powershell
$issue = '01a20cb9-9598-77a6-b045-7e3ac3816aeb'
$headers = @{ 'Idempotency-Key' = [guid]::NewGuid().ToString() }
$body = @{ issue_id = $issue; lots = @{ 'LOT-PCB-1P' = 12; 'LOT-CASE-1P' = 12; 'LOT-SEAL' = 24 } } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$api/production/material-receipts" -ContentType 'application/json' -Headers $headers -Body $body
(Invoke-RestMethod "$api/warehouse/stock-lots?material=PCB-1P&q=LOT-PCB-1P").items
```

Hasil penerimaan adalah `Received`. Stok fisik PCB satu fasa berubah dari 223 menjadi 211, cadangan dari 13 menjadi 1, dan stok tersedia tetap 210. Satu PCB yang masih dicadangkan berasal dari selisih MR-DEMO-02.

## Verifikasi dump

Dump dipulihkan ke database PostgreSQL 18 kosong dengan pemilik baru. Uji SQL mencocokkan pemakaian bahan dengan penerimaan dan saldo lot, menghubungkan gagal uji dengan hasil retest, memeriksa 6 hasil accuracy, serta memisahkan 2 unit di stok, 2 dalam perjalanan, dan 2 diterima pelanggan. API inti berhasil membaca WO dan MR dari hasil restore. Pengujian browser mencakup pencarian unit pada ketiga status logistik, unit yang baru terdaftar, barcode yang tidak dikenal dan lebar layar ponsel. [Pemeriksaan SQL](../../tests/database/verify-planning-to-delivery.sql) · [Skenario browser](../../tests/e2e/delivery-trace.mjs) · [Kontrak API inti](../design/api-core.md)
