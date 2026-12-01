param(
    [ValidateRange(1,65535)][int]$Port = 47131,
    [string]$DataDir,
    [string]$ApiExe,
    [switch]$DemoTrace,
    [switch]$DemoDatabase,
    [switch]$Simulator
)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$portal = Join-Path $project $(if($Simulator){'apps/portal/dist-simulator'}else{'apps/portal/dist'})
if (!(Test-Path -LiteralPath (Join-Path $portal 'portal.js'))) {
    throw 'Bangun Web UI terlebih dahulu dengan npm.cmd --prefix apps/portal run build.'
}
if (!$ApiExe) {
    $ApiExe = @('build/runtime-engineering/release/mes-api.exe','build/runtime-portal/release/mes-api.exe','build/runtime-dashboard/release/mes-api.exe', 'build/runtime-stock/release/mes-api.exe', 'build/runtime/release/mes-api.exe', 'services/runtime/target/release/mes-api.exe') |
        ForEach-Object { Join-Path $project $_ } |
        Where-Object { Test-Path -LiteralPath $_ } |
        Sort-Object { (Get-Item -LiteralPath $_).LastWriteTimeUtc } -Descending | Select-Object -First 1
}
if (!$ApiExe -or !(Test-Path -LiteralPath $ApiExe)) {
    throw 'Pilih mes-api.exe dengan -ApiExe atau bangun services/runtime dalam mode release.'
}
if (!$DataDir) { $DataDir = Join-Path $project 'build/web-preview/data' }
$managedDemo = !$Simulator -and ($DemoDatabase -or (!$env:MES_CORE_DATABASE_URL -and (Test-Path (Join-Path $project 'build/local-demo-postgres/credential.xml'))))
if ($managedDemo) {
    & (Join-Path $PSScriptRoot 'Start-DemoDatabase.ps1')
    $migrator = Join-Path (Split-Path -Parent $ApiExe) 'mes-core.exe'
    if (!(Test-Path -LiteralPath $migrator)) { throw 'Paket portal memerlukan mes-core.exe untuk migrasi PostgreSQL lokal.' }
    & $migrator migrate
    if ($LASTEXITCODE) { throw 'Migrasi PostgreSQL demo gagal.' }
    if (!$env:MES_LOCAL_ACTOR) { $env:MES_LOCAL_ACTOR = 'demo-ppic' }
    $DemoTrace = $true
}
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = (Resolve-Path -LiteralPath $ApiExe).Path
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$psi.EnvironmentVariables['MES_PORT'] = [string]$Port
$psi.EnvironmentVariables['MES_PORTAL_DIR'] = $portal
$psi.EnvironmentVariables['MES_DATA_DIR'] = [IO.Path]::GetFullPath($DataDir)
$psi.EnvironmentVariables.Remove('MES_DEMO_DATABASE_URL')
if ($Simulator) { $psi.EnvironmentVariables.Remove('MES_CORE_DATABASE_URL') }
if ($DemoTrace) {
    if ([string]::IsNullOrWhiteSpace($env:MES_CORE_DATABASE_URL)) {
        throw 'Isi MES_CORE_DATABASE_URL dengan koneksi database hasil restore sebelum memakai -DemoTrace.'
    }
    $psi.EnvironmentVariables['MES_WEB_TRACE_DATABASE_URL'] = $env:MES_CORE_DATABASE_URL
} else {
    $psi.EnvironmentVariables.Remove('MES_WEB_TRACE_DATABASE_URL')
}
$server = [Diagnostics.Process]::Start($psi)
try {
    Write-Output "Web MES lokal di http://127.0.0.1:$Port/. Tekan Ctrl+C untuk berhenti."
    while (!$server.WaitForExit(10000)) {
        if ($managedDemo) {
            & (Join-Path $env:ProgramFiles 'PostgreSQL/18/bin/pg_isready.exe') -h 127.0.0.1 -p 47141 -U mes_portal -d mes_demo *> $null
            if ($LASTEXITCODE -ne 0) { & (Join-Path $PSScriptRoot 'Start-DemoDatabase.ps1') }
        }
    }
    if ($server.ExitCode) { throw "API lokal berhenti dengan kode $($server.ExitCode)." }
} finally {
    if (!$server.HasExited) { $server.Kill(); $server.WaitForExit() }
    $server.Dispose()
}

