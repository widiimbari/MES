"""End-to-end release check. Python 3.9+ on Windows. All records are isolated."""
import argparse
import concurrent.futures
import contextlib
import datetime
import hashlib
import json
import os
import pathlib
import socket
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

ROOT = pathlib.Path(__file__).resolve().parents[2]
CHECKS = []
def check(name, ok, detail=""):
    CHECKS.append({"case":name, "passed":bool(ok), "detail":detail})
    if not ok: raise AssertionError(name + " " + detail)
    print("PASS", name, flush=True)

def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        return sock.getsockname()[1]

def execute(args, env=None, timeout=70):
    result = subprocess.run([str(a) for a in args],env=env,
        capture_output=True,text=True,encoding="utf8",errors="replace",timeout=timeout)
    if result.returncode:
        raise RuntimeError(f"{args[0]} exited {result.returncode}\n{result.stdout}\n{result.stderr}")
    return result
def request(url, data=None, headers=None):
    content=None if data is None else json.dumps(data).encode()
    req=urllib.request.Request(url,content,{"Content-Type":"application/json",**(headers or {})})
    try:
        with urllib.request.urlopen(req,timeout=10) as response:
            return response.status,json.loads(response.read())
    except urllib.error.HTTPError as exc:
        raw=exc.read()
        return exc.code,json.loads(raw) if raw else {}
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--installer",type=pathlib.Path,default=ROOT/"dist/windows/Hexing-MES-Station-Simulator-0.1.0-x64-Setup.exe")
    parser.add_argument("--browser",action="store_true")
    parser.add_argument("--gui",action="store_true")
    parser.add_argument("--postgres-bin",type=pathlib.Path,help="Creates a fresh local cluster; never uses an existing DB")
    args=parser.parse_args()
    case=ROOT/"tests/e2e/artifacts"/(datetime.datetime.now().strftime("%Y%m%d-%H%M%S")+"-"+uuid.uuid4().hex[:6])
    case.mkdir(parents=True)
    app=case/"installed"
    env={k:v for k,v in os.environ.items() if not k.startswith("MES_") or k=="MES_BROWSER_CHANNEL"}
    env.update(MES_PORT=str(free_port()),MES_DATA_DIR=str(case/"data"),MES_MANAGED_API="1")
    url="http://127.0.0.1:"+env["MES_PORT"]
    root=url+"/api/v1"
    setup=args.installer.resolve()
    installer_sha=hashlib.sha256(setup.read_bytes()).hexdigest()
    api=None
    pg_started=False
    server_logs=(case/"api.log").open("ab")
    done=False
    failure=None
    def install():
        execute([setup,"/VERYSILENT","/SUPPRESSMSGBOXES","/NORESTART","/NOICONS","/MESTest=1","/CURRENTUSER","/DIR="+str(app),"/LOG="+str(case/"installer.log")],env)
    def start():
        nonlocal api
        api=subprocess.Popen([app/"mes-api.exe"],env=env,stdout=server_logs,stderr=server_logs,creationflags=subprocess.CREATE_NO_WINDOW)
        for _ in range(80):
            if api.poll() is not None:raise RuntimeError("API exited: "+str(api.returncode))
            try:
                if request(root+"/health")[1].get("service")=="mes-simulator":return
            except OSError:pass
            time.sleep(.15)
        raise RuntimeError("API timeout")
    def stop():
        if api and api.poll() is None:api.terminate();api.wait(timeout=10)
    def engine(*words,defer=False):
        e=env.copy()
        if defer:e["MES_DEFER_UPLOAD"]="1"
        return json.loads(execute([app/"mes-engine.exe",*words],e).stdout)
    def register(code,profile="NON_STS"):
        return request(root+"/units",{"wo":"WO-E2E","model":"Simulation","barcode":code,"profile":profile})
    try:
        install()
        check("Installer x64 menempatkan desktop, engine, API dan portal",all((app/f).is_file() for f in ("mes-station.exe","mes-engine.exe","mes-api.exe","portal/index.html","portal/portal.js","portal/portal.css")))
        if args.postgres_bin:
            pg=args.postgres_bin
            dbdir=case/"pgdata"; pgport=free_port()
            with (case/"initdb.log").open("wb") as log:
                subprocess.run([pg/"initdb.exe","-D",dbdir,"-A","trust","-U","mesqa","--locale=C","--encoding=UTF8",
                                "--no-sync","-c","max_connections=20","-c","shared_buffers=16MB"],
                               env=env,stdout=log,stderr=subprocess.STDOUT,check=True,timeout=600)
            # Windows can pass captured pipe handles to the long-running postmaster.
            # Direct the controller output to disk so the start command can finish.
            with (case/"pg_ctl.log").open("ab") as log:
                subprocess.run([pg/"pg_ctl.exe","-D",dbdir,"-l",case/"postgres.log","-o",f"-h 127.0.0.1 -p {pgport}","-w","start"],
                               env=env,stdout=log,stderr=subprocess.STDOUT,check=True,timeout=80)
            pg_started=True
            env["MES_DEMO_DATABASE_URL"]=f"postgres://mesqa@127.0.0.1:{pgport}/postgres"
        start()
        if args.gui:
            desktop=subprocess.Popen([app/"mes-station.exe"],env=env)
            try:
                shell="$w=Get-Process -Id "+str(desktop.pid)+"; for($n=0;$n -lt 60;$n++){ $w.Refresh(); if($w.MainWindowTitle -eq 'Hexing MES Station'){exit 0}; if($w.HasExited){exit 2}; Start-Sleep -Milliseconds 200 };exit 3"
                execute(["powershell.exe","-NoProfile","-NonInteractive","-Command",shell],env,25)
                check("Jendela native GPUI terbuka",True)
            finally:
                if desktop.poll() is None:desktop.terminate();desktop.wait()
        if args.browser:
            execute(["node",ROOT/"tests/e2e/portal.mjs",url,case],env,100)
            check("Portal PPIC, trace dan viewport 390 px",True)
        base=request(root+"/overview")[1]
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            results=list(ex.map(lambda _:register("SIM-PASS","STS"),range(4)))
        numbers=[obj["serial"] for status,obj in results if status==200]
        check("Pendaftaran bersamaan dan replay mengikat satu serial STS",len(numbers)==4 and len(set(numbers))==1 and len(numbers[0])==11)
        number=numbers[0];checksum=sum(sum(divmod(int(d)*(2 if i%2 else 1),10)) for i,d in enumerate(reversed(number)))
        check("Serial STS valid Luhn",checksum%10==0)
        check("Perubahan profil barcode konflik",register("SIM-PASS")[0]==409)
        r=engine("scan","UNKNOWN","ON")
        count=request(root+"/overview")[1]
        check("REFUSED menambah log admission tanpa membuat run",r["state"]=="REFUSED" and count["refused"]==base["refused"]+1 and count["runs"]==base["runs"])
        one=engine("scan","SIM-PASS","ON",defer=True)
        stop()
        check("Antrean lokal tahan restart dan API offline",one["state"]=="DURABLE" and engine("status")["pending"]==1)
        install();start();synced=engine("sync")
        check("Reinstall dan sinkronisasi hanya menyimpan satu hasil",synced["results"][0]["state"]=="ACK" and engine("status")["pending"]==0)
        code=one["run_id"]; body={"request_id":code,"barcode":"SIM-PASS"}
        check("Replay admission mengembalikan run lama",request(root+"/admissions",body)[1]["request_id"]==code)
        check("Replay hasil identik diterima",request(root+"/runs/"+code+"/result",{"actual":"ON"})[1]["stored"])
        check("Perubahan hasil final ditolak",request(root+"/runs/"+code+"/result",{"actual":"OFF"})[0]==409)
        check("Trace PASS dan gate simulator",request(root+"/units/SIM-PASS")[1]["simulated_gate"])
        assert register("SIM-NG")[0]==200
        check("NG tersimpan dan gate tertahan",engine("scan","SIM-NG","OFF")["outcome"]=="TEST_NG" and not request(root+"/units/SIM-NG")[1]["simulated_gate"])
        count=request(root+"/overview")[1]
        check("Hitungan run, PASS dan NG konsisten",count["runs"]==base["runs"]+2 and count["passed"]==base["passed"]+1 and count["failed"]==base["failed"]+1)
        check("Portal menolak origin asing",request(root+"/units",{},{"Origin":"http://example.invalid"})[0]==403)
        stop()
        execute([app/"unins000.exe","/VERYSILENT","/SUPPRESSMSGBOXES","/NORESTART"],env)
        for _ in range(40):
            if not (app/"mes-engine.exe").exists():break
            time.sleep(.25)
        check("Uninstall melepaskan binary dan mempertahankan data station",not (app/"mes-engine.exe").exists() and (case/"data/station.db").exists())
        done=True
    except Exception as error:
        failure=str(error)
        raise
    finally:
        stop();server_logs.close()
        if pg_started: execute([args.postgres_bin/"pg_ctl.exe","-D",case/"pgdata","stop","-m","fast"],env)
        (case/"result.json").write_text(json.dumps({"passed":done,"failure":failure,"installer":setup.name,"sha256":installer_sha,"browser":args.browser,"gui":args.gui,"central":"PostgreSQL" if args.postgres_bin else "SQLite","checks":CHECKS},indent=2),encoding="utf8")
        print("Evidence:",case,flush=True)
if __name__=="__main__":main()

