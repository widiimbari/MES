# 0059 — akses baca WO Planning dan peralihan site

**Kontrak FE.** `GET /api/v1/planning/work-orders?order_no=…`, `GET /api/v1/planning/work-orders/{id}`, daftar unit `{id}/units` serta register `orders`, `wo-routes`, `units` memakai `planning.read` pada site WO yang terverifikasi. Bentuk dan paginasi tidak berubah. Bila tidak terlihat, pencarian tepat mengembalikan `200 {"items":[],"total":0}` dan detail UUID mengembalikan `404` seperti UUID tak dikenal. `GET /access/session` menampilkan `sites[].permissions` dan katalog baru `planning_wo_read`. Tombol transaksi tetap mengikuti pemeriksaan transaksi; jangan gunakan `planning.read` untuk menampilkan tombol penggantian. Penerima penggantian tetap memakai `/{id}/replacement-access`, `can_decide`, dan izin per permohonan. Pembaca Planning saja melihat `replacements:[]` pada unit walau ada permohonan.

**Kontrak audit.** `GET /api/v1/access/sites/{site}/routing-audit` tetap memerlukan `access.audit` di site. `event`, `created_at`, `initial_targets` menjelaskan kejadian dan target awal. `current_status` adalah **status permohonan saat dibaca**; `status` adalah alias kompatibilitas lama dengan makna yang sama. Contoh setelah keputusan: `{"event":"replacement.requested","current_status":"Approved","status":"Approved"}`. FE dapat memakai `current_status` dan fallback `status` untuk paket lama; gunakan judul **Status permohonan saat ini**. Tidak ada field status historis yang disimpulkan dari status kini.

**Asal pemetaan.** `planning.production_orders` tidak menyimpan site otoritatif untuk setiap WO lama. Pemetaan 0057/0058 yang sudah ada dipertahankan. Jangan memakai nama WO, lokasi stasiun uji, grant global, pemohon saat ini, atau satu-satunya site di database sebagai bukti. Untuk WO lain, pengelola migrasi DB mencocokkan UUID dengan penugasan site tertulis dan disetujui pemilik data. Simpan hanya referensi dokumen, bukan data pegawai. Contoh format JSON sintetis (bukan keputusan pemetaan aktual):

```json
[{"order_id":"00000000-0000-4000-8000-000000000001","site_code":"SITE-LATIHAN","reference":"REGISTER-LATIHAN/1"}]
```

1. Jalankan `mes-core preflight-wo` pada DB sasaran sebelum peralihan. Ini hanya membaca. Bila `WO_SITE_REMEDIATION_REQUIRED`, laporkan jumlah, tahan peralihan dan verifikasi semua WO yang belum terikat melalui pemilik data. Tidak ada endpoint portal untuk mengekspor WO tak terpetakan atau mengunggah manifest. Untuk akun baru pembaca Planning, siapkan `portal.account` aktif dan grant **site penuh** `portal.planning_reader` via admin DB tepercaya. Role ini hanya memuat `planning.read`. Role 0058 yang sudah memberi visibilitas WO lewat `replacement.read` mendapat hak baca Planning setara; role global saja tidak memberi akses objek.
2. Bekukan perubahan master WO/site dan grant selama peralihan. Jalankan `mes-core preflight-wo manifest.json` pada salinan privat; hanya `WO_SCOPE_READY` berarti semua WO punya pemetaan yang konsisten. Verifikasi akun di masing-masing site. Jangan lanjut bila bukti lokasi atau grant pembaca yang disetujui belum lengkap.
3. Admin migrasi menjalankan `mes-core migrate manifest.json`. Manifest tidak dapat memindahkan WO yang sudah terikat. Referensi kosong, ID ganda, site/WO asing dan konflik ditolak. Migrasi mengunci tabel dan mengecek ulang seluruh cakupan; penambahan pemetaan beserta catatan bukti (`portal.wo_mapping_evidence`) satu transaksi. Ulang dengan pemetaan sama tidak menggandakan audit. Pemetaan tidak mengubah baris WO, unit, snapshot rute, aturan penerima atau status baca. Bila semua WO sudah terpetakan, `mes-core migrate` cukup. Jangan mengubah migrasi lama.
4. Kedua proses operasional 0059 memeriksa kesiapan sebelum melayani. WO impor yang masuk belakangan tanpa site tetap tersembunyi; restart ditahan hingga `preflight-wo` dan `migrate manifest.json` menyelesaikan remediasi. WO yang dibuat lewat perintah portal yang sah tetap menerima site dalam transaksi pembuatan. Pemetaan membuat data dapat dievaluasi oleh *aturan yang sudah aktif* sesuai kondisi dan izin aslinya; tidak memberi hak/aturan/penerima baru.

## Uji ulang (repo MES, data latihan privat)

```powershell
$shared='C:/Users/hexing-9/OpenBot/Shared'
$env:QA_BASELINE_0056="$shared/mes-copy-optional-69ed3c44/mes-core.exe"
$env:QA_BASELINE_0058="$shared/mes-notification-rules-58c6ad58/mes-core.exe"
python tests/e2e/access-inbox.py "$shared/mes-planning-scope-2e16064e" 'C:/Program Files/PostgreSQL/18/bin' "$env:TEMP/qa-0059.json" --notification-rules --planning-scope
```

Hasil: `.scope.json` (sebelum/sesudah dan batas site), `.json` (transaksi penggantian, audit dan penolakan), `.rules.json` (aturan generik). Tidak memerlukan browser atau perangkat. Dari paket beku, gunakan source dan runner yang ikut dalam ZIP sebagai overlay pada **salinan** repo; jangan mengganti binari paket lama.
