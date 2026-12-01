use axum::{
    Json, Router,
    extract::{Extension, Path, Query, State},
    http::StatusCode,
    routing::get,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

type Reply = Result<Json<Value>, (StatusCode, Json<Value>)>;

#[derive(Deserialize)]
#[serde(default, deny_unknown_fields)]
struct UnitQuery {
    page: u32,
    page_size: u32,
    q: String,
    barcode: String,
    serial: String,
    usage_status: String,
}
impl Default for UnitQuery {
    fn default() -> Self {
        Self {
            page: 1,
            page_size: 25,
            q: String::new(),
            barcode: String::new(),
            serial: String::new(),
            usage_status: String::new(),
        }
    }
}

async fn units(
    State(db): State<PgPool>,
    Extension(pilot): Extension<crate::LocalPilot>,
    Path(id): Path<String>,
    Query(p): Query<UnitQuery>,
) -> Reply {
    if Uuid::parse_str(&id).is_err()
        || p.page == 0
        || !(1..=100).contains(&p.page_size)
        || !matches!(p.usage_status.as_str(), "" | "blocked" | "needs_verification" | "unconfirmed")
        || [&p.q, &p.barcode, &p.serial]
            .iter()
            .any(|v| v.chars().count() > 160)
    {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({"error":"Invalid unit list parameters"})),
        ));
    }
    let rows = sqlx::query(include_str!("unit_usage.sql"))
        .bind(&id).bind(p.q.trim()).bind(p.barcode.trim()).bind(p.serial.trim()).bind(i64::from(p.page_size))
        .bind(i64::from(p.page-1)*i64::from(p.page_size)).bind(p.usage_status).bind(pilot.actor).fetch_all(&db).await
        .map_err(|_|(StatusCode::SERVICE_UNAVAILABLE,Json(json!({"error":"Allocation list unavailable"}))))?;
    let total = rows
        .first()
        .ok_or((
            StatusCode::NOT_FOUND,
            Json(json!({"error":"Work order not found"})),
        ))?
        .get::<i64, _>("total");
    let items: Vec<_> = rows
        .iter()
        .filter_map(|r| {
            Some(json!({"barcode":r.get::<Option<String>,_>("barcode")?,
                "serial":r.get::<Option<String>,_>("serial"), "unit_id":r.get::<String,_>("unit_id"),
                "unit_status":r.get::<String,_>("unit_status"), "usage_status":r.get::<String,_>("usage_status"),
                "usage_basis":r.get::<String,_>("usage_basis"),"replacements":r.get::<Value,_>("replacements")}))
        })
        .collect();
    Ok(Json(
        json!({"items":items,"page":p.page,"page_size":p.page_size,"total":total}),
    ))
}

async fn material_request(State(db): State<PgPool>, Path(id): Path<String>) -> Reply {
    if Uuid::parse_str(&id).is_err() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({"error":"Invalid request ID"})),
        ));
    }
    let row = sqlx::query(
        "SELECT m.request_no,m.order_id::text,m.production_date::text,m.target_qty,
          i.id::text AS issue_id,r.id::text AS receipt_id,CASE WHEN r.has_variance THEN 'Variance'
          WHEN r.id IS NOT NULL THEN 'Received' WHEN i.id IS NOT NULL THEN 'Issued'
          WHEN m.approved_at IS NOT NULL THEN 'Approved' ELSE 'Requested' END AS status
        FROM planning.material_requests m LEFT JOIN warehouse.material_issues i ON i.request_id=m.id
        LEFT JOIN production.material_receipts r ON r.issue_id=i.id WHERE m.id=$1::text::uuid",
    )
    .bind(&id)
    .fetch_optional(&db)
    .await
    .map_err(|_| {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({"error":"Material request unavailable"})),
        )
    })?
    .ok_or((
        StatusCode::NOT_FOUND,
        Json(json!({"error":"Material request not found"})),
    ))?;
    Ok(Json(
        json!({"id":id,"request_no":row.get::<String,_>("request_no"),"order_id":row.get::<String,_>("order_id"),
        "production_date":row.get::<String,_>("production_date"),"target_qty":row.get::<i32,_>("target_qty"),
        "issue_id":row.get::<Option<String>,_>("issue_id"),"receipt_id":row.get::<Option<String>,_>("receipt_id"),"status":row.get::<String,_>("status")}),
    ))
}
#[derive(Deserialize)]
#[serde(default, deny_unknown_fields)]
struct MaterialsQuery {
    page: u32,
    page_size: u32,
    q: String,
    material: String,
}
impl Default for MaterialsQuery {
    fn default() -> Self {
        Self {
            page: 1,
            page_size: 25,
            q: String::new(),
            material: String::new(),
        }
    }
}

enum MaterialList {
    Request(String),
    Issue(String),
    Stock(Option<String>),
}
async fn material_page(db: PgPool, query: MaterialsQuery, list: MaterialList) -> Reply {
    let bad = (
        StatusCode::BAD_REQUEST,
        Json(json!({"error":"Invalid material list parameters"})),
    );
    if query.page == 0
        || !(1..=100).contains(&query.page_size)
        || query.q.chars().count() > 160
        || query.material.len() > 64
    {
        return Err(bad);
    }
    // Every projection exposes a stable key, a material and the record to return.
    let is_stock=matches!(&list,MaterialList::Stock(_));
    let (id,parent,records)=match list {
        MaterialList::Request(id)=>(Some(id),"SELECT id FROM planning.material_requests WHERE id=$1::text::uuid",
           "SELECT l.material AS key,l.material,jsonb_build_object('material',l.material,'uom',m.uom,'requested',l.requested) AS item
            FROM planning.material_request_lines l JOIN doc ON doc.id=l.request_id JOIN warehouse.materials m ON m.code=l.material"),
        MaterialList::Issue(id)=>(Some(id),"SELECT id FROM warehouse.material_issues WHERE id=$1::text::uuid",
           "SELECT l.lot_code AS key,s.material,jsonb_build_object('lot',l.lot_code,'material',s.material,'issued',l.quantity,'received',rl.received) AS item
            FROM warehouse.material_issue_lines l JOIN doc ON doc.id=l.issue_id JOIN warehouse.stock_lots s USING(lot_code)
            LEFT JOIN production.material_receipts r ON r.issue_id=l.issue_id
            LEFT JOIN production.material_receipt_lines rl ON rl.receipt_id=r.id AND rl.lot_code=l.lot_code"),
        MaterialList::Stock(login)=>(login,"SELECT $1::text AS id",
           "SELECT s.lot_code AS key,s.material,jsonb_build_object('lot',s.lot_code,'material',s.material,'location',s.location,'site_id',s.site_id,'uom',s.uom,
            'on_hand',s.on_hand,'reserved',s.reserved,'available',s.available) AS item FROM portal.stock_rows(portal.actor($1)) s")
    };
    if !is_stock && id.as_ref().is_some_and(|s| Uuid::parse_str(s).is_err()) {
        return Err(bad);
    }
    let sql=format!("WITH doc AS ({parent}), records AS ({records}), matches AS (
        SELECT * FROM records WHERE (strpos(lower(key),lower($2))>0 OR strpos(lower(material),lower($2))>0)
        AND ($3='' OR material=$3)), page AS (SELECT * FROM matches ORDER BY key LIMIT $4 OFFSET $5)
        SELECT jsonb_build_object('total',(SELECT count(*) FROM matches),'items',coalesce(
        (SELECT jsonb_agg(item ORDER BY key) FROM page),'[]'::jsonb))::text FROM doc");
    let result: Option<String> = sqlx::query_scalar(&sql)
        .bind(id)
        .bind(query.q.trim())
        .bind(query.material.trim())
        .bind(i64::from(query.page_size))
        .bind(i64::from(query.page - 1) * i64::from(query.page_size))
        .fetch_optional(&db)
        .await
        .map_err(|_| {
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({"error":"Material list unavailable"})),
            )
        })?;
    let raw = result.ok_or((
        StatusCode::NOT_FOUND,
        Json(json!({"error":"Document not found"})),
    ))?;
    let mut data: Value = serde_json::from_str(&raw).map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({"error":"Invalid material list"})),
        )
    })?;
    data["page"] = json!(query.page);
    data["page_size"] = json!(query.page_size);
    Ok(Json(data))
}

async fn request_lines(
    State(db): State<PgPool>,
    Path(id): Path<String>,
    Query(p): Query<MaterialsQuery>,
) -> Reply {
    material_page(db, p, MaterialList::Request(id)).await
}
async fn issue_lines(
    State(db): State<PgPool>,
    Path(id): Path<String>,
    Query(p): Query<MaterialsQuery>,
) -> Reply {
    material_page(db, p, MaterialList::Issue(id)).await
}
async fn stock(State(db): State<PgPool>, Extension(actor):Extension<crate::LocalPilot>, Query(p): Query<MaterialsQuery>) -> Reply {
    material_page(db, p, MaterialList::Stock(actor.actor)).await
}

async fn replacement_list(State(db):State<PgPool>,Extension(p):Extension<crate::LocalPilot>,Path(wo):Path<String>) -> Reply {
    let wo=Uuid::parse_str(&wo).map_err(|_|(StatusCode::BAD_REQUEST,Json(json!({"error":"Invalid WO UUID"}))))?;
    let raw=sqlx::query_scalar::<_,Value>("WITH items AS (SELECT to_jsonb(d)||jsonb_build_object('can_decide',portal.can_decide(portal.actor($2),r)) item,d.requested_at,d.id FROM planning.meter_replacements r JOIN planning.meter_replacement_details d ON d.id=r.id WHERE r.order_id=$1 AND portal.visible(portal.actor($2),r)) SELECT jsonb_build_object('items',coalesce(jsonb_agg(item ORDER BY requested_at DESC,id),'[]'),'total',count(*)) FROM items HAVING portal.wo_perm(portal.actor($2),$1,'replacement.read')")
        .bind(wo).bind(p.actor).fetch_optional(&db).await.map_err(|_|(StatusCode::SERVICE_UNAVAILABLE,Json(json!({"error":"Replacement list unavailable"}))))?;
    raw.map(Json).ok_or((StatusCode::NOT_FOUND,Json(json!({"error":"WO not found"}))))
}
async fn replacement_detail(State(db):State<PgPool>,Extension(p):Extension<crate::LocalPilot>,Path((wo,id)):Path<(String,String)>) -> Reply {
    let parse=|s:&str|Uuid::parse_str(s).map_err(|_|(StatusCode::BAD_REQUEST,Json(json!({"error":"Invalid UUID"}))));
    sqlx::query_scalar::<_,Value>("SELECT to_jsonb(d)||jsonb_build_object('can_decide',portal.can_decide(portal.actor($3),r)) FROM planning.meter_replacements r JOIN planning.meter_replacement_details d ON r.id=d.id WHERE r.order_id=$1 AND r.id=$2 AND portal.visible(portal.actor($3),r)")
        .bind(parse(&wo)?).bind(parse(&id)?).bind(p.actor).fetch_optional(&db).await.map_err(|_|(StatusCode::SERVICE_UNAVAILABLE,Json(json!({"error":"Replacement detail unavailable"}))))?
        .map(Json).ok_or((StatusCode::NOT_FOUND,Json(json!({"error":"Replacement not found"}))))
}
pub fn unit_routes() -> Router<PgPool> {
    Router::new().route("/api/v1/warehouse/stock-lots", get(stock))
        .layer(axum::middleware::map_response(|mut r:axum::response::Response| async move {r.headers_mut().insert(axum::http::header::CACHE_CONTROL,axum::http::HeaderValue::from_static("no-store"));r}))
        .route("/api/v1/planning/work-orders/{id}/units", get(units))
        .route("/api/v1/planning/work-orders/{id}/replacements",get(replacement_list))
        .route("/api/v1/planning/work-orders/{id}/replacements/{request}",get(replacement_detail))
}

pub fn routes() -> Router<PgPool> {
    unit_routes()
        .route(
            "/api/v1/planning/material-requests/{id}/lines",
            get(request_lines),
        )
        .route(
            "/api/v1/warehouse/material-issues/{id}/lines",
            get(issue_lines),
        )
        .route(
            "/api/v1/planning/material-requests/{id}",
            get(material_request),
        )
}
