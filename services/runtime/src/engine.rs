use anyhow::{Context, Result, ensure};
use mes_runtime::{connect, identifier, now, port, sqlite_url};
use serde_json::{Value, json};
use sqlx::{AnyPool, Row};
use std::{
    env,
    process::{Command, Stdio},
    time::Duration,
};
use uuid::Uuid;

struct Api {
    url: String,
    client: ureq::Agent,
}
impl Api {
    fn new() -> Result<Self> {
        let options = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(3)))
            .build();
        Ok(Self {
            url: format!("http://127.0.0.1:{}/api/v1", port()?),
            client: options.into(),
        })
    }
    fn ready(&self) -> bool {
        self.client
            .get(format!("{}/health", self.url))
            .call()
            .ok()
            .and_then(|mut r| r.body_mut().read_json::<Value>().ok())
            .is_some_and(|v| v["service"] == "mes-simulator" && v["version"] == 1)
    }
    fn start(&self) -> Result<()> {
        if self.ready() {
            return Ok(());
        }
        if env::var_os("MES_MANAGED_API").is_some() {
            anyhow::bail!("API simulator belum terhubung");
        }
        let mut cmd = Command::new(env::current_exe()?.with_file_name("mes-api.exe"));
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        cmd.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        for _ in 0..40 {
            std::thread::sleep(Duration::from_millis(125));
            if self.ready() {
                return Ok(());
            }
        }
        anyhow::bail!("API lokal belum siap. Periksa port dan lokasi data.");
    }
    fn post(&self, path: &str, body: Value) -> Result<Value> {
        let mut res = self
            .client
            .post(format!("{}{path}", self.url))
            .send_json(&body)?;
        Ok(res.body_mut().read_json()?)
    }
}
async fn queue() -> Result<AnyPool> {
    let db = connect(&sqlite_url("station.db")?).await?;
    sqlx::query("CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, barcode TEXT NOT NULL, actual TEXT NOT NULL, stage TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created BIGINT NOT NULL)").execute(&db).await?;
    sqlx::query("CREATE UNIQUE INDEX IF NOT EXISTS mes_job_active ON jobs(barcode) WHERE stage IN ('REQUESTED','DURABLE','ACK','CONFLICT')").execute(&db).await?;
    Ok(db)
}
async fn step(db: &AnyPool, api: &Api, id: &str, defer: bool) -> Result<Value> {
    let row = sqlx::query("SELECT barcode,actual,stage,reason FROM jobs WHERE id=$1")
        .bind(id)
        .fetch_one(db)
        .await?;
    let barcode: String = row.get("barcode");
    let actual: String = row.get("actual");
    let mut stage: String = row.get("stage");
    let mut reason: String = row.get("reason");
    if stage == "REQUESTED" {
        api.start()?;
        let ans = api
            .post("/admissions", json!({"request_id":id,"barcode":barcode}))
            .context("Admission belum terkonfirmasi. Sinkronkan saat API tersedia.")?;
        ensure!(
            ans["request_id"] == id && ans["admitted"].is_boolean(),
            "Respons admission tidak sesuai"
        );
        let next = if ans["admitted"] == true {
            "DURABLE"
        } else {
            "REFUSED"
        };
        reason = ans["reason"].as_str().unwrap_or("").into();
        sqlx::query("UPDATE jobs SET stage=$1,reason=$2 WHERE id=$3 AND stage='REQUESTED'")
            .bind(next)
            .bind(&reason)
            .bind(id)
            .execute(db)
            .await?;
        stage = next.into();
    }
    if stage == "DURABLE" && !defer {
        if api.ready() {
            let reply = api.post(&format!("/runs/{id}/result"), json!({"actual":actual}));
            match reply {
                Ok(ans) if ans["run_id"] == id && ans["stored"] == true => {
                    sqlx::query("UPDATE jobs SET stage='ACK' WHERE id=$1 AND stage='DURABLE'")
                        .bind(id)
                        .execute(db)
                        .await?;
                    stage = "ACK".into();
                }
                Err(e)
                    if e.downcast_ref::<ureq::Error>()
                        .is_some_and(|v| matches!(v, ureq::Error::StatusCode(409))) =>
                {
                    sqlx::query("UPDATE jobs SET stage='CONFLICT',reason='RESULT_CONFLICT' WHERE id=$1 AND stage='DURABLE'").bind(id).execute(db).await?;
                    stage = "CONFLICT".into();
                    reason = "RESULT_CONFLICT".into()
                }
                _ => {}
            }
        }
    }
    let outcome = if matches!(stage.as_str(), "ACK" | "DURABLE") {
        if actual == "ON" { "PASS" } else { "TEST_NG" }
    } else {
        ""
    };
    Ok(
        json!({"run_id":id,"barcode":barcode,"state":stage,"reason":reason,"actual":actual,"outcome":outcome}),
    )
}
fn fixture_scan(args: &[String]) -> Result<Value> {
    let port=env::var("MES_CORE_PORT").context("Set MES_CORE_PORT for the local station fixture")?.parse::<u16>()?;
    let base=format!("http://127.0.0.1:{port}/api/v1/station/fixture-runs");
    let client:ureq::Agent=ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(30)))
        .http_status_as_error(false).build().into();
    let mut response=if args.first().is_some_and(|s|s=="fixture-result") {
        ensure!(args.len()==2,"fixture-result RUN_ID");
        client.get(format!("{base}/{}",Uuid::parse_str(&args[1])?)).call()?
    } else {
        ensure!((2..=4).contains(&args.len()) && identifier(&args[1]),"fixture-scan BARCODE [STEP] [REQUEST_UUID]");
        let step=args.get(2).and_then(|s|s.parse::<i32>().ok());
        let key_pos=if step.is_some() {3} else {2};
        ensure!(args.len()<=key_pos+1,"Invalid fixture scan arguments");
        let key=args.get(key_pos).map(|s|Uuid::parse_str(s)).transpose()?.unwrap_or_else(Uuid::now_v7);
        client.post(&base).header("Idempotency-Key",key.to_string()).send_json(json!({"barcode":args[1],"step":step}))?
    };
    let status=response.status();
    let result:Value=response.body_mut().read_json()?;
    ensure!(status.is_success(),"{} {}",status.as_u16(),result["error"].as_str().unwrap_or("Station request failed"));
    Ok(result)
}

pub async fn execute(args: Vec<String>) -> Result<Value> {
    if matches!(args.first().map(String::as_str),Some("fixture-scan"|"fixture-result")) { return fixture_scan(&args); }
    let api = Api::new()?;
    match args.first().map(String::as_str) {
        Some("serve-portal") => {
            api.start()?;
            return Ok(json!({"state":"READY","url":format!("http://127.0.0.1:{}/",port()?)}));
        }
        Some("scan" | "sync" | "status") => {}
        _ => anyhow::bail!("Perintah: scan BARCODE ON|OFF, sync, status, serve-portal"),
    }
    let db = queue().await?;
    if args[0] == "scan" {
        ensure!(
            args.len() == 3 && identifier(&args[1]) && matches!(args[2].as_str(), "ON" | "OFF"),
            "Isi barcode dan pilih hasil simulasi ON atau OFF."
        );
        let mut tx = db.begin().await?;
        let id = Uuid::now_v7().to_string();
        sqlx::query("INSERT INTO jobs(id,barcode,actual,stage,created) VALUES($1,$2,$3,'REQUESTED',$4) ON CONFLICT DO NOTHING").bind(&id).bind(&args[1]).bind(&args[2]).bind(now()).execute(&mut *tx).await?;
        let row=sqlx::query("SELECT id,actual FROM jobs WHERE barcode=$1 AND stage IN ('REQUESTED','DURABLE','ACK','CONFLICT')").bind(&args[1]).fetch_one(&mut *tx).await?;
        ensure!(
            row.get::<String, _>("actual") == args[2],
            "Unit sudah mempunyai percobaan dengan nilai berbeda."
        );
        let stored_id: String = row.get("id");
        tx.commit().await?;
        return step(
            &db,
            &api,
            &stored_id,
            env::var_os("MES_DEFER_UPLOAD").is_some(),
        )
        .await;
    }
    if args[0] == "sync" {
        api.start()?;
        let ids: Vec<String> = sqlx::query_scalar(
            "SELECT id FROM jobs WHERE stage IN ('REQUESTED','DURABLE') ORDER BY created",
        )
        .fetch_all(&db)
        .await?;
        let mut results = Vec::new();
        for id in ids {
            results.push(step(&db, &api, &id, false).await?);
        }
        return Ok(json!({"state":"SYNC","results":results}));
    }
    let pending: i64 =
        sqlx::query_scalar("SELECT count(*) FROM jobs WHERE stage IN ('REQUESTED','DURABLE')")
            .fetch_one(&db)
            .await?;
    Ok(json!({"state":"STATUS","pending":pending,"connected":api.ready()}))
}
