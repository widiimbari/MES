param(
  [string]$MesCore = (Join-Path (Get-Location) 'services/runtime/target/release/mes-core.exe'),
  [string]$MesApi = (Join-Path (Get-Location) 'services/runtime/target/release/mes-api.exe'),
  [int]$PgPort = 0,
  [int]$OriginPort = 0,
  [string]$FixtureDir = ""
)
$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$pg = Join-Path $env:ProgramFiles 'PostgreSQL/18/bin'
$MesCore = (Resolve-Path $MesCore).Path
$MesApi = (Resolve-Path $MesApi).Path
if (!$FixtureDir) { $FixtureDir = Join-Path $root ('tests/e2e/artifacts/unified-planning-to-delivery-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) }
New-Item -ItemType Directory -Force -Path $FixtureDir | Out-Null
$FixtureDir = (Resolve-Path -LiteralPath $FixtureDir).Path
if (!$PgPort) {
  $probe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0); $probe.Start(); $PgPort=$probe.LocalEndpoint.Port; $probe.Stop()
}
if (!$OriginPort) {
  $probe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0); $probe.Start(); $OriginPort=$probe.LocalEndpoint.Port; $probe.Stop()
}
$cluster = Join-Path $FixtureDir 'pgdata'
if (Test-Path $cluster) { throw "Use a new fixture directory: $cluster already exists" }
if ($PgPort -eq $OriginPort) { throw 'PostgreSQL and API ports must differ' }
$dsn = "postgres://mesqa@127.0.0.1:$PgPort/mes_unified_qa"
$origin = "http://127.0.0.1:$OriginPort"
function Run([string]$File, [string[]]$ArgList, [string]$Log) {
  & $File @ArgList *> $Log
  if ($LASTEXITCODE) { throw "$File failed with exit code $LASTEXITCODE. See $Log" }
}
Run (Join-Path $pg 'initdb.exe') @('-D',$cluster,'-A','trust','-U','mesqa','--locale=C','--encoding=UTF8') (Join-Path $FixtureDir 'initdb.log')
$postgres = Start-Process -FilePath (Join-Path $pg 'postgres.exe') -ArgumentList "-D `"$cluster`" -h 127.0.0.1 -p $PgPort" -RedirectStandardOutput (Join-Path $FixtureDir 'pg-start.log') -RedirectStandardError (Join-Path $FixtureDir 'postgres.log') -PassThru -WindowStyle Hidden
$api = $null
try {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $readyLog = Join-Path $FixtureDir 'pg-ready.log'
  do {
    if ($postgres.HasExited) { throw "Fixture PostgreSQL exited ($($postgres.ExitCode)); see $FixtureDir/postgres.log" }
    & (Join-Path $pg 'pg_isready.exe') -q -h 127.0.0.1 -p $PgPort -U mesqa -d postgres -t 1
    $probeExit = $LASTEXITCODE
    "elapsed_ms=$($watch.ElapsedMilliseconds) port=$PgPort pg_isready=$probeExit" | Add-Content $readyLog
    if ($probeExit -eq 0) { break }
    Start-Sleep -Milliseconds 200
  } while ($watch.Elapsed.TotalSeconds -lt 30)
  if ($probeExit -ne 0) { throw "Fixture PostgreSQL not ready within 30 seconds; see $readyLog" }
  $dataDir = & (Join-Path $pg 'psql.exe') -XqAt -w -h 127.0.0.1 -p $PgPort -U mesqa -d postgres -c 'SHOW data_directory'
  if ($LASTEXITCODE -ne 0 -or !$dataDir -or [IO.Path]::GetFullPath($dataDir) -ne $cluster -or $postgres.HasExited) { throw "Port $PgPort is not serving this fixture" }
  'identity=fixture-directory-confirmed' | Add-Content $readyLog
Run (Join-Path $pg 'createdb.exe') @('-h','127.0.0.1','-p',$PgPort,'-U','mesqa','mes_unified_qa') (Join-Path $FixtureDir 'createdb.log')
Run (Join-Path $pg 'psql.exe') @('-X','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',$PgPort,'-U','mesqa','-d','mes_unified_qa','-1','-f',(Join-Path $root 'dist/database/mes-demo.sql')) (Join-Path $FixtureDir 'restore.log')
$env:MES_CORE_DATABASE_URL = $dsn
Run $MesCore @('migrate') (Join-Path $FixtureDir 'mes-core-migrate-1.log')
Run $MesCore @('migrate') (Join-Path $FixtureDir 'mes-core-migrate-2.log')
$checksumSql = "SELECT version||E'\t'||description||E'\t'||encode(checksum,'hex') FROM public._sqlx_migrations ORDER BY version;"
Run (Join-Path $pg 'psql.exe') @('-X','-At','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',$PgPort,'-U','mesqa','-d','mes_unified_qa','-c',$checksumSql) (Join-Path $FixtureDir 'migration-checksums.tsv')
$migrationTarget = & (Join-Path $pg 'psql.exe') -XqAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $PgPort -U mesqa -d mes_unified_qa -c "SELECT max(version)||'|'||count(*) FROM public._sqlx_migrations"
if ($LASTEXITCODE) { throw 'cannot read migration target' }
$seedSql = "SELECT 'route' AS kind,count(*) FROM engineering.route_versions WHERE code='DEMO-E2E' UNION ALL SELECT 'wo',count(*) FROM planning.production_orders WHERE order_no='WO-DEMO-E2E' UNION ALL SELECT 'mr',count(*) FROM planning.material_requests WHERE request_no='MR-DEMO-E2E' UNION ALL SELECT 'units',count(*) FROM production.units u JOIN planning.production_orders o ON o.id=u.order_id WHERE o.order_no='WO-DEMO-E2E' UNION ALL SELECT 'trace',count(*) FROM demo_logistics.unit_trace WHERE wo='WO-DEMO-E2E';"
Run (Join-Path $pg 'psql.exe') @('-X','-At','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',$PgPort,'-U','mesqa','-d','mes_unified_qa','-c',$seedSql) (Join-Path $FixtureDir 'seed-check.txt')
Run (Join-Path $pg 'psql.exe') @('-X','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',$PgPort,'-U','mesqa','-d','mes_unified_qa','-f',(Join-Path $root 'tests/database/verify-planning-to-delivery.sql')) (Join-Path $FixtureDir 'verify-planning-to-delivery.log')
$env:MES_PORT = [string]$OriginPort
$env:MES_PORTAL_DIR = (Resolve-Path (Join-Path $root 'apps/portal/dist')).Path
$env:MES_DATA_DIR = Join-Path $FixtureDir 'web-data'
$env:MES_WEB_TRACE_DATABASE_URL = $dsn
$env:MES_LOCAL_ACTOR = 'demo-ppic'
$api = Start-Process -FilePath $MesApi -WorkingDirectory $root -RedirectStandardOutput (Join-Path $FixtureDir 'mes-api.stdout.log') -RedirectStandardError (Join-Path $FixtureDir 'mes-api.stderr.log') -PassThru -WindowStyle Hidden
$api.Id | Set-Content (Join-Path $FixtureDir 'mes-api.pid')
$ready = $false
for ($i=0; $i -lt 100; $i++) {
  if ($api.HasExited) { throw "Fixture mes-api exited ($($api.ExitCode)); see $FixtureDir/mes-api.stderr.log" }
  try { if ((Invoke-WebRequest -UseBasicParsing -Uri ($origin + '/api/v1/health') -TimeoutSec 2).StatusCode -eq 200) { $ready=$true; break } } catch {}
  Start-Sleep -Milliseconds 100
}
if (!$ready) { throw "mes-api did not become ready; see $FixtureDir/mes-api.stderr.log" }
@"
CASE=$FixtureDir
PG_PORT=$PgPort
ORIGIN_PORT=$OriginPort
DSN=$dsn
ORIGIN=$origin
MES_CORE=$MesCore
MES_API=$MesApi
MIGRATION_CHECKSUMS=$FixtureDir/migration-checksums.tsv
SEED_CHECK=$FixtureDir/seed-check.txt
VERIFY_LOG=$FixtureDir/verify-planning-to-delivery.log
API_PID=$($api.Id)
MIGRATION_TARGET=$migrationTarget
"@ | Set-Content (Join-Path $FixtureDir 'manifest.txt')
@"
`$ErrorActionPreference='Stop'
`$apiPid=$($api.Id)
if (Get-Process -Id `$apiPid -ErrorAction SilentlyContinue) { Stop-Process -Id `$apiPid -Force }
& '$pg/pg_ctl.exe' '-D' '$cluster' '-m' 'fast' '-w' 'stop'
"@ | Set-Content (Join-Path $FixtureDir 'stop-fixture.ps1')
Write-Output "READY $FixtureDir"
Get-Content (Join-Path $FixtureDir 'manifest.txt')
Write-Output 'CHECKSUM_40_42'
Select-String -Path (Join-Path $FixtureDir 'migration-checksums.tsv') -Pattern '^(40|41|42)\t'
Write-Output 'SEED'
Get-Content (Join-Path $FixtureDir 'seed-check.txt')
} catch {
  if ($api -and !$api.HasExited) { $api.Kill(); $api.WaitForExit() }
  if (!$postgres.HasExited) { & (Join-Path $pg 'pg_ctl.exe') -D $cluster -m fast -w stop *> (Join-Path $FixtureDir 'pg-stop.log') }
  throw
}
