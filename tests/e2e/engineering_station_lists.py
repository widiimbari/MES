"""Called by station-fixture-runs.py on its disposable loopback funcaudit DB."""
import json
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4


def exercise(sql, services, record):
    assert sql('select current_database()') == 'funcaudit'
    def api(path, body=None, status=200, key=None, agent='AG-PRC-15'):
        origin = 'http://127.0.0.1:' + services[agent]['MES_CORE_PORT'] + '/api/v1/'
        req = Request(origin + path, data=None if body is None else json.dumps(body).encode(),
                      headers={'Content-Type':'application/json', 'Idempotency-Key':key or str(uuid4())})
        try: response = urlopen(req, timeout=8)
        except HTTPError as error: response = error
        with response:
            result = json.load(response)
            assert response.status == status, (path, body, response.status, result)
            return result

    base_id = int(sql("SELECT id FROM engineering.route_versions WHERE code='QA-ST-EVAL'"))
    base = api('engineering/routes/' + str(base_id))
    model = base['model_revision_id']
    fct, cal = base['steps'][:2]
    # Provision a reference-only template using existing demo point/conditions.
    # Everything after this template and the installed bench setup is authored over HTTP.
    err = int(sql("""SELECT engineering.copy_recipe(v.id) FROM engineering.recipe_versions v
        JOIN engineering.recipes r ON r.id=v.recipe_id WHERE r.code='DEMO-ACTIVE_ERROR' AND revision=1"""))
    sql("""UPDATE engineering.test_items SET judgement_source='RULE' WHERE recipe_version_id=%d;
        UPDATE engineering.recipe_versions SET parameters=(SELECT parameters FROM engineering.recipe_versions WHERE id=%d)
          WHERE id=%d; UPDATE engineering.recipe_versions SET status='Released',
          content_sha256=sha256(convert_to(engineering.recipe_detail(id)::text,'UTF8')) WHERE id=%d"""
        % (err, cal['recipe']['id'], err, err))
    route = api('engineering/routes/draft', {'model_id': model, 'code': 'QA-TEST-LIST'})['id']
    def detail(): return api('engineering/routes/' + str(route))
    def edit(action, status=200, **fields):
        return api('engineering/routes/edit', dict(route=route,version=detail()['edit_version'], action=action, **fields), status)
    proc15 = int(next(p['id'] for p in api('registers/processes?q=PRC-15')['items'] if p['cells'][0]=='PRC-15'))
    steps = []
    for process, recipe in [(proc15,err),(fct['process_id'],fct['recipe']['id']),(cal['process_id'],cal['recipe']['id'])]:
        edit('add',process=process)
        s = detail()['steps'][-1]
        steps.append(s['id'])
        edit('configure', step=s['id'],recipe=recipe,position=s['position'],control=1,required=True,procedure='QA',software='inert')
    before = detail()
    e,f,c = steps
    assert before['steps'][0]['recipe']['template_kind']=='ERROR_CHECK'
    assert all(not s['stations'] for s in before['steps'])  # Authoring has no bench-selection prerequisite.
    copy = dict(route=route,step=e,version=before['edit_version'],action='copy_test_item',recipe_version_id=err,
                source_code='ACTIVE_ERROR',code='CHECK-B',label='Second reference check (synthetic)')
    key=str(uuid4())
    assert 'error' in api('engineering/routes/edit',copy,403,agent='reader')
    receipt=api('engineering/routes/edit',copy,key=key)
    assert api('engineering/routes/edit',copy,key=key)==receipt
    assert 'Idempotency key' in api('engineering/routes/edit',dict(copy,code='DIFFERENT'),409,key=key)['error']
    assert api('engineering/routes/edit',copy,409)['error']=='ROUTE_VERSION_CONFLICT'
    assert edit('order_items',409,step=e,recipe_version_id=err,item_codes=['CHECK-B','ACTIVE_ERROR'])['error']=='STEP_RECIPE_CONFLICT'
    rec=receipt['recipe_id']
    for bad in [[],['CHECK-B'],['ACTIVE_ERROR','ACTIVE_ERROR'],['CHECK-B','QA-REPLY']]:
        assert edit('order_items',422,step=e,recipe_version_id=rec,item_codes=bad)['error']=='INVALID_ITEM_ORDER'
    assert edit('order_items',422,step=c,recipe_version_id=cal['recipe']['id'],item_codes=['QA-REFERENCE','QA-REPLY'])['error']=='ITEM_DEPENDENCY_ORDER'
    assert detail()['edit_version']==receipt['edit_version']
    order=edit('order_items',step=e,recipe_version_id=rec,item_codes=['CHECK-B','ACTIVE_ERROR'])
    assert 'error' in edit('point',422,step=e,item='CHECK-B',point='ACC-100',lower=1,upper=-1,samples=1)
    assert detail()['edit_version']==order['edit_version']
    edit('point',step=e,item='CHECK-B',point='ACC-100',lower=-0.5,upper=0.5,samples=1)
    drafted=detail(); rows=drafted['steps'][0]['recipe']['items']
    assert [(i['code'],i['position'],i['points'][0]['upper_limit']) for i in rows]==[('CHECK-B',1,0.5),('ACTIVE_ERROR',2,1)]
    assert all(i['evaluator_code']=='NUMERIC_BOUND' and i['evaluator_version']==1 for i in rows)
    assert drafted['steps'][1:]==before['steps'][1:] and base==api('engineering/routes/'+str(base_id))
    # Create an ordered command list on a released FCT template and change
    # the calibration recipe independently, both with explicit HTTP writes.
    plan={'id':'QA-FCT-LIST','name':'QA FCT','english':'QA FCT','protocol':'370001','points':[],'frames':[],
          'commands':[{'id':row,'values':{'Command ID':'QA-'+row,'CMDGROUP':'0','GROUPINDEX':idx,'Execution Way':mode,'Write Data':'00042','Wait Time':'0025'}}
                      for row,idx,mode in [('q2','10','Check'),('q1','2','Run')]]}
    edit('function_plan',step=f,plan=plan)
    edit('expected',step=c,item='QA-REPLY',expected={'text':'00042','fixture_note':'station-test-list'})
    saved=detail()['steps']
    assert saved[0]==drafted['steps'][0] and saved[1]['recipe']['items']==[]
    assert [cmd['request_template']['row_id'] for cmd in saved[1]['recipe']['commands']]==['q1','q2']
    assert saved[2]['recipe']['id']!=cal['recipe']['id'] and saved[2]['recipe']['items'][0]['expected']['fixture_note']=='station-test-list'
    assert all(not s['stations'] for s in saved)
    for step,binding in zip(steps,[cal['stations'][0],fct['stations'][0],cal['stations'][0]]):
        edit('bind',step=step,station=binding['station_id'],profile=binding['operation_profile_id'])
    edit('release'); frozen=detail()
    assert frozen['steps'][0]['recipe']['id']==order['recipe_id']
    wo='QA-TEST-LIST-WO'
    api('planning/work-orders',dict(order_no=wo,quantity=2,identity_series='DEMO-E2E',model_revision_id=model,route_version_id=route))
    # Test-only WO admission and observations. No application transition is implied.
    sql("UPDATE planning.production_orders SET status='Released' WHERE order_no='QA-TEST-LIST-WO'")
    units=sql("SELECT u.primary_barcode FROM production.units u JOIN planning.production_orders o ON o.id=u.order_id WHERE o.order_no='QA-TEST-LIST-WO' ORDER BY u.primary_barcode").splitlines()
    sql("""INSERT INTO production.station_fixture_cases(unit_id,agent_id,step_id,responses,observations)
      SELECT u.id,a.id,s.id,coalesce(ref.responses,'{}'),CASE WHEN s.position=1 THEN
        jsonb_build_object('ACTIVE_ERROR',0.25,'CHECK-B',CASE WHEN u.primary_barcode='%s' THEN 0.25 ELSE 0.75 END)
        ELSE ref.observations END FROM production.units u JOIN engineering.route_steps s ON s.route_version_id=u.route_version_id
      JOIN engineering.step_station_bindings b ON b.route_step_id=s.id JOIN mes.station_agents a ON a.station_id=b.station_id
      LEFT JOIN LATERAL (SELECT f.responses,f.observations FROM production.station_fixture_cases f
        JOIN production.units u0 ON u0.id=f.unit_id WHERE f.step_id=CASE s.position WHEN 2 THEN %d WHEN 3 THEN %d END
        ORDER BY u0.primary_barcode LIMIT 1) ref ON true WHERE u.route_version_id=%d"""%(units[0],fct['id'],cal['id'],route))
    def scan(barcode,step,agent,status=200):
        return api('station/fixture-runs',dict(barcode=barcode,step=step),status,agent=agent)
    assert scan(units[0],e,'AG-PRC-09',409)['error']=='STATION_FIXTURE_NOT_CONFIGURED'
    for barcode,expected in zip(units,['PASS','TEST_NG']):
        ans=scan(barcode,e,'AG-PRC-15'); assert ans['outcome']==expected,ans
        ev=api('station/fixture-runs/'+ans['run'])
        assert ev['context']['template_kind']=='ERROR_CHECK' and ev['context']['recipe']==order['recipe_id']
        assert [i['item'] for i in ev['items']]==[i['id'] for i in rows][:2 if expected=='PASS' else 1]
        assert ev['items'][0]['samples'][0]['value']==(0.25 if expected=='PASS' else 0.75)
    for step,agent,kind in [(f,'AG-PRC-09','FCT'),(c,'AG-PRC-15','CALIBRATION')]:
        ans=scan(units[0],step,agent); assert ans['outcome']=='PASS',ans
        proof=api('station/fixture-runs/'+ans['run'],agent=agent)
        assert proof['context']['template_kind']==kind
        if kind=='FCT':
            assert [cmd['source']['row_id'] for cmd in proof['commands']]==['q1','q2']
        else:
            assert proof['context']['recipe']==saved[2]['recipe']['id']
    assert detail()==frozen and api('engineering/routes/'+str(base_id))==base
    # Enter by existing model/recipe. Use a different process code for the
    # same explicit calibration recipe. A caption is not a compatibility gate.
    bad_route=api('engineering/routes/draft',{'model_id':model,'code':'QA-TEST-LIST-WRONG'})['id']
    old_route=route; route=bad_route
    edit('add',process=proc15); wrong=detail()['steps'][0]['id']; bind=cal['stations'][0]
    edit('configure',step=wrong,recipe=cal['recipe']['id'],position=1,control=1,required=True,procedure='Error Check',software='inert')
    edit('bind',step=wrong,station=bind['station_id'],profile=bind['operation_profile_id'])
    # Same station also gets a second, genuinely unsupported evaluator shape.
    edit('add',process=cal['process_id']); unsupported=detail()['steps'][-1]['id']
    edit('configure',step=unsupported,recipe=err,position=2,control=1,required=True,procedure='QA',software='inert')
    edit('point',step=unsupported,item='ACTIVE_ERROR',point='ACC-100',lower=-1,upper=1,samples=2)
    edit('bind',step=unsupported,station=bind['station_id'],profile=bind['operation_profile_id']); edit('release')
    api('planning/work-orders',dict(order_no='QA-TEST-LIST-WRONG',quantity=1,identity_series='DEMO-E2E',model_revision_id=model,route_version_id=route))
    sql("UPDATE planning.production_orders SET status='Released' WHERE order_no='QA-TEST-LIST-WRONG'")
    sql("""INSERT INTO production.station_fixture_cases(unit_id,agent_id,step_id,responses,observations)
        SELECT u.id,ref.agent_id,s.id,ref.responses,ref.observations FROM production.units u JOIN engineering.route_steps s ON s.route_version_id=u.route_version_id
        CROSS JOIN LATERAL (SELECT f.* FROM production.station_fixture_cases f JOIN production.units u0 ON u0.id=f.unit_id
          WHERE f.step_id=%d ORDER BY u0.primary_barcode LIMIT 1) ref WHERE u.route_version_id=%d"""%(cal['id'],route))
    bad_barcode=sql('SELECT primary_barcode FROM production.units WHERE route_version_id=%d'%route)
    alt=scan(bad_barcode,wrong,'AG-PRC-15')
    assert alt['outcome']=='PASS' and alt['recipe']==cal['recipe']['id']
    assert scan(bad_barcode,unsupported,'AG-PRC-15',409)['error']=='UNSUPPORTED_ITEM_EVALUATOR'
    assert sql('SELECT count(*) FROM production.process_runs WHERE route_step_id=%d'%unsupported)=='0'
    route=old_route
    record('engineer-test-list',route=route,steps=steps,recipe=order['recipe_id'],order=[i['code'] for i in rows],
           evidence='HTTP save/readback -> WO -> two installed fixture stations',model=model,
           station=bind['station_id'],profile=bind['operation_profile_id'],request=copy,response=receipt,
           readback=[{'code':i['code'],'position':i['position'],'evaluator':i['evaluator_code'],'point':i['points'][0]['point_code'],'unit':i['points'][0]['unit'],'upper':i['points'][0]['upper_limit']} for i in rows],
           error_check=['PASS','TEST_NG'],fct='PASS',fct_rows=['q1','q2'],calibration='PASS',authored_before_binding=True,
           alternate_process='PASS',unsupported_evaluator_runs=0)
