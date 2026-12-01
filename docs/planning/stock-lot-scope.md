# Akses Stock & BOM dan tautan lot asal — 0062

**Kontrak FE.** Untuk pesan dengan `source:"stock.available"`, termasuk yang berasal dari ikhtisar gudang, tujuan kanonis adalah `#warehouse/raw-material/stock?message=<UUID pesan pribadi>`. Jangan memakai sumber/menu aturan saat ini atau mencocokkan baris pertama dalam pencarian. Pada tujuan panggil `GET /api/v1/inbox/{message}/stock-lot` dengan sesi saat ini. `200` memberi satu lot persis dan dua nilai dengan asal berbeda. Contoh ilustrasi:

```json
{"message_id":"00000000-0000-4000-8000-000000000001","sent_at":"2026-11-29T01:00:00Z","sent_value":9,"lot":{"site_id":1,"lot_code":"QA61-A","material":"SEAL","location":"BIN-01","uom":"pcs","on_hand":8,"reserved":1,"available":7}}
```

Tampilkan `sent_value` sebagai **tersedia saat pesan dikirim**, dan `lot.available` sebagai **tersedia sekarang**. Fokus/pilih pasangan `lot.site_id` dan `lot.lot_code` dari hasil ini; kode lot bersifat peka huruf, utuh termasuk nol awal, bukan nomor baris/label lokasi. Bila tabel berpaginasi/terfilter, tampilkan lot hasil resolusi pada panel fokus yang terlihat, atau pindah ke hasil eksak. Detail tanpa pesan juga tersedia di `GET /api/v1/warehouse/stock-lots/detail?site_id=1&lot_code=QA61-A` (enkode parameter URL); respons `200` adalah objek `lot` di atas. `404` identik untuk pesan/objek hilang, asing, kedaluwarsa, salah jenis, atau hak dicabut. Jangan pilih baris pengganti. `400` untuk parameter rusak; `503` gangguan sementara. GET tidak menandai pesan dibaca atau menulis.

`GET /api/v1/registers/stock` tetap menggunakan filter, halaman, dan enam kolom yang ada. `GET /api/v1/warehouse/stock-lots` adalah alias daftar berhalaman. Kedua endpoint menghitung dan mencari hanya di dalam himpunan lot yang sah; tanpa hak baca, hasil `200`, `total:0`, `items:[]`. Register stok menyertakan `site_id` pada baris, alias menyertakannya per item. BOM adalah katalog definisi terpisah; bukan saldo fisik lot.

### Mengapa lot asing terlihat pada 0061

`registers.rs` mengambil seluruh `warehouse.stock_lots`; hanya tipe register lain melewati pemeriksaan scope. Daftar lot di `tracking.rs` juga belum menyaring site. Fixture QA memberi PIC hak `notification.stock.read` di site A saja; grant Engineering/penggantian di A tidak memberi stok B. Tidak ada mandat lintas site untuk PIC tersebut. Model lama hanya mengatur pembacaan **observasi stok** pada site profil dan belum mendefinisikan hak khusus untuk daftar stok lintas site. Tampilan lot asing bukan persetujuan kebijakan.

### Batas akses yang diterapkan

- Kunci lot adalah `warehouse.stock_lots.lot_code` (primary key). `portal.lot_site` mengikat satu kode ke satu site; `verified_until` harus masih berlaku. Nama bin/lokasi yang sama bukan bukti site. Semua query data stok melalui `portal.stock_rows` **sebelum** filter, hitungan, paginasi, atau detail eksak.
- Pembaca observasi yang sudah memiliki `notification.stock.read` efektif mendapat lot yang memenuhi syarat observasi di site profilnya (material aktif dengan satuan `pcs`, site terverifikasi). Grant sekunder lama untuk *notifikasi*, pengelola aturan, dan izin Warehouse global bukan mandat lintas lokasi.
- Untuk register lebih luas, `warehouse.stock.read` adalah **izin baca saja**. Admin DB tepercaya dapat memasangkannya ke role dengan penugasan site penuh yang disetujui untuk satu atau beberapa site. Setiap site diperiksa tersendiri; membatalkan satu penugasan tidak menghilangkan site lain. Identitas dan profil harus aktif. Grant global saja, atau grant yang dibatasi lini/station, tidak membuka register seluruh site. Migrasi menambah definisi izin tanpa memberikan satu pun grant. Penetapan siapa yang memerlukan mandat baru tetap di pemilik data; tidak ada pengecualian perusahaan yang dianggap telah disetujui.
- Register dapat dibuka pembaca berizin tanpa menerima notifikasi. Sebaliknya, URL berdasarkan pesan memerlukan **kepemilikan pesan dan hak baca lot terkini** sekaligus. Pembaca multi-site yang bukan penerima dapat membuka lot lewat menu tetapi tidak dapat melihat pesan privat orang lain. Gunakan `URLSearchParams` untuk parameter kode lot seperti `QA61-0007/+ %`.

### Bukti dan cara ulang privat

Pada data latihan yang sama, PIC melihat 7 lot sebelum perbaikan; setelah upgrade, ia melihat 3 lot yang sesuai dengan mandatnya. Pencarian `QA61-A` menghasilkan 2 kode (`QA61-A` dan `QA61-A0`); pesan lama tetap menyelesaikan tepat `QA61-A` dengan nilai saat kirim 9 dan nilai sekarang 7. Akun site B hanya melihat `QA61-B`. Akun dengan dua mandat register eksplisit melihat 5 lot, lalu 4 setelah mandat B dicabut. Lot tak terpetakan/kedaluwarsa tidak ikut hitungan. Tautan setelah izin dicabut atau pemetaan kedaluwarsa memberi 404. Bukti ini dari HTTP dan PostgreSQL privat, bukan hasil klik/fokus browser.

```powershell
$s='C:/Users/hexing-9/OpenBot/Shared'
$pkg="$s/mes-stock-lot-15080c38"
python tests/e2e/stock-lot-scope.py "$s/mes-rule-delivery-c35ce289" $pkg 'C:/Program Files/PostgreSQL/18/bin' "$env:TEMP/qa-stock-scope-$([guid]::NewGuid()).json"
```
