"""Fresh private PG18: upgrade the fixed 0059 and exercise the real attribute command without a portal."""
import json,os,subprocess,sys
from contextlib import ExitStack
from hashlib import sha256,sha384
from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request,urlopen
from uuid import uuid4

old,exe,pg,out=map(Path,sys.argv[1:]);assert __debug__ and not out.exists()
h=run_path(str(Path(__file__).with_name('station-fixture-runs.py')));call,port,ready,service,root=[h[x] for x in ('call','port','ready','service','ROOT')]
with TemporaryDirectory(prefix='mes-draft-sources-') as d, ExitStack() as stack:
    work=Path(d);n=port();cluster=work/'pg';log=stack.enter_context((work/'services.log').open('wb'));dsn=f'postgres://qa@127.0.0.1:{n}/sourceqa'
    env=dict(os.environ,PGHOST='127.0.0.1',PGPORT=str(n),PGUSER='qa',PGDATABASE='sourceqa',MES_CORE_DATABASE_URL=dsn,MES_WEB_TRACE_DATABASE_URL=dsn,MES_DATA_DIR=d)
    for k in ('PGOPTIONS','MES_PUBLIC_DEMO','MES_DEMO_DATABASE_URL'):env.pop(k,None)
    call([pg/'initdb','-A','trust','-U','qa','--locale=C','--encoding=UTF8','-D',cluster],env)
    subprocess.run([str(pg/'pg_ctl'),'-D',str(cluster),'-l',str(work/'pg.log'),'-o',f'-h 127.0.0.1 -p {n}','-w','start'],env=env,stdout=log,stdin=subprocess.DEVNULL,check=True,timeout=60)
    stack.callback(call,[pg/'pg_ctl','-D',cluster,'-m','fast','-w','stop'],env);call([pg/'createdb','sourceqa'],env)
    ps=[pg/'psql','-XqAt','-v','ON_ERROR_STOP=1'];sql=lambda q:call(ps,env,q).stdout.strip()
    call([old,'migrate'],env);base=sql("SELECT encode(checksum,'hex') FROM _sqlx_migrations WHERE version<=59 ORDER BY version");assert len(base.splitlines())==59
    A=int(sql("INSERT INTO mes.sites(code,name) VALUES('SRC-A','Source fixture A') RETURNING id"));B=int(sql("INSERT INTO mes.sites(code,name) VALUES('SRC-B','Source fixture B') RETURNING id"));ids={};hosts={}
    def role(code,*permissions):
        num=sql(f"INSERT INTO mes.roles(code,name) VALUES('{code}','QA') RETURNING id");wanted=','.join("'"+p+"'" for p in permissions);sql(f"INSERT INTO mes.role_permissions SELECT {num},id FROM mes.permissions WHERE code IN({wanted})");return num
    manager=role('SRC_MANAGER','routing.manage');writer=role('SRC_WRITER','planning.edit','planning.delete')
    def acct(name,site):
        ids[name]=sql(f"INSERT INTO mes.users(login_name,display_name) VALUES('{name}','QA {name}') RETURNING id");sql(f"INSERT INTO portal.account(user_id,site_id) VALUES('{ids[name]}',{site})")
    def grant(name,site,role):sql(f"INSERT INTO mes.user_role_scopes(user_id,site_id,role_id) VALUES('{ids[name]}',{site},{role})")
    for name,site in [('mgr',A),('pic',A),('peer',A),('foreign',B),('mgrB',B),('writer',A)]:acct(name,site)
    grant('mgr',A,manager);grant('mgrB',B,manager);sql(f"INSERT INTO mes.portal_role_grants VALUES('{ids['writer']}',{writer})")
    def host(sc,name,binary):
        p=port();core=binary.name=='mes-core.exe';url=f'http://127.0.0.1:{p}/api/v1/';service(sc,binary,['serve'] if core else [],dict(env,MES_LOCAL_ACTOR=name,MES_CORE_PORT=str(p),MES_PORT=str(p)),log);ready(url+('processes' if core else 'health'));hosts[name]=url
    def http(name,path,data=None,key=None):
        req=Request(hosts[name]+path,None if data is None else json.dumps(data).encode(),{'Content-Type':'application/json','Idempotency-Key':key or str(uuid4())})
        try:
            with urlopen(req,timeout=15) as r:return r.status,json.load(r)
        except HTTPError as e:return e.code,e.read().decode()
    def expect(code,*args):
        c,res=http(*args);assert c==code,(args,c,res);return res
    route='planning/work-order-attributes';src='wo_attribute.field_count';rules=f'access/sites/{A}/notification-rules';rulesB=f'access/sites/{B}/notification-rules'
    with ExitStack() as pre:
        host(pre,'mgr',old);before=expect(200,'mgr',rules+'/catalog')
    previous={m['path']:m for m in before['menus'] if not m['sources']};assert len(previous)==18
    call([exe/'mes-core.exe','migrate'],env);call([exe/'mes-core.exe','migrate'],env);assert sql('SELECT max(version) FROM _sqlx_migrations')=='60';assert sql("SELECT encode(checksum,'hex') FROM _sqlx_migrations WHERE version<=59 ORDER BY version")==base
    assert sql("SELECT encode(checksum,'hex') FROM _sqlx_migrations WHERE version=60")==sha384((root/'services/runtime/migrations/0060_wo_attribute_signal.sql').read_bytes()).hexdigest()
    assert sql("SELECT count(*) FROM portal.wo_attribute_scope")=='0' and sql("SELECT count(*) FROM mes.role_permissions g JOIN mes.permissions p ON p.id=g.permission_id WHERE p.code='notification.wo_attribute.read'")=='0'
    reader=role('SRC_FIELD_OBSERVER','notification.wo_attribute.read');grant('pic',A,reader);grant('mgr',A,reader);grant('foreign',B,reader)
    for name in ids:host(stack,name,exe/('mes-core.exe' if name=='mgr' else 'mes-api.exe'))
    def cat(name='mgr',site_rules=rules):return expect(200,name,site_rules+'/catalog')
    def menus(c):return {m['path']:m for m in c['menus']}
    def ready_flag(c):return next(s['ready'] for s in c['sources'] if s['id']==src)
    c0=cat();m0=menus(c0);assert set(m0)==set(menus(before));assert not ready_flag(c0)
    def baseconf(menu):return dict(name='QA '+menu,menu=menu,state='draft',source=None,unit=None,value=None,operator=None,recipient='pic',priority='normal')
    def payload(c,i=None,v=0):return dict(id=i or str(uuid4()),config=c,version=v,reason='synthetic source test')
    cases={};rowids={};assert len({m0[p]['gap_code'] for p in previous})==18
    for path in previous:
        m=m0[path];assert m['gap_code'] and m['gap'];draft=baseconf(path);item=expect(200,'mgr',rules,payload(draft));rowids[path]=item['id'];p=expect(200,'mgr',rules+'/preview',dict(config=draft));assert p['gap_code']==m['gap_code'] and not p['matches'];assert 'INVALID_NOTIFICATION_RULE' in expect(422,'mgr',rules,payload(dict(draft,state='active'),item['id'],1));cases[path]=dict(before='DRAFT_ONLY',gap_code=m['gap_code'],prerequisite=m['gap'],draft_id=item['id'],activation_without_source=422)
    for p in previous:
        if p!=route:
            rejected=dict(baseconf(p),state='active',source='wo.status',operator='eq',value='Draft',unit='status');assert 'INVALID_NOTIFICATION_RULE' in expect(422,'mgr',rules,payload(rejected,rowids[p],1));cases[p]['unrelated_source_activation']=422
    assert {r['config']['menu']:r['id'] for r in expect(200,'mgr',rules)['items']}==rowids
    attr=expect(200,'writer',route);count=len(attr['fields']);cfg=dict(baseconf(route),state='active',source=src,operator='gt',unit='field',value=count,pic_id=ids['pic']);id_=rowids[route]
    assert 'SOURCE_SCOPE_REQUIRED' in expect(422,'mgr',rules,payload(cfg,id_,1));assert 'INVALID_NOTIFICATION_RULE' in expect(422,'mgr',rules,payload(dict(cfg,unit='pcs'),id_,1))
    sql(f"INSERT INTO portal.wo_attribute_scope(site_id,evidence_ref,valid_until) VALUES({A},'signed synthetic catalogue assignment',now()+interval '1 day')");bound=cat();assert ready_flag(bound) and menus(bound)[route]['gap_code'] is None and not menus(bound)[route]['gap'];assert not ready_flag(cat('mgrB',rulesB))
    assert 'SOURCE_SCOPE_REQUIRED' in expect(422,'mgrB',rulesB,payload(dict(cfg,pic_id=ids['foreign'])))
    expect(200,'mgr',rules,payload(cfg,id_,1));e_count=lambda:int(sql(f"SELECT count(*) FROM portal.events WHERE rule_id='{id_}'"));assert e_count()==0
    preview=expect(200,'mgr',rules+'/preview',dict(config=dict(cfg,operator='gte')));assert preview['gap_code'] is None and preview['matches']==[{'object_key':'wo-attribute-catalog','value':count,'recipients':[{'user_id':ids['pic'],'reason':'pic'}]}] and e_count()==0
    def field(label):return dict(key='qa_signal_field',label=label,kind='text',required=False)
    changes=[]
    def write(action,body,v,code=200,key=None):
        k=key or str(uuid4());res=expect(code,'writer',route,dict(action=action,version=v,**body),k);changes.append(dict(key=k,status=code,version=res['version'] if code==200 else None,fields=len(res['fields']) if code==200 else None,events=e_count()));return res,k
    v=attr['version'];sql("CREATE FUNCTION public.qa_fail_attr() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'QA_ABORT';END$$;CREATE CONSTRAINT TRIGGER qa_fail_attr AFTER INSERT ON mes.audit_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN(NEW.action='planning.configure_work_order_attributes') EXECUTE FUNCTION public.qa_fail_attr()")
    _,retry=write('field',{'field':field('One')},v,409);assert e_count()==0 and expect(200,'writer',route)==attr;sql('DROP TRIGGER qa_fail_attr ON mes.audit_events')
    added,k=write('field',{'field':field('One')},v,key=retry);assert e_count()==1;replay,_=write('field',{'field':field('One')},v,key=k);assert replay==added and e_count()==1
    rename,_=write('field',{'field':field('Two')},added['version']);assert e_count()==1
    rm,_=write('remove_field',{'key':'qa_signal_field'},rename['version']);assert len(rm['fields'])==count and e_count()==1
    again,_=write('field',{'field':field('Again')},rm['version']);assert e_count()==2
    inbox=expect(200,'pic','inbox');assert inbox['total']==inbox['unread']==2;items=inbox['items'];assert all(x['source']==src and x['menu']==route and x['site_id']==A and x['value']==count+1 and x['order_id'] is None and x['request_id'] is None for x in items)
    for actor in ('foreign','peer','mgr','writer'):
        assert expect(200,actor,'inbox')['total']==0;expect(404,actor,'inbox/'+items[0]['id']);expect(404,actor,'inbox/'+items[0]['id']+'/read',{})
    seen=expect(200,'pic','inbox/'+items[1]['id']+'/read',{});assert seen['read_at'] and expect(200,'pic','inbox')['unread']==1
    events=json.loads(sql(f"SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at) FROM portal.events e WHERE rule_id='{id_}'"));assert all(x['initial_targets']=={ids['pic']:'pic'} for x in events)
    sql(f"UPDATE mes.user_role_scopes SET revoked_at=now() WHERE user_id='{ids['pic']}' AND role_id={reader}");expect(404,'pic','inbox/'+seen['id']);assert expect(200,'pic','inbox')['total']==0
    grant('pic',A,reader);assert expect(200,'pic','inbox/'+seen['id'])['read_at']==seen['read_at']
    sql(f"UPDATE portal.wo_attribute_scope SET valid_until=now()-interval '1 minute' WHERE site_id={A}");assert not ready_flag(cat()) and expect(200,'mgr',rules+'/preview',{'config':cfg})['matches']==[];assert expect(200,'pic','inbox')['total']==0
    expired,_=write('remove_field',{'key':'qa_signal_field'},again['version']);assert e_count()==2;assert 'SOURCE_SCOPE_REQUIRED' in expect(422,'mgr',rules,payload(cfg,id_,2))
    cases[route].update(after='TRANSACTION_VERIFIED_WITH_BINDING',source=src,unit='field',permission='notification.wo_attribute.read');
    for p in previous:
        if p!=route:cases[p]['after']='DRAFT_ONLY'
    evidence=dict(before=len(previous),cases=cases,binary_sha256={k:sha256((exe/k).read_bytes()).hexdigest() for k in ('mes-core.exe','mes-api.exe')},migrations_verified=60,initial_fields=count,preview=preview,commands=changes,events=events,inbox=items,read_mark=seen['read_at'],other_site_items=0,revoked_item_status=404,expired_ready=False,expired_events=e_count());out.write_text(json.dumps(evidence,indent=2),encoding='utf8')
print('PASS 18 paths; one real source change/recovery, 17 draft only;',out)
