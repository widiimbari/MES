"""Called by access-inbox.py --planning-scope in a synthetic PostgreSQL 18 cluster."""
from contextlib import contextmanager

assert old and int(sql('SELECT max(version) FROM _sqlx_migrations'))==56
baseline58=Path(os.environ['QA_BASELINE_0058']);core=exe/'mes-core.exe';manifest=work/'approved.json'
basepath='planning/work-orders';report={};states={}
@contextmanager
def host(binary,login):
    n=port();url=f'http://127.0.0.1:{n}/api/v1/';is_core=binary.name=='mes-core.exe'
    with ExitStack() as processes:
        service(processes,binary,['serve'] if is_core else [],dict(env,MES_LOCAL_ACTOR=login,MES_PORT=str(n),MES_CORE_PORT=str(n)),log);ready(url+('processes' if is_core else 'health'))
        def http(path,data=None):
            req=Request(url+path,None if data is None else json.dumps(data).encode(),{'Content-Type':'application/json','Idempotency-Key':str(uuid4())})
            try:
                with urlopen(req,timeout=10) as res:return res.status,json.load(res)
            except HTTPError as err:return err.code,err.read().decode()
        yield http
def digest(query):return sha256(sql(query).encode()).hexdigest()
def failed(cmd,code):
    result=call([core,*cmd],env,expect=False);assert result.returncode and code in result.stderr and 'WO-DEMO' not in result.stderr,(cmd,result.stderr);return code
def bind_manifest(items):manifest.write_text(json.dumps(items),encoding='utf8');return manifest
def snapshot():
    return {table:digest(f'SELECT to_jsonb(x)::text FROM {table} x ORDER BY to_jsonb(x)::text') for table in ('planning.production_orders','engineering.released_route_steps','production.units','portal.events','portal.read_marks','portal.notification_rule','portal.rule_episode','portal.config_audit','planning.meter_replacements','mes.command_receipts')}
code='WO-DEMO-1P';woid=sql("SELECT id FROM planning.production_orders WHERE order_no='WO-DEMO-1P'")
foreign=sql("SELECT id FROM planning.production_orders WHERE order_no='WO-DEMO-3P'");e2e=sql("SELECT id FROM planning.production_orders WHERE order_no='WO-DEMO-E2E'")
def visibility(http,who):
    st,l=http(basepath+'?order_no='+code);d,detail=http(basepath+'/'+woid);assert st==200
    states[who]=dict(total=l['total'],detail=d);return detail
with host(Path(old),'demo-ppic') as h56:before_detail=visibility(h56,'0056_ppic');assert before_detail['id']==woid
assert failed(['migrate'],'WO_SITE_REMEDIATION_REQUIRED') and sql('SELECT max(version) FROM _sqlx_migrations')=='56'
call([baseline58,'migrate'],env)
ledger="SELECT version,encode(checksum,'hex') FROM _sqlx_migrations WHERE version<=58 ORDER BY version";hist=digest(ledger);assert len(sql(ledger).splitlines())==58
site2=int(sql("INSERT INTO mes.sites(code,name) VALUES('SCOPE-B','Synthetic second site') RETURNING id"));s1=int(sql("SELECT id FROM mes.sites WHERE code='DEMO-SITE'"));ppic=sql("SELECT id FROM mes.users WHERE login_name='demo-ppic'")
# Remove no global grants. Only provision verified fixture profiles and role grants.
def profile(name,site,role):
    who=sql(f"SELECT id FROM mes.users WHERE login_name='{name}'") or sql(f"INSERT INTO mes.users(login_name,display_name) VALUES('{name}','QA') RETURNING id")
    sql(f"INSERT INTO portal.account(user_id,site_id) VALUES('{who}',{site})");grant(who,site,role);return who
def grant(who,site,role):sql(f"INSERT INTO mes.user_role_scopes(user_id,site_id,role_id) SELECT '{who}',{site},id FROM mes.roles WHERE code='{role}'")
profile('demo-ppic',s1,'portal.requester');user_b=profile('qa-existing-b',site2,'portal.viewer')
sql(f"WITH r AS (INSERT INTO mes.roles(code,name) VALUES('qa-manage-scope-b','QA') RETURNING id) INSERT INTO mes.role_permissions SELECT r.id,p.id FROM r,mes.permissions p WHERE code='routing.manage'");grant(user_b,site2,'qa-manage-scope-b')
# Existing verified B binding and active personal rule before the upgrade. It must survive exactly.
sql(f"INSERT INTO portal.order_site VALUES('{foreign}',{site2})");rid=str(uuid4());rules=f'access/sites/{site2}/notification-rules'
with host(baseline58,'demo-ppic') as h58:visibility(h58,'0058_ppic_requester');assert states['0058_ppic_requester']==dict(total=0,detail=404)
with host(baseline58,'qa-existing-b') as h58:
    st,r=h58(rules,dict(id=rid,version=0,reason='QA',config=dict(name='QA continuity',menu='work-order',state='active',source='wo.status',operator='eq',value='Draft',unit='status',priority='normal',recipient='pic',pic_id=user_b,object_key=foreign)));assert st==200,(st,r)
    sql('SELECT portal.rule_tick()');st,box=h58('inbox');item,=box['items'];assert item['rule_id']==rid
    st,marked=h58('inbox/'+item['id']+'/read',{});assert st==200 and marked['read_at'];before_box=h58('inbox');before_rules=h58(rules)
integrity=snapshot();count_maps=sql('SELECT count(*) FROM portal.order_site')
# This fixture's signed-off site assertions are enumerated explicitly, never inferred from a name or user.
entries=[dict(order_id=woid,site_code='DEMO-SITE',reference='synthetic register A/1'),dict(order_id=e2e,site_code='DEMO-SITE',reference='synthetic register A/2')]
rejected={}
for kind,items,err in [('partial',entries[:1],'WO_SITE_REMEDIATION_REQUIRED'),('unknown site',[dict(entries[0],site_code='UNKNOWN'),entries[1]],'INVALID_WO_SITE_MANIFEST'),('duplicate',entries+entries[:1],'INVALID_WO_SITE_MANIFEST'),('contradicts B',entries+[dict(entries[0],order_id=foreign)],'INVALID_WO_SITE_MANIFEST'),('no evidence',[dict(entries[0],reference=' '),entries[1]],'INVALID_WO_SITE_MANIFEST')]:
    rejected[kind]=failed(['migrate',bind_manifest(items)],err);assert sql('SELECT max(version) FROM _sqlx_migrations')=='58' and sql('SELECT count(*) FROM portal.order_site')==count_maps
assert 'WO_SCOPE_READY' in call([core,'preflight-wo',bind_manifest(entries)],env).stdout
assert sql('SELECT count(*) FROM portal.order_site')==count_maps and snapshot()==integrity
call([core,'migrate',manifest],env);call([core,'migrate',manifest],env);after_integrity=snapshot();assert digest(ledger)==hist and after_integrity==integrity
from hashlib import sha384
embedded=sql("SELECT encode(checksum,'hex') FROM _sqlx_migrations WHERE version=59 AND success")
assert embedded==sha384((root/'services/runtime/migrations/0059_planning_read_scope.sql').read_bytes()).hexdigest(), 'Compiled migration differs from candidate source'
bindings=json.loads(sql('SELECT jsonb_agg(to_jsonb(x) ORDER BY order_id) FROM portal.wo_mapping_evidence x'));assert len(bindings)==2
reader=profile('qa-wo-reader',s1,'portal.planning_reader');reader_b=profile('qa-wo-reader-b',site2,'portal.planning_reader')
with host(core,'demo-ppic') as h59:assert visibility(h59,'0059_ppic_requester')==before_detail
with host(exe/'mes-api.exe','qa-wo-reader') as hr:
    assert visibility(hr,'0059_reader_only')==before_detail;assert hr(basepath+'/'+foreign)[0]==404
    assert hr('registers/orders?q='+code)[1]['total']==1
    assert hr(basepath+'/'+woid+'/replacement-access')[0]==404 and hr(basepath+'/'+woid+'/replacements')[0]==404 and hr('inbox')[1]['total']==0
    assert hr('access/session')[1]['sites'][0]['permissions']==['planning.read']
    assert hr(basepath+'/'+woid+'/release',{'version':0})[0]==403
    # A new imported WO with no evidence stays indistinguishable from an unknown UUID.
    unmapped=sql("INSERT INTO planning.production_orders(order_no,status) VALUES('QA-UNMAPPED','Draft') RETURNING id")
    assert hr(basepath+'/'+unmapped)==hr(basepath+'/'+str(uuid4())) and hr(basepath+'?order_no=QA-UNMAPPED')[1]['total']==0
    for binary,argv in [(core,['serve']),(exe/'mes-api.exe',[])]:
        denied=call([binary,*argv],dict(env,MES_CORE_PORT=str(port()),MES_PORT=str(port())),expect=False);assert denied.returncode and 'WO_SITE_REMEDIATION_REQUIRED' in denied.stderr and unmapped not in denied.stderr
    call([core,'migrate',bind_manifest([dict(order_id=unmapped,site_code='SCOPE-B',reference='synthetic import B/2')])],env);assert hr(basepath+'/'+unmapped)[0]==404
with host(core,'qa-wo-reader-b') as hb:
    visibility(hb,'0059_reader_foreign');assert states['0059_reader_foreign']==dict(total=0,detail=404) and hb(basepath+'/'+foreign)[0]==hb(basepath+'/'+unmapped)[0]==200
with host(exe/'mes-api.exe','qa-existing-b') as he:
    after_box=he('inbox')
    for row in after_box[1]['items']:
        if 'matched_rule_ids' in row:assert row.pop('matched_rule_ids')==[rid]
    assert after_box==before_box and he(rules)==before_rules
report.update(legacy_order=woid,checks=states,verified_ledger_1_58=hist,migration_0059_sha384=embedded,before_upgrade=integrity,after_upgrade=after_integrity,rejected=rejected,bindings=bindings,preserved_personal_item=marked['id'],preserved_read_at=marked['read_at'],preserved_active_rule=rid)
evidence.with_suffix('.scope.json').write_text(json.dumps(report,indent=2),encoding='utf8')
