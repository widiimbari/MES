pub mod dashboard;
pub mod registers;
#[derive(Clone)]
pub struct LocalPilot { pub actor: Option<String> }
#[path = "core/tracking.rs"]
pub mod tracking;
pub mod meter_ratings;
use anyhow::{Context, Result};
use sqlx::{AnyPool, any::AnyPoolOptions};
use std::{
    env,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

pub fn data_dir() -> Result<PathBuf> {
    let dir = env::var_os("MES_DATA_DIR")
        .map(PathBuf::from)
        .or_else(|| {
            env::var_os("LOCALAPPDATA")
                .map(|x| PathBuf::from(x).join("Hexing MES").join("Simulator"))
        })
        .context("MES_DATA_DIR atau LOCALAPPDATA diperlukan")?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}
pub fn port() -> Result<u16> {
    let port = env::var("MES_PORT")
        .unwrap_or_else(|_| "47130".into())
        .parse()?;
    anyhow::ensure!(port != 0, "Port MES harus lebih dari nol");
    Ok(port)
}
pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
pub fn sqlite_url(name: &str) -> Result<String> {
    let path = data_dir()?
        .join(name)
        .to_string_lossy()
        .replace('\\', "/")
        .replace('%', "%25")
        .replace('#', "%23")
        .replace('?', "%3F");
    Ok(format!("sqlite:{path}?mode=rwc"))
}
pub async fn connect(url: &str) -> Result<AnyPool> {
    sqlx::any::install_default_drivers();
    let local = url.starts_with("sqlite:");
    let pool = AnyPoolOptions::new()
        .max_connections(if local { 1 } else { 5 })
        .connect(url)
        .await?;
    if local {
        sqlx::query("PRAGMA journal_mode=WAL")
            .execute(&pool)
            .await?;
        sqlx::query("PRAGMA synchronous=FULL")
            .execute(&pool)
            .await?;
        sqlx::query("PRAGMA foreign_keys=ON").execute(&pool).await?;
    }
    Ok(pool)
}
pub fn identifier(value: &str) -> bool {
    (1..=64).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}
pub fn serial(n: i64, profile: &str) -> anyhow::Result<String> {
    anyhow::ensure!(
        (1..=99_999_999).contains(&n),
        "Rentang serial simulasi habis"
    );
    if profile == "NON_STS" {
        return Ok(format!("SIM{n:08}"));
    }
    anyhow::ensure!(profile == "STS", "Profil serial tidak dikenal");
    let base = format!("63{n:08}");
    let sum: u32 = base
        .bytes()
        .rev()
        .enumerate()
        .map(|(i, c)| {
            let v = u32::from(c - b'0') * if i % 2 == 0 { 2 } else { 1 };
            v / 10 + v % 10
        })
        .sum();
    Ok(format!("{base}{}", (10 - sum % 10) % 10))
}

pub fn local_http_origin(headers: &axum::http::HeaderMap, authority: &str) -> bool {
    use axum::http::header::{HOST, ORIGIN};
    headers.get(HOST).and_then(|v| v.to_str().ok()) == Some(authority)
        && headers.get(ORIGIN).is_none_or(|v| v.to_str().ok() == Some(&format!("http://{authority}")))
}
