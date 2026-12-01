"""Focused 0058 -> 0061 upgrade on private PG18. Synthetic DB only; no browser needed."""
from contextlib import ExitStack
from hashlib import sha256
from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request,urlopen
from uuid import uuid4
import json,os,subprocess,sys,time

old,exe,pg,out=map(Path,sys.argv[1:]);assert __debug__ and not out.exists()
h=run_path(str(Path(__file__).with_name('station-fixture-runs.py')));call,port,ready,service,root=[h[x] for x in ('call','port','ready','service','ROOT')]
with TemporaryDirectory(prefix='mes-rule-history-') as tmp, ExitStack() as stack:
    work=Path(tmp);n=port();cluster=work/'pg';log=stack.enter_context((work/'services.log').open('wb'));dsn=f'postgres://qa@127.0.0.1:{n}/rqa'
    env=dict(os.environ,PGHOST='127.0.0.1',PGPORT=str(n),PGUSER='qa',PGDATABASE='rqa',MES_CORE_DATABASE_URL=dsn,MES_WEB_TRACE_DATABASE_URL=dsn,MES_DATA_DIR=tmp)
    for k in ('PGOPTIONS','MES_PUBLIC_DEMO','MES_DEMO_DATABASE_URL'):env.pop(k,None)
    call([pg/'initdb','-A','trust','-U','qa','--locale=C','--encoding=UTF8','-D',cluster],env)
    subprocess.run([str(pg/'pg_ctl'),'-D',str(cluster),'-l',str(work/'pg.log'),'-o',f'-h 127.0.0.1 -p {n}','-w','start'],env=env,stdout=log,stdin=subprocess.DEVNULL,check=True,timeout=60)
    stack.callback(call,[pg/'pg_ctl','-D',cluster,'-m','fast','-w','stop'],env);call([pg/'createdb','rqa'],env)
    ps=[pg/'psql','-XqAt','-v','ON_ERROR_STOP=1'];sql=lambda q:call(ps,env,q).stdout.strip()
    call([*ps,'-f',root/'dist/database/mes-demo.sql'],env);call([old/'mes-core.exe','migrate'],env)
    A=int(sql('SELECT min(id) FROM mes.sites'));B=int(sql("INSERT INTO mes.sites(code,name) VALUES('QA-B','QA B') RETURNING id"));ids={};hosts={}
    sql(f"INSERT INTO portal.order_site SELECT id,{A} FROM planning.production_orders");wo=sql('SELECT id FROM planning.production_orders ORDER BY id LIMIT 1');base=f'access/sites/{A}/notification-rules'
    role=sql("INSERT INTO mes.roles(code,name) VALUES('QD','QA observer') RETURNING id");sql(f"INSERT INTO mes.role_permissions SELECT {role},id FROM mes.permissions WHERE code IN ('notification.stock.read','notification.engineering.read','replacement.read')")
    mg=sql("INSERT INTO mes.roles(code,name) VALUES('QM','QA manager') RETURNING id");sql(f"INSERT INTO mes.role_permissions SELECT {mg},id FROM mes.permissions WHERE code='routing.manage'")
    for a in ('pic','boss','otherpic','mgr','outsider'):
        site=B if a=='outsider' else A;ids[a]=sql(f"INSERT INTO mes.users(login_name,display_name) VALUES('qa-{a}','QA {a}') RETURNING id");sql(f"INSERT INTO portal.account(user_id,site_id) VALUES('{ids[a]}',{site});INSERT INTO mes.user_role_scopes(user_id,site_id,role_id) VALUES('{ids[a]}',{site},{role})")
        if a in ('mgr','outsider'):sql(f"INSERT INTO mes.user_role_scopes(user_id,site_id,role_id) VALUES('{ids[a]}',{site},{mg})")
    sql(f"UPDATE portal.account SET manager_id='{ids['boss']}' WHERE user_id='{ids['pic']}'")
    for key in ('QA-OLD','QA-A','QA-SECOND'):
        sql(f"INSERT INTO warehouse.stock_lots VALUES('{key}','SEAL','QA bin',10,0);INSERT INTO portal.lot_site VALUES('{key}',{A},now()+interval '1 day')")
    def start(sc,pkg,a):
        p=port();core=a=='mgr';u=f'http://127.0.0.1:{p}/api/v1/';service(sc,pkg/('mes-core.exe' if core else 'mes-api.exe'),['serve'] if core else [],dict(env,MES_LOCAL_ACTOR='qa-'+a,MES_CORE_PORT=str(p),MES_PORT=str(p)),log);ready(u+('processes' if core else 'health'));hosts[a]=u
    def http(a,path,data=None,status=200,key=None):
        req=Request(hosts[a]+path,None if data is None else json.dumps(data).encode(),{'Content-Type':'application/json','Idempotency-Key':key or str(uuid4())});
        try:
            with urlopen(req,timeout=30) as res:code=res.status;v=json.load(res)
        except HTTPError as err:code=err.code;v=err.read().decode()
        assert code==status,(a,path,code,v);return v
    def save(c,prior=None,expect=200):return http('mgr',base,dict(config=c,id=prior['id'] if prior else str(uuid4()),version=prior['version'] if prior else 0,reason='QA'),expect)
    def qty(key,v):sql(f"UPDATE warehouse.stock_lots SET on_hand={v} WHERE lot_code='{key}'")
    def box(a):return http(a,'inbox?page_size=100')
    cfg=dict(name='Lot',state='active',menu='warehouse/raw-material/stock',source='stock.available',unit='pcs',operator='lt',value=10,object_key='QA-OLD',recipient='pic',pic_id=ids['pic'],priority='normal',escalate_minutes=1)
    woc=dict(cfg,menu='work-order',source='wo.status',unit='status',operator='eq',value='Closed',object_key=wo)
    with ExitStack() as pre:
        for name in ('pic','mgr'):start(pre,old,name)
        legacy=save(cfg);qty('QA-OLD',9);first,=box('pic')['items'];oldpath='inbox/'+first['id'];marked=http('pic',oldpath+'/read',{});save(woc,legacy);http('pic',oldpath,status=404)
    call([exe/'mes-core.exe','migrate'],env);call([exe/'mes-core.exe','migrate'],env)
    assert sql('SELECT max(version) FROM _sqlx_migrations')=='61'
    for a in ids:start(stack,exe,a)
    restored=http('pic',oldpath);assert all(restored[k]==v for k,v in marked.items()) and restored['matched_rule_ids']==[legacy['id']];assert box('pic')['unread']==0
    cfg=dict(cfg,object_key='QA-A');a=save(cfg);bb=dict(id=str(uuid4()),version=0,config=dict(cfg,menu='warehouse',name='Overview'),reason='QA replay');kb=str(uuid4());b=http('mgr',base,bb,key=kb);assert http('mgr',base,bb,key=kb)==b
    sql("BEGIN;UPDATE warehouse.stock_lots SET on_hand=9 WHERE lot_code='QA-A';SET CONSTRAINTS ALL IMMEDIATE;ROLLBACK");assert box('pic')['unread']==0
    qty('QA-A',9);first=box('pic');assert (first['total'],first['unread'])==(2,1);shared=next(i for i in first['items'] if i['object_key']=='QA-A');assert set(shared['matched_rule_ids'])=={a['id'],b['id']}
    hits=[x for x in http('mgr',base+'/history')['items'] if x['rule_id'] in (a['id'],b['id'])];assert len(hits)==2 and all(x['message_ids']==[shared['id']] for x in hits)
    qty('QA-A',9);assert box('pic')==first;qty('QA-A',10);qty('QA-A',9);second=box('pic');assert (second['total'],second['unread'])==(3,2)
    # Backdate only the synthetic episode clock, then let the independent server worker run.
    sql(f"UPDATE portal.rule_episode SET started_at=now()-interval '61 seconds' WHERE rule_id IN ('{a['id']}','{b['id']}')");end=time.monotonic()+30
    while box('boss')['total']==0:
        assert time.monotonic()<end;time.sleep(.5)
    alarm=box('boss');assert alarm['unread']==alarm['total']==1 and set(alarm['items'][0]['matched_rule_ids'])=={a['id'],b['id']}
    subpath='inbox/'+shared['id'];seen=http('pic',subpath+'/read',{});canonical=a if a['id']==shared['rule_id'] else b;save(dict(woc,pic_id=ids['otherpic']),canonical);retained=http('pic',subpath);assert retained==seen and box('pic')['unread']==1;http('otherpic',subpath,status=404)
    # Different thresholds, objects and effective recipients have independent delivery.
    threshold=save(dict(cfg,value=8));obj=save(dict(cfg,object_key='QA-SECOND'));person=save(dict(cfg,pic_id=ids['otherpic']));qty('QA-A',7);qty('QA-SECOND',9);controls=box('pic');assert controls['total']==5 and controls['unread']==3;assert box('otherpic')['total']==1 and box('outsider')['total']==0
    assert all(any(x['rule_id']==r['id'] for x in controls['items']) for r in (threshold,obj));assert box('otherpic')['items'][0]['rule_id']==person['id']
    for path in (subpath,oldpath):http('outsider',path,status=404);http('outsider',path+'/read',{},404)
    sql(f"UPDATE mes.user_role_scopes SET revoked_at=now() WHERE user_id='{ids['pic']}' AND role_id={role}");assert box('pic')['total']==0
    for path in (subpath,oldpath):http('pic',path,status=404);http('pic',path+'/read',{},404)
    sql(f"INSERT INTO mes.user_role_scopes(user_id,site_id,role_id) VALUES('{ids['pic']}',{A},{role})");assert http('pic',oldpath)==restored and http('pic',subpath)==retained
    # Scoped model/route without a recipe is not a recipe connection. A bound draft
    # recipe connects the catalogue, but cannot yet match its released Function Plan filter.
    model=sql("INSERT INTO engineering.model_revisions(model_id,revision) SELECT min(id),31000 FROM engineering.product_models RETURNING id");sql(f"INSERT INTO portal.model_site VALUES({model},{A})");rv=sql(f"INSERT INTO engineering.route_versions(model_revision_id,revision,code) VALUES({model},1,'QA-SOURCE') RETURNING id")
    def sources(actor='mgr',site=A):return {s['id']:s for s in http(actor,f'access/sites/{site}/notification-rules/catalog')['sources']}
    initial=sources();assert initial['route.status']['ready'] and not initial['recipe.revision']['ready'] and not initial['function.revision']['ready'];assert initial['recipe.revision']['readiness_code']=='SCOPED_RECIPE_STEP_REQUIRED'
    fc=dict(cfg,menu='system/function',source='function.revision',operator='gte',value=0,unit='revision',object_key=None);before=http('mgr',base+'/preview',dict(config=fc));assert before['match_status']=='not_connected' and not before['matches'];assert 'SOURCE_SCOPE_REQUIRED' in save(fc,expect=422)
    rec=sql("INSERT INTO engineering.recipe_versions(recipe_id,revision,config_mode) SELECT min(id),31000,'FEATURE_ONLY' FROM engineering.recipes RETURNING id");sql(f"INSERT INTO engineering.route_steps(route_version_id,position,process_id,recipe_version_id) SELECT {rv},1,min(id),{rec} FROM engineering.process_definitions")
    after=sources();assert after['function.revision']['readiness']=='connected' and after['recipe.revision']['ready'] and not sources('outsider',B)['function.revision']['ready'];pv=http('mgr',base+'/preview',dict(config=fc));assert pv['match_status']=='no_visible_match' and pv['matches']==[];save(fc)
    rp=dict(fc,source='recipe.revision',menu='set-parameter/resep',object_key=rec);observed=http('mgr',base+'/preview',dict(config=rp));assert observed['match_status']=='matched' and observed['matches'][0]['value']==31000
    evidence=dict(legacy_read_before_edit=marked,legacy_after_edit_http=404,after_upgrade=restored,aliases=hits,first_alert=shared,counts=[[first['total'],first['unread']],[second['total'],second['unread']]],escalated=alarm,retained_after_source_edit=retained,independent_controls=controls,other_recipient=box('otherpic'),cross_site=box('outsider'),revoked_detail_http=404,readiness=[initial['function.revision'],after['function.revision']],previews=[before,pv,observed],sha256={f:sha256((exe/f).read_bytes()).hexdigest() for f in ('mes-core.exe','mes-api.exe')});out.write_text(json.dumps(evidence,indent=2),encoding='utf8')
print('PASS personal delivery, retention and source readiness',out)
