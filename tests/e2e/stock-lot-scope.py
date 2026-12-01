"""Frozen 0061 -> candidate. Single loopback PG18, synthetic permissions and lots; no browser."""
from contextlib import ExitStack
from hashlib import sha256,sha384
from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request,urlopen
from uuid import uuid4
import json,os,subprocess,sys

old,exe,pg,out=map(Path,sys.argv[1:]);assert __debug__ and not out.exists()
h=run_path(str(Path(__file__).with_name('station-fixture-runs.py')));call,port,ready,service,root=[h[x] for x in ('call','port','ready','service','ROOT')]
with TemporaryDirectory(prefix='mes-stock-lots-') as tmp, ExitStack() as stack:
    d=Path(tmp);n=port();cluster=d/'pg';log=stack.enter_context((d/'run.log').open('wb'));dsn=f'postgres://qa@127.0.0.1:{n}/lotqa'
    env=dict(os.environ,PGHOST='127.0.0.1',PGPORT=str(n),PGUSER='qa',PGDATABASE='lotqa',MES_CORE_DATABASE_URL=dsn,MES_WEB_TRACE_DATABASE_URL=dsn,MES_DATA_DIR=tmp)
    for k in ('PGOPTIONS','MES_PUBLIC_DEMO','MES_DEMO_DATABASE_URL'):env.pop(k,None)
    call([pg/'initdb','-A','trust','-U','qa','--locale=C','--encoding=UTF8','-D',cluster],env)
    subprocess.run([str(pg/'pg_ctl'),'-D',str(cluster),'-l',str(d/'pg.log'),'-o',f'-h 127.0.0.1 -p {n}','-w','start'],env=env,stdout=log,stdin=subprocess.DEVNULL,check=True,timeout=60)
    stack.callback(call,[pg/'pg_ctl','-D',cluster,'-m','fast','-w','stop'],env);call([pg/'createdb','lotqa'],env)
    ps=[pg/'psql','-XqAt','-v','ON_ERROR_STOP=1'];sql=lambda q:call(ps,env,q).stdout.strip();call([old/'mes-core.exe','migrate'],env)
    ledger="SELECT encode(checksum,'hex') FROM _sqlx_migrations WHERE version<=61 ORDER BY version";checks=sql(ledger);assert len(checks.splitlines())==61
    A=int(sql("INSERT INTO mes.sites(code,name) VALUES('S-A','QA A') RETURNING id"));B=int(sql("INSERT INTO mes.sites(code,name) VALUES('S-B','QA B') RETURNING id"));ids={};hosts={}
    def role(code,perm):
        r=sql(f"INSERT INTO mes.roles(code,name) VALUES('{code}','QA') RETURNING id");sql(f"INSERT INTO mes.role_permissions SELECT {r},id FROM mes.permissions WHERE code='{perm}'");return r
    observe=role('QA-STK-OBS','notification.stock.read');mg=role('QA-STK-MGR','routing.manage')
    def grant(name,site,r):sql(f"INSERT INTO mes.user_role_scopes(user_id,site_id,role_id) VALUES('{ids[name]}',{site},{r})")
    for name in ('pic','mgr','peer','foreign','multi','global','narrow'):
        site=B if name=='foreign' else A;ids[name]=sql(f"INSERT INTO mes.users(login_name,display_name) VALUES('qa-{name}','QA {name}') RETURNING id");sql(f"INSERT INTO portal.account(user_id,site_id) VALUES('{ids[name]}',{site})")
        if name in ('pic','peer','foreign'):grant(name,site,observe)
    grant('mgr',A,mg)
    sql("INSERT INTO warehouse.materials(code,name,uom) VALUES('QA-P','part','pcs'),('QA-K','weight','kg')")
    lots=['QA61-A','QA61-A0','QA61-B','QA61-EXPIRED','QA61-UNMAPPED','QA61-KG','QA61-0007/+ %']
    for code in lots:
        mat='QA-K' if code.endswith('KG') else 'QA-P';sql(f"INSERT INTO warehouse.stock_lots VALUES('{code}','{mat}','shared label',11,1)")
        if not code.endswith('UNMAPPED'):sql(f"INSERT INTO portal.lot_site VALUES('{code}',{B if code=='QA61-B' else A},now()+interval '{'-1' if code.endswith('EXPIRED') else '1'} day')")
    def start(sc,pkg,name,core=False):
        p=port();hosts[name]=f'http://127.0.0.1:{p}/api/v1/';service(sc,pkg/('mes-core.exe' if core else 'mes-api.exe'),['serve'] if core else [],dict(env,MES_LOCAL_ACTOR='qa-'+name,MES_PORT=str(p),MES_CORE_PORT=str(p)),log);ready(hosts[name]+('processes' if core else 'health'))
    def http(name,path,data=None,expect=200):
        req=Request(hosts[name]+path,None if data is None else json.dumps(data).encode(),{'Content-Type':'application/json','Idempotency-Key':str(uuid4())});
        try:
            with urlopen(req,timeout=15) as resp:code=resp.status;v=json.load(resp)
        except HTTPError as e:code=e.code;v=e.read().decode()
        assert code==expect,(name,path,code,v);return v
    rules=f'access/sites/{A}/notification-rules';reg='registers/stock';alias='warehouse/stock-lots';det=alias+'/detail?';exact=lambda site,lot:det+urlencode(dict(site_id=site,lot_code=lot))
    cfg=dict(name='QA',state='active',menu='warehouse',source='stock.available',unit='pcs',operator='lt',value=10,object_key=lots[0],recipient='pic',pic_id=ids['pic'],priority='normal');rid=str(uuid4())
    with ExitStack() as pre:
        start(pre,old,'pic');start(pre,old,'mgr',True);before=http('pic',reg+'?q=QA61');assert {x['id'] for x in before['items']}==set(lots)
        auth_before=http('pic','access/session');assert not auth_before['legacy_global'] and auth_before['sites']==[dict(code='S-A',permissions=['notification.stock.read'],site_id=A)]
        http('mgr',rules,dict(config=cfg,id=rid,version=0,reason='QA'));sql("UPDATE warehouse.stock_lots SET on_hand=10 WHERE lot_code='QA61-A'");msg,=http('pic','inbox')['items'];assert msg['value']==9
        http('mgr',rules,dict(config=dict(cfg,source=None,unit=None,operator=None,value=None,menu='work-order',object_key=None,state='draft'),id=rid,version=1,reason='QA edit'));sql("UPDATE warehouse.stock_lots SET on_hand=8 WHERE lot_code='QA61-A'")
    call([exe/'mes-core.exe','migrate'],env);assert sql(ledger)==checks;assert sql("SELECT encode(checksum,'hex') FROM _sqlx_migrations WHERE version=62")==sha384((root/'services/runtime/migrations/0062_scoped_stock_lots.sql').read_bytes()).hexdigest()
    for name in ids:start(stack,exe,name,name in ('mgr','foreign'))
    stock=role('QA-STK-REG','warehouse.stock.read');grant('multi',A,stock);grant('multi',B,stock);sql(f"INSERT INTO mes.portal_role_grants VALUES('{ids['global']}',{stock})")
    grant('peer',B,observe) # secondary legacy *notification* scope does not authorize register-wide secondary site reads
    line=sql(f"INSERT INTO mes.lines(site_id,code,name) VALUES({A},'L','QA') RETURNING id");sql(f"INSERT INTO mes.user_role_scopes(user_id,role_id,site_id,line_id) VALUES('{ids['narrow']}',{stock},{A},{line})")
    summary={};primary={lots[0],lots[1],lots[-1]};both=primary|{'QA61-KG','QA61-B'}
    for name,wanted in [('pic',primary),('peer',primary),('multi',both),('foreign',{'QA61-B'}),('mgr',set()),('global',set()),('narrow',set())]:
        v=http(name,reg+'?q=QA61');w=http(name,alias+'?q=QA61');assert {x['id'] for x in v['items']}=={x['lot'] for x in w['items']}==wanted and v['total']==w['total']==len(wanted);summary[name]=sorted(wanted)
        for row in v['items']:assert row['site_id']==(B if row['id']==lots[2] else A)
        page=http(name,reg+'?page_size=1&page=2');assert page['total']==len(wanted) and len(page['items'])==int(len(wanted)>1)
    filters={}
    for suffix in ('?q=QA61-B','?column=0&value=QA61-B','?q=QA61-EXPIRED','?q=QA61-UNMAPPED','?column=1&value=QA-K'):
        res=http('pic',reg+suffix);assert res['total']==0 and not res['items'];filters[suffix]=res['total']
    assert http('pic',reg+'?q=qa61-a')['total']==2
    target='inbox/'+msg['id']+'/stock-lot';hits=http('pic',target);assert hits['lot']==http('pic',exact(A,lots[0])) and hits['message_id']==msg['id'] and hits['sent_value']==9 and hits['lot']['available']==7 and hits['lot']['lot_code']==lots[0]
    assert http('pic',exact(A,lots[-1]))['lot_code']==lots[-1] and http('pic',exact(A,lots[1]))['lot_code']==lots[1]
    for site,key in [(B,lots[0]),(A,'qa61-a'),(A,'QA61-'),(B,lots[2]),(A,lots[3]),(A,lots[4])]:http('pic',exact(site,key),expect=404)
    for name in ('peer','multi','foreign'):http(name,target,expect=404)
    assert http('multi',exact(B,lots[2]))['site_id']==B;http('pic',alias+'/detail?lot_code=QA61-A',expect=400);http('pic',alias+'/detail?site_id=1&lot_code=QA61-A&lot_code=QA61-B',expect=400)
    assert sql('SELECT count(*) FROM portal.read_marks')=='0'
    sql(f"UPDATE mes.user_role_scopes SET revoked_at=now() WHERE user_id='{ids['multi']}' AND site_id={B}");http('multi',exact(B,lots[2]),expect=404);assert http('multi',reg)['total']==len(both)-1
    sql(f"UPDATE mes.user_role_scopes SET revoked_at=now() WHERE user_id='{ids['pic']}' AND role_id={observe}");http('pic',target,expect=404);http('pic',exact(A,lots[0]),expect=404);assert http('pic',reg)['total']==http('pic',alias)['total']==0
    grant('pic',A,observe);assert http('pic',target)==hits;sql("UPDATE portal.lot_site SET verified_until=now() WHERE lot_code='QA61-A'");http('pic',target,expect=404);assert http('pic',reg+'?q=QA61-A')['total']==1
    out.write_text(json.dumps(dict(before=before,fixture_rights=auth_before['sites'],after=summary,denied_filters=filters,target=hits,ambiguous_search_total=2,unread_target_writes=0,revoked_target=404,expired_target=404,sha256={f:sha256((exe/f).read_bytes()).hexdigest() for f in ('mes-core.exe','mes-api.exe')}),indent=2),encoding='utf8')
print('PASS scoped stock register, alias, exact lot & retained message target',out)
