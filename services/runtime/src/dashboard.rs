use axum::{Json, Router, extract::{Query, State}, http::StatusCode, routing::get};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;

pub fn routes<S>(db: Option<PgPool>) -> Router<S> {
    Router::new().route("/api/v1/dashboard", get(read)).with_state(db)
}

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct Filters {
    date: Option<String>,
    shift: Option<String>,
    q: String,
    column: usize,
    value: String,
    page: Option<u32>,
    page_size: Option<u32>,
}

async fn read(State(db): State<Option<PgPool>>, Query(p): Query<Filters>)
    -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let bad = || (StatusCode::BAD_REQUEST, Json(json!({"error":"Invalid dashboard filters"})));
    let page = p.page.unwrap_or(1);
    let size = p.page_size.unwrap_or(25);
    if page == 0 || !(1..=100).contains(&size) || p.column >= 6
        || p.q.len() > 256 || p.value.len() > 256 || p.shift.as_ref().is_some_and(|s| s.len()>256)
        || p.date.as_ref().is_some_and(|d| d.len()!=10 || !d.bytes().enumerate().all(|(i,b)|
            if i==4 || i==7 { b==b'-' } else { b.is_ascii_digit() })) {
        return Err(bad());
    }
    let db = db.ok_or_else(|| (StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({"error":"Hubungkan database PostgreSQL MES untuk melihat dashboard."}))))?;
    let row: String = sqlx::query_scalar(include_str!("dashboard.sql"))
        .bind(p.date).bind(p.shift).bind(p.q.trim()).bind((p.column+1) as i32).bind(p.value.trim())
        .bind(i64::from(size)).bind(i64::from(page-1)*i64::from(size)).fetch_one(&db).await
        .map_err(|err| {
            if err.as_database_error().and_then(|e| e.code()).is_some_and(|s| matches!(s.as_ref(),"22007"|"22008")) {
                bad()
            } else {
                (StatusCode::SERVICE_UNAVAILABLE,Json(json!({"error":"Data dashboard belum tersedia dari PostgreSQL."})))
            }
        })?;
    Ok(Json(serde_json::from_str(&row).expect("PostgreSQL generated JSON")))
}
