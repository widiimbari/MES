"""Read-only Repair and Laser lookups against private PG18, two synthetic Engineering releases."""
from contextlib import ExitStack
from hashlib import sha256,sha384
from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from urllib.error import HTTPError
from urllib.parse import urlencode
import json,os,sys,subprocess

exe,pg,out=map(Path,sys.argv[1:]);assert __debug__ and not out.exists()
h=run_path(str(Path(__file__).with_name('station-fixture-runs.py')));call,port,service,ready,root=[h[k] for k in ('call','port','service','ready','ROOT')];e={'sha256':{f:sha256((exe/f).read_bytes()).hexdigest() for f in ('mes-api.exe','mes-core.exe')},'http':{}}
with TemporaryDirectory(prefix='mes-stations-') as tmp,ExitStack() as stack:
 d=Path(tmp);log=stack.enter_context((d/'services.log').open('wb'));n=port();dsn=f'postgres://qa@127.0.0.1:{n}/lab';cl=d/'pg'
 env=dict({k:v for k,v in os.environ.items() if not k.upper().startswith(('PG','MES_'))},PGHOST='127.0.0.1',PGPORT=str(n),PGUSER='qa',PGDATABASE='lab',MES_CORE_DATABASE_URL=dsn,MES_WEB_TRACE_DATABASE_URL=dsn,MES_DATA_DIR=tmp)
 call([pg/'initdb','-A','trust','-U','qa','--locale=C','--encoding=UTF8','-D',cl],env);subprocess.run([str(pg/'pg_ctl'),'-D',str(cl),'-l',str(d/'pg.log'),'-o',f'-h 127.0.0.1 -p {n}','-w','start'],env=env,stdout=log,stdin=subprocess.DEVNULL,check=True,timeout=60);stack.callback(call,[pg/'pg_ctl','-D',cl,'-m','fast','-w','stop'],env);call([pg/'createdb','lab'],env)
 ps=[pg/'psql','-XqAt','-v','ON_ERROR_STOP=1'];sql=lambda q:call(ps,env,q).stdout.strip();call([*ps,'-f',root/'dist/database/mes-demo.sql'],env);manifest=d/'maps.json';manifest.write_text(json.dumps([dict(order_id=i,site_code='DEMO-SITE',reference='Synthetic QA map') for i in sql("SELECT id FROM planning.production_orders WHERE order_no IN ('WO-DEMO-1P','WO-DEMO-3P','WO-DEMO-E2E')").splitlines()]));call([exe/'mes-core.exe','migrate',manifest],env)
 assert sql("SELECT encode(checksum,'hex') FROM _sqlx_migrations WHERE version=65 AND success")==sha384((root/'services/runtime/migrations/0065_station_lookup.sql').read_bytes()).hexdigest();assert sql('SELECT count(*) FROM production.laser_jobs')=='0'
 assert sql("SELECT encode(checksum,'hex') FROM _sqlx_migrations WHERE version=66 AND success")==sha384((root/'services/runtime/migrations/0066_laser_scope.sql').read_bytes()).hexdigest()
 assert sql('SELECT count(*) FROM engineering.laser_scope_approvals')=='0'
 site=sql("SELECT id FROM mes.sites WHERE code='DEMO-SITE'");site2=sql("INSERT INTO mes.sites(code,name) VALUES('LAB-B','Lab B') RETURNING id");hosts={}
 for login,s,perms in [('qa-station',site,['repair','laser']),('qa-foreign',site2,['repair','laser']),('qa-none',site,[])]:
  uid=sql(f"INSERT INTO mes.users(login_name,display_name) VALUES('{login}','Practice') RETURNING id");sql(f"INSERT INTO portal.account VALUES('{uid}',{s})");role=sql(f"INSERT INTO mes.roles(code,name) VALUES('{login}','QA') RETURNING id");
  for kind in perms:sql(f"INSERT INTO mes.role_permissions SELECT {role},id FROM mes.permissions WHERE code='production.{kind}_station.read'")
  sql(f"INSERT INTO mes.user_role_scopes(user_id,site_id,role_id) VALUES('{uid}',{s},{role})");p=port();core=login=='qa-none';service(stack,exe/('mes-core.exe' if core else 'mes-api.exe'),['serve'] if core else [],dict(env,MES_PORT=str(p),MES_CORE_PORT=str(p),MES_LOCAL_ACTOR=login),log);hosts[login]=f'http://127.0.0.1:{p}/api/v1/';ready(hosts[login]+('processes' if core else 'health'))
 def get(label,path,query=None,login='qa-station',want=200):
  path='production/'+path+('?' + urlencode(query) if query else '')
  try:
   with urlopen(hosts[login]+path,timeout=10) as r:code=r.status;v=json.load(r);assert r.headers['Cache-Control']=='no-store'
  except HTTPError as x:code=x.code;v=x.read().decode();v=json.loads(v) if v.startswith('{') else v
  assert code==want,(label,code,v);e['http'][label]=dict(path=path,login=login,status=code,response=v);return v
 R='repair-station/lookup';L='laser-station/lookup';Q='repair-station/cases';J='laser-station/jobs';assert not get('baseline_jobs_empty',J)['items'];actor=sql("SELECT id FROM mes.users WHERE login_name='demo-ppic'");op=sql('SELECT operator_id FROM production.process_runs WHERE operator_id IS NOT NULL ORDER BY run_no LIMIT 1')
 def setup(name,model,route,series,profile):
  w=sql(f"SELECT planning.create_work_order(jsonb_build_object('order_no','QA-{name}','quantity',2,'model_revision_id',{model},'route_version_id',{route},'identity_series','{series}'),uuidv7(),'{actor}')->>'id'");sql(f"INSERT INTO portal.order_site VALUES('{w}',{site});SELECT planning.release_work_order('{w}',0)")
  (u,bar,serial),(u2,bar2,serial2)=[line.split('|') for line in sql(f"SELECT id,primary_barcode,bound_serial FROM production.units WHERE order_id='{w}' ORDER BY primary_barcode").splitlines()];step=sql(f'SELECT id FROM engineering.route_steps WHERE route_version_id={route} AND position=1');laser=sql(f'SELECT id FROM engineering.route_steps WHERE route_version_id={route} AND position=3');run=sql(f"SELECT run_id FROM mes.admit_run('{bar}',{step},1,(SELECT agent_id FROM mes.agent_assignments WHERE id=1),1,'{op}')");sql(f"SELECT mes.complete_run('{run}','TEST_NG',sha256(convert_to('{run}','UTF8')))");case=sql(f"INSERT INTO quality.defects(unit_id,run_id,defect_code_id,status,notes) VALUES('{u}','{run}',1,'Open','Synthetic finding {name}') RETURNING id");job=sql(f"INSERT INTO production.laser_jobs(code,order_id,step_id,station_id,profile_id,plan_required,reference) VALUES('QA-JOB-{name}','{w}',{laser},3,{profile},false,'Practice assignment {name}') RETURNING id")
  # Same serial and generic binding on both sides. Revision B cannot borrow A's scope.
  for params,phase in [({'job_id':job},'pick'),({'job_id':job,'scan':serial2},'scan')]:
   v=get('unapproved_'+name+'_'+phase,L,params); assert (v['status'],v['reason'],v['unit'])==('held','LASER_SCOPE_UNVERIFIED',None)
  sql(f"INSERT INTO engineering.laser_scope_approvals(site_id,model_revision_id,route_id,step_id,station_id,profile_id,approved_by,approved_at,approval_ref) VALUES({site},{model},{route},{laser},3,{profile},'{fixture_signer}',now(),'SYNTHETIC ONLY {name}')")
  return dict(wo=w,failed=u,barcode=bar,failed_serial=serial,serial=serial2,case=case,job=job,step=int(step),laser=int(laser),profile=int(profile),run=run)
 fixture_signer=sql("INSERT INTO mes.users(login_name,display_name) VALUES('qa-scope-fixture','Synthetic scope fixture') RETURNING id")
 a=setup('A',1,3,'DEMO-E2E',1);initial=[get('repair_A_before_release',R,{'case_id':a['case']}),get('laser_A_before_release',L,{'job_id':a['job'],'scan':a['serial']})];assert initial[0]['status']=='review' and initial[1]['status']=='matched',initial
 m=sql('INSERT INTO engineering.model_revisions(model_id,revision,specification) SELECT model_id,2,specification FROM engineering.model_revisions WHERE id=1 RETURNING id');sql(f'''SELECT engineering.release_model_bom({m},'[{{"material":"PCB-1P","per_meter":1}}]',engineering.bom_version({m}))''');route=sql(f"SELECT engineering.route_draft(jsonb_build_object('base',3,'model_id',{m}))->>'id'");profile=sql("INSERT INTO engineering.station_operation_profiles(code,revision,operation_mode,execution_owner) VALUES('QA-NEXT',2,'MANUAL','AGENT_EXECUTED') RETURNING id");sql(f"UPDATE engineering.station_operation_profiles SET status='Released',content_sha256=sha256('QA-NEXT') WHERE id={profile}")
 # Only synthetic Engineering draft bindings are edited; both releases remain immutable.
 laserstep=sql(f'SELECT id FROM engineering.route_steps WHERE route_version_id={route} AND position=3');plan=dict(id='QA-B-PLAN',name='QA B Laser',english='QA B Laser',protocol='370000',points=[],commands=[],frames=[])
 sql(f"SELECT engineering.save_function_plan(jsonb_build_object('route',{route},'step',{laserstep},'version',0,'plan','{json.dumps(plan)}'::jsonb))")
 sql(f"UPDATE engineering.step_station_bindings b SET operation_profile_id={profile} FROM engineering.route_steps st WHERE st.id=b.route_step_id AND st.route_version_id={route} AND st.position IN (1,3);SELECT engineering.edit_route(jsonb_build_object('route',{route},'version',1,'action','release'))");sql(f"INSERT INTO engineering.identity_series(code,model_revision_id,serial_namespace,barcode_prefix,digits,next_base,last_base,first_base) VALUES('QA-B',{m},'DEMO-1P','QA-B-',5,1,99,1)");b=setup('B',m,route,'QA-B',profile);sql(f"UPDATE production.laser_jobs SET plan_required=true WHERE id='{b['job']}'");draft=sql(f"SELECT engineering.route_draft(jsonb_build_object('base',{route},'model_id',{m}))->>'id'");assert sql(f'SELECT status FROM engineering.route_versions WHERE id={draft}')=='Draft'
 def fp():return {t:sha256(sql(f'SELECT to_jsonb(x)::text FROM {t} x ORDER BY to_jsonb(x)::text').encode()).hexdigest() for t in ('production.units','production.unit_identifiers','production.serial_reservations','production.process_runs','production.repair_actions','production.unit_events','production.step_passes','production.unit_completions','warehouse.print_jobs','quality.defects','quality.test_item_results','mes.audit_events','mes.command_receipts','engineering.released_route_steps','production.laser_jobs')}
 def with_approvals():return dict(fp(),laser_scope_approvals=sql('SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM engineering.laser_scope_approvals a'))
 # An active, genuinely pinned functional-test binding and a correct WO serial are insufficient.
 sql(f"UPDATE production.laser_jobs SET step_id={a['step']},station_id=1 WHERE id='{a['job']}'")
 assert sql(f"SELECT active FROM engineering.route_binding_state WHERE route_step_id={a['step']} AND station_id=1 AND operation_profile_id={a['profile']}")=='t'
 f=with_approvals();q={'job_id':a['job'],'scan':a['serial']};v=get('functional_step_held',L,q);assert v['step']['profile']['id']==a['profile'] and (v['status'],v['reason'],v['unit'])==('held','LASER_SCOPE_UNVERIFIED',None) and f==with_approvals()
 e['functional_read_unchanged']=True
 sql(f"UPDATE production.laser_jobs SET step_id={a['laser']},station_id=3 WHERE id='{a['job']}'")
 before=fp();assert get('repair_A_after_release',R,{'scan':a['barcode']})==initial[0] and get('laser_A_after_release',L,{'job_id':a['job'],'scan':a['serial']})==initial[1]
 for idx,x in enumerate([a,b],1):
  rr=get(f'repair_{idx}',R,{'scan':x['failed_serial'],'case_id':x['case']});ll=get(f'laser_{idx}',L,{'job_id':x['job'],'scan':x['serial']});assert rr['selected_case']['run_id']==x['run'] and rr['status']=='review' and rr['history'][0]['outcome']=='TEST_NG';assert rr['step']['id']==x['step'] and rr['retest']['requires_quality'] and rr['procedure'] is None;assert ll['reason']=='SERIAL_MATCH' and ll==get(f'rescan_{idx}',L,{'job_id':x['job'],'scan':x['serial']});assert ll['step']['id']==x['laser'] and ll['step']['profile']['id']==rr['step']['profile']['id']==x['profile'];assert ll['work_order']==rr['work_order'] and ll['work_order']['route_revision']==ll['work_order']['model_revision']==idx
  assert ll['step']['plan']==(None if idx==1 else {'name':'QA B Laser','protocol':'370000'})
 assert len(get('jobs',J)['items'])==2 and len(get('queue',Q)['items'])==2 and not get('page2',Q,{'page':2})['items'];assert get('job_pick',L,{'job_id':a['job']})['status']=='awaiting_scan'
 assert get('wrong_wo',L,{'job_id':a['job'],'scan':b['serial']})['unit'] is None and get('wrong_wo_repeat',L,{'job_id':a['job'],'scan':b['serial']})['reason']=='SERIAL_NOT_ALLOCATED';assert get('no_case',R,{'scan':a['serial']})['reason']=='NO_OPEN_CASE';assert get('blocked_unit',L,{'job_id':a['job'],'scan':a['failed_serial']})['reason']=='UNIT_STATE_BLOCKED'
 get('unknown',R,{'scan':'LAB-UNKNOWN'},want=404);get('wrong_case',R,{'scan':a['barcode'],'case_id':b['case']},want=404);get('no_permission',J,login='qa-none',want=403);get('foreign_case',R,{'case_id':a['case']},'qa-foreign',404);get('foreign_job',L,{'job_id':a['job']},'qa-foreign',404);assert not get('foreign_queue',Q,login='qa-foreign')['items'] and not get('foreign_jobs',J,login='qa-foreign')['items'];get('bad_query',R,{'scan':'\x00'},want=400);assert fp()==before;e['before_after_hashes']=before
 missing=sql(f"INSERT INTO quality.defects(unit_id,defect_code_id,status,notes) VALUES('{a['failed']}',1,'Repairing','No failed run linked') RETURNING id");assert get('multiple_cases',R,{'scan':a['barcode']})['reason']=='SELECT_CASE';assert get('missing_failed_run',R,{'case_id':missing})['reason']=='FAILED_RUN_UNVERIFIED';assert get('explicit_case',R,{'case_id':a['case']})['selected_case']['run_id']==a['run'];
 for setter,reason in [(f'profile_id={profile}','PROFILE_MISMATCH'),('station_id=null','JOB_MACHINE_UNVERIFIED'),('station_id=3,profile_id=1,plan_required=true','PLAN_REQUIRED'),(f"step_id=(SELECT id FROM engineering.route_steps WHERE route_version_id={draft} AND position=3)",'STEP_UNVERIFIED')]:
  sql(f"UPDATE production.laser_jobs SET {setter} WHERE id='{a['job']}'");res=get(reason,L,{'job_id':a['job'],'scan':a['serial']});assert res['status']=='held' and res['reason']==reason and res['unit'] is None
 assert get('malformed_case',R,{'case_id':'none'},want=400)=={'error':'INVALID_STATION_QUERY'}
 qb={'job_id':b['job'],'scan':b['serial']};sql("UPDATE engineering.laser_scope_approvals SET withdrawn_at=now() WHERE approval_ref='SYNTHETIC ONLY B'")
 v=get('withdrawn_scope',L,qb);assert (v['status'],v['reason'],v['unit'])==('held','LASER_SCOPE_UNVERIFIED',None)
 sql(f"UPDATE production.laser_jobs SET step_id={a['laser']},plan_required=false WHERE id='{a['job']}'")
 assert get('before_permission_revocation',L,{'job_id':a['job'],'scan':a['serial']})['reason']=='SERIAL_MATCH'
 sql("UPDATE mes.user_role_scopes SET revoked_at=now() WHERE role_id=(SELECT id FROM mes.roles WHERE code='qa-station')")
 assert get('revoked_reader',L,{'job_id':a['job'],'scan':a['serial']},want=403)=={'error':'ACCESS_DENIED'}
 e.update(wo_A=a,wo_B=b,draft_id=draft,pg=sql('SHOW server_version'));out.write_text(json.dumps(e,indent=2),encoding='utf8');print('PASS',out)
