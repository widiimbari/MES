# Aturan notifikasi lintas menu — kontrak lokal 0058

Basis `/api/v1/access/sites/{site}/notification-rules`. Identitas dan izin `routing.manage` berasal dari sesi 0057 dan diperiksa kembali di server. Site adalah lingkup aturan; ID menu adalah path tanpa `#`. Tidak ada ambang atau aturan aktif bawaan.

| Metode | Path relatif | Hasil 200 |
|---|---|---|
| GET | `/catalog` | `{menus:[{path,module,group,label,sources:[id],gap}],sources:[{id,kind,unit,operators,values,origin,permission}],recipients:[...],priorities:[...]}`. `gap` adalah alasan dan langkah lanjut bila sumber kosong. |
| GET | basis | `{items:[Rule]}` untuk site. `Rule` berisi `id,site_id,version,created_by,updated_by,created_at,updated_at,reason,config`. |
| POST | basis | Simpan penggantian penuh: `{id,version,reason,config}`; UUID baru dibuat klien, `version:0` untuk membuat; `Idempotency-Key` UUID wajib. Respons satu `Rule`. Identitas menu dan state tersimpan per aturan; tidak mengubah aturan lain. |
| POST | `/preview` | `{config}`; hasil `{matches:[{object_key,value,recipients:[{user_id,reason}]}],gap,truncated}`. Hanya objek yang dapat dibaca pengelola, maks. 50. Tidak mengubah DB. |
| GET | `/history` | `{items:[...]}` riwayat penyaluran termasuk `NO_ELIGIBLE_RECIPIENT`; keputusan dan status baca bukan bagian izin kelola. Perubahan aturan di `/api/v1/access/sites/{site}/audit`. |

Contoh `config`: `{"menu":"work-order","name":"WO menunggu rilis","state":"active","source":"wo.status","operator":"eq","value":"Draft","unit":"status","recipient":"pic","priority":"normal","escalate_minutes":null}`. State `draft|active|disabled`; prioritas `low|normal|high|urgent`; penerima `pic|manager|owner|delegate`. PIC menunjuk `site_policy.pic_id`; owner orang terkait objek; manager/delegate dari owner pada site itu, dengan masa berlaku untuk delegate. Eskalasi positif 1–43200 menit ke atasan penerima primer atau delegasinya yang sah. Semua jalur mensyaratkan hak baca objek. Untuk draf tanpa sumber: `source,operator,value,unit` semuanya null. Semua field config di atas wajib selain `escalate_minutes` yang default null. Tidak ada SQL/filter atau ID penerima bebas. Sumber menyediakan operator, nilai enum, dan satuan; jangan hardcode berdasarkan nama menu. `403` tanpa hak site, `404` objek tidak terlihat, `409` versi atau replay tidak cocok, `422` aturan/kombinasi tidak valid termasuk aktivasi sumber kosong.

Inbox 0057 tetap di path yang sama. Item baru `event:"rule.matched"|"rule.escalated"`, `kind:"information"`, memiliki `rule_id,menu,object_key,source,priority,value`; `order_id` maupun `request_id` bisa null. Tautan detail aman untuk semua jenis: `GET /api/v1/inbox/{id}`. Jangan membuat tautan WO dari null atau menganggap notifikasi memberikan izin membuka register/bertindak.

## Detail integrasi

- Kolom opsional `object_key` membatasi kondisi pada satu kunci objek persis (misalnya lot), bukan ekspresi. `pic_id` opsional memilih PIC khusus aturan dari akun site; fallback ke PIC 0057 hanya bila kosong. Untuk `recipient:"assigned_role"` tambahkan `role` dari `catalog.roles`. Hanya grant aktif se-site, bukan grant global/lini/station. Pilihan penerima per sumber ada di `sources[].recipients`; jangan menawarkan owner/atasan bila sumber tidak mencatat owner. `sources[].ready:false`: adapter ada, tetapi penetapan site yang sah belum ada. Simpan draf; jangan tawarkan aktivasi. Seluruh izin baca tetap diperiksa saat menentukan penerima **dan saat membuka inbox**.
- Kolom tambahan pada `Rule`: `enabled_since` (awal periode aktif). `POST` sukses bisa diputar ulang dengan key/body/aktor yang sama tanpa menambah versi atau event. `409 RECORD_CHANGED` memerlukan baca ulang, tidak menimpa versi lain. `422 INVALID_NOTIFICATION_RULE` untuk field/operator/satuan/rute yang tidak dikenal; `422 SOURCE_SCOPE_REQUIRED` untuk sumber yang menunggu pemetaan. Pratinjau hanya mengambil sampel objek saat ini; untuk kejadian historis, itu contoh kecocokan, bukan janji memutar ulang saat aktivasi.
- `/history` menampilkan 200 hasil terakhir per site (`id,rule_id,rule_version,menu,event,created_at,result`). `NO_ELIGIBLE_RECIPIENT` disimpan tanpa mengirim. Snapshot penerima tidak ditambah belakangan. Riwayat konfigurasi paginasi di endpoint audit 0057. Status dibaca tetap milik penerima.
- Izin `notification.stock.read`, `.material.read`, `.production.read`, `.quality.read`, `.engineering.read` adalah hak *baca data observasi domain itu*, bukan hak mengubah transaksi. Untuk objek WO, izin WO dari 0057 masih wajib; untuk penggantian, hubungan ke permohonan juga diperiksa. Tidak ada grant baru otomatis. Penetapan lot di `portal.lot_site(lot_code,site_id,verified_until)` harus eksplisit dan belum kedaluwarsa; tidak mencocokkan nama gudang bebas. Model/resep/proses dalam model terkait memakai `portal.model_site(model_revision_id,site_id)`. Provisioning dilakukan oleh admin DB tepercaya; aturan tidak dapat membuat pemetaan atau memberikan hak.
- Jaga `mes-core serve` berjalan untuk tenggat, aktivasi dan eskalasi. Evaluator berkala berjalan tiap 10 detik dan menggunakan kunci transaksi agar beberapa proses tidak membuat duplikat. Perubahan stok/WO/MR/receipt/hasil uji/repair/akun antara putaran juga diamati dalam transaksi sumber; rollback membatalkan sinyal. Kondisi yang menetap hanya sekali per aturan/objek, kecuali eskalasi satu kali. Aktivasi baru memeriksa kondisi saat ini. Kejadian bertanggal hanya setelah aktivasi. Nilai kosong, lot kedaluwarsa, dan hari tanpa pengukuran yang diperlukan tidak dianggap nol. Agregat dashboard memakai hari Jakarta dan semua shift, bukan filter browser. Skala produksi dan SLA bukan hasil uji privat ini.

## QA lokal dari root MES

```powershell
$shared='C:/Users/hexing-9/OpenBot/Shared'
$pkg="$shared/mes-notification-rules-58c6ad58"
$env:QA_BASELINE_0057="$shared/mes-access-inbox-81c122a0/mes-core.exe"
node tests/e2e/notification-catalog.mjs
python tests/e2e/access-inbox.py $pkg 'C:/Program Files/PostgreSQL/18/bin' "$env:TEMP/qa-notification.json" --notification-rules
```

Runner menggunakan akun dan DB temporer; mengulangi pengujian 0057 terlebih dahulu, kemudian tes aturan generik dan matriks setiap menu dalam cluster yang sama. Bukti kedua diberi akhiran `.rules.json`. Argumen bundle + runner browser opsional 0057 tetap dapat dipasang setelah `--notification-rules`. QA UI memakai origin per aktor dan konfigurasi fixture, tidak perlu mengedit paket backend. Tidak perlu kredensial karyawan.
