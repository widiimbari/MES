"""Check reviewed same-protocol releases against a new private PostgreSQL 18 cluster."""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
from contextlib import ExitStack
from pathlib import Path
from runpy import run_path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

repo=Path(__file__).resolve().parents[2]
core,pg,output=(Path(v).resolve() for v in sys.argv[1:4])
legacy_read='--legacy-read' in sys.argv[4:]
upgrade=Path(sys.argv[4]).resolve() if len(sys.argv)>4 and not legacy_read else None
baseline55=Path(sys.argv[5]).resolve() if legacy_read and len(sys.argv)>5 else None
initial=upgrade or baseline55 or core
if not __debug__: raise RuntimeError('Assertions required')
output.mkdir(exist_ok=True)
h = run_path(str(repo / 'tests/e2e/station-fixture-runs.py'))
port, call, service, ready = (h[k] for k in ('port', 'call', 'service', 'ready'))


with tempfile.TemporaryDirectory(prefix='mes-reviewed-copy-') as temp, ExitStack() as stack:
    work = Path(temp)
    cluster = work / 'pgdata'
    log = stack.enter_context((output / 'services.log').open('wb'))
    pg_port, core_port = port(), port()
    dsn = f'postgres://mesqa@127.0.0.1:{pg_port}/funcaudit'
    env = dict(os.environ, MES_CORE_DATABASE_URL=dsn, MES_LOCAL_ACTOR='demo-ppic',
               PGHOST='127.0.0.1', PGPORT=str(pg_port), PGUSER='mesqa', PGDATABASE='funcaudit')
    call([pg/'initdb', '-D', cluster, '-A', 'trust', '-U', 'mesqa', '--locale=C', '--encoding=UTF8'], env)
    subprocess.run([str(pg/'pg_ctl'), '-D', str(cluster), '-l', str(work/'pg.log'),
                    '-o', f'-h 127.0.0.1 -p {pg_port}', '-w', 'start'],
                   env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log, check=True, timeout=40)
    stack.callback(call, [pg/'pg_ctl', '-D', cluster, '-m', 'fast', '-w', 'stop'], env)
    call([pg/'createdb', 'funcaudit'], env)
    psql = [pg/'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1']
    sql = lambda q: call(psql, env, q).stdout.strip()
    call([*psql, '-f', repo/'dist/database/mes-demo.sql'], env)
    call([initial, 'migrate'], env)
    ledger = dict(line.split('|') for line in sql("SELECT version,encode(checksum,'hex') FROM _sqlx_migrations WHERE success").splitlines())
    last=int(max(ledger,key=int)); assert last in ((54,) if upgrade else (55,) if baseline55 else (55,56))
    assert set(ledger) == {str(i) for i in range(1,last+1)}
    for p in (repo/'services/runtime/migrations').glob('*.sql'):
        n = str(int(p.name.split('_')[0]))
        if n in ledger:
            assert ledger[n] == hashlib.sha384(p.read_bytes()).hexdigest(), p
    call([*psql, '-1', '-f', repo/'tests/fixtures/function-plan-calibration.sql'], env)
    call([*psql, '-1', '-f', repo/'tests/fixtures/station-fixture-runs.sql'], env)
    api_origin = f'http://127.0.0.1:{core_port}'

    if baseline55:
        local=dict(env,MES_PORT=str(core_port),MES_WEB_TRACE_DATABASE_URL=dsn,MES_DATA_DIR=temp)
        for key in ('MES_PUBLIC_DEMO','MES_DEMO_DATABASE_URL'): local.pop(key,None)
        service(stack,core.with_name('mes-api.exe'),[],local,log); ready(api_origin+'/api/v1/health')
    else:
        service(stack, initial, ['serve'], dict(env, MES_CORE_PORT=str(core_port)), log)
        ready(api_origin + '/api/v1/processes')

    def api(path, body=None):
        req = Request(api_origin+'/api/v1/'+path, data=None if body is None else json.dumps(body).encode(),
                      headers={'Content-Type':'application/json','Idempotency-Key':str(uuid4())})
        try:
            with urlopen(req, timeout=20) as res:
                return json.load(res)
        except HTTPError as exc:
            raise RuntimeError(f'{path} {exc.code} {exc.read().decode()}') from exc

    def detail(route):
        return api(f'engineering/routes/{route}')

    fixture = detail(sql("SELECT id FROM engineering.route_versions WHERE code='QA-ST-EVAL'"))
    model = fixture['model_revision_id']
    fct = fixture['steps'][0]

    def edit(route, action, **body):
        return api('engineering/routes/edit', dict(route=route, version=detail(route)['edit_version'], action=action, **body))

    def route(code):
        return api('engineering/routes/draft', dict(model_id=model, code=code))['id']

    def add(route_id, process, recipe, software, control=1):
        edit(route_id, 'add', process=process)
        step = next(s for s in detail(route_id)['steps'] if s['process_id']==process)
        edit(route_id, 'configure', step=step['id'], recipe=recipe, position=step['position'], control=control,
             required=True, procedure='Private fixture', software=software)
        return step['id']

    def bind(route_id, step, source):
        s = source['stations'][0]
        edit(route_id, 'bind', step=step, station=s['station_id'], profile=s['operation_profile_id'])

    source = route('FE-COPY-SOURCE')
    s = add(source, fct['process_id'], fct['recipe']['id'], 'FunctionTest')
    plan = dict(id='FE-COPY-PLAN', name='FE Copy Source', english='FE Copy Source', protocol='370001', points=[],
                frames=[{'id':'fixture-frame','values':{'Sequence number':'1','Frame':'FE-FRAME','Data':'0001'}}],
                commands=[{'id':f'FE-{i}','values':{'Command ID':f'FE-CMD-{i}','CMDGROUP':'0','GROUPINDEX':str(i),
                                                    'Execution Way':'Run','Write Data':'0000' if i==2 else ''}} for i in (1,2)])
    if legacy_read:
        plan['commands'][0]['values']['Wait Time']=''
        plan['commands'][1]['values']['Remark']='0007'
    source_saved=edit(source, 'function_plan', step=s, plan=plan)
    if legacy_read:
        sql(f"UPDATE engineering.recipe_commands SET request_template=request_template-'remark',delay_ms=250 WHERE recipe_version_id={source_saved['recipe_id']} AND command_code='FE-CMD-1'")
    bind(source, s, fct)
    edit(source, 'release')
    seed_recipe = detail(source)['steps'][0]['recipe']['id']
    def make_wo(r,no):
        w=api('planning/work-orders',dict(order_no=no,model_revision_id=model,route_version_id=r,identity_series='DEMO-E2E',quantity=1))
        api('planning/work-orders/'+w['id']+'/release',dict(version=w['version']))
        return api('planning/work-orders/'+w['id'])
    historical=make_wo(source,'QA-OLD-COPY'); original_route=detail(source)

    copy_route = route('FE-BROWSER-COPY')
    copy_step = add(copy_route, fct['process_id'], seed_recipe if legacy_read else fct['recipe']['id'], 'FunctionTest')

    import copy as cp
    src=detail(source)['steps'][0]['recipe']; fp=cp.deepcopy(plan); fp['id']='QA-TARGET'
    ref=dict(source_protocol='370001',target_protocol='370001',source_route_id=source,source_route_revision=detail(source)['revision'],source_recipe_id=seed_recipe,source_recipe_revision=src['revision'],source_plan_id=plan['id'],cross_protocol=False,review_status='draft_review')
    fp['copy_provenance']=ref
    for grid in ('commands','points','frames'):
        for row in fp[grid]: row['source_ref']=dict(ref)
    for i,row in enumerate(reversed(fp['commands']),1): row['values']['GROUPINDEX']=str(i)
    saved=edit(copy_route,'function_plan',step=copy_step,plan=fp)
    bind(copy_route,copy_step,fct)
    def blocked(fn, error):
        try: fn()
        except RuntimeError as ex:
            assert error in str(ex),ex
            return str(ex)
        raise AssertionError('expected refusal: '+error)
    err=blocked(lambda:edit(copy_route,'release'),'409')
    assert 'CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED' in err and detail(copy_route)['status']=='Draft'
    out=dict(core=hashlib.sha256(core.read_bytes()).hexdigest(),migration=len(ledger),release_before_review=err,source=ref,target=saved,initial_target_rule=fct['recipe']['parameters'].get('rule_type'))
    if legacy_read:
        # 0048 actually carried the sparse template and delay across this fork.
        out['http_binary_sha256']=hashlib.sha256((core.with_name('mes-api.exe') if baseline55 else core).read_bytes()).hexdigest()
        rec=saved['recipe_id']; cond=f"recipe_version_id={rec} AND command_code='FE-CMD-1'"
        assert sql(f"SELECT NOT request_template ? 'remark' AND delay_ms=250 FROM engineering.recipe_commands WHERE {cond}")=='t'
        def templates():return {c['command_code']:c for c in detail(copy_route)['steps'][0]['recipe']['commands']}
        legacy=templates()['FE-CMD-1']; t=legacy['request_template']
        assert 'Remark' not in fp['commands'][0]['values'] and t['remark'] is None and t['wait_time']=='' and t['wait_time_unit'] is None and legacy['delay_ms']==250
        assert templates()['FE-CMD-2']['request_template']['remark']=='0007'
        # Independent controls: seeded only in the disposable destination draft. Never
        # copy the plan value into GET when its physical template value is unavailable.
        cond2=f"recipe_version_id={rec} AND command_code='FE-CMD-2'"
        sql(f"UPDATE engineering.recipe_commands SET request_template=(request_template-'remark')||jsonb_build_object('group_index',NULL) WHERE {cond2}")
        drift=templates()['FE-CMD-2']['request_template']; assert drift['group_index'] is None and drift['source_order']==1
        assert fp['commands'][1]['values']['Remark']=='0007' and drift['remark'] is None
        sql(f"UPDATE engineering.recipe_commands SET request_template=request_template||jsonb_build_object('remark','0007') WHERE {cond2}")
        reviewed_rows=templates(); before_snap=sql(f'SELECT steps FROM engineering.released_route_steps WHERE route_id={source}')
        out['legacy_read']={'draft_templates':{code:row['request_template'] for code,row in reviewed_rows.items()},'delay_ms':legacy['delay_ms'],'nonempty_plan_vs_absent_template':['0007',drift['remark']]}
    if upgrade:
        call([core,'migrate'],env); core_port=port(); api_origin=f'http://127.0.0.1:{core_port}'
        service(stack,core,['serve'],dict(env,MES_CORE_PORT=str(core_port)),log); ready(api_origin+'/api/v1/processes')
    call([baseline55 or core,'migrate'],env)
    def confirmation(r):
        st=detail(r)['steps'][0]; recipe=st['recipe']
        return {str(st['id']):dict(recipe_id=recipe['id'],recipe_revision=recipe['revision'])}
    def counts(): return sql('SELECT (SELECT count(*) FROM mes.audit_events),(SELECT count(*) FROM mes.command_receipts),(SELECT count(*) FROM engineering.released_route_steps)')
    def refused(r,review,code):
        before,records=detail(r),counts(); e=blocked(lambda:edit(r,'release',reviewed_copies=review),code)
        assert '409' in e and before==detail(r) and before['status']=='Draft' and records==counts()
        return e
    out['stale_confirmation']=refused(copy_route,{str(copy_step):dict(recipe_id=seed_recipe,recipe_revision=1)},'CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED')
    confirmed=confirmation(copy_route); out['confirmation']=confirmed
    out['release']=edit(copy_route,'release',reviewed_copies=confirmed)
    assert json.loads(sql(f"SELECT changes#>'{{input,reviewed_copies}}' FROM mes.audit_events WHERE action='engineering.edit_route' AND changes#>>'{{input,action}}'='release' AND changes#>>'{{input,route}}'='{copy_route}'"))==confirmed
    w=make_wo(copy_route,'QA-REVIEWED-COPY'); frozen=detail(w['route_version_id'])['steps'][0]['recipe']
    assert frozen['id']==saved['recipe_id'] and frozen['revision']==confirmed[str(copy_step)]['recipe_revision'] and frozen['parameters']['function_plan']==fp
    ordered=[c['command_code'] for c in frozen['commands']]; assert ordered==['FE-CMD-2','FE-CMD-1']
    if legacy_read:
        snap=json.loads(sql(f'SELECT steps FROM engineering.released_route_steps WHERE route_id={copy_route}'))
        assert snap[0]['recipe']==frozen and before_snap==sql(f'SELECT steps FROM engineering.released_route_steps WHERE route_id={source}')
        for row in frozen['commands']:
            seen=reviewed_rows[row['command_code']]; stored=row['request_template']; sent=seen['request_template']
            assert all(sent[k]==v for k,v in stored.items()) and all(sent[k] is None for k in sent.keys()-stored.keys())
            assert seen['delay_ms']==row['delay_ms']
        assert 'remark' not in frozen['commands'][1]['request_template']
        out['legacy_read'].update(snapshot_templates=[x['request_template'] for x in frozen['commands']],reviewed_copies=confirmed,source_snapshot_unchanged=True)
    fixture_input=json.dumps(dict(adapter='fixture-iec-v1',responses={c['request_template']['row_id']:{'ok':True} for c in frozen['commands']}))
    sim=json.loads(call([baseline55 or core,'simulate-plan',w['order_no'],copy_step],env,fixture_input).stdout)['simulation']
    assert [e['command_code'] for e in sim['events']]==ordered
    out.update(wo=w['id'],wo_route=w['route_version_id'],wo_status=w['status'],wo_recipe=frozen['id'],wo_revision=frozen['revision'],order=ordered,simulator=sim['status'])
    out['negative']={}
    foreign=route('QA-SOURCE-370043'); foreign_step=add(foreign,fct['process_id'],fct['recipe']['id'],'FunctionTest')
    edit(foreign,'function_plan',step=foreign_step,plan=dict(plan,protocol='370043')); bind(foreign,foreign_step,fct); edit(foreign,'release'); foreign_recipe=detail(foreign)['steps'][0]['recipe']
    for variant,reason in [('source','FUNCTION_PLAN_COPY_SOURCE_UNVERIFIED'),('cross','CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED'),('false_same','FUNCTION_PLAN_COPY_SOURCE_UNVERIFIED'),('status','CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED'),('row','FUNCTION_PLAN_COPY_ROWS_UNVERIFIED'),('wrong_pin','CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED')]:
        r=route('QA-BAD-'+variant); sid=add(r,fct['process_id'],fct['recipe']['id'],'FunctionTest'); bad=cp.deepcopy(fp)
        if variant=='source': bad['copy_provenance']['source_recipe_revision']+=1
        if variant=='status': bad['copy_provenance']['review_status']='approved'
        if variant=='cross': bad['copy_provenance'].update(source_protocol='370043',cross_protocol=True)
        if variant=='false_same':
            bad['copy_provenance'].update(source_route_id=foreign,source_recipe_id=foreign_recipe['id'],source_recipe_revision=foreign_recipe['revision'])
            for grid in ('commands','points','frames'):
                for line in bad[grid]: line['source_ref']=dict(bad['copy_provenance'])
        if variant=='row': bad['commands'][0]['source_ref']['source_route_id']=-1
        if variant=='wrong_pin': bad['protocol']='370043'; bad['copy_provenance'].update(source_protocol='370043',target_protocol='370043')
        edit(r,'function_plan',step=sid,plan=bad); bind(r,sid,fct)
        out['negative'][variant]=refused(r,confirmation(r),reason)
        stripped=cp.deepcopy(plan); before=counts(); old=detail(r)
        blocked(lambda:edit(r,'function_plan',step=sid,plan=stripped),'INVALID_FUNCTION_PLAN_COPY_PROVENANCE'); assert before==counts() and old==detail(r)
    assert detail(source)==original_route and historical==api('planning/work-orders/'+historical['id'])
    out.update(final_migration=sql('SELECT max(version) FROM _sqlx_migrations'),source_and_old_wo_unchanged=True)
    (output/'evidence.json').write_text(json.dumps(out,indent=2))
    print('PASS',output)
