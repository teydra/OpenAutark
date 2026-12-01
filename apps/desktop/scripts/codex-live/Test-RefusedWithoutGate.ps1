# The gate's counter-proof (.github/workflows/codex-live-check.yml): without the firewall policy, with probe addresses a
# child can really reach, the offline step must refuse before it runs anything.
#   Test-RefusedWithoutGate.ps1 <apps/desktop of the checked source> <version>
# Owns: this one refusal. Never: changes networking, or runs outside a disposable GitHub-hosted Windows job.
[CmdletBinding()]
param(
    [Parameter(Mandatory, Position = 0)][string]$Desktop,
    [Parameter(Mandatory, Position = 1)][string]$Version
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'Runs only in a disposable GitHub-hosted Windows job.'
}
$public = [Net.Dns]::GetHostAddresses('api.openai.com') |
    Where-Object { $_.AddressFamily -eq [Net.Sockets.AddressFamily]::InterNetwork } | Where-Object {
        $client = [Net.Sockets.TcpClient]::new()
        try { $client.ConnectAsync($_, 443).Wait(3500) -and $client.Connected } catch [AggregateException] { $false } finally { $client.Dispose() }
    } | Select-Object -First 1
if ($null -eq $public) { throw 'No reachable external endpoint: the refusal cannot be shown.' }
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$listener.Start()
$refusal = $null
try {
    $env:AUTARK_FIXTURE_PROBE_IP = $public.IPAddressToString
    $env:AUTARK_FIXTURE_PROBE_LOCAL_PORT = [string]$listener.LocalEndpoint.Port
    try { & (Join-Path $PSScriptRoot 'Run-Offline.ps1') readback $Desktop $Version } catch { $refusal = $_.Exception.Message }
} finally {
    $listener.Stop()
    Remove-Item -ErrorAction SilentlyContinue Env:AUTARK_FIXTURE_PROBE_IP, Env:AUTARK_FIXTURE_PROBE_LOCAL_PORT
}
if ($refusal -ne 'A child process is not isolated; nothing was run.') { throw "Without the gate the offline step did not refuse as it must: $refusal" }
Write-Host 'Without the firewall policy the offline step refused to run.'
# The refused child left its exit code behind; this step succeeded.
$global:LASTEXITCODE = 0
