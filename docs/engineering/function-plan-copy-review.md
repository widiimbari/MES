# Tinjauan salinan Function Plan pada rilis rute (0055)

Sesudah simpan dan binding, baca `GET /api/v1/engineering/routes/{id}`. Tampilkan sumber, protokol, revisi resep dan isi/urutan tiga daftar yang akan dirilis. Hanya setelah operator mengonfirmasi, kirim `POST /api/v1/engineering/routes/edit` dengan izin `engineering.release` dan `Idempotency-Key` UUID. Contoh (angka hanya contoh):

```json
{"action":"release","route":14,"version":4,"reviewed_copies":{"41":{"recipe_id":17,"recipe_revision":11}}}
```

`version` adalah `edit_version` dari GET terbaru. Kunci objek adalah ID langkah aktif; nilainya ID dan revisi resep tujuan yang benar-benar ditinjau. Sertakan semua dan hanya langkah aktif dengan salinan. Tanpa salinan, payload lama tetap berlaku. Respons sukses tetap `200 {"id":14}`. Bukti tinjauan adalah input perintah rilis yang tersimpan di audit bersama aktor, bukan string status yang boleh diubah klien. `draft_review` di dalam provenance tetap merekam keadaan saat disalin. Muat ulang dan minta tinjauan baru setelah konflik; jangan lampirkan konfirmasi otomatis.

Server mencocokkan revisi rute/resep sumber pada snapshot rilis, protokol asal dan tujuan, serta identitas, isi, dan referensi baris commands/points/frames. Jalur ini mengesahkan salinan langsung dengan pengurutan; salinan bertingkat atau perubahan isi belum disahkan. Nilai beda protokol tidak diterjemahkan. Untuk draf sebelum 0055, protokol tujuan hanya dapat dipulihkan bila audit memperlihatkan konfigurasi resep Released dan penyimpanan salinan pada versi berurutan untuk langkah yang sama. Riwayat ambigu tetap ditolak.

Penolakan rilis: HTTP 409 (`CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED`, `FUNCTION_PLAN_COPY_SOURCE_UNVERIFIED`, `FUNCTION_PLAN_COPY_ROWS_UNVERIFIED`, atau `FUNCTION_PLAN_COPY_REVIEW_MISMATCH`). Resep, rute, snapshot dan audit tidak berubah. Menghapus provenance saat menyimpan ulang salinan mendapat HTTP 422.

## Respons detail untuk dialog tinjauan

`GET /api/v1/engineering/routes/{id}` mengembalikan 200 dengan bentuk rute biasa. Khusus rute `Draft` dengan `recipe.parameters.function_plan.copy_provenance`, objek `commands[].request_template` selalu memuat kolom opsional `command_title`, `wait_time`, `wait_time_unit`, `source_item_id`, `cmdgroup`, `group_index`, `serial_number`, `data_length`, `register_id`, `register_length`, `register`, `control_id`, `remark`. Jika kolom tidak ada pada template tersimpan, GET menuliskannya sebagai JSON `null`. Nilai yang sudah ada dikirim apa adanya. Key identitas, protokol dan `write_data` tidak dibuat dari plan. Hanya bentuk respons draf yang berubah; GET rute Released membaca snapshot aslinya, termasuk key warisan yang absen.

- Bedakan key opsional yang hadir bernilai `null` dari key yang hilang dalam respons. Untuk teks, `null` hanya cocok jika nilai plan juga kosong/absen. Jika plan berisi `0007` tetapi template tidak menyimpannya, GET tetap mengirim `null`: dialog harus menyebut kolomnya dan memblokir rilis. Jangan mengisi kekurangan dengan nilai dari plan.
- Untuk urutan efektif, gunakan `group_index ?? source_order ?? execution_order` pada pembanding **dan** tampilan. `group_index:null, source_order:1` berarti 1. Nol sah. Bila nilai non-null saling bertentangan, tipe tidak valid, atau string kosong menutupi urutan bernilai, jangan konfirmasi. Posisi absolut tetap diperiksa terpisah. Tidak ada perubahan pengurutan runner.
- `wait_time` adalah teks mentah; `delay_ms` di baris perintah adalah parameter runtime terpisah. `wait_time:"", wait_time_unit:null, delay_ms:250` berarti kolom mentah kosong dan jeda runtime 250 ms. Jangan menurunkan nilai atau satuan waktu mentah dari `delay_ms`.

Uji pembaca warisan (cluster privat baru; gunakan kandidat stabil):

```powershell
$pkg='C:/Users/hexing-9/OpenBot/Shared/mes-copy-optional-69ed3c44'
$pg='C:/Program Files/PostgreSQL/18/bin'
python tests/e2e/function-plan-copy-review.py "$pkg/mes-core.exe" $pg "$env:TEMP/qa-legacy-copy-56" --legacy-read
python tests/e2e/function-plan-copy-review.py "$pkg/mes-core.exe" $pg "$env:TEMP/qa-legacy-copy-55" --legacy-read 'C:/Users/hexing-9/OpenBot/Shared/mes-plan-review-457dd488/mes-core.exe'
```

Perintah kedua memakai mes-core acuan untuk migrasi/simulator 0055, dan `mes-api.exe` **kandidat** untuk HTTP. Perintah pertama menguji `mes-core.exe` kandidat pada skema aktif. Tidak ada migrasi tambahan.

## Uji privat dari root repo

```powershell
$pkg = 'C:/Users/hexing-9/OpenBot/Shared/mes-plan-review-457dd488'
$pg = 'C:/Program Files/PostgreSQL/18/bin'
python tests/e2e/function-plan-copy-review.py "$pkg/mes-core.exe" $pg "$env:TEMP/qa-reviewed-new"
python tests/e2e/function-plan-copy-review.py "$pkg/mes-core.exe" $pg "$env:TEMP/qa-reviewed-upgrade" 'C:/Users/hexing-9/OpenBot/Shared/qa-release-0054-8c0e9717/candidate/mes-core.exe'
```

Runner membuat cluster loopback baru, memakai fixture sintetis repo, melepaskan layanan dan menghapus cluster setelah pengujian. Uji kedua membuat salinan pada 0054 dan merilis draf itu setelah upgrade database yang sama, tanpa menulis ulang sumber. Simulator hanya memutar ulang fixture; tidak memakai perangkat.
