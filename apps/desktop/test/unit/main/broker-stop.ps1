# Owns: isolated tests of install.ps1's Stop-Broker (D3CB074E: a broker stuck in STOP_PENDING). Never: stops, queries or
# ends a real service or process – every SCM, CIM and process command is a fake below that only records its call.
param([string]$Script = 'resources/broker/install.ps1')
$ErrorActionPreference = 'Stop'
$tokens = $null; $errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $PWD $Script), [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
foreach ($fn in $ast.FindAll({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] }, $false)) {
  if ($fn.Name -match '^(Stop-Broker|Wait-Stopped|Service-Info|Image-Parts)$') { Invoke-Expression $fn.Extent.Text }
}
function Expect($Actual, $Wanted, [string]$What) { if ($Actual -cne $Wanted) { throw "$What`: expected <$Wanted>, got <$Actual>" } }

$name = 'AutarkDesktopBroker'
$recovery = @('reset=', '86400', 'actions=', 'restart/5000/restart/5000/restart/30000')
$brokerImage = 'C:\Program Files\AutarkDesktopBroker\' + ('A' * 64) + '\AutarkDesktopBroker.exe'
# The fake SCM: $states is what each Get-Service answers in turn (the last one stays); a kill moves to $afterKill.
function Get-Service { $s = $script:states[[Math]::Min($script:at, $script:states.Count - 1)]; $script:at++
  # The old Stop-Broker's WaitForStatus: it returns once the fake SCM reaches Stopped, else it times out.
  if ($s) { $o = [pscustomobject]@{ Status = $s }; $o | Add-Member ScriptMethod WaitForStatus { param($w, $t)
    if ($script:states[-1] -ne 'Stopped') { throw 'Time out has expired and the operation has not been completed.' } } -PassThru } }
function Get-CimInstance { param($ClassName, $Filter)
  if ($ClassName -eq 'Win32_Process') { $script:calls += "process $Filter"; return [pscustomobject]@{ ExecutablePath = $script:procPath } }
  return [pscustomobject]@{ PathName = "`"$brokerImage`" service S-1-5-21-1-2-3-1001"; StartName = 'LocalSystem'; State = 'Stop Pending'; ProcessId = $script:procId } }
function sc.exe { $script:calls += "sc $args"; $global:LASTEXITCODE = 0 }
function Stop-Process { [CmdletBinding()] param($Id, [switch]$Force) $script:calls += "kill $Id"; $script:states = @($script:afterKill); $script:at = 0 }
function Start-Sleep { }
function Stop-Service { $script:calls += 'Stop-Service' } # the old, unbounded stop: a fake that never waits
foreach ($real in @('Start-Service', 'Set-Service', 'Remove-Service', 'New-Service', 'Invoke-CimMethod', 'taskkill')) {
  Set-Item "function:$real" ([scriptblock]::Create("throw 'test touched $real'"))
}
function Run([object[]]$States, [int]$ProcId, [string]$ProcPath, [string]$AfterKill = 'Stopped') {
  $script:states = $States; $script:at = 0;$script:procId = $ProcId; $script:procPath = $ProcPath; $script:afterKill = $AfterKill
  $script:calls = @(); $script:stopStuck = $false; $script:failure = $null
  try { Stop-Broker } catch { $script:failure = $_.Exception.Message }
}

# (a) Stuck in STOP_PENDING: after the limit only the broker's own process is ended, recovery restarts paused and back.
Run @('Running', 'StopPending') 4242 $brokerImage.ToUpperInvariant()
Expect $failure $null 'stuck: the script goes on'
Expect $stopStuck $false 'stuck: not reported stuck'
Expect ($calls -join '|') "sc stop $name|process ProcessId=4242|sc failure $name reset= 0 actions= none/0|kill 4242|sc failure $name $($recovery -join ' ')" 'stuck: calls'
Run @('Running', 'StopPending') 4242 $brokerImage 'StopPending'
if ($failure -notmatch "^Broker service $name did not stop: state Stop Pending, PID 4242; its process was ended\.$") { throw "kill without effect: $failure" }
Expect $stopStuck $true 'kill without effect: stuck exit'
Expect $calls[-1] "sc failure $name $($recovery -join ' ')" 'kill without effect: recovery restarts back'
Write-Output 'PASS: STOP_PENDING ends the broker process and goes on'

# (c) A normal stop: one stop request, no CIM, no kill.
Run @('Running', 'StopPending', 'Stopped') 4242 $brokerImage
Expect $failure $null 'normal stop: no failure'
Expect ($calls -join '|') "sc stop $name" 'normal stop: only the stop request'
Run @($null) 0 $null
Expect ($calls -join '|') '' 'no service: nothing'
Write-Output 'PASS: normal stop without kill'

# (b) The PID's path is another program, or there is no PID: nothing is ended, one diagnostic line and the stuck exit.
foreach ($case in @(@(4242, 'C:\Windows\System32\svchost.exe'), @(4242, ($brokerImage + '.old')), @(4242, $null), @(0, $brokerImage))) {
  Run @('Running', 'StopPending') $case[0] $case[1]
  if (@($calls | Where-Object { $_ -like 'kill*' -or $_ -like 'sc failure*' }).Count) { throw "foreign process touched: $($calls -join '|')" }
  Expect $stopStuck $true "foreign $($case[0]) $($case[1]): stuck exit"
  if ($failure -notmatch "^Broker service $name did not stop: state Stop Pending, PID $($case[0]); (that process is not the broker image and was not ended|no process to end)\.$") { throw "diagnostic: $failure" }
}
Write-Output 'PASS: foreign or missing PID is never ended'
