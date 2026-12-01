# Local PostgreSQL for the downloadable MES dataset. The Windows account owns the connection credential.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$folder = Join-Path $project 'build/local-demo-postgres'
$cluster = Join-Path $folder 'data'
$pgBin = Join-Path $env:ProgramFiles 'PostgreSQL/18/bin'
$port = 47141
$role = 'mes_portal'
$db = 'mes_demo'
$dump = Join-Path $project 'dist/database/mes-demo.sql'
if (!(Test-Path "$pgBin/initdb.exe") -or !(Test-Path $dump)) { throw 'PostgreSQL 18 dan dump MES diperlukan.' }
[void](New-Item -ItemType Directory -Force $folder)
$lock = [IO.File]::Open((Join-Path $folder 'setup.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
$previous = $env:PGPASSWORD
try {
    $key = Join-Path $folder 'credential.xml'
    if (!(Test-Path $key)) {
        if (Test-Path (Join-Path $cluster 'PG_VERSION')) { throw 'Kredensial cluster demo yang sudah ada tidak ditemukan.' }
        $secret = ConvertTo-SecureString ([guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')) -AsPlainText -Force
        [System.Management.Automation.PSCredential]::new($role,$secret) | Export-Clixml $key
    }
    $credential = Import-Clixml $key
    $env:PGPASSWORD = $credential.GetNetworkCredential().Password
    if (!(Test-Path (Join-Path $cluster 'PG_VERSION'))) {
        $pwfile = [IO.Path]::GetTempFileName()
        try {
            [IO.File]::WriteAllText($pwfile, $env:PGPASSWORD, [Text.Encoding]::ASCII)
            & "$pgBin/initdb.exe" -D $cluster -U $role "--pwfile=$pwfile" --auth=scram-sha-256 --encoding=UTF8 --locale=C *> (Join-Path $folder 'init.log')
            if ($LASTEXITCODE) { throw 'Inisialisasi cluster demo gagal. Periksa build/local-demo-postgres/init.log.' }
        } finally { [IO.File]::Delete($pwfile) }
    }
    $conn = @('-h','127.0.0.1','-p',[string]$port,'-U',$role)
    & "$pgBin/pg_isready.exe" @conn -d postgres *> $null
    if ($LASTEXITCODE -ne 0) {
        $server = Start-Process -FilePath "$pgBin/postgres.exe" -ArgumentList @('-D', ('"' + $cluster + '"'), '-h', '127.0.0.1', '-p', $port) -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $folder 'postgres.log')
        for ($attempt=0; $attempt -lt 60 -and !$server.HasExited; $attempt++) {
            & "$pgBin/pg_isready.exe" -h 127.0.0.1 -p $port -U $role -d postgres *> $null
            if ($LASTEXITCODE -eq 0) { break }
            Start-Sleep -Milliseconds 250
        }
        if ($server.HasExited -or $LASTEXITCODE) { throw 'PostgreSQL demo gagal berjalan. Periksa build/local-demo-postgres/postgres.log.' }
    }
    $activeDirectory = & "$pgBin/psql.exe" @conn -XwAt -d postgres -c 'SHOW data_directory'
    if ($LASTEXITCODE -or !$activeDirectory -or [IO.Path]::GetFullPath($activeDirectory) -ne [IO.Path]::GetFullPath($cluster)) {
        throw 'Port 47141 tidak terhubung ke cluster demo proyek ini.'
    }
    $exists = & "$pgBin/psql.exe" @conn -XwAt -d postgres -c "SELECT 1 FROM pg_database WHERE datname='mes_demo'"
    if ($LASTEXITCODE) { throw 'Koneksi ke cluster demo gagal.' }
    if (!$exists) {
        & "$pgBin/createdb.exe" @conn -T template0 $db
        if ($LASTEXITCODE) { throw 'Pembuatan database demo gagal.' }
    }
    $empty = & "$pgBin/psql.exe" @conn -XwAt -d $db -c "SELECT NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','information_schema') AND nspname NOT LIKE 'pg_%') AND NOT EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace)"
    if ($LASTEXITCODE) { throw 'Pemeriksaan database demo gagal.' }
    if ($empty -eq 't') {
        & "$pgBin/psql.exe" @conn -Xwq -v ON_ERROR_STOP=1 --single-transaction -d $db -f $dump *> (Join-Path $folder 'restore.log')
        if ($LASTEXITCODE) { throw 'Restore gagal. Periksa build/local-demo-postgres/restore.log.' }
    }
    & "$pgBin/psql.exe" @conn -XwAt -d $db -c 'SELECT 1 FROM production.unit_completions LIMIT 0' *> $null
    if ($LASTEXITCODE) { throw 'Schema MES pada database lokal memerlukan migrasi.' }
    $env:MES_CORE_DATABASE_URL = "postgresql://${role}:$([Uri]::EscapeDataString($env:PGPASSWORD))@127.0.0.1:${port}/${db}"
} finally {
    $env:PGPASSWORD = $previous
    $lock.Dispose()
}
