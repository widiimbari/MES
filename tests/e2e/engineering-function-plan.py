"""Web contract audit on private planqa.

CRUD/validation/permission/version/persistence/readback assertions are MES-web
acceptance. Replay, admission and run finalization below are desktop/simulator
evidence only and must be reported outside MES-web acceptance.
"""
import json
import os
import subprocess
import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlparse
from urllib.request import Request, urlopen
from uuid import uuid4

writer, reader, core = sys.argv[1:]
dsn = urlparse(os.environ["MES_CORE_DATABASE_URL"])
assert dsn.hostname == "127.0.0.1" and dsn.path == "/planqa" and dsn.port not in (5432,47140,47131,None)
for url in (writer, reader):
    assert urlparse(url).hostname == "127.0.0.1" and urlparse(url).port not in (47140,47131,None)

def api(path, body=None, status=200, origin=writer, key=None):
    req = Request(origin+"/api/v1/"+path, data=None if body is None else json.dumps(body).encode(),
                  headers={"Content-Type":"application/json","Idempotency-Key":key or str(uuid4())})
    try:
        reply = urlopen(req,timeout=10)
    except HTTPError as err:
        reply = err
    with reply:
        doc = json.load(reply)
        assert reply.status == status, (path,reply.status,doc)
        return doc

def sql(statement, expected_error=None):
    r=subprocess.run(["psql","-XqAt","-v","ON_ERROR_STOP=1","-h",dsn.hostname,"-p",str(dsn.port),
                      "-d","planqa","-U",dsn.username], input=statement, text=True, capture_output=True)
    if expected_error:
        assert r.returncode and expected_error in r.stderr, r.stderr
    else:
        assert r.returncode==0,r.stderr
    return r.stdout.strip()

historical=api("registers/wo-routes?wo=WO-DEMO-E2E")
model=api("engineering/meter-specification?work_order=WO-DEMO-E2E")["id"]
process=int(api("registers/processes?q=PRC-09")["items"][0]["id"])
profile=api("engineering/station-options")["profiles"][0]
orders=[0,2,4,6,8,10,12,14,16,18,20,22,24,26,28,32,34,36,37,38,40,42,44,46,50]
# Structural reference from Parameter List in display order. All identifiers and payloads below are synthetic.
display_rows=[
    (0,"Run","2500"), (10,"Check","2500"), (12,"Check","2500"), (14,"Write","2500"),
    (16,"Write","2500"), (18,"Run","2500"), (2,"Run","9999"), (20,"Run","2500"),
    (22,"Check","2500"), (24,"Write","2500"), (26,"Check","2500"), (28,"Write","2500"),
    (32,"Write","2500"), (34,"Write","2500"), (36,"Write","2500"), (37,"Check","5000"),
    (38,"Write","2500"), (4,"Run","2500"), (40,"Write","2500"), (42,"Write","2500"),
    (44,"Check","2500"), (46,"Check","2500"), (50,"Write","2500"), (6,"Run","2500"), (8,"Write","2500"),
]
commands=[]
for i,(order,mode,wait) in enumerate(display_rows):
    data="" if mode=="Run" else f"{order:05d}"
    commands.append({"id":str(90000+i),"values":{"CMDGROUP":"0","Execution Order":str(order),
        "Wait Time":wait,"Serial number":f"QA-{i:03d}","Command ID":"QA-DUP" if order in (22,46) else f"QA-{order}",
        "Execution Way":mode,"Write Data":data,"Data Length":str(len(data))}})
by_order={int(row["values"]["Execution Order"]):row for row in commands}
plan={"id":"source-22601-fixture","name":"Synthetic FCT","english":"Synthetic FCT","protocol":"370001",
      "commands":commands,"points":[],"frames":[]}
edit="engineering/routes/edit"
for control in (1,2):
    wo="QA-FP-"+str(control)
    route=api("engineering/routes/draft",{"model_id":model,"code":wo})["id"]
    def detail(origin=writer):
        return api("engineering/routes/"+str(route),origin=origin)
    api(edit,{"route":route,"version":0,"action":"add","process":process})
    step=detail()["steps"][0]["id"]
    def command(action,version,**args):
        return dict(route=route,step=step,version=version,action=action,**args)
    api(edit,command("configure",1,recipe=None,control=control,required=True,position=1,procedure="QA",software="inert"))
    api(edit,command("bind",2,station=profile["station_id"],profile=profile["id"]))
    save=command("function_plan",3,plan=plan)
    for invalid_type in ("IEC", "370012", "COMPLETED", 370001, None):
        assert api(edit,dict(save,plan=dict(plan,protocol=invalid_type)),422)["error"]=="INVALID_FUNCTION_PLAN"
    assert sql("select count(*) from engineering.route_versions where code='"+wo+"' and id="+str(route))=="1"
    api(edit,save,403,reader)
    for patch in [{"Execution Way":"Chek"},{"protocol":"370018"}]:
        bad=json.loads(json.dumps(save))
        bad["plan"]["commands"][1]["values"].update(patch)
        assert api(edit,bad,422)["error"]=="INVALID_FUNCTION_PLAN"
    bad=json.loads(json.dumps(save))
    bad["plan"]["commands"][1]["values"]["Write Data"]=10
    assert api(edit,bad,422)["error"]=="INVALID_FUNCTION_PLAN"
    key=str(uuid4())
    receipt=api(edit,save,key=key)
    assert api(edit,save,key=key)==receipt
    assert api(edit,save,409)["error"]=="ROUTE_VERSION_CONFLICT"
    recipe=detail(reader)["steps"][0]["recipe"]
    assert recipe["parameters"]["function_plan"]==plan and recipe["legacy_provenance"]["source_item_count"]==0
    assert recipe["legacy_provenance"]["source_structure"]=="command_only"
    assert len(recipe["items"])==1 and not recipe["items"][0]["required"]
    assert recipe["items"][0]["expected"]["origin"]=="MES"
    assert [c["request_template"]["source_order"] for c in recipe["commands"]]==orders
    for pos,(order,c) in enumerate(zip(orders,recipe["commands"]),1):
        row=by_order[order]
        v=row["values"]
        t=c["request_template"]
        assert (c["position"],c["command_code"],t["row_id"],t["serial_number"])==(pos,v["Command ID"],row["id"],v["Serial number"])
        assert (t["execution_way"],t["write_data"],t["data_length"])==(v["Execution Way"],v["Write Data"],v["Data Length"])
        assert (t["wait_time"],t["wait_time_unit"],c["delay_ms"],c["test_item_id"])==(v["Wait Time"],None,0,None)
    if control==1:
        # P2 regression: a rename-only revision must inherit runtime execution
        # metadata by row identity and content, while a new row starts clean.
        inherit_route=api("engineering/routes/draft",{"model_id":model,"code":"QA-FP-INHERIT"})["id"]
        def inherit_detail(origin=writer):
            return api("engineering/routes/"+str(inherit_route),origin=origin)
        api(edit,{"route":inherit_route,"version":0,"action":"add","process":process})
        inherit_step=inherit_detail()["steps"][0]["id"]
        api(edit,{"route":inherit_route,"step":inherit_step,"version":1,"action":"configure","recipe":None,"control":1,"required":True,"position":1,"procedure":"QA","software":"inert"})
        api(edit,{"route":inherit_route,"step":inherit_step,"version":2,"action":"bind","station":profile["station_id"],"profile":profile["id"]})
        def inherit_row(row_id, order):
            return {"id":row_id,"values":{"CMDGROUP":"0","Execution Order":str(order),"Wait Time":"0025",
                "Command ID":"QA-DUP","Command title":"Repeated command","Execution Way":"Check","Write Data":"00002"}}
        inherit_plan={"id":"inherit-plan","name":"Inherited Plan","english":"Inherited Plan","protocol":"370001",
                      "commands":[inherit_row("00002",0),inherit_row("00003",1)],"points":[],"frames":[]}
        api(edit,{"route":inherit_route,"step":inherit_step,"version":3,"action":"function_plan","plan":inherit_plan})
        inherit_before=inherit_detail()
        old_recipe_id=inherit_before["steps"][0]["recipe"]["id"]
        sql("""update engineering.recipe_commands set delay_ms=12,timeout_ms=9000,retry_count=2,port_role='qa-review',
          request_template=request_template||'{"synthetic_extension":"00042"}'::jsonb,
          response_schema='{"synthetic_expected":"00042"}'::jsonb
          where recipe_version_id=%d and request_template->>'row_id'='00002'"""%old_recipe_id)
        rename_plan=json.loads(json.dumps(inherit_plan));rename_plan["name"]="Renamed only";rename_plan["english"]="Renamed only EN"
        api(edit,{"route":inherit_route,"step":inherit_step,"version":4,"action":"function_plan","plan":rename_plan})
        renamed=inherit_detail()["steps"][0]["recipe"]
        renamed_by_row={c["request_template"]["row_id"]:c for c in renamed["commands"]}
        preserved=renamed_by_row["00002"]
        assert (preserved["delay_ms"],preserved["timeout_ms"],preserved["retry_count"],preserved["request_template"]["port_role"],preserved["request_template"]["synthetic_extension"],preserved["response_schema"])==(12,9000,2,"qa-review","00042",{"synthetic_expected":"00042"})
        assert (preserved["request_template"]["source_id"],preserved["request_template"]["wait_time"])==("00002","0025")
        fresh=renamed_by_row["00003"]
        assert (fresh["delay_ms"],fresh["timeout_ms"],fresh["retry_count"],fresh["request_template"].get("port_role"),fresh["response_schema"])==(0,5000,0,None,{})
        assert sql("select count(*) from engineering.recipe_versions where id=%d"%old_recipe_id)=="1"
        new_row_plan=json.loads(json.dumps(rename_plan));new_row_plan["commands"].append(inherit_row("00004",2))
        api(edit,{"route":inherit_route,"step":inherit_step,"version":5,"action":"function_plan","plan":new_row_plan})
        revised=inherit_detail()["steps"][0]["recipe"];revised_by_row={c["request_template"]["row_id"]:c for c in revised["commands"]}
        assert revised_by_row["00002"]["delay_ms"]==12 and revised_by_row["00002"]["timeout_ms"]==9000
        assert (revised_by_row["00004"]["delay_ms"],revised_by_row["00004"]["timeout_ms"],revised_by_row["00004"]["retry_count"],revised_by_row["00004"]["response_schema"])==(0,5000,0,{})
        print(json.dumps({"event":"function_plan_execution_inheritance","route":inherit_route,"source_row":"00002","wait_time":"0025","preserved":True,"new_row_clean":True,"old_recipe":old_recipe_id}))
    # A second save revises all three editor grids without deleting the old recipe.
    trial=dict(plan,name="Edit",english="Q"*198+"\U0001F4A1",
               points=[{"id":"point-1","values":{"Group Index":"5","Phase Sequence":"0","IsWork":"1"}}],
               frames=[{"id":"frame-1","values":{"Sequence number":"0"*30,"Frame":"F"*120,"Data":"0"*120}}],
               commands=plan["commands"][:-1])
    trial=json.loads(json.dumps(trial))
    trial["protocol"]="370043"   # Catalog membership permits authoring independently of replay support.
    trial["commands"]=[]
    for group,index,row_id in [(1,1,"4"),(0,50,"10"),(0,50,"2")]:
        trial["commands"].append({"id":row_id,"values":{"CMDGROUP":str(group),
            "Execution Order":str(index),"Wait Time":"0025","Execution Way":"Read","Command ID":"QA-DUP"}})
    for value in (None, "\t", "Q"*199+"\U0001F4A1"):
        assert api(edit,command("function_plan",4,plan=dict(trial,english=value)),422)["error"]=="INVALID_FUNCTION_PLAN"
    for grid,field,invalid in [
        ("points","Phase Sequence","Positive"), ("points","IsWork","enabled"),
        ("frames","Sequence number","1"*31), ("frames","Frame","F"*121), ("frames","Data","0"*121)
    ]:
        for value in (None,invalid):
            bad=json.loads(json.dumps(trial))
            if value is None:
                del bad[grid][0]["values"][field]
            else:
                bad[grid][0]["values"][field]=value
            assert api(edit,command("function_plan",4,plan=bad),422)["error"]=="INVALID_FUNCTION_PLAN"
    assert detail(reader)["edit_version"]==4 and detail(reader)["steps"][0]["recipe"]["id"]==recipe["id"]
    api(edit,command("function_plan",4,plan=trial))
    copy_source=detail(reader)["steps"][0]["recipe"]["parameters"]["function_plan"]
    assert copy_source==trial
    api(edit,command("function_plan",5,plan=plan))
    api(edit,command("release",6))
    frozen=detail(reader)
    assert frozen["steps"][0]["recipe"]["parameters"]["function_plan"]==plan
    api(edit,command("function_plan",6,plan=trial),409)
    api("planning/work-orders",{"order_no":wo,"model_revision_id":model,"route_version_id":route,
                               "identity_series":"DEMO-E2E","quantity":1})
    if control==1:
        wo_rows=api("registers/wo-routes?wo="+wo)
        successor=api("engineering/routes/draft",{"model_id":model,"base":route})["id"]
        fork=api("engineering/routes/"+str(successor))
        target=fork
        saved=target["steps"][0]["recipe"]["parameters"]["function_plan"]
        assert saved==plan
        # Copy from a fresh read of a persisted source into another server draft.
        source_grids={key:copy_source[key] for key in ("commands","points","frames")}
        copied=dict(saved,**source_grids)
        copy_request=dict(action="function_plan",route=successor,step=target["steps"][0]["id"],
                          version=target["edit_version"],plan=copied)
        api(edit,copy_request,403,reader)
        receipt=api(edit,copy_request)
        assert api(edit,copy_request,409)["error"]=="ROUTE_VERSION_CONFLICT"
        copied_recipe=api("engineering/routes/"+str(successor),origin=reader)["steps"][0]["recipe"]
        assert copied_recipe["parameters"]["function_plan"]==copied
        assert [(c["request_template"]["cmdgroup"],c["request_template"]["source_order"],
                 c["request_template"]["row_id"],c["position"]) for c in copied_recipe["commands"]]==[
                     (0,50,"2",1),(0,50,"10",2),(1,1,"4",3)]
        api(edit,dict(action="release",route=successor,version=receipt["edit_version"]))
        read_wo="QA-FP-READ"
        api("planning/work-orders",{"order_no":read_wo,"model_revision_id":model,"route_version_id":successor,
                                   "identity_series":"DEMO-E2E","quantity":1})
        def read_replay(adapter, second_observation):
            settings={"adapter":adapter,"responses":{k:{"ok":True,"observed":"00042"} for k in ("2","10","4")}}
            settings["responses"]["10"]["observed"]=second_observation
            out=subprocess.run([core,"simulate-plan",read_wo,str(copy_request["step"])],input=json.dumps(settings),
                               text=True,capture_output=True,check=True)
            return json.loads(out.stdout)["simulation"]
        unsupported=read_replay("fixture-iec-v1","00042")
        assert unsupported["status"]=="INVALID_EXECUTION_WAY" and not unsupported["events"]
        success=read_replay("fixture-iec-read-v1","00042")
        assert success["status"]=="COMPLETED"
        assert [(e["row_id"],e["mode"],e["observed"]) for e in success["events"]]==[
            (i,"Read","00042") for i in ("2","10","4")]
        missing=read_replay("fixture-iec-read-v1",None)
        empty=read_replay("fixture-iec-read-v1","")
        for observed, result in [(None,missing),("",empty)]:
            assert result["status"]=="FAILED", result
            assert [(e["row_id"],e["ok"],e["observed"]) for e in result["events"]]==[
                ("2",True,"00042"),("10",False,observed)]
        print(json.dumps({"wo":read_wo,"copied_grids":list(source_grids),"unsupported":unsupported,
                          "read":success,"missing_observation":missing,"empty_observation":empty}))
        assert api("registers/wo-routes?wo="+wo,origin=reader)==wo_rows
    assert frozen==detail(reader)
    fixture={"adapter":"fixture-iec-v1","responses":{c["id"]:{"ok":True,"observed":c["values"]["Write Data"]} for c in commands}}
    def replay(settings):
        out=subprocess.run([core,"simulate-plan",wo,str(step)],input=json.dumps(settings),text=True,
                           check=True,capture_output=True)
        return json.loads(out.stdout)["simulation"]
    result=replay(fixture)
    assert result["status"]==("COMPLETED" if control==1 else "DIRECT_ENTRY_AUTH_REQUIRED")
    assert len(result["events"])==(25 if control==1 else 0)
    extra_events={}
    if control==1:
        for pos,(order,event) in enumerate(zip(orders,result["events"]),1):
            row=by_order[order]
            v=row["values"]
            assert (event["position"],event["source_order"],event["cmdgroup"])==(pos,order,0)
            assert (event["row_id"],event["serial_number"],event["command_code"])==(row["id"],v["Serial number"],v["Command ID"])
            assert (event["mode"],event["wait_time"],event["wait_time_unit"],event["ok"])==(v["Execution Way"],v["Wait Time"],None,True)
        assert [e["source_order"] for e in result["events"] if e["command_code"]=="QA-DUP"]==[22,46]
        stopped=replay(dict(fixture,stop_before=by_order[4]["id"]))
        assert stopped["status"]=="STOPPED" and len(stopped["events"])==2
        fixture["responses"][by_order[22]["id"]]["observed"]="22"
        failed=replay(fixture)
        assert failed["status"]=="FAILED" and [e["source_order"] for e in failed["events"]]==orders[:12]
        assert failed["events"][-1]["row_id"]==by_order[22]["id"] and not failed["events"][-1]["ok"]
        extra_events={"stop":stopped,"failed_check":failed}
    sql("update planning.production_orders set status='Released' where order_no='"+wo+"'")
    admission=sql("""select to_jsonb(z) from planning.production_orders o join production.units u on u.order_id=o.id
        join mes.agent_assignments a on a.station_id=%d and a.valid_until is null
        cross join lateral mes.admit_run(u.primary_barcode,%d,a.station_id,a.agent_id,a.id,
            (select id from mes.users where login_name='demo-ppic'),null,null,900,null,'{"fixture":true}') z
        where o.order_no='%s'"""%(profile["station_id"],step,wo))
    admitted=json.loads(admission)
    if control==1:
        assert admitted["admitted"]
        sql("select mes.complete_run('%s','PASS',sha256('QA'))"%admitted["run_id"],"RECIPE_HAS_NO_REQUIRED_ITEMS")
        assert sql("select count(*) from production.process_runs where id='%s' and acceptance_state='Accepted'"%admitted["run_id"])=="0"
    else:
        assert not admitted["admitted"] and admitted["run_id"] is None and admitted["reason_code"]=="DIRECT_ENTRY_AUTH_REQUIRED"
    print(json.dumps({"wo":wo,"route":route,"step":step,"recipe":frozen["steps"][0]["recipe"]["id"],
                      "simulation":result,"accepted_pass":False,"admission":admitted,**extra_events}))
assert api("registers/wo-routes?wo=WO-DEMO-E2E")==historical
