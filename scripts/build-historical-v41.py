"""Build the 92dd9b43 ledger line (both Windows binaries); never connect to a DB."""
import argparse
import hashlib
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1] / 'services' / 'runtime'
HIST = '92dd9b4303233b97caafb803ca277d909cfc89453ff323f6f8da5a08d53f3e68c98a2536ac5e5a7f53ede2f766cea135'

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='new directory; never overwrites an existing package')
    args = parser.parse_args()
    if args.output.exists():
        parser.error('output already exists')
    old = next((ROOT / 'history' / '0041-92dd9b43').glob('0041_*.sql'))
    if hashlib.sha384(old.read_bytes()).hexdigest() != HIST:
        raise SystemExit('historical 0041 checksum mismatch')
    with TemporaryDirectory(prefix='mes-v41-build-') as temp:
        stage = Path(temp) / 'runtime'
        shutil.copytree(ROOT, stage, ignore=shutil.ignore_patterns('target', 'history', '.git'))
        shutil.copyfile(old, stage / 'migrations' / old.name)
        subprocess.run(['cargo', 'build', '--release', '--locked', '--bin', 'mes-core', '--bin', 'mes-api',
                        '--target-dir', str(stage / 'target')], cwd=stage, check=True)
        args.output.mkdir(parents=True, exist_ok=False)
        for name in ['mes-core.exe', 'mes-api.exe']:
            shutil.copy2(stage / 'target' / 'release' / name, args.output / name)
        with (args.output / 'source-checksums.tsv').open('w', encoding='utf-8') as manifest:
            for sql in sorted((stage / 'migrations').glob('*.sql')):
                print(sql.name, hashlib.sha384(sql.read_bytes()).hexdigest(), sep='\t', file=manifest)
