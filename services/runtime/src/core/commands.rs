#[path = "fixture_adapter.rs"]
pub(super) mod fixture_adapter;
#[path = "station_fixture.rs"]
mod station_fixture;
mod access;
mod notification_rules;
mod short_close;
mod station_lookup;

use axum::{
    Json, Router,
    extract::{Extension, Path, Query, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post, put},
};
use serde::{Deserialize, Serialize};
use serde_json::{Number, Value, json};
use sqlx::{PgPool, Row};
use std::collections::BTreeMap;
use uuid::Uuid;

pub use mes_runtime::LocalPilot;

type Failure = (StatusCode, Json<Value>);
type Reply = Result<Json<Value>, Failure>;

fn fail(status: StatusCode, message: &str) -> Failure {
    (status, Json(json!({"error":message})))
}
fn database_error(error: sqlx::Error) -> Failure {
    if let Some(db) = error.as_database_error() {
        let code = db.code().unwrap_or_default();
        match code.as_ref() {
            "P0001" if db.message()=="INVALID_SHORT_CLOSE" => return fail(StatusCode::UNPROCESSABLE_ENTITY, db.message()),
            "P0002" => return fail(StatusCode::NOT_FOUND, "Referenced record not found"),
            "P0001" if db.message()=="CHOICE_LIST_NOT_FOUND" => return fail(StatusCode::NOT_FOUND, db.message()),
            "P0001" if matches!(db.message(),"RUN_OPERATOR_REQUIRED"|"REPLACEMENT_SELF_DECISION") => return fail(StatusCode::FORBIDDEN, db.message()),
            "P0001" if db.message()=="ACCESS_DENIED" => return fail(StatusCode::FORBIDDEN, db.message()),
            "P0001" if matches!(db.message(),"INVALID_REPLACEMENT"|"INVALID_ACCESS_SETTINGS"|"SOURCE_SCOPE_REQUIRED") => return fail(StatusCode::UNPROCESSABLE_ENTITY, db.message()),
             "P0001" if matches!(db.message(),"INVALID_ITEM_OPERATION"|"INVALID_ITEM_OBSERVATION"|"UNSUPPORTED_ITEM_EVALUATOR"|"INVALID_WORK_ORDER"|"INVALID_WORK_ORDER_ATTRIBUTE"|"INVALID_MATERIAL_REQUEST"|"UNSUPPORTED_FLOW_CONTROL") =>
                return fail(StatusCode::UNPROCESSABLE_ENTITY, db.message()),
            "P0001" if matches!(db.message(),"POWER_CHECK_UNSUPPORTED"|"INVALID_POWER_CHECK"|"INVALID_TEST_ITEM"|"UNSUPPORTED_ITEM_COPY"|"INVALID_ITEM_ORDER"|"ITEM_DEPENDENCY_ORDER"|"ITEM_COMMAND_ORDER"|"INVALID_FUNCTION_PLAN"|"INVALID_FUNCTION_PLAN_COPY_PROVENANCE"|"INVALID_PRODUCT_FIELD"|"INVALID_PRODUCT_VALUE"|"INVALID_IDENTITY_SERIES"|"INVALID_CHOICE_LIST") =>
                return fail(StatusCode::UNPROCESSABLE_ENTITY, db.message()),
            "P0001"
                if db
                    .message()
                    .bytes()
                    .all(|b| b.is_ascii_uppercase() || b == b'_') =>
            {
                return fail(StatusCode::CONFLICT, db.message());
            }
            "23505" if db.constraint()==Some("route_step_active_position") =>
                return fail(StatusCode::CONFLICT,"ROUTE_STEP_POSITION_CONFLICT"),
            "23505" if db.constraint()==Some("serial_reservations_serial_key") =>
                return fail(StatusCode::CONFLICT,"SERIAL_OUTPUT_ALREADY_RESERVED"),
            "23505" => {
                return fail(
                    StatusCode::CONFLICT,
                    "Document or identifier already exists",
                );
            }
            "21000" => return fail(StatusCode::UNPROCESSABLE_ENTITY, "Duplicate material line"),
            "23503" | "23514" | "23502" => {
                return fail(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "Invalid reference or quantity",
                );
            }
            c if c.starts_with("22") => {
                return fail(StatusCode::UNPROCESSABLE_ENTITY, "Invalid field value");
            }
            _ => {}
        }
    }
    eprintln!("MES local command database error: {error}");
    fail(
        StatusCode::SERVICE_UNAVAILABLE,
        "Command could not be recorded",
    )
}

enum Command {
    ShortClose,
    NotificationRule,
    ConfigureAccess,
    PowerCheck,
    StationFixture,
    ItemOperation,
    Record,
    Meter,
    ProductMaster,
    ChoiceList,
    RouteDraft,
    IdentitySeries,
    RouteEdit,
    ModelRelease,
    WorkOrder,
    WorkOrderDraft,
    WorkOrderDraftEdit,
    WorkOrderAllocate,
    WorkOrderRelease,
    ReplacementRequest,
    ReplacementDecision,
    WorkOrderAttributes,
    MaterialRequest,
    Approval,
    Issue,
    Receipt,
}
impl Command {
    fn definition(&self) -> (&'static str, &'static str) {
        match self {
            Self::ShortClose => ("planning.short_close","planning.short_command(p,actor_id)"),
            Self::NotificationRule => ("portal.notification_rule","portal.save_notification_rule(p,actor_id)"),
            Self::ConfigureAccess => ("portal.configure_access","portal.configure(p,actor_id)"),
            Self::PowerCheck => ("engineering.wo_power_check", "planning.wo_power_check_save(p,actor_id)"),
            Self::StationFixture => ("production.station_fixture",""),
            Self::ItemOperation => ("production.item_operation","production.item_operation(p,actor_id)"),
            Self::Record => ("portal.record_action", "CASE WHEN p->>'source' IN ('routes','bom') THEN engineering.draft_record_action(p) ELSE mes.record_action(p) END"),
            Self::Meter => ("engineering.add_meter","engineering.save_product_model(p)"),
            Self::ProductMaster => ("engineering.product_master","engineering.save_family(p)"),
            Self::ChoiceList => ("engineering.choice_list","engineering.edit_choice_list(p)"),
            Self::RouteDraft => ("engineering.route_draft","engineering.route_draft(p)"),
            Self::IdentitySeries => ("engineering.identity_series","engineering.provision_identity_series(p)"),
            Self::RouteEdit => ("engineering.edit_route","CASE WHEN p->>'action'='function_plan' THEN engineering.save_function_plan(p) WHEN p->>'action' IN ('order_items','copy_test_item') THEN engineering.edit_test_list(p) ELSE engineering.edit_route(p) END"),
            Self::ModelRelease => (
                "engineering.release_model",
                "engineering.release_model_bom((p->>'revision')::int,p->'bom',p->>'bom_version')",
            ),
            Self::WorkOrder => (
                "planning.create_work_order",
                "planning.create_work_order(p,request_key,actor_id)",
            ),
            Self::WorkOrderDraft => (
                "planning.create_work_order_draft",
                "planning.create_work_order_draft(p,request_key,actor_id)",
            ),
            Self::WorkOrderAllocate => (
                "planning.allocate_work_order",
                "planning.allocate_work_order(p,request_key,actor_id)",
            ),
            Self::WorkOrderRelease => (
                "planning.release_work_order",
                "planning.release_work_order((p->>'order_id')::uuid,(p->>'version')::integer)",
            ),
            Self::ReplacementRequest => ("planning.request_replacement","planning.meter_replacement(p,request_key,actor_id)"),
            Self::ReplacementDecision => ("planning.decide_replacement","planning.meter_replacement(p,request_key,actor_id)"),
            Self::WorkOrderDraftEdit => (
                "planning.update_work_order_draft",
                "planning.update_work_order_draft(p,actor_id)",
            ),
            Self::WorkOrderAttributes => (
                "planning.configure_work_order_attributes",
                "planning.configure_work_order_attributes(p)",
            ),
            Self::MaterialRequest => (
                "planning.request_material",
                "planning.request_material(p,actor_id)",
            ),
            Self::Approval => (
                "warehouse.approve_request",
                "warehouse.approve_material_request((p->>'request_id')::uuid,actor_id)",
            ),
            Self::Issue => (
                "warehouse.issue_material",
                "warehouse.issue_material((p->>'request_id')::uuid,p->'lots',actor_id)",
            ),
            Self::Receipt => (
                "production.receive_material",
                "production.receive_material((p->>'issue_id')::uuid,p->'lots',actor_id)",
            ),
        }
    }
}

impl Command {
    fn permission(&self, p: &Value) -> Result<String, Failure> {
        let (domain, verb) = match self {
            Self::ShortClose => ("short_close",match p["action"].as_str(){Some("request")=>"request",Some("decide")=>"decide",Some("warehouse")=>"warehouse",Some("production")=>"production",_=>return Err(fail(StatusCode::UNPROCESSABLE_ENTITY,"INVALID_SHORT_CLOSE"))}),
            Self::NotificationRule => ("routing","manage"),
            Self::ConfigureAccess => match p["action"].as_str(){Some("account")=>("access","manage"),Some("rule")=>("routing","manage"),_=>return Err(fail(StatusCode::UNPROCESSABLE_ENTITY,"INVALID_ACCESS_SETTINGS"))},
            Self::Record => {
                let domain = match p["source"].as_str() {
                    Some("orders" | "requests") => "planning",
                    Some("materials") => "warehouse",
                    Some("stations" | "processes" | "models" | "routes" | "bom") => "engineering",
                    _ => return Err(fail(StatusCode::UNPROCESSABLE_ENTITY, "Invalid record type")),
                };
                let verb = match p["action"].as_str() {
                    Some("edit") => "edit",
                    Some("delete") => "delete",
                    _ => return Err(fail(StatusCode::UNPROCESSABLE_ENTITY,"Invalid record action")),
                };
                (domain,verb)
            }
            Self::ChoiceList => ("engineering",match p["action"].as_str() {
                Some("create") => "create",
                Some("rename" | "add_item" | "remove_item") => "edit",
                Some("archive") => "delete",
                _ => return Err(fail(StatusCode::UNPROCESSABLE_ENTITY,"INVALID_CHOICE_LIST")),
            }),
            Self::ProductMaster => ("engineering",match p["action"].as_str() {
                Some("create") => "create",
                Some("archive" | "remove_field") => "delete",
                Some("rename" | "field") => "edit",
                _ => return Err(fail(StatusCode::UNPROCESSABLE_ENTITY, "Invalid family action")),
            }),
            Self::Meter => ("engineering",if p["base"].is_null() {"create"} else {"edit"}),
            Self::RouteDraft | Self::IdentitySeries => ("engineering","create"),
            Self::RouteEdit if p["action"]=="release" => ("engineering","release"),
            Self::RouteEdit | Self::PowerCheck => ("engineering","edit"),
            Self::ModelRelease => ("engineering","release"),
            Self::WorkOrder | Self::WorkOrderDraft | Self::WorkOrderAllocate | Self::MaterialRequest => ("planning","create"),
            Self::WorkOrderDraftEdit => ("planning","edit"),
            Self::WorkOrderRelease => ("planning","release"),
            Self::ReplacementRequest => ("planning","create"),
            Self::ReplacementDecision => ("planning","release"),
            Self::WorkOrderAttributes => ("planning",match p["action"].as_str() {
                Some("field") => "edit",
                Some("remove_field") => "delete",
                _ => return Err(fail(StatusCode::UNPROCESSABLE_ENTITY, "INVALID_WORK_ORDER_ATTRIBUTE")),
            }),
            Self::Approval | Self::Issue => ("warehouse","release"),
            Self::Receipt | Self::ItemOperation | Self::StationFixture => ("production","create"),
        };
        Ok(format!("{domain}.{verb}"))
    }
    fn generated_code(&self, p: &Value) -> Option<(&'static str,&'static str)> {
        match self {
            Self::Meter if p["base"].is_null() => Some(("code","MDL")),
            Self::RouteDraft if p["base"].is_null() => Some(("code","RTE")),
            Self::WorkOrder => Some(("order_no","WO")),
            Self::WorkOrderDraft => Some(("order_no","WO")),
            Self::MaterialRequest => Some(("request_no","MR")),
            _ => None,
        }
    }
}

async fn execute(
    db: PgPool,
    pilot: LocalPilot,
    headers: HeaderMap,
    command: Command,
    mut body: Value,
) -> Reply {
    let actor = pilot.actor.ok_or_else(|| {
        fail(
            StatusCode::FORBIDDEN,
            "Local command actor is not configured",
        )
    })?;
    let key = headers
        .get("idempotency-key")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| Uuid::parse_str(s).ok())
        .filter(|value| !value.is_nil())
        .ok_or_else(|| fail(StatusCode::BAD_REQUEST, "Supply a UUID Idempotency-Key"))?
        .to_string();
    let payload = body.to_string();
    let (name, call) = command.definition();
    let mut tx = db.begin().await.map_err(database_error)?;
    let actor_id: String = sqlx::query_scalar(
        "SELECT id::text FROM mes.users WHERE login_name=$1 AND active FOR SHARE",
    )
    .bind(actor)
    .fetch_optional(&mut *tx)
    .await
    .map_err(database_error)?
    .ok_or_else(|| {
        fail(
            StatusCode::FORBIDDEN,
            "Local command actor is inactive or unknown",
        )
    })?;
    let permission = command.permission(&body)?;
    let allowed = if matches!(command,Command::ShortClose) {
        let site: i16=sqlx::query_scalar("SELECT site_id FROM portal.order_site WHERE order_id=($2::jsonb->>'order_id')::uuid AND portal.planning_wo_read($1::text::uuid,order_id)").bind(&actor_id).bind(&body).fetch_optional(&mut *tx).await.map_err(database_error)?.ok_or_else(||fail(StatusCode::NOT_FOUND,"Scope unavailable"))?;
        sqlx::query("SELECT pg_advisory_xact_lock(570057,$1)").bind(i32::from(site)).execute(&mut *tx).await.map_err(database_error)?;
        sqlx::query_scalar("SELECT planning.short_permitted($1::text::uuid,($2::jsonb->>'order_id')::uuid,$2->>'action')").bind(&actor_id).bind(&body).fetch_one(&mut *tx).await.map_err(database_error)?
    } else if matches!(command,Command::NotificationRule|Command::ConfigureAccess|Command::ReplacementRequest|Command::ReplacementDecision) {
        // Serialize routing/config changes and writes (including replay) in a site.
        let site:Option<i16>=sqlx::query_scalar("SELECT coalesce(($1::jsonb->>'site_id')::smallint,(SELECT site_id FROM portal.order_site WHERE order_id=($1::jsonb->>'order_id')::uuid))")
            .bind(&body).fetch_one(&mut *tx).await.map_err(database_error)?;
        let site=site.ok_or_else(||fail(StatusCode::NOT_FOUND,"Scope unavailable"))?;
        sqlx::query("SELECT pg_advisory_xact_lock(570057,$1)").bind(i32::from(site)).execute(&mut *tx).await.map_err(database_error)?;
        if matches!(command,Command::ReplacementDecision) {
            let own:bool=sqlx::query_scalar("SELECT EXISTS(SELECT FROM planning.meter_replacements r WHERE r.id=($2::jsonb->>'request_id')::uuid AND r.order_id=($2::jsonb->>'order_id')::uuid AND r.requested_by=$1::text::uuid AND portal.wo_perm(r.requested_by,r.order_id,'replacement.read'))")
                .bind(&actor_id).bind(&body).fetch_one(&mut *tx).await.map_err(database_error)?;
            if own {return Err(fail(StatusCode::FORBIDDEN,"REPLACEMENT_SELF_DECISION"));}
        }
        let sql=match command {
            Command::NotificationRule|Command::ConfigureAccess=>"SELECT portal.has_perm($1::text::uuid,$2,$3)",
            Command::ReplacementRequest=>"SELECT portal.wo_perm($1::text::uuid,$3::text::uuid,'replacement.request') FROM portal.order_site WHERE order_id=$3::text::uuid AND site_id=$2",
            _=>"SELECT EXISTS(SELECT FROM portal.decision_targets(r) t WHERE t.user_id=$1::text::uuid) AND (r.status='Pending' OR r.decided_by=$1::text::uuid) FROM planning.meter_replacements r JOIN portal.order_site s ON s.order_id=r.order_id WHERE r.id=($3::text::jsonb->>'request_id')::uuid AND r.order_id=($3::text::jsonb->>'order_id')::uuid AND s.site_id=$2"
        };
        let arg=match command {Command::NotificationRule|Command::ConfigureAccess=>permission.clone(),Command::ReplacementRequest=>body["order_id"].as_str().unwrap_or("").to_owned(),_=>payload.clone()};
        sqlx::query_scalar::<_,bool>(sql).bind(&actor_id).bind(site).bind(arg).fetch_optional(&mut *tx).await.map_err(database_error)?.unwrap_or(false)
    } else {sqlx::query_scalar("SELECT EXISTS(SELECT FROM mes.portal_permissions WHERE user_id=$1::text::uuid AND code=$2)")
        .bind(&actor_id).bind(&permission).fetch_one(&mut *tx).await.map_err(database_error)?};
    if !allowed { return Err(fail(StatusCode::FORBIDDEN, "Permission denied")); }
    // A global Planning command grant is necessary but is not a WO site assignment.
    if matches!(command,Command::WorkOrder|Command::WorkOrderDraft) {
        let assigned:bool=sqlx::query_scalar("SELECT EXISTS(SELECT FROM portal.site_permissions WHERE user_id=$1::text::uuid AND code='replacement.read')").bind(&actor_id).fetch_one(&mut *tx).await.map_err(database_error)?;
        if !assigned{return Err(fail(StatusCode::FORBIDDEN,"WO_SCOPE_REQUIRED"));}
    }
    if matches!(command,Command::WorkOrderAllocate|Command::WorkOrderRelease|Command::WorkOrderDraftEdit|Command::MaterialRequest) || (matches!(command,Command::Record) && body["source"]=="orders") {
        let wo=if matches!(command,Command::Record){body["id"].as_str()}else{body["order_id"].as_str()};
        let assigned:bool=sqlx::query_scalar("SELECT portal.wo_perm($1::text::uuid,$2::text::uuid,'replacement.read')").bind(&actor_id).bind(wo).fetch_one(&mut *tx).await.map_err(database_error)?;
        if !assigned{return Err(fail(StatusCode::NOT_FOUND,"Work order not found"));}
    }
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(&key)
        .execute(&mut *tx)
        .await
        .map_err(database_error)?;
    let digest: Vec<u8> =
        sqlx::query_scalar("SELECT sha256(convert_to(($1::text::jsonb)::text,'UTF8'))")
            .bind(&payload)
            .fetch_one(&mut *tx)
            .await
            .map_err(database_error)?;
    let existing = sqlx::query("SELECT command,actor_id::text,payload_sha256,result::text FROM mes.command_receipts WHERE request_key=$1::text::uuid")
        .bind(&key).fetch_optional(&mut *tx).await.map_err(database_error)?;
    let result: String = if let Some(row) = existing {
        if row.get::<String, _>("command") != name
            || row.get::<String, _>("actor_id") != actor_id
            || row.get::<Vec<u8>, _>("payload_sha256") != digest
        {
            return Err(fail(
                StatusCode::CONFLICT,
                "Idempotency key was used for another request",
            ));
        }
        row.get("result")
    } else {
        if let Some((field, prefix)) = command.generated_code(&body) {
            if body[field].as_str().unwrap_or("").trim().is_empty() {
                let value: String = sqlx::query_scalar("SELECT mes.next_portal_code($1)")
                    .bind(prefix).fetch_one(&mut *tx).await.map_err(database_error)?;
                body[field]=json!(value);
            }
        }
        let result: String = if matches!(command, Command::StationFixture) {
            station_fixture::execute(&mut tx, &body, &actor_id, &key).await?
        } else {
            let sql = format!(
                "SELECT ({call})::text FROM (SELECT $1::text::jsonb AS p,$2::text::uuid AS request_key,$3::text::uuid AS actor_id) args"
            );
            sqlx::query_scalar(&sql)
                .bind(body.to_string())
                .bind(&key)
                .bind(&actor_id)
                .fetch_one(&mut *tx)
                .await
                .map_err(database_error)?
        };
        if matches!(command,Command::WorkOrder|Command::WorkOrderDraft) {
            let mapped=sqlx::query("INSERT INTO portal.order_site(order_id,site_id) SELECT ($1::text::jsonb->>'id')::uuid,site_id FROM portal.account WHERE user_id=$2::text::uuid AND enabled").bind(&result).bind(&actor_id).execute(&mut *tx).await.map_err(database_error)?;
            if mapped.rows_affected()!=1{return Err(fail(StatusCode::FORBIDDEN,"WO_SCOPE_REQUIRED"));}
        }
        sqlx::query("INSERT INTO mes.command_receipts(request_key,command,actor_id,payload_sha256,result) VALUES($1::text::uuid,$2,$3::text::uuid,$4,$5::text::jsonb)")
            .bind(&key).bind(name).bind(&actor_id).bind(digest).bind(&result).execute(&mut *tx).await.map_err(database_error)?;
        sqlx::query("INSERT INTO mes.audit_events(entity_uuid,actor_id,correlation_id,entity_kind,action,changes)
            VALUES ($1::text::uuid,$2::text::uuid,$1::text::uuid,'portal_command',$3,
                jsonb_build_object('permission',$4::text,'input',$5::text::jsonb,'result',$6::text::jsonb))")
            .bind(&key).bind(&actor_id).bind(name).bind(permission).bind(body.to_string()).bind(&result)
            .execute(&mut *tx).await.map_err(database_error)?;
        result
    };
    let value = serde_json::from_str(&result)
        .map_err(|_| fail(StatusCode::INTERNAL_SERVER_ERROR, "Invalid command result"))?;
    tx.commit().await.map_err(database_error)?;
    Ok(Json(value))
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct BomLine {
    material: String,
    per_meter: Number,
    scrap_pct: Option<Number>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Release {
    bom: Vec<BomLine>,
    bom_version: Option<String>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct WorkOrder {
    #[serde(default)]
    order_no: String,
    #[serde(default, skip_serializing_if="Option::is_none")]
    order_name: Option<String>,
    #[serde(default, skip_serializing_if="Option::is_none")]
    order_date: Option<String>,
    #[serde(default, skip_serializing_if="Option::is_none")]
    notes: Option<String>,
    #[serde(default, skip_serializing_if="Option::is_none")]
    customer_id: Option<i32>,
    model_revision_id: i32,
    route_version_id: i32,
    identity_series: String,
    quantity: i32,
    material_qty: Option<i32>,
    production_type: Option<String>,
    expected_date: Option<String>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct WorkOrderDraft {
    #[serde(default)]
    order_no: String,
    order_name: String,
    order_date: String,
    expected_date: Option<String>,
    notes: Option<String>,
    customer_id: Option<i32>,
    #[serde(default, skip_serializing_if="Option::is_none")]
    attribute_version: Option<i32>,
    #[serde(default, skip_serializing_if="Option::is_none")]
    attributes: Option<Value>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct WorkOrderAllocation {
    order_id: String,
    version: i32,
    model_revision_id: i32,
    route_version_id: i32,
    identity_series: String,
    quantity: i32,
    material_qty: Option<i32>,
    production_type: Option<String>,
    expected_date: Option<String>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Request {
    #[serde(default)]
    request_no: String,
    order_id: String,
    production_date: String,
    target_qty: i32,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Issue {
    request_id: String,
    lots: BTreeMap<String, Number>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    issue_id: String,
    lots: BTreeMap<String, Number>,
}

async fn release(
    State(db): State<PgPool>,
    Extension(p): Extension<LocalPilot>,
    h: HeaderMap,
    Path(id): Path<i32>,
    Json(b): Json<Release>,
) -> Reply {
    let mut body=json!({"revision":id,"bom":b.bom});
    if let Some(version)=b.bom_version { body["bom_version"]=json!(version); }
    execute(
        db,
        p,
        h,
        Command::ModelRelease,
        body,
    )
    .await
}
async fn work_order(
    State(db): State<PgPool>,
    Extension(p): Extension<LocalPilot>,
    h: HeaderMap,
    Json(b): Json<WorkOrder>,
) -> Reply {
    execute(db, p, h, Command::WorkOrder, json!(b)).await
}
async fn work_order_draft(
    State(db): State<PgPool>,
    Extension(p): Extension<LocalPilot>,
    h: HeaderMap,
    Json(b): Json<WorkOrderDraft>,
) -> Reply {
    execute(db, p, h, Command::WorkOrderDraft, json!(b)).await
}
async fn work_order_draft_edit(
    State(db): State<PgPool>,
    Extension(p): Extension<LocalPilot>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(mut b): Json<Value>,
) -> Reply {
    if !b.is_object() { return Err(fail(StatusCode::UNPROCESSABLE_ENTITY,"INVALID_WORK_ORDER")); }
    b["order_id"] = json!(id);
    execute(db, p, h, Command::WorkOrderDraftEdit, b).await
}
async fn work_order_allocate(
    State(db): State<PgPool>,
    Extension(p): Extension<LocalPilot>,
    h: HeaderMap,
    Path(id): Path<String>,
    Json(mut b): Json<WorkOrderAllocation>,
) -> Reply {
    b.order_id=id;
    execute(db, p, h, Command::WorkOrderAllocate, json!(b)).await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReleaseWorkOrder { version: i32 }

async fn work_order_release(
    State(db): State<PgPool>, Extension(p): Extension<LocalPilot>, h: HeaderMap,
    Path(id): Path<String>, Json(b): Json<ReleaseWorkOrder>,
) -> Reply {
    let id = Uuid::parse_str(&id).map_err(|_| fail(StatusCode::BAD_REQUEST,"Invalid WO UUID"))?;
    if b.version < 0 { return Err(fail(StatusCode::UNPROCESSABLE_ENTITY,"INVALID_WORK_ORDER")); }
    execute(db,p,h,Command::WorkOrderRelease,json!({"order_id":id.to_string(),"version":b.version})).await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReplacementRequest { source_unit_id: String, reason: String }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReplacementDecision { decision: String, version: u32, reason: String }
async fn replacement_request(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,h:HeaderMap,
    Path(wo):Path<String>,Json(b):Json<ReplacementRequest>) -> Reply {
    execute(db,p,h,Command::ReplacementRequest,json!({"order_id":wo,"source_unit_id":b.source_unit_id,"reason":b.reason})).await
}
async fn replacement_by_submission(State(db):State<PgPool>, Extension(p):Extension<LocalPilot>,
    Path((wo,key)):Path<(String,String)>) -> Reply {
    let wo=Uuid::parse_str(&wo).map_err(|_| fail(StatusCode::BAD_REQUEST,"Invalid WO UUID"))?;
    let key=Uuid::parse_str(&key).ok().filter(|k| !k.is_nil())
        .ok_or_else(|| fail(StatusCode::BAD_REQUEST,"Invalid submission UUID"))?;
    // Permission, receipt ownership, and current state are read in the same snapshot.
    let row=sqlx::query_scalar::<_,Option<Value>>("SELECT (
        SELECT to_jsonb(d) FROM mes.command_receipts c JOIN planning.meter_replacement_details d
          ON d.id=(c.result->>'id')::uuid AND d.requested_by=c.actor_id AND d.order_id=$3
        WHERE c.request_key=$2 AND c.actor_id=p.user_id AND c.command='planning.request_replacement'
    ) FROM (SELECT portal.actor($1) AS user_id) p WHERE portal.wo_perm(p.user_id,$3,'replacement.request')")
        .bind(p.actor).bind(key).bind(wo).fetch_optional(&db).await.map_err(database_error)?
        .ok_or_else(|| fail(StatusCode::FORBIDDEN,"Permission denied"))?;
    row.map(Json).ok_or_else(|| fail(StatusCode::NOT_FOUND,"Submission not found"))
}
async fn replacement_decision(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,h:HeaderMap,
    Path((wo,id)):Path<(String,String)>,Json(b):Json<ReplacementDecision>) -> Reply {
    execute(db,p,h,Command::ReplacementDecision,json!({"order_id":wo,"request_id":id,"decision":b.decision,"version":b.version,"reason":b.reason})).await
}
async fn work_order_attributes(
    State(db): State<PgPool>,
    Extension(p): Extension<LocalPilot>,
    h: HeaderMap,
    Json(b): Json<Value>,
) -> Reply {
    execute(db, p, h, Command::WorkOrderAttributes, b).await
}
async fn material_request(
    State(db): State<PgPool>,
    Extension(p): Extension<LocalPilot>,
    h: HeaderMap,
    Json(b): Json<Request>,
) -> Reply {
    execute(db, p, h, Command::MaterialRequest, json!(b)).await
}
async fn approve(
    State(db): State<PgPool>,
    Extension(p): Extension<LocalPilot>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Reply {
    execute(db, p, h, Command::Approval, json!({"request_id":id})).await
}
async fn issue(
    State(db): State<PgPool>,
    Extension(p): Extension<LocalPilot>,
    h: HeaderMap,
    Json(b): Json<Issue>,
) -> Reply {
    execute(db, p, h, Command::Issue, json!(b)).await
}
async fn receipt(
    State(db): State<PgPool>,
    Extension(p): Extension<LocalPilot>,
    h: HeaderMap,
    Json(b): Json<Receipt>,
) -> Reply {
    execute(db, p, h, Command::Receipt, json!(b)).await
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct MeterSpec {
    #[serde(default)]
    code: String, model: String, phases: Option<i64>, profile: Option<String>, specification: String,
    #[serde(default, deserialize_with="product_text", skip_serializing_if="Option::is_none")]
    english_name: Option<String>,
    #[serde(default, deserialize_with="product_text", skip_serializing_if="Option::is_none")]
    category_code: Option<String>,
    #[serde(default, deserialize_with="product_text", skip_serializing_if="Option::is_none")]
    pcb: Option<String>,
    ratings: Option<mes_runtime::meter_ratings::Ratings>, base: Option<i32>, previous: Option<Value>,
    #[serde(skip_serializing_if="Option::is_none")]
    family: Option<String>,
    #[serde(skip_serializing_if="Option::is_none")]
    master_version: Option<i32>,
    #[serde(skip_serializing_if="Option::is_none")]
    extra: Option<BTreeMap<String,Value>>,
}

// An omitted edit field inherits the source revision. A supplied field must be a string.
fn product_text<'de, D: serde::Deserializer<'de>>(value: D) -> Result<Option<String>, D::Error> {
    String::deserialize(value).map(Some)
}

async fn save_meter(State(db): State<PgPool>, Extension(p): Extension<LocalPilot>, h: HeaderMap, Json(mut b): Json<MeterSpec>) -> Reply {
    // On edit, add_meter checks the code and name against the locked source revision.
    if b.base.is_none() && ((!b.code.is_empty() && !mes_runtime::identifier(&b.code)) || b.model.trim().is_empty())
        || b.specification.len()>1000
    {
        return Err(fail(StatusCode::UNPROCESSABLE_ENTITY,"Periksa isian yang dikirim."));
    }
    if b.family.as_deref().unwrap_or("ELECTRICITY_METER")=="ELECTRICITY_METER" {
        let (Some(phases),Some(profile @ ("STS"|"NON_STS")),Some(ratings))=(b.phases,b.profile.as_deref(),b.ratings.as_mut()) else {
            return Err(fail(StatusCode::UNPROCESSABLE_ENTITY,"Periksa isian yang dikirim."));
        };
        ratings.trim_model_codes();
        ratings.check(phases,profile).map_err(|message| fail(StatusCode::UNPROCESSABLE_ENTITY,message))?;
    } else if b.phases.is_some() || b.profile.is_some() || b.ratings.is_some() {
        return Err(fail(StatusCode::UNPROCESSABLE_ENTITY,"Periksa isian yang dikirim."));
    }
    execute(db,p,h,Command::Meter,json!(b)).await
}

async fn configure_family(State(db): State<PgPool>, Extension(p): Extension<LocalPilot>, h: HeaderMap, Json(b): Json<Value>) -> Reply {
    execute(db,p,h,Command::ProductMaster,b).await
}

async fn edit_choice_list(State(db): State<PgPool>, Extension(p): Extension<LocalPilot>, h: HeaderMap, Json(b): Json<Value>) -> Reply {
    execute(db,p,h,Command::ChoiceList,b).await
}

async fn draft_route(State(db): State<PgPool>, Extension(p): Extension<LocalPilot>, h: HeaderMap, Json(b): Json<Value>) -> Reply {
    execute(db,p,h,Command::RouteDraft,b).await
}
async fn edit_route(State(db): State<PgPool>, Extension(p): Extension<LocalPilot>, h: HeaderMap, Json(b): Json<Value>) -> Reply {
    execute(db,p,h,Command::RouteEdit,b).await
}
async fn provision_series(State(db): State<PgPool>, Extension(p): Extension<LocalPilot>, h: HeaderMap, Json(b): Json<Value>) -> Reply {
    execute(db,p,h,Command::IdentitySeries,b).await
}
async fn permissions(State(db): State<PgPool>, Extension(p): Extension<LocalPilot>) -> Reply {
    let permissions: Vec<String> = sqlx::query_scalar("SELECT code FROM mes.portal_permissions WHERE login_name=$1 ORDER BY code")
        .bind(p.actor).fetch_all(&db).await.map_err(database_error)?;
    Ok(Json(json!(permissions)))
}

async fn session_actor(State(db): State<PgPool>, Extension(p): Extension<LocalPilot>) -> Reply {
    let actor = sqlx::query_as::<_, (String, String, String)>(
        "SELECT id::text, login_name, display_name FROM mes.users WHERE login_name=$1 AND active",
    ).bind(p.actor).fetch_optional(&db).await.map_err(database_error)?;
    Ok(Json(match actor {
        Some((id, login, name)) => json!({"user_id":id,"login_name":login,"display_name":name}),
        None => json!({"user_id":null,"login_name":null,"display_name":null}),
    }))
}

async fn record_action(State(db): State<PgPool>, Extension(p): Extension<LocalPilot>, h: HeaderMap, Json(b): Json<Value>) -> Reply {
    execute(db,p,h,Command::Record,b).await
}
pub fn routes() -> Router<PgPool> {
    // 256 rows of 46 free-text fields x 512 characters x up to 12 JSON bytes
    // (escaped surrogate pairs), plus 14 one-character flags and JSON structure.
    let power_check_put = put(power_check_save).layer(axum::extract::DefaultBodyLimit::max(80 * 1024 * 1024));
    Router::new()
        .route("/api/v1/planning/work-orders/{id}/steps/{step}/power-check", power_check_put.get(power_check_read))
        .route("/api/v1/session/permissions",get(permissions))
        .route("/api/v1/session/actor",get(session_actor))
        .merge(access::routes())
        .merge(short_close::routes())
        .merge(station_lookup::routes())
        .merge(notification_rules::routes())
        .route("/api/v1/production/run-items",post(item_operation))
        .route("/api/v1/station/fixture-runs",post(station_scan))
        .route("/api/v1/station/fixture-runs/{run}",get(station_evidence))
        .route("/api/v1/records/actions",post(record_action))
        .route("/api/v1/engineering/meters",post(save_meter))
        .route("/api/v1/engineering/product-master",post(configure_family))
        .route("/api/v1/engineering/choice-lists",post(edit_choice_list))
        .route("/api/v1/engineering/routes/draft",post(draft_route))
        .route("/api/v1/engineering/routes/edit",post(edit_route))
        .route("/api/v1/engineering/identity-series",post(provision_series))
        .route(
            "/api/v1/engineering/model-revisions/{id}/release",
            post(release),
        )
        .route("/api/v1/planning/work-orders", post(work_order))
        .route("/api/v1/planning/work-order-drafts", post(work_order_draft))
        .route("/api/v1/planning/work-order-drafts/{id}", put(work_order_draft_edit))
        .route("/api/v1/planning/work-orders/{id}/allocate", post(work_order_allocate))
        .route("/api/v1/planning/work-orders/{id}/release", post(work_order_release))
        .route("/api/v1/planning/work-orders/{id}/replacements",post(replacement_request))
        .route("/api/v1/planning/work-orders/{id}/replacements/by-submission/{key}",get(replacement_by_submission)
            .layer(axum::middleware::map_response(|mut r:axum::response::Response| async move {
                r.headers_mut().insert(axum::http::header::CACHE_CONTROL,"no-store".parse().unwrap()); r
            })))
        .route("/api/v1/planning/work-orders/{id}/replacements/{request}/decision",post(replacement_decision))
        .route("/api/v1/planning/work-order-attributes", post(work_order_attributes))
        .route("/api/v1/planning/material-requests", post(material_request))
        .route(
            "/api/v1/warehouse/material-requests/{id}/approve",
            post(approve),
        )
        .route("/api/v1/warehouse/material-issues", post(issue))
        .route("/api/v1/production/material-receipts", post(receipt))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PowerCheckRevision { revision: Option<i32> }

async fn power_check_read(State(db):State<PgPool>, Path((wo,step)):Path<(String,i32)>, Query(q):Query<PowerCheckRevision>) -> Reply {
    let wo = Uuid::parse_str(&wo).map_err(|_| fail(StatusCode::BAD_REQUEST,"Invalid work order ID"))?;
    let raw:String=sqlx::query_scalar("SELECT planning.wo_power_check_read($1,$2,$3)::text")
        .bind(wo).bind(step).bind(q.revision).fetch_one(&db).await.map_err(database_error)?;
    serde_json::from_str(&raw).map(Json).map_err(|_|fail(StatusCode::INTERNAL_SERVER_ERROR,"Invalid stored Power Check list"))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SavePowerCheck { expected_revision: i32, rows: Vec<Value> }

async fn power_check_save(State(db):State<PgPool>, Extension(p):Extension<LocalPilot>, h:HeaderMap,
    Path((wo,step)):Path<(String,i32)>, Json(b):Json<SavePowerCheck>) -> Reply {
    let wo = Uuid::parse_str(&wo).map_err(|_| fail(StatusCode::BAD_REQUEST,"Invalid work order ID"))?;
    execute(db,p,h,Command::PowerCheck,json!({"wo_id":wo.to_string(),"step_id":step,"expected_revision":b.expected_revision,"rows":b.rows})).await
}


#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StationScan { barcode:String, step:Option<i32> }

fn fixture_agent() -> Result<String,Failure> {
    std::env::var("MES_FIXTURE_AGENT").ok().filter(|a| !a.trim().is_empty())
        .ok_or_else(||fail(StatusCode::FORBIDDEN,"FIXTURE_STATION_DISABLED"))
}

async fn station_scan(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,h:HeaderMap,Json(b):Json<StationScan>) -> Reply {
    execute(db,p,h,Command::StationFixture,json!({"barcode":b.barcode,"step":b.step,"agent":fixture_agent()?})).await
}

async fn station_evidence(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(run):Path<String>) -> Reply {
    let id=Uuid::parse_str(&run).map_err(|_|fail(StatusCode::BAD_REQUEST,"Invalid run ID"))?;
    let raw:String=sqlx::query_scalar("SELECT production.station_fixture_evidence(r.id)::text FROM production.process_runs r
        JOIN production.station_fixture_runs f ON f.run_id=r.id JOIN mes.station_agents a ON a.id=r.agent_id
        JOIN mes.users u ON u.id=r.operator_id AND u.active JOIN mes.portal_permissions p ON p.user_id=u.id AND p.code='production.create'
        WHERE r.id=$1::text::uuid AND a.code=$2 AND u.login_name=$3")
        .bind(id.to_string()).bind(fixture_agent()?).bind(p.actor).fetch_optional(&db).await.map_err(database_error)?
        .ok_or_else(||fail(StatusCode::NOT_FOUND,"Station run not found"))?;
    Ok(Json(serde_json::from_str(&raw).map_err(|_|fail(StatusCode::INTERNAL_SERVER_ERROR,"Invalid station evidence"))?))
}

async fn item_operation(State(db): State<PgPool>, Extension(p): Extension<LocalPilot>, h: HeaderMap, Json(b): Json<Value>) -> Reply {
    execute(db,p,h,Command::ItemOperation,b).await
}
