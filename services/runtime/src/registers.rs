use axum::{Json, Router, extract::{Path, Query, State}, http::StatusCode, routing::get};
use serde::Deserialize;
use serde_json::{Value,json};
use sqlx::{PgPool, Row, postgres::PgRow};
use uuid::Uuid;

pub fn routes<S>(db: Option<PgPool>) -> Router<S> {
    Router::new().route("/api/v1/registers/{name}", get(read))
        .route("/api/v1/warehouse/stock-lots/detail",get(stock_detail))
        .layer(axum::middleware::map_response(|mut r:axum::response::Response| async move {r.headers_mut().insert(axum::http::header::CACHE_CONTROL,axum::http::HeaderValue::from_static("no-store"));r}))
        .route("/api/v1/engineering/product-families",get(product_families))
        .route("/api/v1/engineering/product-categories",get(product_categories))
        .route("/api/v1/engineering/choice-lists",get(choice_lists))
        .route("/api/v1/engineering/product-families/{code}",get(product_family))
        .route("/api/v1/engineering/meters/{id}",get(meter_detail))
        .route("/api/v1/engineering/routes/{id}",get(route_detail))
        .route("/api/v1/engineering/station-options",get(station_options))
        .route("/api/v1/engineering/command-types",get(command_types))
        .route("/api/v1/engineering/serial-namespaces",get(serial_namespaces))
        .route("/api/v1/engineering/meter-types/{code}",get(meter_by_code))
        .route("/api/v1/engineering/meter-specification",get(meter_specification))
        .route("/api/v1/planning/work-orders",get(work_order_list))
        .route("/api/v1/planning/work-orders/{id}",get(work_order_detail))
        .route("/api/v1/planning/work-order-attributes",get(work_order_attributes))
        .route("/api/v1/database-status", get(health)).with_state(db)
}

const WORK_ORDER_SELECT: &str = "SELECT o.id::text AS id,o.order_no,o.order_name,o.order_date::text AS order_date,
    o.expected_date::text AS expected_date,o.notes,o.status,o.planned_qty,o.material_qty,o.edit_version,
    o.attribute_version,o.attribute_definitions,o.attributes,
    c.id AS customer_id,c.code AS customer_code,c.name AS customer_name,
    r.id AS model_revision_id,m.code AS model_code,coalesce(r.specification#>>'{_product_master,name}',m.name) AS model_name,
    v.id AS route_version_id,v.code AS route_code,v.revision AS route_revision,s.code AS identity_series,
    count(u.id)::bigint AS allocated_count,min(u.primary_barcode) AS barcode_start,max(u.primary_barcode) AS barcode_end,
    min(u.bound_serial) AS serial_start,max(u.bound_serial) AS serial_end
    FROM planning.production_orders o
    LEFT JOIN mes.customers c ON c.id=o.customer_id
    LEFT JOIN engineering.model_revisions r ON r.id=o.model_revision_id
    LEFT JOIN engineering.product_models m ON m.id=r.model_id
    LEFT JOIN engineering.route_versions v ON v.id=o.route_version_id
    LEFT JOIN engineering.identity_series s ON s.code=o.identity_series_code
    LEFT JOIN production.units u ON u.order_id=o.id";

fn work_order_json(row: &PgRow) -> Value {
    json!({
        "id": row.get::<String,_>("id"),
        "order_no": row.get::<String,_>("order_no"),
        "order_name": row.get::<Option<String>,_>("order_name"),
        "order_date": row.get::<Option<String>,_>("order_date"),
        "expected_date": row.get::<Option<String>,_>("expected_date"),
        "notes": row.get::<Option<String>,_>("notes"),
        "status": row.get::<String,_>("status"),
        "version": row.get::<i32,_>("edit_version"),
        "attribute_version": row.get::<Option<i32>,_>("attribute_version"),
        "attribute_definitions": row.get::<Option<Value>,_>("attribute_definitions").unwrap_or_else(|| json!([])),
        "attributes": row.get::<Value,_>("attributes"),
        "model_revision_id": row.get::<Option<i32>,_>("model_revision_id"),
        "route_version_id": row.get::<Option<i32>,_>("route_version_id"),
        "identity_series": row.get::<Option<String>,_>("identity_series"),
        "model": row.get::<Option<String>,_>("model_code").map(|code| json!({
            "code": code,
            "name": row.get::<Option<String>,_>("model_name")
        })),
        "route": row.get::<Option<String>,_>("route_code").map(|code| json!({
            "code": code,
            "revision": row.get::<Option<i16>,_>("route_revision")
        })),
        "customer": row.get::<Option<i32>,_>("customer_id").map(|id| json!({
            "id": id,
            "code": row.get::<Option<String>,_>("customer_code"),
            "name": row.get::<Option<String>,_>("customer_name")
        })),
        "planned_qty": row.get::<Option<i32>,_>("planned_qty"),
        "material_qty": row.get::<Option<i32>,_>("material_qty"),
        "allocation": {
            "count": row.get::<i64,_>("allocated_count"),
            "barcode_start": row.get::<Option<String>,_>("barcode_start"),
            "barcode_end": row.get::<Option<String>,_>("barcode_end"),
            "serial_start": row.get::<Option<String>,_>("serial_start"),
            "serial_end": row.get::<Option<String>,_>("serial_end")
        }
    })
}

#[derive(Deserialize)]
struct OrderFilter { order_no: Option<String> }

async fn work_order_list(State(db): State<Option<PgPool>>, axum::Extension(actor):axum::Extension<crate::LocalPilot>, Query(filter): Query<OrderFilter>) -> Result<Json<Value>,StatusCode> {
    let pool=db.ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    let rows=sqlx::query(&format!("{WORK_ORDER_SELECT} WHERE ($1::text IS NULL OR o.order_no=$1) AND portal.planning_wo_read(portal.actor($2),o.id) GROUP BY o.id,o.order_no,o.order_name,o.order_date,o.expected_date,o.notes,o.status,o.planned_qty,o.material_qty,o.edit_version,o.attribute_version,o.attribute_definitions,o.attributes,c.id,c.code,c.name,r.id,m.code,m.name,v.id,v.code,v.revision,s.code ORDER BY o.created_at DESC,o.order_no"))
        .bind(filter.order_no).bind(actor.actor).fetch_all(&pool).await.map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?;
    Ok(Json(json!({"items":rows.iter().map(work_order_json).collect::<Vec<_>>(),"total":rows.len()})))
}

async fn work_order_detail(State(db): State<Option<PgPool>>,axum::Extension(actor):axum::Extension<crate::LocalPilot>,Path(id): Path<String>) -> Result<Json<Value>,StatusCode> {
    let uuid=Uuid::parse_str(&id).map_err(|_|StatusCode::BAD_REQUEST)?;
    let pool=db.ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    let row=sqlx::query(&format!("{WORK_ORDER_SELECT} WHERE o.id=$1 AND portal.planning_wo_read(portal.actor($2),o.id) GROUP BY o.id,o.order_no,o.order_name,o.order_date,o.expected_date,o.notes,o.status,o.planned_qty,o.material_qty,o.edit_version,o.attribute_version,o.attribute_definitions,o.attributes,c.id,c.code,c.name,r.id,m.code,m.name,v.id,v.code,v.revision,s.code"))
        .bind(uuid).bind(actor.actor).fetch_optional(&pool).await.map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?
        .ok_or(StatusCode::NOT_FOUND)?;
    Ok(Json(work_order_json(&row)))
}

async fn work_order_attributes(State(db): State<Option<PgPool>>) -> Result<Json<Value>,StatusCode> {
    let pool=db.ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    let row=sqlx::query("SELECT version,fields FROM planning.work_order_attribute_catalog WHERE singleton")
        .fetch_optional(&pool).await.map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?
        .ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    Ok(Json(json!({"version":row.get::<i32,_>("version"),"fields":row.get::<Value,_>("fields")})))
}

async fn command_types() -> ([(axum::http::HeaderName, &'static str); 1], &'static str) {
    ([(axum::http::header::CONTENT_TYPE, "application/json")], include_str!("../reference/pims-rule-types.json"))
}

async fn lookup_json(db: Option<PgPool>, query: &str) -> Result<Json<Value>,StatusCode> {
    let pool=db.ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    let rows=sqlx::query_scalar::<_,String>(query).fetch_one(&pool).await.map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?;
    serde_json::from_str(&rows).map(Json).map_err(|_|StatusCode::INTERNAL_SERVER_ERROR)
}
async fn station_options(State(db):State<Option<PgPool>>)->Result<Json<Value>,StatusCode>{
    lookup_json(db,"SELECT jsonb_build_object('stations',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id',s.id,'code',s.code,'name',s.name,'line',l.code) ORDER BY l.code,s.code,s.id)
        FROM mes.stations s JOIN mes.lines l ON l.id=s.line_id WHERE s.active),'[]'),
        'profiles',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.station_id,p.code,p.revision)
        FROM engineering.station_profile_options p),'[]'))::text").await
}
async fn choice_lists(State(db):State<Option<PgPool>>)->Result<Json<Value>,StatusCode>{
    lookup_json(db,"SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'version',version,'items',items)
        ORDER BY name,id),'[]')::text FROM engineering.choice_lists WHERE NOT archived").await
}
async fn serial_namespaces(State(db):State<Option<PgPool>>)->Result<Json<Value>,StatusCode>{
    lookup_json(db,"SELECT coalesce(jsonb_agg(jsonb_build_object('namespace',c.namespace,'family',p.family,
        'profile',p.code,'revision',p.revision) ORDER BY c.namespace),'[]')::text
        FROM production.serial_counters c JOIN engineering.serial_profiles p ON p.id=c.profile_id
        WHERE p.status='Released' AND p.verification='Verified' AND c.next_base<=c.last_base
        AND NOT EXISTS(SELECT FROM production.serial_namespace_conflicts x WHERE x.namespace=c.namespace)").await
}
async fn product_families(State(db):State<Option<PgPool>>)->Result<Json<Value>,StatusCode>{
    let pool=db.ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    let rows=sqlx::query_scalar::<_,String>("SELECT coalesce(jsonb_agg(jsonb_build_object('code',code,'name',name) ORDER BY name,code),'[]')::text FROM engineering.product_families WHERE NOT archived")
        .fetch_one(&pool).await.map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?;
    serde_json::from_str(&rows).map(Json).map_err(|_|StatusCode::INTERNAL_SERVER_ERROR)
}
async fn product_categories(State(db):State<Option<PgPool>>)->Result<Json<Value>,StatusCode>{
    lookup_json(db,"SELECT coalesce(jsonb_agg(jsonb_build_object('code',code,'name',name) ORDER BY code),'[]')::text
        FROM engineering.product_categories WHERE active").await
}
async fn product_family(State(db):State<Option<PgPool>>,Path(code):Path<String>)->Result<Json<Value>,StatusCode>{
    let pool=db.ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    let row=sqlx::query_scalar::<_,String>("SELECT to_jsonb(f)::text FROM engineering.product_families f WHERE code=$1 AND NOT archived")
        .bind(code).fetch_optional(&pool).await.map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?.ok_or(StatusCode::NOT_FOUND)?;
    serde_json::from_str(&row).map(Json).map_err(|_|StatusCode::INTERNAL_SERVER_ERROR)
}

async fn engineering_detail(db: Option<PgPool>, sql: &str, id:i32) -> Result<Json<Value>,StatusCode> {
    let db=db.ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    let value=sqlx::query_scalar::<_,Option<String>>(sql).bind(id).fetch_optional(&db).await
        .map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?.flatten().ok_or(StatusCode::NOT_FOUND)?;
    serde_json::from_str(&value).map(Json).map_err(|_|StatusCode::INTERNAL_SERVER_ERROR)
}
async fn route_detail(State(db):State<Option<PgPool>>,Path(id):Path<i32>)->Result<Json<Value>,StatusCode>{
    let Json(mut route)=engineering_detail(db,"SELECT engineering.route_detail($1)::text",id).await?;
    // 0048 retains sparse inherited request templates. Express SQL-side absence
    // explicitly for review, without borrowing values from the plan or changing a snapshot.
    if route["status"]=="Draft" {
        for step in route.get_mut("steps").and_then(Value::as_array_mut).into_iter().flatten() {
            if !step.pointer("/recipe/parameters/function_plan/copy_provenance").is_some_and(Value::is_object) { continue; }
            for cmd in step.pointer_mut("/recipe/commands").and_then(Value::as_array_mut).into_iter().flatten() {
                if let Some(t)=cmd.get_mut("request_template").and_then(Value::as_object_mut) {
                    for key in ["command_title","wait_time","wait_time_unit","source_item_id","cmdgroup","group_index",
                                "serial_number","data_length","register_id","register_length","register","control_id","remark"] {
                        if !t.contains_key(key) { t.insert(key.to_owned(),Value::Null); }
                    }
                }
            }
        }
    }
    Ok(Json(route))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SpecificationLookup {
    revision: Option<i32>,
    #[serde(rename = "type")]
    meter_type: Option<String>,
    work_order: Option<String>,
    barcode: Option<String>,
}

async fn meter_specification(
    State(db): State<Option<PgPool>>,
    Query(lookup): Query<SpecificationLookup>,
) -> Result<Json<Value>,StatusCode> {
    let (selector, param)=match (lookup.revision,lookup.meter_type,lookup.work_order,lookup.barcode) {
        (Some(id),None,None,None) if id>0 => ("SELECT id FROM engineering.model_revisions WHERE id=$1::text::int AND status IN ('Released','Retired')",id.to_string()),
        (None,Some(value),None,None) => ("SELECT v.id FROM engineering.model_revisions v JOIN engineering.product_models m ON m.id=v.model_id
                    WHERE m.code=$1 AND m.active AND v.status='Released' ORDER BY v.revision DESC LIMIT 1",value),
        (None,None,Some(value),None) => ("SELECT model_revision_id FROM planning.production_orders WHERE order_no=$1",value),
        (None,None,None,Some(value)) => ("SELECT model_revision_id FROM production.units WHERE primary_barcode=$1",value),
        _ => return Err(StatusCode::BAD_REQUEST),
    };
    if param.trim().is_empty() || param.len()>160 { return Err(StatusCode::BAD_REQUEST); }
    let pool=db.ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    let sql=format!("SELECT (engineering.product_model_fields(r.specification,m.name) || jsonb_build_object('id',r.id,'code',m.code,'revision',r.revision,
        'status',r.status,'spec',r.specification || jsonb_strip_nulls(jsonb_build_object(
            'base_current_a',coalesce(r.specification->'base_current_a',r.specification->'reference_current_a')))))::text
        FROM engineering.model_revisions r JOIN engineering.product_models m ON m.id=r.model_id WHERE r.id=({selector})");
    let row=sqlx::query_scalar::<_,String>(&sql).bind(param).fetch_optional(&pool).await
        .map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?.ok_or(StatusCode::NOT_FOUND)?;
    serde_json::from_str(&row).map(Json).map_err(|_|StatusCode::INTERNAL_SERVER_ERROR)
}
#[derive(Deserialize)]
struct BomReview {
    #[serde(default)]
    bom_review: bool,
}

async fn meter_by_code(State(db):State<Option<PgPool>>,Path(code):Path<String>,review:Query<BomReview>)->Result<Json<Value>,StatusCode>{
    let pool=db.ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    let id=sqlx::query_scalar::<_,i32>("SELECT r.id FROM engineering.product_models m JOIN engineering.model_revisions r ON r.model_id=m.id WHERE m.code=$1 AND m.active AND r.status<>'Retired' ORDER BY (r.status='Released') DESC,r.revision DESC LIMIT 1")
        .bind(code).fetch_optional(&pool).await.map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?.ok_or(StatusCode::NOT_FOUND)?;
    meter_detail(State(Some(pool)),Path(id),review).await
}
async fn meter_detail(State(db):State<Option<PgPool>>,Path(id):Path<i32>,Query(review):Query<BomReview>)->Result<Json<Value>,StatusCode>{
    let probe=if review.bom_review {
        ", 'bom_write_pending', CASE WHEN r.status='Draft' THEN engineering.bom_review_pending(r.id, engineering.bom_version(r.id)) END"
    } else { "" };
    let sql=format!("SELECT (engineering.product_model_fields(r.specification,m.name) || jsonb_build_object('id',r.id,'code',m.code,'revision',r.revision{probe},
        'status',r.status,'spec',r.specification,'bom_version',engineering.bom_version(r.id),'bom',coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.material)
        FROM engineering.bom_lines b WHERE b.model_revision_id=r.id),'[]'),'routes',coalesce((SELECT jsonb_agg(
        jsonb_build_object('id',v.id,'code',v.code,'revision',v.revision,'status',v.status,'model_id',v.model_revision_id)
        ORDER BY v.code,v.revision DESC) FROM engineering.route_versions v JOIN engineering.model_revisions other ON other.id=v.model_revision_id
        WHERE other.model_id=m.id),'[]')))::text FROM engineering.model_revisions r JOIN engineering.product_models m ON m.id=r.model_id WHERE r.id=$1");
    engineering_detail(db,&sql,id).await
}
async fn health(State(db): State<Option<PgPool>>) -> StatusCode {
    if let Some(db) = db {
        if sqlx::query("SELECT unit_id FROM production.unit_completions LIMIT 0").execute(&db).await.is_ok() {
            return StatusCode::NO_CONTENT;
        }
    }
    StatusCode::SERVICE_UNAVAILABLE
}

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct Filters { q: String, value: String, wo: String, column: usize, page: Option<u32>, page_size: Option<u32> }

#[derive(Deserialize)] #[serde(deny_unknown_fields)]
struct LotKey { site_id:i16,lot_code:String }
async fn stock_detail(State(db):State<Option<PgPool>>,axum::Extension(actor):axum::Extension<crate::LocalPilot>,Query(key):Query<LotKey>) -> Result<Json<Value>,StatusCode> {
    if key.site_id<=0 || key.lot_code.is_empty() || key.lot_code.contains('\0'){return Err(StatusCode::BAD_REQUEST);}
    sqlx::query_scalar::<_,Value>("SELECT to_jsonb(l) FROM portal.stock_rows(portal.actor($1)) l WHERE l.site_id=$2 AND l.lot_code=$3")
        .bind(actor.actor).bind(key.site_id).bind(key.lot_code).fetch_optional(&db.ok_or(StatusCode::SERVICE_UNAVAILABLE)?).await.map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?.map(Json).ok_or(StatusCode::NOT_FOUND)
}

async fn read(State(db): State<Option<PgPool>>, axum::Extension(actor):axum::Extension<crate::LocalPilot>, Path(name): Path<String>, Query(p): Query<Filters>)
    -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let fail = |status, message: &str| (status,Json(json!({"error":message})));
    // Only queries in this catalogue enter the SQL string. User-provided values are bound below.
    let (headers, records) = match name.as_str() {
        "published-models" => ("Model meter|Nama|Revisi|Kode PLN|Acuan standar dan edisi", "SELECT r.id::text AS id,jsonb_build_array(m.code,coalesce(r.specification#>>'{_product_master,name}',m.name),r.revision,r.specification->>'pln_code',r.specification->>'standard') AS cells FROM engineering.product_models m JOIN LATERAL (SELECT id,revision,specification FROM engineering.model_revisions WHERE model_id=m.id AND status='Released' ORDER BY revision DESC LIMIT 1) r ON true WHERE m.active"),
        "release-recipes" => ("Resep|Revisi|Jenis uji","SELECT v.id::text AS id,jsonb_build_array(r.code,v.revision,r.template_kind) AS cells FROM engineering.recipe_versions v JOIN engineering.recipes r ON r.id=v.recipe_id WHERE v.status='Released'"),
        "materials" => ("Material|Nama|Satuan","SELECT code AS id,xmin::text AS version,jsonb_build_array(code,name,uom) AS cells FROM warehouse.materials WHERE active"),
        "wo-routes" => ("Work order|Rute|Urutan|Kode proses|Flow Control|Revisi rute|Resep uji", "SELECT concat(o.id,'/',s.id) AS id,jsonb_build_array(o.order_no,v.code,s.position,p.code,s.flow_control,v.revision,(SELECT concat(rc.code,' · ',rv.revision) FROM engineering.recipe_versions rv JOIN engineering.recipes rc ON rc.id=rv.recipe_id WHERE rv.id=s.recipe_version_id)) AS cells FROM planning.production_orders o JOIN engineering.route_versions v ON v.id=o.route_version_id JOIN engineering.route_steps s ON s.route_version_id=v.id JOIN engineering.process_definitions p ON p.id=s.process_id AND s.enabled"),
        "laser" => ("Barcode unit|Nomor seri|Work order|Station|Hasil", "SELECT r.id::text AS id,jsonb_build_array(u.primary_barcode,u.bound_serial,o.order_no,st.code,r.outcome) AS cells FROM production.process_runs r JOIN engineering.route_steps s ON s.id=r.route_step_id JOIN engineering.process_definitions p ON p.id=s.process_id JOIN production.units u ON u.id=r.unit_id JOIN planning.production_orders o ON o.id=r.order_id JOIN mes.stations st ON st.id=r.station_id WHERE lower(p.name) LIKE '%laser%'"),
        "order-options" => ("Model meter|Rute|Seri identitas|ID revisi model|ID revisi rute|Revisi model|Revisi rute|Kode PLN|Nama lokal|Nama Inggris|Kode kategori|PCB", "SELECT concat(r.id,'/',v.id,'/',s.code) AS id,jsonb_build_array(m.code,v.code,s.code,r.id,v.id,r.revision,v.revision,r.specification->>'pln_code',
            coalesce(r.specification#>>'{_product_master,name}',m.name),r.specification#>>'{_product_master,english_name}',r.specification#>>'{_product_master,category_code}',r.specification#>>'{_product_master,pcb}') AS cells
            FROM engineering.model_revisions r JOIN engineering.product_models m ON m.id=r.model_id JOIN engineering.route_versions v ON v.model_revision_id=r.id JOIN engineering.identity_series s ON s.model_revision_id=r.id WHERE m.active AND r.status='Released' AND v.status='Released' AND engineering.route_has_station_coverage(v.id)
            AND NOT EXISTS(SELECT FROM production.serial_namespace_conflicts x WHERE x.namespace=s.serial_namespace)"),
        "orders" => ("Work order|Model meter|Target|Status|Tanggal target selesai|Kode PLN", "SELECT (o.id)::text AS id,o.xmin::text AS version,r.id AS model_revision, jsonb_build_array(o.order_no,m.code,o.planned_qty,o.status,o.expected_date,r.specification->>'pln_code') AS cells FROM planning.production_orders o JOIN engineering.model_revisions r ON r.id=o.model_revision_id JOIN engineering.product_models m ON m.id=r.model_id"),
        "requests" => ("MR Harian|Work order|Tanggal produksi|Target|Status", "SELECT (r.id)::text AS id,r.xmin::text AS version, jsonb_build_array(r.request_no,o.order_no,r.production_date,r.target_qty,CASE WHEN r.cancelled_at IS NOT NULL THEN 'Cancelled' WHEN rc.has_variance THEN 'Variance' WHEN rc.id IS NOT NULL THEN 'Received' WHEN i.id IS NOT NULL THEN 'Issued' WHEN r.approved_at IS NOT NULL THEN 'Approved' ELSE 'Requested' END) AS cells FROM planning.material_requests r JOIN planning.production_orders o ON o.id=r.order_id LEFT JOIN warehouse.material_issues i ON i.request_id=r.id LEFT JOIN production.material_receipts rc ON rc.issue_id=i.id"),
        "stock" => ("Lot|Material|Lokasi|On-hand|Dicadangkan|Tersedia", "SELECT s.lot_code AS id,s.site_id,jsonb_build_array(s.lot_code,s.material,s.location,s.on_hand,s.reserved,s.available) AS cells FROM portal.stock_rows(portal.actor($8)) s"),
        "bom" => ("Model meter|Revisi|Material|Jumlah per meter", "SELECT (concat(r.id,'/',b.material))::text AS id,CASE WHEN r.status='Draft' THEN b.xmin::text END AS version, jsonb_build_array(m.code,r.revision,b.material,b.per_meter) AS cells FROM engineering.bom_lines b JOIN engineering.model_revisions r ON r.id=b.model_revision_id JOIN engineering.product_models m ON m.id=r.model_id"),
        "incoming" => ("Nomor surat jalan|Nama pemasok|Lot|Jumlah|IQC", "SELECT (i.lot_code)::text AS id, jsonb_build_array(i.incoming_no,i.supplier,i.lot_code,i.quantity,i.iqc_result) AS cells FROM demo_logistics.incoming_lots i"),
        "issues" => ("MR Harian|Work order|Lot|Jumlah", "SELECT (concat(i.id,'/',il.lot_code))::text AS id, jsonb_build_array(r.request_no,o.order_no,il.lot_code,il.quantity) AS cells FROM warehouse.material_issues i JOIN warehouse.material_issue_lines il ON il.issue_id=i.id JOIN planning.material_requests r ON r.id=i.request_id JOIN planning.production_orders o ON o.id=r.order_id"),
        "receipts" => ("MR Harian|Work order|Lot|Keluar gudang|Diterima produksi", "SELECT (concat(rc.id,'/',rl.lot_code))::text AS id, jsonb_build_array(r.request_no,o.order_no,rl.lot_code,il.quantity,rl.received) AS cells FROM production.material_receipts rc JOIN production.material_receipt_lines rl ON rl.receipt_id=rc.id JOIN warehouse.material_issue_lines il ON il.issue_id=rc.issue_id AND il.lot_code=rl.lot_code JOIN warehouse.material_issues i ON i.id=rc.issue_id JOIN planning.material_requests r ON r.id=i.request_id JOIN planning.production_orders o ON o.id=r.order_id"),
        "units" => ("Barcode unit|Nomor seri|Work order|Status", "SELECT (u.id)::text AS id, jsonb_build_array(u.primary_barcode,u.bound_serial,o.order_no,u.status) AS cells FROM production.units u JOIN planning.production_orders o ON o.id=u.order_id"),
        "runs" => ("Barcode unit|Work order|Station|Siklus uji|Hasil|Rute|Revisi rute|Resep uji", "SELECT (r.run_no)::text AS id, jsonb_build_array(u.primary_barcode,o.order_no,s.code,r.test_cycle,r.outcome,v.code,v.revision,(SELECT concat(rc.code,' · ',rv.revision) FROM engineering.recipe_versions rv JOIN engineering.recipes rc ON rc.id=rv.recipe_id WHERE rv.id=r.recipe_version_id)) AS cells FROM production.process_runs r JOIN production.units u ON u.id=r.unit_id JOIN planning.production_orders o ON o.id=r.order_id JOIN mes.stations s ON s.id=r.station_id JOIN engineering.route_versions v ON v.id=r.route_version_id"),
        "ng" => ("Barcode unit|Work order|Kode cacat|Status", "SELECT (d.id)::text AS id, jsonb_build_array(u.primary_barcode,o.order_no,c.code,d.status) AS cells FROM quality.defects d JOIN production.units u ON u.id=d.unit_id JOIN planning.production_orders o ON o.id=u.order_id JOIN quality.defect_codes c ON c.id=d.defect_code_id"),
        "repairs" => ("Barcode unit|Work order|Tindakan|Status", "SELECT (a.id)::text AS id, jsonb_build_array(u.primary_barcode,o.order_no,a.action,d.status) AS cells FROM production.repair_actions a JOIN quality.defects d ON d.id=a.defect_id JOIN production.units u ON u.id=d.unit_id JOIN planning.production_orders o ON o.id=u.order_id"),
        "fg" => ("Barcode unit|Nomor seri|Work order|Box|Pallet|Model meter|Kode PLN", "SELECT (l.id)::text AS id,rev.id AS model_revision, jsonb_build_array(u.primary_barcode,u.bound_serial,o.order_no,l.external_box_id,l.external_pallet_id,m.code,rev.specification->>'pln_code') AS cells FROM warehouse.packing_links l JOIN production.units u ON u.id=l.unit_id JOIN planning.production_orders o ON o.id=u.order_id JOIN engineering.model_revisions rev ON rev.id=u.model_revision_id JOIN engineering.product_models m ON m.id=rev.model_id WHERE l.removed_at IS NULL"),
        "packing" => ("Packing list|Pelanggan|OQC|Hasil|Lokasi|Tipe meter dan kode PLN", "SELECT (p.packing_no)::text AS id, jsonb_build_array(p.packing_no,c.name,p.oqc_no,p.oqc_result,p.location,(SELECT string_agg(DISTINCT concat_ws(' · ',m.code,nullif(r.specification->>'pln_code','')),', ' ORDER BY concat_ws(' · ',m.code,nullif(r.specification->>'pln_code',''))) FROM demo_logistics.packing_items i JOIN warehouse.packing_links l ON l.id=i.packing_link_id JOIN production.units u ON u.id=l.unit_id JOIN engineering.model_revisions r ON r.id=u.model_revision_id JOIN engineering.product_models m ON m.id=r.model_id WHERE i.packing_no=p.packing_no AND l.removed_at IS NULL)) AS cells FROM demo_logistics.packing_lists p JOIN mes.customers c ON c.id=p.customer_id"),
        "deliveries" => ("Nomor surat jalan|Packing list|Tujuan|Bukti terima", "SELECT (d.delivery_no)::text AS id, jsonb_build_array(d.delivery_no,d.packing_no,d.destination,d.pod_no) AS cells FROM demo_logistics.deliveries d"),
        "models" => ("Model produk|Nama|Revisi|Status|Kode PLN|Keluarga produk", "SELECT r.id::text AS id,r.xmin::text AS version, jsonb_build_array(m.code,coalesce(r.specification#>>'{_product_master,name}',m.name),r.revision,r.status,r.specification->>'pln_code',f.name) AS cells FROM engineering.product_models m JOIN engineering.model_revisions r ON r.model_id=m.id JOIN engineering.product_families f ON f.code=m.family WHERE m.active"),
        "processes" => ("Kode proses|Nama|Grup proses|Urutan", "SELECT (p.id)::text AS id,p.xmin::text AS version, jsonb_build_array(p.code,p.name,p.process_group,p.sequence_default) AS cells FROM engineering.process_definitions p WHERE p.active"),
        "routes" => ("Rute|Revisi|Urutan|Kode proses|Flow Control", "SELECT (s.id)::text AS id,CASE WHEN v.status='Draft' THEN v.edit_version::text END AS version, jsonb_build_array(v.code,v.revision,s.position,p.code,s.flow_control) AS cells FROM engineering.route_steps s JOIN engineering.route_versions v ON v.id=s.route_version_id JOIN engineering.process_definitions p ON p.id=s.process_id WHERE s.enabled"),
        "recipes" => ("Resep|Revisi|Jenis uji|Item uji|Titik uji", "SELECT (concat(v.id,'/',i.id,'/',p.id))::text AS id, jsonb_build_array(r.code,v.revision,r.template_kind,i.code,p.point_code) AS cells FROM engineering.recipes r JOIN engineering.recipe_versions v ON v.recipe_id=r.id LEFT JOIN engineering.test_items i ON i.recipe_version_id=v.id LEFT JOIN engineering.test_points p ON p.test_item_id=i.id"),
        "stations" => ("Station|Nama|Lini", "SELECT (s.id)::text AS id,s.xmin::text AS version, jsonb_build_array(s.code,s.name,l.code) AS cells FROM mes.stations s JOIN mes.lines l ON l.id=s.line_id WHERE s.active"),
        "audit" => ("Waktu|Aksi|Objek|Pengguna", "SELECT (e.id)::text AS id, jsonb_build_array(to_char(e.created_at AT TIME ZONE 'Asia/Jakarta','YYYY-MM-DD HH24:MI:SS'),e.action,e.entity_kind,u.display_name) AS cells FROM mes.audit_events e LEFT JOIN mes.users u ON u.id=e.actor_id"),
        "roles" => ("Peran|Izin", "SELECT (concat(r.id,'/',p.id))::text AS id, jsonb_build_array(r.name,p.code) AS cells FROM mes.roles r LEFT JOIN mes.role_permissions rp ON rp.role_id=r.id LEFT JOIN mes.permissions p ON p.id=rp.permission_id"),
        _ => return Err(fail(StatusCode::NOT_FOUND, "Sumber data halaman ini belum terhubung.")),
    };
    let headers: Vec<_> = headers.split('|').collect();
    let page = p.page.unwrap_or(1);
    let size = p.page_size.unwrap_or(25);
    if page == 0 || !(1..=100).contains(&size) || p.column >= headers.len() || p.q.len()>512 || p.value.len()>512 || p.wo.len()>160 {
        return Err(fail(StatusCode::BAD_REQUEST, "Filter tidak valid."));
    }
    let db = db.ok_or_else(|| fail(StatusCode::SERVICE_UNAVAILABLE, "Koneksi database MES belum tersedia."))?;
    let ordering = match name.as_str() {
        "wo-routes" => "cells->>0,(cells->>2)::int,id",
        "routes" => "cells->>0,(cells->>1)::int,(cells->>2)::int,id",
        _ => "cells->>0,id",
    };
    // Legacy register aliases for the same WO/units must not reveal another site's targets.
    let scoped_records=match name.as_str() {
        "orders"|"units"=>format!("{records} WHERE portal.planning_wo_read(portal.actor($8),o.id)"),
        "wo-routes"=>format!("{records} WHERE portal.planning_wo_read(portal.actor($8),o.id)"),
        "audit"=>format!("{records} WHERE (e.action IN ('planning.request_replacement','planning.decide_replacement') AND EXISTS(SELECT FROM portal.order_site os WHERE os.order_id=(e.changes#>>'{{input,order_id}}')::uuid AND portal.has_perm(portal.actor($8),os.site_id,'access.audit'))) OR (e.action='portal.configure_access' AND portal.has_perm(portal.actor($8),(e.changes#>>'{{input,site_id}}')::smallint,'access.audit'))"),
        _=>records.to_string(),
    };
    let site_column=if name=="stock"{",site_id"}else{""};
    let sql = format!("WITH records AS ({scoped_records}), matches AS (
        SELECT id,cells,to_jsonb(records)->>'version' AS version,to_jsonb(records)->'model_revision' AS model_revision{site_column} FROM records
        WHERE ($8::text IS NOT DISTINCT FROM $8::text) AND ($1='' OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(cells) AS cell(val)
            WHERE strpos(lower(val),lower($1))>0))
          AND ($3='' OR strpos(lower(cells->>$2::int), lower($3))>0)
          AND ($6='' OR cells->>$7::int=$6)
     ), selected AS (SELECT id,cells,model_revision,version{site_column} FROM matches ORDER BY {ordering} LIMIT $4 OFFSET $5)
    SELECT jsonb_build_object('total',(SELECT count(*) FROM matches),
        'items',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY {ordering}) FROM selected s),'[]'))::text");
    let row: String = sqlx::query_scalar(&sql).bind(p.q.trim()).bind(p.column as i32).bind(p.value.trim())
        .bind(i64::from(size)).bind(i64::from(page-1)*i64::from(size)).bind(p.wo)
        .bind(headers.iter().position(|s| *s=="Work order").map(|i|i as i32)).bind(actor.actor).fetch_one(&db).await
        .map_err(|err| if err.as_database_error().and_then(|e| e.code()).is_some_and(|s| s=="42P01") {
            fail(StatusCode::SERVICE_UNAVAILABLE, "Sumber data halaman ini belum terhubung.")
        } else { fail(StatusCode::SERVICE_UNAVAILABLE, "Koneksi database MES belum tersedia.") })?;
    let mut data: Value = serde_json::from_str(&row).expect("PostgreSQL generated JSON");
    data["headers"] = json!(headers);
    Ok(Json(data))
}
