# Identifies the package this job just built, proves it is unsigned, records its hashes, and binds the shipped app.asar
# entry (app/runtime-cli.mjs) to the build output of this same job. No installer is run; nothing is started except `node asar-tool.mjs` (read-only).
# Usage: pwsh -File package.ps1 -Desktop <src>/apps/desktop -State <dir for package.json>
param([Parameter(Mandatory)][string]$Desktop, [Parameter(Mandatory)][string]$State)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false   # native exit codes are checked explicitly; nothing of their output is echoed
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'lib.ps1')

function Get-AsarFact {
  param([string]$Verb, [string]$Asar, [string]$Inside)
  $r = Invoke-Capture -Exe (Get-Command node -CommandType Application).Source -Arguments @((Join-Path $PSScriptRoot 'asar-tool.mjs'), $Verb, $Asar, $Inside) -ChildEnv (New-ChildEnv -Root (Join-Path $env:RUNNER_TEMP 'asar-probe-home')) -TimeoutSec 60
  if ($r.ExitCode -ne 0 -and $r.ExitCode -ne 3) { Stop-Proof "asar-tool $Verb exited $($r.ExitCode)" }
  try { $r.Out | ConvertFrom-Json } catch { Stop-Proof "asar-tool $Verb printed no JSON (exit $($r.ExitCode))" }
}

try {
  $dist = Join-Path $Desktop 'dist'
  $dir = Join-Path $dist 'win-unpacked'
  $exe = Join-Path $dir 'Autark.exe'
  $asar = Join-Path $dir 'resources\app.asar'
  foreach ($p in $exe, $asar, (Join-Path $dir 'resources\app.asar.unpacked')) { if (-not (Test-Path -LiteralPath $p)) { Stop-Proof "missing payload: $([IO.Path]::GetFileName($p))" } }

  # Exactly one installer, unsigned. electron-builder leaves helper executables beside it (elevate, __uninstaller-nsis-*, uninstall*): not installers.
  $installers = @(Get-ChildItem -LiteralPath $dist -File -Filter '*.exe' | Where-Object { $_.Name -notmatch '^(elevate|uninstall|__uninstaller)' })
  if ($installers.Count -ne 1) { Stop-Proof "expected exactly one installer in dist, found $($installers.Count)" }
  $installer = $installers[0].FullName
  foreach ($file in $installer, $exe) {
    $status = (Get-AuthenticodeSignature -LiteralPath $file).Status
    if ($status -ne 'NotSigned') { Stop-Proof "unexpected signature status on $([IO.Path]::GetFileName($file)): $status" }
  }
  foreach ($name in 'WIN_CSC_LINK', 'CSC_LINK', 'WIN_CSC_KEY_PASSWORD', 'CSC_KEY_PASSWORD', 'AUTARK_WINDOWS_SIGNING') {
    if ([Environment]::GetEnvironmentVariable($name)) { Stop-Proof "unexpected signing setting: $name" }
  }

  # The shipped asar must hold the runtime entry byte-equal to what `npm run build` made in this job, and what the entry resolves at start:
  # appRoot = <asar>, resources = <asar>/resources, ui = <asar>/app/ui (runtime/cli.ts: here/.., appRoot/resources, appRoot/app/ui).
  $builtEntry = Join-Path $Desktop 'app\runtime-cli.mjs'
  if (-not (Test-Path -LiteralPath $builtEntry)) { Stop-Proof 'app/runtime-cli.mjs was not built' }
  $entryInfo = Get-AsarFact 'entry' $asar 'app/runtime-cli.mjs'
  if (-not ($entryInfo.PSObject.Properties.Name -contains 'sha')) { Stop-Proof 'app.asar has no packed app/runtime-cli.mjs' }
  $builtSha = Get-Sha256 $builtEntry
  if ($entryInfo.sha -ne $builtSha) { Stop-Proof 'app.asar/app/runtime-cli.mjs differs from the build output of this job' }
  $layout = [System.Collections.Generic.List[string]]::new()
  foreach ($need in @(@('package.json', 'file'), @('app/ui/index.html', 'file'), @('resources', 'dir'))) {
    $h = Get-AsarFact 'has' $asar $need[0]
    if ($h.kind -ne $need[1]) { Stop-Proof "app.asar lacks $($need[0]) ($($need[1]))" }
    $layout.Add($need[0])
  }
  # Production dependencies the entry imports at load time (esbuild externals of scripts/build.mjs: nodeExternal).
  $missingDeps = @(foreach ($dep in 'electron-updater', 'playwright-core', 'pdfjs-dist', '@thednp/dommatrix') { if ((Get-AsarFact 'has' $asar "node_modules/$dep").kind -ne 'dir') { $dep } })

  $info = [ordered]@{
    dir = $dir; exe = $exe; asar = $asar; installer = $installer
    installerName = [IO.Path]::GetFileName($installer)
    installerSha256 = Get-Sha256 $installer
    exeSha256 = Get-Sha256 $exe
    asarSha256 = Get-Sha256 $asar
    asarRuntimeEntrySha256 = $entryInfo.sha
    asarEntryBytes = $entryInfo.bytes
    # every executable of the unpacked folder: each gets its own block rule later (the package's own helpers must not be a way around the rule)
    executables = @(Get-ChildItem -LiteralPath $dir -Recurse -File -Filter '*.exe' | ForEach-Object { $_.FullName })
  }
  $null = New-Item -ItemType Directory -Force -Path $State
  $info | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $State 'package.json') -Encoding utf8

  Write-Fact '### Unsigned package (this job, no tag)'
  Write-Fact "- installer: ``$($info.installerName)`` sha256 ``$($info.installerSha256)`` (NotSigned)"
  Write-Fact "- Autark.exe sha256 ``$($info.exeSha256)`` (NotSigned)"
  Write-Fact "- resources/app.asar sha256 ``$($info.asarSha256)``"
  Write-Fact "- app.asar/app/runtime-cli.mjs sha256 ``$($info.asarRuntimeEntrySha256)`` ($($info.asarEntryBytes) bytes) = build output of this job"
  Write-Fact "- app.asar holds $($layout -join ', '); missing production dependencies: $(if ($missingDeps.Count) { $missingDeps -join ', ' } else { 'none' })"
  Write-Fact "- executables in the unpacked folder (each gets a block rule): $($info.executables.Count)"
}
catch {
  Write-Fact "### Package check failed: $(Get-SafeReason $_)"
  exit 1
}
