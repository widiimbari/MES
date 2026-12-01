use super::*;
use axum::extract::rejection::QueryRejection;
type Params<T> = Result<Query<T>, QueryRejection>;

pub(super) fn routes()->Router<PgPool>{
    Router::new().route("/api/v1/production/repair-station/cases",get(cases))
        .route("/api/v1/production/repair-station/lookup",get(repair))
        .route("/api/v1/production/laser-station/jobs",get(jobs))
        .route("/api/v1/production/laser-station/lookup",get(laser))
        .layer(axum::middleware::map_response(|mut r:axum::response::Response|async move {r.headers_mut().insert(axum::http::header::CACHE_CONTROL,axum::http::HeaderValue::from_static("no-store"));r}))
}
fn bad()->Failure{fail(StatusCode::BAD_REQUEST,"INVALID_STATION_QUERY")}
fn err(e:sqlx::Error)->Failure{
    if let Some(d)=e.as_database_error(){match (d.code().as_deref(),d.message()){
        (Some("P0002"),_)=>return fail(StatusCode::NOT_FOUND,"RECORD_NOT_FOUND"),
        (Some("P0001"),"ACCESS_DENIED")=>return fail(StatusCode::FORBIDDEN,"ACCESS_DENIED"),
        (Some("P0001"),"IDENTITY_AMBIGUOUS")=>return fail(StatusCode::CONFLICT,"IDENTITY_AMBIGUOUS"),_=>{}}}
    eprintln!("Station lookup: {e}");fail(StatusCode::SERVICE_UNAVAILABLE,"STATION_UNAVAILABLE")
}
#[derive(Deserialize)] #[serde(deny_unknown_fields)] struct Page {page:Option<i32>}
async fn list(db:PgPool,p:LocalPilot,kind:&str,q:Page)->Reply{
    let page=q.page.unwrap_or(1);if page<1{return Err(bad())}
    sqlx::query_scalar("SELECT production.station_list(portal.actor($1),$2,$3)").bind(p.actor).bind(kind).bind(page).fetch_one(&db).await.map(Json).map_err(err)
}
async fn cases(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,q:Params<Page>)->Reply{list(db,p,"repair",q.map_err(|_|bad())?.0).await}
async fn jobs(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,q:Params<Page>)->Reply{list(db,p,"laser",q.map_err(|_|bad())?.0).await}
fn valid(s:&Option<String>)->bool{s.as_ref().is_none_or(|x|!x.trim().is_empty() && x.len()<=640 && x.chars().count()<=160 && !x.chars().any(char::is_control))}
#[derive(Deserialize)] #[serde(deny_unknown_fields)] struct Repair {scan:Option<String>,case_id:Option<i64>}
async fn repair(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,q:Params<Repair>)->Reply{
    let Query(q)=q.map_err(|_|bad())?;
    if !valid(&q.scan) || q.scan.is_none() && q.case_id.is_none() || q.case_id.is_some_and(|v|v<=0){return Err(bad())}
    sqlx::query_scalar("SELECT production.repair_lookup(portal.actor($1),$2,$3)").bind(p.actor).bind(q.scan).bind(q.case_id).fetch_one(&db).await.map(Json).map_err(err)
}
#[derive(Deserialize)] #[serde(deny_unknown_fields)] struct Laser {scan:Option<String>,job_id:String}
async fn laser(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,q:Params<Laser>)->Reply{
    let Query(q)=q.map_err(|_|bad())?;
    if !valid(&q.scan){return Err(bad())} let job=Uuid::parse_str(&q.job_id).map_err(|_|bad())?;
    sqlx::query_scalar("SELECT production.laser_lookup(portal.actor($1),$2,$3)").bind(p.actor).bind(job).bind(q.scan).fetch_one(&db).await.map(Json).map_err(err)
}
