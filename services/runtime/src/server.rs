#[path = "planning.rs"]
mod planning;
#[path = "material_releases.rs"]
mod material_releases;
#[path = "raw_material.rs"]
mod raw_material;
#[path = "core/commands.rs"]
mod core_commands;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Request, State},
    http::{StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use mes_runtime::{connect, identifier, now, port, serial, sqlite_url};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{AnyPool, Row};
use std::{env, path::PathBuf};
use uuid::Uuid;
#[derive(Clone)]
struct Server {
    db: AnyPool,
    trace_db: Option<sqlx::PgPool>,
    portal: PathBuf,
    authority: String,
}
struct Error(StatusCode, String);
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error":self.1}))).into_response()
    }
}
impl From<sqlx::Error> for Error {
    fn from(_: sqlx::Error) -> Self {
        Self(
            StatusCode::SERVICE_UNAVAILABLE,
            "Penyimpanan belum tersedia".into(),
        )
    }
}
fn allocation_error(e: sqlx::Error) -> Error {
    if e.as_database_error().is_some_and(|db| db.is_unique_violation()) {
        return conflict("Alokasi dihentikan karena nomor sudah terdaftar. Periksa riwayat nomor sebelum mencoba kembali");
    }
    e.into()
}
fn bad(s: &str) -> Error {
    Error(StatusCode::BAD_REQUEST, s.into())
}
fn conflict(s: &str) -> Error {
    Error(StatusCode::CONFLICT, s.into())
}
type Reply = Result<Json<Value>, Error>;
#[derive(Deserialize)]
struct Register {
    wo: String,
    model: String,
    barcode: String,
    profile: String,
}
async fn register(State(s): State<Server>, Json(u): Json<Register>) -> Reply {
    if !identifier(&u.wo)
        || !identifier(&u.barcode)
        || u.model.trim().is_empty()
        || u.model.len() > 80
        || !matches!(u.profile.as_str(), "STS" | "NON_STS")
    {
        return Err(bad("Periksa WO, barcode, model dan profil serial"));
    }
    let mut tx = s.db.begin().await?;
    sqlx::query(
        "INSERT INTO mes_demo_orders(code,model) VALUES($1,$2) ON CONFLICT(code) DO NOTHING",
    )
    .bind(&u.wo)
    .bind(&u.model)
    .execute(&mut *tx)
    .await?;
    let model: String = sqlx::query_scalar("SELECT model FROM mes_demo_orders WHERE code=$1")
        .bind(&u.wo)
        .fetch_one(&mut *tx)
        .await?;
    if model != u.model {
        return Err(conflict("WO sudah terikat ke model lain"));
    }
    // Lock the allocator before checking the barcode so a replay cannot consume a number.
    sqlx::query("UPDATE mes_demo_counter SET seq=seq WHERE id=1")
        .execute(&mut *tx)
        .await?;
    let old = sqlx::query("SELECT wo,serial,profile FROM mes_demo_units WHERE barcode=$1")
        .bind(&u.barcode)
        .fetch_optional(&mut *tx)
        .await?;
    let number = if let Some(row) = old {
        if row.get::<String, _>("wo") != u.wo || row.get::<String, _>("profile") != u.profile {
            return Err(conflict("Barcode sudah terikat ke WO atau profil lain"));
        }
        row.get("serial")
    } else {
        let planned: i64 = sqlx::query_scalar("SELECT count(*) FROM mes_demo_planned_orders WHERE wo=$1")
            .bind(&u.wo).fetch_one(&mut *tx).await?;
        if planned > 0 { return Err(conflict("Semua unit WO ini sudah dialokasikan saat pembuatan WO")); }
        let n: i64 =
            sqlx::query_scalar("UPDATE mes_demo_counter SET seq=seq+1 WHERE id=1 RETURNING seq")
                .fetch_one(&mut *tx)
                .await?;
        let number =
            serial(n, &u.profile).map_err(|_| conflict("Rentang serial simulasi habis"))?;
        sqlx::query(
            "INSERT INTO mes_demo_units(barcode,wo,serial,profile,created) VALUES($1,$2,$3,$4,$5)",
        )
        .bind(&u.barcode)
        .bind(&u.wo)
        .bind(&number)
        .bind(&u.profile)
        .bind(now())
        .execute(&mut *tx)
        .await.map_err(allocation_error)?;
        number
    };
    tx.commit().await?;
    Ok(Json(json!({"wo":u.wo,"barcode":u.barcode,"serial":number})))
}
#[derive(Deserialize)]
struct Admission {
    request_id: String,
    barcode: String,
}
async fn admit(State(s): State<Server>, Json(a): Json<Admission>) -> Reply {
    if Uuid::parse_str(&a.request_id).is_err() || !identifier(&a.barcode) {
        return Err(bad("Identitas request atau barcode tidak valid"));
    }
    let mut tx = s.db.begin().await?;
    let inserted=sqlx::query("INSERT INTO mes_demo_admissions(request_id,barcode,reason) VALUES($1,$2,'') ON CONFLICT(request_id) DO NOTHING")
        .bind(&a.request_id).bind(&a.barcode).execute(&mut *tx).await?.rows_affected();
    let reason = if inserted == 0 {
        let row = sqlx::query("SELECT barcode,reason FROM mes_demo_admissions WHERE request_id=$1")
            .bind(&a.request_id)
            .fetch_one(&mut *tx)
            .await?;
        if row.get::<String, _>("barcode") != a.barcode {
            return Err(conflict("Request ID sudah digunakan untuk unit lain"));
        }
        row.get::<String, _>("reason")
    } else {
        let known: Option<String> =
            sqlx::query_scalar("SELECT barcode FROM mes_demo_units WHERE barcode=$1")
                .bind(&a.barcode)
                .fetch_optional(&mut *tx)
                .await?;
        let reason = if known.is_none() {
            "BARCODE_UNKNOWN"
        } else {
            let n=sqlx::query("INSERT INTO mes_demo_runs(id,barcode,created) VALUES($1,$2,$3) ON CONFLICT(barcode) DO NOTHING")
                .bind(&a.request_id).bind(&a.barcode).bind(now()).execute(&mut *tx).await?.rows_affected();
            if n == 1 { "ADMITTED" } else { "RUN_EXISTS" }
        };
        sqlx::query("UPDATE mes_demo_admissions SET reason=$1 WHERE request_id=$2")
            .bind(reason)
            .bind(&a.request_id)
            .execute(&mut *tx)
            .await?;
        reason.to_string()
    };
    tx.commit().await?;
    Ok(Json(
        json!({"request_id":a.request_id,"admitted":reason=="ADMITTED","reason":reason}),
    ))
}
#[derive(Deserialize)]
struct ResultBody {
    actual: String,
}
async fn commit(
    State(s): State<Server>,
    Path(id): Path<String>,
    Json(r): Json<ResultBody>,
) -> Reply {
    if !matches!(r.actual.as_str(), "ON" | "OFF") {
        return Err(bad("Nilai aktual harus ON atau OFF"));
    }
    let outcome = if r.actual == "ON" { "PASS" } else { "TEST_NG" };
    let mut tx = s.db.begin().await?;
    let n = sqlx::query(
        "UPDATE mes_demo_runs SET actual=$1,outcome=$2,finished=$3 WHERE id=$4 AND actual=''",
    )
    .bind(&r.actual)
    .bind(outcome)
    .bind(now())
    .bind(&id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if n == 0 {
        let actual: Option<String> =
            sqlx::query_scalar("SELECT actual FROM mes_demo_runs WHERE id=$1")
                .bind(&id)
                .fetch_optional(&mut *tx)
                .await?;
        match actual {
            None => return Err(Error(StatusCode::NOT_FOUND, "Run tidak dikenal".into())),
            Some(v) if v != r.actual => return Err(conflict("Hasil final berbeda")),
            _ => {}
        }
    } else {
        for kind in ["ResultRecorded", "RunCompletedOutbox"] {
            sqlx::query("INSERT INTO mes_demo_events(run_id,kind,created) VALUES($1,$2,$3)")
                .bind(&id)
                .bind(kind)
                .bind(now())
                .execute(&mut *tx)
                .await?;
        }
    }
    tx.commit().await?;
    Ok(Json(json!({"run_id":id,"stored":true,"outcome":outcome})))
}
const UNIT_SELECT: &str = "SELECT u.barcode,u.wo,u.serial,u.profile,o.model,COALESCE(p.meter_type,'') AS meter_type,COALESCE(r.id,'') AS run_id,COALESCE(r.outcome,'') AS outcome,COALESCE(r.actual,'') AS actual FROM mes_demo_units u JOIN mes_demo_orders o ON o.code=u.wo LEFT JOIN mes_demo_planned_orders p ON p.wo=o.code LEFT JOIN mes_demo_runs r ON r.barcode=u.barcode";
#[derive(Serialize)]
struct Unit {
    meter_type: String,
    barcode: String,
    wo: String,
    serial: String,
    profile: String,
    model: String,
    run_id: String,
    actual: String,
    outcome: String,
    simulated_gate: bool,
}
fn unit(r: sqlx::any::AnyRow) -> Unit {
    let outcome: String = r.get("outcome");
    Unit {
        simulated_gate: outcome == "PASS",
        outcome,
        barcode: r.get("barcode"),
        wo: r.get("wo"),
        serial: r.get("serial"),
        profile: r.get("profile"),
        model: r.get("model"),
        meter_type: r.get("meter_type"),
        run_id: r.get("run_id"),
        actual: r.get("actual"),
    }
}
async fn trace(State(s): State<Server>, Path(code): Path<String>) -> Reply {
    let row = sqlx::query(&format!("{UNIT_SELECT} WHERE u.barcode=$1"))
        .bind(code)
        .fetch_optional(&s.db)
        .await?
        .ok_or_else(|| Error(StatusCode::NOT_FOUND, "Barcode belum terdaftar".into()))?;
    Ok(Json(json!(unit(row))))
}
async fn web_trace(state: State<Server>, path: Path<String>) -> Reply {
    let Some(db) = &state.trace_db else {
        return trace(state, path).await;
    };
    let row: Option<String> = sqlx::query_scalar(
        "SELECT row_to_json(t)::text FROM demo_logistics.unit_trace t WHERE barcode=$1",
    )
    .bind(&path.0)
    .fetch_optional(db)
    .await?;
    let row = row.ok_or_else(|| Error(StatusCode::NOT_FOUND, "Barcode belum terdaftar".into()))?;
    let data: Value = serde_json::from_str(&row)
        .map_err(|_| Error(StatusCode::INTERNAL_SERVER_ERROR, "Penyimpanan belum tersedia".into()))?;
    Ok(Json(json!({"source":"postgres","data":data})))
}
async fn overview(State(s): State<Server>) -> Reply {
    let rows = sqlx::query(&format!(
        "{UNIT_SELECT} ORDER BY u.created DESC,u.barcode LIMIT 100"
    ))
    .fetch_all(&s.db)
    .await?;
    let refused: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM mes_demo_admissions WHERE reason NOT IN ('ADMITTED','')",
    )
    .fetch_one(&s.db)
    .await?;
    let totals=sqlx::query("SELECT count(*) AS registered, count(r.id) AS runs, count(CASE WHEN r.outcome='PASS' THEN 1 END) AS passed, count(CASE WHEN r.outcome='TEST_NG' THEN 1 END) AS failed FROM mes_demo_units u LEFT JOIN mes_demo_runs r ON r.barcode=u.barcode").fetch_one(&s.db).await?;
    Ok(Json(
        json!({"units":rows.into_iter().map(unit).collect::<Vec<_>>(),"refused":refused,"registered":totals.get::<i64,_>("registered"),"runs":totals.get::<i64,_>("runs"),"passed":totals.get::<i64,_>("passed"),"failed":totals.get::<i64,_>("failed")}),
    ))
}
async fn asset(s: Server, name: &str, mime: &str) -> Response {
    match tokio::fs::read(s.portal.join(name)).await {
        Ok(data) => ([(header::CONTENT_TYPE, mime)], data).into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}
async fn local_only(State(s): State<Server>, req: Request, next: Next) -> Response {
    let public_demo = env::var("MES_PUBLIC_DEMO").as_deref() == Ok("1");
    if !public_demo {
        if !mes_runtime::local_http_origin(req.headers(), &s.authority) {
            return StatusCode::FORBIDDEN.into_response();
        }
        return next.run(req).await;
    }
    let origin: Option<String> = {
        let headers = req.headers();
        headers
            .get(header::ORIGIN)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned)
    };
    let allowed_origin = env::var("MES_PUBLIC_DEMO_ORIGIN").ok();
    if origin.is_some() && origin.as_deref() != allowed_origin.as_deref() {
        return StatusCode::FORBIDDEN.into_response();
    }
    if req.method() == axum::http::Method::OPTIONS {
        let mut response = StatusCode::NO_CONTENT.into_response();
        if let Some(origin) = origin.as_deref() {
            if let Ok(value) = origin.parse() {
                response.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, value);
                response.headers_mut().insert(header::VARY, header::HeaderValue::from_static("Origin"));
                response.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_METHODS, header::HeaderValue::from_static("GET, HEAD, POST, OPTIONS"));
                response.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_HEADERS, header::HeaderValue::from_static("Content-Type, Idempotency-Key"));
            }
        }
        return response;
    }
    let mut response = next.run(req).await;
    if let Some(origin) = origin.as_deref() {
        if let Ok(value) = origin.parse() {
            response.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, value);
            response.headers_mut().insert(header::VARY, header::HeaderValue::from_static("Origin"));
        }
    }
    response
}
async fn simulator_writes(State(s): State<Server>, req: Request, next: Next) -> Response {
    if s.trace_db.is_some() && req.method() != axum::http::Method::GET && req.method() != axum::http::Method::HEAD {
        return StatusCode::FORBIDDEN.into_response();
    }
    next.run(req).await
}
pub async fn serve() -> anyhow::Result<()> {
    let public_demo = env::var("MES_PUBLIC_DEMO").as_deref() == Ok("1");
    let port = if public_demo {
        env::var("PORT").or_else(|_| env::var("MES_PORT")).unwrap_or_else(|_| "80".into()).parse()?
    } else {
        port()?
    };
    let bind = if public_demo { "0.0.0.0" } else { "127.0.0.1" };
    let listener = tokio::net::TcpListener::bind((bind, port)).await?;
    let authority = format!("127.0.0.1:{port}");
    let database = match env::var("MES_DEMO_DATABASE_URL") {
        Ok(url) => url,
        Err(_) => sqlite_url("server.db")?,
    };
    let db = connect(&database).await?;
    for sql in include_str!("../schema.sql")
        .split(';')
        .filter(|s| !s.trim().is_empty())
    {
        sqlx::query(sql).execute(&db).await?;
    }
    let portal = env::var_os("MES_PORTAL_DIR")
        .map(PathBuf::from)
        .unwrap_or(env::current_exe()?.parent().unwrap().join("portal"));
    let trace_url = env::var("MES_WEB_TRACE_DATABASE_URL").ok();
    let dashboard_db: Option<sqlx::PgPool> = if public_demo {
        None
    } else {
        trace_url.as_deref().map(str::to_owned)
            .or_else(|| env::var("MES_CORE_DATABASE_URL").ok())
            .map(|url| sqlx::postgres::PgPoolOptions::new().max_connections(3).connect_lazy(&url))
            .transpose()?
    };
    if let Some(pool)=&dashboard_db {
        anyhow::ensure!(sqlx::query_scalar::<_,bool>("SELECT portal.planning_scope_ready()").fetch_one(pool).await?,"WO_SITE_REMEDIATION_REQUIRED: run mes-core preflight-wo before cutover");
    }
    let s = Server {
        db,
        trace_db: dashboard_db.clone(),
        authority,
        portal,
    };
    let commands = dashboard_db.clone().map(|pool| core_commands::routes()
        .merge(mes_runtime::tracking::unit_routes())
        .layer(axum::Extension(core_commands::LocalPilot { actor: env::var("MES_LOCAL_ACTOR").ok() }))
        .with_state(pool)).unwrap_or_else(Router::new);
    let app = Router::new()
        .route(
            "/",
            get(|State(s)| async move { asset(s, "index.html", "text/html; charset=utf-8").await }),
        )
        .route(
            "/portal.js",
            get(|State(s)| async move { asset(s, "portal.js", "application/javascript").await }),
        )
        .route(
            "/portal.css",
            get(|State(s)| async move { asset(s, "portal.css", "text/css").await }),
        )
        .route(
            "/api/v1/health",
            get(|| async { Json(json!({"service":"mes-simulator","version":1})) }),
        )
        .route("/api/v1/raw/suppliers", get(raw_material::suppliers).post(raw_material::save_supplier))
        .route("/api/v1/raw/materials", get(raw_material::stock).post(raw_material::add_material))
        .route("/api/v1/raw/bom/{meter}", get(raw_material::bom).post(raw_material::save_bom))
        .route("/api/v1/raw/receipts", get(raw_material::receipts).post(raw_material::register_receipt))
        .route("/api/v1/raw/receipts/{code}/quantity", post(raw_material::check_quantity))
        .route("/api/v1/raw/receipts/{code}/iqc", post(raw_material::check_quality))
        .route("/api/v1/raw/movements", get(raw_material::movements))
        .route("/api/v1/material-releases/{mr}/approve", post(material_releases::approve))
        .route("/api/v1/material-releases", get(material_releases::list).post(material_releases::create))
        .route("/api/v1/material-releases/{mr}/{action}", post(material_releases::handover))
        .route("/api/v1/meter-types", get(planning::types).post(planning::add_type))
        .route("/api/v1/work-orders", get(planning::orders).post(planning::create_order))
        .route("/api/v1/work-orders/{wo}", get(planning::order))
        .route("/api/v1/units", post(register))
        .route("/api/v1/units/{code}", get(trace))
        .route("/api/v1/trace/{code}", get(web_trace))
        .route("/api/v1/overview", get(overview))
        .route("/api/v1/admissions", post(admit))
        .route("/api/v1/runs/{id}/result", post(commit))
        .route_layer(middleware::from_fn_with_state(s.clone(), simulator_writes))
        .merge(commands)
        .merge(mes_runtime::registers::routes(dashboard_db.clone()).layer(axum::Extension(core_commands::LocalPilot { actor: env::var("MES_LOCAL_ACTOR").ok() })))
        .merge(mes_runtime::dashboard::routes(dashboard_db))
        .layer(DefaultBodyLimit::max(8192))
        .layer(middleware::from_fn_with_state(s.clone(), local_only))
        .with_state(s);
    axum::serve(listener, app).await?;
    Ok(())
}
