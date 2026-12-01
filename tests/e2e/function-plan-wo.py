"""Desktop-consumer audit harness, not MES-web acceptance.

The web-owned checks are persisted recipe/readback shape and metadata. Run,
dispatch, admission, evidence and PASS/NG checks belong to desktop/simulator.
Each psql invocation is a new session in the disposable database.
"""
import json
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request,urlopen
from urllib.error import HTTPError
from uuid import uuid4

core = Path(sys.argv[1])
api_origin=os.environ.get("MES_QA_ITEM_API")
if api_origin:
    assert urlparse(api_origin).hostname=="127.0.0.1" and urlparse(api_origin).port not in (None,47131,47140)
dsn = urlparse(os.environ['MES_CORE_DATABASE_URL'])
assert dsn.hostname == '127.0.0.1' and dsn.path == '/funcaudit' and dsn.port not in (None, 5432, 47131, 47140)
assert os.environ['PGHOST'] == dsn.hostname and os.environ['PGPORT'] == str(dsn.port) and os.environ['PGDATABASE'] == 'funcaudit'
def sql(stmt):
    r = subprocess.run(['psql','-XqAt','-v','ON_ERROR_STOP=1'], input=stmt, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr.strip())
    return r.stdout.strip()
def literal(value):
    return "'" + str(value).replace("'", "''") + "'"
def doc(value):
    return literal(json.dumps(value)) + '::jsonb'
def obj(stmt):
    return json.loads(sql(stmt))
def item_request(action,run,item,extra=None,key=None,status=200,origin=None):
    body=dict(action=action,run=run,item=item,**(extra or {}))
    req=Request((origin or api_origin)+"/api/v1/production/run-items",data=json.dumps(body).encode(),
                headers={"Content-Type":"application/json","Idempotency-Key":key or str(uuid4())})
    try: reply=urlopen(req,timeout=10)
    except HTTPError as ex: reply=ex
    with reply:
        data=json.load(reply)
        assert reply.status==status,(reply.status,status,data)
        return data
def event(name, **data):
    print(json.dumps(dict(event=name,**data)), flush=True)
def colset(stmt):
    return obj('select coalesce(jsonb_agg(to_jsonb(t)),\'[]\') from ('+stmt+') t')

wo = 'QA-FUNC-CHAIN'
rows = sql("select primary_barcode from production.units u join planning.production_orders o on o.id=u.order_id where o.order_no='QA-FUNC-CHAIN' order by primary_barcode").splitlines()
assert len(rows)==6
actor = literal(sql("select id from mes.users where login_name='demo-ppic'"))
stages = colset("""select s.id step, s.position, s.recipe_version_id recipe,s.route_version_id route,
  b.station_id station,p.id profile,p.revision profile_revision,p.connection_settings cfg,d.id driver_id,d.code driver,d.version driver_version, a.id assignment,a.agent_id agent
  from planning.production_orders o join engineering.route_steps s on s.route_version_id=o.route_version_id
  join engineering.step_station_bindings b on b.route_step_id=s.id and b.active
  join engineering.station_operation_profiles p on p.id=b.operation_profile_id and p.status='Released'
  left join mes.driver_packages d on d.id=p.driver_package_id and d.status='Released'
  join mes.agent_assignments a on a.station_id=b.station_id and a.valid_until is null
  where o.order_no='QA-FUNC-CHAIN' order by s.position""")
assert len(stages)==3
def eligible(barcode, stage):
    return obj("select to_jsonb(e) from mes.check_eligibility(%s,%d,%d) e" % (literal(barcode),stage['step'],stage['station']))
def count_runs(barcode):
    return int(sql("select count(*) from production.process_runs r join production.units u on u.id=r.unit_id where u.primary_barcode="+literal(barcode)))
def execute(barcode,index,bench=None,sample=None,*,response_overrides=None,stop_before=None,
            expected_status='COMPLETED',expected_commands=None,expected_outcome='PASS'):
    s=stages[index]
    label='FCT' if index==0 else 'Calibration'
    version=s['driver_version']
    adapter=s['cfg']['adapter']
    cap=s['cfg'].get('required_bench')
    n_before=count_runs(barcode)
    recipe= obj("select engineering.route_detail(%d)->'steps'->%d->'recipe'" % (s['route'],index))
    profile=recipe['parameters']['execution_profile']
    assert profile=={'executor':'inert-replay','executor_version':'fixture-1','adapter':adapter,
                     'profile_id':s['profile'],'profile_revision':s['profile_revision'],
                     'driver_id':s['driver_id'],'driver_version':version}
    body={'execution_profile':profile,'function':label,'fixture':True,'driver':s['driver'],'version':version,'adapter':adapter,'bench':bench,'port':s['cfg']['port']}
    snapshot=sql("insert into mes.configuration_snapshots(recipe_version_id,operation_profile_id,body,digest) values(%d,%d,%s,sha256('seed')) on conflict(digest) do nothing returning id" % (s['recipe'],s['profile'],doc(body)))
    if not snapshot:
        snapshot=sql("select id from mes.configuration_snapshots where body="+doc(body))
    assert snapshot.isdigit()
    admission="select to_jsonb(a) from mes.admit_run(%s,%d,%d,%s,%d,%s,NULL,NULL,900,%s,%s) a" % (
        literal(barcode),s['step'],s['station'],literal(s['agent']),s['assignment'],actor,snapshot,doc(body))
    if cap and bench!=cap:
        try:
            obj(admission)
        except RuntimeError as ex:
            assert "BENCH_CAPABILITY_REQUIRED" in str(ex)
        else:
            raise AssertionError("Wrong bench accepted")
        assert count_runs(barcode)==n_before
        event('admission_refused',barcode=barcode,wo=wo,step=s['step'],reason='BENCH_CAPABILITY_REQUIRED',
              required_bench=cap,provided_bench=bench,dispatches=0,new_runs=0)
        return
    adm=obj(admission)
    assert adm['admitted'], adm
    run=adm['run_id']
    items=colset("select i.id,i.position,i.code,i.expected,i.evaluator_id,i.depends_on_item_id,e.code evaluator from engineering.test_items i join engineering.evaluator_defs e on e.id=i.evaluator_id where i.recipe_version_id=%d and i.required order by i.position"%s['recipe'])
    assert len(items)==(1 if index==0 else 2)
    def dispatch(item):
        if api_origin:
            key=str(uuid4())
            proof=item_request("dispatch",run,item["id"],key=key)
            assert item_request("dispatch",run,item["id"],key=key)==proof
            assert item_request("dispatch",run,item["id"],status=409)["error"]=="ITEM_ALREADY_DISPATCHED"
        else:
            proof=obj("select production.item_operation(%s,%s)"%(doc(dict(action="dispatch",run=run,item=item["id"])),actor))
        event("item_dispatch",**proof)
        return proof["id"]
    if index==1 and api_origin:
        child=items[1]["id"]
        foreign_item=int(sql("select id from engineering.test_items where recipe_version_id<>%d limit 1"%s["recipe"]))
        assert item_request("dispatch",run,foreign_item,status=409)["error"]=="ITEM_REVISION_MISMATCH"
        if os.environ.get("MES_QA_READ_API"):
            item_request("dispatch",run,child,status=403,origin=os.environ["MES_QA_READ_API"])
        assert item_request("dispatch",run,child,status=409)["error"]=="PARENT_ITEM_NOT_PASSED"
        assert item_request("result",run,child,{"observed":0.25},status=409)["error"]=="ITEM_NOT_DISPATCHED"
        assert sql("select count(*) from production.item_dispatches where run_id="+literal(run))=="0"
        # Legacy result writers omit the item FK. A child result must still require dispatch.
        try:
            sql("""insert into quality.test_item_results(run_id,position,evaluator_id,item_code,outcome,judgement_source)
                   select %s,position,evaluator_id,code,'PASS',judgement_source from engineering.test_items where id=%d"""%(literal(run),child))
        except RuntimeError as ex:
            assert "ITEM_NOT_DISPATCHED" in str(ex)
        else:
            raise AssertionError("Ungated legacy result accepted")
        # Probe a failed parent in this run without changing the subsequent success fixture.
        try:
            sql("""begin;
                insert into quality.test_item_results(run_id,test_item_id,position,evaluator_id,item_code,outcome,judgement_source)
                    select %s,id,position,evaluator_id,code,'TEST_NG',judgement_source from engineering.test_items where id=%d;
                insert into production.item_dispatches(run_id,item_id) values(%s,%d);
                rollback;"""%(literal(run),items[0]['id'],literal(run),child))
        except RuntimeError as ex:
            assert "PARENT_ITEM_NOT_PASSED" in str(ex)
        else:
            raise AssertionError("Failed parent unlocked child")
        event("child_held",run=run,item=child,dispatches=0)
    parent_dispatch=dispatch(items[0])
    event('admitted',barcode=barcode,wo=wo,route=s['route'],step=s['step'],recipe=s['recipe'],station=s['station'],profile=s['profile'],snapshot=snapshot,run=run,**body)
    count=25 if index==0 else 3
    ids=['q'+str(k) for k in range(1,count+1)] if index==0 else ['qa-411315','qa-411317','qa-411316']
    responses={key:{'ok':True,'observed':'00042'} for key in ids}
    responses.update(response_overrides or {})
    fixture={'adapter':adapter,'responses':responses,'stop_before':stop_before}
    r=subprocess.run([str(core),'simulate-plan',wo,str(s['step'])],input=json.dumps(fixture),text=True,capture_output=True,check=True)
    replay=json.loads(r.stdout)
    assert replay['recipe_id']==s['recipe'] and replay['route']==s['route']
    assert replay['execution_profile']==profile and replay['recipe_revision']==recipe['revision']
    if index==1:
        assert [item['position'] for item in replay['items']]==[5,10]
        assert len({item['id'] for item in replay['items']})==2
    sim=replay['simulation']
    seq=sim['events']
    assert len(seq)==(count if expected_commands is None else expected_commands)
    assert sim['status']==expected_status and all(e['adapter']==adapter for e in seq)
    assert [e['row_id'] for e in seq]==ids[:len(seq)]
    assert all(e['test_item_id'] is None for e in seq)
    assert len({e['command_id'] for e in seq})==len(seq)
    if index==1:
        assert [(e['cmdgroup'],e['source_order'],e['row_id']) for e in seq]==list(zip([0]*3,[3,5,10],ids))
    event('command_events',wo=wo,recipe_revision=replay['recipe_revision'],items=replay['items'],
          commands=[{k:e[k] for k in ('command_id','row_id','cmdgroup','source_order','test_item_id')} for e in seq],
          run=run,adapter=adapter,source_order=[e['source_order'] for e in seq],mode=[e['mode'] for e in seq],
          status=sim['status'],last_ok=seq[-1]['ok'] if seq else None)
    assert items[0]['evaluator']=='EXACT_TEXT_MATCH'
    def save_item(item, passed, actual,dispatch_id):
        outcome='PASS' if passed else 'TEST_NG'
        if api_origin:
            key=str(uuid4())
            body={"dispatch":dispatch_id,"observed":actual["observed"] if "observed" in actual else actual["sample"]}
            answer=item_request("result",run,item["id"],body,key)
            assert item_request("result",run,item["id"],body,key)==answer and answer["outcome"]==outcome
            event("item_saved",**answer)
            return answer["result"]
        rid=int(sql("insert into quality.test_item_results(run_id,test_item_id,evaluator_id,position,judgement_source,item_code,outcome,actual) values(%s,%d,%d,%d,'RULE',%s,%s,%s) returning id" %
                    (literal(run),item['id'],item['evaluator_id'],item['position'],literal(item['code']),literal(outcome),doc(actual))))
        event('item_saved',run=run,item=item['code'],item_result_id=rid,evaluator=item['evaluator'],actual=actual,outcome=outcome)
        return rid
    # Use actual Check evidence for the item and require full replay completion for PASS.
    checked=[e for e in seq if e['mode']=='Check']
    expected=items[0]['expected']['text']
    completed=sim['status']=='COMPLETED'
    first_ok=completed and bool(checked) and all(
        e['ok'] and responses[e['row_id']].get('observed')==expected for e in checked
    )
    last_check=checked[-1] if checked else None
    observed=responses[last_check['row_id']].get('observed') if last_check else None
    check_mismatch=(sim['status']=='FAILED' and last_check is not None and last_check is seq[-1]
                    and responses[last_check['row_id']]['ok'] and observed is not None and observed!=expected)
    if first_ok or check_mismatch:
        save_item(items[0],first_ok,{'expected':expected,'observed':observed,'checks':len(checked)},parent_dispatch)
    outcome='ABORTED' if sim['status']=='STOPPED' else 'FAULT_ERROR'
    if first_ok:
        outcome='PASS'
    elif check_mismatch:
        outcome='TEST_NG'
    if index==1 and first_ok:
        child=items[1]
        assert child['depends_on_item_id']==items[0]['id'] and child['evaluator']=='NUMERIC_BOUND'
        assert sql("select outcome from quality.test_item_results where run_id=%s and test_item_id=%d" % (literal(run),items[0]['id']))=='PASS'
        point=obj("select to_jsonb(t) from engineering.test_points t where test_item_id="+str(child['id']))
        passed=point['lower_limit']<=sample<=point['upper_limit']
        child_dispatch=dispatch(child)
        try:
            sql("update quality.test_item_results set outcome='TEST_NG' where run_id=%s and test_item_id=%d"%(literal(run),items[0]['id']))
        except RuntimeError as ex:
            assert "PARENT_RESULT_USED_BY_DISPATCH" in str(ex)
        else:
            raise AssertionError("Parent evidence changed after child dispatch")
        rid=save_item(child,passed,{'sample':sample,'lower':point['lower_limit'],'upper':point['upper_limit'],'unit':point['unit']},child_dispatch)
        payload={'schema_version':1,'samples':[{'point':point['point_code'],'sample':1,'value':sample,'raw':str(sample)}]}
        digest=(sql("select encode(payload_sha256,'hex') from quality.measurement_batches where item_result_id="+str(rid))
                if api_origin else sql("select encode(mes.save_measurement_batch(%d,0::smallint,%s),'hex')"%(rid,doc(payload))))
        assert sql("select count(*) from quality.measurements where item_result_id=%d and value_numeric=%s" % (rid,sample))=='1'
        event('sample_readback',run=run,value=sample,unit=point['unit'],point=point['point_code'],sha256=digest)
        outcome='PASS' if passed else 'TEST_NG'
    assert outcome==expected_outcome,(sim['status'],outcome,expected_outcome)
    passed=outcome=='PASS'
    sql("select mes.complete_run(%s,%s,sha256(convert_to(%s,'UTF8')))" % (literal(run),literal(outcome),literal(run+outcome)))
    stored=obj("select jsonb_build_object('barcode',u.primary_barcode,'wo',o.order_no,'unit_state',u.status,'outcome',r.outcome,'execution_state',r.execution_state,'snapshot_id',r.config_snapshot_id,'driver',c.body->>'driver') from production.process_runs r join production.units u on u.id=r.unit_id join planning.production_orders o on o.id=r.order_id join mes.configuration_snapshots c on c.id=r.config_snapshot_id where r.id="+literal(run))
    assert stored['outcome']==outcome and stored['execution_state']=='Finished'
    assert stored['barcode']==barcode and stored['wo']==wo and stored['driver']==s['driver']
    if outcome in ('FAULT_ERROR','ABORTED'):
        assert sql("select count(*) from quality.test_item_results where run_id="+literal(run))=='0'
    assert int(sql("select count(*) from production.step_passes where run_id="+literal(run)))==int(passed)
    after=eligible(barcode,stages[index+1])
    assert after['eligible']==passed
    if not passed:
        following=stages[index+1]
        before=count_runs(barcode)
        denied=obj("select to_jsonb(a) from mes.admit_run(%s,%d,%d,%s,%d,%s) a" %
                   (literal(barcode),following['step'],following['station'],literal(following['agent']),
                    following['assignment'],actor))
        assert not denied['admitted'] and denied['run_id'] is None
        assert denied['reason_code']==after['reason_code'] and count_runs(barcode)==before
        event('next_admission_refused',wo=wo,barcode=barcode,prior_run=run,next_step=following['step'],
              reason=denied['reason_code'],new_runs=0)
    event('final_readback',run=run,next_step=stages[index+1]['step'],next_eligible=after['eligible'],next_reason=after['reason_code'],**stored)

event('fixture_context',wo=wo,barcodes=rows,policy='Flow Control 1, synthetic route, inert adapters only')
for barcode in rows:
    assert eligible(barcode,stages[1])['reason_code']=='PRIOR_REQUIRED_STEP_MISSING'
execute(rows[0],0)
execute(rows[0],1,bench='COMMS_ONLY',sample=0.25)
execute(rows[0],1,bench='REFERENCE_ERROR',sample=0.25)
execute(rows[1],0,response_overrides={'q12':{'ok':True,'observed':'42'}},
        expected_status='FAILED',expected_commands=12,expected_outcome='TEST_NG')
execute(rows[2],0)
execute(rows[2],1,bench='REFERENCE_ERROR',sample=1.25,expected_outcome='TEST_NG')
# q3 is the first Check. q5 is a Write after it, and q1 is a Run before it.
execute(rows[3],0,response_overrides={'q5':{'ok':False}},
        expected_status='FAILED',expected_commands=5,expected_outcome='FAULT_ERROR')
execute(rows[4],0,response_overrides={'q1':{'ok':False}},
        expected_status='FAILED',expected_commands=1,expected_outcome='FAULT_ERROR')
execute(rows[5],0,stop_before='q4',
        expected_status='STOPPED',expected_commands=3,expected_outcome='ABORTED')
event('verified',runs=sum(count_runs(b) for b in rows),cases=[
    'FCT pass','FCT fail','bench rejected at admission','Calibration in range','Calibration out of range',
    'Write failed after Check','Run failed before Check','stopped after Check'])
