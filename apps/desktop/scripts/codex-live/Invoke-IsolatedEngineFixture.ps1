# The egress gate of the Codex live check (.github/workflows/codex-live-check.yml): runs one test script while the
# runner's firewall blocks all outbound traffic – proven by the same public endpoint answering before and not after, with
# loopback still reachable – and restores the firewall afterwards.
# What this shows is no accidental outbound traffic: one public TCP endpoint measured, no effective outbound allow rule.
# It is no isolation of an untrusted binary – the test runs with the rights that set the policy and could change it. The
# official CLI is trusted not to; containment would need restricted process credentials and egress blocked outside the
# machine, on a disposable worker.
# Owns: the firewall change, its two controls, the restore. Never: runs outside a disposable GitHub-hosted Windows job
# (it changes the machine's networking), downloads anything, or lets a test run that it could not isolate.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$OfflineTest,
    [string[]]$TestArguments = @()
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'Refusing to modify networking outside a disposable GitHub-hosted Windows job.'
}
$test = (Resolve-Path -LiteralPath $OfflineTest).ProviderPath
if ([IO.Path]::GetExtension($test) -ne '.ps1') { throw 'Expected a PowerShell test script.' }
$id = 'AutarkFixture-' + [guid]::NewGuid().ToString('N')
$snapshotted = $false
$snapshot = Join-Path $env:RUNNER_TEMP ($id + '.wfw')

function Test-Tcp([Net.IPAddress]$Address, [int]$Port, [int]$TimeoutMs = 3500) {
    $client = [Net.Sockets.TcpClient]::new($Address.AddressFamily)
    try {
        $attempt = $client.ConnectAsync($Address, $Port)
        return ($attempt.Wait($TimeoutMs) -and $client.Connected)
    } catch [AggregateException] {
        return $false
    } finally {
        $client.Dispose()
    }
}

# Resolve and prove a direct external endpoint was reachable BEFORE changing policy.
$public = [Net.Dns]::GetHostAddresses('api.openai.com') |
    Where-Object { $_.AddressFamily -eq [Net.Sockets.AddressFamily]::InterNetwork } |
    Where-Object { Test-Tcp $_ 443 } | Select-Object -First 1
if ($null -eq $public) { throw 'No positive-control TCP connection; cannot prove an egress policy change.' }

$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$listener.Start()
try {
    netsh.exe advfirewall export "$snapshot" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not snapshot runner firewall policy.' }

    $snapshotted = $true
    Set-NetFirewallProfile -Profile Domain,Private,Public -Enabled True -DefaultOutboundAction Block
    # A default block is not enough: explicit allows would still win.
    Get-NetFirewallRule -PolicyStore PersistentStore | Where-Object {
        $_.Enabled -eq 'True' -and $_.Direction -eq 'Outbound' -and $_.Action -eq 'Allow'
    } | Disable-NetFirewallRule

    $profiles = @(Get-NetFirewallProfile -PolicyStore ActiveStore)
    if ($profiles.Count -ne 3 -or @($profiles | Where-Object {
        $_.Enabled -ne 'True' -or $_.DefaultOutboundAction -ne 'Block'
    }).Count) { throw 'Effective firewall profiles are not all enabled with outbound block.' }

    # This runner rejects an explicit ::1 rule. Do not widen it: require zero effective outbound
    # allows, then measure whether native loopback still works without a blanket exception.
    $allows = @(Get-NetFirewallRule -PolicyStore ActiveStore | Where-Object {
        $_.Enabled -eq 'True' -and $_.Direction -eq 'Outbound' -and $_.Action -eq 'Allow'
    })
    if ($allows.Count) { throw 'An unexpected effective outbound allow rule remains.' }

    if (Test-Tcp $public 443) { throw 'External TCP remained reachable; no test was run.' }
    if (!(Test-Tcp ([Net.IPAddress]::Loopback) $listener.LocalEndpoint.Port)) { throw 'Loopback control failed.' }
    Write-Host 'Isolation controls passed: same external endpoint reachable before and blocked after; loopback reachable.'
    # The test must use synthetic credentials and a fresh profile, stop all
    # engine/provider children, and not persist raw requests in the CI logs.
    $env:AUTARK_FIXTURE_PROBE_IP = $public.IPAddressToString
    $env:AUTARK_FIXTURE_PROBE_LOCAL_PORT = [string]$listener.LocalEndpoint.Port
    & $test @TestArguments
    if (!$?) { throw 'Offline test failed.' }
} finally {
    $listener.Stop()
    Remove-Item -ErrorAction SilentlyContinue Env:AUTARK_FIXTURE_PROBE_IP, Env:AUTARK_FIXTURE_PROBE_LOCAL_PORT
    if ($snapshotted) {
        netsh.exe advfirewall import "$snapshot" | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Could not restore runner firewall policy.' }
        Remove-Item -LiteralPath $snapshot
    }
}
