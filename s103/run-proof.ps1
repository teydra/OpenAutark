# Runs the packaged runtime once on a copy of the synthetic schema-103 profile, network-isolated, then compares before/after.
# Order (fail closed): profile -> block rules + proof that they block -> entry check -> start -> settle -> stop (finally) -> compare.
# Never: pushes, uploads, signs, reads secrets, touches a real profile, changes the global firewall policy, prints a token or raw output.
# Reporting: only facts composed here (fixed text, numbers, exit codes, names from our own reviewed files, a fixed vocabulary of error codes).
# Stdout/stderr of the runtime and of probes, exception texts and recipe details are never printed (see lib.ps1 Get-SafeReason / Get-ErrorFacts).
# Usage: pwsh -File run-proof.ps1 -Src <source checkout root> -Orch <orchestration checkout root> -State <dir with package.json>
param(
  [Parameter(Mandatory)][string]$Src,
  [Parameter(Mandatory)][string]$Orch,
  [Parameter(Mandatory)][string]$State
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false   # native exit codes are checked explicitly below
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'lib.ps1')

function Assert-Exit { param([string]$What) if ($LASTEXITCODE -ne 0) { Stop-Proof "$What failed (exit $LASTEXITCODE)" } }
function Read-Json { param([string]$Text, [string]$What) try { $Text | ConvertFrom-Json -ErrorAction Stop } catch { Stop-Proof "$What did not print JSON" } }
function Get-SafeCode { param([string]$Value) if ($Value -match '^[A-Za-z0-9_:]{1,48}$') { $Value } else { 'other' } }

$expected = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'expected.json') | ConvertFrom-Json
$pkg = Get-Content -Raw -LiteralPath (Join-Path $State 'package.json') | ConvertFrom-Json
$rulePrefix = "s103-proof-block-$($env:GITHUB_RUN_ID)-$($env:GITHUB_RUN_ATTEMPT)-"
$root = Join-Path $env:RUNNER_TEMP 's103-isolated'
$profileOut = Join-Path $root 'profile'
$profile = Join-Path $profileOut 's103-synthetic'
$data = Join-Path $root 'data'
$childHome = Join-Path $root 'child-home'
$stderrLog = Join-Path $root 'runtime.stderr.log'
$nodeExe = Resolve-NodeExecutable
$failures = [System.Collections.Generic.List[string]]::new()
$runtime = $null; $errStream = $null; $errDrain = $null; $ownRoot = $false; $rulesAdded = $false; $secret = $null
$seen = @{}   # descendants of the runtime seen while it ran: name -> package | outside | unknown

function Read-StderrFacts {
  try {
    if (-not $runtime.HasExited -or -not $errDrain -or -not $errDrain.Wait(3000)) { return 'capture pending' }
    $errStream.Flush()
    $fs = [IO.File]::Open($stderrLog, 'Open', 'Read', 'ReadWrite')
    try {
      $body = [IO.StreamReader]::new($fs).ReadToEnd()
      $facts = Get-ErrorFacts $body
      if ($body.Contains('The device identity key is not available in system secure storage.')) { return "$facts; device_key_unavailable" }
      return $facts
    } finally { $fs.Dispose() }
  } catch { 'unreadable' }
}
function Sample-Children {
  if (-not $runtime) { return }
  try {
    foreach ($d in Get-DescendantProcesses -RootPid $runtime.Id) {
      $name = if ($d.Name -match '^[A-Za-z0-9._-]{1,40}$') { $d.Name } else { 'other' }
      $where = if (-not $d.Path) { 'unknown' } elseif (Test-UnderFolder $d.Path $pkg.dir) { 'package' } else { 'outside' }
      if (-not $seen.ContainsKey($name) -or $seen[$name] -ne 'outside') { $seen[$name] = $where }
    }
  } catch { }
}

try {
  # ---- 0. the source is exactly the pinned commit; the recipe files are the reviewed ones
  Write-Fact '### Schema-103 proof, hosted Windows (single push-triggered run, one job)'
  $head = (git -C $Src rev-parse HEAD).Trim()
  if ($head -ne $expected.source_sha) { Stop-Proof "source checkout is $head, expected $($expected.source_sha)" }
  Write-Fact "- source commit ``$head`` (no tag), node ``$((& $nodeExe --version).Trim())``, time zone ``$([TimeZoneInfo]::Local.Id)``"
  foreach ($file in 'build-profile.mjs', 'run-migration.mjs', 'seed-s103.sql', 'paired-identity.mjs', 'baseline-content.mjs', 'start-compare.mjs', 'stop-latch.mjs') {
    $sha = Get-Sha256 (Join-Path $Orch "recipe\$file")
    if ($sha -ne $expected.recipe_sha256.$file) { Stop-Proof "recipe file changed: $file" }
  }

  # ---- 1. synthetic profile, built here; the seven asset files must hash as in the reviewed run
  $fixture = Join-Path $Src 'apps\desktop\test\fixtures\schema-0.3.9.sql'
  if ((Get-Sha256 $fixture) -ne $expected.fixture_sha256) { Stop-Proof 'fixture schema-0.3.9.sql differs from the pinned one' }
  $null = New-Item -ItemType Directory -Path $root
  $ownRoot = $true
  & $nodeExe (Join-Path $Orch 'recipe\build-profile.mjs') $fixture $profile *> $null; Assert-Exit 'build-profile'
  foreach ($prop in $expected.profile_assets.PSObject.Properties) {
    $got = Get-Sha256 (Join-Path $profile ($prop.Name -replace '/', '\'))
    if ($got -ne $prop.Value) { Stop-Proof "profile asset differs: $($prop.Name)" }
  }
  & $nodeExe (Join-Path $Orch 'recipe/baseline-content.mjs') (Join-Path $profile 'workforce.db') $expected.baseline_schema_sha256 $expected.baseline_tables_sha256 *> $null
  switch ($LASTEXITCODE) {
    0 { Write-Fact '- synthetic baseline verified: exact schema and typed rows, integrity OK, no foreign-key violations' }
    3 { Stop-Proof 'synthetic baseline DB schema differs from the reviewed fixture' }
    4 { Stop-Proof 'synthetic baseline DB table content differs from the reviewed fixture' }
    default { Stop-Proof 'synthetic baseline DB failed integrity, foreign-key or read checks' }
  }
  & $nodeExe (Join-Path $Orch 'recipe\paired-identity.mjs') prepare $Src $profile *> $null; Assert-Exit 'paired-identity'
  # The one explicit synthetic precondition (recipe/stop-latch.mjs): the stored "all agent work stopped" row the product itself writes on Stop.
  # Without it the migrated seed's overdue agent reminder makes the package run a turn before it is ready, and no flag or variable stops that.
  # The step proves the prepared profile is typed-identical except for that one kv row; it goes into the profile BEFORE the copy, so the
  # product's pre-upgrade backup holds it too (the backup-equals-profile check stays exact).
  & $nodeExe (Join-Path $Orch 'recipe\stop-latch.mjs') apply $profile *> $null; Assert-Exit 'stop-latch'
  Write-Fact '- stop latch injected (the product''s own stored Stop row, work/stop); every other table and kv row of the prepared profile typed-identical; SCOPE: the package starts with agent work stopped'
  Copy-Item -LiteralPath $profile -Destination $data -Recurse
  $profileKey = Join-Path $profile 'runtime.key'
  $dataKey = Join-Path $data 'runtime.key'
  $expectedKeyHash = Get-Sha256 $profileKey
  if ((Get-Sha256 $dataKey) -cne $expectedKeyHash) { Stop-Proof 'test file key not copied to the runtime profile' }
  Remove-Item -LiteralPath $profileKey -ErrorAction Stop
  Write-Fact '- paired synthetic profile prepared; seven checked assets; matching test file key present in runtime data folder only'
  $workspace = Join-Path $data 'workspace'

  # ---- 2. network isolation, verified before the runtime exists
  $profiles = @(Get-NetFirewallProfile -All -PolicyStore ActiveStore)
  Write-Fact "- firewall profiles (ActiveStore): $(($profiles | ForEach-Object { "$($_.Name)=$($_.Enabled)/outbound-default=$($_.DefaultOutboundAction)" }) -join ', ') (not changed by this job)"
  if ($profiles.Count -lt 3 -or @($profiles | Where-Object { [string]$_.Enabled -ne 'True' }).Count) {
    Stop-Proof 'BLOCKER: a Windows Firewall profile is not enabled on this runner. A program rule would not be enforced and this job does not change the global firewall policy. Nothing was started.'
  }

  $probe = Join-Path $PSScriptRoot 'net-probe.mjs'
  $asNode = New-ChildEnv -Root $childHome -Extra @{ ELECTRON_RUN_AS_NODE = '1' }
  $plainEnv = New-ChildEnv -Root (Join-Path $root 'control-home')
  $addresses = @(Resolve-DnsName -Name 'github.com' -Type A -ErrorAction Stop | Where-Object { $_.Type -eq 'A' } | Select-Object -First 2 -ExpandProperty IPAddress)
  $v6 = @(Resolve-DnsName -Name 'github.com' -Type AAAA -ErrorAction SilentlyContinue | Where-Object { $_.Type -eq 'AAAA' } | Select-Object -First 1 -ExpandProperty IPAddress)
  $targets = @($addresses | ForEach-Object { "$($_):443" }) + @($v6 | ForEach-Object { "[$($_)]:443" })
  if (-not $targets.Count) { Stop-Proof 'no probe targets' }

  $control = Invoke-Capture -Exe $nodeExe -Arguments (@($probe) + $targets) -ChildEnv $plainEnv -TimeoutSec 60
  if ($control.ExitCode -ne 0) { Stop-Proof "control probe (node.exe) failed to run (exit $($control.ExitCode))" }
  $c = Read-Json $control.Out 'control probe'
  $reached = @($c.targets | Where-Object { $_.result -eq 'connected' } | ForEach-Object { $targets[$_.index] })
  if ($c.loopback -ne 'ok' -or -not $reached.Count) { Stop-Proof 'control probe cannot reach any target, so a block could not be told from no network. Nothing was started.' }
  $reachedV6 = @($reached | Where-Object { $_.StartsWith('[') }).Count

  # one rule per executable of the unpacked package; each is checked in the persistent store and in the ActiveStore (lib.ps1)
  $programs = @($pkg.executables)
  if (-not ($programs | Where-Object { [string]::Equals($_, $pkg.exe, [StringComparison]::OrdinalIgnoreCase) })) { Stop-Proof 'Autark.exe is not among the package executables' }
  $rulesAdded = $true
  $ruleCount = Add-ProgramBlockRules -Prefix $rulePrefix -Programs $programs
  Write-Fact "- $ruleCount outbound block rules (one per package executable; remote = all IPv4 except 127.0.0.0/8, all IPv6 except :: and ::1), verified in the persistent store and in the ActiveStore"

  $blocked = Invoke-Capture -Exe $pkg.exe -Arguments (@($probe) + $reached) -ChildEnv $asNode -TimeoutSec 90
  if ($blocked.ExitCode -ne 0) { Stop-Proof "probe could not run under Autark.exe as Node (exit $($blocked.ExitCode), timed out: $($blocked.TimedOut), $(Get-ErrorFacts $blocked.Err))" }
  $b = Read-Json $blocked.Out 'Autark.exe probe'
  $stillOpen = @($b.targets | Where-Object { $_.result -eq 'connected' })
  $after = Invoke-Capture -Exe $nodeExe -Arguments (@($probe) + $reached) -ChildEnv $plainEnv -TimeoutSec 60
  $a = Read-Json $after.Out 'control probe (after)'
  $controlStill = @($a.targets | Where-Object { $_.result -eq 'connected' })
  if ($b.loopback -ne 'ok') { Stop-Proof 'isolation check: loopback does not work for Autark.exe' }
  if ($stillOpen.Count) { Stop-Proof "isolation check failed: Autark.exe still reaches $($stillOpen.Count) of $($reached.Count) outside targets. Nothing was started." }
  if ($controlStill.Count -ne $reached.Count) { Stop-Proof 'isolation check: the control lost network too (rule is not program-specific). Nothing was started.' }
  $codes = (@($b.targets | ForEach-Object { Get-SafeCode ([string]$_.result) }) | Sort-Object -Unique) -join ', '
  Write-Fact "- isolation verified before start: Autark.exe reached 0 of $($reached.Count) outside targets ($codes; IPv6 targets among them: $reachedV6), loopback ok; node.exe control still reached $($controlStill.Count) of $($reached.Count)"

  # ---- 3. entry in the shipped package, then the runtime
  $entry = Join-Path $pkg.dir 'resources\app.asar\app\runtime-cli.mjs'
  $entryMode = 'asar'
  $usage = Invoke-Capture -Exe $pkg.exe -Arguments @($entry) -ChildEnv $asNode -TimeoutSec 90
  $usageOk = (-not $usage.TimedOut) -and $usage.ExitCode -eq 2 -and $usage.Err -match 'usage: runtime-cli'
  if (-not $usageOk) {
    Write-Fact "- entry probe via app.asar: exit $($usage.ExitCode), timed out $($usage.TimedOut), stderr $(Get-ErrorFacts $usage.Err); falling back to the same asar extracted to a scratch folder"
    $extracted = Join-Path $root 'asar-extracted'
    & $nodeExe (Join-Path $PSScriptRoot 'asar-tool.mjs') extract $pkg.asar $extracted *> $null; Assert-Exit 'asar extract'
    $entry = Join-Path $extracted 'app\runtime-cli.mjs'
    $entryMode = 'extracted-from-shipped-asar'
    $usage = Invoke-Capture -Exe $pkg.exe -Arguments @($entry) -ChildEnv $asNode -TimeoutSec 90
    $usageOk = (-not $usage.TimedOut) -and $usage.ExitCode -eq 2 -and $usage.Err -match 'usage: runtime-cli'
    if (-not $usageOk) { Stop-Proof "BLOCKER: the runtime entry does not start from the package (exit $($usage.ExitCode), timed out $($usage.TimedOut), stderr $(Get-ErrorFacts $usage.Err))" }
  }
  Write-Fact "- runtime entry from the shipped package starts (missing --data: exit 2 and the usage line, mode ``$entryMode``)"

  # The pinned runtime may run "tailscale serve status" on listen. Deny its
  # executable discovery instead of assuming the hosted runner has no Tailscale.
  $emptyPath = Join-Path $childHome 'empty-path'
  $null = New-Item -ItemType Directory -Path $emptyPath
  $lookupDirs = @($emptyPath, $pkg.dir, $env:SystemRoot, "$env:SystemRoot\System32", "$env:SystemRoot\System", "$env:SystemRoot\SysWOW64")
  foreach ($dir in $lookupDirs) {
    foreach ($name in 'tailscale','tailscale.exe','tailscale.com','tailscale.cmd','tailscale.bat') {
      if (Test-Path -LiteralPath (Join-Path $dir $name)) { Stop-Proof 'BLOCKER: Tailscale found in native executable search path; runtime not started.' }
    }
  }
  $childEnv = New-ChildEnv -Root $childHome -Extra @{
    PATH = $emptyPath; NoDefaultCurrentDirectoryInExePath = '1'
    ELECTRON_RUN_AS_NODE = '1'; WORKFORCE_TEST_DATA = $data; WORKFORCE_FAKE_ENGINE = '1'; WORKFORCE_TEST_LAN = '0'
  }
  $errStream = [IO.File]::Open($stderrLog, 'Create', 'Write', 'ReadWrite')
  $runtime = New-ChildProcess -Exe $pkg.exe -ChildEnv $childEnv -WorkingDirectory $emptyPath -Arguments @($entry, '--data', $data, '--workspace', $workspace, '--peer', 'off', '--fake')
  $errDrain = $runtime.StandardError.BaseStream.CopyToAsync($errStream)
  $line = $runtime.StandardOutput.ReadLineAsync()
  $readyBy = [DateTime]::UtcNow.AddSeconds(120)
  while (-not $line.IsCompleted -and [DateTime]::UtcNow -lt $readyBy) { try { $null = $line.Wait(2000) } catch { }; Sample-Children }
  if (-not $line.IsCompleted) { Stop-Proof "runtime did not report ready within 120 s (process alive: $(-not $runtime.HasExited); stderr $(Read-StderrFacts))" }
  if ($line.IsFaulted) { Stop-Proof "reading the readiness line failed (process exited: $($runtime.HasExited))" }
  $raw = [string]$line.Result
  if ([string]::IsNullOrWhiteSpace($raw)) {
    $null = $runtime.WaitForExit(10000)
    Stop-Proof "runtime ended without a readiness line (exited: $($runtime.HasExited), exit code $(if ($runtime.HasExited) { $runtime.ExitCode } else { 'n/a' }); stderr $(Read-StderrFacts))"
  }
  $ready = $null
  try { $ready = $raw | ConvertFrom-Json -ErrorAction Stop } catch { Stop-Proof "readiness line is not JSON (length $($raw.Length))" }
  $names = if ($null -ne $ready -and $null -ne $ready.PSObject) { @($ready.PSObject.Properties.Name) } else { @() }
  if ($names -notcontains 'port' -or $names -notcontains 'token') { Stop-Proof "readiness line lacks port or token (length $($raw.Length), $($names.Count) fields)" }
  $secret = [string]$ready.token
  if ($secret -notmatch '^[A-Za-z0-9_\-]{16,256}$') { Stop-Proof 'readiness token has an unexpected shape' }
  $port = 0
  if (-not [int]::TryParse([string]$ready.port, [ref]$port) -or $port -lt 1 -or $port -gt 65535) { Stop-Proof 'readiness port is not a port number' }
  $null = $runtime.StandardOutput.BaseStream.CopyToAsync([IO.Stream]::Null)
  Write-Fact "- runtime ready (pid $($runtime.Id)), flags --peer off --fake, env WORKFORCE_TEST_DATA + WORKFORCE_FAKE_ENGINE=1 + WORKFORCE_TEST_LAN=0 on this child only"

  # ---- 4. settle: wait for a quiet database (hard gate) and ask the runtime itself (information)
  $watched = 'workforce.db', 'workforce.db-wal', 'workforce.db-shm' | ForEach-Object { Join-Path $data $_ }
  $stamp = { ($watched | ForEach-Object { if (Test-Path -LiteralPath $_) { $i = Get-Item -LiteralPath $_; "$($i.Length)/$($i.LastWriteTimeUtc.Ticks)" } else { '-' } }) -join ';' }
  $deadline = [DateTime]::UtcNow.AddSeconds(150)
  $last = & $stamp; $stableSince = [DateTime]::UtcNow; $quiet = $false; $rdy = 'unknown'; $reasons = -1
  # The driver's own, independent confirmation of the stop (a hard gate): every answer of the running package's work.state RPC is counted
  # valid (stopped true, working false, real booleans) or invalid (anything else, including a failed call). Nothing of a reply is printed.
  $stopValid = 0; $stopInvalid = 0
  $pollStop = {
    try {
      $r = Invoke-RestMethod -Uri "http://127.0.0.1:$port/rpc" -Method Post -ContentType 'application/json' -TimeoutSec 10 `
        -Headers @{ Authorization = "Bearer $secret" } -Body '{"id":2,"method":"work.state","params":{}}'
      if (Test-StopState $r) { $script:stopValid++ } else { $script:stopInvalid++ }
    } catch { $script:stopInvalid++ }
  }
  while ([DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Seconds 2
    Sample-Children
    if ($runtime.HasExited) { Stop-Proof "runtime exited with $($runtime.ExitCode) while settling (stderr $(Read-StderrFacts))" }
    & $pollStop
    try {
      $reply = Invoke-RestMethod -Uri "http://127.0.0.1:$port/rpc" -Method Post -ContentType 'application/json' -TimeoutSec 10 `
        -Headers @{ Authorization = "Bearer $secret" } -Body '{"id":1,"method":"system.restartReadiness","params":{}}'
      $res = if ($reply.PSObject.Properties.Name -contains 'result') { $reply.result } else { $reply }
      $rdy = [string]$res.ready; if ($rdy -notin 'True', 'False') { $rdy = 'other' }
      $reasons = @($res.reasons).Count
    } catch { $rdy = 'rpc-error' }
    $now = & $stamp
    if ($now -ne $last) { $last = $now; $stableSince = [DateTime]::UtcNow }
    if (([DateTime]::UtcNow - $stableSince).TotalSeconds -ge 12) { $quiet = $true; break }
  }
  if (-not $quiet) { Stop-Proof 'database kept changing for 150 s; not quiet, nothing compared' }
  & $pollStop   # one more answer after the quiet moment, immediately before the runtime is ended
  Write-Fact "- settled: database files unchanged for 12 s; runtime's own restartReadiness ready=$rdy, reasons=$reasons (information, not a gate)"
  Write-Fact "- runtime's own work.state answers while settling: $stopValid valid (stopped, nothing working), $stopInvalid invalid or failed (gate: at least 2 valid, none invalid)"
}
catch {
  $failures.Add((Get-SafeReason $_))
}
finally {
  # ---- 5. cleanup, always: runtime tree, then the rules; each verified
  try {
    Sample-Children
    if ($runtime -and -not $runtime.HasExited) { try { $runtime.Kill($true) } catch { } ; $null = $runtime.WaitForExit(30000) }
    if ($errStream) {
      try { if ($errDrain) { $null = $errDrain.Wait(3000) }; $errStream.Flush() } catch { } finally { $errStream.Dispose() }
    }
    $left = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { try { Test-UnderFolder $_.Path $pkg.dir } catch { $false } })
    foreach ($p in $left) { try { $p.Kill($true) } catch { } }
    Start-Sleep -Seconds 1
    $still = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { try { Test-UnderFolder $_.Path $pkg.dir } catch { $false } })
    if ($still.Count) { $failures.Add("$($still.Count) process(es) of the package could not be stopped") }
    else { Write-Fact "- runtime stopped$(if ($runtime) { " (forced end of the process tree, exit code $(if ($runtime.HasExited) { $runtime.ExitCode } else { 'n/a' }); Windows offers no graceful signal here)" })" }
  } catch { $failures.Add("process cleanup: $(Get-SafeReason $_)") }
  try {
    if ($rulesAdded -or @(Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "$rulePrefix*" }).Count) {
      $n = Remove-BlockRules -Prefix $rulePrefix; Write-Fact "- firewall rules removed ($n), none left in the persistent store or the ActiveStore"
    }
  } catch { $failures.Add("firewall cleanup: $(Get-SafeReason $_)") }
}

# Programs started by the runtime that the program rules do not cover (seen by polling every 2 s while it ran; short-lived ones can be missed).
$outside = @($seen.GetEnumerator() | Where-Object { $_.Value -ne 'package' -and $_.Key -ne 'conhost.exe' } | ForEach-Object { "$($_.Key)($($_.Value))" } | Sort-Object)
if ($runtime) {
  Write-Fact "- descendants of the runtime seen: $(if ($seen.Count) { (($seen.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ', ') } else { 'none' })"
}

# ---- 6. compare (needs the runtime to be gone and the rules removed; the recipe is offline anyway)
if (-not $failures.Count) {
  try {
    if ((Get-Sha256 $dataKey) -cne $expectedKeyHash) { Stop-Proof 'test file key missing or changed after start' }
    Write-Fact '- test file key remained byte-identical after start (no bytes or digest reported)'
    $view = Join-Path $root 'compare-view'
    $null = New-Item -ItemType Directory -Path $view
    foreach ($name in 'workforce.db', 'workforce.db-wal', 'workforce.db-shm') { if (Test-Path -LiteralPath (Join-Path $data $name)) { Copy-Item -LiteralPath (Join-Path $data $name) -Destination $view } }
    foreach ($name in 'backups', 'memory', 'workspace') { if (Test-Path -LiteralPath (Join-Path $data $name)) { Copy-Item -LiteralPath (Join-Path $data $name) -Destination (Join-Path $view $name) -Recurse } }

    # Informational, not a gate: what the runtime added at the top level of the data folder (the recipe sees only db, backups, memory, workspace).
    # Names known from runtime/root/layout.ts and host-node.ts; anything else is named (if it is a plain file name) so a human can judge it.
    $known = 'STATUS.md','README.md','settings.json','agents','prompts','modes','secrets','security','connectors','theme.css','pages','side-tabs.json','browser-history.json','workspace-zoom.json',
             'blobs','logs','tmp','accounts','browser-profiles','exports','engine-cwd','engine-transcripts','runtime.json','runtime.key'
    $kept = 'workforce.db', 'workforce.db-wal', 'workforce.db-shm', 'backups', 'memory', 'workspace'
    $extras = @(Get-ChildItem -LiteralPath $data -Force | ForEach-Object { $_.Name } | Where-Object { $_ -notin $kept })
    $other = @($extras | Where-Object { $_ -notin $known } | ForEach-Object { if ($_ -match '^[A-Za-z0-9._-]{1,40}$') { $_ } else { 'other' } })
    Write-Fact "- top-level entries the runtime added beside the data (informational): $($extras.Count), of them not in the known list: $($other.Count)$(if ($other.Count) { " ($($other -join ', '))" })"

    # Informational: files in memory/ and workspace/ that are not part of the profile (the recipe's 'no-extra-files' check fails on them).
    $assetNames = @($expected.profile_assets.PSObject.Properties.Name)
    $added = @()
    foreach ($top in 'memory', 'workspace') {
      $dir = Join-Path $view $top
      if (Test-Path -LiteralPath $dir) {
        $added += @(Get-ChildItem -LiteralPath $dir -Recurse -File -Force | ForEach-Object { ($_.FullName.Substring($view.Length + 1) -replace '\\', '/') } | Where-Object { $_ -notin $assetNames })
      }
    }
    Write-Fact "- files added to memory/ or workspace/ beside the profile's 7: $($added.Count)$(if ($added.Count) { ' (' + ((@($added | Select-Object -First 12 | ForEach-Object { if ($_ -match '^[A-Za-z0-9._/-]{1,80}$') { $_ } else { 'other' } })) -join ', ') + ')' })"

    $run = Join-Path $root 'compare-run'
    $log = & $nodeExe (Join-Path $Orch 'recipe\run-migration.mjs') --src $Src --profile $profile --post $view --expect-schema $expected.expected_schema --run $run --paired-start --start-scope package --stop-latch --stop-rpc-valid $stopValid --stop-rpc-invalid $stopInvalid 2>&1
    $code = $LASTEXITCODE
    $lines = @($log | ForEach-Object { "$_" } | ForEach-Object { $_ -split "`r?`n" })
    $sum = $lines | Where-Object { $_ -match '^(\d+)/(\d+) checks passed; (\d+) failed\.' } | Select-Object -Last 1
    $sumFact = if ($sum -match '^(\d+)/(\d+) checks passed; (\d+) failed\.') { "$($Matches[1])/$($Matches[2]) checks passed, $($Matches[3]) failed" } else { 'no summary line' }
    Write-Fact "- recipe comparison (--post, --expect-schema $($expected.expected_schema)): exit $code; $sumFact"
    $failedIds = [System.Collections.Generic.List[string]]::new()
    foreach ($l in @($lines | Where-Object { $_ -match '^FAIL ' })) {
      if ($l -match '^FAIL\s+\[(?<g>[A-Za-z0-9_-]{1,30})\]\s+(?<id>.+?)(\s+<-\s+(?<d>.*))?$') {
        $group = $Matches.g; $id = $Matches.id; $rawDetail = if ($Matches.ContainsKey('d')) { [string]$Matches.d } else { '' }   # -match below overwrites $Matches
        $idOut = if ($id -match '^[A-Za-z0-9_:./ ,()\-→>'']{1,160}$' -and $id -notmatch '[A-Za-z0-9_\-+/=]{40,}') { $id } else { '(id withheld)' }
        $detail = if ($rawDetail -match '^[0-9 .,:/→>\-]{1,100}$') { "  <- $rawDetail" } else { '' }
        $failedIds.Add($idOut)
        Write-Fact "  - FAIL [$group] $idOut$detail"
      } else { $failedIds.Add('(unparsed)'); Write-Fact '  - FAIL (line not parsed; withheld)' }
    }
    if ($code -ne 0) {
      $failures.Add("recipe comparison failed (exit $code, $($failedIds.Count) failed checks)")
      if ($failedIds.Count -ge 1 -and @($failedIds | Where-Object { $_ -ne 'no-extra-files-outside-backups-and-db' }).Count -eq 0) {
        Write-Fact "  - NOTE: the only failing check is 'no-extra-files-outside-backups-and-db'. That is a file the runtime ADDED (see the count above), not a changed or lost one: the 7 profile files are checked separately by their own hashes."
      }
    }

    # Diagnostic only: counts of what the runtime start itself wrote, so a failure can be told from data loss. Allowlisted line shapes only.
    $deltaRoot = Join-Path $root 'delta'
    $null = New-Item -ItemType Directory -Path "$deltaRoot\before", "$deltaRoot\after"
    Copy-Item -LiteralPath (Join-Path $profile 'workforce.db') -Destination "$deltaRoot\before"
    Get-ChildItem -LiteralPath $view -File -Filter 'workforce.db*' | Copy-Item -Destination "$deltaRoot\after"
    $delta = & $nodeExe (Join-Path $PSScriptRoot 'delta.mjs') "$deltaRoot\before\workforce.db" "$deltaRoot\after\workforce.db" 2>&1
    $deltaCode = $LASTEXITCODE
    $shape = '^(tables with differences: \d+|[A-Za-z0-9_]{1,64}: (table gone|rows \d+ -> \d+, before-rows no longer identical \d+, new-or-changed rows \d+ \(over \d+ shared columns\))|kv (added|changed|gone) \(\d+\): ([A-Za-z0-9_.-]{1,40}\(\d+\)|other\(\d+\))(, ([A-Za-z0-9_.-]{1,40}\(\d+\)|other\(\d+\)))*|kv (added|changed|gone) \(0\): )$'
    $deltaLines = @($delta | ForEach-Object { "$_" } | ForEach-Object { $_ -split "`r?`n" } | Where-Object { $_ })
    $good = @($deltaLines | Where-Object { $_ -match $shape })
    Write-Fact "- start-up changes by table (counts only; migration 103→127 itself changes many tables; delta exit $deltaCode, $($deltaLines.Count - $good.Count) line(s) withheld):"
    foreach ($row in $good) { Write-Fact "  - $row" }
  } catch { $failures.Add("compare: $(Get-SafeReason $_)") }
}

if ($ownRoot) {
  try { [IO.Directory]::Delete($root, $true) }
  catch { $failures.Add('disposable test profile cleanup failed') }
}
if ($failures.Count) {
  Write-Fact '### Result: NOT PROVEN'
  foreach ($f in $failures) { Write-Fact "- $f" }
  exit 1
}
if ($outside.Count) {
  Write-Fact "### Result: NOT PROVEN; observed $($outside.Count) child executable(s) outside the verified package firewall scope."
  exit 1
}
Write-Fact '### Result: all recipe checks green on the packaged runtime. Scope: runtime-cli from this unsigned package, fake engine, isolated profile – no GUI, no installer run, no first sync; no outside network for the package programs (verified); no other program was seen starting.'
