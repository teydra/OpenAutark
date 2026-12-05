<#
  Offline-Schutztest der Text-Feed-Sperre (PR #176) gegen ein entpacktes Windows-Paket. Felix, 05.12.2026.
  Aufruf auf dem Runner (nach electron-builder --dir/nsis, ohne Signierung, ohne Veroeffentlichung):
    pwsh -File run-offline-proof.ps1 -Unpacked apps/desktop/dist/win-unpacked -ExpectSha c8225c18e980f8b120ffe54b23933067ba0932b9 -Repo .
  Joblog: nur Pruefsummen und PASS/FAIL-Zeilen, keine Inhalte. Es braucht keine Geheimnisse und bricht ab, wenn
  eine Signier- oder Token-Variable gesetzt ist. Exit 0 nur bei OVERALL PASS.
#>
param(
  [Parameter(Mandatory)] [ValidateSet('trust', 'secure')] [string] $Mode,
  [Parameter(Mandatory)] [string] $Unpacked,   # Ordner win-unpacked (Autark.exe, resources/app.asar)
  [string] $ExpectSha = 'c8225c18e980f8b120ffe54b23933067ba0932b9',
  [string] $Repo,                               # Checkout, dessen HEAD gleich ExpectSha sein muss (optional)
  [string] $Zip,                                # win-unpacked.zip fuer die Paket-Pruefsumme (optional)
  [switch] $Smoke                               # zusaetzlich scripts/packaged-smoke.mjs (Playwright, braucht npm ci) ausfuehren
)
$ErrorActionPreference = 'Stop'
$driver = Join-Path $PSScriptRoot 'offline-lock-proof.mjs'
$exe = Join-Path $Unpacked 'Autark.exe'
$asar = Join-Path $Unpacked 'resources/app.asar'
$fail = $false
function Result([string]$name, [bool]$ok) { if (-not $ok) { $script:fail = $true }; Write-Output ("{0} {1}" -f ($(if ($ok) { 'PASS' } else { 'FAIL' })), $name) }

# 1 nothing secret or signing here (same guard as windows-release-unpacked.yml)
$bad = 'WIN_CSC_LINK', 'CSC_LINK', 'WIN_CSC_KEY_PASSWORD', 'CSC_KEY_PASSWORD', 'AUTARK_WINDOWS_SIGNING', 'GH_TOKEN', 'GITHUB_TOKEN' | Where-Object { [Environment]::GetEnvironmentVariable($_) }
Result 'no-signing-or-token-variables' (-not $bad)
if ($bad) { Write-Output 'OVERALL FAIL'; exit 1 }

# 2 the package: files, signature status, hashes
Result 'package-files' ((Test-Path -LiteralPath $exe -PathType Leaf) -and (Test-Path -LiteralPath $asar -PathType Leaf))
if ($fail) { Write-Output 'OVERALL FAIL'; exit 1 }
Result 'package-unsigned' ((Get-AuthenticodeSignature -LiteralPath $exe).Status -eq 'NotSigned')
Write-Output ('SHA256 app.asar    {0}' -f (Get-FileHash -LiteralPath $asar -Algorithm SHA256).Hash.ToLowerInvariant())
Write-Output ('SHA256 Autark.exe  {0}' -f (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant())
if ($Zip) { Write-Output ('SHA256 {0}  {1}' -f (Split-Path -Leaf $Zip), (Get-FileHash -LiteralPath $Zip -Algorithm SHA256).Hash.ToLowerInvariant()) }

# 3 the source commit this package was built from
if ($Repo) {
  $head = (git -C $Repo rev-parse HEAD).Trim()
  Result 'source-commit-is-expected' ($head -ceq $ExpectSha)
  Write-Output ('SOURCE {0}' -f $head)
}

# 4 the bundled runtime, offline, in Trust and Secure: Autark.exe as Node reads app.asar (resources and bundles of the package)
$rule = 'autark-offline-proof-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$firewall = $false
try {
  New-NetFirewallRule -DisplayName $rule -Direction Outbound -Action Block -Program (Resolve-Path -LiteralPath $exe).Path -Profile Any -RemoteAddress Any -ErrorAction Stop | Out-Null
  $firewall = $true
 } catch { Write-Output 'FAIL offline-firewall-rule'; exit 1 }
$activeRule = Get-NetFirewallRule -PolicyStore ActiveStore -DisplayName $rule -ErrorAction SilentlyContinue
$disabledProfiles = @(Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object { $_.Enabled -ne 'True' })
if (-not $activeRule -or $activeRule.Enabled -ne 'True' -or $disabledProfiles.Count) {
  Remove-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue
  Write-Output 'FAIL offline-firewall-policy'
  exit 1
}
Write-Output 'PASS offline-firewall-rule'
$env:ELECTRON_RUN_AS_NODE = '1'
$env:NODE_NO_WARNINGS = '1'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('autark-offline-proof-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
try {
  $out = & $exe $driver --app (Resolve-Path -LiteralPath $asar).Path --work $tmp --mode $Mode 2>&1 | ForEach-Object { "$_" }
  $code = $LASTEXITCODE
  # only the driver's own verdict lines reach the log
  $out | Where-Object { $_ -match '^(PASS|FAIL) [a-z0-9][a-z0-9.-]*$' } | ForEach-Object { Write-Output $_ }
  Result 'bundled-runtime-offline-proof' (($code -eq 0) -and ($out -contains 'OVERALL PASS'))
} finally {
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  if ($firewall) { Remove-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue }
  if ((Test-Path -LiteralPath $tmp) -and $tmp.StartsWith([IO.Path]::GetTempPath())) { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}

# 5 optional: the packaged-exe smoke of the repo (window opens in a disposable profile, fake engine)
if ($Smoke) {
  Push-Location (Join-Path $Repo 'apps/desktop')
  try { node scripts/packaged-smoke.mjs (Resolve-Path -LiteralPath $exe).Path; Result 'packaged-smoke' ($LASTEXITCODE -eq 0) } catch { Result 'packaged-smoke' $false } finally { Pop-Location }
}

Write-Output ('OVERALL {0}' -f $(if ($fail) { 'FAIL' } else { 'PASS' }))
exit $(if ($fail) { 1 } else { 0 })
