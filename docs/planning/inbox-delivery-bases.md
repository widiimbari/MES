# 0063 — Hak baca pesan gabungan setelah delegasi berakhir

Perubahan hanya pada penyaringan `portal.inbox`. Untuk pesan aturan generik, server memeriksa hak baca penerima pada **objek dan site asal saat dibuka**, lalu mencari setidaknya satu kejadian penyumbang yang ditautkan ke **ID pesan dan ID penerima itu**. Pengguna harus tetap memenuhi alasan penyaluran yang dicatat pada kejadian tersebut menurut konfigurasi versi saat pengiriman. PIC eksplisit memakai penunjukan pada versi itu; PIC default site, delegasi, hubungan atasan, dan penugasan role memakai relasi yang masih berlaku. Orang yang kemudian menjadi PIC tidak pernah mendapat pesan lama bila ia bukan penerima awal. Bila bukti dasar tidak ada, dasar itu tidak membuka akses.

## Kontrak portal yang tetap berlaku

- `GET /api/v1/inbox` menghitung satu item per pesan pribadi yang terlihat. `total` dan `unread` berubah sesuai akses saat ini. Jumlah aturan bukan jumlah pesan.
- `GET /api/v1/inbox/{id}` dan `POST /api/v1/inbox/{id}/read` menggunakan syarat yang sama. Bila tidak berhak, keduanya mengembalikan `404 {"error":"Record not found"}`. Jika berhak, POST mengembalikan item yang sudah dibaca dan mempertahankan waktu baca pertama.
- Contoh cuplikan respons setelah delegasi berakhir tetapi PIC eksplisit masih sah: `{"event":"rule.matched","source":"mr.status","value":"Cancelled","reason":"delegate"}`. `reason` menjelaskan **alasan awal pada kejadian pertama**, bukan seluruh dasar akses terkini. `id`, `matched_rule_ids`, `rule_id`, menu, isi saat kirim dan `read_at` tetap sama. Portal tidak perlu menafsirkan `reason` sebagai izin atau menyaring daftar sendiri.
- Migrasi mengganti definisi view saja. Penyaluran, relasi penerima, histori dan tanda baca lama tidak ditulis ulang. Kontrak penggantian meter dan tujuan lot stok tetap seperti versi sebelumnya.

## Bukti privat dan cara mengulang

Pada masing-masing uji upgrade dari 0061 dan 0062 ke 0063, empat permintaan material dibatalkan saat aturan aktif. Dua memakai PIC eksplisit + delegasi dalam urutan berlawanan, satu hanya delegasi, dan satu delegasi + PIC default site. Setelah kedaluwarsa, server lama hanya menampilkan pesan PIC-pertama. Server baru menampilkan kedua pesan PIC eksplisit dan satu pesan PIC default yang masih sah (3 total, 1 belum dibaca). Setelah PIC default diganti, yang terlihat tinggal dua pesan PIC eksplisit (keduanya sudah dibaca). Pengganti PIC dan pembaca site lain melihat nol. Mencabut hanya izin material atau hanya izin WO juga menghasilkan nol dan 404; pemulihan hak mengembalikan ID dan tanda baca semula. Pesan dengan delegasi saja bisa dibaca kembali bila delegasi asal dipulihkan.

Sebelum/sesudah migrasi dan selama pergantian izin, runner membandingkan sidik tujuh tabel termasuk kejadian, relasi pesan serta tanda baca, dan respons riwayat pengelola. Tujuh kejadian lama tetap tujuh; satu permintaan baru setelah upgrade menghasilkan dua kejadian aturan yang merujuk ke **satu** pesan baru. Tidak ada klik browser dalam uji ini.

```powershell
$s='C:/Users/hexing-9/OpenBot/Shared'
$p="$s/mes-inbox-bases-74a58302"
python tests/e2e/inbox-delivery-bases.py "$s/mes-rule-delivery-c35ce289" $p 'C:/Program Files/PostgreSQL/18/bin' "$env:TEMP/qa-bases-61-$([guid]::NewGuid()).json"
python tests/e2e/inbox-delivery-bases.py "$s/mes-stock-lot-15080c38" $p 'C:/Program Files/PostgreSQL/18/bin' "$env:TEMP/qa-bases-62-$([guid]::NewGuid()).json"
```

Jalankan dari root repo dengan versi runner dalam paket. Data latihan dan proses loopback dibuang otomatis setelah uji. Bukti kandidat ini menilai akses gabungan pada sumber `mr.status`, bukan seluruh kemungkinan eskalasi atau tampilan portal.
