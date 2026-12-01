"""Retain pre-upgrade messages for their original recipient while any original basis is valid."""
from contextlib import ExitStack
from hashlib import sha256,sha384
from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request,urlopen
from uuid import uuid4
import json,os,subprocess,sys

old,new,pg,out=map(Path,sys.argv[1:]);assert __debug__ and not out.exists()
h=run_path(str(Path(__file__).with_name('station-fixture-runs.py')));call,port,ready,service,root=[h[x] for x in ('call','port','ready','service','ROOT')]
with TemporaryDirectory(prefix='mes-inbox-bases-') as tmp, ExitStack() as stack:
    d=Path(tmp);n=port();cluster=d/'pg';log=stack.enter_context((d/'services.log').open('wb'));dsn=f'postgres://qa@127.0.0.1:{n}/basisqa'
    env=dict({k:v for k,v in os.environ.items() if not k.upper().startswith(('PG','MES_','QA_BASELINE_'))},PGHOST='127.0.0.1',PGPORT=str(n),PGUSER='qa',PGDATABASE='basisqa',MES_CORE_DATABASE_URL=dsn,MES_WEB_TRACE_DATABASE_URL=dsn,MES_DATA_DIR=tmp)
    call([pg/'initdb','-A','trust','-U','qa','--locale=C','--encoding=UTF8','-D',cluster],env)
    subprocess.run([str(pg/'pg_ctl'),'-D',str(cluster),'-l',str(d/'pg.log'),'-o',f'-h 127.0.0.1 -p {n}','-w','start'],env=env,stdout=log,stdin=subprocess.DEVNULL,check=True,timeout=60)
    stack.callback(call,[pg/'pg_ctl','-D',cluster,'-m','fast','-w','stop'],env);call([pg/'createdb','basisqa'],env)
    ps=[pg/'psql','-XqAt','-v','ON_ERROR_STOP=1'];sql=lambda q:call(ps,env,q).stdout.strip();call([old/'mes-core.exe','migrate'],env)
    ledger="SELECT version,encode(checksum,'hex') FROM _sqlx_migrations WHERE success ORDER BY version";was=sql(ledger).splitlines();assert len(was) in (61,62)
    A=int(sql("INSERT INTO mes.sites(code,name) VALUES('A','QA A') RETURNING id"));B=int(sql("INSERT INTO mes.sites(code,name) VALUES('B','QA B') RETURNING id"));ids={};hosts={};roles={};notes={}
    for p in ('notification.material.read','replacement.read','routing.manage'):
        roles[p]=sql(f"INSERT INTO mes.roles(code,name) VALUES('qa-{p}','QA') RETURNING id");sql(f"INSERT INTO mes.role_permissions SELECT {roles[p]},id FROM mes.permissions WHERE code='{p}'")
    def grant(who,site,p):sql(f"INSERT INTO mes.user_role_scopes(user_id,site_id,role_id) VALUES('{ids[who]}',{site},{roles[p]})")
    for who in ('recipient','owner','mgr','successor','foreign'):
        site=B if who=='foreign' else A;uid=ids[who]=sql(f"INSERT INTO mes.users(login_name,display_name) VALUES('qa-{who}','QA {who}') RETURNING id");sql(f"INSERT INTO portal.account(user_id,site_id) VALUES('{uid}',{site})")
        for perm in (('routing.manage',) if who=='mgr' else ('notification.material.read','replacement.read')):grant(who,site,perm)
    def delegation(active):
        end='1 hour' if active else '-1 hour';sql(f"UPDATE portal.account SET delegate_id='{ids['recipient']}',valid_from=now()-interval '2 hours',valid_until=now()+interval '{end}' WHERE user_id='{ids['owner']}'")
    delegation(True);sql(f"INSERT INTO portal.site_policy(site_id,pic_id) VALUES({A},'{ids['recipient']}')")
    wo=sql("INSERT INTO planning.production_orders(order_no,status) VALUES('QA-WO','Draft') RETURNING id");sql(f"INSERT INTO portal.order_site VALUES('{wo}',{A})")
    def start(sc,pkg):
        for who in ('mgr','recipient','successor','foreign'):
            p=port();url=f'http://127.0.0.1:{p}/api/v1/';hosts[who]=url;core=who=='mgr';service(sc,pkg/('mes-core.exe' if core else 'mes-api.exe'),['serve'] if core else [],dict(env,MES_LOCAL_ACTOR='qa-'+who,MES_PORT=str(p),MES_CORE_PORT=str(p)),log);ready(url+('processes' if core else 'health'))
    def http(who,path,data=None,expect=200):
        req=Request(hosts[who]+path,None if data is None else json.dumps(data).encode(),{'Content-Type':'application/json','Idempotency-Key':str(uuid4())})
        try:
            with urlopen(req,timeout=25) as r:code=r.status;val=json.load(r)
        except HTTPError as e:code=e.code;val=e.read().decode()
        assert code==expect,(who,path,code,val);return val
    base=f'access/sites/{A}/notification-rules';box=lambda who:http(who,'inbox?page_size=100');hist=lambda:http('mgr',base+'/history')
    records={};rules={};original={};marks={}
    def create_case(name,modes,serial):
        mr=records[name]=sql(f"INSERT INTO planning.material_requests(request_no,order_id,production_date,target_qty,created_by) VALUES('QA-{name}','{wo}',current_date,1,'{ids['owner']}') RETURNING id");ruleids=rules[name]=[]
        for j,mode in enumerate(modes):
            rid=f'00000000-0000-4000-8000-{10*serial+j:012d}';ruleids.append(rid)
            cfg=dict(name=name,state='active',menu='planning/work-orders/daily-mr' if j==0 else 'warehouse/raw-material/material-release',source='mr.status',unit='status',operator='eq',value='Cancelled',object_key=mr,recipient='delegate' if mode=='delegate' else 'pic',priority='normal')
            if mode=='explicit-pic':cfg['pic_id']=ids['recipient']
            http('mgr',base,dict(id=rid,config=cfg,version=0,reason='QA synthetic'))
        sql(f"UPDATE planning.material_requests SET cancelled_at=now() WHERE id='{mr}'")
        row,=[x for x in box('recipient')['items'] if x['object_key']==mr];assert row['matched_rule_ids']==ruleids and row['rule_id']==ruleids[0] and row['reason']==('delegate' if modes[0]=='delegate' else 'pic') and row['read_at'] is None
        original[name]=row;return row
    def path(name):return 'inbox/'+original[name]['id']
    def check(stage,allowed,actor='recipient'):
        b=box(actor);want={original[k]['id'] for k in allowed};assert {x['id'] for x in b['items']}==want and b['total']==len(want) and b['unread']==sum(original[k]['read_at'] is None for k in allowed),(stage,b)
        for k,row in original.items():
            if k in allowed:
                assert http(actor,path(k))==row and row in b['items']
                if row['read_at'] is not None:assert http(actor,path(k)+'/read',{})==row
            else:
                http(actor,path(k),expect=404);http(actor,path(k)+'/read',{},404)
        notes[stage]=dict(actor=actor,total=b['total'],unread=b['unread'],details={k:200 if k in allowed else 404 for k in original},ids=sorted(want))
    def fingerprints():
        return {table:sha256(sql(f'SELECT to_jsonb(x)::text FROM portal.{table} x ORDER BY to_jsonb(x)::text').encode()).hexdigest() for table in ('events','rule_dispatch','rule_personal_link','rule_episode','read_marks','notification_rule','config_audit')}
    first='DELEGATE-FIRST';second='PIC-FIRST';only='DELEGATE-ONLY';dynamic='SITE-PIC-AND-DELEGATE'
    with ExitStack() as pre:
        start(pre,old)
        for i,(k,modes) in enumerate(((first,['delegate','explicit-pic']),(second,['explicit-pic','delegate']),(only,['delegate']),(dynamic,['delegate','site-pic'])),1):
            create_case(k,modes,i)
        check('before_read',set(records));
        for k in (first,second,only):original[k]=http('recipient',path(k)+'/read',{});assert original[k]['read_at']
        check('before_expiry',set(records));stored=fingerprints();history=hist();delegation(False);check('before_upgrade_expired',{second});assert fingerprints()==stored
    call([new/'mes-core.exe','migrate'],env);call([new/'mes-core.exe','migrate'],env);now=sql(ledger).splitlines();assert len(now)==63 and now[:len(was)]==was and now[-1]=='63|'+sha384((root/'services/runtime/migrations/0063_inbox_delivery_bases.sql').read_bytes()).hexdigest()
    start(stack,new);check('after_upgrade_expired',{first,second,dynamic});assert fingerprints()==stored and hist()==history
    # The explicit PIC came from the rule's send-time version. Removing a current rule
    # or assigning a new site PIC must not invent a link to the old private message.
    sql(f"UPDATE portal.site_policy SET pic_id='{ids['successor']}' WHERE site_id={A}");check('all_bases_lost_for_dynamic',{first,second});check('new_site_pic',set(),'successor');check('foreign_reader',set(),'foreign');assert fingerprints()==stored
    for perm in ('notification.material.read','replacement.read'):
        sql(f"UPDATE mes.user_role_scopes SET revoked_at=now() WHERE user_id='{ids['recipient']}' AND role_id={roles[perm]} AND revoked_at IS NULL");check('revoked_'+perm,set());grant('recipient',A,perm);check('restored_'+perm,{first,second});assert fingerprints()==stored
    # Re-enable the original owner's delegation, including the delegate-only case.
    delegation(True);check('delegation_restored',set(records));assert fingerprints()==stored and hist()==history
    fresh='POST-UPGRADE';create_case(fresh,['delegate','explicit-pic'],5);original[fresh]=http('recipient',path(fresh)+'/read',{});delegation(False);check('post_upgrade_new_event',{first,second,fresh})
    history_after=hist();assert len(history_after['items'])==len(history['items'])+2 and sum(x['message_ids']==[original[fresh]['id']] for x in history_after['items'])==2
    out.write_text(json.dumps(dict(checks=notes,original=original,upgrade_before_after_fingerprints=stored,preupgrade_history=history,postupgrade_history=history_after,ledger_verified=len(now),source_ledger=len(was),binary_sha256={f:sha256((new/f).read_bytes()).hexdigest() for f in ('mes-core.exe','mes-api.exe')}),indent=2),encoding='utf8')
print('PASS mixed delivery bases, existing & new messages, counts, detail and read',out)
