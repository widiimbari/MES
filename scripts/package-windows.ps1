param(
    [string]$StationExe, [string]$RuntimeDir, [string]$NativeDllDir,
    [string]$Compiler
)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
if (-not $Compiler) {
    $Compiler = Join-Path $project 'build/tooling/inno-6.4.3/ISCC.exe'
    if (!(Test-Path -LiteralPath $Compiler)) {
        $Compiler = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
    }
}
if (-not $StationExe) { $StationExe = Join-Path $project 'apps/station/target/release/mes-station.exe' }
if (-not $RuntimeDir) { $RuntimeDir = Join-Path $project 'services/runtime/target/release' }
$stage = Join-Path $project ('build/stage/' + [guid]::NewGuid().ToString('N'))
$release = Join-Path $project 'dist/windows'
$portal = Join-Path $project 'apps/portal/dist-simulator'
New-Item -ItemType Directory -Force -Path $stage,$release | Out-Null
foreach ($file in @($StationExe,(Join-Path $RuntimeDir 'mes-api.exe'),(Join-Path $RuntimeDir 'mes-engine.exe'))) {
    Copy-Item -LiteralPath $file -Destination $stage
}
if ($NativeDllDir) {
    foreach ($dll in @('libc++.dll','libunwind.dll','libwinpthread-1.dll')) {
        $source = Join-Path $NativeDllDir $dll
        if (Test-Path -LiteralPath $source) { Copy-Item -LiteralPath $source -Destination $stage }
    }
}
foreach ($name in @('index.html','portal.js','portal.css')) {
    if (!(Test-Path (Join-Path $portal $name))) { throw "Build portal belum tersedia: $name" }
}
Copy-Item -LiteralPath $portal -Destination (Join-Path $stage 'portal') -Recurse
& $Compiler "/DStageDir=$stage" "/DReleaseDir=$release" (Join-Path $project 'packaging/windows/mes-station.iss')
if ($LASTEXITCODE) { throw "ISCC gagal ($LASTEXITCODE)" }
$file = Get-Item (Join-Path $release 'Hexing-MES-Station-Simulator-0.1.0-x64-Setup.exe')
(Get-FileHash $file.FullName -Algorithm SHA256).Hash.ToLower() + '  ' + $file.Name | Set-Content -Encoding ascii ($file.FullName + '.sha256')
Write-Output $file.FullName

