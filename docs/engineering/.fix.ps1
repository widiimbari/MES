$dir = 'C:\Users\hexing-9\Documents\Codex\MES\docs\engineering'
$files = Get-ChildItem -Path $dir -Filter *.md
foreach ($f in $files) {
    $c = [System.IO.File]::ReadAllText($f.FullName, [System.Text.Encoding]::UTF8)
    $o = $c
    $c = [regex]::Replace($c, '`0001`([\u2010-\u2015-])`0039`', '`0001`$1`0040`')
    if ($c -ne $o) {
        [System.IO.File]::WriteAllText($f.FullName, $c, (New-Object System.Text.UTF8Encoding($false)))
        Write-Output ("updated " + $f.Name)
    }
}
