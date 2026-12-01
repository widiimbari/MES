use anyhow::{Context,Result,ensure};
use serde::{Deserialize,Serialize};
use sqlx::PgConnection;
use std::collections::HashSet;

#[derive(Serialize,Deserialize)] #[serde(deny_unknown_fields)]
struct Binding{order_id:String,site_code:String,reference:String}

// Local migration command only. Read-only precheck, including before schema 0057 exists.
pub async fn check(conn:&mut PgConnection, file:Option<String>)->Result<serde_json::Value>{
    let rows:Vec<Binding>=match file {
        Some(path)=>serde_json::from_reader(std::fs::File::open(path).context("Read verified WO site manifest")?).context("Invalid WO site manifest format")?,
        None=>vec![],
    };
    let mut seen=HashSet::new();
    for row in &rows {
        let id=uuid::Uuid::parse_str(&row.order_id).context("Invalid WO UUID in site manifest")?;
        ensure!(seen.insert(id)&&!row.site_code.trim().is_empty()&&(1..=250).contains(&row.reference.trim().chars().count()),"INVALID_WO_SITE_MANIFEST");
    }
    let doc=serde_json::to_value(rows)?;
    let (orders,mapped):(bool,bool)=sqlx::query_as("SELECT to_regclass('planning.production_orders') IS NOT NULL,to_regclass('portal.order_site') IS NOT NULL").fetch_one(&mut *conn).await?;
    if !orders {
        let old:bool=sqlx::query_scalar("SELECT to_regclass('mes.production_orders') IS NOT NULL").fetch_one(&mut *conn).await?;
        ensure!(!old&&seen.is_empty(),"Preflight requires the Planning schema for existing WOs");return Ok(doc);
    }
    let map=if mapped{"SELECT order_id,site_id FROM portal.order_site"}else{"SELECT NULL::uuid order_id,NULL::smallint site_id WHERE false"};
    let (bad,missing):(i64,i64)=sqlx::query_as(&format!("WITH m AS ({map}), x AS (SELECT * FROM jsonb_to_recordset($1) AS d(order_id uuid,site_code text)) SELECT
    (SELECT count(*) FROM x LEFT JOIN planning.production_orders o ON o.id=x.order_id LEFT JOIN mes.sites s ON s.code=x.site_code LEFT JOIN m ON m.order_id=x.order_id WHERE s.id IS NULL OR o.id IS NULL OR (m.site_id IS NOT NULL AND m.site_id<>s.id)),
    (SELECT count(*) FROM planning.production_orders o WHERE NOT EXISTS(SELECT FROM m WHERE m.order_id=o.id) AND NOT EXISTS(SELECT FROM x WHERE x.order_id=o.id))"))
        .bind(&doc).fetch_one(&mut *conn).await?;
    ensure!(bad==0,"INVALID_WO_SITE_MANIFEST: {bad} unknown or conflicting assignments");
    ensure!(missing==0,"WO_SITE_REMEDIATION_REQUIRED: {missing} WO(s) lack a verified site. Supply a reviewed manifest before cutover.");Ok(doc)
}
