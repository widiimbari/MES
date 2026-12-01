use super::*;

pub(super) fn routes() -> Router<PgPool> {
    let b="/api/v1/planning/work-orders/{wo}/short-close";
    Router::new().route(b,get(summary)).route(&format!("{b}/requests"),post(request))
      .route(&format!("{b}/requests/{{id}}/decision"),post(decide))
      .route(&format!("{b}/materials/{{mr}}/resolution"),post(resolve))
      .layer(axum::middleware::map_response(|mut r:axum::response::Response|async move {r.headers_mut().insert(axum::http::header::CACHE_CONTROL,axum::http::HeaderValue::from_static("no-store"));r}))
}
fn id(v:&str)->Result<String,Failure> {Uuid::parse_str(v).map(|x|x.to_string()).map_err(|_|fail(StatusCode::BAD_REQUEST,"Invalid UUID"))}
async fn summary(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(wo):Path<String>)->Reply {
    sqlx::query_scalar::<_,Value>("SELECT planning.short_summary(portal.actor($1),$2::text::uuid)").bind(p.actor).bind(id(&wo)?).fetch_one(&db).await.map(Json).map_err(database_error)
}
#[derive(Deserialize,Serialize)] #[serde(deny_unknown_fields)] struct Submit {reason:String,mr_id:String,material:String,summary_version:String}
#[derive(Deserialize,Serialize)] #[serde(deny_unknown_fields)] struct Decision {decision:String,reason:String,version:u32,summary_version:String}
#[derive(Deserialize,Serialize)] #[serde(deny_unknown_fields)] struct Resolution {side:String,reason:String,material:String,summary_version:String}
async fn request(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,h:HeaderMap,Path(wo):Path<String>,Json(b):Json<Submit>)->Reply {
    let mut v=json!(b); v["action"]=json!("request");v["order_id"]=json!(id(&wo)?);v["mr_id"]=json!(id(&b.mr_id)?);execute(db,p,h,Command::ShortClose,v).await
}
async fn decide(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,h:HeaderMap,Path((wo,req)):Path<(String,String)>,Json(b):Json<Decision>)->Reply {
    if !matches!(b.decision.as_str(),"approve"|"reject") {return Err(fail(StatusCode::UNPROCESSABLE_ENTITY,"INVALID_SHORT_CLOSE"));}
    let mut v=json!(b);v["action"]=json!("decide");v["order_id"]=json!(id(&wo)?);v["request_id"]=json!(id(&req)?);execute(db,p,h,Command::ShortClose,v).await
}
async fn resolve(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,h:HeaderMap,Path((wo,mr)):Path<(String,String)>,Json(b):Json<Resolution>)->Reply {
    if !matches!(b.side.as_str(),"warehouse"|"production") {return Err(fail(StatusCode::UNPROCESSABLE_ENTITY,"INVALID_SHORT_CLOSE"));}
    let mut v=json!(b);v["action"]=json!(b.side);v["order_id"]=json!(id(&wo)?);v["mr_id"]=json!(id(&mr)?);execute(db,p,h,Command::ShortClose,v).await
}
