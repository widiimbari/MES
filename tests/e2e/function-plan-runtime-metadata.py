"""Private API/DB contract test for Function Plan runtime metadata inheritance.

This checks web persistence and readback only; it does not replay or execute commands.
"""
import json, os, subprocess, sys
from urllib.parse import urlparse
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from uuid import uuid4

origin = sys.argv[1]
dsn = urlparse(os.environ["MES_CORE_DATABASE_URL"])
psql = os.environ.get("MES_PSQL", "psql")
assert urlparse(origin).hostname == "127.0.0.1" and dsn.hostname == "127.0.0.1"

def api(path, body=None, status=200):
    request = Request(origin + "/api/v1/" + path,
                      data=None if body is None else json.dumps(body).encode(),
                      headers={"Content-Type":"application/json", "Idempotency-Key":str(uuid4())})
    try:
        response = urlopen(request, timeout=10)
    except HTTPError as error:
        response = error
    with response:
        payload = json.load(response)
        assert response.status == status, (path, response.status, payload)
        return payload

def sql(statement):
    result = subprocess.run([psql, "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", dsn.hostname,
                             "-p", str(dsn.port), "-U", dsn.username, "-d", dsn.path[1:], "-c", statement],
                            capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()

expected0040 = "ba07209c374c8d0f5208432fbabb578294b413d09f036eadbe9574b586b049abbf8b6b468c51a02ee53daacab6aeb49c"
assert sql("SELECT encode(checksum,'hex') FROM _sqlx_migrations WHERE version=40") == expected0040

model = api("engineering/meter-specification?work_order=WO-DEMO-E2E")["id"]
process = int(api("registers/processes?q=PRC-09")["items"][0]["id"])
tag = "QA-META-" + uuid4().hex[:8]
route = api("engineering/routes/draft", {"model_id":model, "code":tag})["id"]
api("engineering/routes/edit", {"route":route,"version":0,"action":"add","process":process})
detail = api("engineering/routes/" + str(route))
step = detail["steps"][0]["id"]

def row(row_id, order):
    return {"id":row_id,"values":{"CMDGROUP":"0","Execution Order":str(order),"Wait Time":"0025",
        "Command ID":"QA-DUP","Command title":"Repeated command","Execution Way":"Check","Write Data":"00002"}}

plan = {"id":"metadata-plan","name":"Metadata plan","english":"Metadata plan","protocol":"370001",
        "commands":[row("00002",0),row("00003",1)],"points":[],"frames":[]}
edit = "engineering/routes/edit"
saved = api(edit,{"route":route,"step":step,"version":detail["edit_version"],"action":"function_plan","plan":plan})
old_recipe = saved["recipe_id"]
initial = api("engineering/routes/" + str(route))["steps"][0]["recipe"]
initial_command = next(c for c in initial["commands"] if c["request_template"]["row_id"] == "00002")
assert (initial_command["request_template"]["row_id"], initial_command["request_template"]["source_id"]) == ("00002", "00002")
sql("""UPDATE engineering.recipe_commands SET delay_ms=12,timeout_ms=9000,retry_count=2,port_role='qa-review',
    request_template=request_template||'{"synthetic_extension":"00042"}'::jsonb,
    response_schema='{"synthetic_expected":"00042"}'::jsonb
    WHERE recipe_version_id=%d AND request_template->>'row_id'='00002'""" % old_recipe)
source_item_code = sql("SELECT code FROM engineering.test_items WHERE recipe_version_id=%d ORDER BY id LIMIT 1" % old_recipe)
sql("""UPDATE engineering.recipe_commands SET test_item_id=(SELECT id FROM engineering.test_items WHERE recipe_version_id=%d ORDER BY id LIMIT 1)
    WHERE recipe_version_id=%d AND request_template->>'row_id'='00002'""" % (old_recipe, old_recipe))
source_version = json.loads(sql("SELECT to_jsonb(v) FROM engineering.recipe_versions v WHERE v.id=%d" % old_recipe))
source_commands = json.loads(sql("SELECT jsonb_agg(to_jsonb(c) ORDER BY c.position) FROM engineering.recipe_commands c WHERE c.recipe_version_id=%d" % old_recipe))

rename = json.loads(json.dumps(plan)); rename["name"] = "Renamed only"; rename["english"] = "Renamed only EN"
rename["commands"][0]["values"]["ID"] = "RENAMED-LABEL"
renamed = api(edit,{"route":route,"step":step,"version":saved["edit_version"],"action":"function_plan","plan":rename})
after_rename = api("engineering/routes/" + str(route))["steps"][0]["recipe"]
by_row = {c["request_template"]["row_id"]:c for c in after_rename["commands"]}
preserved = by_row["00002"]
assert (preserved["request_template"]["row_id"],preserved["delay_ms"],preserved["timeout_ms"],preserved["retry_count"],preserved["port_role"],preserved["request_template"]["source_id"],preserved["request_template"]["wait_time"],preserved["request_template"].get("synthetic_extension"),preserved["response_schema"]) == ("00002",12,9000,2,"qa-review","RENAMED-LABEL","0025","00042",{"synthetic_expected":"00042"})
assert preserved["test_item_id"] is not None
assert sql("SELECT code FROM engineering.test_items WHERE id=%d" % preserved["test_item_id"]) == source_item_code
fresh = by_row["00003"]
assert (fresh["delay_ms"],fresh["timeout_ms"],fresh["retry_count"],fresh["port_role"],fresh["response_schema"]) == (0,5000,0,None,{})

reuse_plan = json.loads(json.dumps(rename)); reuse_plan["commands"].append(row("new-label-reuse",2)); reuse_plan["commands"][-1]["values"]["ID"] = "00002"
reuse_saved = api(edit,{"route":route,"step":step,"version":renamed["edit_version"],"action":"function_plan","plan":reuse_plan})
reuse_recipe = api("engineering/routes/" + str(route))["steps"][0]["recipe"]
reuse_by_row = {c["request_template"]["row_id"]:c for c in reuse_recipe["commands"]}
assert reuse_by_row["00002"]["request_template"]["source_id"] == "RENAMED-LABEL"
assert (reuse_by_row["new-label-reuse"]["request_template"]["source_id"],reuse_by_row["new-label-reuse"]["delay_ms"],reuse_by_row["new-label-reuse"]["timeout_ms"],reuse_by_row["new-label-reuse"]["retry_count"],reuse_by_row["new-label-reuse"]["port_role"],reuse_by_row["new-label-reuse"]["response_schema"]) == ("00002",0,5000,0,None,{})

fallback_plan = json.loads(json.dumps(reuse_plan))
fallback_plan["commands"][0]["id"] = "runtime-00002"
fallback_saved = api(edit,{"route":route,"step":step,"version":reuse_saved["edit_version"],"action":"function_plan","plan":fallback_plan})
fallback_recipe = api("engineering/routes/" + str(route))["steps"][0]["recipe"]
fallback = next(c for c in fallback_recipe["commands"] if c["request_template"]["row_id"] == "runtime-00002")
assert (fallback["request_template"]["row_id"],fallback["request_template"]["source_id"],fallback["delay_ms"],fallback["timeout_ms"],fallback["retry_count"],fallback["port_role"],fallback["response_schema"]) == ("runtime-00002","RENAMED-LABEL",12,9000,2,"qa-review",{"synthetic_expected":"00042"})
assert fallback["test_item_id"] is not None
assert sql("SELECT code FROM engineering.test_items WHERE id=%d" % fallback["test_item_id"]) == source_item_code

write_plan = json.loads(json.dumps(fallback_plan)); write_plan["commands"][0]["values"]["Write Data"] = "99999"
write_saved = api(edit,{"route":route,"step":step,"version":fallback_saved["edit_version"],"action":"function_plan","plan":write_plan})
write_recipe = api("engineering/routes/" + str(route))["steps"][0]["recipe"]
write_row = next(c for c in write_recipe["commands"] if c["request_template"]["row_id"] == "runtime-00002")
assert write_row["request_template"]["write_data"] == "99999" and write_row["delay_ms"] == 12 and write_row["timeout_ms"] == 9000 and write_row["retry_count"] == 2 and write_row["port_role"] == "qa-review", write_row
assert write_row["test_item_id"] is not None and sql("SELECT code FROM engineering.test_items WHERE id=%d" % write_row["test_item_id"]) == source_item_code

new_plan = json.loads(json.dumps(write_plan)); new_plan["commands"].append(row("00004",3))
api(edit,{"route":route,"step":step,"version":write_saved["edit_version"],"action":"function_plan","plan":new_plan})
after_new = api("engineering/routes/" + str(route))["steps"][0]["recipe"]
new_by_row = {c["request_template"]["row_id"]:c for c in after_new["commands"]}
new_row = new_by_row["00004"]
assert new_by_row["runtime-00002"]["delay_ms"] == 12
assert (new_row["delay_ms"],new_row["timeout_ms"],new_row["retry_count"],new_row["port_role"],new_row["response_schema"],new_row["request_template"]["wait_time"]) == (0,5000,0,None,{},"0025")
assert sql("SELECT count(*) FROM engineering.recipe_versions WHERE id=%d" % old_recipe) == "1"
assert json.loads(sql("SELECT to_jsonb(v) FROM engineering.recipe_versions v WHERE v.id=%d" % old_recipe)) == source_version
assert json.loads(sql("SELECT jsonb_agg(to_jsonb(c) ORDER BY c.position) FROM engineering.recipe_commands c WHERE c.recipe_version_id=%d" % old_recipe)) == source_commands
print("PASS metadata inheritance, same-code distinct rows, new-row defaults, source recipe history")
