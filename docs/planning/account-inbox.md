# Kontrak portal akun dan inbox — 0057 (lokal)

Semua path berawalan `/api/v1`. Aktor berasal dari `LocalPilot` (`MES_LOCAL_ACTOR`), bukan input browser. Tidak ada pengiriman eksternal. ID akun/WO/permohonan UUID, site bilangan bulat. Waktu ISO dengan zona waktu. Scope tahap pertama adalah **site WO yang ditetapkan server**; grant lini/station tidak diperluas menjadi site. WO lama tanpa pemetaan eksplisit tidak dapat dipakai untuk penggantian sampai dipetakan oleh operator basis data tepercaya. Akun lama tanpa profil tidak otomatis mendapat scope.

| Path | Kontrak |
|---|---|
| `GET /access/session` | `{user_id,sites:[{site_id,code,permissions:[...]}],legacy_global:[...],events:[...]}`. Permissions di sini untuk site, bukan gabungan semua site. |
| `GET /access/sites/{site}/settings` | `{site_id,version,accounts,roles,rule,undelivered}`. `accounts`: user_id,login_name,display_name,active (akun MES),enabled (profil site),role,manager_id,delegate_id,valid_from,valid_until,permissions; aturan `manager:boolean,pic_id:uuid|null`. Pengelola akses/aturan hanya dalam mandat site. |
| `POST /access/sites/{site}/settings` | UUID `Idempotency-Key`, `version` terakhir, `reason` tidak kosong. `action:"account"`: `user_id` untuk pembaruan atau `login_name,display_name` untuk akun manual baru, `enabled,role,manager_id,delegate_id,valid_from,valid_until`. Role `viewer`, `requester`, `decider`, `none`. Perubahan profil merupakan penggantian lengkap. `action:"rule"`: `manager,pic_id`. Hasil `{site_id,version}`. Hak administrator/auditor tidak bisa diberikan lewat endpoint ini. |
| `GET /access/sites/{site}/audit?page=1&page_size=25` | `{items,total,page,page_size}`: perubahan dengan aktor, waktu, alasan, sebelum/sesudah; hanya auditor site. |
| `GET /inbox?page=1&page_size=25` | `{items,total,unread,page,page_size}`; `items[]`: id UUID event, event (`replacement.requested/approved/rejected`),kind (`action`/`information`),reason (hubungan penerima),site_id,order_id,request_id,created_at,read_at. `unread` semua item pribadi yang masih dapat dibuka. |
| `GET /inbox/{id}`; `POST /inbox/{id}/read` | Detail satu item, atau tandai dibaca secara idempoten; respons item saat ini. Hanya penerima; baca tidak membuat keputusan. Tautan tujuan memakai order_id + request_id yang diberikan. |
| `GET /planning/work-orders/{wo}/replacement-access` | `{site_id,can_read,can_request}`. GET detail/list penggantian menambah `can_decide`; periksa kembali saat POST. Jangan gunakan `planning.release` global saja untuk menampilkan tombol. |

`403` tanpa identitas/hak yang diperlukan; `404` bila objek tidak terlihat/di luar scope; `409` versi basi, keputusan stale, ubahan terlarang atau relasi melingkar; `422` body/interval/role salah, `400` key tidak sah. Hanya `200` menandakan perubahan tersimpan. Balasan hilang: ulang eksplisit dengan key/aktor/body sama; setelah konflik versi ambil GET baru. `GET /session/permissions` tetap matriks global lama, bukan bukti boleh membuka objek.

Pengajuan: pemohon berbeda dari pengambil keputusan. Kirim ke atasan langsung (bila aturan aktif) dan/atau PIC site terkonfigurasi yang memiliki hak keputusan saat ini. Bila principal tidak berwenang/aktif, coba delegasi eksplisit principal dalam interval `[valid_from,valid_until)`; pengganti wajib memiliki izin sendiri. Perubahan konfigurasi merutekan ulang tugas yang masih menunggu. Keputusan: tandai tugas selesai (tak lagi menjadi tugas inbox); pemohon/PIC menerima informasi bila berizin. Satu event/penerima hanya satu item. Bila tidak ada penerima, pengelola melihat `undelivered`, tidak ada broadcast. Tidak ada eskalasi berbasis waktu yang diaktifkan; tidak ada SLA perusahaan yang diasumsikan.

### Contoh payload sintetis

```json
{"action":"account","version":0,"reason":"Penugasan latihan","login_name":"qa-pic","display_name":"PIC latihan","enabled":true,"role":"decider","manager_id":null,"delegate_id":null,"valid_from":null,"valid_until":null}
```

```json
{"action":"rule","version":1,"reason":"Aturan latihan","manager":true,"pic_id":"00000000-0000-4000-8000-000000000001"}
```

Respons sukses (contoh): `{"site_id":1,"version":2}`. Ambil UUID aktual dari `accounts` sebelum mengatur aturan. Nama login baru harus unik. Untuk akun baru yang dibuat endpoint (`managed_local:true`), `active` opsional mengatur status akun MES jika tidak memiliki grant global/di site lain. Untuk identitas lama gunakan `enabled` untuk akses site; tidak ada penggantian kata sandi, penerbitan kredensial, atau integrasi HR. Identitas lama beserta penugasan site yang terverifikasi harus diprovisi terpisah oleh admin DB tepercaya. Migrasi tidak membuat admin, tidak menebak site dari role/nomor WO, dan tidak mengirim ulang kejadian historis. Contoh bootstrap privat di `tests/e2e/access-inbox.py`, bukan skrip untuk data karyawan.

`settings.accounts[]` juga memuat `legacy_global_roles` dan `scoped_roles` (termasuk batas line/station). `permissions` adalah grant aktif site penuh; untuk transaksi gunakan `replacement-access` dan `can_decide` di baris permohonan. Hak keputusan memerlukan relasi aktif, izin terarah `replacement.decide` **dan** `planning.release` pada site yang sama atau global. Aksi pengajuan setara dengan `replacement.request` + `planning.create`. Pemberian role lewat endpoint hanya membuat grant **site**, tidak membuka perintah global lain. Hak pengelola/auditor harus diprovisi terpisah. Hubungan dan aturan manual; pengganti tidak mendapatkan hak role dari atasan. Status `undelivered` berisi `event_id,event,created_at,reason`, tanpa isi permohonan.

Contoh item inbox (data ilustrasi):

```json
{"id":"00000000-0000-4000-8000-000000000001","request_id":"00000000-0000-4000-8000-000000000002","order_id":"00000000-0000-4000-8000-000000000003","user_id":"00000000-0000-4000-8000-000000000004","site_id":1,"event":"replacement.requested","kind":"action","reason":"manager","read_at":null,"created_at":"2026-11-29T01:00:00+07:00"}
```

Alasan penerima: `manager`, `pic`, `delegate`, `requester`. Jika lebih dari satu hubungan cocok, satu item dengan satu alasan. `POST /inbox/{id}/read` hanya untuk diri sendiri, tidak memerlukan key; baca ulang mengembalikan waktu baca pertama. `GET /access/sites/{site}/routing-audit` memakai izin dan paginasi yang sama dengan `/audit`, tetapi berisi kejadian transaksi, aktor, ID WO/permohonan, dan `initial_targets` (UUID → alasan saat commit); tidak mengungkap status baca pribadi.

### Yang benar-benar diterapkan

`GET /access/session` memuat `catalog` dari `services/runtime/src/core/access_catalog.json`: modul, aksi, lokasi pemeriksaan, scope, status, jenis kejadian. Izin global perintah lama tetap di `commands.rs::Command::permission`/`execute`. Hanya tiga kejadian penggantian meter tersambung ke inbox. Inventory tidak mengklaim semua pembacaan dashboard, register lama, simulator, Engineering, Gudang atau QC sudah memiliki otorisasi per baris. Alert untuk modul itu, kanal eksternal, eskalasi SLA, HR/SSO dan preferensi pengiriman belum diimplementasikan. Untuk inbox gunakan endpoint khusus; jangan memakai daftar audit atau contoh simulator sebagai sumber notifikasi.

### Uji ulang dari root MES (PostgreSQL 18 privat)

```powershell
$s='C:/Users/hexing-9/OpenBot/Shared'
$pkg="$s/mes-access-inbox-81c122a0"
$env:QA_BASELINE_0056="$s/mes-copy-optional-69ed3c44/mes-core.exe"
python tests/e2e/access-inbox.py $pkg 'C:/Program Files/PostgreSQL/18/bin' "$env:TEMP/qa-access-inbox.json"
```

Untuk QA portal, tambahkan dua argumen di akhir: direktori bundle FE tetap dan path skrip Chromium `.mjs` milik QA. Setelah tes HTTP, runner menyediakan satu unit Scrapped belum diganti di WO yang sama, mengaktifkan kembali akun pengaju dan menyalakan origin portal untuk tiap aktor. Skrip menerima path JSON fixture sebagai argumen pertama (`origins`, `actors`, `wo`, `order_no`, `site_id`, `scrapped_unit`). Semua origin memakai DB privat yang sama. Bukti backend tidak mengklaim tombol web sudah diuji. Runner menutup proses dan membuang cluster sesudah selesai.
