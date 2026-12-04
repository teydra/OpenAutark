# Local-only: run exactly the proof's preflight, ending before network or package operations.
# Usage: pwsh -NoProfile -File s103/test-baseline-preflight.ps1 -Src <pinned source checkout>
param([Parameter(Mandatory)][string]$Src)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'lib.ps1')
function Assert-Exit { param([string]$What) if ($LASTEXITCODE -ne 0) { Stop-Proof "$What failed (exit $LASTEXITCODE)" } }
$Orch = Split-Path -Parent $PSScriptRoot
$Src = (Resolve-Path -LiteralPath $Src).Path
$expected = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'expected.json') | ConvertFrom-Json
$nodeExe = Resolve-NodeExecutable
$python = (Get-Command python -CommandType Application | Select-Object -First 1).Source
$private = Join-Path ([IO.Path]::GetTempPath()) ("s103-test-" + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $private
$env:GITHUB_STEP_SUMMARY = ''
try {
  $code = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'run-proof.ps1')
  $start = $code.IndexOf('  # ---- 0.')
  $stop = $code.IndexOf('  # ---- 2.')
  if ($start -lt 0 -or $stop -le $start) { throw 'Preflight boundaries not found' }
  $section = $code.Substring($start, $stop - $start)
  $hook = "Assert-Exit 'build-profile'"
  if ([regex]::Matches($section, [regex]::Escape($hook)).Count -ne 1) { throw 'Preflight injection point not unique' }
  $original = [scriptblock]::Create($section)
  $withAlternate = [scriptblock]::Create($section.Replace($hook, $hook + "`n  Invoke-TestDatabase"))
  $altTool = Join-Path $private 'alternate.py'
  @"
import pathlib, sqlite3, sys
file, fixture, seed, mode = sys.argv[1:]
file = pathlib.Path(file)
initial = file.read_bytes()
copy = file.with_name('alternate.db')
with sqlite3.connect(copy) as d:
    d.executescript('PRAGMA foreign_keys=ON;')
    for sql in (fixture, seed):
        d.executescript(pathlib.Path(sql).read_text(encoding='utf-8'))
    d.execute('PRAGMA journal_mode=DELETE').fetchall()
    if mode == 'row':
        assert d.execute("UPDATE settings SET value='changed' WHERE key='theme'").rowcount == 1
    elif mode == 'schema':
        d.execute("CREATE TABLE preflight_negative (counter INTEGER)")
    elif mode == 'foreign-key':
        d.execute('PRAGMA foreign_keys=OFF')
        assert d.execute("UPDATE messages SET conversation_id='missing' WHERE id=(SELECT min(id) FROM messages)").rowcount == 1
    elif mode not in ('alternate', 'integrity'):
        raise ValueError('unknown test case')
d.close()
if mode == 'integrity':
    with copy.open('r+b') as out:
        out.seek(100)  # corrupt the first B-tree page, not SQLite's file signature
        out.write(b'\x00')
assert copy.read_bytes() != initial
copy.replace(file)
"@ | Set-Content -Encoding utf8 -LiteralPath $altTool
  function Invoke-TestDatabase {
    & $python $altTool (Join-Path $profile 'workforce.db') $fixture (Join-Path $Orch 'recipe/seed-s103.sql') $case *> $null
    if ($LASTEXITCODE -ne 0) { throw 'Could not produce test control with different database bytes' }
  }
  $cases = [ordered]@{
    'original'    = ''
    'alternate'   = ''
    'row'         = 'synthetic baseline DB table content differs from the reviewed fixture'
    'schema'      = 'synthetic baseline DB schema differs from the reviewed fixture'
    'foreign-key' = 'synthetic baseline DB failed integrity, foreign-key or read checks'
    'integrity'   = 'synthetic baseline DB failed integrity, foreign-key or read checks'
  }
  foreach ($case in $cases.Keys) {
    $root = Join-Path $private $case
    $profile = Join-Path $root 'profile/s103-synthetic'
    $data = Join-Path $root 'data'
    $wanted = $cases[$case]
    $failure = ''
    try {
      if ($case -eq 'original') { . $original } else { . $withAlternate }
    } catch { $failure = Get-SafeReason $_ }
    if ($failure -cne $wanted) { throw "Unexpected preflight result for $case ($failure)" }
    $copiedKey = Test-Path -LiteralPath (Join-Path $data 'runtime.key')
    $baselineKey = Test-Path -LiteralPath (Join-Path $profile 'runtime.key')
    if ($copiedKey -ne (-not $wanted) -or $baselineKey) { throw "Pairing/key placement failed for $case" }
    Write-Host "PASS ${case}: $(if ($wanted) { 'stopped before pairing' } else { 'all preflight checks and isolated pairing passed' })"
  }
} finally { [IO.Directory]::Delete($private, $true) }
