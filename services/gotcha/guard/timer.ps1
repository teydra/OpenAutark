# The timer of the brake of stage 1 on Windows: every 5 minutes, and at once after somebody is signed in. No window.
#   pwsh -File guard/timer.ps1 -Name gotcha -State <folder>          makes it, or renews it
#   pwsh -File guard/timer.ps1 -Name gotcha -State <folder> -Off     takes it away
#   -Wrangler <path in Ubuntu>, -NodeHome <folder in Ubuntu>         where they are, if they are not on the PATH there (jobs/pc.sh)
#   -More '--pretend-calls 30000'                                    for trying it out, test names only
param([Parameter(Mandatory)][string]$Name, [Parameter(Mandatory)][string]$State, [string]$Distro = 'Ubuntu-24.04',
  [string]$Python = "$env:LOCALAPPDATA\Programs\Python\Python312\pythonw.exe", [int]$Minutes = 5, [string]$Wrangler = '', [string]$NodeHome = '', [string]$More = '', [switch]$Off)
$ErrorActionPreference = 'Stop'
if ($Name -notmatch '^gotcha(-test(-[a-z0-9]{1,20})?)?$') { throw "unknown name $Name" }
if ($More -and $Name -eq 'gotcha') { throw '-More is only for test names' }
$task = "GOTCHA brake ($Name)"
if ($Off) { Unregister-ScheduledTask -TaskName $task -Confirm:$false; "gone: $task"; return }
if (-not (Test-Path $Python)) { throw "no pythonw at $Python" }
if ("$Wrangler$NodeHome" -match '[\s"'']') { throw 'no blanks or quotes in -Wrangler and -NodeHome' }
$places = @(if ($Wrangler) { "WRANGLER=$Wrangler" }; if ($NodeHome) { "NODE_HOME=$NodeHome" }) -join ' '

$linux = { param($p) $full = [IO.Path]::GetFullPath($p); '/mnt/' + $full.Substring(0, 1).ToLower() + $full.Substring(2).Replace('\', '/') }
$start = & $linux "$PSScriptRoot\..\jobs\pc.sh"
New-Item -ItemType Directory -Force $State | Out-Null
# A run may take almost the 5 minutes, because near a limit it looks again and again. The three limits end it before the next one:
# 285 seconds here, 290 in timer.py, 5 minutes for the task.
$arguments = "-I `"$PSScriptRoot\timer.py`" --state `"$([IO.Path]::GetFullPath($State))`" --minutes $Minutes -- " +
  "`"$env:SystemRoot\System32\wsl.exe`" -d $Distro -e env $places timeout -k 3 285 bash `"$start`" guard/by-login.mjs --name $Name $More"
$action = New-ScheduledTaskAction -Execute $Python -Argument $arguments.Trim()
$triggers = @(
  (New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $Minutes)),
  (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME)
)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
$who = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $task -Action $action -Trigger $triggers -Settings $settings -Principal $who -Force | Out-Null
"stands: $task, every $Minutes minutes, traces in $State"
