"""Run MES core migration, integrity and HTTP checks in an isolated PostgreSQL cluster."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import urllib.error
import urllib.request
import uuid

from run import ROOT, free_port
from core_commands import exercise_commands


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("binary", type=Path)
    parser.add_argument("--postgres-bin", type=Path, required=True)
    parser.add_argument("--qa-template", type=Path, help="Optional stopped QA cluster owned by mesqa")
    args = parser.parse_args()
    case = ROOT / "tests/e2e/artifacts" / ("core-" + uuid.uuid4().hex)
    case.mkdir(parents=True)
    cluster = case / "pgdata"
    pg = args.postgres_bin
    pgport, port = free_port(), free_port()
    while pgport == port:
        port = free_port()
    env = dict(os.environ, MES_CORE_PORT=str(port),
               MES_CORE_DATABASE_URL=f"postgres://mesqa@127.0.0.1:{pgport}/mes_core_qa")
    env.pop("MES_LOCAL_ACTOR", None)
    base = f"http://127.0.0.1:{port}/api/v1/processes"
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    log = (case / "test.log").open("ab")

    def run(*args):
        subprocess.run([str(arg) for arg in args], env=env, check=True, timeout=180,
                       stdout=log, stderr=subprocess.STDOUT, creationflags=flags)

    def read(query=""):
        with urllib.request.urlopen(base + query, timeout=5) as response:
            return json.load(response)

    postgres = None
    server = None
    try:
        if args.qa_template:
            assert not (args.qa_template / "postmaster.pid").exists(), "QA template is running"
            shutil.copytree(str(args.qa_template), str(cluster))
        else:
            run(pg / "initdb", "-D", cluster, "-A", "trust", "-U", "mesqa", "--locale=C", "--encoding=UTF8")
        postgres = subprocess.Popen([str(pg / "postgres"), "-D", str(cluster), "-h", "127.0.0.1", "-p", str(pgport)],
                                    env=env, stdout=log, stderr=log, creationflags=flags)
        for _ in range(100):
            if postgres.poll() is not None:
                raise RuntimeError(f"PostgreSQL startup failed. See {case / 'test.log'}")
            probe = subprocess.run([str(pg / "pg_isready"), "-h", "127.0.0.1", "-p", str(pgport), "-U", "mesqa"],
                                   stdout=log, stderr=log, creationflags=flags)
            if probe.returncode == 0:
                break
            time.sleep(.1)
        else:
            raise RuntimeError("PostgreSQL did not become ready")
        connection = ["-h", "127.0.0.1", "-p", str(pgport), "-U", "mesqa"]
        run(pg / "createdb", *connection, "mes_core_qa")
        migrations=ROOT/"services/runtime/migrations"
        # Upgrade a populated v2 schema in a separate scratch DB; preserve original table OIDs and guards.
        run(pg/"createdb",*connection,"mes_upgrade_qa")
        psql=[pg/"psql","-X","-v","ON_ERROR_STOP=1",*connection,"-d","mes_upgrade_qa","-1"]
        for name in ["0001_schema_mes_v1.sql","0002_guards_and_commands.sql"]:
            run(*psql,"-f",migrations/name)
        run(*psql,"-c","CREATE TABLE public.qa_oid AS SELECT 'mes.process_definitions'::regclass::oid AS id; "
             "INSERT INTO mes.process_definitions(code,name,process_group) VALUES ('QA-OLD','Retained QA','LEGACY_CAPABILITY')")
        run(*psql,"-f",migrations/"0003_module_schemas.sql")
        run(*psql,"-c","DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM public.qa_oid WHERE id='engineering.process_definitions'::regclass::oid) "
            "OR NOT EXISTS (SELECT 1 FROM engineering.process_definitions WHERE code='QA-OLD') THEN RAISE EXCEPTION 'Upgrade lost reference'; END IF; "
            "PERFORM mes.prepare_measurement_months('2100-01-01',1); "
            "IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='quality.measurement_batches_210001'::regclass AND tgname='no_truncate') "
            "THEN RAISE EXCEPTION 'Partition guard missing'; END IF; END $$")
        # Use genuine pre-0024 history in the upgrade DB. Never alter accepted records to simulate it.
        legacy_pass = ROOT / "tests/database/historical-step-pass.sql"
        for migration in sorted(migrations.glob("*.sql")):
            version = int(migration.name[:4])
            if version > 3:
                run(*psql, "-f", migration)
            if version == 23:
                run(*psql, "-f", legacy_pass)
        run(*psql, "-v", "verify_legacy_pass=1", "-f", legacy_pass)
        run(args.binary.resolve(), "migrate")
        run(args.binary.resolve(), "migrate")
        for suite in ("schema-regression.sql", "engineering-retired-binding.sql"):
            run(pg / "psql", "-X", "-v", "ON_ERROR_STOP=1", *connection, "-d", "mes_core_qa",
                "-f", ROOT / "tests/database" / suite)
        for suite in ("control-provenance-regression.sql",):
            run(pg / "psql", "-X", "-v", "ON_ERROR_STOP=1", *connection, "-d", "mes_core_qa",
                "-f", ROOT / "tests/database" / suite)
        server = subprocess.Popen([str(args.binary.resolve()), "serve"], env=env, stdout=log, stderr=log, creationflags=flags)
        for _ in range(100):
            if server.poll() is not None:
                raise RuntimeError("MES core exited during startup")
            try:
                first = read()
                break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError("MES core did not respond")
        assert first["page_size"] == len(first["items"]) == 25
        second = read("?page=2")
        codes = [item["code"] for item in first["items"] + second["items"]]
        assert first["total"] == second["total"] == len(set(codes)) == len(codes)
        group = read("?group=AUTOLINE&page_size=3")
        assert group["total"] == 11 and len(group["items"]) == 3
        assert all(row["planned_autoline"] for row in group["items"])
        assert read("?q=" + codes[-1])["items"][0]["code"] == codes[-1]
        assert read("?q=" + codes[-1] + "&group=AUTOLINE")["total"] == 0
        assert read("?q=%25")["total"] == 0
        assert read("?page=10000")["total"] == len(codes) and not read("?page=10000")["items"]
        for invalid in ["?page=0", "?page_size=0", "?page_size=101", "?group=unknown"]:
            try:
                read(invalid)
            except urllib.error.HTTPError as error:
                assert error.code == 400
            else:
                raise AssertionError("Accepted invalid query " + invalid)
        # A fresh default instance cannot mutate data, even from localhost.
        req = urllib.request.Request(base.replace("processes","planning/work-orders"),
            data=json.dumps({"order_no":"NO","model_revision_id":1,"route_version_id":1,"identity_series":"none","quantity":1}).encode(),
            headers={"Content-Type":"application/json","Idempotency-Key":str(uuid.uuid4())})
        try:
            urllib.request.urlopen(req)
        except urllib.error.HTTPError as exc:
            assert exc.code == 403
        else:
            raise AssertionError("Unconfigured actor accepted a mutation")
        server.terminate()
        server.wait(timeout=15)
        env["MES_LOCAL_ACTOR"]="qa-local-flow"
        server = subprocess.Popen([str(args.binary.resolve()), "serve"], env=env, stdout=log, stderr=log, creationflags=flags)
        for _ in range(100):
            if server.poll() is not None:
                raise RuntimeError("Local pilot exited during startup")
            try:
                read()
                break
            except OSError:
                time.sleep(.1)
        def sql(statement):
            return subprocess.check_output([str(pg/"psql"),"-XAtq","-v","ON_ERROR_STOP=1",*connection,
               "-d","mes_core_qa","-c",statement],env=env,stderr=log,creationflags=flags,text=True).strip()
        exercise_commands(base.rsplit("/",1)[0]+"/",sql)
        run(pg / "psql", "-X", "-v", "ON_ERROR_STOP=1", *connection, "-d", "mes_core_qa",
            "-f", ROOT / "tests/database" / "legacy-control-eligibility.sql")
        (case/"result.json").write_text(json.dumps({"passed":True,"checks":[
            "populated v2 upgrade and future partition protection","38 baseline SQL assertions",
            "retired binding blocks release until unbound and preserves historical WO and route",
             "process catalog and page limits","unconfigured actor cannot write","model release and BOM snapshot",
             "route add restores same disabled step, rejects active duplicate, and preserves audit/idempotency",
             "atomic WO, unique identifiers and idempotent concurrent retry",
            "50,000 distinct STS identifiers on one WO and search across 2,000 pages","barcode collision rolls back serial counter",
            "daily MR target and BOM rounding","multi-lot issue rollback","partial and exact handover",
            "cross-origin rejected and inactive actor refused"]},indent=2),encoding="utf-8")
        print(f"PASS: migrations replay, SQL integrity, {len(codes)} process definitions, search, filters and page limits. {case}")
    finally:
        if server and server.poll() is None:
            server.terminate()
            server.wait(timeout=15)
        if postgres and postgres.poll() is None:
            try:
                run(pg / "pg_ctl", "-D", cluster, "stop", "-m", "fast")
            except subprocess.CalledProcessError:
                # Restricted Windows tokens may only signal their own child handle.
                postgres.terminate()
            postgres.wait(timeout=15)
        log.close()


if __name__ == "__main__":
    main()
