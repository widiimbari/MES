"""Meter replacement via two loopback API processes on a disposable PostgreSQL 18 cluster."""
from concurrent.futures import ThreadPoolExecutor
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

check_recovery = sys.argv[-1:] == ['--recovery']
check_actor = sys.argv[-1:] == ['--session-actor'] or check_recovery
exe, pg, evidence = map(Path,sys.argv[1:-1] if check_actor else sys.argv[1:])
h=run_path(str(Path(__file__).with_name('station-fixture-runs.py')))
call,port,ready,service,root=(h[k] for k in ('call','port','ready','service','ROOT'))
if not __debug__: raise RuntimeError('assertions required')
with TemporaryDirectory(prefix='mes-replacement-') as d, ExitStack() as stack:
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
    assert sql('SELECT max(version) FROM _sqlx_migrations')=='56'
    def origin(name,binary):
        n=port(); local=dict(env,MES_PORT=str(n),MES_CORE_PORT=str(n))
        if name is None: local.pop('MES_LOCAL_ACTOR',None)
        else: local['MES_LOCAL_ACTOR']=name
        service(stack,exe/binary,['serve'] if binary=='mes-core.exe' else [],local,log)
        base=f'http://127.0.0.1:{n}/api/v1/';ready(base+('processes' if binary=='mes-core.exe' else 'health'));return base
    maker=origin('demo-ppic','mes-api.exe'); signer=origin('demo-quality','mes-core.exe')
    def request(path,data=None,host=maker,key=None):
        req=Request(host+path,None if data is None else json.dumps(data).encode(),{'Content-Type':'application/json','Idempotency-Key':str(key or uuid4())})
        try:
            with urlopen(req,timeout=15) as r: return r.status,json.load(r)
        except HTTPError as err: return err.code,err.read().decode()
    def ok(*args):
        status,v=request(*args);assert status==200,(status,v);return v
    base='planning/work-orders';actor=sql("SELECT id FROM mes.users WHERE login_name='demo-ppic'");reviewer=sql("SELECT id FROM mes.users WHERE login_name='demo-quality'")
    def order(no,q):
        return ok(base,dict(order_no=no,quantity=q,identity_series='DEMO-E2E',model_revision_id=1,route_version_id=3))['id']
    a=order('QA-REPLACE',5);b=order('QA-OTHER',1); path=f'{base}/{a}'; coll=path+'/replacements'; other=f'{base}/{b}/replacements'
    src=ok(path+'/units')['items']; proof={}
    def scrap(u):
        grant=sql(f"INSERT INTO mes.approvals(unit_id,requested_by,approved_by,expires_at,action_code,status,reason) VALUES ('{u}','{actor}','{reviewer}',now()+interval '1 hour','Scrap','Approved','QA irreparable') RETURNING id")
        sql(f"SELECT mes.record_unit_disposition('{u}','Scrap','{actor}','QA irreparable','{grant}')")
    def body(i):return dict(source_unit_id=src[i]['unit_id'],reason='QA cracked meter')
    dec=dict(decision='approve',version=0,reason='QA reviewed')
    def denied(label,code,*args):
        st,v=request(*args);assert st==code,(label,st,v);proof[label]=[st,v]
    def state():return sql(f"SELECT (SELECT count(*) FROM production.units WHERE order_id='{a}'),(SELECT count(*) FROM production.serial_reservations WHERE order_id='{a}'),(SELECT next_base FROM engineering.identity_series WHERE code='DEMO-E2E'),(SELECT next_base FROM production.serial_counters WHERE namespace='DEMO-1P')")
    def verdicts():return sql(f"SELECT (SELECT planned_qty FROM planning.production_orders WHERE id='{a}'),(SELECT count(*) FROM production.process_runs WHERE order_id='{a}' AND outcome='PASS'),(SELECT count(*) FROM production.step_passes p JOIN production.units u ON u.id=p.unit_id WHERE u.order_id='{a}')")
    for i in range(3):scrap(src[i]['unit_id'])
    denied('draft',409,coll,body(0));ok(path+'/release',{'version':0});ok(f'{base}/{b}/release',{'version':0})
    counts=state(); score=verdicts(); assert score=='5|0|0'
    denied('wrong order source',404,other,body(0));denied('healthy',409,coll,body(3));denied('reason empty',422,coll,dict(body(0),reason=' '))
    sql(f"INSERT INTO quality.defects(unit_id,defect_code_id,status,notes) VALUES ('{src[3]['unit_id']}',1,'Open','QA NG'); UPDATE production.units SET status='AwaitingRepair' WHERE id='{src[3]['unit_id']}'")
    denied('NG open repair without scrap',409,coll,body(3))
    sql(f"UPDATE production.units SET status='Scrapped' WHERE id='{src[4]['unit_id']}'")
    denied('scrap label without disposition',409,coll,body(4)); assert ok(coll)['total']==0
    k=str(uuid4()); r=ok(coll,body(0),maker,k); assert ok(coll,body(0),maker,k)==r and r['status']=='Pending' and r['new_serial'] is None
    denied('another key same source',409,coll,body(0)); sub=coll+'/'+r['id']; action=sub+'/decision';denied('wrong order detail',404,other+'/'+r['id'])
    denied('self decision',403,action,dec);denied('without permission',403,action,dec,signer)
    role=sql("INSERT INTO mes.roles(code,name) VALUES('QA-DEC','QA decision') RETURNING id")
    sql(f"INSERT INTO mes.role_permissions SELECT {role},id FROM mes.permissions WHERE code='planning.release'; INSERT INTO mes.portal_role_grants VALUES ('{reviewer}',{role})")
    denied('stale version',409,action,dict(dec,version=1),signer);denied('wrong order decision',404,other+'/'+r['id']+'/decision',dec,signer)
    rejected=ok(action,dict(dec,decision='reject'),signer);assert rejected['status']=='Rejected' and rejected['new_unit_id'] is None and counts==state()
    if check_recovery:
        kb=str(uuid4()); pending=ok(coll,body(0),maker,kb)
        assert pending['id']!=r['id'] and pending['status']=='Pending'
        # Losing the original response leaves only the original submission key.
        lookup='/by-submission/'; read_a=coll+lookup+k; read_b=coll+lookup+kb
        def stored():return sql(f"SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) FROM planning.meter_replacement_details d WHERE d.order_id='{a}'")
        def audit():return sql('SELECT (SELECT count(*) FROM mes.audit_events),(SELECT count(*) FROM mes.command_receipts)')
        before=stored(),audit(),state()
        assert ok(read_a)==rejected and ok(read_b)==pending and ok(read_a)==rejected
        # The second origin also resolves only the receipt owner, even with create permission.
        denied('recovery no create',403,read_a,None,signer)
        sql(f"INSERT INTO mes.role_permissions SELECT {role},id FROM mes.permissions WHERE code='planning.create'")
        denied('recovery other actor',404,read_a,None,signer)
        same_actor_core=origin('demo-ppic','mes-core.exe');assert ok(read_a,None,same_actor_core)==rejected
        denied('recovery other WO',404,other+lookup+k);denied('recovery unknown key',404,coll+lookup+str(uuid4()))
        denied('recovery wrong command',404,coll+lookup+sql(f"SELECT request_key FROM mes.command_receipts WHERE command='planning.release_work_order' AND result->>'id'='{a}'"))
        denied('recovery invalid key',400,coll+lookup+'invalid');denied('recovery unset actor',403,read_a,None,origin(None,'mes-core.exe'))
        assert (stored(),audit(),state())==before and state()==counts
        assert ok(coll,body(0),maker,k)==r and ok(read_a)==rejected and (stored(),audit(),state())==before
        recovery=dict(first=dict(id=r['id'],key=k,status=rejected['status'],version=rejected['version']),second=dict(id=pending['id'],key=kb,status=pending['status'],version=pending['version']),identical_input=body(0),actor=actor,wo=a,allocation_delta=0,receipt_delta=0,audit_delta=0)
    with ThreadPoolExecutor(2) as pool: answers=list(pool.map(lambda _:request(coll,body(1)),range(2)))
    assert sorted(x[0] for x in answers)==[200,409]; r2=next(x[1] for x in answers if x[0]==200);action=coll+'/'+r2['id']+'/decision'
    keys=[str(uuid4()),str(uuid4())]
    with ThreadPoolExecutor(2) as pool: answers=list(pool.map(lambda k:request(action,dec,signer,k),keys))
    assert sorted(x[0] for x in answers)==[200,409],answers
    win=next(i for i,x in enumerate(answers) if x[0]==200); approved=answers[win][1];assert ok(action,dec,signer,keys[win])==approved
    assert approved==ok(coll+'/'+r2['id']) and approved['status']=='Approved' and approved['version']==1
    assert approved['requested_by']==actor and approved['decided_by']==reviewer and approved['scrap_approval_id'] and approved['decided_at']
    fresh=approved['new_unit_id']; old=src[1]; assert fresh!=old['unit_id'] and approved['new_serial']!=old['serial'] and approved['new_barcode']!=old['barcode']
    for mode in ('barcode','serial'):
        for token,status in [(old[mode],'Scrapped'),(approved['new_'+mode],'Created')]:
            unit,=ok(path+'/units?'+urlencode({'q':token}))['items']; assert unit['unit_status']==status and unit['replacements'][0]['id']==r2['id']
    assert ok(other)['total']==0 and verdicts()==score and tuple(map(int,state().split('|')))==tuple(int(x)+1 for x in counts.split('|'))
    assert sql(f"SELECT model_revision_id,route_version_id FROM production.units WHERE id='{fresh}'")=='1|3'
    r3=ok(coll,body(2));action=coll+'/'+r3['id']+'/decision'
    for field,table,where in [('barcode','engineering.identity_series',"code='DEMO-E2E'"),('serial','production.serial_counters',"namespace='DEMO-1P'")]:
        saved=sql(f'SELECT next_base FROM {table} WHERE {where}');sql(f'UPDATE {table} SET next_base=last_base+1 WHERE {where}');st=state()
        denied(field+' exhausted',409,action,dec,signer);assert state()==st and ok(coll+'/'+r3['id'])==r3;sql(f'UPDATE {table} SET next_base={saved} WHERE {where}')
    # Force a barcode collision *after* serial reservation to exercise full transaction rollback.
    saved=sql("SELECT next_base FROM engineering.identity_series WHERE code='DEMO-E2E'"); sql("UPDATE engineering.identity_series SET next_base=1 WHERE code='DEMO-E2E'")
    st=state(); denied('barcode collision after serial reservation',409,action,dec,signer); assert state()==st and ok(coll+'/'+r3['id'])==r3
    sql(f"UPDATE engineering.identity_series SET next_base={saved} WHERE code='DEMO-E2E'; UPDATE planning.production_orders SET status='Closed' WHERE id='{a}'")
    st=state(); denied('WO closed while pending',409,action,dec,signer); assert state()==st and ok(coll+'/'+r3['id'])==r3
    assert sql("SELECT count(*) FROM mes.audit_events WHERE action='planning.decide_replacement'")=='2'
    if check_actor:
        sessions={}
        for name,host,field in [('demo-ppic',maker,'requested_by'),('demo-quality',signer,'decided_by')]:
            session=ok('session/actor',None,host)
            assert session==dict(user_id=approved[field],login_name=name,display_name=sql(f"SELECT display_name FROM mes.users WHERE login_name='{name}'"))
            perms=ok('session/permissions',None,host)
            assert isinstance(perms,list) and 'planning.release' in perms and all(isinstance(s,str) for s in perms)
            sessions[name]=session
        assert sessions['demo-ppic']['user_id']!=sessions['demo-quality']['user_id']
        assert proof['self decision']==[403,'{"error":"REPLACEMENT_SELF_DECISION"}']
        sql("UPDATE mes.users SET active=false WHERE login_name='demo-quality'")
        for case,host in [('inactive',signer),('unset',origin(None,'mes-api.exe')),('unknown',origin('qa-unknown','mes-core.exe'))]:
            sessions[case]=ok('session/actor',None,host)
            assert sessions[case]==dict(user_id=None,login_name=None,display_name=None) and ok('session/permissions',None,host)==[]
        proof_output=dict(session_actor=sessions)
    else: proof_output={}
    if check_recovery: proof_output['recovery']=recovery
    evidence.write_text(json.dumps(dict(candidate={f:sha256((exe/f).read_bytes()).hexdigest() for f in ('mes-core.exe','mes-api.exe')},approved=approved,rejected=rejected,atomic_requests=[200,409],atomic_decisions=[200,409],target_runs_passes_before_after=score,refusals=proof,**proof_output),indent=2),encoding='utf8')
print('PASS',evidence)
