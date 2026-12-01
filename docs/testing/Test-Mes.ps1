<#
.SYNOPSIS
Menjalankan skenario end-to-end installer MES dari direktori kerja mana pun.
.EXAMPLE
./Test-Mes.ps1 -Browser -Gui
#>
param(
    [switch]$Browser,
    [switch]$Gui,
    [string]$PostgresBin,
    [string]$Installer,
    [string]$Python = "python"
)
$project = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$runner = Join-Path $project "tests/e2e/run.py"
$options = @()
if ($Browser) { $options += "--browser" }
if ($Gui) { $options += "--gui" }
if ($PostgresBin) { $options += @("--postgres-bin", $PostgresBin) }
if ($Installer) { $options += @("--installer", $Installer) }
& $Python -u $runner @options
exit $LASTEXITCODE
