use super::{Error, Reply, Server, bad, conflict};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use mes_runtime::{identifier, now, serial};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{Row, any::AnyRow};

use mes_runtime::meter_ratings::Ratings;

#[derive(Serialize, Deserialize)]
pub(super) struct MeterType {
    code: String,
    model: String,
    phases: i64,
    profile: String,
    specification: String,
    ratings: Option<Ratings>,
}

const TYPES: &str = "SELECT t.*, r.details FROM mes_demo_meter_types t LEFT JOIN mes_meter_ratings r ON r.meter_type=t.code";

fn meter(row: &AnyRow) -> Result<MeterType, Error> {
    let ratings = row
        .try_get::<Option<String>, _>("details")?
        .as_deref()
        .map(serde_json::from_str)
        .transpose()
        .map_err(|_| {
            Error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Data spesifikasi model tidak dapat dibaca".into(),
            )
        })?;
    Ok(MeterType {
        ratings,
        code: row.get("code"),
        model: row.get("model"),
        phases: row.get("phases"),
        profile: row.get("profile"),
        specification: row.get("specification"),
    })
}

pub(super) async fn types(State(s): State<Server>) -> Reply {
    let rows = sqlx::query(&format!("{TYPES} ORDER BY t.code"))
        .fetch_all(&s.db)
        .await?;
    Ok(Json(json!(
        rows.iter().map(meter).collect::<Result<Vec<_>, _>>()?
    )))
}

pub(super) async fn add_type(State(s): State<Server>, Json(t): Json<MeterType>) -> Reply {
    if !identifier(&t.code)
        || t.model.trim().is_empty()
        || t.model.len() > 80
        || !matches!(t.phases, 1 | 3)
        || !matches!(t.profile.as_str(), "STS" | "NON_STS")
        || t.specification.len() > 1000
    {
        return Err(bad(
            "Periksa kode tipe, model, fase, profil serial, dan spesifikasi",
        ));
    }
    let ratings = t
        .ratings
        .as_ref()
        .ok_or_else(|| bad("Lengkapi spesifikasi teknik model meter"))?;
    ratings.check(t.phases, &t.profile).map_err(bad)?;
    let mut tx = s.db.begin().await?;
    let inserted = sqlx::query("INSERT INTO mes_demo_meter_types(code,model,phases,profile,specification) VALUES($1,$2,$3,$4,$5) ON CONFLICT(code) DO NOTHING")
        .bind(&t.code).bind(t.model.trim()).bind(t.phases).bind(&t.profile).bind(t.specification.trim())
        .execute(&mut *tx).await?.rows_affected();
    if inserted == 0 {
        return Err(conflict("Kode tipe meter sudah digunakan"));
    }
    sqlx::query("INSERT INTO mes_meter_ratings(meter_type,details) VALUES($1,$2)")
        .bind(&t.code)
        .bind(json!(ratings).to_string())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({"code":t.code})))
}

#[derive(Deserialize)]
pub(super) struct NewOrder {
    wo: String,
    meter_type: String,
    quantity: i64,
}

pub(super) async fn create_order(State(s): State<Server>, Json(input): Json<NewOrder>) -> Reply {
    if !identifier(&input.wo)
        || !identifier(&input.meter_type)
        || !(1..=50_000).contains(&input.quantity)
    {
        return Err(bad("Isi WO, tipe meter dan kuantitas 1–50.000"));
    }
    let mut tx = s.db.begin().await?;
    let t = sqlx::query(&format!("{TYPES} WHERE t.code=$1"))
        .bind(&input.meter_type)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| bad("Tipe meter belum terdaftar"))?;
    let t = meter(&t)?;
    let fresh = sqlx::query(
        "INSERT INTO mes_demo_orders(code,model) VALUES($1,$2) ON CONFLICT(code) DO NOTHING",
    )
    .bind(&input.wo)
    .bind(&t.model)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if fresh == 0 {
        let old =
            sqlx::query("SELECT meter_type,quantity FROM mes_demo_planned_orders WHERE wo=$1")
                .bind(&input.wo)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| {
                    conflict("Nomor WO sudah digunakan untuk registrasi unit sebelumnya")
                })?;
        if old.get::<String, _>("meter_type") != t.code
            || old.get::<i64, _>("quantity") != input.quantity
        {
            return Err(conflict("WO ini sudah tersimpan dengan data yang berbeda"));
        }
    } else {
        sqlx::query("INSERT INTO mes_demo_planned_orders(wo,meter_type,quantity) VALUES($1,$2,$3)")
            .bind(&input.wo)
            .bind(&t.code)
            .bind(input.quantity)
            .execute(&mut *tx)
            .await?;
        let mut seq: i64 =
            sqlx::query_scalar("UPDATE mes_demo_counter SET seq=seq WHERE id=1 RETURNING seq")
                .fetch_one(&mut *tx)
                .await?;
        let created = now();
        let mut allocated = 0;
        while allocated < input.quantity {
            seq += 1;
            let number =
                serial(seq, &t.profile).map_err(|_| conflict("Rentang serial simulasi habis"))?;
            let barcode = format!("SIM-B-{seq:08}");
            let count = sqlx::query("INSERT INTO mes_demo_units(barcode,wo,serial,profile,created) VALUES($1,$2,$3,$4,$5) ON CONFLICT(barcode) DO NOTHING")
                .bind(barcode).bind(&input.wo).bind(number).bind(&t.profile).bind(created)
                .execute(&mut *tx).await.map_err(super::allocation_error)?.rows_affected();
            allocated += count as i64;
        }
        sqlx::query("UPDATE mes_demo_counter SET seq=$1 WHERE id=1")
            .bind(seq)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(Json(json!({"wo":input.wo})))
}

const ORDERS: &str = "SELECT o.wo,o.quantity,t.*,r.details FROM mes_demo_planned_orders o JOIN mes_demo_meter_types t ON t.code=o.meter_type LEFT JOIN mes_meter_ratings r ON r.meter_type=t.code";

fn summary(row: &AnyRow) -> Result<serde_json::Value, Error> {
    Ok(
        json!({"wo":row.get::<String,_>("wo"), "quantity":row.get::<i64,_>("quantity"), "meter":meter(row)?}),
    )
}
pub(super) async fn orders(State(s): State<Server>) -> Reply {
    let rows = sqlx::query(&format!("{ORDERS} ORDER BY o.wo"))
        .fetch_all(&s.db)
        .await?;
    Ok(Json(json!(
        rows.iter().map(summary).collect::<Result<Vec<_>, _>>()?
    )))
}

#[derive(Deserialize)]
pub(super) struct Page {
    offset: Option<i64>,
    page: Option<u32>,
    page_size: Option<u32>,
    #[serde(default)]
    q: String,
    #[serde(default)]
    value: String,
    column: Option<String>,
}
pub(super) async fn order(
    State(s): State<Server>,
    Path(wo): Path<String>,
    Query(page): Query<Page>,
) -> Reply {
    // Offset-based clients keep their original batch size.
    let size = page.page_size.unwrap_or(if page.page.is_none() { 50 } else { 25 });
    let number = page.page.unwrap_or(1);
    let column = page.column.as_deref().unwrap_or("barcode");
    if !(1..=100).contains(&size) || number == 0 || page.offset.is_some_and(|n| n<0)
        || (page.offset.is_some() && page.page.is_some()) || !matches!(column, "barcode" | "serial")
        || page.q.len()>640 || page.value.len()>640 {
        return Err(bad("Parameter halaman tidak valid"));
    }
    let offset = page.offset.unwrap_or(i64::from(number - 1) * i64::from(size));
    let row = sqlx::query(&format!("{ORDERS} WHERE o.wo=$1"))
        .bind(&wo)
        .fetch_optional(&s.db)
        .await?
        .ok_or_else(|| Error(StatusCode::NOT_FOUND, "WO terencana tidak ditemukan".into()))?;
    fn contains(input: &str) -> String {
        let escaped = input.trim().to_lowercase().replace('!', "!!").replace('%', "!%").replace('_', "!_");
        format!("%{escaped}%")
    }
    let search = contains(&page.q);
    let filter = contains(&page.value);
    let predicate = format!("FROM mes_demo_units WHERE wo=$1 AND (lower(barcode) LIKE $2 ESCAPE '!' OR lower(serial) LIKE $2 ESCAPE '!') AND lower({column}) LIKE $3 ESCAPE '!'");
    let total: i64 = sqlx::query_scalar(&format!("SELECT count(*) {predicate}"))
        .bind(&wo).bind(&search).bind(&filter).fetch_one(&s.db).await?;
    let units = sqlx::query(&format!("SELECT barcode,serial {predicate} ORDER BY barcode LIMIT $4 OFFSET $5"))
        .bind(&wo).bind(&search).bind(&filter).bind(i64::from(size)).bind(offset)
        .fetch_all(&s.db).await?;
    let units: Vec<_> = units.iter().map(|u| json!({"barcode":u.get::<String,_>("barcode"), "serial":u.get::<String,_>("serial")})).collect();
    Ok(Json(json!({"order":summary(&row)?,"units":units,"total":total,"page_size":size,"offset":offset})))
}
