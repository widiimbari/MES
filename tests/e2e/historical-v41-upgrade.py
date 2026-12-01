"""Verify a historical 0042 fixture and a fresh install against the same release manifest."""
import argparse
import csv
import hashlib
import json
import os
import socket
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

p = argparse.ArgumentParser(description=__doc__)
for name in ('baseline', 'candidate', 'other_line', 'pg_bin', 'proof'):
    p.add_argument(name, type=Path)
p.add_argument('--expected-last', type=int, required=False, default=48)
p.add_argument('--unknown-fixture', type=Path, help='QA-only baseline binary with a synthetic, unrecognized v41')
a = p.parse_args()
if not __debug__:
    p.error('Run without Python optimization; the gate requires its assertions')
for field in ('baseline', 'candidate', 'other_line', 'pg_bin', 'unknown_fixture'):
    if getattr(a, field) is not None:
        setattr(a, field, getattr(a, field).resolve(strict=True))
with socket.socket() as listener:
    listener.bind(('127.0.0.1', 0))
    port = listener.getsockname()[1]
env = dict(os.environ, MES_CORE_DATABASE_URL=f'postgres://mesqa@127.0.0.1:{port}/history_qa')
conn = ['-h', '127.0.0.1', '-p', str(port), '-U', 'mesqa']

def run(*args, check=True):
    r = subprocess.run([str(x) for x in args], env=env, capture_output=True, text=True, errors='replace', timeout=90)
    if check and r.returncode:
        raise RuntimeError(r.stderr or r.stdout)
    return r

def query(sql, db='history_qa'):
    return run(a.pg_bin / 'psql', *conn, '-d', db, '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', sql).stdout.strip()

def history(db='history_qa'):
    return query("SELECT version,encode(checksum,'hex'),success,installed_on,execution_time,description FROM _sqlx_migrations ORDER BY version", db).splitlines()

def expect_v41_mismatch(binary):
    result = run(binary, 'migrate', check=False)
    assert result.returncode != 0 and result.stderr.strip() == 'Error: migration 41 was previously applied but has been modified', result.stderr
    return result

with TemporaryDirectory(prefix='mes-qa-history-') as d:
    cluster = Path(d) / 'pgdata'
    run(a.pg_bin / 'initdb', '-D', cluster, '-U', 'mesqa', '-A', 'trust', '--locale=C', '--encoding=UTF8')
    # A detached postgres on Windows may retain pipe handles after pg_ctl exits.
    with (Path(d) / 'startup.log').open('wb') as log:
        subprocess.run([str(a.pg_bin / 'pg_ctl'), '-D', str(cluster), '-l', str(Path(d) / 'pg.log'),
                        '-o', f'-h 127.0.0.1 -p {port}', '-w', 'start'], env=env,
                       stdin=subprocess.DEVNULL, stdout=log, stderr=log, check=True, timeout=90)
    try:
        run(a.pg_bin / 'createdb', *conn, 'history_qa')
        run(a.baseline, 'migrate')
        before = history()
        # SHA-256 of "version|applied_sha384\n" for each applied row in the archived 0042 QA ledger.
        fingerprint = ''.join('|'.join(row.split('|')[:2])+'\n' for row in before).encode()
        assert len(before) == 42 and hashlib.sha256(fingerprint).hexdigest() == '4ca7880b69e6fa8cd6e66a03712a0719e29f5dfefc6cb1f7ba42e8351be6de8c'
        wrong = expect_v41_mismatch(a.other_line)
        assert before == history()
        run(a.candidate, 'migrate')
        after = history()
        assert before == after[:42] and len(after) == a.expected_last
        with (a.candidate.parent/'source-checksums.tsv').open(encoding='utf-8') as mf:
            expected = [(int(f[:4]), h) for f,h in csv.reader(mf, delimiter='\t')]
        assert [version for version, _ in expected] == list(range(1, a.expected_last+1))
        assert [(int(r.split('|')[0]),r.split('|')[1]) for r in after] == expected
        assert all(row.split('|')[2]=='t' for row in after)
        run(a.candidate,'migrate'); assert after == history()
        assert query("SELECT position('UNSUPPORTED_FLOW_CONTROL' in pg_get_functiondef('mes.check_eligibility(text,integer,integer)'::regprocedure))>0") == 't'
        run(a.pg_bin / 'createdb', *conn, 'fresh_qa')
        env['MES_CORE_DATABASE_URL'] = f'postgres://mesqa@127.0.0.1:{port}/fresh_qa'
        run(a.candidate, 'migrate')
        fresh = query("SELECT version,encode(checksum,'hex'),success FROM _sqlx_migrations ORDER BY version", 'fresh_qa').splitlines()
        assert fresh == [f'{v}|{h}|t' for v,h in expected]
        # Measure the other build's own ledger, rather than trusting its label.
        run(a.pg_bin / 'createdb', *conn, 'other_qa')
        env['MES_CORE_DATABASE_URL'] = f'postgres://mesqa@127.0.0.1:{port}/other_qa'
        run(a.other_line, 'migrate')
        other = history('other_qa')
        inverse = expect_v41_mismatch(a.candidate)
        assert history('other_qa') == other
        unknown_proof = None
        if a.unknown_fixture:
            # SQLx itself creates this ledger from a deliberately different test-only migration.
            run(a.pg_bin / 'createdb', *conn, 'unknown_qa')
            env['MES_CORE_DATABASE_URL'] = f'postgres://mesqa@127.0.0.1:{port}/unknown_qa'
            run(a.unknown_fixture, 'migrate')
            unknown_before = history('unknown_qa')
            sig = lambda rows: [r.split('|')[:3] for r in rows]
            old_sig, unknown_sig = sig(before), sig(unknown_before)
            assert len(unknown_sig) == 42 and [i+1 for i in range(42) if old_sig[i] != unknown_sig[i]] == [41]
            version, checksum, ok = unknown_sig[40]
            assert (version, ok) == ('41', 't') and checksum != sig(other)[40][1]
            assert checksum == (a.unknown_fixture.parent/'unknown-v41.sha384').read_text().strip()
            guard_sql = "SELECT pg_get_functiondef('mes.check_eligibility(text,integer,integer)'::regprocedure)"
            guard_before = query(guard_sql, 'unknown_qa')
            refused = expect_v41_mismatch(a.candidate)
            assert unknown_before == history('unknown_qa') and guard_before == query(guard_sql, 'unknown_qa')
            unknown_proof = dict(sha384=unknown_sig[40][1], fixture_sha256=hashlib.sha256(a.unknown_fixture.read_bytes()).hexdigest(),
                                 refusal=refused.stderr.strip(), exit_code=refused.returncode, rows_unchanged=len(unknown_before),
                                 eligibility_function_unchanged=True, ledger=unknown_before)
        evidence = dict(baseline='reconstructed 0042 fixture, all 42 hashes match prior applied ledger',
                        baseline_ledger=before, candidate_sha256=hashlib.sha256(a.candidate.read_bytes()).hexdigest(), unknown_test=unknown_proof,
                        other_core_sha256=hashlib.sha256(a.other_line.read_bytes()).hexdigest(), other_ledger=other,
                        candidate_rejection_on_other_ledger=inverse.stderr.strip(), other_rows_unchanged=len(other),
                        rejected_other_line=wrong.stderr.strip(), original_rows_unchanged=42,
                        successful_migrations=len(after), repeated_run_unchanged=True, ledger=after, fresh_applied=fresh)
        a.proof.write_text(json.dumps(evidence,indent=2)+'\n',encoding='utf-8')
        print(f'PASS v42 -> v{len(after)}; mismatched package refused; original rows and replay unchanged; all fresh checksums match')
    finally:
        run(a.pg_bin / 'pg_ctl', '-D', cluster, '-m', 'fast', '-w', 'stop')
