"""Time the first portal-origin release after restoring the synthetic P05 acceptance dump."""
from argparse import ArgumentParser
from contextlib import ExitStack
from hashlib import sha256
import json
import os
from pathlib import Path
from runpy import run_path
import subprocess
from tempfile import TemporaryDirectory
from time import perf_counter
from urllib.request import Request, urlopen
from uuid import uuid4

h = run_path(str(Path(__file__).with_name('station-fixture-runs.py')))
call, port, ready, service = (h[k] for k in ('call','port','ready','service'))
p = ArgumentParser(description=__doc__)
for name in ('bin_dir','pg_bin','dump','output'): p.add_argument(name,type=Path)
p.add_argument('--max-seconds', type=float, default=5)
a = p.parse_args()
if not __debug__: p.error('assertions required')
pg, exe = a.pg_bin.resolve(), a.bin_dir.resolve()
dump_hash = sha256(a.dump.read_bytes()).hexdigest()
assert dump_hash == 'bbfe16725919b4cd8e0bfe4b95a8cac0f0aed6c279dcf1ee787f0073b9d40837'
with TemporaryDirectory(prefix='mes-release-cold-') as temp, ExitStack() as stack:
    work = Path(temp); cluster = work/'db'; pglog = work/'pg.log'; log = stack.enter_context((work/'service.log').open('wb'))
    n, ap = port(),port(); dsn = f'postgres://mesqa@127.0.0.1:{n}/releaseqa'
    env = dict(os.environ,PGHOST='127.0.0.1',PGPORT=str(n),PGUSER='mesqa',PGDATABASE='releaseqa',
               MES_CORE_DATABASE_URL=dsn,MES_WEB_TRACE_DATABASE_URL=dsn,MES_LOCAL_ACTOR='demo-ppic',MES_DATA_DIR=temp,MES_PORT=str(ap))
    for key in ('MES_PUBLIC_DEMO','MES_DEMO_DATABASE_URL'): env.pop(key,None)
    call([pg/'initdb','-A','trust','-U','mesqa','--locale=C','--encoding=UTF8','-D',cluster],env)
    subprocess.run([str(pg/'pg_ctl'),'-D',str(cluster),'-l',str(pglog),'-o',f'-h 127.0.0.1 -p {n} -c autovacuum=off','-w','start'],
                   stdin=subprocess.DEVNULL,stdout=log,stderr=log,check=True,timeout=60,env=env)
    stack.callback(call,[pg/'pg_ctl','-D',cluster,'-m','fast','-w','stop'],env)
    call([pg/'createdb','releaseqa'],env)
    call([pg/'pg_restore','--exit-on-error','--no-owner','--no-acl','-d','releaseqa',a.dump],env)
    def sql(q): return call([pg/'psql','-XqAt','-v','ON_ERROR_STOP=1'],env,q).stdout.strip()
    call([exe/'mes-core','migrate'],env)
    wo,version = sql("SELECT id,edit_version FROM planning.production_orders WHERE order_no='P05-PRIVATE-10000' AND status='Draft'").split('|')
    stats = sql("SELECT tablename,count(*) FROM pg_stats WHERE schemaname='production' AND tablename IN ('units','serial_reservations') GROUP BY 1 ORDER BY 1")
    assert not stats,stats
    # Capture the actual nested allocation statement from the request, without per-row timer overhead.
    sql("ALTER DATABASE releaseqa SET session_preload_libraries='auto_explain'; ALTER DATABASE releaseqa SET auto_explain.log_min_duration=0; ALTER DATABASE releaseqa SET auto_explain.log_nested_statements=on; ALTER DATABASE releaseqa SET auto_explain.log_analyze=on; ALTER DATABASE releaseqa SET auto_explain.log_timing=off;")
    service(stack,exe/'mes-api.exe',[],env,log); base=f'http://127.0.0.1:{ap}/api/v1/'
    ready(base+'health'); offset=pglog.stat().st_size
    path=f'planning/work-orders/{wo}'; body={'version':int(version)}
    t=perf_counter()
    with urlopen(Request(base+path+'/release',json.dumps(body).encode(),{'Content-Type':'application/json','Idempotency-Key':str(uuid4())}),timeout=240) as response:
        result=json.load(response); code=response.status
    elapsed=perf_counter()-t
    with pglog.open('rb') as f: f.seek(offset); lines=f.read().decode('utf8',errors='replace').splitlines()
    start=next(i for i,s in enumerate(lines) if s.strip().startswith('Query Text: WITH units AS ('))
    end=next(i for i in range(start+1,len(lines)) if not lines[i].startswith(('\t',' ')))
    plan='\n'.join(lines[start:end]); assert 'LockRows' in plan and 'actual rows=10000' in plan
    a.output.with_suffix('.plan.txt').write_text(plan,encoding='utf8')
    assert code==200 and result==dict(id=wo,order_no='P05-PRIVATE-10000',status='Released',version=int(version)+1), result
    assert sql(f"SELECT status,edit_version FROM planning.production_orders WHERE id='{wo}'")==f'Released|{int(version)+1}'
    evidence=dict(seconds=elapsed,http=code,request=body,response=result,stats_before_post=stats,autovacuum=False,
                  allocation_rows=int(sql(f"SELECT count(*) FROM production.units WHERE order_id='{wo}'")),
                  dump_sha256=dump_hash,migration=sql('SELECT max(version) FROM _sqlx_migrations'),
                  binaries={f.name:sha256(f.read_bytes()).hexdigest() for f in (exe/'mes-api.exe',exe/'mes-core.exe')})
    assert evidence['allocation_rows']==10000
    a.output.write_text(json.dumps(evidence,indent=2),encoding='utf8'); print(f'{code} {elapsed:.3f}s',flush=True)
    assert elapsed < a.max_seconds,(elapsed,a.max_seconds)
