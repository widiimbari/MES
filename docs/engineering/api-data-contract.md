# Kontrak API dan data Engineering MES

| Atribut | Nilai |
| --- | --- |
| Tanggal | 2026-11-27 |
| Versi dokumen | 0.2-draft |
| Status | Draft untuk review PM/BE/FE/QA/Code Reviewer |
| Pemilik | Documentation Engineer (MES Engineering) |
| Basis | Migrasi `0001`–`0042`, `services/runtime/src`, `docs/design/api-core.md` |
| Layanan | `mes-core` pada `http://127.0.0.1:47140` |

Dokumen ini mendokumentasikan **kontrak yang ada di source aktif**. Tidak ada endpoint baru yang diusulkan di sini. Bila source dan dokumen desain berbeda, source menang dan perbedaan dicatat sebagai konflik.

## 1. Aturan umum request

| Aturan | Nilai | Sumber |
| --- | --- | --- |
| Base path | `/api/v1` | `server.rs`, `core/commands.rs` |
| Content type | `application/json` | `core/commands.rs:288-295` |
| Header tulis | `Idempotency-Key: <UUID v4 non-nil>` wajib | `core/commands.rs:226-232` |
| Aktor | `MES_LOCAL_ACTOR` = `login_name` pengguna aktif | `bin/mes-core.rs:171`; `core/commands.rs:236-248` |
| Origin | Hanya origin lokal yang diterima | `server.rs:295-300` |
| Izin | Dicek per command lewat `mes.portal_permissions` | `core/commands.rs:249-252` |
| Transaksi | Satu transaksi per command; receipt + audit ikut commit | `core/commands.rs:235,299-310` |
| Kunci idempotency | `pg_advisory_xact_lock` pada hash key | `core/commands.rs:253-257` |

**Respons galat** selalu berbentuk `{"error":"<KODE>"}`. Sumber: `core/commands.rs:26-28`.

## 2. Katalog endpoint

### 2.1 Baca (GET)

| Endpoint | Isi | Sumber |
| --- | --- | --- |
| `/api/v1/health` | Status layanan (simulator) | `server.rs:397` |
| `/api/v1/database-status` | `204` bila skema siap, `503` bila belum | `registers.rs:23,217-224` |
| `/api/v1/session/permissions` | Array kode izin aktor | `core/commands.rs:555-559` |
| `/api/v1/registers/{name}` | Register generik (lihat §2.3) | `registers.rs:8,230` |
| `/api/v1/engineering/product-families` | `[{code,name}]` keluarga aktif | `registers.rs:9,134-139` |
| `/api/v1/engineering/product-families/{code}` | Satu keluarga | `registers.rs:12,144-149` |
| `/api/v1/engineering/product-categories` | `[{code,name}]` kategori `2100` | `registers.rs:10,140-143` |
| `/api/v1/engineering/choice-lists` | Daftar pilihan aktif | `registers.rs:11` |
| `/api/v1/engineering/meters/{id}` | Detail revisi model | `registers.rs:13,205-216` |
| `/api/v1/engineering/meter-types/{code}` | Revisi terbaru per kode model | `registers.rs:18,199-204` |
| `/api/v1/engineering/meter-specification` | Spesifikasi per `revision`/`type`/`work_order`/`barcode` | `registers.rs:171-192` |
| `/api/v1/engineering/routes/{id}` | Detail rute + langkah + resep + station | `registers.rs:14,157-159` |
| `/api/v1/engineering/station-options` | `{stations:[…],profiles:[…]}` | `registers.rs:15,116-122` |
| `/api/v1/engineering/command-types` | Katalog 27 tipe command | `registers.rs:16,107-109` |
| `/api/v1/engineering/serial-namespaces` | Namespace siap pakai | `registers.rs:17,127-133` |
| `/api/v1/engineering/processes` | Katalog proses (`group`, `q`) | `docs/design/api-core.md:127` |
| `/api/v1/planning/work-orders` | Daftar WO | `registers.rs:20,83-88` |
| `/api/v1/planning/work-orders/{id}` | Detail WO | `registers.rs:21,90-104` |
| `/api/v1/planning/work-orders/{id}/units` | Unit teralokasi (`q`, `barcode`, `serial`) | `core/tracking.rs:231` |
| `/api/v1/planning/material-requests/{id}` | Detail MR | `docs/design/api-core.md:129` |
| `/api/v1/planning/material-requests/{id}/lines` | Baris MR | `docs/design/api-core.md:130` |
| `/api/v1/warehouse/stock-lots` | Stok per lot | `docs/design/api-core.md:131` |
| `/api/v1/warehouse/material-issues/{id}/lines` | Baris pengeluaran | `docs/design/api-core.md:132` |

### 2.2 Tulis (POST/PUT)

| Endpoint | Command internal | Izin | Sumber |
| --- | --- | --- | --- |
| `POST /engineering/meters` | `engineering.add_meter` → `save_product_model` | `engineering.create` / `engineering.edit` | `core/commands.rs:105,184` |
| `POST /engineering/product-master` | `engineering.save_family` | `engineering.{create,edit,delete}` menurut `action` | `core/commands.rs:106,178-183` |
| `POST /engineering/choice-lists` | `engineering.edit_choice_list` | `engineering.{create,edit,delete}` | `core/commands.rs:107,172-177` |
| `POST /engineering/routes/draft` | `engineering.route_draft` | `engineering.create` | `core/commands.rs:108,185` |
| `POST /engineering/routes/edit` | `engineering.edit_route` atau `save_function_plan` | `engineering.edit` / `engineering.release` | `core/commands.rs:110,186-187` |
| `POST /engineering/model-revisions/{id}/release` | `engineering.release_model_bom` | `engineering.release` | `core/commands.rs:111-114,188` |
| `POST /engineering/identity-series` | `engineering.provision_identity_series` | `engineering.create` | `core/commands.rs:109,185` |
| `POST /records/actions` | `mes.record_action` / `engineering.draft_record_action` | domain menurut `source` | `core/commands.rs:104,158-171` |
| `POST /planning/work-orders` | `planning.create_work_order` | `planning.create` | `core/commands.rs:115-118,189` |
| `POST /planning/work-order-drafts` | `planning.create_work_order_draft` | `planning.create` | `core/commands.rs:119-122` |
| `PUT /planning/work-order-drafts/{id}` | `planning.update_work_order_draft` | `planning.edit` | `core/commands.rs:127-130,190` |
| `POST /planning/work-orders/{id}/allocate` | `planning.allocate_work_order` | `planning.create` | `core/commands.rs:123-126,189` |
| `POST /planning/work-order-attributes` | `planning.configure_work_order_attributes` | `planning.{edit,delete}` | `core/commands.rs:131-134,191-195` |
| `POST /planning/material-requests` | `planning.request_material` | `planning.create` | `core/commands.rs:135-138` |
| `POST /warehouse/material-requests/{id}/approve` | `warehouse.approve_material_request` | `warehouse.release` | `core/commands.rs:139-142,196` |
| `POST /warehouse/material-issues` | `warehouse.issue_material` | `warehouse.release` | `core/commands.rs:143-146` |
| `POST /production/material-receipts` | `production.receive_material` | `production.create` | `core/commands.rs:147-150` |
| `POST /production/run-items` | `production.item_operation` | `production.create` | `core/commands.rs:103,197` |
| `POST /station/fixture-runs` | `production.station_fixture` | `production.create` | `core/commands.rs:102,197` |

Endpoint `run-items` dan `fixture-runs` adalah jalur uji station/simulator dan **bukan** kriteria acceptance web.

### 2.3 Register generik

`GET /api/v1/registers/{name}` mengembalikan `{headers:[…], items:[{id, version?, cells:[…]}], page, page_size, total}`. Nama register dibatasi katalog di source; nilai pengguna di-bind, tidak masuk string SQL. Sumber: `registers.rs:230-233`.

| Register | Kolom | Sumber |
| --- | --- | --- |
| `published-models` | Model meter, Nama, Revisi, Kode PLN, Acuan standar dan edisi | `registers.rs:235` |
| `release-recipes` | Resep, Revisi, Jenis uji | `registers.rs:236` |
| `materials` | Material, Nama, Satuan | `registers.rs:237` |
| `wo-routes` | Work order, Rute, Urutan, Kode proses, Flow Control, Revisi rute, Resep uji | `registers.rs:238` |
| `order-options` | Model meter, Rute, Seri identitas, ID revisi model, ID revisi rute, Revisi model, Revisi rute, Kode PLN, Nama lokal, Nama Inggris, Kode kategori, PCB | `registers.rs:240-243` |
| `orders` | Work order, Model meter, Target, Status, Tanggal target selesai, Kode PLN | `registers.rs:244` |
| `requests` | MR Harian, Work order, Tanggal produksi, Target, Status | `registers.rs:245` |
| `stock` | Lot, Material, Lokasi, On-hand, Dicadangkan, Tersedia | `registers.rs:246` |
| `bom` | Model meter, Revisi, Material, Jumlah per meter | `registers.rs:247` |
| `models` | Model produk, Nama, Revisi, Status, Kode PLN, Keluarga produk | `registers.rs:258` |
| `processes` | Kode proses, Nama, Grup proses, Urutan | `registers.rs:259` |
| `routes` | Rute, Revisi, Urutan, Kode proses, Flow Control | `registers.rs:260` |
| `recipes` | Resep, Revisi, Jenis uji, Item uji, Titik uji | `registers.rs:261` |
| `units` | Barcode unit, Nomor seri, Work order, Status | `registers.rs:251` |
| `runs` | Barcode unit, Work order, Station, Siklus uji, Hasil, Rute, Revisi rute, Resep uji | `registers.rs:252` |
| `audit` | Waktu, Aksi, Objek, Pengguna | `registers.rs:263` |

Pagination: `page` mulai 1, `page_size` default 25, batas 100. Sumber: `docs/design/api-core.md:134`.

## 3. Kontrak idempotency

| Situasi | Perilaku | Sumber |
| --- | --- | --- |
| Key bukan UUID / nil | `400 "Supply a UUID Idempotency-Key"` | `core/commands.rs:226-231` |
| Key baru, sukses | Command dijalankan; receipt + audit disimpan dalam transaksi yang sama | `core/commands.rs:299-306` |
| Key sama, command+aktor+payload identik | Receipt lama dikembalikan, tanpa eksekusi ulang | `core/commands.rs:266-276` |
| Key sama, payload/command/aktor beda | `409 "Idempotency key was used for another request"` | `core/commands.rs:267-275` |
| Key sama setelah penolakan validasi/domain | Tidak ada receipt; request dievaluasi ulang dan wajib memberi galat sama selama state belum berubah | `docs/design/api-core.md:41` |

Hash payload: `sha256(convert_to((payload::text::jsonb)::text,'UTF8'))`, sehingga urutan kunci JSON tidak memengaruhi hasil. Sumber: `core/commands.rs:258-263`.

## 4. Pemetaan error

| Kondisi DB/domain | HTTP | Body | Sumber |
| --- | --- | --- | --- |
| `P0002` (no_data_found) | 404 | `Referenced record not found` | `core/commands.rs:33` |
| `CHOICE_LIST_NOT_FOUND` | 404 | kode | `core/commands.rs:34` |
| `RUN_OPERATOR_REQUIRED` | 403 | kode | `core/commands.rs:35` |
| `INVALID_ITEM_OPERATION`, `INVALID_ITEM_OBSERVATION`, `UNSUPPORTED_ITEM_EVALUATOR`, `INVALID_WORK_ORDER`, `INVALID_WORK_ORDER_ATTRIBUTE`, `UNSUPPORTED_FLOW_CONTROL` | 422 | kode | `core/commands.rs:36-37` |
| `INVALID_FUNCTION_PLAN`, `INVALID_PRODUCT_FIELD`, `INVALID_PRODUCT_VALUE`, `INVALID_IDENTITY_SERIES`, `INVALID_CHOICE_LIST` | 422 | kode | `core/commands.rs:38-39` |
| Kode P0001 yang seluruhnya huruf besar/underscore | 409 | kode | `core/commands.rs:40-47` |
| `23505` pada constraint `route_step_active_position` | 409 | `ROUTE_STEP_POSITION_CONFLICT` | `core/commands.rs:48-49` |
| `23505` pada `serial_reservations_serial_key` | 409 | `SERIAL_OUTPUT_ALREADY_RESERVED` | `core/commands.rs:50-51` |
| `23505` lain | 409 | `Document or identifier already exists` | `core/commands.rs:52-57` |
| `21000` | 422 | `Duplicate material line` | `core/commands.rs:58` |
| `23503`/`23514`/`23502` | 422 | `Invalid reference or quantity` | `core/commands.rs:59-64` |
| Kelas `22*` | 422 | `Invalid field value` | `core/commands.rs:65-67` |
| Lainnya | 503 | `Command could not be recorded` | `core/commands.rs:71-75` |

**Konsekuensi desain.** Setiap kode domain yang ditulis sebagai `RAISE EXCEPTION 'KODE_HURUF_BESAR'` otomatis menjadi 409. Karena itu kode validasi baru harus didaftarkan eksplisit bila ingin 422. Ini bukan bug, tetapi wajib diperhatikan saat menambah aturan.

## 5. Bentuk data kunci

### 5.1 Detail model — `GET /engineering/meters/{id}`

| Field | Tipe | Catatan | Sumber |
| --- | --- | --- | --- |
| `id` | number | ID revisi | `registers.rs:209` |
| `code` | string | Kode model | `registers.rs:209` |
| `revision` | number | Nomor revisi | `registers.rs:209` |
| `status` | string | `Draft`/`Released`/`Retired` | `registers.rs:210` |
| `name` | string | Nama lokal | `product_model_fields` |
| `english_name` | string\|null | Nama Inggris | `0027:19-27` |
| `category_code` | string\|null | Kategori `2100` | `0027` |
| `pcb` | string\|null | Teks PCB, ejaan persis | `0032` |
| `spec` | object | Spesifikasi lengkap | `registers.rs:210` |
| `bom_version` | string | Token rilis BOM | `0023`; `registers.rs:210` |
| `bom_write_pending` | bool\|null | Hanya dengan `?bom_review=true` dan status `Draft` | `registers.rs:206-208` |
| `bom` | array | `{material,per_meter,scrap_pct,model_revision_id}` | `registers.rs:210` |
| `routes` | array | `{id,code,revision,status,model_id}` | `registers.rs:211-214` |

### 5.2 Detail rute — `GET /engineering/routes/{id}`

| Field | Tipe | Catatan | Sumber |
| --- | --- | --- | --- |
| `id` | number | ID rute | `0015:26` |
| `edit_version` | number | Wajib dikirim balik saat menulis | `0007:2` |
| `status` | string | `Draft`/`Released`/`Retired` | `0001:385` |
| `steps[]` | array | Hanya `enabled` pada `live_route_detail` | `0015:37` |
| `steps[].position` | number | Urutan | `0001:397` |
| `steps[].flow_control` | number | 0/1/2 | `0001:396` |
| `steps[].required_for_completion` | bool | Wajib untuk rilis | `0001:398` |
| `steps[].allow_retest` | bool | Guard retest, bukan REDOCHECK | `0001:399` |
| `steps[].recipe` | object | `recipe_detail` + `items` + `commands` | `0007:94-102` |
| `steps[].stations[]` | array | `binding_active`, `active`, `profile_status`, `release_blocker` | `0015:26-38` |
| `steps[].recipe.parameters.function_plan` | object | Tiga koleksi + metadata | `0020`, `0039` |

### 5.3 Function Plan — payload `POST /engineering/routes/edit`

```json
{
  "action": "function_plan",
  "route": 41,
  "step": 93,
  "version": 2,
  "plan": {
    "id": "plan-qa",
    "name": "Synthetic FCT",
    "english": "",
    "protocol": "370001",
    "commands": [
      {
        "id": "101",
        "values": {
          "CMDGROUP": "0",
          "Execution Order": "0",
          "Command ID": "QA",
          "Execution Way": "Check",
          "Write Data": "fixture-ok",
          "Wait Time": "0025"
        }
      }
    ],
    "points": [],
    "frames": []
  }
}
```

Contoh di atas memakai nilai sintetis dan berasal dari `docs/design/api-core.md:140-142`.

| Aturan validasi | Nilai | Sumber |
| --- | --- | --- |
| `plan.id` | string 1–128 | `0039:15` |
| `plan.name` | string, trim 1–200 | `0039:16` |
| `plan.protocol` | salah satu 27 kode `3700xx` | `0039:17` |
| Koleksi | array maks 32767 baris | `0039:20` |
| Baris | `id` string 1–128 unik, `values` objek | `0039:20-21` |
| Nilai | semua string | `0039:22` |
| Command ID | wajib tidak kosong | `0039:26` |
| Execution Way | `Run`/`Check`/`Write`/`Read` | `0039:26` |
| CMDGROUP/GROUPINDEX/Execution Order | digit 1–15 bila diisi | `0039:28-30` |

### 5.4 Work Order — `GET /planning/work-orders/{id}`

| Field | Tipe | Catatan | Sumber |
| --- | --- | --- | --- |
| `id` | uuid | ID WO | `registers.rs:26` |
| `order_no` | string | Unik | `0001:461` |
| `order_name` | string\|null | Maks 60 | `0035:21` |
| `order_date` | date\|null | | `0035:9` |
| `expected_date` | date\|null | | `0001:455` |
| `notes` | string\|null | Maks 4000 | `0035:22` |
| `status` | string | `Draft`…`Cancelled` | `0001:458-460` |
| `planned_qty` | number\|null | 1–50000 | `0035:41` |
| `material_qty` | number\|null | ≥ planned | `0001:454` |
| `edit_version` | number | Versi optimistik | `0035:11` |
| `attribute_version` | number | Versi katalog atribut | `0036` |
| `customer_*` | | `customer_id`, `customer_code`, `customer_name` | `registers.rs:29` |
| `model_revision_id`, `model_code`, `model_name` | | | `registers.rs:30` |
| `route_version_id`, `route_code`, `route_revision` | | | `registers.rs:31` |
| `identity_series` | string\|null | | `registers.rs:31` |
| `allocated_count`, `barcode_start`, `barcode_end`, `serial_start`, `serial_end` | | Agregat unit | `registers.rs:32-33` |

### 5.5 Station options — `GET /engineering/station-options`

```json
{
  "stations": [{"id": 1, "code": "ST-01", "name": "Bench 1", "line": "L1"}],
  "profiles": [{"station_id": 1, "id": 4, "code": "PROF-A", "revision": 1, "operation_mode": "MANUAL", "execution_owner": "AGENT_EXECUTED"}]
}
```

Sumber: `registers.rs:116-122`; `0013:1-10`. Hanya pasangan station aktif + profil `Released` yang pernah dipakai bersama pada rute `Released`.

## 6. Aturan revisi dan snapshot

| Aturan | Pernyataan | Sumber |
| --- | --- | --- |
| Insert harus `Draft` | `CREATE_DRAFT_FIRST` | `0002:175-177` |
| `Released`/`Retired` tidak dapat diubah | `RELEASED_VERSION_IMMUTABLE` | `0002:178-183` |
| Satu-satunya transisi | `Released → Retired` tanpa perubahan kolom lain | `0002:179-181` |
| Digest wajib saat `Released` | `RELEASE_DIGEST_REQUIRED` | `0002:186-191` |
| Tidak ada DELETE baris versi | `NO_DATA_DELETION` | `0002:172-174` |
| WO memakai revisi saat dibuat | Divalidasi `Released` saat pembuatan | `0005:31-37`, `0035:51-54` |

Tabel yang memakai `version_guard`: `model_revisions`, `recipe_versions`, `route_versions`, `station_operation_profiles`, `serial_profiles`, `driver_packages`, `agent_releases`. Sumber: `0002:240-250`.

## 7. Snapshot dan readback untuk desktop

Kontrak web berhenti pada data yang akan dikonsumsi desktop. Yang **wajib** benar:

1. WO lama menunjuk `route_version_id` dan `model_revision_id` yang sama setelah rilis baru.
2. `registers/wo-routes` menampilkan revisi rute yang dipakai WO, bukan revisi terbaru.
3. `function_plan` tersimpan dengan ID baris, source ID, urutan CMDGROUP/GROUPINDEX/ID, teks mentah Wait Time, dan metadata.
4. Revisi resep baru dibuat saat simpan; revisi lama tetap ada.

Yang **bukan** kontrak web (OUT OF SCOPE): replay perintah, respons adapter, evaluasi PASS/NG, dispatch item, admission station, throughput.

## 8. Konflik kontrak

| ID | Konflik | Kelas paritas | Bukti | Dampak |
| --- | --- | --- | --- | --- |
| KC-01 | WO hasil pembuatan masih `Draft`; station membutuhkan `Released`/`InProduction` | **P-05**: kontrak rilis eksplisit oleh Planning | `0035:28-83`, `0049`, [P-05](parity-decisions.md#p-05--transisi-status-wo-menggantikan-k-03d-01) | Uji transisi lewat POST dan baca ulang dari server |
| KC-02 | `docs/design/api-core.md:144` menyebut urutan "CMDGROUP, Execution Order, lalu ID"; `0033` menyebut GROUPINDEX sebagai urutan sumber dan Execution Order sebagai alias MES | Belum diverifikasi | `0033:1-2`, `0039:47-50` | Dua dokumen memakai istilah berbeda untuk kolom yang sama |
| KC-03 | `0027:78-80` melewati `sgc`/`krn` untuk profil non-STS; UI mempertahankan nilai draf tetapi payload tidak mengirimnya | Belum diverifikasi | `0027:78-80`; QA SGC/KRN 2026-11-27 | Perlu aturan resmi agar nilai tidak hilang saat bolak-balik profil |
| KC-04 | Pembatalan draf dan rilis merupakan keputusan yang berbeda | Lihat **P-05** untuk rilis | `0010:158-164` | Periksa status dan izin pada aksi masing-masing |

**Keputusan diperlukan:** BE untuk KC-02; PM/BE untuk KC-03. Kontrak rilis untuk KC-01 dan KC-04 ditetapkan di P-05; keputusan ini bukan bukti bahwa alur telah lulus uji.

### 8.1 Kontrak yang sengaja lebih ketat daripada PIMS

Kontrak berikut **bukan** konflik dan **bukan** defect. MES sengaja menolak input yang PIMS terima, karena input itu terbukti menghasilkan data yang tidak dapat dipertanggungjawabkan. Acuan: `parity-decisions.md` §3.

| Kontrak MES | Perilaku PIMS yang tidak diadopsi | ID | Bukti |
| --- | --- | --- | --- |
| `Idempotency-Key` UUID wajib pada setiap POST | POST tanpa kunci; retry dapat menggandakan | PD-07 | `commands.rs:226-232` |
| 409 saat key sama + payload beda | Tidak ada deteksi duplikat | PD-07 | `commands.rs:264-276` |
| `ROUTE_STEP_POSITION_CONFLICT` / `UNIQUE (route_version_id, process_id)` | Dua langkah di posisi dan kode sama | PD-01 | `0001:403`, `0023:65`, `commands.rs:48-49` |
| `REQUIRED_STEP_RECIPE_MISSING` untuk PASS tanpa resep | PASS tanpa evaluator | PD-03 | `0024:2-15` |
| Batas panjang dihitung UTF-16 | Server dan form memakai satuan berbeda | PD-05 | `0031:3-6` |
| `SERIAL_NAMESPACE_RANGE_CONFLICT` | Rentang serial bertumpuk diterima | PD-06 | `0029:40-44` |
| 409 pada token versi basi | Penulisan terakhir menang diam-diam | PD-08 | `0025:31`, `0007:120` |
| Rute/plan hanya tersimpan lewat POST eksplisit | Plan IEC dibuat otomatis saat Update | PD-04 | `0020:34-35` |

Klien yang menganggap salah satu respons di atas sebagai bug **salah**. Respons itu adalah kontrak.

## 9. Belum diverifikasi

1. Perilaku `GET /engineering/choice-lists` untuk daftar yang diarsipkan (apakah tetap muncul).
2. Kontrak lengkap `product-master` untuk semua `action` (`create`, `rename`, `field`, `remove_field`, `archive`).
3. Semantik `bom_write_pending = null` pada kondisi izin tidak mencukupi.
4. Kontrak pagination pada register yang memakai `q` + filter sekaligus untuk semua nama register.

## 10. Sumber

- `services/runtime/src/core/commands.rs`
- `services/runtime/src/registers.rs`
- `services/runtime/src/server.rs`
- `services/runtime/src/core/tracking.rs`
- `services/runtime/src/bin/mes-core.rs`
- `services/runtime/migrations/0001`, `0002`, `0004`, `0005`, `0007`, `0010`, `0012`, `0013`, `0015`, `0020`, `0023`, `0025`, `0027`, `0029`, `0031`, `0032`, `0033`, `0034`, `0035`, `0036`, `0037`, `0039`, `0040`, `0041`, `0042`
- `docs/design/api-core.md`, `docs/design/function-plan-command-types.md`
- `C:\Users\hexing-9\OpenBot\Shared\qa-mes-web-scope-20261127\qa-scope-contract-20261127.md`
