# What runs behind the egress gate (Invoke-IsolatedEngineFixture.ps1): first a child process's own look at the network,
# then the live check (readback) or its counter-proofs (controls) against the staged Codex.
#   Run-Offline.ps1 <readback | controls> <apps/desktop of the checked source> <version>
# Owns: this order. Never: runs without the gate's two probe addresses, or goes on after a child that is not isolated.
[CmdletBinding()]
param(
    [Parameter(Mandatory, Position = 0)][ValidateSet('readback', 'controls')][string]$Script,
    [Parameter(Mandatory, Position = 1)][string]$Desktop,
    [Parameter(Mandatory, Position = 2)][string]$Version
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows' -or
    -not $env:AUTARK_FIXTURE_PROBE_IP -or -not $env:AUTARK_FIXTURE_PROBE_LOCAL_PORT) {
    throw 'Runs only behind the egress gate of a disposable GitHub-hosted Windows job.'
}
if (-not $env:AUTARK_PINNED_CODEX) { throw 'No staged Codex (stage.mjs).' }
node (Join-Path $PSScriptRoot 'check-isolation.mjs')
if ($LASTEXITCODE -ne 0) { throw 'A child process is not isolated; nothing was run.' }
node (Join-Path $PSScriptRoot "$Script.mjs") $Desktop $env:AUTARK_PINNED_CODEX "$PSHOME\pwsh.exe" $Version
if ($LASTEXITCODE -ne 0) { throw "The live check's $Script run failed (exit $LASTEXITCODE)." }
