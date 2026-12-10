#Requires -Version 5.1
<#
.SYNOPSIS
  Restore a pg_dump custom-format file into the empty Docker Postgres volume.

.PARAMETER DumpPath
  Path to eland-demo-db-*.dump (custom format).

.PARAMETER Force
  Allow restore when the target database already has user tables / rows.
#>
param(
  [Parameter(Mandatory = $false)]
  [string]$DumpPath = "",
  [switch]$Force
)

$ErrorActionPreference = "Stop"

function Find-Dump {
  param([string]$Explicit)
  if ($Explicit -and (Test-Path -LiteralPath $Explicit)) { return (Resolve-Path -LiteralPath $Explicit).Path }
  if ($env:ELAND_DB_DUMP -and (Test-Path -LiteralPath $env:ELAND_DB_DUMP)) {
    return (Resolve-Path -LiteralPath $env:ELAND_DB_DUMP).Path
  }
  $candidates = @()
  $candidates += Get-ChildItem -Path . -Filter "eland-demo-db-*.dump" -File -ErrorAction SilentlyContinue
  $candidates += Get-ChildItem -Path .. -Filter "eland-demo-db-*.dump" -File -ErrorAction SilentlyContinue
  if ($candidates.Count -eq 0) {
    throw "No dump file found. Place eland-demo-db-<date>.dump next to this project or set -DumpPath / ELAND_DB_DUMP."
  }
  return ($candidates | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}

function Get-ComposeDbEnv {
  if (-not (Test-Path .env)) { throw ".env is missing. Run start-eland.ps1 first or copy .env.example." }
  $map = @{}
  Get-Content .env | ForEach-Object {
    if ($_ -match '^\s*#' -or $_ -notmatch '=') { return }
    $n, $v = $_.Split('=', 2)
    $map[$n.Trim()] = $v.Trim().Trim('"').Trim("'")
  }
  return @{
    User = $(if ($map['POSTGRES_USER']) { $map['POSTGRES_USER'] } else { 'eland' })
    Db   = $(if ($map['POSTGRES_DB']) { $map['POSTGRES_DB'] } else { 'eland_demo' })
  }
}

$dump = Find-Dump -Explicit $DumpPath
$dbEnv = Get-ComposeDbEnv
Write-Host "Using dump: $dump"
Write-Host "Target: $($dbEnv.User)@$($dbEnv.Db) via docker compose service 'db'"

$running = docker compose ps --status running --services 2>$null
if ($running -notcontains 'db') {
  throw "Database container is not running. Start with: docker compose up -d db"
}

$countJson = docker compose exec -T db psql -U $dbEnv.User -d $dbEnv.Db -tAc "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';"
$tableCount = [int](($countJson | Out-String).Trim())
$rowHint = 0
if ($tableCount -gt 0) {
  $rowHintRaw = docker compose exec -T db psql -U $dbEnv.User -d $dbEnv.Db -tAc "SELECT COALESCE(SUM(n_live_tup),0) FROM pg_stat_user_tables;"
  [void][int]::TryParse((($rowHintRaw | Out-String).Trim()), [ref]$rowHint)
}

if (($tableCount -gt 0 -and $rowHint -gt 0) -and -not $Force) {
  throw "Database already has data (tables=$tableCount estimated_rows=$rowHint). Refusing restore without -Force."
}

if ($Force -and $tableCount -gt 0) {
  Write-Host "WARNING: -Force set; dropping public schema before restore..."
  docker compose exec -T db psql -U $dbEnv.User -d $dbEnv.Db -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO $($dbEnv.User); GRANT ALL ON SCHEMA public TO public;"
}

$containerDump = "/tmp/eland-restore.dump"
docker compose cp $dump "db:${containerDump}"
docker compose exec -T db pg_restore --clean --if-exists --no-owner --no-acl -U $dbEnv.User -d $dbEnv.Db $containerDump
docker compose exec -T db rm -f $containerDump
Write-Host "Restore finished."
