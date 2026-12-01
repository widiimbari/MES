"""Exercise the real core HTTP editor and inert list reader on a private PG18 cluster."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4
from runpy import run_path

h = run_path(str(Path(__file__).with_name('station-fixture-runs.py')))
call, port, ready, service, root = (h[k] for k in ('call','port','ready','service','ROOT'))
p = argparse.ArgumentParser(description=__doc__)
for n in ('core','postgres_bin','evidence'): p.add_argument(n,type=Path)
a=p.parse_args()
core, pg=a.core.resolve(), a.postgres_bin.resolve()
if not __debug__: p.error('assertions required')
with tempfile.TemporaryDirectory(prefix='mes-wo-power-check-') as d, ExitStack() as stack:
    work=Path(d); cluster=work/'pgdata'; log=stack.enter_context((work/'log').open('wb')); pgport=port()
    env=dict(os.environ,PGHOST='127.0.0.1',PGPORT=str(pgport),PGUSER='mesqa',PGDATABASE='funcaudit',
             MES_CORE_DATABASE_URL=f'postgres://mesqa@127.0.0.1:{pgport}/funcaudit',MES_LOCAL_ACTOR='demo-ppic')
    call([pg/'initdb','-D',cluster,'-U','mesqa','-A','trust','--locale=C','--encoding=UTF8'],env)
    subprocess.run([str(pg/'pg_ctl'),'-D',str(cluster),'-l',str(work/'pg.log'),'-o',f'-h 127.0.0.1 -p {pgport}','-w','start'],
                   env=env,stdin=subprocess.DEVNULL,stdout=log,stderr=log,check=True,timeout=60)
    stack.callback(call,[pg/'pg_ctl','-D',cluster,'-m','fast','-w','stop'],env)
    call([pg/'createdb','funcaudit'],env)
    psql=[pg/'psql','-XqAt','-v','ON_ERROR_STOP=1']
    sql=lambda text:call(psql,env,text).stdout.strip()
    call([*psql,'-f',root/'dist/database/mes-demo.sql'],env)
    call([core,'migrate'],env); call([core,'migrate'],env)
    # Both WOs pin the same released route and recipe; identity must therefore come from the WO.
    sql("""DO $$ DECLARE base engineering.route_versions%rowtype; rt int; actor uuid; wo text; BEGIN
      SELECT * INTO STRICT base FROM engineering.route_versions WHERE code='DEMO-E2E' AND revision=1;
      SELECT id INTO STRICT actor FROM mes.users WHERE login_name='demo-ppic';
      rt:=(engineering.route_draft(jsonb_build_object('model_id',base.model_revision_id,'base',base.id))->>'id')::int;
      UPDATE engineering.route_steps SET step_settings=step_settings||'{"function_software":"powerchecksoftware"}',flow_control=1
       WHERE id=(SELECT id FROM engineering.route_steps WHERE route_version_id=rt AND recipe_version_id IS NOT NULL ORDER BY position LIMIT 1);
      PERFORM engineering.edit_route(jsonb_build_object('route',rt,'version',0,'action','release'));
      FOREACH wo IN ARRAY ARRAY['QA-POWER-A','QA-POWER-B'] LOOP
        PERFORM planning.create_work_order(jsonb_build_object('order_no',wo,'model_revision_id',base.model_revision_id,
          'route_version_id',rt,'quantity',1,'identity_series','DEMO-E2E'),uuidv7(),actor);
      END LOOP;
    END $$;""")
    wid=lambda name:sql(f"SELECT id FROM planning.production_orders WHERE order_no='{name}'")
    wa,wb=wid('QA-POWER-A'),wid('QA-POWER-B'); rt=sql(f"SELECT route_version_id FROM planning.production_orders WHERE id='{wa}'")
    step,recipe=sql(f"SELECT id,recipe_version_id FROM engineering.route_steps WHERE route_version_id={rt} AND step_settings->>'function_software'='powerchecksoftware'").split('|')
    other=sql(f"SELECT id FROM engineering.route_steps WHERE route_version_id={rt} AND id<>{step} ORDER BY position LIMIT 1")
    def master(): return sql(f"SELECT encode(sha256(convert_to(engineering.recipe_detail({recipe})::text,'UTF8')),'hex')")
    before=master(); before_runs=sql('SELECT count(*) FROM production.process_runs')
    def origin(actor):
        n=port(); service(stack,core,['serve'],dict(env,MES_CORE_PORT=str(n),MES_LOCAL_ACTOR=actor),log)
        u=f'http://127.0.0.1:{n}'; ready(u+'/api/v1/processes'); return u
    sql("INSERT INTO mes.users(login_name,display_name) VALUES ('qa-power-read','QA active user without edit grant')")
    base=origin('demo-ppic'); denied=origin('qa-power-read')
    def request(wo,body=None,*,host=base,key=None,ver=None,sid=step):
        u=f'{host}/api/v1/planning/work-orders/{wo}/steps/{sid}/power-check'+('' if ver is None else '?revision='+str(ver))
        q=Request(u,method='GET' if body is None else 'PUT',data=None if body is None else json.dumps(body).encode(),
                  headers={'Content-Type':'application/json','Idempotency-Key':str(key or uuid4())})
        try:
            with urlopen(q,timeout=8) as x:return x.status,json.load(x)
        except HTTPError as x:return x.code,json.loads(x.read())
    def sim(wo,rev=None):
        cmd=[core,'simulate-plan',wo,step]+([] if rev is None else [str(rev)])
        return json.loads(call(cmd,env,'').stdout)
    def save(v,rows):return dict(expected_revision=v,rows=rows)
    def content(i,**fields):return dict(run_index=i,fields=fields)
    def ok(result):assert result[0]==200,result;return result[1]
    assert ok(request(wa))['revision']==0 and ok(request(wb))['rows']==[]
    x=content(20,POINTNAME='QA A',POWERFACTOR='0.50L',ACURRERR='1',ACURRERRUP='0.0250',ACURRERRDOWN='-0.0150'); y=content(5,POINTNAME='QA awal',PULSECONSTANT='0000')
    key=uuid4(); r1=ok(request(wa,save(0,[x,y]),key=key)); assert r1==dict(wo_id=wa,step_id=int(step),revision=1,rows=[y,x]); assert ok(request(wa,save(0,[x,y]),key=key))==r1
    assert request(wb,save(0,[x,y]),key=key)[0]==409 and ok(request(wb))['revision']==0
    copied=ok(request(wb,save(0,ok(request(wa,ver=1))['rows']))); assert copied['wo_id']==wb and copied['rows']==r1['rows']
    z=content(20,POINTNAME='QA B',ERRORLIMITUP=''); b1=ok(request(wb,save(copied['revision'],[z])))
    assert ok(request(wa))==r1 and ok(request(wb))==b1 and sim('QA-POWER-B')['power_check']==b1
    assert request(wa,save(1,[]),host=denied)==(403,{'error':'Permission denied'})
    assert request(wa,save(0,[]))==(409,{'error':'POWER_CHECK_REVISION_CONFLICT'})
    assert request(wa,save(1,[x,x]))[0]==422 and request(wa,save(1,[content(1,RESULT='PASS')]))[0]==422
    assert request(wa,save(1,[content(1,POINTNAME=4)]))[0]==422
    for bad in [dict(AVOLERR='1'),dict(AVOLERR='1',AVOLERRUP='-2',AVOLERRDOWN='-1'),dict(AVOLERR='1',AVOLERRUP='NaN',AVOLERRDOWN='0')]:
        assert request(wa,save(1,[content(1,**bad)]))==(422,{'error':'INVALID_POWER_CHECK'})
    assert request(wa,sid=other)[0]==422 and request(wa,save(1,[]),sid=other)[0]==422
    assert request(wa,sid=2147483647)[0]==404 and request(wa,ver=999)[0]==404
    moved=content(2,**x['fields']); replacement=content(8,POINTNAME='QA edit'); r2=ok(request(wa,save(1,[replacement,moved]))); assert r2['rows']==[moved,replacement]
    r3=ok(request(wa,save(2,[replacement]))); assert r3['rows']==[replacement] and ok(request(wa,ver=1))==r1
    for rev,expected in [(1,r1),(2,r2),(3,r3),(None,r3)]:
        v=sim('QA-POWER-A',rev); assert v['power_check']==expected and v['simulation']==dict(status='CONFIGURATION_PREVIEW',events=[])
    with ThreadPoolExecutor(2) as pool: results=list(pool.map(lambda val:request(wa,save(3,[val])),[x,y]))
    assert sorted(c for c,_ in results)==[200,409] and ok(request(wa))['revision']==4
    assert ok(request(wb))==b1 and sim('QA-POWER-B')['power_check']==b1
    cleared=ok(request(wa,save(4,[]))); assert sim('QA-POWER-A')['power_check']==cleared and cleared['rows']==[]
    sql(f"UPDATE planning.production_orders SET status='InProduction' WHERE id='{wa}'")
    assert request(wa,save(5,[y]))==(409,{'error':'POWER_CHECK_WO_LOCKED'})
    # A schema-valid list exceeds the ordinary command limit even with only two fields.
    capacity=[content(i,POINTNAME='X'*512,FUNPLANNAME='Y'*512) for i in range(255,-1,-1)]
    large=save(b1['revision'],capacity); body_bytes=len(json.dumps(large).encode())
    assert body_bytes>256*1024
    stored=ok(request(wb,large)); assert stored['rows']==capacity[::-1] and stored['revision']==b1['revision']+1
    assert ok(request(wb,ver=stored['revision']))==stored
    assert request(wb,save(stored['revision'],capacity+[content(256,POINTNAME='Z')]))==(422,{'error':'INVALID_POWER_CHECK'})
    assert ok(request(wb))==stored
    other_command=Request(base+'/api/v1/engineering/routes/edit',method='POST',data=json.dumps(large).encode(),headers={'Content-Type':'application/json'})
    try:
        urlopen(other_command,timeout=8).close(); raise AssertionError('Unrelated command accepted oversized body')
    except HTTPError as err: assert err.code==413,err.code
    assert sql("SELECT count(*) FROM mes.command_receipts WHERE command='engineering.wo_power_check'")=='8'
    assert sql("SELECT count(*) FROM mes.audit_events WHERE action='engineering.wo_power_check'")=='8'
    assert master()==before and sql('SELECT count(*) FROM production.process_runs')==before_runs
    evidence=dict(core_sha256=hashlib.sha256(core.read_bytes()).hexdigest(),migration=sql('SELECT max(version) FROM _sqlx_migrations'),
                  fixture='synthetic; isolated PostgreSQL 18',wo_a=wa,wo_b=wb,same_route=int(rt),same_recipe=int(recipe),
                  revision_one=r1,revision_two=r2,second_wo=b1,permission=403,stale_revision=409,concurrent_writers=[200,409],
                  replay_no_duplicate=True,committed_receipts=8,committed_audits=8,copy_from_explicit_revision=True,master_recipe_digest=before,process_runs_added=0,
                  capacity=dict(rows=256,fields_per_row=2,chars_per_field=512,body_bytes=body_bytes,put=200,get_revision=200,too_many_rows=422,other_command=413),
                  historical_preview_exact=True,checks='create/edit/delete/reorder/clear, two WOs, ordered readback, historical revision, unsupported step, negative input, closed WO')
    a.evidence.write_text(json.dumps(evidence,indent=2)+'\n',encoding='utf-8'); print('PASS: Power Check round-trip, revision preview, two-WO isolation, authorization, conflicts and replay')
