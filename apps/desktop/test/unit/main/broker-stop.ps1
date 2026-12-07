# Owns: isolated tests of install.ps1's Stop-Broker (D3CB074E: a broker stuck in STOP_PENDING; hosted run 5: the worker it
# had started ran on after the service's process was ended) and of Service-Info without WMI (hosted run 4). Never: stops,
# queries or ends a real service or process – every SCM, CIM, registry and process command is a fake below that only
# records its call; the "processes" are rows of a table.
param([string]$Script = 'resources/broker/install.ps1')
$ErrorActionPreference = 'Stop'
$tokens = $null; $errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $PWD $Script), [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
foreach ($fn in $ast.FindAll({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] }, $false)) {
  if ($fn.Name -match '^(Stop-Broker|Stop-BrokerProcesses|Get-BrokerProcesses|Wait-Stopped|Service-Info|Image-Parts)$') { Invoke-Expression $fn.Extent.Text }
}
function Expect($Actual, $Wanted, [string]$What) { if ($Actual -cne $Wanted) { throw "$What`: expected <$Wanted>, got <$Actual>" } }

$name = 'AutarkDesktopBroker'
$store = 'C:\Program Files\AutarkDesktopBroker'
$recovery = @('reset=', '86400', 'actions=', 'restart/5000/restart/5000/restart/30000')
$brokerImage = $store + '\' + ('A' * 64) + '\AutarkDesktopBroker.exe'
$newImage = $store + '\' + ('B' * 64) + '\AutarkDesktopBroker.exe'
$t0 = [datetime]'2026-12-05T01:40:00'
function Proc([int]$Id, [int]$Parent, $Path, [datetime]$Start = $t0) { [pscustomobject]@{ ProcessId = $Id; ParentProcessId = $Parent; CreationDate = $Start; ExecutablePath = $Path } }
# The fake SCM: $states is what each Get-Service answers in turn (the last one stays); a kill of the service's process moves to $afterKill.
function Get-Service { $s = $script:states[[Math]::Min($script:at, $script:states.Count - 1)]; $script:at++
  # The old Stop-Broker's WaitForStatus: it returns once the fake SCM reaches Stopped, else it times out.
  if ($s) { $o = [pscustomobject]@{ Status = $s }; $o | Add-Member ScriptMethod WaitForStatus { param($w, $t)
    if ($script:states[-1] -ne 'Stopped') { throw 'Time out has expired and the operation has not been completed.' } } -PassThru } }
# Win32_Process with a filter is one PID, without one the whole table (what is alive now).
function Get-CimInstance { param($ClassName, $Filter)
  if ($ClassName -eq 'Win32_Process') {
    if ($Filter) { $script:calls += "process $Filter"; $id = [int]($Filter -replace '\D'); return @($script:table | Where-Object { $_.ProcessId -eq $id }) }
    $script:calls += 'list'; return @($script:table)
  }
  if ($script:wmiDenied) { throw 'Access denied' }
  return [pscustomobject]@{ PathName = "`"$brokerImage`" service S-1-5-21-1-2-3-1001"; StartName = 'LocalSystem'; State = 'Stop Pending'; ProcessId = $script:procId } }
function sc.exe { $script:calls += "sc $args"; $global:LASTEXITCODE = 0 }
function Stop-Process { [CmdletBinding()] param($Id, [switch]$Force) $script:calls += "kill $Id"
  if ($script:immortal -contains $Id) { return }
  $script:table = @($script:table | Where-Object { $_.ProcessId -ne $Id })
  if ($Id -eq $script:procId) { $script:states = @($script:afterKill); $script:at = 0 } }
function Start-Sleep { }
function Stop-Service { $script:calls += 'Stop-Service' } # the old, unbounded stop: a fake that never waits
foreach ($real in @('Start-Service', 'Set-Service', 'Remove-Service', 'New-Service', 'Invoke-CimMethod', 'taskkill')) {
  Set-Item "function:$real" ([scriptblock]::Create("throw 'test touched $real'"))
}
# $Others: more rows of the process table; $Immortal: PIDs a kill does not end.
function Run([object[]]$States, [int]$ProcId, [string]$ProcPath, [string]$AfterKill = 'Stopped', [object[]]$Others = @(), [int[]]$Immortal = @()) {
  $script:states = $States; $script:at = 0; $script:procId = $ProcId; $script:afterKill = $AfterKill; $script:immortal = $Immortal
  $script:table = @(if ($ProcId) { Proc $ProcId 4 $ProcPath }) + @($Others)
  $script:calls = @(); $script:stopStuck = $false; $script:failure = $null
  try { Stop-Broker } catch { $script:failure = $_.Exception.Message }
}
function Killed { @($calls | Where-Object { $_ -like 'kill*' }) -join '|' }
$worker = Proc 2868 4242 ($brokerImage.ToUpperInvariant()) # the worker the service started: same image, as SYSTEM
$helper = Proc 5555 2868 'C:\Program Files\Autark\Autark.exe' # what the waker started for the person, and the app it woke: no broker process

# (a) Stuck in STOP_PENDING: the service's process is ended and with it the worker; recovery restarts paused and back.
Run @('Running', 'StopPending') 4242 $brokerImage.ToUpperInvariant() -Others @($worker, $helper)
Expect $failure $null 'stuck: the script goes on'
Expect $stopStuck $false 'stuck: not reported stuck'
Expect ($calls -join '|') "sc stop $name|process ProcessId=4242|sc failure $name reset= 0 actions= none/0|list|kill 4242|kill 2868|list|sc failure $name $($recovery -join ' ')" 'stuck: calls'
Expect (@($table.ProcessId) -join ',') '5555' 'stuck: only the helper of the person is left'
Run @('Running', 'StopPending') 4242 $brokerImage 'StopPending'
if ($failure -notmatch "^Broker service $name did not stop: state Stop Pending, PID 4242; its process was ended\.$") { throw "kill without effect: $failure" }
Expect $stopStuck $true 'kill without effect: stuck exit'
Expect $calls[-1] "sc failure $name $($recovery -join ' ')" 'kill without effect: recovery restarts back'
# The service ends, a worker does not: no "removed" – the stuck exit names the PID.
Run @('Running', 'StopPending') 4242 $brokerImage -Others @($worker) -Immortal @(2868)
if ($failure -notmatch "^Broker service $name did not stop: state Stop Pending, PID 4242; its process was ended, but still running: PID 2868\.$") { throw "worker survives: $failure" }
Expect $stopStuck $true 'worker survives: stuck exit'
Expect $calls[-1] "sc failure $name $($recovery -join ' ')" 'worker survives: recovery restarts back'
Write-Output 'PASS: STOP_PENDING ends the broker process and its worker and goes on'

# (c) A normal stop: one stop request, one look at the processes, no kill – and nothing at all of it without a service.
Run @('Running', 'StopPending', 'Stopped') 0 $null
Expect $failure $null 'normal stop, nothing left: no failure'
Expect ($calls -join '|') "sc stop $name|list" 'normal stop, nothing left: stop request and one look'
Run @($null) 0 $null
Expect ($calls -join '|') 'list' 'no service: one look'
Write-Output 'PASS: normal stop without kill'

# The service stopped normally but a worker runs on (or there is no service, as after the old uninstall): it is ended, or the stuck exit.
Run @('Running', 'StopPending', 'Stopped') 0 $null -Others @($worker)
Expect $failure $null 'orphan worker: ended'
Expect (Killed) 'kill 2868' 'orphan worker: only the worker'
Run @($null) 0 $null -Others @($worker, $helper)
Expect $failure $null 'no service, orphan worker: ended'
Expect (Killed) 'kill 2868' 'no service, orphan worker: only the worker, not the person''s helper'
Run @($null) 0 $null -Others @($worker) -Immortal @(2868)
if ($failure -notmatch "^Broker service $name is stopped, but broker processes still run: PID 2868\.$") { throw "orphan survives: $failure" }
Expect $stopStuck $true 'orphan survives: stuck exit'
Write-Output 'PASS: a worker left behind is ended, or the stop is reported stuck'

# (b) The PID's path is another program, or there is no PID: nothing is ended, one diagnostic line and the stuck exit.
foreach ($case in @(@(4242, 'C:\Windows\System32\svchost.exe'), @(4242, ($brokerImage + '.old')), @(4242, $null), @(0, $brokerImage))) {
  Run @('Running', 'StopPending') $case[0] $case[1]
  if (@($calls | Where-Object { $_ -like 'kill*' -or $_ -like 'sc failure*' }).Count) { throw "foreign process touched: $($calls -join '|')" }
  Expect $stopStuck $true "foreign $($case[0]) $($case[1]): stuck exit"
  if ($failure -notmatch "^Broker service $name did not stop: state Stop Pending, PID $($case[0]); (that process is not the broker image and was not ended|no process to end)\.$") { throw "diagnostic: $failure" }
}
Write-Output 'PASS: foreign or missing PID is never ended'

# Which processes count: a broker image of the store (any version), the service's own process with its start time – nothing else.
$script:calls = @()
$root = Proc 4242 4 $brokerImage $t0
$script:table = @(
  (Proc 4242 4 $brokerImage $t0.AddHours(1)),            # the PID was reused by another start of the same image: is found by path
  (Proc 100 4 'C:\Windows\System32\svchost.exe'),
  (Proc 101 4 ($store + '\' + ('C' * 64) + '\AutarkDesktopBroker.exe.old')),
  (Proc 102 4 ($store + '\' + ('C' * 63) + '\AutarkDesktopBroker.exe')),
  (Proc 103 4 ('C:\Program Files\AutarkDesktopBroker2\' + ('C' * 64) + '\AutarkDesktopBroker.exe')),
  (Proc 104 4 $null),
  (Proc 105 4 $newImage)
)
Expect ((Get-BrokerProcesses $null).ProcessId -join ',') '4242,105' 'by path: both store images, nothing foreign'
$script:table = @((Proc 4242 4 'C:\Windows\System32\svchost.exe' $t0.AddHours(1)), (Proc 4242 4 'C:\Windows\System32\svchost.exe' $t0))
Expect ((Get-BrokerProcesses $root).ProcessId -join ',') '4242' 'the service process with its own start time is found'
$script:table = @(Proc 4242 4 'C:\Windows\System32\svchost.exe' $t0.AddHours(1))
Expect (@(Get-BrokerProcesses $root).Count) 0 'a PID reused later by another program is not the service'
Write-Output 'PASS: only broker images and the service process itself count'

# Service-Info (hosted run 4): WMI says Access denied – the answer comes from HKLM and the one service, never an exception.
function Get-ItemProperty { [CmdletBinding()] param($LiteralPath) $script:calls += 'registry'
  if ($script:noKey) { return $null }
  [pscustomobject]@{ ImagePath = "`"$brokerImage`" service S-1-5-21-1-2-3-1001"; ObjectName = 'LocalSystem' } }
$script:wmiDenied = $true; $script:calls = @(); $script:noKey = $false; $script:states = @('Running'); $script:at = 0
$info = Service-Info
Expect $info.PathName "`"$brokerImage`" service S-1-5-21-1-2-3-1001" 'WMI denied: image from HKLM'
Expect $info.StartName 'LocalSystem' 'WMI denied: account from HKLM'
Expect $info.State 'Running' 'WMI denied: state from the service itself'
Expect ((Image-Parts $info)[1]) 'S-1-5-21-1-2-3-1001' 'WMI denied: the owner is readable'
$script:noKey = $true
if ($null -ne (Service-Info)) { throw 'WMI denied and no service key: no service' }
$script:wmiDenied = $false
Write-Output 'PASS: -Check state without WMI'
