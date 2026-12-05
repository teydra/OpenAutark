<#
  Offline-Schutztest der Text-Feed-Sperre (PR #176) gegen das ZIP des entpackten Windows-Pakets. Felix/Noah, 05.12.2026, Run 3.
  Je Modus (trust, secure): ZIP-SHA-256 pruefen, das ZIP in einen frischen Ordner entpacken, Firewall-Sperre fuer dessen Autark.exe setzen
  und den Treiber offline-lock-proof.mjs mit der gebuendelten Runtime beaufsichtigt laufen lassen (Job-Objekt, Frist, Zeitmarken sofort im
  Joblog). Joblog: nur Pruefsummen, Zeitmarken, Zaehler und PASS/FAIL-Zeilen, keine Inhalte. Exit 0 nur bei OVERALL PASS.
#>
param(
  [Parameter(Mandatory)] [ValidateSet('trust', 'secure')] [string] $Mode,
  [Parameter(Mandatory)] [string] $Zip,
  [Parameter(Mandatory)] [ValidatePattern('^[0-9a-f]{64}$')] [string] $ZipSha,   # recorded by the hash step
  [string] $ExpectSha = 'c8225c18e980f8b120ffe54b23933067ba0932b9',
  [string] $Repo,                                                                # checkout whose HEAD must equal ExpectSha
  [int] $OverallSeconds = 600                                                    # hard limit for the driver process and all its children
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
. (Join-Path $PSScriptRoot 'proof-supervisor.ps1')
$driver = Join-Path $PSScriptRoot 'offline-lock-proof.mjs'
$fail = $false
function Result([string]$name, [bool]$ok) { if (-not $ok) { $script:fail = $true }; Write-Line ("{0} {1}" -f ($(if ($ok) { 'PASS' } else { 'FAIL' })), $name) }
function Finish { Write-Line ('OVERALL {0}' -f $(if ($script:fail) { 'FAIL' } else { 'PASS' })); exit $(if ($script:fail) { 1 } else { 0 }) }

Write-Mark 'begin' "wrapper-$Mode"
# 1 nothing secret or signing here
$bad = 'WIN_CSC_LINK', 'CSC_LINK', 'WIN_CSC_KEY_PASSWORD', 'CSC_KEY_PASSWORD', 'AUTARK_WINDOWS_SIGNING', 'GH_TOKEN', 'GITHUB_TOKEN' | Where-Object { [Environment]::GetEnvironmentVariable($_) }
Result 'no-signing-or-token-variables' (-not $bad)
if ($bad) { Finish }

# 2 the ZIP: the very file the hash step recorded
Write-Mark 'begin' 'zip-check'
$zipNow = (Get-FileHash -LiteralPath $Zip -Algorithm SHA256).Hash.ToLowerInvariant()
Write-Line "SHA256 package-zip $zipNow"
Result 'zip-sha-matches-recorded' ($zipNow -ceq $ZipSha)
Write-Mark 'end' 'zip-check'
if ($fail) { Finish }

$work = Join-Path ([IO.Path]::GetTempPath()) ('autark-proof-' + $Mode + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$pkg = Join-Path $work 'pkg'
$tmp = Join-Path $work 'run'
$rule = 'autark-offline-proof-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$firewall = $false
$code = 1
try {
  # 3 unpack this ZIP into a fresh folder: the package under test is exactly the hashed one
  Write-Mark 'begin' 'extract'
  New-Item -ItemType Directory -Path $pkg -Force | Out-Null
  [IO.Compression.ZipFile]::ExtractToDirectory($Zip, $pkg)
  Write-Mark 'end' 'extract'
  $exe = Join-Path $pkg 'Autark.exe'
  $asar = Join-Path $pkg 'resources/app.asar'
  Result 'package-files' ((Test-Path -LiteralPath $exe -PathType Leaf) -and (Test-Path -LiteralPath $asar -PathType Leaf))
  if ($fail) { Finish }
  Result 'package-unsigned' ((Get-AuthenticodeSignature -LiteralPath $exe).Status -eq 'NotSigned')
  Write-Line ('SHA256 app.asar    {0}' -f (Get-FileHash -LiteralPath $asar -Algorithm SHA256).Hash.ToLowerInvariant())
  Write-Line ('SHA256 Autark.exe  {0}' -f (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant())
  if ($Repo) {
    $head = (git -C $Repo rev-parse HEAD).Trim()
    Result 'source-commit-is-expected' ($head -ceq $ExpectSha)
    Write-Line "SOURCE $head"
  }

  # 4 offline: Autark.exe may not open outgoing connections
  Write-Mark 'begin' 'firewall'
  try {
    New-NetFirewallRule -DisplayName $rule -Direction Outbound -Action Block -Program (Resolve-Path -LiteralPath $exe).Path -Profile Any -RemoteAddress Any -ErrorAction Stop | Out-Null
    $firewall = $true
  } catch { Write-Line 'FAIL offline-firewall-rule'; $script:fail = $true; Finish }
  $activeRule = Get-NetFirewallRule -PolicyStore ActiveStore -DisplayName $rule -ErrorAction SilentlyContinue
  $disabledProfiles = @(Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object { $_.Enabled -ne 'True' })
  if (-not $activeRule -or $activeRule.Enabled -ne 'True' -or $disabledProfiles.Count) { Write-Line 'FAIL offline-firewall-policy'; $script:fail = $true; Finish }
  Write-Line 'PASS offline-firewall-rule'
  Write-Mark 'end' 'firewall'

  # 5 the bundled runtime in this mode, supervised
  $adbBefore = @{}
  foreach ($p in @(Get-Process -Name adb -ErrorAction SilentlyContinue)) { $adbBefore[$p.Id] = $true }
  Write-Line ("INFO adb-before count=$($adbBefore.Count)")
  $outFile = Join-Path $work 'driver.out'; $errFile = Join-Path $work 'driver.err' # stay on the runner, never printed
  New-Item -ItemType Directory -Path $tmp -Force | Out-Null
  $env:ELECTRON_RUN_AS_NODE = '1'; $env:NODE_NO_WARNINGS = '1'
  try {
    $run = Invoke-BoundedProcess -Exe $exe -Arguments @($driver, '--app', (Resolve-Path -LiteralPath $asar).Path, '--work', (Join-Path $tmp 'data-root'), '--mode', $Mode) -Out $outFile -Err $errFile -OverallSeconds $OverallSeconds -Root $pkg -AdbBefore $adbBefore
  } finally { Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; Remove-Item Env:NODE_NO_WARNINGS -ErrorAction SilentlyContinue }
  Write-Line ("INFO driver exited=$($run.Exited) timed-out=$($run.TimedOut) exit-code=$($run.ExitCode) last-phase=$($run.LastPhase) orphans-at-end=$($run.Orphans) job-total=$($run.JobTotal)")
  Result 'bundled-runtime-offline-proof' ($run.Exited -and -not $run.TimedOut -and $run.ExitCode -eq 0 -and $run.SawPass)
} finally {
  Write-Mark 'begin' 'cleanup-wrapper'
  if ($firewall) { Remove-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue }
  if ($work -and (Test-Path -LiteralPath $work) -and $work.StartsWith([IO.Path]::GetTempPath())) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
  $after = (Get-FileHash -LiteralPath $Zip -Algorithm SHA256).Hash.ToLowerInvariant()
  Write-Line "SHA256 package-zip-after $after"
  if ($after -cne $ZipSha) { $script:fail = $true; Write-Line 'FAIL zip-sha-unchanged' } else { Write-Line 'PASS zip-sha-unchanged' }
  Write-Mark 'end' 'cleanup-wrapper'
}
Write-Mark 'end' "wrapper-$Mode"
Finish
