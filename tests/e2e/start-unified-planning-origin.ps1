param(
  [Parameter(Mandatory=$true)][string]$FixtureDir,
  [int]$OriginPort = 60439,
  [int]$PgPort = 60438,
  [string]$MesCore = (Join-Path (Get-Location) 'services/runtime/target/release/mes-core.exe'),
  [string]$MigrationTarget = '0044_CURRENT_GUARDS_INCLUDE_0040'
)
$ErrorActionPreference = 'Stop'
$root=(Get-Location).Path
$api=(Resolve-Path 'services/runtime/target/release/mes-api.exe').Path
$core=(Resolve-Path $MesCore).Path
$case=(Resolve-Path $FixtureDir).Path
$dsn="postgres://mesqa@127.0.0.1:$PgPort/mes_unified_qa"
$origin="http://127.0.0.1:$OriginPort"
$env:MES_PORT=[string]$OriginPort
$env:MES_PORTAL_DIR=(Resolve-Path 'apps/portal/dist').Path
$env:MES_DATA_DIR=Join-Path $case 'web-data'
$env:MES_CORE_DATABASE_URL=$dsn
$env:MES_WEB_TRACE_DATABASE_URL=$dsn
$env:MES_LOCAL_ACTOR='demo-ppic'
$apiProc=Start-Process -FilePath $api -WorkingDirectory $root -RedirectStandardOutput (Join-Path $case 'mes-api.stdout.log') -RedirectStandardError (Join-Path $case 'mes-api.stderr.log') -PassThru -WindowStyle Hidden
$apiProc.Id | Set-Content (Join-Path $case 'mes-api.pid')
$ready=$false
for($i=0;$i -lt 100;$i++) {
  try { if ((Invoke-WebRequest -UseBasicParsing -Uri ($origin+'/api/v1/health') -TimeoutSec 2).StatusCode -eq 200) { $ready=$true; break } } catch {}
  Start-Sleep -Milliseconds 100
}
if(!$ready) { Get-Content (Join-Path $case 'mes-api.stderr.log') -Tail 30; throw 'mes-api did not become ready' }
$rootStatus=(Invoke-WebRequest -UseBasicParsing -Uri ($origin+'/') -TimeoutSec 5).StatusCode
$migrationTarget = & "$env:ProgramFiles/PostgreSQL/18/bin/psql.exe" -XqAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $PgPort -U mesqa -d mes_unified_qa -c "SELECT max(version)||'|'||count(*) FROM public._sqlx_migrations"
if ($LASTEXITCODE) { throw 'cannot read migration target' }
@"
CASE=$case
PG_PORT=$PgPort
ORIGIN_PORT=$OriginPort
DSN=$dsn
ORIGIN=$origin
MES_CORE=$core
MES_API=$api
MIGRATION_CHECKSUMS=$case/migration-checksums.tsv
SEED_CHECK=$case/seed-check.txt
VERIFY_LOG=$case/verify-planning-to-delivery.log
API_PID=$($apiProc.Id)
ROOT_STATUS=$rootStatus
HEALTH={"service":"mes-simulator","version":1}
MIGRATION_TARGET=$migrationTarget
"@ | Set-Content (Join-Path $case 'manifest.txt')
@"
`$ErrorActionPreference='Stop'
`$apiPid=$($apiProc.Id)
if (Get-Process -Id `$apiPid -ErrorAction SilentlyContinue) { Stop-Process -Id `$apiPid -Force }
& '$env:ProgramFiles/PostgreSQL/18/bin/pg_ctl.exe' '-D' '$case/pgdata' '-m' 'fast' '-w' 'stop'
"@ | Set-Content (Join-Path $case 'stop-fixture.ps1')
Get-Content (Join-Path $case 'manifest.txt')
