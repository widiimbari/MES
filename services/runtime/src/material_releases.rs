use super::{Error, Reply, Server, bad, conflict, raw_material};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use mes_runtime::identifier;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::Row;
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize, PartialEq)]
pub(super) struct Material {
    pub code: String,
    pub uom: String,
    pub qty: f64,
}
#[derive(Deserialize)]
pub(super) struct NewMr {
    code: String,
    wo: String,
    production_date: String,
    target: i64,
    #[serde(default)]
    lines: Vec<Material>,
    bom_revision: Option<i64>,
}
#[derive(Deserialize)]
pub(super) struct Filter {
    wo: Option<String>,
}
type Counts = BTreeMap<String, f64>;

fn valid_date(day: &str) -> bool {
    let digits = day.as_bytes();
    if digits.len() != 10
        || digits[4] != b'-'
        || digits[7] != b'-'
        || digits
            .iter()
            .enumerate()
            .any(|(i, b)| i != 4 && i != 7 && !b.is_ascii_digit())
    {
        return false;
    }
    let y: u32 = day[..4].parse().unwrap_or(0);
    let m: usize = day[5..7].parse().unwrap_or(0);
    let d: u32 = day[8..].parse().unwrap_or(0);
    let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    let days = [
        0,
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    y > 0 && m > 0 && m <= 12 && d > 0 && d <= days[m]
}
fn decode<T: serde::de::DeserializeOwned>(text: String) -> Result<T, Error> {
    serde_json::from_str(&text).map_err(|_| {
        Error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Dokumen MR tidak dapat dibaca".into(),
        )
    })
}
pub(super) async fn list(State(s): State<Server>, Query(filter): Query<Filter>) -> Reply {
    let wo = filter.wo.unwrap_or_default();
    let rows = sqlx::query(
        "SELECT m.*,o.meter_type,COALESCE(p.revision,0) AS revision,CASE WHEN m.status=\'REQUESTED\' AND a.mr IS NOT NULL THEN \'APPROVED\' ELSE m.status END AS stage FROM mes_demo_daily_mr m JOIN mes_demo_planned_orders o ON m.wo=o.wo LEFT JOIN mes_raw_mr_plan p ON p.mr=m.code LEFT JOIN mes_raw_approval a ON a.mr=m.code WHERE m.wo=$1 OR $1=\'\' ORDER BY m.production_date DESC,m.code",
    )
    .bind(wo)
    .fetch_all(&s.db)
    .await?;
    let mut data = Vec::new();
    for row in rows {
        data.push(json!({"code":row.get::<String,_>("code"),"wo":row.get::<String,_>("wo"),"date":row.get::<String,_>("production_date"),
            "target":row.get::<i64,_>("target"),"meter_type":row.get::<String,_>("meter_type"),"revision":row.get::<i64,_>("revision"),"status":row.get::<String,_>("stage"),"lines":decode::<Value>(row.get("lines"))?,
            "issued":decode::<Value>(row.get("issued"))?,"received":decode::<Value>(row.get("received"))?}));
    }
    Ok(Json(json!(data)))
}
pub(super) async fn create(State(s): State<Server>, Json(mut input): Json<NewMr>) -> Reply {
    if !identifier(&input.code)
        || !identifier(&input.wo)
        || !valid_date(&input.production_date)
        || input.target <= 0
    {
        return Err(bad(
            "Isi nomor MR, WO, tanggal produksi, target harian, dan daftar material",
        ));
    }
    input.lines.sort_by(|a, b| a.code.cmp(&b.code));
    if input.lines.iter().any(|l| {
        !identifier(&l.code)
            || l.uom.trim().is_empty()
            || l.uom.len() > 24
            || !l.qty.is_finite()
            || l.qty <= 0.0
    }) || input.lines.windows(2).any(|w| w[0].code == w[1].code)
    {
        return Err(bad(
            "Setiap material harus berbeda dan memiliki satuan serta jumlah positif",
        ));
    }

    let mut tx = s.db.begin().await?;
    let order=sqlx::query("UPDATE mes_demo_planned_orders SET quantity=quantity WHERE wo=$1 RETURNING quantity,meter_type")
        .bind(&input.wo).fetch_optional(&mut *tx).await?.ok_or_else(||bad("Pilih WO terencana yang sudah dibuat"))?;
    let meter: String = order.get("meter_type");
    let existing=sqlx::query("SELECT m.*,COALESCE(p.revision,0) AS rev FROM mes_demo_daily_mr m LEFT JOIN mes_raw_mr_plan p ON p.mr=m.code WHERE m.code=$1")
        .bind(&input.code).fetch_optional(&mut *tx).await?;
    if let Some(r) = existing {
        if r.get::<String, _>("wo") != input.wo
            || r.get::<String, _>("production_date") != input.production_date
            || r.get::<i64, _>("target") != input.target
            || input
                .bom_revision
                .is_some_and(|v| v != r.get::<i64, _>("rev"))
            || (!input.lines.is_empty() && decode::<Vec<Material>>(r.get("lines"))? != input.lines)
        {
            return Err(conflict("Nomor MR sudah dipakai untuk permintaan lain"));
        }
        tx.commit().await?;
        return Ok(Json(json!({"code":input.code})));
    }
    let planned: i64 = sqlx::query_scalar(
        "SELECT CAST(COALESCE(SUM(target),0) AS BIGINT) FROM mes_demo_daily_mr WHERE wo=$1",
    )
    .bind(&input.wo)
    .fetch_one(&mut *tx)
    .await?;
    if input.target > order.get::<i64, _>("quantity") - planned {
        return Err(bad("Target MR melebihi sisa target WO"));
    }
    let (revision, required) = raw_material::requirements(&mut tx, &meter, input.target).await?;
    if input.bom_revision.is_some_and(|v| v != revision)
        || (!input.lines.is_empty() && input.lines != required)
    {
        return Err(conflict("Kebutuhan material berubah. Periksa revisi BOM"));
    }
    let lines = json!(required).to_string();
    let fresh = sqlx::query("INSERT INTO mes_demo_daily_mr(code,wo,production_date,target,status,lines,issued,received) VALUES($1,$2,$3,$4,'REQUESTED',$5,'{}','{}') ON CONFLICT(code) DO NOTHING")
        .bind(&input.code).bind(&input.wo).bind(&input.production_date).bind(input.target).bind(&lines).execute(&mut *tx).await?.rows_affected();
    if fresh == 0 {
        return Err(conflict("Nomor MR sudah digunakan"));
    }
    sqlx::query("INSERT INTO mes_raw_mr_plan(mr,meter_type,revision) VALUES($1,$2,$3)")
        .bind(&input.code)
        .bind(meter)
        .bind(revision)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({"code":input.code})))
}
pub(super) async fn approve(State(s): State<Server>, Path(mr): Path<String>) -> Reply {
    let mut tx = s.db.begin().await?;
    let status: Option<String> = sqlx::query_scalar(
        "UPDATE mes_demo_daily_mr SET status=status WHERE code=$1 RETURNING status",
    )
    .bind(&mr)
    .fetch_optional(&mut *tx)
    .await?;
    if status.as_deref() != Some("REQUESTED") {
        return Err(conflict("Persetujuan memerlukan MR yang diminta PPIC"));
    }
    sqlx::query("INSERT INTO mes_raw_approval(mr) VALUES($1) ON CONFLICT(mr) DO NOTHING")
        .bind(&mr)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({"code":mr})))
}
pub(super) async fn handover(
    State(s): State<Server>,
    Path((mr, action)): Path<(String, String)>,
    Json(counts): Json<Counts>,
) -> Reply {
    let issue = match action.as_str() {
        "issue" => true,
        "receive" => false,
        _ => return Err(bad("Tahap MR tidak dikenal")),
    };
    let before = if issue { "REQUESTED" } else { "ISSUED" };
    let mut tx = s.db.begin().await?;
    // Take the row's write lock before checking the stage and comparing a retry.
    let row=sqlx::query("UPDATE mes_demo_daily_mr SET status=status WHERE code=$1 RETURNING status,lines,issued,received")
        .bind(&mr).fetch_optional(&mut *tx).await?.ok_or_else(|| Error(StatusCode::NOT_FOUND,"MR tidak ditemukan".into()))?;
    let lines: Vec<Material> = decode(row.get("lines"))?;
    if lines.len() != counts.len()
        || lines.iter().any(|line| {
            counts
                .get(&line.code)
                .is_none_or(|q| !q.is_finite() || *q < 0.0)
        })
    {
        return Err(bad("Catat jumlah aktual untuk setiap material"));
    }
    let issued: Counts = decode(row.get("issued"))?;
    let status: String = row.get("status");
    if status != before {
        let saved: Counts = if issue {
            issued
        } else {
            decode(row.get("received"))?
        };
        if counts != saved {
            return Err(conflict("Tahap MR atau jumlah aktual sudah berubah"));
        }
    } else {
        if issue {
            let approved: i64 =
                sqlx::query_scalar("SELECT count(*) FROM mes_raw_approval WHERE mr=$1")
                    .bind(&mr)
                    .fetch_one(&mut *tx)
                    .await?;
            if approved == 0 {
                return Err(conflict("Setujui MR sebelum pengeluaran gudang"));
            }
        }
        for l in &lines {
            let uom: Option<String> =
                sqlx::query_scalar("SELECT uom FROM mes_raw_material WHERE code=$1")
                    .bind(&l.code)
                    .fetch_optional(&mut *tx)
                    .await?;
            if uom.as_deref() != Some(l.uom.as_str()) {
                return Err(bad(
                    "Kode material atau satuan MR tidak sesuai master material",
                ));
            }
            let count = raw_material::fixed(counts[&l.code])?;
            let (kind, change) = if issue {
                if count > raw_material::fixed(l.qty)? {
                    return Err(bad("Jumlah keluar melebihi permintaan MR"));
                }
                (
                    "MR_ISSUE",
                    raw_material::Change {
                        reserved: count,
                        ..Default::default()
                    },
                )
            } else {
                // Releases issued by a prior simulator version have no reservation entry.
                let reserved:Option<i64>=sqlx::query_scalar("SELECT reserved FROM mes_raw_movement WHERE document=$1 AND kind='MR_ISSUE' AND material=$2")
                    .bind(&mr).bind(&l.code).fetch_optional(&mut *tx).await?;
                (
                    "MR_RECEIVE",
                    raw_material::Change {
                        on_hand: -count,
                        reserved: -count.min(reserved.unwrap_or(0)),
                        production: count,
                        ..Default::default()
                    },
                )
            };
            raw_material::post(&mut tx, &mr, kind, &l.code, change).await?;
        }
        let after = if issue {
            "ISSUED"
        } else if issued == counts {
            "RECEIVED"
        } else {
            "VARIANCE"
        };
        let sql = if issue {
            "UPDATE mes_demo_daily_mr SET issued=$1,status=$2 WHERE code=$3"
        } else {
            "UPDATE mes_demo_daily_mr SET received=$1,status=$2 WHERE code=$3"
        };
        sqlx::query(sql)
            .bind(json!(counts).to_string())
            .bind(after)
            .bind(&mr)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(Json(json!({"code":mr})))
}
