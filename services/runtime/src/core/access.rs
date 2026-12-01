use super::*;

pub(super) fn routes() -> Router<PgPool> {
    Router::new()
        .route("/api/v1/access/session",get(session))
        .route("/api/v1/access/sites/{site}/settings",get(settings).post(configure))
        .route("/api/v1/access/sites/{site}/audit",get(audit))
        .route("/api/v1/access/sites/{site}/routing-audit",get(routing_audit))
        .route("/api/v1/planning/work-orders/{wo}/replacement-access",get(wo_access))
        .route("/api/v1/inbox",get(inbox))
        .route("/api/v1/inbox/{id}",get(item))
        .route("/api/v1/inbox/{id}/stock-lot",get(stock_target))
        .route("/api/v1/inbox/{id}/read",post(mark))
        .layer(axum::middleware::map_response(|mut r:axum::response::Response| async move {
            r.headers_mut().insert(axum::http::header::CACHE_CONTROL,axum::http::HeaderValue::from_static("no-store")); r
        }))
}

fn denied()->Failure {fail(StatusCode::FORBIDDEN,"ACCESS_DENIED")}
fn missing()->Failure {fail(StatusCode::NOT_FOUND,"Record not found")}

async fn session(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>) -> Reply {
    let mut v=sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('user_id',u.id,'sites',coalesce((SELECT jsonb_agg(jsonb_build_object('site_id',d.site_id,'code',s.code,'permissions',d.permissions)) FROM portal.account_directory d JOIN mes.sites s ON s.id=d.site_id WHERE d.user_id=u.id AND d.enabled),'[]'), 'legacy_global',ARRAY(SELECT code FROM mes.portal_permissions WHERE user_id=u.id ORDER BY code),'events',ARRAY['replacement.requested','replacement.approved','replacement.rejected']) FROM mes.users u WHERE login_name=$1 AND active")
        .bind(p.actor).fetch_optional(&db).await.map_err(database_error)?.ok_or_else(denied)?;
    v["catalog"]=serde_json::from_str(include_str!("access_catalog.json")).map_err(|_|fail(StatusCode::INTERNAL_SERVER_ERROR,"Invalid access catalog"))?;
    Ok(Json(v))
}
fn uuid(s:&str)->Result<Uuid,Failure>{Uuid::parse_str(s).map_err(|_|fail(StatusCode::BAD_REQUEST,"Invalid UUID"))}
async fn wo_access(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(wo):Path<String>) -> Reply {
    let wo=uuid(&wo)?;
    sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('site_id',site_id,'can_read',true,'can_request',portal.wo_perm(portal.actor($1),order_id,'replacement.request')) FROM portal.order_site WHERE order_id=$2 AND portal.wo_perm(portal.actor($1),order_id,'replacement.read')")
        .bind(p.actor).bind(wo).fetch_optional(&db).await.map_err(database_error)?.map(Json).ok_or_else(missing)
}
async fn settings(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(site):Path<i16>) -> Reply {
    sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('site_id',$2::smallint,'version',coalesce(sp.version,0),'accounts',coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.login_name) FROM portal.account_directory d WHERE d.site_id=$2),'[]'),
      'roles',(SELECT jsonb_object_agg(role,permissions) FROM (SELECT substr(r.code,8) role,array_agg(p.code ORDER BY p.code) permissions FROM mes.roles r JOIN mes.role_permissions g ON g.role_id=r.id JOIN mes.permissions p ON p.id=g.permission_id WHERE r.code IN ('portal.viewer','portal.requester','portal.decider') GROUP BY r.code) roles)||'{\"none\":[]}'::jsonb,
      'rule',jsonb_build_object('manager',coalesce(sp.manager,true),'pic_id',sp.pic_id),'undelivered',coalesce((SELECT jsonb_agg(jsonb_build_object('event_id',e.id,'event',e.event,'created_at',e.created_at,'reason','NO_ELIGIBLE_RECIPIENT') ORDER BY e.created_at DESC) FROM portal.events e JOIN planning.meter_replacements r ON r.id=e.request_id JOIN portal.order_site os ON os.order_id=r.order_id WHERE os.site_id=$2 AND (e.event<>'replacement.requested' OR r.status='Pending') AND NOT EXISTS(SELECT FROM portal.deliveries d WHERE d.id=e.id)),'[]'))
      FROM mes.sites s LEFT JOIN portal.site_policy sp ON sp.site_id=s.id WHERE s.id=$2 AND (portal.has_perm(portal.actor($1),s.id,'access.manage') OR portal.has_perm(portal.actor($1),s.id,'routing.manage'))")
        .bind(p.actor).bind(site).fetch_optional(&db).await.map_err(database_error)?.map(Json).ok_or_else(denied)
}
async fn configure(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(site):Path<i16>,h:HeaderMap,Json(mut b):Json<Value>)->Reply {
    let keys=match b["action"].as_str(){Some("account")=> &["action","version","reason","user_id","login_name","display_name","enabled","active","role","manager_id","delegate_id","valid_from","valid_until"][..],Some("rule")=> &["action","version","reason","manager","pic_id"][..],_=>return Err(fail(StatusCode::UNPROCESSABLE_ENTITY,"INVALID_ACCESS_SETTINGS"))};
    if b.as_object().is_none_or(|o|o.keys().any(|k|!keys.contains(&k.as_str()))) {return Err(fail(StatusCode::UNPROCESSABLE_ENTITY,"INVALID_ACCESS_SETTINGS"));}
    b["site_id"]=json!(site);execute(db,p,h,Command::ConfigureAccess,b).await
}
#[derive(Deserialize)] #[serde(deny_unknown_fields)]
struct Page {page:Option<u32>,page_size:Option<u32>}
impl Page {fn bounds(self)->Result<(i64,i64,i64),Failure>{let n=i64::from(self.page.unwrap_or(1));let k=i64::from(self.page_size.unwrap_or(25));if n<1||!(1..=100).contains(&k){Err(fail(StatusCode::BAD_REQUEST,"Invalid page"))}else{Ok((n,k,(n-1)*k))}}}
async fn audit(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(site):Path<i16>,Query(q):Query<Page>)->Reply {
    let(n,k,off)=q.bounds()?;
    sqlx::query_scalar::<_,Value>("WITH entries AS (SELECT * FROM portal.config_audit WHERE site_id=$2) SELECT jsonb_build_object('page',$3::bigint,'page_size',$4::bigint,'total',(SELECT count(*) FROM entries),'items',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY created_at DESC,id) FROM (SELECT * FROM entries ORDER BY created_at DESC,id LIMIT $4 OFFSET $5)t),'[]')) WHERE portal.has_perm(portal.actor($1),$2,'access.audit')")
        .bind(p.actor).bind(site).bind(n).bind(k).bind(off).fetch_optional(&db).await.map_err(database_error)?.map(Json).ok_or_else(denied)
}
async fn inbox(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Query(q):Query<Page>)->Reply {
    let(n,k,off)=q.bounds()?;
    sqlx::query_scalar::<_,Value>("WITH entries AS (SELECT * FROM portal.inbox WHERE user_id=portal.actor($1)) SELECT jsonb_build_object('page',$2::bigint,'page_size',$3::bigint,'total',(SELECT count(*) FROM entries),'unread',(SELECT count(*) FROM entries WHERE read_at IS NULL),'items',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY created_at DESC,id) FROM (SELECT * FROM entries ORDER BY created_at DESC,id LIMIT $3 OFFSET $4)t),'[]')) WHERE portal.actor($1) IS NOT NULL")
        .bind(p.actor).bind(n).bind(k).bind(off).fetch_optional(&db).await.map_err(database_error)?.map(Json).ok_or_else(denied)
}
async fn routing_audit(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(site):Path<i16>,Query(q):Query<Page>)->Reply {
    let(n,k,off)=q.bounds()?;
    sqlx::query_scalar::<_,Value>("WITH entries AS (SELECT e.*,r.order_id,r.status AS current_status,r.status,CASE WHEN e.event='replacement.requested' THEN r.requested_by ELSE r.decided_by END AS actor_id FROM portal.events e JOIN planning.meter_replacements r ON r.id=e.request_id JOIN portal.order_site os ON os.order_id=r.order_id WHERE os.site_id=$2) SELECT jsonb_build_object('page',$3::bigint,'page_size',$4::bigint,'total',(SELECT count(*) FROM entries),'items',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY created_at DESC,id) FROM (SELECT * FROM entries ORDER BY created_at DESC,id LIMIT $4 OFFSET $5)t),'[]')) WHERE portal.has_perm(portal.actor($1),$2,'access.audit')")
        .bind(p.actor).bind(site).bind(n).bind(k).bind(off).fetch_optional(&db).await.map_err(database_error)?.map(Json).ok_or_else(denied)
}
async fn item(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(id):Path<String>)->Reply {
    let id=uuid(&id)?;
    sqlx::query_scalar::<_,Value>("SELECT to_jsonb(i) FROM portal.inbox i WHERE id=$2 AND user_id=portal.actor($1)").bind(p.actor).bind(id).fetch_optional(&db).await.map_err(database_error)?.map(Json).ok_or_else(missing)
}
async fn stock_target(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(id):Path<String>)->Reply {
    sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('message_id',i.id,'sent_at',i.created_at,'sent_value',i.value,'lot',to_jsonb(l))
        FROM portal.inbox i JOIN portal.stock_rows(portal.actor($1)) l ON l.site_id=i.site_id AND l.lot_code=i.object_key
        WHERE i.user_id=portal.actor($1) AND i.id=$2 AND i.source='stock.available'")
        .bind(p.actor).bind(uuid(&id)?).fetch_optional(&db).await.map_err(database_error)?.map(Json).ok_or_else(missing)
}
async fn mark(State(db):State<PgPool>,Extension(p):Extension<LocalPilot>,Path(id):Path<String>)->Reply {
    let id=uuid(&id)?;
    sqlx::query_scalar::<_,Value>("WITH mine AS (SELECT * FROM portal.inbox WHERE id=$2 AND user_id=portal.actor($1)), marked AS (INSERT INTO portal.read_marks(event_id,user_id) SELECT id,user_id FROM mine ON CONFLICT(event_id,user_id) DO UPDATE SET read_at=portal.read_marks.read_at RETURNING read_at) SELECT to_jsonb(mine)||jsonb_build_object('read_at',marked.read_at) FROM mine,marked")
        .bind(p.actor).bind(id).fetch_optional(&db).await.map_err(database_error)?.map(Json).ok_or_else(missing)
}
