//! Shared preflight and single-command dispatch for the inert adapters.
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Response {
    pub(crate) ok: bool,
    pub(crate) observed: Option<String>,
}

pub(crate) fn prepare<'a>(
    recipe: &'a Value,
    adapter: &str,
    snapshot_only: bool,
) -> std::result::Result<BTreeMap<u64, &'a Value>, Value> {
    let rule = recipe["parameters"]["rule_type"].as_str().unwrap_or("");
    let rows = recipe["commands"]
        .as_array()
        .ok_or_else(|| json!({"status":"INVALID_COMMAND","events":[]}))?;
    let default_adapter = match rule {
        "370001" => "fixture-iec-v1",
        "370018" => "fixture-dlms-e-encrypted-v1",
        _ => return Err(json!({"status":"UNSUPPORTED_PROTOCOL","rule_type":rule,"events":[]})),
    };
    // Only this registered inert IEC reader implements Read.
    let supports_read = rule == "370001" && adapter == "fixture-iec-read-v1";
    let pinned = recipe["parameters"]["execution_profile"].get("adapter");
    let rejected = |status: &str, row: &Value| {
        json!({
            "status":status,"rule_type":rule,"adapter":adapter,"row_id":row,"events":[]
        })
    };
    if (adapter != default_adapter && !supports_read)
        || pinned.is_some_and(|name| name.as_str() != Some(adapter))
    {
        let mut mismatch = rejected("ADAPTER_MISMATCH", &Value::Null);
        mismatch["adapter"] = json!(pinned.and_then(Value::as_str).unwrap_or(default_adapter));
        return Err(mismatch);
    }
    let mut ordered = BTreeMap::new();
    let mut ids = BTreeSet::new();
    for command in rows {
        let t = &command["request_template"];
        let id = &t["row_id"];
        // This snapshot-only CLI has no admitted run or dispatch receipt.
        if snapshot_only
            && !command["test_item_id"].is_null()
            && recipe["items"].as_array().is_some_and(|items| {
                items.iter().any(|i| {
                    i["id"] == command["test_item_id"] && i["trigger_mode"] == "AFTER_ITEM_OK"
                })
            })
        {
            return Err(rejected("RUN_ITEM_DISPATCH_REQUIRED", id));
        }
        // Imported rule codes are stable identifiers. A display label is not a driver ID.
        let compatible_label = match rule {
            "370001" => "IEC",
            "370018" => "DLMS规约E模式带加密",
            _ => unreachable!(),
        };
        if t.get("rule_type")
            .is_some_and(|value| value.as_str() != Some(rule))
            || !matches!(t["protocol"].as_str(), Some(s) if s == rule || s == compatible_label)
        {
            return Err(rejected("UNSUPPORTED_PROTOCOL", id));
        }
        let mode = t["execution_way"].as_str();
        if !matches!(mode, Some("Run" | "Check" | "Write"))
            && !(mode == Some("Read") && supports_read)
        {
            return Err(rejected("INVALID_EXECUTION_WAY", id));
        }
        let Some(position) = command["position"].as_u64().filter(|n| *n > 0) else {
            return Err(rejected("INVALID_POSITION", id));
        };
        if !id.as_str().is_some_and(|s| !s.is_empty() && ids.insert(s))
            || ordered.insert(position, command).is_some()
            || !command["command_code"]
                .as_str()
                .is_some_and(|s| !s.is_empty())
            || !t["write_data"].is_string()
        {
            return Err(rejected("INVALID_COMMAND", id));
        }
    }
    Ok(ordered)
}

pub(crate) fn dispatch(position: u64, c: &Value, adapter: &str, reply: Option<&Response>) -> Value {
    let t = &c["request_template"];
    let id = &t["row_id"];
    let ok = reply.is_some_and(|r| {
        r.ok && match t["execution_way"].as_str() {
            Some("Read") => r.observed.as_ref().is_some_and(|value| !value.is_empty()),
            Some("Check") => r.observed.as_deref() == t["write_data"].as_str(),
            _ => true,
        }
    });
    let mut event = json!({"adapter":adapter,"position":position,"row_id":id,
            "command_id":c["id"],"test_item_id":c["test_item_id"],
            "source_id":t["source_id"],"cmdgroup":t["cmdgroup"],"group_index":t["group_index"],
            "source_order":t["source_order"],"serial_number":t["serial_number"],
            "command_code":c["command_code"],"mode":t["execution_way"],"wait_time":t["wait_time"],
            "wait_time_unit":t["wait_time_unit"],"ok":ok});
    if matches!(t["execution_way"].as_str(), Some("Read" | "Check")) {
        event["observed"] = json!(reply.and_then(|r| r.observed.as_deref()));
    }
    event
}
