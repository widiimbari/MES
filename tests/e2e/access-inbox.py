"""Account configuration and personal inbox via HTTP on a disposable PostgreSQL 18 cluster."""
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
from urllib.request import Request, urlopen
from uuid import uuid4

exe, pg, evidence = map(Path,sys.argv[1:4])
browser_hook=sys.argv[4:]
rules_test=browser_hook[:1]==['--notification-rules']
if rules_test:browser_hook=browser_hook[1:]
scope_test=browser_hook[:1]==['--planning-scope']
if scope_test:browser_hook=browser_hook[1:]
if len(browser_hook) not in (0,2):raise SystemExit('Usage: access-inbox.py BIN_DIR POSTGRES_BIN EVIDENCE [PORTAL_DIR BROWSER_RUNNER.mjs]')
h=run_path(str(Path(__file__).with_name('station-fixture-runs.py')))
call,port,ready,service,root=(h[k] for k in ('call','port','ready','service','ROOT'))
if not __debug__: raise RuntimeError('assertions required')
with TemporaryDirectory(prefix='mes-account-inbox-') as d, ExitStack() as stack:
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
    call([*ps,'-f',root/'dist/database/mes-demo.sql'],env)
    old=os.environ.get('QA_BASELINE_0057' if rules_test and not scope_test else 'QA_BASELINE_0056'); base_version=57 if rules_test and not scope_test else 56
    ledger_q=f"SELECT version,encode(checksum,'hex') FROM _sqlx_migrations WHERE success AND version<={base_version} ORDER BY version"
    if old:
        call([old,'migrate'],env);before=sql(ledger_q);assert len(before.splitlines())==base_version
    if scope_test:run_path(str(Path(__file__).with_name('planning-read-upgrade.py')),init_globals=dict(globals()))
    call([exe/'mes-core.exe','migrate'],env);call([exe/'mes-core.exe','migrate'],env)
    if old:assert sql(ledger_q)==before
    assert sql('SELECT max(version) FROM _sqlx_migrations') in (('59','60','61') if scope_test else (('58',) if rules_test else ('57','58')))
    def origin(name,binary):
        n=port(); local=dict(env,MES_PORT=str(n),MES_CORE_PORT=str(n))
        if name is None: local.pop('MES_LOCAL_ACTOR',None)
        else: local['MES_LOCAL_ACTOR']=name
        service(stack,exe/binary,['serve'] if binary=='mes-core.exe' else [],local,log)
        base=f'http://127.0.0.1:{n}/api/v1/';ready(base+('processes' if binary=='mes-core.exe' else 'health'));return base
    site=int(sql('SELECT min(id) FROM mes.sites')); other=int(sql("INSERT INTO mes.sites(code,name) VALUES('IB-B','B') RETURNING id"))
    ids={}; hosts={}; denials={}
    for name,s in [('admin',site),('router',site),('auditor',site),('demo-ppic',site),('other',other)]:
        ids[name]=sql(f"INSERT INTO mes.users(login_name,display_name) VALUES('{name}','QA {name}') ON CONFLICT(login_name) DO UPDATE SET display_name=EXCLUDED.display_name RETURNING id")
        sql(f"INSERT INTO portal.account(user_id,site_id) VALUES('{ids[name]}',{s}) ON CONFLICT(user_id) DO NOTHING");hosts[name]=origin(name,'mes-api.exe' if name=='demo-ppic' else 'mes-core.exe')
    def scoped(name,s,role):sql(f"INSERT INTO mes.user_role_scopes(user_id,site_id,role_id) SELECT '{ids[name]}',{s},id FROM mes.roles WHERE code='{role}'")
    for name,perm in [('admin','access.manage'),('router','routing.manage'),('auditor','access.audit')]:
        sql(f"WITH r AS(INSERT INTO mes.roles(code,name) VALUES ('qa-{name}','QA') RETURNING id) INSERT INTO mes.role_permissions SELECT r.id,p.id FROM r,mes.permissions p WHERE p.code='{perm}'");scoped(name,site,'qa-'+name)
    scoped('other',other,'portal.decider');sql(f"INSERT INTO mes.portal_role_grants VALUES ('{ids['other']}',1)")
    def req(name,path,data=None,key=None):
        q=Request(hosts[name]+path,None if data is None else json.dumps(data).encode(),{'Content-Type':'application/json','Idempotency-Key':str(key or uuid4())})
        try:
            with urlopen(q,timeout=20) as r:return r.status,json.load(r)
        except HTTPError as e:return e.code,e.read().decode()
    def ok(*args):
        c,v=req(*args);assert c==200,(args,c,v);return v
    def no(label,code,*args):
        c,v=req(*args);assert c==code,(label,c,v);denials[label]=[c,v]
    cfg=f'access/sites/{site}/settings'; audit=f'access/sites/{site}/audit'; ver=0
    def change(actor,fields):
        global ver
        b=dict(fields,version=ver,reason='QA assignment');k=str(uuid4());result=ok(actor,cfg,b,k);assert ok(actor,cfg,b,k)==result
        assert result['version']==ver+1; ver+=1
    def account(name,role,manager=None,delegate=None,starts=None,ends=None,enabled=True):
        data=dict(action='account',enabled=enabled,role=role,manager_id=ids.get(manager),delegate_id=ids.get(delegate),valid_from=starts,valid_until=ends)
        if name in ids:data['user_id']=ids[name]
        else:data.update(login_name=name,display_name='QA '+name)
        change('admin',data)
        if name not in ids:
            ids[name]=next(a['user_id'] for a in ok('admin',cfg)['accounts'] if a['login_name']==name);hosts[name]=origin(name,'mes-core.exe')
    def rule(manager,pic):change('router',dict(action='rule',manager=manager,pic_id=ids.get(pic)))
    tomorrow=sql("SELECT (now()+interval '1 day')::text");yesterday=sql("SELECT (now()-interval '1 day')::text");expired=sql("SELECT (now()-interval '2 days')::text")
    account('boss','decider');account('sub','decider');account('peer','viewer');account('demo-ppic','requester','boss');rule(True,'boss')
    sess=ok('boss','access/session');assert 'replacement.decide' in sess['sites'][0]['permissions'] and not sess['legacy_global'] and any(c['status']=='gap' for c in sess['catalog'])
    change('admin',dict(action='account',user_id=ids['peer'],role='viewer',enabled=True,active=False));no('inactive session',403,'peer','access/session');change('admin',dict(action='account',user_id=ids['peer'],role='viewer',enabled=True,active=True))
    no('no access admin',403,'peer',cfg);no('cross site admin',403,'admin',f'access/sites/{other}/settings');no('no audit',403,'admin',audit)
    for label,code,target,role in [('reserved role',422,'peer','access.manage'),('protected administrator',403,'router','decider'),('foreign account',403,'other','decider')]:
        no(label,code,'admin',cfg,dict(action='account',role=role,enabled=True,version=ver,reason='QA',user_id=ids[target]))
    no('cycle',409,'admin',cfg,dict(action='account',role='decider',enabled=True,manager_id=ids['demo-ppic'],version=ver,reason='QA',user_id=ids['boss']))
    no('stale',409,'router',cfg,dict(action='rule',manager=False,pic_id=None,version=0,reason='QA'))
    base='planning/work-orders';w=ok('demo-ppic',base,dict(order_no='QA-INBOX',quantity=3,identity_series='DEMO-E2E',model_revision_id=1,route_version_id=3));wo=w['id'];path=base+'/'+wo;coll=path+'/replacements'
    ok('demo-ppic',path+'/release',{'version':0});units=ok('demo-ppic',path+'/units')['items'];assert len(units)==3
    for u in units:
        uid=u['unit_id'];grant=sql(f"INSERT INTO mes.approvals(unit_id,requested_by,approved_by,expires_at,action_code,status,reason) VALUES ('{uid}','{ids['demo-ppic']}','{ids['boss']}',now()+interval '1 hour','Scrap','Approved','QA') RETURNING id")
        sql(f"SELECT mes.record_unit_disposition('{uid}','Scrap','{ids['demo-ppic']}','QA','{grant}')")
    initial_events=int(sql('SELECT count(*) FROM portal.events'));assert initial_events==(1 if scope_test else 0)
    def count():return int(sql('SELECT count(*) FROM portal.events'))-initial_events
    def submit(i):
        body=dict(source_unit_id=units[i]['unit_id'],reason='QA request');key=str(uuid4());v=ok('demo-ppic',coll,body,key);assert ok('demo-ppic',coll,body,key)==v;return v
    def box(login):return ok(login,'inbox')
    def decide(login,r,action):
        b=dict(version=0,decision=action,reason='QA decision');k=str(uuid4());v=ok(login,coll+'/'+r['id']+'/decision',b,k);assert ok(login,coll+'/'+r['id']+'/decision',b,k)==v;return v
    a=submit(0);rid=a['id'];dpath=coll+'/'+rid;assert count()==1;event,=box('boss')['items'];assert box('boss')['unread']==1 and event['kind']=='action' and event['request_id']==rid
    routing_path=audit.replace('/audit','/routing-audit')
    pending,=ok('auditor',routing_path)['items'];assert (pending['event'],pending['current_status'],pending['status'])==('replacement.requested','Pending','Pending')
    for name in ('admin','auditor','peer','other','sub','demo-ppic'):assert box(name)['total']==0
    assert ok('peer',coll)['total']==0 and all(not u['replacements'] for u in ok('peer',path+'/units')['items']);no('peer detail',404,'peer',dpath);no('foreign units',404,'other',path+'/units');no('foreign WO',404,'other',path);no('foreign list',404,'other',coll)
    assert ok('other',base+'?order_no=QA-INBOX')['total']==0 and ok('other','registers/orders?q=QA-INBOX')['total']==0 and ok('other','registers/units?q=QA-INBOX')['total']==0
    assert ok('boss',path+'/replacement-access')==dict(site_id=site,can_read=True,can_request=False)
    no('foreign global WO release',404,'other',path+'/release',dict(version=1))
    eid='inbox/'+event['id'];no('other inbox detail',404,'peer',eid);no('admin cannot mark personal',404,'admin',eid+'/read',{});ok('boss',eid+'/read',{});assert box('boss')['unread']==0 and ok('boss',dpath)['can_decide'];assert ok('demo-ppic',dpath)['status']=='Pending'
    for name in ('demo-ppic','other'):no(name+' cannot decide',403,name,dpath+'/decision',dict(version=0,decision='approve',reason='QA'))
    assert count()==1
    account('boss','viewer',delegate='sub',starts=expired,ends=yesterday);assert box('boss')['total']==box('sub')['total']==0;assert ok('router',cfg)['undelivered'][0]['event_id']==event['id'];no('revoked link',404,'boss',dpath)
    account('boss','viewer',delegate='sub',starts=yesterday,ends=tomorrow);assert box('sub')['unread']==1 and box('sub')['items'][0]['reason']=='delegate'
    no('old principal decision',403,'boss',dpath+'/decision',dict(version=0,decision='approve',reason='QA'));no('stale decision',409,'sub',dpath+'/decision',dict(version=1,decision='approve',reason='QA'));assert count()==1
    # A failure after the business update and event insert must roll back both.
    sql("CREATE FUNCTION public.qa_abort() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'QA_ROLLBACK'; END$$; CREATE TRIGGER qa_abort BEFORE INSERT ON mes.audit_events FOR EACH ROW WHEN(NEW.action='planning.decide_replacement') EXECUTE FUNCTION public.qa_abort()")
    no('late transaction rollback',409,'sub',dpath+'/decision',dict(version=0,decision='approve',reason='QA'));assert count()==1 and ok('sub',dpath)['status']=='Pending' and len(ok('demo-ppic',path+'/units')['items'])==3
    sql('DROP TRIGGER qa_abort ON mes.audit_events');approved=decide('sub',a,'approve');assert count()==2 and box('sub')['total']==0 and box('demo-ppic')['items'][0]['event']=='replacement.approved';assert box('boss')['items'][0]['kind']=='information'
    rule(True,'sub');account('demo-ppic','requester','sub');b=submit(1);assert box('sub')['total']==1
    account('boss','decider');account('demo-ppic','requester','boss');rule(True,None);assert box('sub')['total']==0 and box('boss')['items'][0]['request_id']==b['id']
    rejected_r=decide('boss',b,'reject');assert count()==4 and rejected_r['new_unit_id'] is None
    finalbox=box('demo-ppic');assert finalbox['total']==2 and finalbox['unread']==2;assert ok('demo-ppic','inbox?page_size=1&page=2')['items'][0]['id']==finalbox['items'][1]['id']
    it=finalbox['items'][0]['id'];mark=ok('demo-ppic','inbox/'+it+'/read',{});assert ok('demo-ppic','inbox/'+it+'/read',{})['read_at']==mark['read_at'];hosts['demo-ppic']=origin('demo-ppic','mes-core.exe');assert box('demo-ppic')['unread']==1
    account('demo-ppic','none',enabled=False);assert box('demo-ppic')['total']==0;no('revoked read',404,'demo-ppic','inbox/'+it);no('revoked by submission',403,'demo-ppic',coll+'/by-submission/'+str(uuid4()))
    configlog=ok('auditor',audit);routes=ok('auditor',audit.replace('/audit','/routing-audit'));assert configlog['total']==ver and routes['total']==4
    hosts['auditor']=origin('auditor','mes-api.exe');assert ok('auditor',routing_path)==routes
    assert {(r['request_id'],r['event'],r['current_status']) for r in routes['items']}=={(req_id,'replacement.'+evt,state) for req_id,state in ((rid,'Approved'),(b['id'],'Rejected')) for evt in ('requested',state.lower())}
    assert all(r['status']==r['current_status'] and 'event_status' not in r for r in routes['items'])
    assert all(row['reason'] and row['actor_id'] and row['after_value'] for row in configlog['items']);no('ordinary account routing audit',403,'peer',audit.replace('/audit','/routing-audit'))
    if scope_test:
        hosts['planning-only']=origin('qa-wo-reader','mes-api.exe');assert ok('planning-only',path)['id']==wo
        assert ok('planning-only',base+'?order_no=QA-INBOX')['items'][0]['id']==wo
        for row in ok('planning-only',path+'/units')['items']:assert not row['replacements']
        no('new WO replacement access',404,'planning-only',path+'/replacement-access');no('new WO replacement detail',404,'planning-only',dpath)
        no('new WO replacement decision',403,'planning-only',dpath+'/decision',dict(version=0,decision='approve',reason='QA'))
        assert box('planning-only')['total']==0
    evidence.write_text(json.dumps(dict(wo=wo,approved=approved['id'],rejected=rejected_r['id'],events=count(),readback=finalbox,audit_count=ver,pending_audit=pending,route_audit=routes,config_audit=configlog,denials=denials,baseline_0056_verified=bool(old) and base_version==56,baseline_0057_verified=bool(old) and base_version==57,baseline_0058_verified=scope_test,session=sess,settings=ok('admin',cfg),sha256={f:sha256((exe/f).read_bytes()).hexdigest() for f in ('mes-core.exe','mes-api.exe')}),indent=2),encoding='utf8')
    if rules_test:run_path(str(Path(__file__).with_name('notification-rules.py')),init_globals=dict(globals()))
    if browser_hook:
        env['MES_PORTAL_DIR']=str(Path(browser_hook[0]).resolve());account('demo-ppic','requester','boss');rule(True,'boss')
        front={name:origin(name,'mes-api.exe').split('/api/')[0] for name in ('demo-ppic','boss','peer','other','admin','router','auditor')}
        fixture=work/'ui-fixture.json'; fixture.write_text(json.dumps(dict(origins=front,actors=ids,wo=wo,order_no='QA-INBOX',site_id=site,scrapped_unit=units[2]['unit_id'])))
        subprocess.run(['node',str(Path(browser_hook[1]).resolve()),str(fixture)],env=env,check=True,timeout=300)
print('PASS',evidence)
