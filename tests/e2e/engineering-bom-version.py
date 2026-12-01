"""Run against the private planning-to-delivery database bomqa and its Rust writer API."""
import json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from urllib.error import HTTPError
from urllib.parse import urlparse
from urllib.request import Request, urlopen
from uuid import uuid4

origin=sys.argv[1]
assert urlparse(origin).hostname=="127.0.0.1" and urlparse(origin).port not in (None,47131,47140)
assert os.environ["PGDATABASE"]=="bomqa" and os.environ["PGHOST"]=="127.0.0.1" and os.environ["PGPORT"] not in ("5432","47141")
def api(path,body=None,key=None,status=200):
    req=Request(origin+"/api/v1/"+path,data=None if body is None else json.dumps(body).encode(),
                headers={"Content-Type":"application/json","Idempotency-Key":key or str(uuid4())})
    try: reply=urlopen(req,timeout=10)
    except HTTPError as ex: reply=ex
    with reply:
        result=json.load(reply)
        if status is None: return reply.status,result
        assert reply.status==status,(reply.status,result)
        return result
def sql(query):
    return subprocess.check_output(["psql","-XqAt","-v","ON_ERROR_STOP=1","-c",query],text=True).strip()

@contextmanager
def pending_edit(statement, finish):
    with subprocess.Popen(["psql","-XqAt","-v","ON_ERROR_STOP=1"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as writer:
        writer.stdin.write("begin;\n"+statement+";\n\\echo READY\n")
        writer.stdin.flush()
        assert writer.stdout.readline().strip()=="READY"
        yield
        writer.stdin.write(finish+";\n\\q\n")
        writer.stdin.flush()
        assert writer.wait(timeout=10)==0

def ledger(key):
    return sql(f"select (select count(*) from mes.command_receipts where request_key='{key}'),"
               f"(select count(*) from mes.audit_events where correlation_id='{key}')")

history=api("registers/wo-routes?wo=WO-DEMO-E2E")
old=api("engineering/meter-specification?work_order=WO-DEMO-E2E")["id"]
source=next(r for r in api("engineering/meters/"+str(old))["routes"] if r["code"]=="DEMO-E2E" and r["status"]=="Released")
route=api("engineering/routes/draft",{"model_id":old,"code":"QA-POS-"+uuid4().hex[:6]})["id"]
def route_get(): return api("engineering/routes/"+str(route))
for step in api("engineering/routes/"+str(source["id"]))["steps"][:3]:
    api("engineering/routes/edit",dict(route=route,version=route_get()["edit_version"],action="add",process=step["process_id"]))
d=route_get()
first,second,third=d["steps"][:3]
assert first["position"]==1 and second["position"]==2
api("records/actions",dict(source="routes",id=str(first["id"]),version=str(d["edit_version"]),action="delete"))
def move(step,expected=200):
    return api("engineering/routes/edit",dict(action="configure",step=step["id"],route=route,version=route_get()["edit_version"],
               position=1,control=step["flow_control"],required=step["required_for_completion"],recipe=step["recipe_version_id"]),status=expected)
move(second)
snapshot=route_get()
assert move(third,409)["error"]=="ROUTE_STEP_POSITION_CONFLICT" and route_get()==snapshot
assert sql("select position||'/'||enabled from engineering.route_steps where id="+str(first["id"]))=="1/false"
assert any(s["id"]==second["id"] and s["position"]==1 for s in snapshot["steps"])
print("PASS archive 1, move 2 to 1, preserve archived position, reject duplicate active position")

model=dict(code="QA-BOM-"+uuid4().hex[:8],model="QA BOM",phases=1,profile="STS",specification="",
           english_name="QA BOM",category_code="210001",pcb="0002",
           ratings=dict(wiring="1P2W",connection="DIRECT",standard="QA",base_current_a=5,max_current_a=60,
                        voltage_ln_v=230,frequency_hz=50,pulse_per_kwh=1000,active_class="1",sgc="001234"))
rev=api("engineering/meters",model)["id"]
def get(review=False): return api("engineering/meters/"+str(rev)+("?bom_review=true" if review else ""))
def release(body,status=200,key=None):
    return api("engineering/model-revisions/"+str(rev)+"/release",body,key,status)
line=dict(material="SEAL",per_meter=0.0001,scrap_pct=0)
saved=get()
assert saved["bom_version"]==api("engineering/meter-types/"+model["code"])["bom_version"]
release(dict(bom_version=saved["bom_version"],bom=[line]))
base=rev
original=get()
rev=api("engineering/meters",dict(model,base=base,previous=saved["spec"]))["id"]
inherited=get()["bom"][0]
assert inherited==dict(line,model_revision_id=rev)
assert release(dict(bom=[line]),409)["error"]=="BOM_VERSION_CONFLICT"
before=get()
key=str(uuid4())
operator_line=dict(line,per_meter=0.4321,scrap_pct=1.25)
body=dict(bom=[operator_line],bom_version=before["bom_version"])
with pending_edit(f"update engineering.bom_lines set per_meter=0.7891 where model_revision_id={rev}", "rollback"):
    assert release(body,409,key)["error"]=="BOM_WRITE_BUSY"
    assert release(dict(body,bom_version=original["bom_version"]),409)["error"]=="BOM_VERSION_CONFLICT"
    assert release(dict(bom=[operator_line]),409)["error"]=="BOM_VERSION_CONFLICT"
    assert get()==before and get(review=True)==dict(before,bom_write_pending=True)
    assert ledger(key)=="0|0"
assert get(review=True)==dict(before,bom_write_pending=False)
assert ledger(key)=="0|0"
result=release(body,key=key)
assert result["status"]=="Released" and get()["bom"]==[dict(operator_line,model_revision_id=rev)]
assert release(body,key=key)==result and ledger(key)=="1|1"
print("PASS HTTP rollback: 409 BOM_WRITE_BUSY, review pending true -> false, same token, explicit 200 Released 0.4321, one receipt/audit")

rev=api("engineering/meters",dict(model,base=rev,previous=get()["spec"]))["id"]
extra="QA-BOM-"+uuid4().hex[:8]
sql(f"insert into warehouse.materials(code,name,uom) values('{extra}','QA extra','pcs')")
edits=[
 ("edit","update engineering.bom_lines set per_meter=0.7891 where model_revision_id=%d"%rev),
 ("insert",f"insert into engineering.bom_lines values({rev},'{extra}',2,0)"),
 ("delete",f"delete from engineering.bom_lines where model_revision_id={rev} and material='{extra}'"),
 ("revision","update engineering.model_revisions set specification=specification where id=%d"%rev),
]
for label,statement in edits:
    before=get()
    body=dict(bom=[line],bom_version=before["bom_version"])
    key=str(uuid4())
    with pending_edit(statement,"commit"):
        assert release(body,409,key)["error"]=="BOM_WRITE_BUSY" and get()==before
        assert get(review=True)==dict(before,bom_write_pending=True)
    after=get()
    assert after["bom_version"]!=before["bom_version"] and after["status"]=="Draft"
    assert get(review=True)==dict(after,bom_write_pending=False)
    assert release(body,409,key)["error"]=="BOM_VERSION_CONFLICT" and get()==after and ledger(key)=="0|0"
    print("PASS HTTP commit",label,": pending 409 BOM_WRITE_BUSY -> new token; stale 409 BOM_VERSION_CONFLICT, zero receipt/audit")
assert get()["bom"][0]["per_meter"]==0.7891
body=dict(bom=[line],bom_version=get()["bom_version"])
keys=[str(uuid4()),str(uuid4())]
with ThreadPoolExecutor(2) as pool:
    responses=list(pool.map(lambda key:release(body,None,key),keys))
assert sorted(code for code,_ in responses)==[200,409]
winner=next(i for i,(code,_) in enumerate(responses) if code==200)
assert responses[1-winner][1]["error"] in ("BOM_VERSION_CONFLICT","BOM_WRITE_BUSY")
assert release(body,409)["error"]=="BOM_VERSION_CONFLICT"
assert release(body,key=keys[winner])==responses[winner][1]
assert get()["status"]=="Released" and get()["bom"]==[dict(line,model_revision_id=rev)]
assert api("registers/wo-routes?wo=WO-DEMO-E2E")==history
assert api("engineering/meters/"+str(base))==original
print("PASS explicit fresh release, four decimals, competing releases 200/409, idempotent retry and unchanged WO")
