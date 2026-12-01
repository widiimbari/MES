"""Administrative WO release via portal-origin HTTP and mes-core on the same disposable PG18."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
from runpy import run_path
import subprocess
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

h = run_path(str(Path(__file__).with_name('station-fixture-runs.py')))
call, port, ready, service, root = (h[k] for k in ('call','port','ready','service','ROOT'))
p = argparse.ArgumentParser(description=__doc__)
for name in ('bin_dir','postgres_bin','evidence'): p.add_argument(name,type=Path)
a = p.parse_args()
if not __debug__: p.error('assertions required')
pg, exe = a.postgres_bin.resolve(), a.bin_dir.resolve()
core, api = exe/'mes-core.exe', exe/'mes-api.exe'
with TemporaryDirectory(prefix='mes-wo-release-') as temp, ExitStack() as stack:
    work = Path(temp); cluster = work/'pgdata'; log = stack.enter_context((work/'services.log').open('wb'))
    n = port(); dsn = f'postgres://mesqa@127.0.0.1:{n}/releaseqa'
    env = dict(os.environ,PGHOST='127.0.0.1',PGPORT=str(n),PGUSER='mesqa',PGDATABASE='releaseqa',
               MES_CORE_DATABASE_URL=dsn,MES_WEB_TRACE_DATABASE_URL=dsn,MES_LOCAL_ACTOR='demo-ppic',MES_DATA_DIR=temp)
    for name in ('MES_PUBLIC_DEMO','MES_DEMO_DATABASE_URL'): env.pop(name,None)
    call([pg/'initdb','-A','trust','-U','mesqa','--locale=C','--encoding=UTF8','-D',cluster],env)
    subprocess.run([str(pg/'pg_ctl'),'-D',str(cluster),'-l',str(work/'pg.log'),'-o',f'-h 127.0.0.1 -p {n}','-w','start'],
                   stdin=subprocess.DEVNULL,stdout=log,stderr=log,check=True,timeout=60,env=env)
    stack.callback(call,[pg/'pg_ctl','-D',cluster,'-m','fast','-w','stop'],env)
    call([pg/'createdb','releaseqa'],env)
    ps = [pg/'psql','-XqAt','-v','ON_ERROR_STOP=1']
    def sql(stmt): return call(ps,env,stmt).stdout.strip()
    call([*ps,'-f',root/'dist/database/mes-demo.sql'],env)
    for _ in range(2): call([core,'migrate'],env)
    migration = sql('SELECT max(version),bool_and(success) FROM _sqlx_migrations'); assert migration=='54|t',migration
    cp, ap = port(),port(); service(stack,core,['serve'],dict(env,MES_CORE_PORT=str(cp)),log)
    cb=f'http://127.0.0.1:{cp}/api/v1/'; ready(cb+'processes')
    service(stack,api,[],dict(env,MES_PORT=str(ap)),log); ab=f'http://127.0.0.1:{ap}/api/v1/'; ready(ab+'health')
    def req(path,data=None,key='auto',host=ab):
        headers={'Content-Type':'application/json'}
        if key is not None: headers['Idempotency-Key']=str(uuid4() if key=='auto' else key)
        try:
            with urlopen(Request(host+path,None if data is None else json.dumps(data).encode(),headers),timeout=120) as response:
                return response.status,json.load(response)
        except HTTPError as err: return err.code,err.read().decode()
    def ok(*args,**kwargs):
        code,body=req(*args,**kwargs); assert code==200,(args,code,body); return body
    guards={}
    def denied(label,status,*args,error=None,**kwargs):
        code,body=req(*args,**kwargs); assert code==status and (not error or error in body),(label,code,body)
        guards[label]=code
    # Seed only synthetic serial capacity and stock in this newly restored private cluster.
    sql("INSERT INTO production.serial_counters(profile_id,namespace,next_base,last_base) VALUES (1,'QA-REL',305000000,305019999);")
    sql("INSERT INTO engineering.identity_series(code,model_revision_id,serial_namespace,barcode_prefix,digits,next_base,last_base,first_base) VALUES ('QA-REL',1,'QA-REL','QR-',5,1,20000,1)")
    lots={'QA-'+m:q for m,q in [('CASE-1P',1000),('PCB-1P',1000),('SEAL',2000)]}
    for lot,q in lots.items(): sql(f"INSERT INTO warehouse.stock_lots(lot_code,material,location,on_hand) VALUES ('{lot}','{lot[3:]}','QA',{q})")
    orders='planning/work-orders'; drafts='planning/work-order-drafts'
    def draft(no): return ok(drafts,dict(order_no=no,order_name=no,order_date='2026-11-28'))['id']
    def allocate(wo,q): return ok(f'{orders}/{wo}/allocate',dict(order_id=wo,version=0,model_revision_id=1,route_version_id=3,identity_series='QA-REL',quantity=q))
    def snapshot():
        tables=('planning.material_requests','planning.material_request_lines','warehouse.stock_lots','warehouse.material_issues',
                'warehouse.material_issue_lines','production.material_receipts','production.material_receipt_lines')
        return {t:sql(f"SELECT md5(coalesce(string_agg(to_jsonb(r)::text,'' ORDER BY to_jsonb(r)::text),'')) FROM {t} r") for t in tables}
    wo=draft('QA-REL-10000'); path=f'{orders}/{wo}'; release=path+'/release'; body={'version':1}
    denied('empty draft',409,release,{'version':0},error='WORK_ORDER_ALLOCATION_INCOMPLETE')
    assert allocate(wo,10000)['allocated_count']==10000
    def remains_draft():
        v=ok(path); assert (v['status'],v['version'],v['allocation']['count'])==('Draft',1,10000)
    remains_draft(); assert sql(f"SELECT count(*) FROM planning.material_requests WHERE order_id='{wo}'")=='0'
    for i,b in enumerate(({}, {'version':None},{'version':'1'},{'version':-1},{'version':1.5},{'version':True},{'version':1,'status':'Released'})):
        denied(f'invalid body {i}',422,release,b)
    denied('missing key',400,release,body,key=None); denied('nil key',400,release,body,key='00000000-0000-0000-0000-000000000000')
    denied('missing WO',404,f'{orders}/{uuid4()}/release',body)
    denied('stale',409,release,{'version':0},error='RECORD_CHANGED')
    mr=ok('planning/material-requests',dict(order_id=wo,request_no='QA-REL-1000',production_date='2026-11-28',target_qty=1000))['id']; remains_draft()
    ok(f'warehouse/material-requests/{mr}/approve',{}); remains_draft()
    issue=ok('warehouse/material-issues',dict(request_id=mr,lots=lots))['id']; remains_draft()
    ok('production/material-receipts',dict(issue_id=issue,lots=lots)); remains_draft()
    assert sql(f"SELECT count(*),bool_and(r.received=l.quantity) FROM warehouse.material_issue_lines l JOIN production.material_receipts h USING(issue_id) JOIN production.material_receipt_lines r ON r.receipt_id=h.id AND r.lot_code=l.lot_code WHERE l.issue_id='{issue}'")=='3|t'
    def eligibility(): return sql(f"SELECT eligible,reason_code FROM mes.check_eligibility((SELECT min(primary_barcode) FROM production.units WHERE order_id='{wo}'),9,1)")
    before=eligibility(); assert before=='f|UNIT_OR_WO_NOT_ADMISSIBLE',before
    material=snapshot(); states=sql(f"SELECT count(*),sum(state_rev),min(status),max(status) FROM production.units WHERE order_id='{wo}'")
    runs=sql('SELECT count(*) FROM production.process_runs'); events=sql('SELECT count(*) FROM production.unit_events')
    key=str(uuid4()); expected=dict(id=wo,order_no='QA-REL-10000',status='Released',version=2)
    # Hold the release transaction open. A separate writer must skip all 10k
    # unit rows AND all their reservations, then see every row after rollback.
    def writable_pairs():
        return [int(sql(f"SELECT count(*) FROM (SELECT id FROM production.{table} WHERE order_id='{wo}' FOR NO KEY UPDATE SKIP LOCKED) q"))
                for table in ('units','serial_reservations')]
    holder=subprocess.Popen(list(map(str,ps)),env=env,text=True,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=log)
    try:
        holder.stdin.write(f"BEGIN; SET LOCAL statement_timeout='30s'; SELECT planning.release_work_order('{wo}',1);\n"); holder.stdin.flush()
        assert json.loads(holder.stdout.readline())==expected
        assert writable_pairs()==[0,0]
        holder.communicate('ROLLBACK;\n',timeout=10); assert holder.returncode==0
    finally:
        if holder.poll() is None: holder.kill(); holder.wait()
    assert writable_pairs()==[10000,10000]; remains_draft()
    with ThreadPoolExecutor(2) as pool: assert list(pool.map(lambda host:ok(release,body,key,host),[ab,cb]))==[expected,expected]
    assert ok(release,body,key)==expected
    denied('already released',409,release,{'version':2},error='WORK_ORDER_NOT_DRAFT')
    denied('changed replay',409,release,{'version':2},key)
    sql("DELETE FROM mes.portal_role_grants WHERE user_id=(SELECT id FROM mes.users WHERE login_name='demo-ppic') AND role_id=1")
    denied('permission on replay',403,release,body,key); denied('permission on new key',403,release,body)
    sql("INSERT INTO mes.portal_role_grants SELECT id,1 FROM mes.users WHERE login_name='demo-ppic'")
    for host in (cb,ab):
        detail=ok(path,host=host); assert {k:detail[k] for k in expected}==expected
        assert ok(orders+'?order_no=QA-REL-10000',host=host)=={'items':[detail],'total':1}
        assert ok(orders+'?order_no=QA-REL-100',host=host)=={'items':[],'total':0}
        assert detail in ok(orders,host=host)['items']
    assert sql(f"SELECT status,edit_version FROM planning.production_orders WHERE id='{wo}'")=='Released|2'
    after=eligibility(); assert after=='t|SEQUENTIAL_OR_RETURN_ALLOWED',after
    assert sql("SELECT count(*) FROM mes.command_receipts WHERE command='planning.release_work_order'")=='1'
    assert sql("SELECT count(*) FROM mes.audit_events WHERE action='planning.release_work_order'")=='1'
    assert sql(f"SELECT changes->>'permission',changes#>>'{{input,order_id}}' FROM mes.audit_events WHERE correlation_id='{key}'")==f'planning.release|{wo}'
    assert snapshot()==material and runs==sql('SELECT count(*) FROM production.process_runs') and events==sql('SELECT count(*) FROM production.unit_events')
    assert states==sql(f"SELECT count(*),sum(state_rev),min(status),max(status) FROM production.units WHERE order_id='{wo}'")
    for no,with_mr in [('QA-REL-NOMR',False),('QA-REL-PENDING',True)]:
        other=draft(no); allocate(other,2); url=f'{orders}/{other}/release'
        if with_mr: ok('planning/material-requests',dict(order_id=other,request_no=no,production_date='2026-11-28',target_qty=1))
        untouched=snapshot()
        with ThreadPoolExecutor(2) as pool: codes=sorted(pool.map(lambda _:req(url,body)[0],range(2)))
        assert codes==[200,409] and snapshot()==untouched
    bad=draft('QA-REL-MISSING-SN'); allocate(bad,1); badurl=f'{orders}/{bad}/release'
    sql(f"UPDATE production.units SET bound_serial='QA-WRONG-PAIR' WHERE order_id='{bad}'")
    denied('mismatched serial',409,badurl,body,error='WORK_ORDER_ALLOCATION_INCOMPLETE')
    sql(f"UPDATE production.units SET bound_serial=NULL,serial_reservation_id=NULL WHERE order_id='{bad}'")
    denied('missing serial',409,badurl,body,error='WORK_ORDER_ALLOCATION_INCOMPLETE')
    sql("UPDATE engineering.route_versions SET status='Retired' WHERE id=3")
    denied('retired route',409,badurl,body,error='ROUTE_NOT_RELEASED_FOR_MODEL')
    sql("UPDATE engineering.model_revisions SET status='Retired' WHERE id=1")
    denied('retired model',409,badurl,body,error='MODEL_NOT_RELEASED')
    assert ok(f'{orders}/{bad}')['version']==1
    result=dict(sha256={f.name:hashlib.sha256(f.read_bytes()).hexdigest() for f in (api,core)},migrations=migration,
        order=expected,allocated=10000,MR_target=1000,received_lots=lots,station_before=before,station_after=after,
        audit=1,receipt=1,same_key_status=[200,200],distinct_keys_status=codes,MR_pending_release=True,no_MR_release=True,
        writable_unit_reservation_counts={'during_release':[0,0],'after_rollback':[10000,10000]},
        stock_material_snapshot_unchanged=material,unit_states_unchanged=states,runs_delta=0,unit_events_delta=0,guards=guards)
    a.evidence.write_text(json.dumps(result,indent=2),encoding='utf8')
print('PASS:',a.evidence)
