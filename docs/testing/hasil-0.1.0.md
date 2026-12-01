# Hasil uji MES Station Simulator 0.1.0

**Tanggal uji** 20 November 2026 · **Platform** Windows x64 · **Lingkup** satu pemeriksaan fitur STATUS_READY per unit.

[Installer Windows](../../dist/windows/Hexing-MES-Station-Simulator-0.1.0-x64-Setup.exe) berukuran 15.897.193 byte. SHA-256 paket yang diuji adalah `413f6ea922b18af839d71609de3ee4dfabedea99d17d2a1ea4129f3855a8dfca`. Paket dibuat dengan Inno Setup 6.4.3. Status tanda tangan Authenticode adalah `NotSigned`.

## Hasil simulator lokal

**17 dari 17 pemeriksaan lulus** dengan penyimpanan lokal SQLite, jendela Windows GPUI dan portal React yang dibuka melalui Chromium Headless Shell. Pengujian berjalan dari instalasi per-user di direktori QA. [Hasil setiap pemeriksaan](../../tests/e2e/artifacts/20261120-105315-dd6c51/result.json) · [Tangkapan portal](../../tests/e2e/artifacts/20261120-105315-dd6c51/portal-trace.png)

| Skenario | Hasil yang diamati |
| --- | --- |
| Instalasi dan UI | Installer memasang station, engine, API dan portal. Desktop membuka jendela Hexing MES Station. |
| Alur PPIC lewat browser | Form mendaftarkan unit, barcode membuka trace, gate awal tertahan. Portal dapat dinavigasi pada lebar 390 px. |
| Serial dan konkurensi | Empat permintaan bersamaan untuk satu barcode menghasilkan satu serial simulasi STS yang lulus Luhn. Perubahan profil ditolak. |
| Scan ditolak | Barcode asing menambah satu catatan penolakan tanpa menambah run. |
| Pemulihan | Satu hasil tertunda tetap ada saat API mati. Setelah pemasangan ulang dan sinkronisasi, server mengakui hasil dan antrean lokal kosong. |
| Integritas hasil | Pengiriman ulang identik diterima. Perubahan hasil final ditolak. Trace dan penghitung run membedakan PASS dan TEST_NG. |
| Akses dan penyimpanan | Endpoint menolak origin asing. Uninstall menghapus executable dan mempertahankan basis data station. |

## PostgreSQL lokal

**15 dari 15 pemeriksaan lulus** dengan PostgreSQL 18.1 sebagai penyimpanan server dan SQLite sebagai antrean station. Runner membuat cluster baru yang hanya mendengarkan pada loopback, memasang installer dengan SHA-256 yang sama, menguji alur transaksi dan mematikan cluster sesudah uninstall. Pemeriksaan browser dan jendela native tercakup dalam pengujian SQLite di atas. [Hasil setiap pemeriksaan PostgreSQL](../../tests/e2e/artifacts/20261120-105813-9c3374/result.json)

## Verifikasi desain

Sembilan frame alur PPIC–station–QC memiliki 13 transisi dan memakai komponen tombol utama Hitam Editorial Ink. Rasio terendah pada 85 label terhadap fill solid di belakangnya ialah 7,15∶1. [Prototipe Figma](https://www.figma.com/design/gdtXoKTvdXMUB9Hkc183P2/Untitled?node-id=21-4)

## Cakupan penerimaan

Hasil ini mendukung demonstrasi alur simulator. Bukti hasil fitur di atas berasal dari engine simulasi. Pemeriksaan otomatis desktop memverifikasi jendela terbuka. Pengujian form dan navigasi berjalan di portal browser. Eksekusi perintah perangkat berada di luar cakupan [penerimaan MES web](README.md#penerimaan-mes-web). Pembacaan scanner fisik, DPI dan fokus di PC operator, trigger serta handshake PLC, nilai dari alat ukur, integrasi packing, dan throughput lini diperiksa tersendiri pada perangkat pilot.

[Prosedur dan skrip pengujian](README.md)
