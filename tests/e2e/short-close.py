"""Short closure 0064: frozen loopback servers and disposable PG18 with synthetic meter runs."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from hashlib import sha256,sha384
from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory
from urllib.request import Request,urlopen
from urllib.error import HTTPError
from http.server import BaseHTTPRequestHandler,HTTPServer
from http.client import RemoteDisconnected
from threading import Thread
from uuid import uuid4
import json,os,subprocess,sys

exe,pg,out=map(Path,sys.argv[1:]);assert __debug__ and not out.exists()
h=run_path(str(Path(__file__).with_name('station-fixture-runs.py')));call,port,service,ready,root=[h[k] for k in ('call','port','service','ready','ROOT')]
proof={'binary_sha256':{n:sha256((exe/n).read_bytes()).hexdigest() for n in ('mes-core.exe','mes-api.exe')},'held':{},'examples':{}}
with TemporaryDirectory(prefix='mes-short-close-') as temp,ExitStack() as stack:
 d=Path(temp);n=port();dsn=f'postgres://qa@127.0.0.1:{n}/shortqa';log=stack.enter_context((d/'services.log').open('wb'));cl=d/'pg'
 env=dict({k:v for k,v in os.environ.items() if not k.upper().startswith(('PG','MES_'))},PGHOST='127.0.0.1',PGPORT=str(n),PGUSER='qa',PGDATABASE='shortqa',MES_CORE_DATABASE_URL=dsn,MES_WEB_TRACE_DATABASE_URL=dsn,MES_DATA_DIR=temp)
 call([pg/'initdb','-U','qa','-A','trust','--locale=C','--encoding=UTF8','-D',cl],env)
 subprocess.run([str(pg/'pg_ctl'),'-D',str(cl),'-l',str(d/'pg.log'),'-o',f'-h 127.0.0.1 -p {n}','-w','start'],env=env,stdin=subprocess.DEVNULL,stdout=log,check=True,timeout=60);stack.callback(call,[pg/'pg_ctl','-D',cl,'-m','fast','-w','stop'],env)
 call([pg/'createdb','shortqa'],env);ps=[pg/'psql','-XqAt','-v','ON_ERROR_STOP=1'];sql=lambda q:call(ps,env,q).stdout.strip();call([*ps,'-f',root/'dist/database/mes-demo.sql'],env)
 manifest=d/'mapping.json'; manifest.write_text(json.dumps([dict(order_id=i,site_code='DEMO-SITE',reference='Synthetic test register') for i in sql("SELECT id FROM planning.production_orders WHERE order_no IN ('WO-DEMO-1P','WO-DEMO-3P','WO-DEMO-E2E')").splitlines()]));call([exe/'mes-core.exe','migrate',manifest],env)
 assert sql("SELECT encode(checksum,'hex') FROM _sqlx_migrations WHERE version=64 AND success")==sha384((root/'services/runtime/migrations/0064_work_order_short_close.sql').read_bytes()).hexdigest();site=int(sql("SELECT id FROM mes.sites WHERE code='DEMO-SITE'"));other=int(sql("INSERT INTO mes.sites(code,name)VALUES('QA-B','Practice B') RETURNING id"))
 assert sql("SELECT count(*) FROM mes.role_permissions rp JOIN mes.permissions p ON p.id=rp.permission_id WHERE p.code LIKE 'short_close.%'")=='0';people={};hosts={}
 def host(login,core=False):
  n=port();url=f'http://127.0.0.1:{n}/api/v1/';service(stack,exe/('mes-core.exe' if core else 'mes-api.exe'),['serve'] if core else [],dict(env,MES_LOCAL_ACTOR=login,MES_PORT=str(n),MES_CORE_PORT=str(n)),log);ready(url+('processes' if core else 'health'));return url
 for who,perms in [('maker',['request','decide']),('signer',['decide']),('warehouse',['warehouse','production']),('production',['production']),('reader',[]),('other',['decide'])]:
  s=other if who=='other' else site;u=people[who]=sql(f"INSERT INTO mes.users(login_name,display_name) VALUES('qa-{who}','Practice {who}') RETURNING id");rid=sql(f"INSERT INTO mes.roles(code,name) VALUES('qa-{who}','Practice') RETURNING id");ls=','.join("'short_close."+p+"'" for p in perms);ls+=',' if ls else ''
  sql(f"INSERT INTO portal.account(user_id,site_id) VALUES('{u}',{s});INSERT INTO mes.role_permissions SELECT {rid},id FROM mes.permissions WHERE code IN ({ls}'planning.read');INSERT INTO mes.user_role_scopes(user_id,site_id,role_id) VALUES('{u}',{s},{rid})");hosts[who]=host('qa-'+who,who=='signer')
 actor=sql("SELECT id FROM mes.users WHERE login_name='demo-ppic'");op=sql('SELECT operator_id FROM production.process_runs WHERE operator_id IS NOT NULL ORDER BY run_no LIMIT 1');
 def http(who,path,b=None,key=None,expected=200):
  req=Request(hosts[who]+path,None if b is None else json.dumps(b).encode(),{'Content-Type':'application/json','Idempotency-Key':str(key or uuid4())});
  try:
   with urlopen(req,timeout=25) as r:status=r.status;result=json.load(r)
  except HTTPError as e:status=e.code;result=json.loads(e.read())
  if b is not None:proof.setdefault('http_commands',[]).append(dict(actor=who,path=path,body=b,status=status,response=result))
  if expected is not None:assert status==expected,(who,path,b,status,result)
  return result if expected is not None else (status,result)
 def finish(wo,offset,count):
  sql(f"""DO $$DECLARE unit record;s record;a record;item bigint;BEGIN
  FOR unit IN SELECT * FROM production.units WHERE order_id='{wo}' ORDER BY primary_barcode OFFSET {offset} LIMIT {count} LOOP
   FOR s IN SELECT st.id,st.position,st.recipe_version_id,b.station_id,g.agent_id,g.id assn,i.id item_id,i.judgement_source,i.code,i.evaluator_id
    FROM engineering.route_steps st JOIN engineering.step_station_bindings b ON b.route_step_id=st.id AND b.active JOIN mes.agent_assignments g USING(station_id)
    JOIN engineering.test_items i ON i.recipe_version_id=st.recipe_version_id WHERE st.route_version_id=unit.route_version_id ORDER BY st.position LOOP
    SELECT * INTO STRICT a FROM mes.admit_run(unit.primary_barcode,s.id,s.station_id,s.agent_id,s.assn,'{op}');IF NOT a.admitted THEN RAISE EXCEPTION 'fixture admission %',a;END IF;
    INSERT INTO quality.test_item_results(run_id,test_item_id,evaluator_id,position,judgement_source,judgement_operator_id,item_code,outcome,actual)
     VALUES(a.run_id,s.item_id,s.evaluator_id,1,s.judgement_source,CASE WHEN s.judgement_source='OPERATOR' THEN '{op}'::uuid END,s.code,'PASS','{{}}') RETURNING id INTO item;
    IF s.position=2 THEN PERFORM mes.save_measurement_batch(item,0::smallint,'{{"schema_version":1,"samples":[{{"point":"ACC-100","sample":1,"value":0.1}}]}}');END IF;
    PERFORM mes.complete_run(a.run_id,'PASS',sha256(convert_to(a.run_id::text,'UTF8')));
   END LOOP;END LOOP;END $$""")
 def setup(label,issued=9,received=9):
  wo=sql(f"SELECT planning.create_work_order('{{\"order_no\":\"LAB-{label}\",\"quantity\":10,\"model_revision_id\":1,\"route_version_id\":3,\"identity_series\":\"DEMO-E2E\"}}',uuidv7(),'{actor}')->>'id'");sql(f"INSERT INTO portal.order_site VALUES('{wo}',{site});SELECT planning.release_work_order('{wo}',0)");finish(wo,0,9)
  mr=sql(f"INSERT INTO planning.material_requests(request_no,order_id,production_date,target_qty,created_by) VALUES('LAB-MR-{label}','{wo}',current_date,10,'{actor}') RETURNING id");sql(f"INSERT INTO planning.material_request_lines VALUES('{mr}','PCB-1P',10);SELECT warehouse.approve_material_request('{mr}','{actor}')");i=sql(f"SELECT warehouse.issue_material('{mr}','{{\"LOT-PCB-1P\":{issued}}}','{people['warehouse']}')->>'id'");sql(f"SELECT production.receive_material('{i}','{{\"LOT-PCB-1P\":{received}}}','{people['production']}')");return wo,mr
 def observe(wo):return {'stock':sql("SELECT on_hand,reserved FROM warehouse.stock_lots WHERE lot_code='LOT-PCB-1P'"),'identity':sql(f"SELECT md5(string_agg(concat_ws('|',u.id,u.primary_barcode,u.bound_serial,s.id,s.serial,s.state),',' ORDER BY u.id)) FROM production.units u JOIN production.serial_reservations s ON s.id=u.serial_reservation_id WHERE u.order_id='{wo}'"),'output':sql(f"SELECT count(*) FROM production.unit_completions c JOIN production.units u ON u.id=c.unit_id WHERE u.order_id='{wo}'"),'requests':sql(f"SELECT count(*) FROM planning.material_requests WHERE order_id='{wo}'"),'runs':sql(f"SELECT count(*) FROM production.process_runs WHERE order_id='{wo}'")}
 def start(wo,mr):
  path=f'planning/work-orders/{wo}/short-close';g=lambda who='maker':http(who,path);snap=g();b=dict(reason='Material unavailable; remaining meter will not be built',mr_id=mr,material='PCB-1P',summary_version=snap['summary_version']);key=str(uuid4());r=http('maker',path+'/requests',b,key);assert r==http('maker',path+'/requests',b,key) and r['status']=='Pending' and g()['order_status'] in ('Released','InProduction');return path,g,snap,r,path+'/requests/'+r['id']+'/decision'
 def decision(v,action='approve'):return dict(decision=action,reason='Practice reviewed',version=0,summary_version=v['summary_version'])
 def held(label,expected,who,path,body=None):proof['held'][label]=[expected,http(who,path,body,expected=expected)]
 def certify(who,side,base,mr,v):return http(who,base+'/materials/'+mr+'/resolution',dict(material='PCB-1P',reason='Unfulfilled supply cancelled for this MR line only',side=side,summary_version=v['summary_version']))
 wo,mr=setup('CLOSE');base,g,first,r,action=start(wo,mr);proof['examples']['before']=first;proof['examples']['pending']=g('signer');assert [first[k] for k in ('target_qty','actual_qty','remaining_qty')]==[10,9,1] and first['blockers']==['MR_RESOLUTION_REQUIRED'],first
 before=observe(wo);assert before['runs']=='36' and before['output']=='9';held('no action permission',403,'reader',action,decision(g()));held('different site',404,'other',base);held('self',403,'maker',action,decision(g()));held('missing signatures',409,'signer',action,decision(g()));w=certify('warehouse','warehouse',base,mr,g());v=g();held('old review',409,'signer',action,decision(first));held('same material signer',403,'warehouse',base+'/materials/'+mr+'/resolution',dict(material='PCB-1P',side='production',reason='Lab',summary_version=v['summary_version']));p=certify('production','production',base,mr,v);assert not g()['blockers'];proof['examples'].update(warehouse=w,production=p,ready=g('signer'))
 b=decision(g());keys=[str(uuid4()),str(uuid4())];
 with ThreadPoolExecutor(2) as pool:res=list(pool.map(lambda k:http('signer',action,b,k,None),keys))
 assert sorted(x[0] for x in res)==[200,409],res;idx=next(i for i,x in enumerate(res) if x[0]==200);final=res[idx][1];hosts['fresh']=host('qa-signer');s=http('fresh',base);assert s['order_status']=='Closed' and s['closure']==final and len(s['requests'])==1;assert http('fresh',action,b,keys[idx])==final
 assert observe(wo)==before and sql(f"SELECT count(*) FROM mes.audit_events WHERE action='planning.short_close' AND changes->'result'->>'id'='{r['id']}' AND changes->'result'->>'status'='Approved'")=='1';proof['examples'].update(approved=final,closed=s);proof.update(parallel=[x[0] for x in res],no_physical_changes=before,decision_audit_count=1)
 unit=sql(f"SELECT id FROM production.units WHERE order_id='{wo}' AND status='Created'");
 for label,q in [('late WO update',f"UPDATE planning.production_orders SET status='InProduction' WHERE id='{wo}'"),('late unit update',f"UPDATE production.units SET status='InProcess' WHERE id='{unit}'"),('late MR',f"UPDATE planning.material_requests SET production_date=current_date WHERE id='{mr}'")]:
  res=call(ps,env,q,expect=False);assert res.returncode and ('IMMUTABLE' in res.stderr.upper() or 'WO_SHORT_CLOSED' in res.stderr),res.stderr;proof['held'][label]=res.stderr.splitlines()[0]
 assert http('fresh',base)==s and http('fresh',base.rsplit('/',1)[0])['status']=='Closed'
 wo,mr=setup('VAR',10,9);base,g,first,r,action=start(wo,mr);assert 'HANDOVER_VARIANCE' in first['blockers'];before=observe(wo);held('physical variance',409,'signer',action,decision(g()));held('variance cannot be waived',409,'warehouse',base+'/materials/'+mr+'/resolution',dict(material='PCB-1P',side='warehouse',reason='Lab',summary_version=g()['summary_version']));assert observe(wo)==before;rej=http('signer',action,decision(g(),'reject'));assert g()['closure'] is None and g()['order_status'] in ('Released','InProduction') and rej['status']=='Rejected';proof['examples'].update(variance=first,rejected=rej)
 finish(wo,9,1);v=g();assert v['actual_qty']==10 and 'HANDOVER_VARIANCE' in v['blockers'];proof['variance_with_all_meters']=[v['actual_qty'],v['materials'][0]['handover_gap']]
 wo,mr=setup('CONTINUE');base=f'planning/work-orders/{wo}/short-close';v=http('maker',base);assert not v['requests'] and v['remaining_qty']==1;finish(wo,9,1);v=http('maker',base);assert v['actual_qty']==10 and 'NO_SHORTFALL' in v['blockers'] and not v['requests'];held('target reached',409,'maker',base+'/requests',dict(mr_id=mr,material='PCB-1P',reason='Lab',summary_version=v['summary_version']));proof['examples']['continued']=v
 wo,mr=setup('STALE');base,g,first,r,action=start(wo,mr);unit=sql(f"SELECT id FROM production.units WHERE order_id='{wo}' AND status='Created'");sql(f"UPDATE production.units SET status='InProcess' WHERE id='{unit}'");v=g();assert 'UNIT_REVIEW_REQUIRED' in v['blockers'];held('source changed',409,'signer',action,decision(v));assert proof['held']['source changed'][1]['error']=='REQUEST_EVIDENCE_CHANGED';proof['examples']['wip']=v
 # Commit through the real server, then drop its HTTP response at the local relay.
 wo,mr=setup('LOST');base,g,first,r,action=start(wo,mr);certify('warehouse','warehouse',base,mr,g());certify('production','production',base,mr,g());body=decision(g());key=str(uuid4());captured=[]
 class Drop(BaseHTTPRequestHandler):
  def do_POST(self):
   captured.append(http('signer',action,json.loads(self.rfile.read(int(self.headers['Content-Length']))),self.headers['Idempotency-Key']));self.close_connection=True
 with HTTPServer(('127.0.0.1',0),Drop) as relay:
  t=Thread(target=relay.handle_request);t.start()
  try:
   with urlopen(Request('http://127.0.0.1:'+str(relay.server_port)+'/',json.dumps(body).encode(),{'Idempotency-Key':key}),timeout=20) as resp:raise AssertionError('Expected lost response')
  except RemoteDisconnected:pass
  finally:t.join(20)
 assert len(captured)==1 and captured[0]['status']=='Approved' and http('fresh',base)['closure']==captured[0]==http('fresh',action,body,key);assert sql(f"SELECT count(*) FROM mes.audit_events WHERE action='planning.short_close' AND changes->'result'->>'id'='{r['id']}' AND changes->'result'->>'status'='Approved'")=='1';proof['dropped_response']={'client':'RemoteDisconnected','server_committed':True,'readback':captured[0],'decision_audit_count':1}
 wo,mr=setup('MISSING');base,g,first,r,action=start(wo,mr);orphan=sql(f"INSERT INTO planning.material_requests(request_no,order_id,production_date,target_qty,created_by) VALUES('NO-RECEIPT','{wo}',current_date,1,'{actor}') RETURNING id");sql(f"INSERT INTO planning.material_request_lines VALUES('{orphan}','PCB-1P',1)");v=g();missing=next(m for m in v['materials'] if m['mr_id']==orphan);assert missing['received'] is None and missing['issued'] is None and 'MATERIAL_EVIDENCE_REQUIRED' in v['blockers'];proof['missing_evidence']=missing
 unit=sql(f"SELECT id FROM production.units WHERE order_id='{wo}' AND status='Created'");appr=sql(f"INSERT INTO mes.approvals(unit_id,requested_by,approved_by,expires_at,action_code,status,reason) VALUES('{unit}','{actor}','{people['signer']}',now()+interval '1 hour','Scrap','Approved','Practice') RETURNING id");sql(f"SELECT mes.record_unit_disposition('{unit}','Scrap','{actor}','Practice','{appr}');SELECT planning.meter_replacement(jsonb_build_object('order_id','{wo}','source_unit_id','{unit}','reason','Practice'),uuidv7(),'{actor}')");v=g();assert 'ACTIVE_REPLACEMENT' in v['blockers'] and not v['closure'];proof['pending_replacement_blockers']=v['blockers']
 held('empty reason',422,'signer',action,dict(decision(v,'reject'),reason=' '));held('MR from another WO',404,'maker',base+'/requests',dict(mr_id=str(uuid4()),material='PCB-1P',reason='Practice',summary_version=v['summary_version']))
 out.write_text(json.dumps(proof,indent=2),encoding='utf8');print('PASS',out)
