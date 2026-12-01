"""Exercise both HTTP readers on a freshly restored PG18 database in read-only mode."""
from contextlib import ExitStack
from hashlib import sha256
import json
import os
from pathlib import Path
from runpy import run_path
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from uuid import uuid4

exe, pg, evidence = map(Path,sys.argv[1:])
h=run_path(str(Path(__file__).with_name('station-fixture-runs.py')))
call,port,ready,service,root=(h[k] for k in ('call','port','ready','service','ROOT'))
if not __debug__: raise RuntimeError('assertions required')
with TemporaryDirectory(prefix='mes-usage-') as d, ExitStack() as stack:
    work=Path(d); cluster=work/'pgdata'; n=port(); log=stack.enter_context((work/'test.log').open('wb'))
    dsn=f'postgres://mesqa@127.0.0.1:{n}/usageqa'
    env=dict(os.environ,PGHOST='127.0.0.1',PGPORT=str(n),PGUSER='mesqa',PGDATABASE='usageqa',MES_CORE_DATABASE_URL=dsn,
             MES_WEB_TRACE_DATABASE_URL=dsn,MES_DATA_DIR=d,MES_LOCAL_ACTOR='demo-ppic')
    for k in ('MES_PUBLIC_DEMO','MES_DEMO_DATABASE_URL','PGOPTIONS'): env.pop(k,None)
    call([pg/'initdb','-A','trust','-U','mesqa','--locale=C','--encoding=UTF8','-D',cluster],env)
    subprocess.run([str(pg/'pg_ctl'),'-D',str(cluster),'-l',str(work/'pg.log'),'-o',f'-h 127.0.0.1 -p {n}','-w','start'],env=env,check=True,timeout=60,stdin=subprocess.DEVNULL,stdout=log)
    stack.callback(call,[pg/'pg_ctl','-D',cluster,'-m','fast','-w','stop'],env)
    call([pg/'createdb','usageqa'],env); ps=[pg/'psql','-XqAt','-v','ON_ERROR_STOP=1']
    def sql(q): return call(ps,env,q).stdout.strip()
    call([*ps,'-f',root/'dist/database/mes-demo.sql'],env); call([exe/'mes-core.exe','migrate'],env)
    def user(name): return sql(f"SELECT id FROM mes.users WHERE login_name='{name}'")
    actor=user('demo-ppic'); reviewer=user('demo-quality')
    def wo(name,qty):
        return sql(f"SELECT planning.create_work_order(jsonb_build_object('order_no','{name}','quantity',{qty},'model_revision_id',1,'route_version_id',3,'identity_series','DEMO-E2E'),uuidv7(),'{actor}')->>'id'")
    a,b=wo('QA-NUM-A',10),wo('QA-NUM-B',2)
    ids=sql(f"SELECT id FROM production.units WHERE order_id='{a}' ORDER BY primary_barcode").splitlines()
    for i,kind in [(1,'Hold'),(2,'Scrap'),(3,'Rework')]:
        approval='NULL'
        if kind!='Hold':
            approval="'"+sql(f"INSERT INTO mes.approvals(unit_id,requested_by,approved_by,expires_at,action_code,status,reason) VALUES ('{ids[i]}','{actor}','{reviewer}',now()+interval '1 hour','{kind}','Approved','QA') RETURNING id")+"'"
        sql(f"SELECT mes.record_unit_disposition('{ids[i]}','{kind}','{actor}','QA',{approval})")
    sql(f"INSERT INTO quality.defects(unit_id,defect_code_id,status) VALUES ('{ids[4]}',1,'Repairing')")
    sql(f"INSERT INTO production.admission_logs(unit_id,station_id,scanned_barcode,decision,reason_code) SELECT id,1,primary_barcode,'ELIGIBLE_READONLY','QA' FROM production.units WHERE id='{ids[5]}'")
    sql(f"UPDATE production.units SET serial_reservation_id=NULL,bound_serial=NULL WHERE id='{ids[6]}'")
    sql(f"UPDATE production.units SET status='AwaitingRepair' WHERE id='{ids[7]}'")
    sql(f"UPDATE planning.production_orders SET status='Cancelled' WHERE id='{b}'")
    sql('ALTER DATABASE usageqa SET default_transaction_read_only=on'); assert sql('SHOW transaction_read_only')=='on'
    expected=['planning_allocation','unit_disposition','unit_disposition','rework_cycle','open_defect','production_history','incomplete_history','unit_disposition','planning_allocation','planning_allocation']
    proof={}
    for binary,cmd,portvar,health in [('mes-core.exe',['serve'],'MES_CORE_PORT','processes'),('mes-api.exe',[],'MES_PORT','health')]:
        p=port(); service(stack,exe/binary,cmd,dict(env,**{portvar:str(p)}),log)
        origin=f'http://127.0.0.1:{p}/api/v1/'; ready(origin+health)
        def req(w=a,method='GET',**params):
            url=origin+'planning/work-orders/'+w+'/units?'+urlencode(params)
            try:
                with urlopen(Request(url,method=method),timeout=20) as r: return json.load(r)
            except HTTPError as e: return e.code
        v=req(); rows=v['items']; assert v['total']==10 and [r['unit_id'] for r in rows]==ids
        assert [r['usage_basis'] for r in rows]==expected
        for status,indices in [('blocked',[1,2,4,7]),('needs_verification',[3,5,6]),('unconfirmed',[0,8,9])]:
            vals=[req(usage_status=status,page_size=1,page=i+1) for i in range(len(indices)+1)]
            assert all(x['total']==len(indices) for x in vals) and [r for x in vals for r in x['items']]==[rows[i] for i in indices]
        rework=rows[3]; assert req(q=rework['serial'],barcode=rework['barcode'].lower(),usage_status='needs_verification')['items']==[rework]
        assert req(q=rework['barcode'])['items']==[rework] and req(serial=rework['serial'],usage_status='unconfirmed')['total']==0
        assert req(b,q=rework['serial'])['total']==0 and req(b,usage_status='unconfirmed')['total']==0
        assert rows[6]['serial'] is None and [r['usage_basis'] for r in req(b)['items']]==['wo_inactive']*2
        assert req(q='%')['total']==0 and req(usage_status='available')==400 and req(page=0)==400
        assert req(w=str(uuid4()))==404 and req(method='POST')==405
        proof[binary]=dict(sha256=sha256((exe/binary).read_bytes()).hexdigest(),total=10,blocked=4,needs_verification=3,unconfirmed=3,rework=rework,other_order_blocked=2)
    evidence.write_text(json.dumps(dict(read_only_pg=True,wo_a=a,wo_b=b,results=proof),indent=2),encoding='utf8')
print('PASS',evidence)
