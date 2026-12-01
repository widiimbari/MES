use super::{Error, Reply, Server, bad, conflict};
use axum::{
    Json,
    extract::{Path, State},
};
use mes_runtime::{identifier, now};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{Any, Row, Transaction};
use std::collections::{BTreeMap, BTreeSet};

type Tx<'a> = Transaction<'a, Any>;
type Counts = BTreeMap<String, f64>;
pub(super) fn fixed(q: f64) -> Result<i64, Error> {
    let scaled = q * 10_000.0;
    if !q.is_finite()
        || !(0.0..=99_999_999.9999).contains(&q)
        || (scaled - scaled.round()).abs() > 0.0002
    {
        return Err(bad(
            "Jumlah harus nonnegatif dan maksimal empat angka desimal",
        ));
    }
    Ok(scaled.round() as i64)
}
fn qty(n: i64) -> f64 {
    n as f64 / 10_000.0
}
fn decode<T: serde::de::DeserializeOwned>(s: String) -> Result<T, Error> {
    serde_json::from_str(&s).map_err(|_| conflict("Data dokumen tersimpan tidak dapat dibaca"))
}
#[derive(Deserialize)]
pub(super) struct Master {
    code: String,
    name: String,
    uom: String,
}
pub(super) async fn add_material(State(s): State<Server>, Json(m): Json<Master>) -> Reply {
    if !identifier(&m.code)
        || m.name.trim().is_empty()
        || m.name.len() > 160
        || m.uom.trim().is_empty()
        || m.uom.len() > 24
    {
        return Err(bad("Isi kode, nama material, dan satuan"));
    }
    let row = sqlx::query(
        "INSERT INTO mes_raw_material(code,name,uom) VALUES($1,$2,$3) ON CONFLICT(code) DO NOTHING",
    )
    .bind(&m.code)
    .bind(m.name.trim())
    .bind(m.uom.trim())
    .execute(&s.db)
    .await?;
    if row.rows_affected() == 0 {
        return Err(conflict("Kode material sudah digunakan"));
    }
    Ok(Json(json!({"code":m.code})))
}
pub(super) async fn stock(State(s): State<Server>) -> Reply {
    let rows = sqlx::query("SELECT * FROM mes_raw_material ORDER BY code")
        .fetch_all(&s.db)
        .await?;
    Ok(Json(json!(rows.iter().map(|r|json!({"code":r.get::<String,_>("code"),"name":r.get::<String,_>("name"),"uom":r.get::<String,_>("uom"),"on_hand":qty(r.get("on_hand")),"available":qty(r.get::<i64,_>("on_hand")-r.get::<i64,_>("reserved")),"held":qty(r.get("held")),"rejected":qty(r.get("rejected")),"reserved":qty(r.get("reserved")),"production":qty(r.get("production"))})).collect::<Vec<_>>())))
}
pub(super) async fn movements(State(s): State<Server>) -> Reply {
    let rows=sqlx::query("SELECT m.*,s.uom FROM mes_raw_movement m JOIN mes_raw_material s ON s.code=m.material ORDER BY created DESC,document,kind,material").fetch_all(&s.db).await?;
    Ok(Json(json!(rows.iter().map(|r|json!({"document":r.get::<String,_>("document"),"kind":r.get::<String,_>("kind"),"code":r.get::<String,_>("material"),"uom":r.get::<String,_>("uom"),"created":r.get::<i64,_>("created"),"on_hand":qty(r.get("on_hand")),"held":qty(r.get("held")),"rejected":qty(r.get("rejected")),"reserved":qty(r.get("reserved")),"production":qty(r.get("production"))})).collect::<Vec<_>>())))
}
#[derive(Default)]
pub(super) struct Change {
    pub on_hand: i64,
    pub reserved: i64,
    pub production: i64,
    pub held: i64,
    pub rejected: i64,
}
pub(super) async fn post(
    tx: &mut Tx<'_>,
    doc: &str,
    kind: &str,
    code: &str,
    d: Change,
) -> Result<(), Error> {
    let n=sqlx::query("UPDATE mes_raw_material SET on_hand=on_hand+$2,reserved=reserved+$3,production=production+$4,held=held+$5,rejected=rejected+$6 WHERE code=$1 AND on_hand+$2>=reserved+$3 AND reserved+$3>=0")
        .bind(code).bind(d.on_hand).bind(d.reserved).bind(d.production).bind(d.held).bind(d.rejected).execute(&mut **tx).await?.rows_affected();
    if n == 0 {
        return Err(conflict(&format!(
            "Saldo tersedia tidak cukup atau material {code} belum terdaftar"
        )));
    }
    sqlx::query("INSERT INTO mes_raw_movement(document,kind,material,created,on_hand,reserved,production,held,rejected) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)")
        .bind(doc).bind(kind).bind(code).bind(now()).bind(d.on_hand).bind(d.reserved).bind(d.production).bind(d.held).bind(d.rejected).execute(&mut **tx).await?;
    Ok(())
}
#[derive(Serialize, Deserialize, PartialEq, Clone)]
pub(super) struct Component {
    pub code: String,
    pub per_meter: f64,
    #[serde(default)]
    pub scrap_pct: f64,
    #[serde(default)]
    pub consumable: bool,
}
#[derive(Deserialize)]
pub(super) struct BomEdit {
    revision: i64,
    lines: Vec<Component>,
}
pub(super) async fn bom(State(s): State<Server>, Path(meter): Path<String>) -> Reply {
    let row = sqlx::query(
        "SELECT revision,lines FROM mes_raw_bom WHERE meter_type=$1 ORDER BY revision DESC LIMIT 1",
    )
    .bind(&meter)
    .fetch_optional(&s.db)
    .await?;
    Ok(Json(match row {
        Some(r) => {
            json!({"meter_type":meter,"revision":r.get::<i64,_>("revision"),"lines":decode::<Value>(r.get("lines"))?})
        }
        None => json!({"meter_type":meter,"revision":0,"lines":[]}),
    }))
}
pub(super) async fn save_bom(
    State(s): State<Server>,
    Path(meter): Path<String>,
    Json(edit): Json<BomEdit>,
) -> Reply {
    let mut tx = s.db.begin().await?;
    if sqlx::query("UPDATE mes_demo_meter_types SET code=code WHERE code=$1")
        .bind(&meter)
        .execute(&mut *tx)
        .await?
        .rows_affected()
        == 0
    {
        return Err(bad("Tipe meter belum terdaftar di Engineering"));
    }
    let revision: i64 =
        sqlx::query_scalar("SELECT COALESCE(MAX(revision),0) FROM mes_raw_bom WHERE meter_type=$1")
            .bind(&meter)
            .fetch_one(&mut *tx)
            .await?;
    if revision != edit.revision {
        return Err(conflict("Revisi BOM sudah berubah. Muat ulang BOM"));
    }
    if edit.lines.is_empty() {
        return Err(bad("Isi minimal satu komponen BOM"));
    }
    let mut seen = BTreeSet::new();
    for l in &edit.lines {
        if fixed(l.per_meter)? == 0
            || !l.scrap_pct.is_finite()
            || !(0.0..=999.99).contains(&l.scrap_pct)
            || (l.scrap_pct * 100.0 - (l.scrap_pct * 100.0).round()).abs() > 0.00001
            || !seen.insert(&l.code)
        {
            return Err(bad(
                "Periksa kuantitas, persentase scrap, dan komponen duplikat",
            ));
        }
        let n: i64 = sqlx::query_scalar("SELECT count(*) FROM mes_raw_material WHERE code=$1")
            .bind(&l.code)
            .fetch_one(&mut *tx)
            .await?;
        if n == 0 {
            return Err(bad("Komponen harus berasal dari master material"));
        }
    }
    sqlx::query("INSERT INTO mes_raw_bom(meter_type,revision,lines) VALUES($1,$2,$3)")
        .bind(&meter)
        .bind(revision + 1)
        .bind(json!(edit.lines).to_string())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({"revision":revision+1})))
}
pub(super) async fn requirements(
    tx: &mut Tx<'_>,
    meter: &str,
    target: i64,
) -> Result<(i64, Vec<super::material_releases::Material>), Error> {
    let row = sqlx::query(
        "SELECT revision,lines FROM mes_raw_bom WHERE meter_type=$1 ORDER BY revision DESC LIMIT 1",
    )
    .bind(meter)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| bad("Lengkapi BOM tipe meter sebelum membuat MR"))?;
    let mut lines = Vec::new();
    for l in decode::<Vec<Component>>(row.get("lines"))? {
        let base = i128::from(fixed(l.per_meter)?) * i128::from(target);
        let scaled = (base * (10_000 + (l.scrap_pct * 100.0).round() as i128) + 9_999) / 10_000;
        if scaled > 999_999_999_999 {
            return Err(bad(
                "Jumlah kebutuhan material melebihi kapasitas simulator",
            ));
        }
        let uom = sqlx::query_scalar("SELECT uom FROM mes_raw_material WHERE code=$1")
            .bind(&l.code)
            .fetch_one(&mut **tx)
            .await?;
        lines.push(super::material_releases::Material {
            code: l.code,
            uom,
            qty: qty(scaled as i64),
        });
    }
    lines.sort_by(|a, b| a.code.cmp(&b.code));
    Ok((row.get("revision"), lines))
}
#[derive(Deserialize)]
pub(super) struct Receipt {
    #[serde(default)]
    po: String,
    code: String,
    supplier: String,
    ordered: Counts,
}
#[derive(Serialize, Deserialize, PartialEq)]
pub(super) struct Quality {
    accepted: f64,
    held: f64,
    rejected: f64,
    #[serde(default)]
    sample: f64,
}
pub(super) async fn register_receipt(State(s): State<Server>, Json(input): Json<Receipt>) -> Reply {
    if !identifier(&input.code)
        || input.supplier.trim().is_empty()
        || input.supplier.len() > 160
        || input.ordered.is_empty()
    {
        return Err(bad("Isi nomor surat jalan, pemasok dan material"));
    }
    let mut tx = s.db.begin().await?;
    for (code, q) in &input.ordered {
        if fixed(*q)? == 0 {
            return Err(bad("Jumlah pesanan harus positif"));
        }
        let n: i64 = sqlx::query_scalar("SELECT count(*) FROM mes_raw_material WHERE code=$1")
            .bind(code)
            .fetch_one(&mut *tx)
            .await?;
        if n == 0 {
            return Err(bad("Material belum terdaftar"));
        }
    }
    if input.po.len() > 100 {
        return Err(bad("Nomor PO terlalu panjang"));
    }
    for code in input.ordered.keys() {
        let n: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM mes_raw_supplier_material WHERE supplier=$1 AND material=$2",
        )
        .bind(&input.supplier)
        .bind(code)
        .fetch_one(&mut *tx)
        .await?;
        if n == 0 {
            return Err(bad("Material belum terdaftar untuk pemasok tersebut"));
        }
    }
    let ordered = json!(input.ordered).to_string();
    let r=sqlx::query("INSERT INTO mes_raw_receipt(code,supplier,status,ordered,po) VALUES($1,$2,'DRAFT',$3,$4) ON CONFLICT(code) DO NOTHING")
        .bind(&input.code).bind(input.supplier.trim()).bind(&ordered).bind(input.po.trim()).execute(&mut *tx).await?;
    if r.rows_affected() == 0 {
        let old = sqlx::query("SELECT supplier,ordered,po FROM mes_raw_receipt WHERE code=$1")
            .bind(&input.code)
            .fetch_one(&mut *tx)
            .await?;
        if old.get::<String, _>("po") != input.po.trim()
            || old.get::<String, _>("supplier") != input.supplier.trim()
            || old.get::<String, _>("ordered") != ordered
        {
            return Err(conflict("Surat jalan sudah terdaftar dengan isi berbeda"));
        }
    }
    tx.commit().await?;
    Ok(Json(json!({"code":input.code})))
}
pub(super) async fn receipts(State(s): State<Server>) -> Reply {
    let rows = sqlx::query("SELECT * FROM mes_raw_receipt ORDER BY code DESC")
        .fetch_all(&s.db)
        .await?;
    let mut list = Vec::new();
    for r in rows {
        list.push(json!({"code":r.get::<String,_>("code"),"supplier":r.get::<String,_>("supplier"),"po":r.get::<String,_>("po"),"status":r.get::<String,_>("status"),"ordered":decode::<Value>(r.get("ordered"))?,"delivered":decode::<Value>(r.get("delivered"))?,"quality":decode::<Value>(r.get("quality"))?}));
    }
    Ok(Json(json!(list)))
}
async fn lock_receipt(tx: &mut Tx<'_>, code: &str) -> Result<sqlx::any::AnyRow, Error> {
    sqlx::query("UPDATE mes_raw_receipt SET status=status WHERE code=$1 RETURNING status,ordered,delivered,quality").bind(code).fetch_optional(&mut **tx).await?.ok_or_else(||bad("Surat jalan tidak ditemukan"))
}
pub(super) async fn check_quantity(
    State(s): State<Server>,
    Path(code): Path<String>,
    Json(counts): Json<Counts>,
) -> Reply {
    let mut tx = s.db.begin().await?;
    let row = lock_receipt(&mut tx, &code).await?;
    let ordered: Counts = decode(row.get("ordered"))?;
    if !ordered.keys().eq(counts.keys()) {
        return Err(bad("Periksa semua baris surat jalan"));
    }
    for q in counts.values() {
        fixed(*q)?;
    }
    let doc = json!(counts).to_string();
    if row.get::<String, _>("status") == "COMPLETED" && row.get::<String, _>("delivered") != doc {
        return Err(conflict("IQC sudah selesai"));
    }
    if row.get::<String, _>("status") != "COMPLETED" {
        sqlx::query("UPDATE mes_raw_receipt SET delivered=$1,status='QTY_CHECKED' WHERE code=$2")
            .bind(doc)
            .bind(&code)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(Json(json!({"code":code})))
}
pub(super) async fn check_quality(
    State(s): State<Server>,
    Path(code): Path<String>,
    Json(items): Json<BTreeMap<String, Quality>>,
) -> Reply {
    let mut tx = s.db.begin().await?;
    let row = lock_receipt(&mut tx, &code).await?;
    let status: String = row.get("status");
    let doc = json!(items).to_string();
    if status == "COMPLETED" {
        if doc != row.get::<String, _>("quality") {
            return Err(conflict("Hasil IQC sudah final"));
        }
    } else {
        if status != "QTY_CHECKED" {
            return Err(bad("Selesaikan pemeriksaan jumlah dahulu"));
        }
        let delivered: Counts = decode(row.get("delivered"))?;
        if !items.keys().eq(delivered.keys()) {
            return Err(bad("Periksa semua material kiriman"));
        }
        for (material, v) in items {
            let (accepted, held, rejected) =
                (fixed(v.accepted)?, fixed(v.held)?, fixed(v.rejected)?);
            let count = fixed(delivered[&material])?;
            if accepted + held + rejected != count || fixed(v.sample)? > count {
                return Err(bad(
                    "Diterima, hold dan reject harus sama dengan jumlah fisik; sampel maksimal jumlah fisik",
                ));
            }
            post(
                &mut tx,
                &code,
                "INCOMING_IQC",
                &material,
                Change {
                    on_hand: accepted,
                    held,
                    rejected,
                    ..Default::default()
                },
            )
            .await?;
        }
        sqlx::query("UPDATE mes_raw_receipt SET quality=$1,status='COMPLETED' WHERE code=$2")
            .bind(doc)
            .bind(&code)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(Json(json!({"code":code})))
}
#[derive(Deserialize)]
pub(super) struct Supplier {
    code: String,
    name: String,
    materials: BTreeSet<String>,
}
pub(super) async fn save_supplier(State(s): State<Server>, Json(input): Json<Supplier>) -> Reply {
    if !identifier(&input.code)
        || input.name.trim().is_empty()
        || input.name.len() > 160
        || input.materials.is_empty()
    {
        return Err(bad("Isi pemasok dan material yang dipasok"));
    }
    let mut tx = s.db.begin().await?;
    sqlx::query(
        "INSERT INTO mes_raw_supplier(code,name) VALUES($1,$2) ON CONFLICT(code) DO NOTHING",
    )
    .bind(&input.code)
    .bind(input.name.trim())
    .execute(&mut *tx)
    .await?;
    let name: String = sqlx::query_scalar("SELECT name FROM mes_raw_supplier WHERE code=$1")
        .bind(&input.code)
        .fetch_one(&mut *tx)
        .await?;
    if name != input.name.trim() {
        return Err(conflict("Kode pemasok sudah terikat ke nama lain"));
    }
    for code in input.materials {
        let valid: i64 = sqlx::query_scalar("SELECT count(*) FROM mes_raw_material WHERE code=$1")
            .bind(&code)
            .fetch_one(&mut *tx)
            .await?;
        if valid == 0 {
            return Err(bad("Pilih material dari master"));
        }
        sqlx::query("INSERT INTO mes_raw_supplier_material(supplier,material) VALUES($1,$2) ON CONFLICT(supplier,material) DO NOTHING").bind(&input.code).bind(code).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(Json(json!({"code":input.code})))
}
pub(super) async fn suppliers(State(s): State<Server>) -> Reply {
    let rows=sqlx::query("SELECT s.code,s.name,m.material FROM mes_raw_supplier s JOIN mes_raw_supplier_material m ON m.supplier=s.code ORDER BY s.code,m.material").fetch_all(&s.db).await?;
    let mut grouped = BTreeMap::new();
    for r in rows {
        grouped
            .entry((r.get::<String, _>("code"), r.get::<String, _>("name")))
            .or_insert_with(Vec::new)
            .push(r.get::<String, _>("material"));
    }
    Ok(Json(json!(
        grouped
            .into_iter()
            .map(|((code, name), materials)| json!({"code":code,"name":name,"materials":materials}))
            .collect::<Vec<_>>()
    )))
}
