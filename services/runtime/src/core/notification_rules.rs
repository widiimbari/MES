use super::*;
use std::sync::LazyLock;

static CATALOG: LazyLock<Value> = LazyLock::new(||serde_json::from_str(include_str!("notification_catalog.json")).expect("compiled notification catalog"));
pub(super) fn routes()->Router<PgPool> {
    let base="/api/v1/access/sites/{site}/notification-rules";
    Router::new().route(base,get(list).post(save)).route(&format!("{base}/catalog"),get(catalog))
        .route(&format!("{base}/preview"),post(preview)).route(&format!("{base}/history"),get(history))
        .layer(axum::middleware::map_response(|mut r:axum::response::Response| async move {r.headers_mut().insert(axum::http::header::CACHE_CONTROL,axum::http::HeaderValue::from_static("no-store"));r}))
}
fn invalid()->Failure{fail(StatusCode::UNPROCESSABLE_ENTITY,"INVALID_NOTIFICATION_RULE")}
fn denied()->Failure{fail(StatusCode::FORBIDDEN,"ACCESS_DENIED")}
fn contains(list:&Value,v:&Value)->bool{list.as_array().is_some_and(|a|a.contains(v))}
fn text(v:&Value,max:usize)->bool{v.as_str().is_some_and(|s|!s.trim().is_empty()&&s.len()<=max)}
fn check(c:&Value)->Result<&'static Value,Failure>{
    let fields=["menu","name","state","source","operator","value","unit","recipient","priority","escalate_minutes","pic_id","role","object_key"];
    if !c.as_object().is_some_and(|o|o.keys().all(|k|fields.contains(&k.as_str())) && fields[..9].iter().all(|k|o.contains_key(*k))) || !text(&c["name"],160)
        || !matches!(c["state"].as_str(),Some("draft"|"active"|"disabled")) || !contains(&CATALOG["priorities"],&c["priority"]) || !contains(&CATALOG["recipients"],&c["recipient"])
        || (!c["escalate_minutes"].is_null() && !c["escalate_minutes"].as_i64().is_some_and(|v|(1..=43200).contains(&v)))
        || (!c["object_key"].is_null() && !text(&c["object_key"],200))
        || (!c["pic_id"].is_null() && (c["recipient"]!="pic" || !c["pic_id"].as_str().is_some_and(|s|Uuid::parse_str(s).is_ok())))
        || (if c["recipient"]=="assigned_role"{!contains(&CATALOG["roles"],&c["role"])}else{!c["role"].is_null()}) {return Err(invalid());}
    let menu=CATALOG["menus"].as_array().unwrap().iter().find(|m|m["path"]==c["menu"]).ok_or_else(invalid)?;
    if c["source"].is_null(){if c["state"]=="active" || ["operator","value","unit"].iter().any(|k|!c[*k].is_null()){return Err(invalid());}return Ok(menu);}
    if !contains(&menu["sources"],&c["source"]){return Err(invalid());}
    let s=CATALOG["sources"].as_array().unwrap().iter().find(|s|s["id"]==c["source"]).ok_or_else(invalid)?;
    if !contains(&s["operators"],&c["operator"]) || s["unit"]!=c["unit"] || !contains(&s["recipients"],&c["recipient"]) ||
        (if s["values"].as_array().unwrap().is_empty(){!c["value"].is_number()}else{!contains(&s["values"],&c["value"])}){return Err(invalid());}
    Ok(menu)
}
async fn catalog(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(site):Path<i16>)->Reply{
    let gaps=sqlx::query_scalar::<_,Value>("SELECT (SELECT jsonb_object_agg(s->>'id',portal.source_gap($2,s->>'id')) FROM jsonb_array_elements($3) s) WHERE portal.has_perm(portal.actor($1),$2,'routing.manage')")
        .bind(p.actor).bind(site).bind(&CATALOG["sources"]).fetch_optional(&db).await.map_err(database_error)?.ok_or_else(denied)?;
    let mut catalog=CATALOG.clone();for s in catalog["sources"].as_array_mut().unwrap(){let gap=&gaps[s["id"].as_str().unwrap()];s["ready"]=json!(gap.is_null());s["readiness"]=json!(if gap.is_null(){"connected"}else{"not_connected"});s["readiness_code"]=gap.clone();}
    if gaps["wo_attribute.field_count"].is_null() {for m in catalog["menus"].as_array_mut().unwrap().iter_mut().filter(|m|m["path"]=="planning/work-order-attributes"){m["gap"]=Value::Null;m["gap_code"]=Value::Null;}}
    Ok(Json(catalog))
}
async fn list(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(site):Path<i16>)->Reply{
    sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at,r.id) FROM portal.notification_rule r WHERE site_id=$2),'[]')) WHERE portal.has_perm(portal.actor($1),$2,'routing.manage')").bind(p.actor).bind(site).fetch_optional(&db).await.map_err(database_error)?.map(Json).ok_or_else(denied)
}
#[derive(Deserialize,Serialize)] #[serde(deny_unknown_fields)] struct Save{id:String,version:u32,reason:String,config:Value}
async fn save(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(site):Path<i16>,h:HeaderMap,Json(b):Json<Save>)->Reply{
    check(&b.config)?;if Uuid::parse_str(&b.id).is_err() || b.reason.trim().is_empty() || b.reason.len()>1000{return Err(invalid());}
    let mut v=json!(b);v["site_id"]=json!(site);execute(db,p,h,Command::NotificationRule,v).await
}
#[derive(Deserialize)] #[serde(deny_unknown_fields)] struct Preview{config:Value}
async fn preview(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(site):Path<i16>,Json(b):Json<Preview>)->Reply{
    let menu=check(&b.config)?;
    let (mut rows,attribute_ready,reason)=sqlx::query_as::<_,(Value,bool,Option<String>)>("SELECT coalesce((SELECT jsonb_agg(x.item) FROM (SELECT jsonb_build_object('object_key',o.object_key,'value',o.value,'recipients',coalesce((SELECT jsonb_agg(to_jsonb(t)) FROM portal.rule_targets($3,o,false)t),'[]')) item FROM portal.rule_observation o WHERE o.site_id=$2 AND o.source=$3::jsonb->>'source' AND ($3->>'object_key' IS NULL OR o.object_key=$3->>'object_key') AND portal.rule_can_read(portal.actor($1),o) AND portal.rule_matches($3,o.value) ORDER BY o.object_key LIMIT 51)x),'[]'),EXISTS(SELECT FROM portal.wo_attribute_counts WHERE site_id=$2),portal.source_gap($2,$3->>'source') WHERE portal.has_perm(portal.actor($1),$2,'routing.manage')").bind(p.actor).bind(site).bind(&b.config).fetch_optional(&db).await.map_err(database_error)?.ok_or_else(denied)?;
    let no_gap=menu["path"]=="planning/work-order-attributes" && attribute_ready;
    let a=rows.as_array_mut().unwrap();if reason.is_some(){a.clear();}let truncated=a.len()>50;a.truncate(50);let status=if reason.is_some(){"not_connected"}else if a.is_empty(){"no_visible_match"}else{"matched"};Ok(Json(json!({"matches":rows,"gap":if no_gap{&Value::Null}else{&menu["gap"]},"gap_code":if no_gap{&Value::Null}else{&menu["gap_code"]},"truncated":truncated,"match_status":status,"readiness_code":reason})))
}
async fn history(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(site):Path<i16>)->Reply{
    sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY created_at DESC,id) FROM (SELECT id,rule_id,rule_version,menu,event,created_at,ARRAY(SELECT DISTINCT message_id FROM portal.rule_personal_link WHERE event_id=e.id ORDER BY message_id) AS message_ids,CASE WHEN initial_targets='{}' THEN 'NO_ELIGIBLE_RECIPIENT' ELSE 'DELIVERED' END AS result FROM portal.events e WHERE site_id=$2 AND rule_id IS NOT NULL ORDER BY created_at DESC,id LIMIT 200)h),'[]')) WHERE portal.has_perm(portal.actor($1),$2,'routing.manage')").bind(p.actor).bind(site).fetch_optional(&db).await.map_err(database_error)?.map(Json).ok_or_else(denied)
}
