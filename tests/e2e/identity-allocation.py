"""Exercise the simulator allocator against a fresh SQLite database. Never opens an operator database."""
import argparse
import concurrent.futures
import json
import os
import pathlib
import sqlite3
import subprocess
import time
import urllib.error
import urllib.request
import uuid

from run import ROOT, free_port

parser = argparse.ArgumentParser()
parser.add_argument("binary", type=pathlib.Path)
args = parser.parse_args()
folder = ROOT / "tests/e2e/artifacts" / ("allocation-" + uuid.uuid4().hex)
folder.mkdir(parents=True)
env = dict(os.environ, MES_PORT=str(free_port()), MES_DATA_DIR=str(folder))
env.pop("MES_DEMO_DATABASE_URL", None)
url = "http://127.0.0.1:" + env["MES_PORT"] + "/api/v1/"
checks = []

def call(path, body=None):
    payload = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url + path, payload, {"Content-Type":"application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)

def start():
    proc = subprocess.Popen([str(args.binary.resolve())], env=env, creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        for _ in range(60):
            if proc.poll() is not None:
                raise RuntimeError("API exited " + str(proc.returncode))
            try:
                if call("health")[0] == 200:
                    return proc
            except OSError:
                time.sleep(.1)
        raise RuntimeError("API startup timed out")
    except BaseException:
        if proc.poll() is None:
            proc.terminate()
            proc.wait()
        raise

def stop(proc):
    proc.terminate()
    proc.wait(timeout=10)

def run():
    proc = start()
    try:
        for code, profile, phases in [("S","STS",3),("N","NON_STS",1)]:
            ratings=dict(standard="QA rev.1", wiring="3P4W" if phases==3 else "1P2W", connection="DIRECT",
                         voltage_ln_v=230, voltage_ll_v=400 if phases==3 else None, base_current_a=5,
                         max_current_a=60, frequency_hz=50, active_class="1", pulse_per_kwh=1000)
            if profile=="STS":
                ratings["sgc"]="001234"
            master=dict(code=code,model=code,phases=phases,profile=profile,specification="QA",ratings=ratings)
            assert call("meter-types",master)[0]==200
            for invalid in [dict(max_current_a=4),dict(wiring="3P3W"),dict(sgc="1234"),dict(frequency_hz=0)]:
                assert call("meter-types",dict(master,code="BAD",ratings=dict(ratings,**invalid)))[0]==400
            if phases==3:
                assert call("meter-types",dict(master,code="BAD",ratings=dict(ratings,standard="SPLN D3.009-1:2020")))[0]==400
        # Reserve a legacy free-form barcode that the automatic generator would otherwise select next.
        assert call("units",dict(wo="LEGACY",model="Legacy",barcode="SIM-B-00000002",profile="NON_STS"))[0]==200
        a=dict(wo="WO-A",meter_type="S",quantity=10000)
        b=dict(wo="WO-B",meter_type="N",quantity=120)
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            assert list(pool.map(lambda body:call("work-orders",body)[0],[a,b,a,b]))==[200]*4
        dbfile = folder/"server.db"
        with sqlite3.connect(dbfile) as db:
            totals=db.execute("SELECT count(*), count(DISTINCT barcode), count(DISTINCT serial) FROM mes_demo_units").fetchone()
            assert totals==(10121,10121,10121)
            assert db.execute("SELECT count(*) FROM mes_demo_units WHERE wo='WO-A'").fetchone()[0]==10000
            assert db.execute("SELECT wo FROM mes_demo_units WHERE barcode='SIM-B-00000002'").fetchone()[0]=="LEGACY"
            old=db.execute("SELECT barcode, serial FROM mes_demo_units ORDER BY barcode").fetchall()
        first=call("work-orders/WO-A?page=1")[1]
        last=call("work-orders/WO-A?page=400")[1]
        assert len(first["units"])==len(last["units"])==25 and first["total"]==10000
        unit=last["units"][-1]
        matched=call("work-orders/WO-A?page=1&page_size=10&q="+unit["serial"]+"&column=barcode&value="+unit["barcode"])[1]
        assert matched["units"]==[unit] and matched["total"]==1
        assert call("work-orders/WO-A?page_size=101")[0]==400
        assert call("work-orders/WO-A?page=401")[1]["units"]==[]
        assert call("work-orders/WO-A?q=%25")[1]["total"]==0
        checks.append("10,000 units in 400 pages. Search and column filtering reach the last serial. Page limits enforced")
        records={row["code"]:row for row in call("meter-types")[1]}
        assert "BAD" not in records
        assert call("work-orders/WO-A")[1]["order"]["meter"]["ratings"]==records["S"]["ratings"]
        assert records["S"]["ratings"]["sgc"]=="001234"
        with sqlite3.connect(dbfile) as db:
            db.execute("INSERT INTO mes_demo_meter_types VALUES ('OLD','Old',1,'NON_STS','Legacy note')")
        legacy=next(row for row in call("meter-types")[1] if row["code"]=="OLD")
        assert legacy["ratings"] is None and legacy["specification"]=="Legacy note"
        checks.append("Model ratings and SGC 001234 preserved in WO. Invalid electrical ratings and standard scope rejected. Legacy master still readable")
        checks.append("10,121 unique barcodes and serials across two concurrent WO, retries and a legacy occupied barcode")
        stop(proc)
        proc=start()
        assert call("work-orders",a)[0]==200
        with sqlite3.connect(dbfile) as db:
            assert old==db.execute("SELECT barcode, serial FROM mes_demo_units ORDER BY barcode").fetchall()
            db.execute("UPDATE mes_demo_counter SET seq=99999998 WHERE id=1")
        checks.append("All committed identities survive restart and replay")
        assert call("work-orders",dict(wo="WO-EXHAUST",meter_type="S",quantity=2))[0]==409
        with sqlite3.connect(dbfile) as db:
            assert db.execute("SELECT count(*) FROM mes_demo_orders WHERE code='WO-EXHAUST'").fetchone()[0]==0
            assert db.execute("SELECT count(*) FROM mes_demo_units WHERE wo='WO-EXHAUST'").fetchone()[0]==0
            assert db.execute("SELECT seq FROM mes_demo_counter WHERE id=1").fetchone()[0]==99999998
        checks.append("Range exhaustion on the second unit rolls back WO, units and counter")
        with sqlite3.connect(dbfile) as db:
            db.execute("UPDATE mes_demo_counter SET seq=0 WHERE id=1")
        status, body = call("work-orders",dict(wo="WO-COLLISION",meter_type="N",quantity=1))
        assert status==409 and "nomor sudah terdaftar" in body["error"]
        with sqlite3.connect(dbfile) as db:
            assert db.execute("SELECT count(*) FROM mes_demo_orders WHERE code='WO-COLLISION'").fetchone()[0]==0
            assert old==db.execute("SELECT barcode, serial FROM mes_demo_units ORDER BY barcode").fetchall()
        checks.append("Forced serial collision stops allocation and leaves every previous identity intact")
    finally:
        if proc.poll() is None:
            stop(proc)

if __name__=="__main__":
    run()
    (folder/"result.json").write_text(json.dumps({"passed":True,"checks":checks},indent=2),encoding="utf-8")
    print(folder)
    print("\n".join(checks))

