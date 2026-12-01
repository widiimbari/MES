"""Run untouched 0049 WO snapshots before/after migration on one disposable PG18 DB.

Requires a real 0049 binary (not a manually populated migration ledger). An optional
unfixed 0052 binary demonstrates both preflight failures before retrying the same scans.
"""
import argparse
from contextlib import ExitStack, contextmanager
from hashlib import sha256
import json
import os
import subprocess
from pathlib import Path
from runpy import run_path
import tempfile
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

helpers = run_path(str(Path(__file__).with_name('station-fixture-runs.py')))
call, port, ready, service, ROOT = [helpers[k] for k in ('call','port','ready','service','ROOT')]


def check_command_sequence(stage, reported, recipe_commands, run_commands):
    required = {1: 25, 2: 3}[stage]  # FCT and Calibration in this fixture
    expected = [row['id'] for row in recipe_commands]
    actual = [row['command_id'] for row in run_commands]
    assert required == reported == len(expected) == len(actual), (stage, required, reported, len(expected), len(actual))
    assert actual == expected, (stage, expected, actual)


def exercise(args, work, stack):
    pg = args.postgres_bin.resolve()
    pg_port = port()
    env = dict(os.environ, PGHOST='127.0.0.1', PGPORT=str(pg_port), PGDATABASE='funcaudit', PGUSER='mesqa',
               MES_CORE_DATABASE_URL=f'postgres://mesqa@127.0.0.1:{pg_port}/funcaudit', MES_LOCAL_ACTOR='demo-ppic')
    cluster = work/'pgdata'
    call([pg/'initdb','-A','trust','-U','mesqa','--locale=C','--encoding=UTF8','-D',cluster],env)
    subprocess.run([str(pg/'pg_ctl'),'-D',str(cluster),'-l',str(work/'postgres.log'),'-o',f'-h 127.0.0.1 -p {pg_port}','-w','start'],env=env,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,check=True,timeout=60)
    stack.callback(call,[pg/'pg_ctl','-D',cluster,'-m','fast','-w','stop'],env)
    call([pg/'createdb','funcaudit'],env)
    psql = [pg/'psql','-XqAt','-v','ON_ERROR_STOP=1']
    def sql(q): return call(psql,env,q).stdout.strip()
    def ledger(condition):
        return sql("SELECT to_jsonb(m) FROM _sqlx_migrations m WHERE "+condition+" ORDER BY version")
    def frozen():
        return sql("SELECT to_jsonb(r) FROM engineering.released_route_steps r ORDER BY route_id")
    call([*psql,'-f',ROOT/'dist/database/mes-demo.sql'],env)
    call([args.legacy_core,'migrate'],env)
    assert sql('SELECT max(version) FROM _sqlx_migrations')=='49'
    for name in ['function-plan-calibration.sql','station-fixture-runs.sql']:
        call([*psql,'-1','-f',ROOT/'tests/fixtures'/name],env)
    before, old_ledger = frozen(), ledger('true')
    wo = 'QA-ST-EVAL'
    def trace(wo):
        return json.loads(sql("""SELECT jsonb_agg(to_jsonb(t) ORDER BY position) FROM (
          SELECT o.id wo_id,o.route_version_id route,s.value->>'id' step,s.value->'position' position,
            s.value->'recipe' recipe FROM planning.production_orders o JOIN engineering.released_route_steps r ON r.route_id=o.route_version_id
            CROSS JOIN LATERAL jsonb_array_elements(r.steps) s WHERE o.order_no='%s') t"""%wo))
    steps = trace(wo)[:2]
    for s in steps:
        assert 'template_kind' not in s['recipe']
        assert all('evaluator_code' not in i and 'evaluator_version' not in i and i['evaluator_id'] for i in s['recipe']['items'])
    def barcode(wo,slot):
        return sql("SELECT primary_barcode FROM production.units WHERE order_id=(SELECT id FROM planning.production_orders WHERE order_no='%s') ORDER BY primary_barcode OFFSET %d LIMIT 1"%(wo,slot-1))
    @contextmanager
    def servers(exe):
        with ExitStack() as processes:
            log=processes.enter_context((work/'services.log').open('ab'))
            urls=[]
            for agent in ('AG-PRC-09','AG-PRC-15'):
                p=port(); service(processes,exe,['serve'],dict(env,MES_CORE_PORT=str(p),MES_FIXTURE_AGENT=agent),log)
                root=f'http://127.0.0.1:{p}/api/v1/'
                ready(root+'processes'); urls.append(root)
            yield urls
    def scan(urls,order,slot,stage,expected,legacy_metadata=False):
        prefix=urls[stage-1]; s=trace(order)[stage-1]; unit=barcode(order,slot)
        stats="""SELECT jsonb_build_array((SELECT count(*) FROM production.process_runs),
          (SELECT count(*) FROM production.item_dispatches),(SELECT count(*) FROM quality.station_command_results),
          (SELECT count(*) FROM mes.configuration_snapshots),(SELECT count(*) FROM mes.command_receipts))"""
        prior=sql(stats); key=str(uuid4())
        req=Request(prefix+'station/fixture-runs',data=json.dumps({'barcode':unit,'step':int(s['step'])}).encode(),
                    headers={'Content-Type':'application/json','Idempotency-Key':key})
        try: response=urlopen(req,timeout=10)
        except HTTPError as err: response=err
        with response:
            result=json.load(response)
            if expected not in ('PASS','TEST_NG'):
                assert response.status==409 and result['error']==expected,(response.status,result,expected)
                assert sql(stats)==prior
                return {'step':s['step'],'slot':slot,'refused':expected,'writes':0}
            assert response.status==200 and result['outcome']==expected,(response.status,result)
        assert (result['wo'],result['route'],result['recipe'])==(order,s['route'],s['recipe']['id'])
        with urlopen(prefix+'station/fixture-runs/'+result['run'],timeout=10) as res: evidence=json.load(res)
        assert evidence['context']['recipe_revision']==s['recipe']['revision']
        assert evidence['context']['recipe']==s['recipe']['id'] and evidence['context']['step']==int(s['step'])
        if legacy_metadata: assert evidence['context']['metadata_source']=='pinned_recipe_refs'
        check_command_sequence(stage, result['commands'], s['recipe']['commands'], evidence['commands'])
        if stage==2:
            assert [x['item'] for x in evidence['items']]==[i['id'] for i in s['recipe']['items']]
            assert evidence['items'][1]['parent_result']==evidence['items'][0]['result']
            assert evidence['items'][1]['samples'][0]['value']==(0.25 if expected=='PASS' else 1.25)
        assert int(json.loads(sql(stats))[0])==int(json.loads(prior)[0])+1
        return {'slot':slot,'recipe':result['recipe'],'recipe_revision':s['recipe']['revision'],'step':s['step'],'run':result['run'],'commands':result['commands'],'outcome':expected}

    with servers(args.legacy_core) as urls:
        first=[scan(urls,wo,1,1,'PASS'),scan(urls,wo,1,2,'PASS'),scan(urls,wo,4,1,'PASS')]
    proof={'before_0049':first,'wo':wo,'wo_id':steps[0]['wo_id'],'route':steps[0]['route']}
    if args.unfixed_core:
        call([args.unfixed_core,'migrate'],env)
        assert sql('SELECT max(version) FROM _sqlx_migrations')=='52' and frozen()==before
        at52=ledger('true')
        with servers(args.unfixed_core) as urls:
            proof['unfixed_0052']=[scan(urls,wo,6,1,'COMMAND_PASS_EVIDENCE_REQUIRED'),scan(urls,wo,4,2,'UNSUPPORTED_ITEM_EVALUATOR')]
    call([args.candidate_core,'migrate'],env)
    version=sql('SELECT max(version) FROM _sqlx_migrations')
    assert int(version)>=52 and ledger('version<=49')==old_ledger
    if args.unfixed_core: assert ledger('version<=52')==at52
    upgraded=frozen(); assert upgraded==before and trace(wo)[:2]==steps
    with servers(args.candidate_core) as urls:
        proof['fixed_'+version.zfill(4)]=[scan(urls,wo,6,1,'PASS',True),scan(urls,wo,4,2,'TEST_NG',True),scan(urls,wo,6,2,'PASS',True)]
        proof['refusals']=[scan(urls,'QA-ST-'+v,1,1,err) for v,err in [('NOEVAL','COMMAND_PASS_EVIDENCE_REQUIRED'),
                           ('NOCHECK','COMMAND_PASS_EVIDENCE_REQUIRED'),('CONTROL2','DIRECT_ENTRY_AUTH_REQUIRED')]]
        # Retired evaluator evidence cannot be replaced by its label, or by a different active definition.
        scan(urls,wo,5,1,'PASS',True)
        eid=int(steps[1]['recipe']['items'][1]['evaluator_id'])
        sql('UPDATE engineering.evaluator_defs SET active=false WHERE id=%d'%eid)
        proof['refusals'].append(scan(urls,wo,5,2,'UNSUPPORTED_ITEM_EVALUATOR'))
    after=frozen(); assert after==upgraded and ledger('version<=49')==old_ledger
    proof['snapshot_sha256']={k:sha256(v.encode()).hexdigest() for k,v in [('0049',before),('after_upgrade',upgraded),('after_scans',after)]}
    proof['unchanged_ledger_rows']=len(old_ledger.splitlines()); proof['candidate_sha256']=sha256(args.candidate_core.read_bytes()).hexdigest()
    return proof

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    if not __debug__: parser.error('assertions required')
    for name in ('legacy-core','candidate-core','unfixed-core','postgres-bin'):
        parser.add_argument('--'+name,type=lambda p: Path(p).resolve(strict=True),required=name!='unfixed-core')
    args=parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='mes-station-upgrade-') as folder, ExitStack() as stack:
        result=exercise(args,Path(folder),stack)
    print(json.dumps(result,indent=2))
