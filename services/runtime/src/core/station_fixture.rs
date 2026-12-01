//! Station scan for locally provisioned inert fixtures. No device transport is opened.
use super::{Failure, database_error, fail, fixture_adapter};
use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::{PgConnection, Row, postgres::PgRow};
use std::collections::BTreeMap;

fn conflict(code: &str) -> Failure {
    fail(StatusCode::CONFLICT, code)
}

fn document(row: &PgRow, column: &str) -> Result<Value, Failure> {
    serde_json::from_str(row.get(column)).map_err(|_| conflict("INVALID_STATION_CONFIGURATION"))
}

// 0049 froze the recipe family FK and each item's evaluator FK. 0050
// additionally froze their descriptive metadata. Only complete old-format
// rows may resolve the omitted fields. The DB snapshot stays byte-for-byte intact.
fn resolve_evaluators(recipe: &mut Value, pinned: &Value, legacy: bool) -> Result<(), Failure> {
    let revision = recipe["id"].as_i64().ok_or_else(|| conflict("STATION_CONFIGURATION_MISMATCH"))?;
    let items = recipe["items"].as_array_mut().ok_or_else(|| conflict("INVALID_STATION_CONFIGURATION"))?;
    for item in items {
        let reject = || conflict("UNSUPPORTED_ITEM_EVALUATOR");
        let id = item["id"].as_i64().ok_or_else(reject)?;
        let proof = &pinned[id.to_string()];
        if item["recipe_version_id"] != revision || !item["evaluator_id"].is_i64()
            || proof["evaluator_id"] != item["evaluator_id"] || proof["code"] != item["code"] || proof["version"] != 1 {
            return Err(reject());
        }
        if legacy && item.get("evaluator_code").is_none() && item.get("evaluator_version").is_none() {
            item["evaluator_code"] = proof["evaluator_code"].clone();
            item["evaluator_version"] = proof["version"].clone();
        } else if legacy || item["evaluator_code"] != proof["evaluator_code"] || item["evaluator_version"] != proof["version"] {
            return Err(reject());
        }
    }
    Ok(())
}

enum Action<'a> {
    Start(&'a Value),
    Command(u64, &'a Value),
    Finish(&'a Value),
}

// Commands always keep their global position. An item's observation is taken only after its last command.
fn schedule<'a>(
    items: &'a [Value],
    commands: BTreeMap<u64, &'a Value>,
) -> Result<Vec<Action<'a>>, Failure> {
    let mut actions = Vec::new();
    let mut cursor = 0;
    let mut open = false;
    for (position, command) in commands {
        if let Some(owner) = command["test_item_id"].as_i64() {
            let index = items
                .iter()
                .position(|i| i["id"] == owner)
                .ok_or_else(|| conflict("ITEM_REVISION_MISMATCH"))?;
            if index < cursor {
                return Err(conflict("UNSUPPORTED_ITEM_COMMAND_ORDER"));
            }
            while cursor < index {
                if !open {
                    actions.push(Action::Start(&items[cursor]));
                }
                actions.push(Action::Finish(&items[cursor]));
                cursor += 1;
                open = false;
            }
            if !open {
                actions.push(Action::Start(&items[index]));
                open = true;
            }
        }
        actions.push(Action::Command(position, command));
    }
    for item in &items[cursor..] {
        if !open {
            actions.push(Action::Start(item));
        }
        actions.push(Action::Finish(item));
        open = false;
    }
    Ok(actions)
}

async fn item_op(conn: &mut PgConnection, actor: &str, payload: Value) -> Result<Value, Failure> {
    let raw: String = sqlx::query_scalar(
        "SELECT production.item_operation($1::text::jsonb,$2::text::uuid)::text",
    )
    .bind(payload.to_string())
    .bind(actor)
    .fetch_one(conn)
    .await
    .map_err(database_error)?;
    serde_json::from_str(&raw).map_err(|_| conflict("INVALID_ITEM_RECEIPT"))
}

pub(super) async fn execute(
    conn: &mut PgConnection,
    body: &Value,
    actor: &str,
    key: &str,
) -> Result<String, Failure> {
    let barcode = body["barcode"]
        .as_str()
        .ok_or_else(|| conflict("INVALID_BARCODE"))?;
    let agent = body["agent"]
        .as_str()
        .ok_or_else(|| conflict("STATION_AGENT_REQUIRED"))?;
    let requested_step = body["step"].as_i64().and_then(|s| i32::try_from(s).ok());
    // Serialize even different request keys for a scan. Read the receipt with a fresh statement snapshot after waiting.
    let matches: Vec<i32> = sqlx::query_scalar(
        "SELECT f.step_id FROM production.units u JOIN production.station_fixture_cases f ON f.unit_id=u.id
         JOIN engineering.route_steps s ON s.id=f.step_id AND s.route_version_id=u.route_version_id AND s.enabled
         JOIN mes.station_agents a ON a.id=f.agent_id WHERE a.code=$1 AND ($2::int IS NULL OR f.step_id=$2)
           AND u.primary_barcode=$3 FOR UPDATE OF u")
        .bind(agent).bind(requested_step).bind(barcode).fetch_all(&mut *conn).await.map_err(database_error)?;
    let step = match matches.as_slice() {
        [step] => *step,
        [] => return Err(conflict("STATION_FIXTURE_NOT_CONFIGURED")),
        _ => return Err(conflict("STATION_STEP_AMBIGUOUS")),
    };
    let rows = sqlx::query(include_str!("station_admit.sql"))
        .bind(barcode)
        .bind(step)
        .bind(agent)
        .fetch_all(&mut *conn)
        .await
        .map_err(database_error)?;
    let [row] = rows.as_slice() else {
        return Err(conflict("STATION_CONFIGURATION_MISMATCH"));
    };
    if row.get::<Option<String>, _>("prior").is_some() {
        if row.get::<Option<&str>, _>("prior_actor") != Some(actor) {
            return Err(fail(StatusCode::FORBIDDEN, "RUN_OPERATOR_REQUIRED"));
        }
        return row
            .get::<Option<String>, _>("receipt")
            .ok_or_else(|| conflict("STATION_RECEIPT_MISSING"));
    }
    let mut context = document(row, "context")?;
    let mut recipe = document(row, "recipe")?;
    let raw = document(row, "responses")?;
    let observations = document(row, "observations")?;
    let station: i32 = row.get("station");
    let eligibility: String = sqlx::query_scalar(
        "SELECT reason_code FROM mes.check_eligibility($1,$2,$3) WHERE NOT eligible",
    )
    .bind(barcode)
    .bind(step)
    .bind(station)
    .fetch_optional(&mut *conn)
    .await
    .map_err(database_error)?
    .unwrap_or_default();
    if !eligibility.is_empty() {
        return Err(conflict(&eligibility));
    }
    if row.get::<bool, _>("power_check") {
        return Err(conflict("POWER_CHECK_PREVIEW_ONLY"));
    }
    let legacy = recipe.get("template_kind").is_none();
    if legacy {
        recipe["template_kind"] = json!(row.get::<&str, _>("pinned_family_kind"));
        context["template_kind"] = recipe["template_kind"].clone();
        context["metadata_source"] = json!("pinned_recipe_refs");
    } else if !recipe["template_kind"].is_string() {
        return Err(conflict("STATION_CONFIGURATION_MISMATCH"));
    }
    let evaluators: Value = serde_json::from_str(row.get::<Option<&str>, _>("evaluators").unwrap_or("{}"))
        .map_err(|_| conflict("INVALID_ITEM_EVALUATOR"))?;
    resolve_evaluators(&mut recipe, &evaluators, legacy)?;
    let required_bench = row.get::<Option<&str>, _>("required_bench");
    let measures = recipe["items"].as_array().is_some_and(|items| {
        items
            .iter()
            .any(|i| i["points"].as_array().is_some_and(|p| !p.is_empty()))
    });
    if context["bench"].as_str().is_none_or(str::is_empty)
        || (measures && required_bench.is_none_or(str::is_empty))
        || required_bench.is_some_and(|bench| context["bench"].as_str() != Some(bench))
    {
        return Err(conflict("BENCH_CAPABILITY_REQUIRED"));
    }
    let adapter = context["adapter"]
        .as_str()
        .ok_or_else(|| conflict("ADAPTER_MISMATCH"))?;
    let commands = fixture_adapter::prepare(&recipe, adapter, false).map_err(|reason| {
        (
            StatusCode::CONFLICT,
            axum::Json(json!({"error":reason["status"],"row_id":reason["row_id"]})),
        )
    })?;
    let items = recipe["items"]
        .as_array()
        .ok_or_else(|| conflict("INVALID_STATION_CONFIGURATION"))?;
    // The installed adapter and the pinned recipe define what the inert
    // executor can evaluate. Process codes and captions do not select plugins.
    if !items.iter().any(|i| i["required"] == true)
        && !(recipe["template_kind"] == "FCT" && recipe["config_mode"] == "FEATURE_ONLY" && items.is_empty()
             && recipe["parameters"]["station_command_plan"] == true
             && recipe["parameters"]["command_evaluator"] == "fixture-ack-check-v1"
             && commands.values().any(|c| c["request_template"]["execution_way"] == "Check")) {
        return Err(conflict("COMMAND_PASS_EVIDENCE_REQUIRED"));
    }
    for item in items {
        let points = item["points"]
            .as_array()
            .ok_or_else(|| conflict("INVALID_ITEM_EVALUATOR"))?;
        let supported = match item["evaluator_code"].as_str() {
            Some("EXACT_TEXT_MATCH") => item["expected"]["text"].is_string() && points.is_empty(),
            Some("NUMERIC_BOUND") => {
                points.len() == 1
                    && points[0]["sample_count"] == 1
                    && (!points[0]["lower_limit"].is_null() || !points[0]["upper_limit"].is_null())
            }
            _ => false,
        };
        if !supported || item["judgement_source"] != "RULE" {
            return Err(conflict("UNSUPPORTED_ITEM_EVALUATOR"));
        }
    }
    let actions = schedule(items, commands)?;
    let responses: BTreeMap<String, fixture_adapter::Response> =
        serde_json::from_value(raw.clone()).map_err(|_| conflict("INVALID_FIXTURE_RESPONSES"))?;
    let config = context.to_string();
    let recipe_id: i32 = row.get("recipe_id");
    let snap=sqlx::query_scalar::<_,i64>("INSERT INTO mes.configuration_snapshots(recipe_version_id,operation_profile_id,body,digest)
        VALUES($1,$2,$3::text::jsonb,sha256(convert_to(($3::text::jsonb)::text,'UTF8'))) ON CONFLICT(digest) DO NOTHING RETURNING id")
        .bind(recipe_id).bind(row.get::<i32,_>("profile")).bind(&config).fetch_optional(&mut *conn).await.map_err(database_error)?;
    let snapshot = match snap {
        Some(id) => id,
        None => sqlx::query_scalar(
            "SELECT id FROM mes.configuration_snapshots WHERE body=$1::text::jsonb",
        )
        .bind(&config)
        .fetch_one(&mut *conn)
        .await
        .map_err(database_error)?,
    };
    let admitted=sqlx::query("SELECT admitted,run_id::text,reason_code FROM mes.admit_run($1,$2,$3,$4::text::uuid,$5,$6::text::uuid,NULL,NULL,900,$7,$8::text::jsonb)")
        .bind(barcode).bind(step).bind(station).bind(row.get::<&str,_>("agent")).bind(row.get::<i64,_>("assignment"))
        .bind(actor).bind(snapshot).bind(&config).fetch_one(&mut *conn).await.map_err(database_error)?;
    if !admitted.get::<bool, _>("admitted") {
        return Err(conflict(admitted.get("reason_code")));
    }
    let run: &str = admitted.get("run_id");
    sqlx::query("INSERT INTO production.station_fixture_runs(run_id,case_id,request_key) VALUES($1::text::uuid,$2,$3::text::uuid)")
        .bind(run).bind(row.get::<i64,_>("case_id")).bind(key).execute(&mut *conn).await.map_err(database_error)?;

    let mut outcome = "PASS";
    let mut reason = "EVALUATED";
    let mut dispatched = 0;
    let mut item_receipt = Value::Null;
    for action in actions {
        match action {
            Action::Start(i) => {
                item_receipt = item_op(
                    conn,
                    actor,
                    json!({"action":"dispatch","run":run,"item":i["id"]}),
                )
                .await?;
            }
            Action::Finish(i) => {
                let code = i["code"].as_str().unwrap();
                let observed = &observations[code];
                if observed.is_null() {
                    outcome = "FAULT_ERROR";
                    reason = "ITEM_OBSERVATION_MISSING";
                    break;
                }
                if (i["evaluator_code"] == "NUMERIC_BOUND" && !observed.is_number())
                    || (i["evaluator_code"] == "EXACT_TEXT_MATCH" && !observed.is_string())
                {
                    outcome = "FAULT_ERROR";
                    reason = "INVALID_ITEM_OBSERVATION";
                    break;
                }
                let receipt = item_op(
                    conn,
                    actor,
                    json!({"action":"result","run":run,"item":i["id"],
                    "dispatch":item_receipt["id"],"observed":observed}),
                )
                .await?;
                if receipt["outcome"] != "PASS" {
                    outcome = "TEST_NG";
                    reason = "ITEM_FAILED";
                    break;
                }
            }
            Action::Command(pos, c) => {
                let id = c["request_template"]["row_id"].as_str().unwrap();
                let reply = responses.get(id);
                let event = fixture_adapter::dispatch(pos, c, adapter, reply);
                let passed:bool=sqlx::query_scalar("INSERT INTO quality.station_command_results(run_id,command_id,recipe_version_id,response,passed)
                    VALUES($1::text::uuid,$2,$3,$4::text::jsonb,false) RETURNING passed")
                    .bind(run).bind(c["id"].as_i64()).bind(recipe_id).bind(raw.get(id).map(Value::to_string))
                    .fetch_one(&mut *conn).await.map_err(database_error)?;
                dispatched += 1;
                if event["ok"] != passed {
                    return Err(conflict("COMMAND_EVALUATION_MISMATCH"));
                }
                if !passed {
                    (outcome, reason) = if reply.is_none() {
                        ("FAULT_ERROR", "MISSING_FIXTURE_RESPONSE")
                    } else if matches!(event["mode"].as_str(), Some("Check" | "Read"))
                        && !raw[id]["observed"].is_string()
                    {
                        ("FAULT_ERROR", "MISSING_COMMAND_OBSERVATION")
                    } else {
                        ("TEST_NG", "COMMAND_FAILED")
                    };
                    break;
                }
            }
        }
    }
    if outcome == "PASS" && !items.iter().any(|i| i["required"] == true) {
        let evaluated: bool =
            sqlx::query_scalar("SELECT quality.fixture_fct_pass($1::text::uuid,$2)")
                .bind(run)
                .bind(recipe_id)
                .fetch_one(&mut *conn)
                .await
                .map_err(database_error)?;
        if !evaluated {
            outcome = "FAULT_ERROR";
            reason = "COMMAND_PASS_EVIDENCE_REQUIRED";
        }
    }
    let result = json!({"state":"STATION_RESULT","barcode":barcode,"wo":row.get::<&str,_>("wo"),
        "route":row.get::<i32,_>("route"),"step":step,"recipe":recipe_id,"snapshot":snapshot,
        "run":run,"adapter":adapter,"commands":dispatched,"outcome":outcome,"reason":reason});
    let acceptance:String=sqlx::query_scalar("SELECT mes.complete_run($1::text::uuid,$2,sha256(convert_to(jsonb_build_array($3::text::jsonb,
        production.station_fixture_evidence($1::text::uuid)-'acceptance'-'outcome')::text,'UTF8')),$4::text::uuid)")
        .bind(run).bind(outcome).bind(result.to_string()).bind(key).fetch_one(conn).await.map_err(database_error)?;
    let mut result = result;
    result["acceptance"] = json!(acceptance);
    Ok(result.to_string())
}
