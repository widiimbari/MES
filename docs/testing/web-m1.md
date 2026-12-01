# Web UI tahap 1 · Kerangka portal dan trace

**Diuji pada 20 November 2026.** Tahap ini mengerjakan bagian web dari milestone M1 dan kerangka trace K13 pada [matriks eksekusi](../product/Matriks-eksekusi-MES.xlsx). Acuan tata letak dan warna adalah [frame Hitam Editorial Ink](https://www.figma.com/design/gdtXoKTvdXMUB9Hkc183P2/Untitled?node-id=11-1406).

| Urutan | Hasil tahap ini |
| --- | --- |
| 1. Kerangka portal | Navigasi Ringkasan, Work order & unit, dan Trace unit. Alamat setiap halaman dapat dibuka ulang. Status API tampil di navigasi. |
| 2. Ringkasan produksi | Angka seluruh unit, run yang dimulai, PASS dan NG berasal dari API. Distribusi run mencakup hasil yang masih ditunggu. Scan ditolak tersaji sebagai kejadian sebelum uji. |
| 3. Alur PPIC simulator | Pendaftaran memakai API simulator yang ada. Daftar dapat difilter menurut WO, barcode, serial, atau model pada maksimum 100 unit terakhir. |
| 4. Kerangka trace K13 | Pencarian barcode menggunakan API untuk menelusuri satu unit, termasuk unit yang lebih lama. Tautan langsung menampilkan identitas, hasil fitur simulasi dan status gate simulasi. |

## Bukti pengujian

Build TypeScript dan Vite berhasil. Tujuh kelompok uji browser lulus terhadap API Rust dan basis data SQLite terpisah. Pengujian mencakup keadaan kosong, pendaftaran dan filter, navigasi kembali, muat ulang tautan trace, data PASS/NG, penolakan scan, pemulihan koneksi, serta tampilan 375 × 812 dan 812 × 375 piksel. Alur desktop browser diuji pada 1440 × 900 piksel. Data pada tangkapan layar dibuat khusus untuk uji.

[Hasil per kelompok uji](../../tests/e2e/artifacts/web-m1-a1ce78e0-8581-4fec-80e0-dcf5e9976934/result.json) · [Tampilan desktop](../../tests/e2e/artifacts/web-m1-a1ce78e0-8581-4fec-80e0-dcf5e9976934/ringkasan.png) · [Tampilan ponsel](../../tests/e2e/artifacts/web-m1-a1ce78e0-8581-4fec-80e0-dcf5e9976934/ringkasan-ponsel.png)

Dari root proyek, jalankan perintah berikut untuk mengulangi uji. Runner membuka API pada port loopback sementara dan menyimpan bukti di `tests/e2e/artifacts/web-m1-*`. Argumen opsional pada runner menerima lokasi `mes-api.exe`. Panduan instalasi browser uji ada di [panduan pengujian](README.md).

```powershell
npm.cmd --prefix apps/portal run build
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD 'build/playwright'
$env:MES_BROWSER_CHANNEL = 'headless-shell'
node tests/e2e/web-m1.mjs
```

## Urutan lanjutan

Pekerjaan web M2 dimulai dengan **K03, work order dan identitas unit**, kemudian **K04, alokasi serial**. Kontrak penulis WO dan aturan serial produksi perlu disepakati untuk transaksi riil. IAM dan izin per aksi pada K02 tetap menjadi dependensi penerimaan produksi. Tahap Web UI ini memakai API simulator lokal.

## Master model meter Engineering

Buka **Engineering → Model & proses → Model meter → Tambah model meter**. Skenario `--planning` membuat model tiga fase di basis data uji, membuka ulang spesifikasinya dan membandingkan rating dari master dengan data WO. Uji juga memeriksa nol awal SGC, perpindahan STS ke non-STS, validasi arus dan ketidakcocokan pengawatan.

Untuk meter prabayar STS satu fase, tombol **Isi dari SPLN D3.009-1:2020** mengambil nilai pengenal dari Tabel 2 (§5.1). Tabel 15 (§12.1) menjadi acuan kolom pelat nama. Arus mula pada form memakai ampere, sehingga 0,002 × 5 A ditampilkan sebagai 0,01 A. Konstanta pulsa diisi dari pelat nama model dan SGC dari alokasi yang berlaku. Model tiga fase dan non-STS menggunakan lembar data serta acuan tersendiri.
