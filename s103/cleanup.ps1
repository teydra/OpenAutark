# Backstop for the workflow's always() step: run-proof.ps1 cleans up itself; this makes sure that nothing it created survives
# a crash, a cancel or a timeout of that step. Idempotent. Prints counts only.
# Usage: pwsh -File cleanup.ps1 -Desktop <src>/apps/desktop
param([Parameter(Mandatory)][string]$Desktop)
$ErrorActionPreference = 'Continue'
. (Join-Path $PSScriptRoot 'lib.ps1')
$dir = Join-Path $Desktop 'dist\win-unpacked'
$problems = 0
try {
  $n = Remove-BlockRules -Prefix 's103-proof-block-'
  Write-Host "cleanup: firewall rules removed: $n"
} catch { Write-Host "cleanup: firewall rule removal failed ($(Get-SafeReason $_))"; $problems++ }
$procs = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { try { Test-UnderFolder $_.Path $dir } catch { $false } })
foreach ($p in $procs) { try { $p.Kill($true) } catch { } }
Start-Sleep -Seconds 1
$left = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { try { Test-UnderFolder $_.Path $dir } catch { $false } })
Write-Host "cleanup: package processes found $($procs.Count), left $($left.Count)"
if ($left.Count) { $problems++ }
if ($problems) { exit 1 }
