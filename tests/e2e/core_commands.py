"""Local-only PostgreSQL workflow checks. Called by core-postgres.py on its fresh QA database."""
from concurrent.futures import ThreadPoolExecutor
import json
import urllib.error
import urllib.request
import uuid


def exercise_commands(base, sql):
    def call(path, payload=None, key=None, extra=None):
        headers = {"Content-Type": "application/json", "Idempotency-Key": key or str(uuid.uuid4())}
        headers.update(extra or {})
        req = urllib.request.Request(base+path, None if payload is None else json.dumps(payload).encode(), headers)
        try:
            with urllib.request.urlopen(req, timeout=180) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as exc:
            return exc.code, exc.read().decode()

    def post(path, body, key=None):
        code, result = call(path, body, key)
        assert code == 200, (path, code, result)
        return result

    sql("INSERT INTO mes.users(login_name,display_name) VALUES ('qa-local-flow','Local QA only')")
    role = sql("INSERT INTO mes.roles(code,name) VALUES ('QA-WORKFLOW','Isolated command tests') RETURNING id")
    sql(f"INSERT INTO mes.role_permissions SELECT {role},id FROM mes.permissions WHERE code IN "
        "('engineering.create','engineering.edit','engineering.release','planning.create','warehouse.release','production.create')")
    sql(f"INSERT INTO mes.portal_role_grants SELECT id,{role} FROM mes.users WHERE login_name='qa-local-flow'")
    sql("INSERT INTO warehouse.materials VALUES ('PCB','QA board','pcs'),('CASE','QA cover','pcs')")
    model = sql("WITH m AS (INSERT INTO engineering.product_models(code,name) VALUES ('QA-FLOW','Fixture') RETURNING id) "
                "INSERT INTO engineering.model_revisions(model_id,revision) SELECT id,1 FROM m RETURNING id")
    release_path = f"engineering/model-revisions/{model}/release"
    release_body = {"bom_version":call(f"engineering/meters/{model}")[1]["bom_version"],"bom":[{"material":"PCB","per_meter":1},{"material":"CASE","per_meter":1.25,"scrap_pct":2}]}
    assert call(release_path, release_body, extra={"Origin":"http://example.invalid"})[0] == 403
    key = str(uuid.uuid4())
    assert post(release_path, release_body, key) == post(release_path, release_body, key)
    assert call(release_path, {"bom":[]}, key)[0] == 409

    # API/PG ordering contract: group/index are primary when present; equal
    # group/index rows use runtime row_id, while source_id/source_item_id stay
    # provenance. source_id is used for metadata inheritance, not execution order.
    order_route = post("engineering/routes/draft", {"model_id":int(model),"code":"QA-FP-ORDER-" + uuid.uuid4().hex[:8]})["id"]
    order_process = int(sql("SELECT id FROM engineering.process_definitions WHERE code='PRC-09'"))
    order_add_body = {"route":int(order_route),"version":0,"action":"add","process":order_process}
    order_add_key = str(uuid.uuid4())
    first_add = post("engineering/routes/edit", order_add_body, order_add_key)
    assert post("engineering/routes/edit", order_add_body, order_add_key) == first_add
    assert sql(f"SELECT count(*) FROM mes.command_receipts WHERE request_key='{order_add_key}'") == "1"
    assert sql(f"SELECT count(*) FROM mes.audit_events WHERE entity_uuid='{order_add_key}'::uuid AND entity_kind='portal_command' AND action='engineering.edit_route'") == "1"
    order_detail = call("engineering/routes/" + str(order_route))[1]
    order_step = order_detail["steps"][0]["id"]
    assert order_detail["edit_version"] == 1
    sql(f"UPDATE engineering.route_steps SET flow_control=1,enabled=false WHERE id={order_step}")
    unrelated_route = post("engineering/routes/draft", {"model_id":int(model),"code":"QA-FP-UNRELATED-" + uuid.uuid4().hex[:8]})["id"]
    unrelated_step = int(sql(f"INSERT INTO engineering.route_steps(route_version_id,process_id,flow_control,position,enabled) VALUES ({int(unrelated_route)},{order_process},1,1,false) RETURNING id"))
    restore_body = {"route":int(order_route),"version":order_detail["edit_version"],"action":"add","process":order_process}
    restore_key = str(uuid.uuid4())
    restored = post("engineering/routes/edit", restore_body, restore_key)
    assert post("engineering/routes/edit", restore_body, restore_key) == restored
    reactivated_detail = call("engineering/routes/" + str(order_route))[1]
    assert len(reactivated_detail["steps"]) == 1 and reactivated_detail["steps"][0]["id"] == order_step
    assert reactivated_detail["steps"][0]["enabled"] is True and reactivated_detail["steps"][0]["flow_control"] == 1
    assert reactivated_detail["edit_version"] == order_detail["edit_version"] + 1
    assert sql(f"SELECT id::text||'|'||enabled::text||'|'||flow_control::text FROM engineering.route_steps WHERE id={order_step}") == f"{order_step}|true|1"
    assert sql(f"SELECT enabled::text FROM engineering.route_steps WHERE id={unrelated_step}") == "false"
    assert sql(f"SELECT count(*) FROM engineering.route_steps WHERE route_version_id={int(order_route)} AND process_id={order_process}") == "1"
    assert sql(f"SELECT count(*) FROM mes.command_receipts WHERE request_key='{restore_key}'") == "1"
    assert sql(f"SELECT count(*) FROM mes.audit_events WHERE entity_uuid='{restore_key}'::uuid AND entity_kind='portal_command' AND action='engineering.edit_route'") == "1"
    duplicate_key = str(uuid.uuid4())
    duplicate_status, duplicate_result = call("engineering/routes/edit", dict(restore_body, version=reactivated_detail["edit_version"]), duplicate_key)
    assert duplicate_status == 409 and "ROUTE_STEP_ALREADY_EXISTS" in duplicate_result
    after_duplicate = call("engineering/routes/" + str(order_route))[1]
    assert after_duplicate["edit_version"] == reactivated_detail["edit_version"]
    assert sql(f"SELECT count(*) FROM engineering.route_steps WHERE route_version_id={int(order_route)} AND process_id={order_process}") == "1"
    assert sql(f"SELECT count(*) FROM mes.command_receipts WHERE request_key='{duplicate_key}'") == "0"
    assert sql(f"SELECT count(*) FROM mes.audit_events WHERE entity_uuid='{duplicate_key}'::uuid") == "0"
    order_detail = reactivated_detail
    order_plan = {
        "id":"QA-FP-ORDER-PLAN","name":"Ordering contract","english":"Ordering contract EN","protocol":"370001",
        "commands":[
            {"id":"10","values":{"ID":"SRC-A","source_item_id":"ITEM-A","CMDGROUP":"0","GROUPINDEX":"50","Command ID":"QA-A","Execution Way":"Run"}},
            {"id":"2","values":{"ID":"SRC-Z","source_item_id":"ITEM-Z","CMDGROUP":"0","GROUPINDEX":"50","Command ID":"QA-B","Execution Way":"Run"}},
            {"id":"draft-b","values":{"ID":"0001","CMDGROUP":"0","GROUPINDEX":"50","Command ID":"QA-D","Execution Way":"Run"}},
            {"id":"draft-a","values":{"ID":"9999","CMDGROUP":"0","GROUPINDEX":"50","Command ID":"QA-E","Execution Way":"Run"}},
            {"id":"1","values":{"ID":"SRC-C","CMDGROUP":"1","GROUPINDEX":"1","Command ID":"QA-C","Execution Way":"Run"}},
            {"id":"new-row","source_item_id":"ITEM-E","values":{"Command ID":"QA-F","Execution Way":"Run"}},
        ],
        "points":[],"frames":[],
    }
    order_saved = post("engineering/routes/edit", {"route":int(order_route),"step":order_step,"version":order_detail["edit_version"],"action":"function_plan","plan":order_plan})
    order_readback = call("engineering/routes/" + str(order_route))[1]["steps"][0]["recipe"]

    def order_key(row):
        values = row.get("values", {})
        group_raw = values.get("CMDGROUP", "")
        index_raw = values.get("GROUPINDEX") or values.get("Execution Order") or ""
        group = int(group_raw) if isinstance(group_raw, str) and group_raw.isdigit() else None
        group_index = int(index_raw) if isinstance(index_raw, str) and index_raw.isdigit() else None
        row_id = str(row["id"])
        numeric = row_id.isdigit()
        return (group is None, group or 0, group_index is None, group_index or 0, not numeric, int(row_id) if numeric else row_id)

    ui_order = sorted(order_plan["commands"], key=order_key)
    actual = [(command["position"], command["request_template"]["row_id"], command["request_template"].get("source_id"), command["request_template"].get("source_item_id"))
              for command in order_readback["commands"]]
    expected = [(index, row["id"], row["values"].get("ID") or row["id"], row.get("source_item_id") or row["values"].get("source_item_id"))
                for index, row in enumerate(ui_order, 1)]
    assert actual == expected
    assert [row["id"] for row in ui_order] == ["2","10","draft-a","draft-b","1","new-row"]
    assert order_readback["parameters"]["function_plan"]["commands"][5]["source_item_id"] == "ITEM-E"

    # Server contract for copy provenance: source revisions/protocol are
    # required, read back unchanged, and unresolved cross-protocol copies block
    # release even when the request comes directly from the API.
    copy_route = post("engineering/routes/draft", {"model_id":int(model),"code":"QA-FP-COPY-" + uuid.uuid4().hex[:8]})["id"]
    copy_process = int(sql("SELECT id FROM engineering.process_definitions WHERE code='PRC-10'"))
    post("engineering/routes/edit", {"route":int(copy_route),"version":0,"action":"add","process":copy_process})
    copy_detail = call("engineering/routes/" + str(copy_route))[1]
    copy_step = copy_detail["steps"][0]["id"]
    copy_plan = json.loads(json.dumps(order_plan))
    copy_plan["id"] = "QA-FP-COPY-PLAN"
    copy_plan["copy_provenance"] = {
        "source_plan_id":"QA-SOURCE-370043","source_route_id":int(order_route),"source_route_revision":1,
        "source_recipe_id":int(order_saved["recipe_id"]),"source_recipe_revision":1,
        "source_protocol":"370043","target_protocol":"370001","cross_protocol":True,"review_status":"draft_review",
    }
    bad_copy = json.loads(json.dumps(copy_plan))
    del bad_copy["copy_provenance"]["source_recipe_revision"]
    assert call("engineering/routes/edit", {"route":int(copy_route),"step":copy_step,"version":copy_detail["edit_version"],"action":"function_plan","plan":bad_copy})[0] == 422
    copy_saved = post("engineering/routes/edit", {"route":int(copy_route),"step":copy_step,"version":copy_detail["edit_version"],"action":"function_plan","plan":copy_plan})
    copy_readback = call("engineering/routes/" + str(copy_route))[1]["steps"][0]["recipe"]
    persisted_copy = copy_readback["parameters"]["function_plan"]["copy_provenance"]
    assert persisted_copy["source_protocol"] == "370043" and persisted_copy["source_route_revision"] == 1 and persisted_copy["source_recipe_revision"] == 1
    assert call("engineering/routes/edit", {"route":int(copy_route),"version":copy_saved["edit_version"],"action":"release"})[0] == 409
    copy_after_release = call("engineering/routes/" + str(copy_route))[1]
    assert copy_after_release["status"] == "Draft"
    assert copy_after_release["steps"][0]["recipe"]["status"] == "Draft"
    review_plan = json.loads(json.dumps(copy_plan))
    review_plan["copy_provenance"].update({"source_protocol":"370001","target_protocol":"370001","cross_protocol":False,"review_status":"draft_review"})
    review_saved = post("engineering/routes/edit", {"route":int(copy_route),"step":copy_step,"version":copy_saved["edit_version"],"action":"function_plan","plan":review_plan})
    review_status, review_result = call("engineering/routes/edit", {"route":int(copy_route),"version":review_saved["edit_version"],"action":"release"})
    assert review_status == 409 and "CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED" in review_result
    review_after_release = call("engineering/routes/" + str(copy_route))[1]
    assert review_after_release["status"] == "Draft" and review_after_release["steps"][0]["recipe"]["status"] == "Draft"

    # source_id is the metadata-match authority for a stable command; changing
    # its row position must not change the canonical runtime ordering.
    first_order_recipe = int(order_saved["recipe_id"])
    sql(f"UPDATE engineering.recipe_commands SET port_role='qa-source-authority' WHERE recipe_version_id={first_order_recipe} AND request_template->>'source_id'='SRC-Z'")
    renamed_order_plan = json.loads(json.dumps(order_plan))
    renamed_order_plan["name"] = "Ordering contract renamed"
    renamed_order_plan["english"] = "Ordering contract renamed EN"
    renamed_saved = post("engineering/routes/edit", {"route":int(order_route),"step":order_step,"version":order_saved["edit_version"],"action":"function_plan","plan":renamed_order_plan})
    renamed_recipe = call("engineering/routes/" + str(order_route))[1]["steps"][0]["recipe"]
    renamed_actual = [(command["request_template"]["row_id"], command["request_template"].get("source_id")) for command in renamed_recipe["commands"]]
    assert renamed_actual == [(row[1], row[2]) for row in expected]
    source_authority = next(command for command in renamed_recipe["commands"] if command["request_template"].get("source_id") == "SRC-Z")
    assert source_authority["port_role"] == "qa-source-authority"
    route = sql(f"INSERT INTO engineering.route_versions(model_revision_id,revision,code,content_sha256) VALUES "
                f"({model},1,'QA-FLOW',sha256('qa')) RETURNING id")
    sql(f"INSERT INTO engineering.route_steps(route_version_id,process_id,position) SELECT {route},id,1 "
        "FROM engineering.process_definitions WHERE code='PRC-01'")
    assert call("engineering/routes/edit", {"route":int(route),"version":0,"action":"release"})[0] == 409
    site = sql("INSERT INTO mes.sites(code,name) VALUES ('QA-FLOW','QA') RETURNING id")
    line = sql(f"INSERT INTO mes.lines(site_id,code,name) VALUES ({site},'QA-FLOW','QA') RETURNING id")
    station = sql(f"INSERT INTO mes.stations(site_id,line_id,code,name) VALUES ({site},{line},'QA-FLOW','QA') RETURNING id")
    operation = sql("INSERT INTO engineering.station_operation_profiles(code,revision,operation_mode,execution_owner,content_sha256) "
                    "VALUES ('QA-FLOW',1,'MANUAL','AGENT_EXECUTED',sha256('qa')) RETURNING id")
    sql(f"UPDATE engineering.station_operation_profiles SET status='Released' WHERE id={operation}")
    sql(f"INSERT INTO engineering.step_station_bindings SELECT id,{station},{operation},true FROM engineering.route_steps WHERE route_version_id={route}")
    post("engineering/routes/edit", {"route":int(route),"version":0,"action":"release"})
    profile = sql("INSERT INTO engineering.serial_profiles(revision,base_width,code,family,algorithm,verification,evidence_ref,content_sha256) "
                  "VALUES (1,6,'QA-N','NON_STS','NUMERIC_RANGE','Verified','QA fixture',sha256('qa')) RETURNING id")
    sql(f"UPDATE engineering.serial_profiles SET status='Released' WHERE id={profile}")
    sql(f"INSERT INTO production.serial_counters(profile_id,namespace,next_base,last_base) VALUES ({profile},'qa-n',1,10000)")
    sql(f"INSERT INTO engineering.identity_series VALUES ('QA-ONLY',{model},'qa-n','QA-',5,1,10000)")
    wo_body = {"order_no":"QA-WO-ONE","model_revision_id":int(model),"route_version_id":int(route),
               "identity_series":"QA-ONLY","quantity":52}
    other_model = sql("WITH m AS (INSERT INTO engineering.product_models(code,name) VALUES ('QA-OTHER','Other fixture') RETURNING id) "
                      "INSERT INTO engineering.model_revisions(model_id,revision,content_sha256) SELECT id,1,sha256('other') FROM m RETURNING id")
    sql(f"UPDATE engineering.model_revisions SET status='Released' WHERE id={other_model}")
    other_route = sql(f"INSERT INTO engineering.route_versions(model_revision_id,revision,code,content_sha256) VALUES ({other_model},1,'QA-OTHER',sha256('other')) RETURNING id")
    other_step = sql(f"INSERT INTO engineering.route_steps(route_version_id,process_id,position) SELECT {other_route},id,1 FROM engineering.process_definitions WHERE code='PRC-01' RETURNING id")
    sql(f"INSERT INTO engineering.step_station_bindings VALUES ({other_step},{station},{operation},true)")
    post("engineering/routes/edit", {"route":int(other_route),"version":0,"action":"release"})
    sql(f"INSERT INTO engineering.identity_series VALUES ('QA-OTHER',{other_model},'qa-n','OTHER-',5,10001,11000)")
    invalid_contracts = [
        dict(wo_body, order_no="QA-WO-MODEL-MISMATCH", model_revision_id=int(other_model)),
        dict(wo_body, order_no="QA-WO-ROUTE-MISMATCH", route_version_id=int(other_route)),
        dict(wo_body, order_no="QA-WO-SERIES-MISMATCH", identity_series="QA-OTHER"),
    ]
    for body in invalid_contracts:
        assert call("planning/work-orders", body)[0] == 409
    assert sql("SELECT count(*) FROM planning.production_orders") == "0"
    orders_before_invalid = sql("SELECT count(*) FROM planning.production_orders")
    for invalid in [
        {"quantity":0},
        {"material_qty":1},
        {"production_type":"Unsupported"},
        {"expected_date":"not-a-date"},
    ]:
        body = dict(wo_body, order_no="QA-WO-INVALID-" + uuid.uuid4().hex[:8], **invalid)
        assert call("planning/work-orders", body)[0] == 422
    assert sql("SELECT count(*) FROM planning.production_orders") == orders_before_invalid
    key = str(uuid.uuid4())
    with ThreadPoolExecutor(3) as pool:
        responses = list(pool.map(lambda _:post("planning/work-orders",wo_body,key),range(3)))
    wo = responses[0]["id"]
    assert all(x == responses[0] for x in responses) and responses[0]["status"] == "Draft"
    assert call("planning/work-orders",dict(wo_body,quantity=51),key)[0] == 409
    assert sql(f"SELECT count(*) FROM mes.command_receipts WHERE request_key='{key}'") == "1"
    assert sql(f"SELECT count(*),count(DISTINCT primary_barcode),count(DISTINCT bound_serial) FROM production.units WHERE order_id='{wo}'") == "52|52|52"
    units = f"planning/work-orders/{wo}/units"
    assert len(call(units)[1]["items"]) == 25
    last = call(units+"?page=3")[1]
    assert len(last["items"])==2 and last["total"]==52
    assert call(units+"?q=000052&barcode=QA-00052")[1]["items"]==[last["items"][-1]]
    assert call(units+"?page_size=101")[0]==400
    assert call("planning/work-orders",dict(wo_body,quantity=15000,order_no="QA-EXHAUST"))[0]==409
    # A distinct configured series overlaps an occupied barcode; the serial reservation rolls back too.
    sql(f"INSERT INTO engineering.identity_series VALUES ('QA-COLLIDE',{model},'qa-n','QA-',5,50,99)")
    assert call("planning/work-orders",dict(wo_body,quantity=1,order_no="QA-COLLIDE",identity_series="QA-COLLIDE"))[0]==409
    assert sql("SELECT next_base FROM production.serial_counters WHERE namespace='qa-n'")=="53"
    assert sql("SELECT count(*) FROM planning.production_orders WHERE order_no IN ('QA-EXHAUST','QA-COLLIDE')")=="0"
    mr_body = {"order_id":wo,"request_no":"QA-MR","production_date":"2026-11-25","target_qty":10}
    mr = post("planning/material-requests",mr_body)["id"]
    assert sql(f"SELECT requested=12.75 FROM planning.material_request_lines WHERE request_id='{mr}' AND material='CASE'")=="t"
    requests_before_invalid = sql("SELECT count(*) FROM planning.material_requests")
    for invalid in [{"target_qty":0}, {"production_date":"not-a-date"}]:
        body = dict(mr_body, request_no="QA-MR-INVALID-" + uuid.uuid4().hex[:8], **invalid)
        assert call("planning/material-requests", body)[0] == 422
    assert sql("SELECT count(*) FROM planning.material_requests") == requests_before_invalid
    assert call("planning/material-requests",dict(mr_body,request_no="QA-OVER",target_qty=43))[0]==409
    sql("INSERT INTO warehouse.stock_lots(lot_code,material,location,on_hand) VALUES ('PCB-A','PCB','R01',6),('PCB-B','PCB','R02',4),('CASE-A','CASE','R01',20)")
    planned_lines=call(f"planning/material-requests/{mr}/lines?material=CASE")[1]
    assert planned_lines["total"]==1 and planned_lines["items"][0]["requested"]==12.75
    stock=call("warehouse/stock-lots?material=PCB&page_size=1&page=2")[1]
    assert stock["total"]==2 and stock["items"][0]["lot"]=="PCB-B"
    issue_body = {"request_id":mr,"lots":{"CASE-A":12.75,"PCB-A":6,"PCB-B":4}}
    assert call("warehouse/material-issues",issue_body)[0]==409
    post(f"warehouse/material-requests/{mr}/approve",{})
    assert call("warehouse/material-issues",dict(issue_body,lots={"CASE-A":12.75,"PCB-B":5}))[0]==409
    assert sql("SELECT sum(reserved)=0 FROM warehouse.stock_lots")=="t"
    key = str(uuid.uuid4())
    issue = post("warehouse/material-issues",issue_body,key)["id"]
    assert post("warehouse/material-issues",issue_body,key)["id"] == issue
    assert sql("SELECT sum(on_hand)=30 AND sum(reserved)=22.75 FROM warehouse.stock_lots")=="t"
    receipt_body = {"issue_id":issue, "lots":{"CASE-A":12.75,"PCB-A":6,"PCB-B":3}}
    for invalid in [{"PCB-A":3},{"CASE-A":12.75,"PCB-A":7,"PCB-B":3}]:
        assert call("production/material-receipts",dict(receipt_body,lots=invalid))[0]==409
    key = str(uuid.uuid4())
    with ThreadPoolExecutor(2) as pool:
        confirmations=list(pool.map(lambda _:post("production/material-receipts",receipt_body,key), range(2)))
    assert confirmations[0]==confirmations[1] and confirmations[0]["status"]=="Variance"
    lots=call(f"warehouse/material-issues/{issue}/lines?q=PCB-B")[1]
    assert lots["items"]==[{"lot":"PCB-B","material":"PCB","issued":4,"received":3}]
    assert call(f"planning/material-requests/{mr}")[1]["receipt_id"]==confirmations[0]["id"]
    assert sql("SELECT sum(on_hand)=8.25 AND sum(reserved)=1 FROM warehouse.stock_lots")=="t"
    assert sql("SELECT sum(received)=21.75 FROM production.material_receipt_lines")=="t"
    assert call("production/material-receipts",receipt_body)[0]==409
    assert call("planning/work-orders",wo_body,extra={"Idempotency-Key":"invalid"})[0]==400
    # A second day can request the remaining target and complete an exact handover.
    second=post("planning/material-requests",dict(mr_body,request_no="QA-MR-2",target_qty=1))["id"]
    post(f"warehouse/material-requests/{second}/approve",{})
    doc=post("warehouse/material-issues",{"request_id":second,"lots":{"CASE-A":1}})["id"]
    exact=post("production/material-receipts",{"issue_id":doc,"lots":{"CASE-A":1}})
    assert exact["status"]=="Received" and call(f"planning/material-requests/{second}")[1]["status"]=="Received"
    assert call("warehouse/stock-lots",extra={"Origin":"http://example.invalid"})[0]==403
    # Numeric prefixes/ranges here are synthetic, scoped to this QA database.
    sts = sql("INSERT INTO engineering.serial_profiles(revision,base_width,code,family,algorithm,verification,evidence_ref,content_sha256) "
              "VALUES (1,10,'QA-STS','STS','STS_BASE10_LUHN','Verified','synthetic STS fixture',sha256('qa-sts')) RETURNING id")
    sql(f"UPDATE engineering.serial_profiles SET status='Released' WHERE id={sts}")
    sql(f"INSERT INTO production.serial_counters(profile_id,namespace,next_base,last_base) VALUES ({sts},'qa-sts',1234567890,1234617889)")
    sql(f"INSERT INTO engineering.identity_series VALUES ('QA-STS-ONLY',{model},'qa-sts','QA-STS-',5,1,50000)")
    bulk = post("planning/work-orders",dict(wo_body,order_no="QA-50K",quantity=50000,identity_series="QA-STS-ONLY"))
    assert sql(f"SELECT count(*),count(DISTINCT primary_barcode),count(DISTINCT bound_serial) FROM production.units WHERE order_id='{bulk['id']}'") == "50000|50000|50000"
    lookup = "planning/work-orders/"+bulk["id"]+"/units"
    pair, = call(lookup+"?q=QA-STS-00001")[1]["items"]
    assert (pair['barcode'],pair['serial'],pair['usage_status']) == ('QA-STS-00001','12345678903','unconfirmed')
    assert call(lookup+"?page=2000")[1]["items"][-1]["barcode"]=="QA-STS-50000"
    sql("UPDATE mes.users SET active=false WHERE login_name='qa-local-flow'")
    assert call("production/material-receipts",receipt_body,key)[0]==403
    print("PASS: BOM release, draft WO allocation, cross-page lookup, replay, rollback, daily MR, lot reservation and partial receipt")
