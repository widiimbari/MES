"""Invoked by access-inbox.py --notification-rules after all 0057 assertions on the same cluster."""
import time

rules=f'access/sites/{site}/notification-rules'; history=rules+'/history'; prev=rules+'/preview'
menus={m['path']:m for m in ok('router',rules+'/catalog')['menus']}; negative_start=set(denials)
no('generic foreign manager',403,'router',f'access/sites/{other}/notification-rules');no('generic ordinary account',403,'peer',rules)
def cfg_for(menu,src=None,op=None,val=None,unit=None,**more):
    return dict(dict(menu=menu,name='QA '+menu,state='active' if src else 'draft',source=src,operator=op,value=val,unit=unit,recipient='pic',priority='normal',escalate_minutes=None),**more)
def save(c,prior=None):
    b=dict(config=c,id=prior['id'] if prior else str(uuid4()),version=prior['version'] if prior else 0,reason='QA synthetic'); k=str(uuid4()); row=ok('router',rules,b,k);assert ok('router',rules,b,k)==row;return row
drafts={m:save(cfg_for(m)) for m in menus};assert {r['config']['menu']:r for r in ok('router',rules)['items']}==drafts
st='warehouse/raw-material/stock';cfg_stock=cfg_for(st,'stock.available','lt',10,'pcs',pic_id=ids['boss'],object_key='QA-SCOPE-LOT',priority='high',escalate_minutes=1)
for name,cc in [('no source',dict(cfg_for(next(m for m,v in menus.items() if v['gap'])),state='active')),('wrong unit',dict(cfg_stock,unit='kg')),('wrong field',dict(cfg_stock,source='wo.status')),('expression',dict(cfg_stock,operator='custom')),('unregistered option',dict(cfg_stock,where='custom')),('wrong type',dict(cfg_stock,value='10')),('missing scope',cfg_stock)]:
    no(name,422,'router',rules,dict(id=str(uuid4()),version=0,reason='QA',config=cc))
for p in ('notification.stock.read','notification.engineering.read','notification.quality.read','notification.production.read','notification.material.read','replacement.read','access.audit'):
    role='qa-read-'+p
    sql(f"WITH x AS(INSERT INTO mes.roles(code,name) VALUES('{role}','QA') RETURNING id) INSERT INTO mes.role_permissions SELECT x.id,p.id FROM x,mes.permissions p WHERE p.code='{p}'")
    for n in (('router',) if p=='access.audit' else ('boss','sub','router')):scoped(n,site,role)
    scoped('other',other,role)
account('boss','decider',manager='sub');rule(True,'boss')
def stock(n):sql(f"UPDATE warehouse.stock_lots SET on_hand={n} WHERE lot_code='QA-SCOPE-LOT'")
sql(f"INSERT INTO warehouse.stock_lots VALUES('QA-SCOPE-LOT','SEAL','same location',10,0),('QA-FOREIGN-LOT','SEAL','same location',1,0);INSERT INTO portal.lot_site VALUES('QA-SCOPE-LOT',{site},now()+interval '1 day'),('QA-FOREIGN-LOT',{other},now()+interval '1 day')")
sql(f"INSERT INTO portal.model_site VALUES(1,{site});")
def ev(r):return int(sql(f"SELECT count(*) FROM portal.events WHERE rule_id='{r['id']}'"))
def generic(login,r):return [v for v in ok(login,'inbox?page_size=100')['items'] if v.get('rule_id')==r['id']]
def until(okay):
    end=time.monotonic()+35
    while not okay():
        if time.monotonic()>end:raise AssertionError('server evaluation timed out')
        time.sleep(.4)
before=count(); before_audit=sql('SELECT count(*) FROM portal.config_audit');preview=ok('router',prev,{'config':dict(cfg_stock,operator='lte')});assert len(preview['matches'])==1 and preview['matches'][0]['recipients']==[dict(user_id=ids['boss'],reason='pic')];assert count()==before and sql('SELECT count(*) FROM portal.config_audit')==before_audit
assert not ok('router',prev,{'config':cfg_stock})['matches'];assert not ok('router',prev,{'config':dict(cfg_stock,operator='lte',object_key='QA-FOREIGN-LOT')})['matches']
r=save(cfg_stock,drafts[st]);no('foreign PIC',403,'router',rules,dict(id=str(uuid4()),version=0,reason='QA',config=dict(cfg_stock,pic_id=ids['other'])))
no('stale rule version',409,'router',rules,dict(id=r['id'],version=1,reason='QA',config=cfg_stock))
sql("BEGIN;UPDATE warehouse.stock_lots SET on_hand=8 WHERE lot_code='QA-SCOPE-LOT';SET CONSTRAINTS ALL IMMEDIATE;ROLLBACK");assert ev(r)==0
stock(9);stock(9);first,=generic('boss',r);assert ev(r)==1 and first['order_id'] is None and first['request_id'] is None and first['value']==9
for n in ('peer','sub','other'):assert not generic(n,r)
no('foreign generic detail',404,'other','inbox/'+first['id']);no('foreign mark',404,'other','inbox/'+first['id']+'/read',{});marked=ok('boss','inbox/'+first['id']+'/read',{});assert marked['read_at']
sql("UPDATE portal.lot_site SET verified_until=now()-interval '1 second' WHERE lot_code='QA-SCOPE-LOT'");stock(11);assert not generic('boss',r);stock(7);sql("UPDATE portal.lot_site SET verified_until=now()+interval '1 day' WHERE lot_code='QA-SCOPE-LOT'");stock(7);assert ev(r)==1
stock(10);stock(8);assert ev(r)==2
# Advance only the elapsed episode timestamp for this fixture; the real worker must escalate it.
sql(f"UPDATE portal.rule_episode SET started_at=now()-interval '61 seconds' WHERE rule_id='{r['id']}'");until(lambda:ev(r)==3);escalated,=generic('sub',r);assert escalated['event']=='rule.escalated'
sql(f"UPDATE mes.user_role_scopes SET revoked_at=now() WHERE user_id='{ids['boss']}' AND role_id=(SELECT id FROM mes.roles WHERE code='qa-read-notification.stock.read') AND revoked_at IS NULL");no('revoked generic detail',404,'boss','inbox/'+first['id'])
stock(10);stock(8);assert any(x['rule_id']==r['id'] and x['result']=='NO_ELIGIBLE_RECIPIENT' for x in ok('router',history)['items']);scoped('boss',site,'qa-read-notification.stock.read')
status=save(cfg_for('work-order','wo.status','eq','Released','status',object_key=wo),drafts['work-order']);until(lambda:ev(status)==1);assert generic('boss',status)[0]['order_id']==wo
disabled=save(dict(cfg_stock,state='disabled'),r);num=ev(r);stock(11);stock(6);assert ev(r)==num and ev(status)==1
wo2=sql(f"INSERT INTO planning.production_orders(model_revision_id,route_version_id,planned_qty,material_qty,order_no,expected_date) VALUES(1,3,4,4,'QA-RULE-DUE',NULL) RETURNING id");sql(f"INSERT INTO portal.order_site VALUES('{wo2}',{site})")
due=save(cfg_for('planning/work-orders/drafts','wo.days_to_due','lte',0,'day',object_key=wo2));sql(f"UPDATE planning.production_orders SET expected_date=(now() AT TIME ZONE 'Asia/Jakarta')::date+1 WHERE id='{wo2}'");assert ev(due)==0
sql(f"UPDATE planning.production_orders SET expected_date=(now() AT TIME ZONE 'Asia/Jakarta')::date WHERE id='{wo2}'");assert ev(due)==1
report=save(cfg_for('reports/production/wo','daily.target','gte',4,'meter'));mr=sql(f"INSERT INTO planning.material_requests(request_no,order_id,production_date,target_qty,created_by) VALUES('QA-RULE-MR','{wo2}',(now() AT TIME ZONE 'Asia/Jakarta')::date,4,'{ids['peer']}') RETURNING id");assert generic('boss',report)[0]['value']==4
acc=save(cfg_for('accounts/web/manage','account.changed','eq','changed','event',pic_id=ids['auditor']));assert ev(acc)==0;account('peer','viewer',manager='boss',delegate='sub',starts=yesterday,ends=tomorrow);assert ev(acc)==1 and generic('auditor',acc)[0]['order_id'] is None
deleg=save(cfg_for('planning/work-orders/daily-mr','mr.status','eq','Requested','status',object_key=mr,recipient='delegate'));until(lambda:ev(deleg)==1);assert len(generic('sub',deleg))==1;account('peer','viewer',delegate='sub',starts=expired,ends=yesterday);assert not generic('sub',deleg)
engineering=save(cfg_for('product-model/technics','route.status','eq','Released','status',recipient='assigned_role',role='portal.decider'));until(lambda:ev(engineering)>0);assert generic('boss',engineering) and generic('sub',engineering);assert not generic('other',engineering)
replacement=save(cfg_for('planning/work-orders/drafts','replacement.status','eq','Rejected','status',object_key=rejected_r['id'],pic_id=ids['boss']));until(lambda:ev(replacement)==1);assert generic('boss',replacement)[0]['value']=='Rejected'
private=save(dict(replacement['config'],pic_id=ids['peer']));until(lambda:ev(private)==1);assert not generic('peer',private) and sql(f"SELECT initial_targets FROM portal.events WHERE rule_id='{private['id']}'")=='{}'
for metric in ('daily.fpy','daily.attainment'):
    empty=cfg_for('beranda',metric,'lte',100,'percent',object_key=sql(f"SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date::text||'/{wo2}'"));assert not ok('router',prev,{'config':empty})['matches']
sample=generic('boss',report)[0];before=count();ok('boss','inbox/'+sample['id']+'/read',{});ok('boss','inbox/'+sample['id']);ok('router',rules+'/catalog');assert count()==before
assert sql(f"SELECT count(*) FROM portal.notification_rule WHERE site_id={site} AND config->>'state'='active'")!='0'
if sql("SELECT to_regclass('portal.wo_attribute_scope') IS NOT NULL")=='t':
    sql(f"INSERT INTO portal.wo_attribute_scope(site_id,evidence_ref,valid_until) VALUES({site},'QA approved synthetic catalogue',now()+interval '1 day'); WITH x AS(INSERT INTO mes.roles(code,name) VALUES ('qa-attr-observer','QA') RETURNING id) INSERT INTO mes.role_permissions SELECT x.id,p.id FROM x,mes.permissions p WHERE p.code='notification.wo_attribute.read'");scoped('boss',site,'qa-attr-observer')
catalog=ok('router',rules+'/catalog');sources={s['id']:s for s in catalog['sources']}
# Explicit site bindings exclusively for synthetic records already on this disposable cluster.
sql(f"INSERT INTO portal.order_site SELECT id,{site} FROM planning.production_orders ON CONFLICT DO NOTHING;INSERT INTO portal.model_site SELECT id,{site} FROM engineering.model_revisions ON CONFLICT DO NOTHING")
obs=json.loads(sql(f"SELECT coalesce(jsonb_object_agg(source,item),'{{}}') FROM (SELECT DISTINCT ON(source) source,jsonb_build_object('key',object_key,'value',value) item FROM portal.rule_observation o WHERE site_id={site} AND portal.rule_can_read(CASE WHEN permission='access.audit' THEN '{ids['auditor']}' ELSE '{ids['boss']}' END::uuid,o) ORDER BY source,object_key)a"))
matrix={};by_rule={}
for path,m in menus.items():
    if not m['sources']:matrix[path]={'status':'DRAFT_ONLY','reason':m['gap']};continue
    src=next((s for s in m['sources'] if s in obs),None)
    if src is None:matrix[path]={'status':'NO_FIXTURE','sources':m['sources']};continue
    o=obs[src];target='auditor' if sources[src]['permission']=='access.audit' else 'boss'
    c=cfg_for(path,src,'eq',o['value'],sources[src]['unit'],pic_id=ids[target]);
    if sources[src]['kind']!='event':c['object_key']=o['key']
    row=save(c);matrix[path]={'rule_id':row['id'],'source':src,'actor':target,'status':'PENDING'};by_rule[row['id']]=path
account('peer','viewer');sql(f"INSERT INTO warehouse.packing_links(unit_id,source_version,packing_system,external_product_id,packed_at) SELECT u.id,1,'QA-PACK','QA-RULE-PACK',now() FROM production.units u WHERE u.order_id='{wo}' AND NOT EXISTS(SELECT FROM warehouse.packing_links p WHERE p.unit_id=u.id) ORDER BY u.id LIMIT 1")
until(lambda: int(sql("SELECT count(DISTINCT rule_id) FROM portal.events WHERE rule_id IN ("+','.join("'"+i+"'" for i in by_rule)+")"))==len(by_rule))
for name in ('boss','auditor'):
    page=1
    while True:
        response=ok(name,'inbox?page_size=100&page='+str(page))
        for it in response['items']:
            for rule_id in it.get('matched_rule_ids') or [it.get('rule_id')]:
                if rule_id not in by_rule:continue
                path=by_rule[rule_id];assert matrix[path]['actor']==name and it['source']==matrix[path]['source']
                if it['rule_id']==rule_id:assert it['menu']==path
                matrix[path].update(status='INBOX_VERIFIED',event_id=it['id'],destination_menu=it['menu'],object_key=it['object_key'],value=it['value'])
        if page*100>=response['total']:break
        page+=1
assert not any(m['status']=='PENDING' for m in matrix.values());assert not any(it.get('rule_id') in by_rule for it in box('other')['items'])
out=evidence.with_suffix('.rules.json');out.write_text(json.dumps(dict(upgrade_verified=bool(old),menu_count=len(menus),reread=list(drafts),matrix=matrix,preview=preview,stock=first,escalated=escalated,report=sample,denials={k:denials[k] for k in denials.keys()-negative_start},history=ok('router',history),rules=ok('router',rules),catalog=catalog),indent=2),encoding='utf8')
print('PASS generic',out)
