"""Desktop/simulator replay audit on a private fixture, never MES-web acceptance.

Use this file only to inspect the consumer boundary after web contract checks;
adapter events and replay status are explicitly out of scope for MES web.
"""
import json
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

core, psql = map(Path, sys.argv[1:])
dsn = urlparse(os.environ["MES_CORE_DATABASE_URL"])
assert dsn.hostname == "127.0.0.1" and dsn.path == "/planqa" and dsn.port not in (None,5432,47131,47140)
def query(sql):
    args=[str(psql),"-h",dsn.hostname,"-p",str(dsn.port),"-d",dsn.path[1:],"-U",dsn.username,"-XqAt","-v","ON_ERROR_STOP=1"]
    return subprocess.run(args,input=sql,text=True,capture_output=True,check=True).stdout.strip()

def replay(wo,step,fixture):
    run=subprocess.run([str(core),"simulate-plan",wo,str(step)],text=True,
        input=json.dumps(fixture),capture_output=True,check=True)
    return json.loads(run.stdout)["simulation"]

# Synthetic rows are deliberately inserted in reverse position order.
seed="""
DO $$
DECLARE src engineering.route_versions%ROWTYPE; dest int; proc bigint; rec int; original int; actor uuid;
    mode text; rule text; sequence int[]; n int; src_row int; cmd text; test_name text; idx int;
BEGIN
 SELECT id INTO STRICT actor FROM mes.users WHERE login_name='demo-ppic';
 SELECT s.recipe_version_id INTO STRICT original FROM engineering.route_steps s
 JOIN engineering.route_versions v ON v.id=s.route_version_id WHERE v.code='DEMO-E2E' AND v.revision=1 AND s.recipe_version_id IS NOT NULL ORDER BY s.position LIMIT 1;
 FOR idx IN 1..5 LOOP
    test_name:='QA-PREVIEW-'||idx;
    SELECT * INTO STRICT src FROM engineering.route_versions WHERE code='DEMO-E2E' AND status='Released' ORDER BY revision DESC LIMIT 1;
    dest:=(engineering.route_draft(jsonb_build_object('model_id',src.model_revision_id,'base',src.id))->>'id')::int;
    SELECT id INTO STRICT proc FROM engineering.route_steps WHERE route_version_id=dest AND recipe_version_id IS NOT NULL ORDER BY position LIMIT 1;
    rec:=engineering.copy_recipe(original);
    rule:=CASE idx WHEN 2 THEN '370018' WHEN 3 THEN '370006' ELSE '370001' END;
    UPDATE engineering.recipe_versions SET parameters=parameters||jsonb_build_object('rule_type',rule) WHERE id=rec;
    sequence:=CASE WHEN idx=2 THEN ARRAY[3,5,10] ELSE ARRAY[0,2,4,6,8,10,12,14,16,18,20,22,24,26,28,32,34,36,37,38,40,42,44,46,50] END;
    FOR n IN REVERSE cardinality(sequence)..1 LOOP
        src_row:=sequence[n];
        mode:=CASE WHEN idx=4 AND n=2 THEN 'Chek' WHEN n%3=0 THEN 'Check' WHEN n%3=1 THEN 'Run' ELSE 'Write' END;
        cmd:=CASE WHEN src_row IN (22,46) THEN 'QA-DUP' ELSE 'QA-'||src_row END;
        INSERT INTO engineering.recipe_commands(recipe_version_id,position,command_code,request_template)
        VALUES(rec,n,cmd,jsonb_build_object('protocol',CASE WHEN idx=5 AND n=2 THEN '370018' ELSE rule END,
            'execution_way',mode,'source_order',src_row,'cmdgroup',0,'row_id','row-'||n,'serial_number','source-'||n,
            'write_data','00042','wait_time',2500,'wait_time_unit',null));
    END LOOP;
    UPDATE engineering.route_steps SET recipe_version_id=rec WHERE id=proc;
    PERFORM engineering.edit_route(jsonb_build_object('route',dest,'version',0,'action','release'));
    PERFORM planning.create_work_order(jsonb_build_object('order_no',test_name,'quantity',1,'identity_series','DEMO-E2E',
        'model_revision_id',src.model_revision_id,'route_version_id',dest),gen_random_uuid(),actor);
 END LOOP;
END $$;"""
query(seed)
for idx in range(1,6):
    wo="QA-PREVIEW-"+str(idx)
    step=query("SELECT s.id FROM planning.production_orders o JOIN engineering.route_steps s ON s.route_version_id=o.route_version_id WHERE o.order_no='"+wo+"' AND s.recipe_version_id IS NOT NULL ORDER BY s.position LIMIT 1;")
    protocol="fixture-dlms-e-encrypted-v1" if idx==2 else "fixture-iec-v1"
    count=3 if idx==2 else 25
    fixture={"adapter":protocol,"responses":{f"row-{n}":{"ok":True,"observed":"00042"} for n in range(1,count+1)}}
    result=replay(wo,step,fixture)
    if idx in (1,2):
        events=result["events"]
        expected=[3,5,10] if idx==2 else [0,2,4,6,8,10,12,14,16,18,20,22,24,26,28,32,34,36,37,38,40,42,44,46,50]
        assert result["status"]=="COMPLETED" and [event["source_order"] for event in events]==expected
        assert [event["position"] for event in events]==list(range(1,count+1))
        assert all(e["adapter"]==protocol and e["wait_time_unit"] is None for e in events)
        if idx==1:
            assert [e["row_id"] for e in events if e["command_code"]=="QA-DUP"]==["row-12","row-24"]
            fixture["responses"]["row-12"]["observed"]="42"
            failed=replay(wo,step,fixture)
            assert failed["status"]=="FAILED" and len(failed["events"])==12
            stopped=replay(wo,step,dict(fixture,stop_before="row-3"))
            assert stopped["status"]=="STOPPED" and len(stopped["events"])==2
        mismatch=replay(wo,step,dict(fixture,adapter="wrong"))
        assert mismatch["status"]=="ADAPTER_MISMATCH" and not mismatch["events"]
    else:
        assert result["status"]==("INVALID_EXECUTION_WAY" if idx==4 else "UNSUPPORTED_PROTOCOL")
        assert not result["events"]
    print(json.dumps({"wo":wo,**result}))
