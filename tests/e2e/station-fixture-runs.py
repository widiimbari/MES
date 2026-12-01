"""Reproduce from mes-engine through loopback mes-core and a freshly restored private PG18 cluster."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
from urllib.request import Request, urlopen
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def call(args, env, input_text=None, expect=True):
    reply = subprocess.run(list(map(str, args)), input=input_text, env=env, encoding="utf-8",
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=FLAGS, timeout=120)
    if expect and reply.returncode:
        raise RuntimeError(reply.stderr or reply.stdout)
    return reply


def ready(url):
    for _ in range(200):
        try:
            with urlopen(url, timeout=1):
                return
        except OSError:
            time.sleep(.05)
    raise RuntimeError("Private service not ready: " + url)


def service(stack, exe, args, env, log):
    p = subprocess.Popen([str(exe), *args], env=env, stdout=log, stderr=log, creationflags=FLAGS)
    def stop():
        if p.poll() is None:
            p.terminate()
        p.wait(timeout=10)
    stack.callback(stop)


def exercise(args, work, stack):
    pg = args.postgres_bin.resolve()
    exe = args.bin_dir.resolve()
    pg_port = port()
    env = dict(os.environ, PGHOST="127.0.0.1", PGPORT=str(pg_port), PGDATABASE="funcaudit", PGUSER="mesqa",
               MES_CORE_DATABASE_URL=f"postgres://mesqa@127.0.0.1:{pg_port}/funcaudit", MES_LOCAL_ACTOR="demo-ppic")
    cluster = work / "pgdata"
    log = stack.enter_context((work / "services.log").open("wb"))
    call([pg/"initdb", "-A", "trust", "-U", "mesqa", "--locale=C", "--encoding=UTF8", "-D", cluster], env)
    subprocess.run([str(pg/"pg_ctl"), "-D", str(cluster), "-l", str(work/"postgres.log"), "-o", f"-h 127.0.0.1 -p {pg_port}", "-w", "start"],
                   stdin=subprocess.DEVNULL, stdout=log, stderr=log, check=True, env=env, creationflags=FLAGS, timeout=30)
    stack.callback(call, [pg/"pg_ctl", "-D", cluster, "-w", "-m", "fast", "stop"], env)
    call([pg/"createdb", "funcaudit"], env)
    psql = [pg/"psql", "-XqAt", "-v", "ON_ERROR_STOP=1"]
    def sql(query):
        return call(psql, env, query).stdout.strip()
    call([*psql, "-f", ROOT/"dist/database/mes-demo.sql"], env)
    call([exe/"mes-core", "migrate"], env)
    old = sql("SELECT engineering.route_detail(route_version_id) FROM planning.production_orders WHERE order_no='WO-DEMO-E2E'")
    for path in ["function-plan-calibration.sql", "station-fixture-runs.sql"]:
        call([*psql, "-1", "-f", ROOT/"tests/fixtures"/path], env)
    data = json.loads(sql("""SELECT jsonb_agg(to_jsonb(t) ORDER BY wo,barcode,position) FROM (
        SELECT o.order_no wo,u.primary_barcode barcode,s.position,s.id step,b.station_id station,a.code agent,s.recipe_version_id recipe
        FROM planning.production_orders o JOIN production.units u ON u.order_id=o.id
        JOIN engineering.route_steps s ON s.route_version_id=o.route_version_id JOIN engineering.step_station_bindings b ON b.route_step_id=s.id
        JOIN mes.station_agents a ON a.station_id=b.station_id WHERE o.order_no LIKE 'QA-ST-%') t"""))
    services = {}
    for agent in sorted({d["agent"] for d in data if d["position"]<3}):
        env_station = dict(env, MES_CORE_PORT=str(port()), MES_FIXTURE_AGENT=agent)
        service(stack, exe/"mes-core", ["serve"], env_station, log)
        ready("http://127.0.0.1:"+env_station["MES_CORE_PORT"]+"/api/v1/processes")
        services[agent] = env_station

    def row(variant, unit, position):
        return [d for d in data if d["wo"]=="QA-ST-"+variant and d["position"]==position][unit-1]
    def scan(d, key=None, refused=None):
        r = call([exe/"mes-engine", "fixture-scan", d["barcode"], key or uuid4()],
                 services[d["agent"]], expect=False)
        v = json.loads(r.stdout)
        if refused:
            assert r.returncode and refused in v["message"], v
        else:
            assert not r.returncode and v["wo"]==d["wo"] and v["recipe"]==d["recipe"], v
        return v
    def read(d, result):
        station = services[d["agent"]]
        evidence = json.loads(call([exe/"mes-engine", "fixture-result", result["run"]], station).stdout)
        url = f"http://127.0.0.1:{station['MES_CORE_PORT']}/api/v1/engineering/routes/{result['route']}"
        with urlopen(url, timeout=5) as response:
            route = json.load(response)
        step = next(s for s in route["steps"] if s["id"] == d["step"])
        recipe = step["recipe"]
        pin = recipe["parameters"]["execution_profile"]
        context = evidence["context"]
        assert context["recipe"] == recipe["id"] == result["recipe"]
        assert context["recipe_revision"] == recipe["revision"]
        assert context["route"] == route["id"] and context["step"] == step["id"]
        assert context["profile"] == pin["profile_id"]
        for field in ("executor", "executor_version", "profile_revision", "driver_id", "driver_version", "adapter"):
            assert context.get(field) == pin[field], (field, context.get(field), pin[field])
        return evidence
    def eligible(variant, unit, position):
        d = row(variant, unit, position)
        return sql("SELECT eligible FROM mes.check_eligibility('%s',%d,%d)"%(d["barcode"],d["step"],d["station"]))=="t"
    def count(d):
        return sql("SELECT count(*) FROM production.process_runs r JOIN production.units u ON r.unit_id=u.id "
                   "WHERE u.primary_barcode='%s' AND r.route_step_id=%d"%(d["barcode"],d["step"]))
    results=[]
    def record(case, **values):
        results.append(dict(case=case, **values))
        print(json.dumps(results[-1], ensure_ascii=False), flush=True)

    for variant, code in [("CONTROL2","DIRECT_ENTRY_AUTH_REQUIRED"),("CONTROL3","UNSUPPORTED_FLOW_CONTROL"),
                          ("CONTROL4","UNSUPPORTED_FLOW_CONTROL"),("BADPROTO","UNSUPPORTED_PROTOCOL"),
                           ("BADPIN","STATION_CONFIGURATION_MISMATCH")]:
        d = row(variant,1,1)
        refusal = scan(d,refused=code)
        assert count(d)=="0" and not eligible(variant,1,2)
        if variant in ('CONTROL3','CONTROL4'):
            assert not eligible(variant,1,1)
        record(variant, reason=refusal["message"], runs=0, dispatches=0)

    first=row("EVAL",1,1)
    key=str(uuid4())
    assert not eligible("EVAL",1,2)
    scan(row("EVAL",1,2),refused="PRIOR_REQUIRED_STEP_MISSING")
    with ThreadPoolExecutor(max_workers=3) as workers:
        answers=list(workers.map(lambda k: scan(first,k),[key,key,str(uuid4())]))
    assert answers[0]==answers[1]==answers[2]==scan(first,key) and count(first)=="1"
    receipt=answers[0]
    evidence=read(first,receipt)
    assert receipt["outcome"]=="PASS" and evidence["items"]==[] and eligible("EVAL",1,2)
    assert sql("SELECT count(*) FROM engineering.test_items WHERE recipe_version_id=%d"%first["recipe"])=="0"
    commands=evidence["commands"]
    expected=[0,2,4,6,8,10,12,14,16,18,20,22,24,26,28,32,34,36,37,38,40,42,44,46,50]
    assert [c["source"]["source_order"] for c in commands]==expected
    assert [c["position"] for c in commands]==list(range(1,26))
    assert all(c["recipe"]==first["recipe"] and c["passed"] and c["source"]["wait_time"]=="0025" for c in commands)
    assert len({c["command_id"] for c in commands})==len({c["source"]["row_id"] for c in commands})==25
    assert [c["source"]["source_order"] for c in commands if c["code"]=="QA-DUP"]==[22,46]
    assert [sum(c["source"]["execution_way"]==m for c in commands) for m in ["Run","Check","Write"]]==[6,7,12]
    record("FCT",receipt=receipt,context=evidence["context"],commands=commands,retry_receipts_equal=True,next_eligible=True)

    for unit,outcome,reason in [(2,"TEST_NG","COMMAND_FAILED"),(3,"FAULT_ERROR","MISSING_FIXTURE_RESPONSE")]:
        d=row("EVAL",unit,1)
        ans=scan(d)
        items=read(d,ans)["commands"]
        assert (ans["commands"],ans["outcome"],ans["reason"])==(12,outcome,reason),ans
        assert not items[-1]["passed"] and items[-1]["response"]==({"ok":True,"observed":"42"} if unit==2 else None)
        assert not eligible("EVAL",unit,2)
        record(reason,receipt=ans,last=items[-1],next_eligible=False)
    for variant in ["NOEVAL","NOCHECK"]:
        d=row(variant,1,1)
        ans=scan(d,refused="COMMAND_PASS_EVIDENCE_REQUIRED")
        assert count(d)=="0" and not eligible(variant,1,2)
        record(variant,reason=ans['message'],runs=0,dispatches=0,next_eligible=False)
    call([*psql,"-f",ROOT/"tests/database/station-fixture-evidence.sql"],env)
    record("domain",other_run_ignored=True,wrong_revision_rejected=True,out_of_order_rejected=True,partial_pass_rejected=True)
    for unit in [4,5,6]:
        assert scan(row("EVAL",unit,1))["outcome"]=="PASS"
    cal=row("EVAL",1,2)
    sql("UPDATE mes.station_agents SET local_bindings=jsonb_set(local_bindings,'{fixture_station,capability}','\"COMMS_ONLY\"') WHERE station_id=%d"%cal["station"])
    refusal=scan(cal,refused="BENCH_CAPABILITY_REQUIRED")
    assert count(cal)=="0"
    record("bench",reason=refusal["message"],runs=0,dispatches=0)
    sql("UPDATE mes.station_agents SET local_bindings=jsonb_set(local_bindings,'{fixture_station,capability}','\"REFERENCE_ERROR\"') WHERE station_id=%d"%cal["station"])
    for unit,value,outcome in [(1,.25,"PASS"),(4,1.25,"TEST_NG"),(5,None,"TEST_NG")]:
        d=row("EVAL",unit,2)
        ans=scan(d)
        ev=read(d,ans)
        assert ans["outcome"]==outcome and ev["context"]["bench"]=="REFERENCE_ERROR" and ans["adapter"]=="fixture-dlms-e-encrypted-v1"
        assert eligible("EVAL",unit,3)==(outcome=="PASS")
        items=ev["items"]
        if value is None:
            assert len(items)==1 and items[0]["outcome"]=="TEST_NG" and ans["commands"]==2 and not any(c["item"] for c in ev["commands"])
        else:
            assert len(items)==2 and ans["commands"]==3 and items[1]["parent_result"]==items[0]["result"]
            assert ev["commands"][-1]["item"]==items[1]["item"] and ev["commands"][-1]["time"]>=items[1]["time"]
            assert items[1]["samples"]==[{"point":"QA-ERR","sample":1,"value":value}]
        record("calibration",receipt=ans,evidence=ev,next_eligible=(outcome=="PASS"))
    from engineering_station_lists import exercise as verify_lists
    reader=dict(env, MES_LOCAL_ACTOR='', MES_CORE_PORT=str(port()))
    service(stack,exe/'mes-core',['serve'],reader,log)
    ready('http://127.0.0.1:'+reader['MES_CORE_PORT']+'/api/v1/processes')
    services['reader']=reader
    verify_lists(sql, services, record)
    assert old==sql("SELECT engineering.route_detail(route_version_id) FROM planning.production_orders WHERE order_no='WO-DEMO-E2E'")

    # Smoke test the original station interface and the separate SQLite demo.
    demo = dict(env, MES_DATA_DIR=str(work/"demo"), MES_PORT=str(port()), MES_MANAGED_API="1")
    for k in ("MES_CORE_DATABASE_URL","MES_WEB_TRACE_DATABASE_URL","MES_DEMO_DATABASE_URL","MES_LOCAL_ACTOR"):
        demo.pop(k,None)
    service(stack,exe/"mes-api",[],demo,log)
    base="http://127.0.0.1:"+demo["MES_PORT"]+"/api/v1"
    ready(base+"/health")
    for actual,outcome in [("ON","PASS"),("OFF","TEST_NG")]:
        barcode="QA-DEMO-"+actual
        req=Request(base+"/units",json.dumps(dict(wo="QA-DEMO",model="Fixture",profile="NON_STS",barcode=barcode)).encode(),
                    {"Content-Type":"application/json"})
        with urlopen(req,timeout=5) as res: assert res.status in (200,201)
        v=json.loads(call([exe/"mes-engine","scan",barcode,actual],demo).stdout)
        assert v["state"]=="ACK" and v["outcome"]==outcome,v
        record("demo-"+actual,outcome=outcome)
    call([pg/"createdb", "station_schema_regression"], env)
    regenv=dict(env, PGDATABASE="station_schema_regression",
                MES_CORE_DATABASE_URL=f"postgres://mesqa@127.0.0.1:{pg_port}/station_schema_regression")
    call([exe/"mes-core","migrate"],regenv)
    summary=call([*psql,"-f",ROOT/"tests/database/schema-regression.sql"],regenv).stdout
    checks=json.loads(next(line for line in reversed(summary.splitlines()) if '"passed_assertions"' in line))
    assert checks["all_passed"] and checks["passed_assertions"]>0
    record("existing-domain-regression",**checks)
    return results


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--bin-dir",required=True,type=Path)
    parser.add_argument("--postgres-bin",required=True,type=Path)
    args=parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="mes-inert-station-") as folder, ExitStack() as stack:
        exercise(args,Path(folder),stack)
