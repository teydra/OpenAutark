# Shared helpers for the s103 proof scripts (dot-sourced). PowerShell 7 on windows-2025.
# Reporting rule: the log gets facts we composed ourselves (fixed text, numbers, exit codes, names from our own reviewed files and
# a fixed vocabulary of error codes). Raw output of the runtime, of probes and of exceptions is never printed; no token, no stderr line.

function Write-Fact {
  param([string]$Text)
  Write-Host $Text
  if ($env:GITHUB_STEP_SUMMARY) { Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value $Text -Encoding utf8 }
}

# Our own stop: the message is composed from fixed text, numbers and allowlisted values only, so it may be printed.
function Stop-Proof {
  param([Parameter(Mandatory)][string]$Text)
  throw "S103: $Text"
}

# What a catch block may print: our own messages as they are; anything else (an exception from a cmdlet or a parser can quote
# its input) only as type name and script line number.
function Get-SafeReason {
  param([Parameter(Mandatory)]$ErrorRecord)
  $m = [string]$ErrorRecord.Exception.Message
  if ($m.StartsWith('S103: ', [StringComparison]::Ordinal)) { return $m.Substring(6) }
  "unexpected $($ErrorRecord.Exception.GetType().Name) at line $($ErrorRecord.InvocationInfo.ScriptLineNumber)"
}

# Masks every token-like run in a text before anything else happens with it (the runtime's readiness line carries the person token).
function Add-Masks {
  param([string]$Text)
  foreach ($m in [regex]::Matches([string]$Text, '[A-Za-z0-9_\-+/=]{16,}')) { Write-Host "::add-mask::$($m.Value)" }
}

function Get-Sha256 {
  param([Parameter(Mandatory)][string]$Path)
  (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

# A fixed vocabulary of error codes: Node's ERR_* constants and the usual errno names. Nothing else of a stderr text is reported.
$script:KnownCodes = 'ENOENT','EACCES','EPERM','EADDRINUSE','ECONNREFUSED','ECONNRESET','ETIMEDOUT','ENOTFOUND','EBUSY','EEXIST','EMFILE','ENOTDIR','EISDIR','ENOSPC','EINVAL','EAI_AGAIN'
function Get-ErrorFacts {
  param([string]$Text)
  if (-not $Text) { return 'bytes=0 lines=0 codes=none' }
  $found = [System.Collections.Generic.List[string]]::new()
  foreach ($m in [regex]::Matches($Text, '\b(ERR_[A-Z0-9_]{3,60}|E[A-Z]{3,10}|EAI_[A-Z]{3,10})\b')) {
    $v = $m.Value
    if (($v.StartsWith('ERR_', [StringComparison]::Ordinal) -or $script:KnownCodes -contains $v) -and -not $found.Contains($v) -and $found.Count -lt 4) { $found.Add($v) }
  }
  $lines = @($Text -split "`r?`n" | Where-Object { $_.Trim() }).Count
  "bytes=$($Text.Length) lines=$lines codes=$(if ($found.Count) { $found -join ',' } else { 'none' })"
}

# Environment for a child: only what Windows programs need, with the profile folders pointed into the isolated root.
# No runner variables, no tokens, no proxies; nothing is inherited from the job.
function New-ChildEnv {
  param([Parameter(Mandatory)][string]$Root, [hashtable]$Extra = @{})
  $keep = 'SystemRoot','SystemDrive','windir','ComSpec','PATHEXT','PATH','OS','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE',
          'PROCESSOR_IDENTIFIER','PROCESSOR_LEVEL','PROCESSOR_REVISION','ProgramData','ProgramFiles','ProgramFiles(x86)','ProgramW6432',
          'CommonProgramFiles','CommonProgramFiles(x86)','CommonProgramW6432','COMPUTERNAME','USERNAME','USERDOMAIN','TZ'
  $vars = @{}
  foreach ($name in $keep) { $v = [Environment]::GetEnvironmentVariable($name); if ($v) { $vars[$name] = $v } }
  $tmp = Join-Path $Root 'tmp'
  foreach ($d in $Root, $tmp, (Join-Path $Root 'AppData\Roaming'), (Join-Path $Root 'AppData\Local')) { $null = New-Item -ItemType Directory -Force -Path $d }
  $vars['USERPROFILE'] = $Root; $vars['HOME'] = $Root; $vars['TEMP'] = $tmp; $vars['TMP'] = $tmp
  $vars['APPDATA'] = Join-Path $Root 'AppData\Roaming'; $vars['LOCALAPPDATA'] = Join-Path $Root 'AppData\Local'
  foreach ($k in $Extra.Keys) { $vars[$k] = [string]$Extra[$k] }
  $vars
}

function New-ChildProcess {
  param([Parameter(Mandatory)][string]$Exe, [Parameter(Mandatory)][string[]]$Arguments, [Parameter(Mandatory)][hashtable]$ChildEnv, [string]$WorkingDirectory)
  $psi = [System.Diagnostics.ProcessStartInfo]::new($Exe)
  foreach ($a in $Arguments) { $psi.ArgumentList.Add($a) }
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.RedirectStandardInput = $true
  if ($WorkingDirectory) { $psi.WorkingDirectory = $WorkingDirectory }
  $psi.Environment.Clear()
  foreach ($k in $ChildEnv.Keys) { $psi.Environment[$k] = $ChildEnv[$k] }
  $p = [System.Diagnostics.Process]::new()
  $p.StartInfo = $psi
  $null = $p.Start()
  $p.StandardInput.Close()
  $p
}

# Runs a short child to its end. Returns @{ ExitCode; TimedOut; Out; Err } (Out/Err go to the caller only, they are never printed here).
# With multiple Node installations, Get-Command filtered to Application can
# return an array. Keep the first PATH match, as the workflow's build does.
function Resolve-NodeExecutable {
  $node = Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1
  $exe = [string]$node.Source
  if (-not $exe -or -not (Test-Path -LiteralPath $exe -PathType Leaf)) { Stop-Proof 'Node executable could not be resolved' }
  return $exe
}

function Invoke-Capture {
  param([Parameter(Mandatory)][string]$Exe, [Parameter(Mandatory)][string[]]$Arguments, [Parameter(Mandatory)][hashtable]$ChildEnv, [int]$TimeoutSec = 60)
  $p = New-ChildProcess -Exe $Exe -Arguments $Arguments -ChildEnv $ChildEnv
  try {
    $out = $p.StandardOutput.ReadToEndAsync()
    $err = $p.StandardError.ReadToEndAsync()
    if (-not $p.WaitForExit($TimeoutSec * 1000)) { try { $p.Kill($true) } catch { }; return @{ ExitCode = -1; TimedOut = $true; Out = ''; Err = '' } }
    $p.WaitForExit()
    @{ ExitCode = $p.ExitCode; TimedOut = $false; Out = $out.GetAwaiter().GetResult(); Err = $err.GetAwaiter().GetResult() }
  } finally { $p.Dispose() }
}

# ---- Firewall --------------------------------------------------------------------------------------------------------------
# One outbound block rule per program of the package, every address except loopback: 127.0.0.0/8, :: and ::1 stay out of the ranges.
# (Loopback is exempt from Windows Defender Firewall in any case; the ranges say it explicitly.)
$script:BlockRanges = @('0.0.0.0-126.255.255.255', '128.0.0.0-255.255.255.255', '::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff')

function ConvertTo-IpNumber {
  param([Parameter(Mandatory)][string]$Text)
  $ip = [System.Net.IPAddress]::Parse($Text.Trim())
  $bytes = $ip.GetAddressBytes(); [array]::Reverse($bytes)
  [pscustomobject]@{ Family = $ip.AddressFamily.ToString(); Value = [System.Numerics.BigInteger]::new([byte[]]($bytes + [byte]0)) }
}

# What a rule's RemoteAddress entries really cover: merged intervals per address family, as counts. Entries come as "a-b", "a/len",
# "a/mask" or a single address; anything else (keywords such as Any) is returned as unparsed.
function Get-AddressCoverage {
  param([Parameter(Mandatory)][AllowEmptyCollection()][string[]]$Entries)
  $iv = @{ InterNetwork = [System.Collections.Generic.List[object]]::new(); InterNetworkV6 = [System.Collections.Generic.List[object]]::new() }
  $unparsed = 0
  foreach ($e in $Entries) {
    try {
      if ($e -match '^(?<a>[^-/]+)-(?<b>[^-/]+)$') { $t1 = $Matches.a; $t2 = $Matches.b; $a = ConvertTo-IpNumber $t1; $b = ConvertTo-IpNumber $t2; $iv[$a.Family].Add(@($a.Value, $b.Value)) }
      elseif ($e -match '^(?<a>[^/]+)/(?<n>.+)$') {
        $addrText = $Matches.a; $lenText = $Matches.n   # a later -match overwrites $Matches
        $a = ConvertTo-IpNumber $addrText
        $bits = if ($a.Family -eq 'InterNetwork') { 32 } else { 128 }
        $len = if ($lenText -match '^\d+$') { [int]$lenText } else { $z = 0; foreach ($byte in [System.Net.IPAddress]::Parse($lenText).GetAddressBytes()) { $x = [int]$byte; while ($x) { $z += $x -band 1; $x = $x -shr 1 } }; $z }
        $size = [System.Numerics.BigInteger]::Pow([System.Numerics.BigInteger]::new(2), $bits - $len)
        $start = $a.Value - ($a.Value % $size)
        $iv[$a.Family].Add(@($start, ($start + $size - 1)))
      }
      else { $a = ConvertTo-IpNumber $e; $iv[$a.Family].Add(@($a.Value, $a.Value)) }
    } catch { $unparsed++ }
  }
  $result = @{ Unparsed = $unparsed }
  foreach ($fam in 'InterNetwork', 'InterNetworkV6') {
    $sorted = @($iv[$fam] | Sort-Object { $_[0] })
    $total = [System.Numerics.BigInteger]::Zero; $curS = $null; $curE = $null
    foreach ($r in $sorted) {
      if ($null -eq $curS) { $curS = $r[0]; $curE = $r[1]; continue }
      if ($r[0] -le $curE + 1) { if ($r[1] -gt $curE) { $curE = $r[1] } } else { $total += $curE - $curS + 1; $curS = $r[0]; $curE = $r[1] }
    }
    if ($null -ne $curS) { $total += $curE - $curS + 1 }
    $result[$fam] = @{ Total = $total; Merged = $sorted }
  }
  $result
}

function Test-CoversAddress {
  param([hashtable]$Coverage, [string]$Address)
  $n = ConvertTo-IpNumber $Address
  foreach ($r in $Coverage[$n.Family].Merged) { if ($n.Value -ge $r[0] -and $n.Value -le $r[1]) { return $true } }
  $false
}

# The ranges must be exactly: all IPv4 except 127.0.0.0/8, all IPv6 except :: and ::1. Returns the reason text of the first difference, else ''.
function Get-RangeProblem {
  param([Parameter(Mandatory)][AllowEmptyCollection()][string[]]$Entries)
  $c = Get-AddressCoverage -Entries $Entries
  if ($c.Unparsed) { return "$($c.Unparsed) address entries not understood" }
  $v4 = [System.Numerics.BigInteger]::Pow(2, 32) - [System.Numerics.BigInteger]::Pow(2, 24)
  $v6 = [System.Numerics.BigInteger]::Pow(2, 128) - 2
  if ($c.InterNetwork.Total -ne $v4) { return 'IPv4 coverage is not "everything except 127.0.0.0/8"' }
  if ($c.InterNetworkV6.Total -ne $v6) { return 'IPv6 coverage is not "everything except :: and ::1"' }
  foreach ($a in '127.0.0.1', '127.255.255.255', '127.0.0.0', '::1', '::') { if (Test-CoversAddress $c $a) { return "loopback or unspecified address $a is covered" } }
  foreach ($a in '0.0.0.0', '126.255.255.255', '128.0.0.0', '255.255.255.255', '8.8.8.8', '::2', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', '2606:4700::1111') { if (-not (Test-CoversAddress $c $a)) { return "address $a is not covered" } }
  ''
}

# Checks one rule in one store (Persistent or Active): exactly one rule, enabled, outbound, block, all profiles, this program only,
# no port or protocol narrowing, the exact address ranges. Returns the reason text of the first difference, else ''.
function Get-RuleProblem {
  param([Parameter(Mandatory)][string]$Name, [Parameter(Mandatory)][string]$Program, [Parameter(Mandatory)][ValidateSet('PersistentStore', 'ActiveStore')][string]$Store)
  $rules = @(Get-NetFirewallRule -PolicyStore $Store -DisplayName $Name -ErrorAction SilentlyContinue)
  if ($rules.Count -ne 1) { return "$Store holds $($rules.Count) rules of that name, expected 1" }
  $r = $rules[0]
  if ([string]$r.Enabled -ne 'True') { return "$Store rule not enabled" }
  if ([string]$r.Action -ne 'Block') { return "$Store rule action is not Block" }
  if ([string]$r.Direction -ne 'Outbound') { return "$Store rule direction is not Outbound" }
  if ([string]$r.Profile -notin 'Any', 'Domain, Private, Public') { return "$Store rule profile is not all profiles" }
  $app = @($r | Get-NetFirewallApplicationFilter)
  if ($app.Count -ne 1 -or -not [string]::Equals([string]$app[0].Program, $Program, [StringComparison]::OrdinalIgnoreCase)) { return "$Store rule program differs" }
  $port = @($r | Get-NetFirewallPortFilter)
  if ($port.Count -ne 1 -or [string]$port[0].Protocol -ne 'Any' -or [string]$port[0].RemotePort -ne 'Any' -or [string]$port[0].LocalPort -ne 'Any') { return "$Store rule narrows protocol or ports" }
  $addr = @($r | Get-NetFirewallAddressFilter)
  if ($addr.Count -ne 1) { return "$Store rule has no single address filter" }
  if ([string]$addr[0].LocalAddress -ne 'Any') { return "$Store rule narrows the local address" }
  $problem = Get-RangeProblem -Entries @($addr[0].RemoteAddress | ForEach-Object { [string]$_ })
  if ($problem) { return "$Store rule ranges: $problem" }
  ''
}

# Creates one block rule per program (names "<prefix><n>"), then verifies each in the persistent store and, polled for up to 15 s, in
# the ActiveStore (what the firewall service really enforces). No profile, default action or global setting is changed.
function Add-ProgramBlockRules {
  param([Parameter(Mandatory)][string]$Prefix, [Parameter(Mandatory)][string[]]$Programs)
  $i = 0
  foreach ($p in $Programs) {
    $i++
    $null = New-NetFirewallRule -DisplayName "$Prefix$i" -Direction Outbound -Action Block -Program $p -Profile Any -RemoteAddress $script:BlockRanges -Enabled True
  }
  $i = 0
  foreach ($p in $Programs) {
    $i++
    $problem = Get-RuleProblem -Name "$Prefix$i" -Program $p -Store PersistentStore
    if ($problem) { Stop-Proof "block rule $i not as intended: $problem" }
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
      $problem = Get-RuleProblem -Name "$Prefix$i" -Program $p -Store ActiveStore
      if (-not $problem) { break }
      Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $deadline)
    if ($problem) { Stop-Proof "block rule $i not enforced as intended: $problem" }
  }
  $Programs.Count
}

# Removes every rule of the prefix from the persistent store and checks that none is left there or in the ActiveStore. Returns how many it removed.
function Remove-BlockRules {
  param([Parameter(Mandatory)][string]$Prefix)
  $rules = @(Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "$Prefix*" })
  foreach ($r in $rules) { Remove-NetFirewallRule -Name $r.Name -ErrorAction Stop }
  $deadline = [DateTime]::UtcNow.AddSeconds(15)
  do {
    $left = @(Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "$Prefix*" }).Count
    $activeLeft = @(Get-NetFirewallRule -PolicyStore ActiveStore -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "$Prefix*" }).Count
    if (-not $left -and -not $activeLeft) { break }
    Start-Sleep -Milliseconds 500
  } while ([DateTime]::UtcNow -lt $deadline)
  if ($left -or $activeLeft) { Stop-Proof "firewall rule cleanup incomplete: $left in the persistent store, $activeLeft in the ActiveStore" }
  $rules.Count
}

# True only for a well-formed answer of the runtime's own `work.state` RPC that says agent work is stopped and nothing is working:
# an object (optionally wrapped in `result`) with `stopped` and `working` both real JSON booleans, stopped true, working false.
# Errors, null, strings ("true"), missing fields, numbers and arrays are all invalid. Pure: no output, never throws.
function Test-StopState {
  param($Reply)
  try {
    if ($null -eq $Reply -or $Reply -isnot [pscustomobject]) { return $false }
    $names = @($Reply.PSObject.Properties.Name)
    if ($names -contains 'error') { return $false }
    $res = if ($names -contains 'result') { $Reply.result } else { $Reply }
    if ($null -eq $res -or $res -isnot [pscustomobject]) { return $false }
    $fields = @($res.PSObject.Properties.Name)
    if ($fields -notcontains 'stopped' -or $fields -notcontains 'working') { return $false }
    return ($res.stopped -is [bool]) -and ($res.working -is [bool]) -and ($res.stopped -eq $true) -and ($res.working -eq $false)
  } catch { return $false }
}

# True when a process path lies inside a folder (no wildcard matching).
function Test-UnderFolder {
  param([string]$Path, [string]$Folder)
  if (-not $Path) { return $false }
  $f = $Folder.TrimEnd('\') + '\'
  $Path.StartsWith($f, [StringComparison]::OrdinalIgnoreCase)
}

# All descendants of a process (Win32_Process parent links) as @{ Pid; Name; Path }.
function Get-DescendantProcesses {
  param([Parameter(Mandatory)][int]$RootPid)
  $all = @(Get-CimInstance -ClassName Win32_Process -Property ProcessId, ParentProcessId, Name, ExecutablePath -ErrorAction SilentlyContinue)
  $byParent = @{}
  foreach ($p in $all) { $byParent[[int]$p.ParentProcessId] = @($byParent[[int]$p.ParentProcessId]) + $p }
  $queue = [System.Collections.Generic.Queue[int]]::new(); $queue.Enqueue($RootPid)
  $seen = [System.Collections.Generic.HashSet[int]]::new(); $out = [System.Collections.Generic.List[object]]::new()
  while ($queue.Count) {
    $parent = $queue.Dequeue()
    foreach ($c in @($byParent[$parent])) {
      if ($null -eq $c) { continue }
      $id = [int]$c.ProcessId
      if ($seen.Add($id)) { $out.Add([pscustomobject]@{ Pid = $id; Name = [string]$c.Name; Path = [string]$c.ExecutablePath }); $queue.Enqueue($id) }
    }
  }
  $out
}
