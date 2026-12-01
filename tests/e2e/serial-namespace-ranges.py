"""Regress the serial namespace upgrade with a demo dump, private PostgreSQL and loopback API."""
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
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)
CONFLICT = "SERIAL_NAMESPACE_RANGE_CONFLICT"


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def run(args, folder, stack):
    pg = args.postgres_bin.resolve()
    pg_port = port()
    env = dict(os.environ, PGHOST="127.0.0.1", PGUSER="mesqa", PGDATABASE="serialqa", PGPORT=str(pg_port),
               MES_LOCAL_ACTOR="demo-ppic", MES_CORE_DATABASE_URL=f"postgres://mesqa@127.0.0.1:{pg_port}/serialqa")
    def cmd(argv, inputs=None, check=True, extra=None):
        res = subprocess.run(list(map(str, argv)), input=inputs, capture_output=True, text=True,
                             encoding="utf8", env=dict(env, **(extra or {})), creationflags=FLAGS, timeout=90)
        if check and res.returncode:
            raise AssertionError(res.stderr or res.stdout)
        return res

    data = folder/"cluster"
    log = stack.enter_context((folder/"services.log").open("wb"))
    cmd([pg/"initdb", "-A", "trust", "-U", "mesqa", "--locale=C", "--encoding=UTF8", "-D", data])
    subprocess.run([str(pg/"pg_ctl"), "-D", str(data), "-l", str(folder/"pg.log"), "-o",
                    f"-h 127.0.0.1 -p {pg_port}", "-w", "start"], stdin=subprocess.DEVNULL,
                   stdout=log, stderr=log, env=env, creationflags=FLAGS, timeout=30, check=True)
    stack.callback(cmd, [pg/"pg_ctl", "-D", data, "-w", "-m", "fast", "stop"])
    cmd([pg/"createdb", "serialqa"])
    cli = [pg/"psql", "-XqAt", "-v", "ON_ERROR_STOP=1"]
    def sql(query):
        return cmd(cli, query).stdout.strip()
    def denied(query, error=CONFLICT):
        result = cmd(cli, query, check=False)
        assert result.returncode and error in result.stderr, (query, result.stderr)

    def process(exe):
        http_port = port()
        child = subprocess.Popen([str(exe), "serve"], stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                                 env=dict(env, MES_CORE_PORT=str(http_port)), creationflags=FLAGS)
        def stop():
            if child.poll() is None:
                child.terminate()
            child.wait(timeout=10)
        stack.callback(stop)
        url = f"http://127.0.0.1:{http_port}/api/v1/"
        for _ in range(150):
            if child.poll() is not None:
                raise AssertionError("Private API exited")
            try:
                with urlopen(url+"processes", timeout=1):
                    return url, stop
            except OSError:
                time.sleep(.08)
        raise AssertionError("Private API did not start")

    def api(path, body=None, key=None):
        req = Request(origin+path, data=None if body is None else json.dumps(body).encode(),
                      headers={"Content-Type":"application/json","Idempotency-Key":key or str(uuid4())})
        try:
            reply = urlopen(req, timeout=12)
        except HTTPError as exc:
            reply = exc
        with reply:
            return reply.status, json.load(reply)

    def report(case, **values):
        print(json.dumps(dict(case=case, **values)), flush=True)

    cmd([*cli, "-f", ROOT/"dist/database/mes-demo.sql"])
    if args.previous_core:
        cmd([args.previous_core, "migrate"])
    model = int(sql("SELECT model_revision_id FROM engineering.identity_series WHERE code='DEMO-3P'"))
    route = int(sql(f"INSERT INTO engineering.route_versions(model_revision_id,revision,code,content_sha256) "
                    f"VALUES({model},1,'QA-SERIAL-RANGE',sha256('route')) RETURNING id"))
    step = int(sql(f"INSERT INTO engineering.route_steps(route_version_id,process_id,position) "
                   f"SELECT {route},id,1 FROM engineering.process_definitions WHERE code='PRC-01' RETURNING id"))
    sql(f"INSERT INTO engineering.step_station_bindings SELECT {step},s.id,p.id,true "
        "FROM mes.stations s CROSS JOIN engineering.station_operation_profiles p "
        "WHERE s.active AND p.status='Released' ORDER BY s.id,p.id LIMIT 1")
    sql(f"UPDATE engineering.route_versions SET status='Released' WHERE id={route}")

    def profile(code,width,sts=False,draft=False):
        rule,family=("STS_BASE10_LUHN","STS") if sts else ("NUMERIC_RANGE","NON_STS")
        prof=int(sql("INSERT INTO engineering.serial_profiles(revision,base_width,code,family,algorithm,verification,evidence_ref,content_sha256) "
                     f"VALUES(1,{width},'{code}','{family}','{rule}','Verified','inert fixture',sha256('qa')) RETURNING id"))
        if not draft:
            sql(f"UPDATE engineering.serial_profiles SET status='Released' WHERE id={prof}")
        return prof

    def insert(ns, prof, lo, hi):
        return ("INSERT INTO production.serial_counters(profile_id,namespace,next_base,last_base) "
                f"VALUES({prof},'{ns}',{lo},{hi});")
    def series(name, ns):
        return dict(code=name,model_revision_id=model,serial_namespace=ns,barcode_prefix=name+"-",
                    digits=4,first_base="0001",last_base="0099")
    def order(name, code):
        return dict(order_no=name,model_revision_id=model,route_version_id=route,identity_series=code,quantity=1)
    def ledger():
        return sql("""SELECT jsonb_build_object('wo',(SELECT count(*) FROM planning.production_orders),
          'units',(SELECT count(*) FROM production.units),'allocations',(SELECT count(*) FROM production.serial_allocations),
          'reservations',(SELECT count(*) FROM production.serial_reservations),
          'series',(SELECT jsonb_object_agg(code,next_base) FROM engineering.identity_series),
          'cursors',(SELECT jsonb_object_agg(namespace,next_base) FROM production.serial_counters),
          'receipts',(SELECT count(*) FROM mes.command_receipts),'audit',(SELECT count(*) FROM mes.audit_events))""")

    ten=profile("QA-TEN",10)
    wo_path="planning/work-orders"
    series_path="engineering/identity-series"
    for ns in ["QA-OLD-A","QA-OLD-B"]:
        sql(insert(ns,ten,500,505))
        sql(f"INSERT INTO engineering.identity_series(code,model_revision_id,serial_namespace,barcode_prefix,digits,next_base,last_base) "
            f"VALUES('{ns}',{model},'{ns}','{ns}-',4,1,99)")
    issued=order("QA-LEGACY-WO","QA-OLD-A")
    key=str(uuid4())
    if args.previous_core:
        origin,stop=process(args.previous_core)
        status,saved=api(wo_path,issued,key)
        assert status==200, saved
        before=ledger()
        red=api(wo_path,order("QA-OLD-FAIL","QA-OLD-B"))
        assert red==(409,{"error":"Document or identifier already exists"}) and ledger()==before, red
        report("0028",first=status,duplicate=red)
        stop()
    else:
        sql(f"SELECT planning.create_work_order('{json.dumps(issued)}','{key}',(SELECT id FROM mes.users WHERE login_name='demo-ppic'))")
    before=ledger()
    # Compare the immutable business payload; later migrations may add nullable
    # editor metadata columns without changing the historical WO itself.
    history_query="""SELECT jsonb_build_object('id',id,'order_no',order_no,'status',status,
        'model_revision_id',model_revision_id,'route_version_id',route_version_id,
        'planned_qty',planned_qty,'material_qty',material_qty,'serial_profile_id',serial_profile_id,
        'identity_series_code',identity_series_code,'attributes',attributes,'expected_date',expected_date)
        FROM planning.production_orders WHERE order_no='QA-LEGACY-WO'"""
    history=sql(history_query)
    cmd([args.core, "migrate"])
    origin,_=process(args.core)
    assert ledger()==before and sql(history_query)==history
    if args.previous_core:
        assert api(wo_path,issued,key)==(200,saved)
    assert sql("SELECT first_base FROM production.serial_counters WHERE namespace='QA-OLD-A'")=="500"
    choices=api("engineering/serial-namespaces")[1]
    assert not {r["namespace"] for r in choices} & {"QA-OLD-A","QA-OLD-B"}
    assert api("registers/order-options?q=QA-OLD")[1]["total"]==0
    for ns in ["QA-OLD-A","QA-OLD-B"]:
        replay_key=str(uuid4())
        rejected=(409,{"error":CONFLICT})
        assert api(series_path,series(ns+"-EXTRA",ns),replay_key)==rejected
        assert api(series_path,series(ns+"-EXTRA",ns),replay_key)==rejected
        assert api(wo_path,order(ns+"-NEW",ns))==rejected
    assert ledger()==before
    report("legacy",status=409,error=CONFLICT,replay="same_409_no_receipt",first_base=500,counters_orders_receipts_unchanged=True,history_unchanged=True)

    nine=profile("QA-NINE",9)
    sql(insert("QA-SHARED",ten,700,709))
    denied(insert("QA-TOUCH",ten,709,711))
    alternate_ten=profile("QA-TEN-V2",10)
    denied(insert("QA-NEW-PROFILE",alternate_ten,705,711))
    sql(insert("QA-ADJACENT",ten,710,720))
    sql(insert("QA-SHORT",nine,700,709))
    # COPY and a multi-row import follow the same guard, atomically.
    denied(f"COPY production.serial_counters(profile_id,namespace,next_base,last_base) FROM STDIN;\n{ten}\tQA-COPY-FREE\t900\t902\n{ten}\tQA-COPY-BAD\t705\t706\n\\.\n")
    assert sql("SELECT count(*) FROM production.serial_counters WHERE namespace LIKE 'QA-COPY%'")=="0"
    denied("UPDATE production.serial_counters SET last_base=710 WHERE namespace='QA-SHARED'")
    draft=profile("QA-DRAFT-WIDTH",7,draft=True)
    sql(insert("QA-DRAFT",draft,700,710))
    denied(f"UPDATE engineering.serial_profiles SET base_width=10 WHERE id={draft}")
    assert sql(f"SELECT base_width FROM engineering.serial_profiles WHERE id={draft}")=="7"
    report("config",touch="rejected",adjacent="accepted",different_width="accepted",copy="rolled back",profile_edit="rejected")

    sts=profile("QA-STS",10,True)
    eleven=profile("QA-ELEVEN",11)
    sql(insert("QA-LUHN",sts,1234567890,1234567891))
    denied(insert("QA-PLAIN-COLLISION",eleven,12345678903,12345678903))
    sql(insert("QA-PLAIN-GAP",eleven,12345678904,12345678909))
    sql(insert("QA-PLAIN-MAX",eleven,99999999999,99999999999))
    range_shape=sql("SELECT upper(plain)::text,isempty(sts)::text FROM production.serial_output_ranges WHERE namespace='QA-PLAIN-MAX'")
    report("eleven_digit_boundary",range_shape=range_shape,last_base="99999999999",exclusive_upper="100000000000")
    assert range_shape == "100000000000|true"
    max_series=series("QA-ELEVEN-SERIES","QA-PLAIN-MAX")
    max_series.update(digits=11,first_base="99999999999",last_base="99999999999")
    assert api(series_path,max_series)[0]==200
    assert api(wo_path,order("QA-ELEVEN-WO","QA-ELEVEN-SERIES"))[0]==200
    assert sql("SELECT bound_serial FROM production.units u JOIN planning.production_orders o ON o.id=u.order_id WHERE o.order_no='QA-ELEVEN-WO'") == "99999999999"
    assert sql("""WITH outputs AS (
        SELECT b,b*10+mes.sts_digit(lpad(b::text,10,'0'))::int AS sn FROM generate_series(0,100) b)
        SELECT bool_and(production.first_sts_base(n)=(SELECT min(b) FROM outputs WHERE sn>=n))
        FROM generate_series(0,999) n""")=="t"
    report("checksum",occupied="12345678903",gap=["12345678904","12345678909"])
    # Hold the first uncommitted import and verify the second is actually waiting on it.
    def transaction(name, statement):
        return cmd(cli,statement,check=False,extra={"PGAPPNAME":name})
    def wait_for(test):
        for _ in range(150):
            if sql("SELECT EXISTS(SELECT FROM pg_stat_activity WHERE "+test+")")=="t":
                return
            time.sleep(.02)
        raise AssertionError(test)
    with ThreadPoolExecutor(2) as pool:
        a=pool.submit(transaction,"qa-serial-owner","BEGIN;"+insert("QA-RACE-A",ten,800,810)+"SELECT pg_sleep(4); COMMIT;")
        wait_for("application_name='qa-serial-owner' AND wait_event='PgSleep'")
        b=pool.submit(transaction,"qa-serial-contender",insert("QA-RACE-B",ten,808,812))
        wait_for("application_name='qa-serial-contender' AND cardinality(pg_blocking_pids(pid))>0")
        assert a.result().returncode==0
        loser=b.result()
        assert loser.returncode and CONFLICT in loser.stderr,loser.stderr
    assert sql("SELECT count(*) FROM production.serial_counters WHERE namespace LIKE 'QA-RACE-%'")=="1"
    report("parallel",observed_lock=True,committed=1,rejected=1,error=CONFLICT)

    # A fixed snapshot taken before the competing commit must also fail closed.
    with ThreadPoolExecutor(1) as pool:
        stale=pool.submit(transaction,"qa-stale",
                          "BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT count(*) FROM production.serial_counters;"
                          "SELECT pg_sleep(3);"+insert("QA-RR-LATE",ten,850,852)+"COMMIT;")
        wait_for("application_name='qa-stale' AND wait_event='PgSleep'")
        sql(insert("QA-RR-FIRST",ten,851,853))
        rejected=stale.result()
        assert rejected.returncode and "could not serialize" in rejected.stderr, rejected.stderr
    denied(insert("QA-RR-LATE",ten,850,852))
    report("repeatable_read",stale_rejected=True,fresh_retry=CONFLICT)

    for name in ["QA-SERIES-A","QA-SERIES-B"]:
        assert api(series_path,series(name,"QA-SHARED"))[0]==200
    jobs=[order("QA-WO-A","QA-SERIES-A"),order("QA-WO-B","QA-SERIES-B")]
    with ThreadPoolExecutor(2) as pool:
        results=list(pool.map(lambda body:api(wo_path,body),jobs))
    assert [r[0] for r in results]==[200,200],results
    serials=sql("SELECT bound_serial FROM production.units u JOIN planning.production_orders o ON o.id=u.order_id "
                "WHERE o.order_no IN ('QA-WO-A','QA-WO-B') ORDER BY bound_serial").splitlines()
    assert serials==["0000000700","0000000701"] and sql("SELECT next_base FROM production.serial_counters WHERE namespace='QA-SHARED'")=="702"
    denied("UPDATE production.serial_counters SET first_base=702 WHERE namespace='QA-SHARED'","SERIAL_NAMESPACE_HAS_ALLOCATIONS")
    denied(insert("QA-REUSE",ten,700,701))
    report("shared",wo_status=[200,200],serials=serials,next_base=702)

    # A legacy imported reservation can exist even when no current counter describes it.
    sql("INSERT INTO production.serial_reservations(allocation_id,order_id,base_value,serial) "
        "SELECT id,order_id,990,'0000000990' FROM production.serial_allocations WHERE namespace='QA-OLD-A' LIMIT 1")
    sql(insert("QA-ORPHAN",ten,990,995))
    assert api(series_path,series("QA-ORPHAN","QA-ORPHAN"))[0]==200
    snapshot=ledger()
    orphan_key=str(uuid4())
    orphan_rejected=(409,{"error":"SERIAL_OUTPUT_ALREADY_RESERVED"})
    assert api(wo_path,order("QA-ORPHAN-WO","QA-ORPHAN"),orphan_key)==orphan_rejected
    assert api(wo_path,order("QA-ORPHAN-WO","QA-ORPHAN"),orphan_key)==orphan_rejected
    assert ledger()==snapshot
    report("imported_reservation",status=409,error="SERIAL_OUTPUT_ALREADY_RESERVED",replay="same_409_no_receipt",rollback=True)

    sql("UPDATE production.serial_counters SET first_base=506,next_base=506,last_base=508 WHERE namespace='QA-OLD-B'")
    assert api(wo_path,order("QA-AFTER-CORRECTION","QA-OLD-A"))[0]==200
    report("correction",legacy_usable=True)

    largest=int("9"*30)
    wide=profile("QA-WIDE",30)
    sql(insert("QA-LAST",wide,largest,largest))
    assert api(series_path,series("QA-LAST","QA-LAST"))[0]==200
    assert api(wo_path,order("QA-LAST-WO","QA-LAST"))[0]==200
    assert sql("SELECT next_base FROM production.serial_counters WHERE namespace='QA-LAST'")==str(largest+1)
    snapshot=ledger()
    assert api(wo_path,order("QA-AFTER-LAST","QA-LAST"))==(409,{"error":"SERIAL_RANGE_EXHAUSTED"})
    assert ledger()==snapshot
    report("30_digits",last=str(largest),next_rejected=True)

    cmd([pg/"createdb","serialregression"])
    reg_env=dict(PGDATABASE="serialregression",
                 MES_CORE_DATABASE_URL=f"postgres://mesqa@127.0.0.1:{pg_port}/serialregression")
    cmd([args.core,"migrate"],extra=reg_env)
    lines=cmd([*cli,"-f",ROOT/"tests/database/schema-regression.sql"],extra=reg_env).stdout.splitlines()
    summary=json.loads(next(line for line in reversed(lines) if '"passed_assertions"' in line))
    assert summary["all_passed"] and summary["passed_assertions"]>0,summary
    report("domain",**summary)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--core",type=Path,required=True)
    parser.add_argument("--previous-core",type=Path)
    parser.add_argument("--postgres-bin",type=Path,required=True)
    args=parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="mes-serial-ranges-") as temp, ExitStack() as scope:
        run(args,Path(temp),scope)
