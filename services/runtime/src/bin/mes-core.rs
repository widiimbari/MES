#[path = "../core/commands.rs"]
mod commands;
use mes_runtime::tracking;
#[path = "../core/command_preview.rs"]
mod command_preview;
#[path = "../core/wo_preflight.rs"]
mod wo_preflight;
use anyhow::{Context, Result, ensure};
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::get,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Row, migrate::Migrator, postgres::PgPoolOptions};
use std::env;

static MIGRATIONS: Migrator = sqlx::migrate!();
const GROUPS: [&str; 5] = [
    "INITIAL_ASSEMBLY",
    "AUTOLINE",
    "POST_AUTOLINE",
    "SEALING_PACKING",
    "LEGACY_CAPABILITY",
];

#[derive(Deserialize)]
#[serde(default, deny_unknown_fields)]
struct ProcessQuery {
    page: u32,
    page_size: u32,
    q: String,
    group: Option<String>,
}

impl Default for ProcessQuery {
    fn default() -> Self {
        Self {
            page: 1,
            page_size: 25,
            q: String::new(),
            group: None,
        }
    }
}

#[derive(Serialize)]
struct Process {
    code: String,
    name: String,
    process_group: String,
    planned_autoline: bool,
    evidence_kind: String,
}

type ApiError = (StatusCode, Json<Value>);

async fn processes(
    State(db): State<PgPool>,
    Query(query): Query<ProcessQuery>,
) -> Result<Json<Value>, ApiError> {
    if query.page == 0
        || !(1..=100).contains(&query.page_size)
        || query.q.chars().count() > 160
        || query
            .group
            .as_deref()
            .is_some_and(|group| !GROUPS.contains(&group))
    {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({"error":"Invalid process list parameters"})),
        ));
    }
    // Count and page must describe the same snapshot, including an empty last page.
    let sql = "WITH matches AS (
        SELECT id, sequence_default, code, name, process_group, planned_autoline, evidence_kind
        FROM engineering.process_definitions
        WHERE active AND ($1::text IS NULL OR process_group = $1)
        AND (strpos(lower(code), lower($2)) > 0 OR strpos(lower(name), lower($2)) > 0)
    ), page AS (
        SELECT * FROM matches ORDER BY sequence_default NULLS LAST, id LIMIT $3 OFFSET $4
    )
    SELECT totals.total, page.* FROM (SELECT count(*) AS total FROM matches) totals
    LEFT JOIN page ON true ORDER BY sequence_default NULLS LAST, id";
    let rows = sqlx::query(sql)
        .bind(query.group.as_deref())
        .bind(query.q.trim())
        .bind(i64::from(query.page_size))
        .bind(i64::from(query.page - 1) * i64::from(query.page_size))
        .fetch_all(&db)
        .await
        .map_err(|_| {
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({"error":"Process catalog unavailable"})),
            )
        })?;
    let total: i64 = rows[0].get("total");
    let items: Vec<_> = rows
        .iter()
        .filter_map(|row| {
            Some(Process {
                code: row.get::<Option<String>, _>("code")?,
                name: row.get("name"),
                process_group: row.get("process_group"),
                planned_autoline: row.get("planned_autoline"),
                evidence_kind: row.get("evidence_kind"),
            })
        })
        .collect();
    Ok(Json(
        json!({"items":items, "total":total, "page":query.page, "page_size":query.page_size}),
    ))
}

#[tokio::main]
async fn main() -> Result<()> {
    let command = env::args()
        .nth(1)
        .context("Usage: mes-core migrate | serve")?;
    ensure!(
        matches!(command.as_str(), "migrate" | "preflight-wo" | "serve" | "simulate-plan"),
        "Usage: mes-core preflight-wo [MANIFEST.json] | migrate [MANIFEST.json] | serve | simulate-plan WO STEP_ID"
    );
    let db = PgPoolOptions::new()
        .max_connections(5)
        .connect(&env::var("MES_CORE_DATABASE_URL").context("Set MES_CORE_DATABASE_URL")?)
        .await?;
    let version: i32 = sqlx::query_scalar("SELECT current_setting('server_version_num')::int")
        .fetch_one(&db)
        .await?;
    ensure!(version >= 180000, "PostgreSQL 18 or newer required");
    if command == "simulate-plan" {
        return command_preview::run(&db, env::args().skip(2).collect()).await;
    }
    if matches!(command.as_str(),"migrate"|"preflight-wo") {
        ensure!(env::args().count()<=3,"Expected at most one manifest file");
        let mut conn=db.acquire().await?;
        let doc=wo_preflight::check(&mut conn,env::args().nth(2)).await?;
        if command=="preflight-wo" {println!("WO_SCOPE_READY");return Ok(());}
        sqlx::query("SELECT set_config('mes.wo_site_manifest',$1,false)").bind(doc.to_string()).execute(&mut *conn).await?;
        MIGRATIONS.run(&mut *conn).await?;
        // Also reconcile explicitly evidenced imports on an already migrated database.
        if env::args().nth(2).is_some(){sqlx::query("SELECT portal.apply_wo_manifest($1)").bind(doc).execute(&mut *conn).await?;}
        return Ok(());
    }
    let applied =
        sqlx::query("SELECT version, checksum, success FROM _sqlx_migrations ORDER BY version")
            .fetch_all(&db)
            .await
            .context("Read migration history. Run mes-core migrate first")?;
    ensure!(
        applied.len() == MIGRATIONS.iter().count()
            && applied
                .iter()
                .zip(MIGRATIONS.iter())
                .all(|(row, migration)| row.get::<bool, _>("success")
                    && row.get::<i64, _>("version") == migration.version
                    && row.get::<Vec<u8>, _>("checksum").as_slice() == migration.checksum.as_ref()),
        "Database migration history differs from this build"
    );
    ensure!(sqlx::query_scalar::<_,bool>("SELECT portal.planning_scope_ready()").fetch_one(&db).await?,"WO_SITE_REMEDIATION_REQUIRED: run mes-core preflight-wo before cutover");
    let port: u16 = env::var("MES_CORE_PORT")
        .unwrap_or_else(|_| "47140".into())
        .parse()?;
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    let authority = listener.local_addr()?.to_string();
    let rule_db=db.clone();
    tokio::spawn(async move {
        loop {
            let tick=sqlx::query("SELECT portal.rule_tick() WHERE pg_try_advisory_xact_lock(580058,0)").execute(&rule_db).await;
            if let Err(e)=tick {eprintln!("Notification evaluator: {e}");}
            tokio::time::sleep(std::time::Duration::from_secs(10)).await;
        }
    });
    let app = Router::new()
        .merge(mes_runtime::dashboard::routes(Some(db.clone())))
        .merge(mes_runtime::registers::routes(Some(db.clone())))
        .route("/api/v1/processes", get(processes))
        .route("/api/v1/engineering/processes", get(processes))
        .merge(commands::routes())
        .merge(tracking::routes())
        .layer(axum::extract::DefaultBodyLimit::max(256 * 1024))
        .layer(axum::Extension(commands::LocalPilot {
            actor: env::var("MES_LOCAL_ACTOR")
                .ok()
                .filter(|s| !s.trim().is_empty()),
        }))
        .layer(axum::middleware::from_fn(
            move |req: axum::extract::Request, next: axum::middleware::Next| {
                let allowed = mes_runtime::local_http_origin(req.headers(), &authority);
                async move {
                    if allowed {
                        Ok(next.run(req).await)
                    } else {
                        Err(StatusCode::FORBIDDEN)
                    }
                }
            },
        ))
        .with_state(db);
    axum::serve(listener, app).await?;
    Ok(())
}
