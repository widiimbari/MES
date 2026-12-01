//! Inert replay of the command list frozen on a WO. No admission, device I/O or result writes.
use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use std::collections::BTreeMap;
use super::commands::fixture_adapter::{prepare, dispatch, Response};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Fixture {
    adapter: String,
    responses: BTreeMap<String, Response>,
    stop_before: Option<String>,
}

fn preview(recipe: &Value, fixture: &Fixture) -> Result<Value> {
    let rule = recipe["parameters"]["rule_type"].as_str().unwrap_or("");
    if recipe["commands"].as_array().context("Missing recipe command list")?.is_empty() {
        let items=recipe["items"].as_array().context("Missing recipe test items")?;
        let status=if items.iter().any(|i| i["required"]==true) {"NO_COMMANDS"} else {"EMPTY_PLAN"};
        return Ok(json!({"status":status,"rule_type":rule,"events":[]}));
    }
    let ordered=match prepare(recipe,&fixture.adapter,true) {
        Ok(rows)=>rows, Err(outcome)=>return Ok(outcome),
    };
    let mut status="COMPLETED";
    let mut events=Vec::new();
    for (position,c) in ordered {
        let id=c["request_template"]["row_id"].as_str().unwrap();
        if fixture.stop_before.as_deref()==Some(id) {status="STOPPED";break;}
        let reply=fixture.responses.get(id);
        let event=dispatch(position,c,&fixture.adapter,reply);
        let failed=event["ok"]!=true;
        events.push(event);
        if failed {
            status=if reply.is_some() {"FAILED"} else {"MISSING_FIXTURE_RESPONSE"};
            break;
        }
    }
    Ok(json!({"status":status,"rule_type":rule,"adapter":fixture.adapter,"events":events}))
}

pub(super) async fn run(db: &PgPool, args: Vec<String>) -> Result<()> {
    ensure!((2..=3).contains(&args.len()),"Usage: mes-core simulate-plan WO STEP_ID [POWER_CHECK_REVISION]");
    let step = args[1].parse::<i64>().context("Invalid step ID")?;
    let revision = args.get(2).map(|v| v.parse::<i32>()).transpose().context("Invalid revision")?;
    let document: String = sqlx::query_scalar(
        "SELECT jsonb_build_object('route',o.route_version_id,'model',o.model_revision_id,'control',s->'flow_control','recipe',s->'recipe',
                'power_check',CASE WHEN planning.is_power_check_step(s) AND (s->>'flow_control')::int IN (0,1)
                   THEN planning.wo_power_check_read(o.id,(s->>'id')::integer,$3) END)::text
         FROM planning.production_orders o
         CROSS JOIN LATERAL jsonb_array_elements(engineering.route_detail(o.route_version_id)->'steps') s
         WHERE o.order_no=$1 AND (s->>'id')::bigint=$2")
        .bind(&args[0]).bind(step).bind(revision).fetch_one(db).await.context("WO, step or revision unavailable")?;
    let doc: Value = serde_json::from_str(&document)?;
    if doc["power_check"].is_object() {
        println!("{}",json!({"wo":args[0],"route":doc["route"],"step":step,"power_check":doc["power_check"],
            "simulation":{"status":"CONFIGURATION_PREVIEW","events":[]}}));
        return Ok(());
    }
    ensure!(revision.is_none(),"Only a supported Power Check step accepts a list revision");
    let recipe = &doc["recipe"];
    ensure!(recipe.is_object(),"No recipe on this WO step");
    let fixture: Fixture = serde_json::from_reader(std::io::stdin().lock())?;
    let outcome = match doc["control"].as_i64() {
        Some(0 | 1) => preview(recipe,&fixture)?,
        Some(2) => json!({"status":"DIRECT_ENTRY_AUTH_REQUIRED","events":[]}),
        _ => json!({"status":"UNSUPPORTED_FLOW_CONTROL","events":[]}),
    };
    // Read the identities from the same released recipe as the commands.
    let items: Vec<_> = recipe["items"].as_array().context("Missing recipe test items")?
        .iter().map(|item| json!({"id":item["id"],"code":item["code"],"position":item["position"]})).collect();
    println!("{}",json!({"wo":args[0],"step":step,"route":doc["route"],"model":doc["model"],
        "recipe_id":recipe["id"],"recipe_revision":recipe["revision"],"template_kind":recipe["template_kind"],"items":items,
        "execution_profile":recipe["parameters"]["execution_profile"],"simulation":outcome}));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portal_and_rust_replay_protocol_cases() {
        let cases: Vec<Value> = serde_json::from_str(include_str!(
            "../../../../tests/fixtures/engineering-replay-protocol.json"
        )).unwrap();
        for case in cases {
            let rule = &case["rule"];
            let count = case["count"].as_u64().unwrap();
            let position = case["position"].as_u64().unwrap();
            let mut responses = BTreeMap::new();
            let mut commands = Vec::new();
            for n in 1..=count {
                let id = format!("row-{n}");
                responses.insert(id.clone(), Response { ok: true, observed: None });
                let template = json!({"row_id":id,"execution_way":"Run","protocol":rule,"write_data":""});
                let mut command = json!({"position":n,"command_code":"fixture","request_template":template});
                if n == position {
                    command["request_template"].as_object_mut().unwrap().extend(case["patch"].as_object().unwrap().clone());
                    if let Some(patch) = case["command_patch"].as_object() {
                        command.as_object_mut().unwrap().extend(patch.clone());
                    }
                }
                commands.push(command);
            }
            let adapter = if rule == "370001" { "fixture-iec-v1" } else { "fixture-dlms-e-encrypted-v1" };
            let fixture = Fixture { adapter: adapter.into(), responses, stop_before: None };
            let outcome = preview(&json!({"parameters":{"rule_type":rule},"commands":commands}), &fixture).unwrap();
            assert_eq!(outcome["status"], case["status"], "{case}");
            let events = outcome["events"].as_array().unwrap();
            if case["status"] == "COMPLETED" {
                assert_eq!(events.len(), count as usize, "{case}");
                for (i,event) in events.iter().enumerate() {
                    assert_eq!(event["row_id"], format!("row-{}",i+1), "{case}");
                }
            } else {
                assert!(events.is_empty(), "{case}");
                if !case["structural"].as_bool().unwrap_or(false) {
                    assert_eq!(outcome["row_id"], format!("row-{position}"), "{case}");
                }
            }
        }
    }

    #[test]
    fn catalog_membership_does_not_select_an_iec_driver() {
        let catalog: Value = serde_json::from_str(include_str!("../../reference/pims-rule-types.json")).unwrap();
        for entry in catalog["items"].as_array().unwrap() {
            let rule = entry["code"].as_str().unwrap();
            let adapter = if rule == "370018" { "fixture-dlms-e-encrypted-v1" } else { "fixture-iec-v1" };
            let recipe = json!({"parameters":{"rule_type":rule},"commands":[{"position":1,"command_code":"QA",
                "request_template":{"protocol":rule,"row_id":"row","execution_way":"Run","write_data":""}}]});
            let fixture: Fixture = serde_json::from_value(json!({"adapter":adapter,"responses":{"row":{"ok":true}}})).unwrap();
            let result = preview(&recipe,&fixture).unwrap();
            if matches!(rule, "370001" | "370018") {
                assert_eq!(result["status"],"COMPLETED","{rule}");
                assert_eq!(result["events"][0]["adapter"],adapter,"{rule}");
            } else {
                assert_eq!(result["status"],"UNSUPPORTED_PROTOCOL","{rule}");
                assert_eq!(result["events"],json!([]),"{rule}");
            }
        }
    }

    #[test]
    fn malformed_stored_identifiers_reject_the_whole_batch() {
        let commands: Vec<_> = (1..=2).map(|i| json!({"position":i,"command_code":"QA",
            "request_template":{"row_id":i.to_string(),"execution_way":"Run","protocol":"370001","write_data":""}
        })).collect();
        let original = json!({"parameters":{"rule_type":"370001"},"commands":commands});
        let fixture: Fixture = serde_json::from_value(json!({"adapter":"fixture-iec-v1",
            "responses":{"1":{"ok":true},"2":{"ok":true}}})).unwrap();
        assert_eq!(preview(&original,&fixture).unwrap()["events"].as_array().unwrap().len(),2);
        for malformed in [Value::Null, json!(370001), json!({})] {
            let mut recipe = original.clone();
            recipe["commands"][1]["request_template"]["rule_type"] = malformed.clone();
            let result = preview(&recipe,&fixture).unwrap();
            assert_eq!((result["status"].as_str(),result["row_id"].as_str()),(Some("UNSUPPORTED_PROTOCOL"),Some("2")));
            assert_eq!(result["events"],json!([]));
            let mut recipe = original.clone();
            recipe["parameters"]["execution_profile"] = json!({"adapter":malformed});
            let result = preview(&recipe,&fixture).unwrap();
            assert_eq!(result["status"],"ADAPTER_MISMATCH");
            assert_eq!(result["events"],json!([]));
        }
    }

    #[test]
    fn read_stops_at_the_first_missing_or_empty_observation() {
        let commands: Vec<_> = (1..=3).map(|n| json!({
            "position":n, "command_code":"fixture", "request_template":{
                "row_id":n.to_string(), "execution_way":"Read", "protocol":"370001", "write_data":""
            }
        })).collect();
        let recipe = json!({"parameters":{"rule_type":"370001"}, "commands":commands});
        for observed in [Some(""), None] {
            let fixture: Fixture = serde_json::from_value(json!({
                "adapter":"fixture-iec-read-v1", "responses":{
                    "1":{"ok":true,"observed":"00042"},
                    "2":{"ok":true,"observed":observed},
                    "3":{"ok":true,"observed":"third"}
                }
            })).unwrap();
            let result = preview(&recipe, &fixture).unwrap();
            assert_eq!(result["status"], "FAILED");
            let events = result["events"].as_array().unwrap();
            assert_eq!(events.len(), 2);
            assert_eq!(events[0]["row_id"], "1");
            assert_eq!(events[0]["observed"], "00042");
            assert_eq!(events[0]["ok"], true);
            assert_eq!(events[1]["row_id"], "2");
            assert_eq!(events[1]["observed"], json!(observed));
            assert_eq!(events[1]["ok"], false);
        }
    }

    #[test]
    fn reader_cannot_replace_the_adapter_pinned_on_a_revision() {
        let recipe = json!({"parameters":{"rule_type":"370001",
            "execution_profile":{"adapter":"fixture-iec-v1"}},
            "commands":[{"position":1,"command_code":"SYNTHETIC","request_template":{
                "row_id":"1","execution_way":"Read","protocol":"370001","write_data":""}}]});
        let fixture = Fixture { adapter:"fixture-iec-read-v1".into(), responses:BTreeMap::new(), stop_before:None };
        let result = preview(&recipe,&fixture).unwrap();
        assert_eq!(result["status"],"ADAPTER_MISMATCH");
        assert_eq!(result["adapter"],"fixture-iec-v1");
        assert_eq!(result["events"],json!([]));
    }

    #[test]
    fn empty_dispatch_distinguishes_a_required_item_from_an_empty_plan() {
        let fixture = Fixture {
            adapter: "fixture-iec-v1".into(),
            responses: BTreeMap::new(),
            stop_before: None,
        };
        for (items, expected) in [
            (json!([]), "EMPTY_PLAN"),
            (json!([{"required":false}]), "EMPTY_PLAN"),
            (json!([{"required":true}]), "NO_COMMANDS"),
        ] {
            let recipe = json!({"commands":[],"items":items,"parameters":{"rule_type":"370001"}});
            let result = preview(&recipe, &fixture).unwrap();
            assert_eq!(result["status"], expected);
            assert_eq!(result["events"], json!([]));
        }
    }

    #[test]
    fn snapshot_replay_cannot_authorize_a_dependent_item() {
        let recipe=json!({"parameters":{"rule_type":"370001"},"items":[{"id":12,"trigger_mode":"AFTER_ITEM_OK"}],
            "commands":[{"position":1,"test_item_id":12,"request_template":{"row_id":"child"}}]});
        let fixture=Fixture{adapter:"fixture-iec-v1".into(),responses:BTreeMap::new(),stop_before:None};
        let result=preview(&recipe,&fixture).unwrap();
        assert_eq!(result["status"],"RUN_ITEM_DISPATCH_REQUIRED");
        assert_eq!(result["events"],json!([]));
    }
}
