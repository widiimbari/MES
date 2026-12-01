# Uji station dengan WO sintetis (di luar acceptance MES web)

Dokumen ini memverifikasi konsumen desktop/simulator dan batas kontraknya. Hasil fixture, adapter, dispatch, admission, evaluator, dan PASS/NG tidak menjadi kriteria penerimaan MES web; web hanya harus menyimpan dan menyediakan snapshot konfigurasi yang dapat dibaca konsumen.

Station membaca barcode, mencari langkah pada revisi rute WO yang terikat ke agen uji, lalu menjalankan adapter lokal dalam transaksi PostgreSQL. Respons adapter dan sampel berasal dari fixture lokal yang disiapkan sebelum pemindaian. Pemindai hanya mengirim barcode, ID langkah opsional, dan kunci permintaan.

## Menjalankan regresi

Dari akar repo, gunakan Cargo, Python 3, serta PostgreSQL 18. Pada Windows, contoh berikut memakai direktori build privat. Skrip membuat klaster baru di port loopback sementara, memuat dump demo repo dan fixture sintetis, memulai API lokal, lalu menghentikan layanan dan membersihkan klaster tersebut.

```powershell
$env:CARGO_TARGET_DIR = Join-Path $env:TEMP 'mes-station-fixture-build'
cargo build --locked --manifest-path services/runtime/Cargo.toml --bin mes-core --bin mes-engine --bin mes-api
cargo test --locked --manifest-path services/runtime/Cargo.toml --bin mes-core
python -X utf8 tests/e2e/station-fixture-runs.py --bin-dir "$env:CARGO_TARGET_DIR/debug" --postgres-bin 'C:/Program Files/PostgreSQL/18/bin'
```

## Pemindaian dan pembacaan hasil

API lokal memakai `MES_LOCAL_ACTOR` untuk operator dengan izin `production.create`. `MES_FIXTURE_AGENT` pada server menunjuk satu agen station. Pada aplikasi station, `MES_STATION_MODE=fixture` mengarahkan tombol **Jalankan uji** ke pemindaian WO. `MES_CORE_PORT` pada engine menunjuk port loopback server privat. Dalam mode demo bawaan, pemindaian ON/OFF tetap memakai simulator SQLite.

- `mes-engine fixture-scan BARCODE [STEP] [REQUEST_UUID]` memanggil `POST /api/v1/station/fixture-runs` dengan `Idempotency-Key`. Body contoh untuk pemilihan otomatis ialah `{"barcode":"QA-UNIT-001"}`. Jika ada beberapa langkah fixture untuk satu unit dan agen, server mengembalikan 409 `STATION_STEP_AMBIGUOUS`; klien dapat mengirim `step` yang sudah terikat pada unit tersebut.
- Respons pemindaian yang berhasil memuat `run`, `wo`, `route`, `step`, `recipe`, `snapshot`, `adapter`, jumlah `commands`, `outcome`, `reason` dan `acceptance`. HTTP 200 juga dipakai setelah hasil gagal tersimpan. Gunakan `outcome` dan `acceptance` untuk membaca keputusan domain.
- `mes-engine fixture-result RUN_ID` membuka koneksi HTTP baru ke `GET /api/v1/station/fixture-runs/{run}`. Hasil mencakup konfigurasi run, sumber setiap command, respons, waktu, hasil item, bukti PASS induk yang dipakai untuk dispatch anak, dan sampel. Pembacaan dibatasi pada operator dan agen asal.
- Tanpa izin tulis atau agen server terkonfigurasi, POST ditolak 403. Penolakan Control 2, prasyarat langkah, profil/driver atau bench yang tidak cocok menghasilkan 409 sebelum dispatch. Versi pertama mendukung profil manual, transport `SIMULATED`, dan driver `inert-fixture` yang dirilis serta cocok dengan versi resep. Kontrak grant Control 2 tetap mengikuti domain.
- Pengiriman ulang kunci dan isi yang sama mengembalikan tanda terima yang tersimpan. Pemindaian kasus yang sama oleh operator yang sama dengan kunci baru juga membaca hasil semula. Satu kasus mengikat unit, langkah dan agen. Penolakan sebelum run dapat dicoba lagi setelah konfigurasi diperbaiki.

## Konfigurasi dan aturan PASS

Fixture mendaftarkan driver dan kemampuan bench terpasang di `mes.station_agents.local_bindings.fixture_station`. Server mencocokkan pengikatan itu dengan profil station Released, driver Released, assignment agen yang berlaku, dan `recipe_versions.parameters.execution_profile`. Kasus dan observasi sintetis disiapkan di `production.station_fixture_cases`. Contohnya ada di `tests/fixtures/station-fixture-runs.sql`.

Untuk FCT `FEATURE_ONLY` tanpa item, revisi draf harus secara eksplisit memilih `station_command_plan: true` dan memiliki command agar dapat dirilis. Evaluator sintetis dipilih terpisah melalui `command_evaluator: "fixture-ack-check-v1"` pada revisi. Semua baris memerlukan ACK positif. Setiap Check harus menerima teks persis, dan setidaknya satu Check wajib ada. Untuk Read, adapter harus mendukung pembacaan dan menghasilkan teks. PostgreSQL memverifikasi setiap bukti command menurut ID run, ID command, revisi serta urutan. Hasil baris bersifat permanen. Tidak ada item tambahan pada resep FCT yang diuji.

Finalisasi memakai `mes.complete_run`. Respons salah menghasilkan `TEST_NG`, respons hilang atau evaluasi tidak lengkap menghasilkan `FAULT_ERROR`. Keduanya menahan langkah berikut. Untuk Calibration, `production.item_operation` memeriksa relasi induk pada run yang sama, menerima sampel numerik dan menilai batas yang dibekukan pada resep. Suite meliputi bukti parsial, beda revisi, retry paralel, urutan berulang, serta sampel di dalam dan di luar batas.

Evaluator ini mendefinisikan **kelulusan fixture sintetis**. Dasar PASS produksi PIMS untuk 22601, satuan WAITTIME, dan kemampuan bench fisik masih memerlukan bukti tersendiri.
