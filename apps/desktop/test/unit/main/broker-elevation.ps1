# Owns: isolated tests of install.ps1's New-ElevationStart. Never: elevates, shows a UAC prompt, runs the installer or
# touches SCM/files outside its own temp folder.
$ErrorActionPreference = 'Stop'
$tokens = $null; $errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $PWD 'resources/broker/install.ps1'), [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
$fn = $ast.Find({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'New-ElevationStart' }, $false)
if (-not $fn) { throw 'New-ElevationStart is missing' }
Invoke-Expression $fn.Extent.Text
function Expect($Actual, $Wanted, [string]$What) { if ($Actual -cne $Wanted) { throw "$What`: expected <$Wanted>, got <$Actual>" } }

$app = 'C:\Users\Jane Doe\AppData\Local\Programs\Autark\Autark.exe'
$installer = 'C:\Users\Jane Doe\AppData\Local\Programs\Autark\resources\app.asar.unpacked\resources\broker\install.ps1'
$sid = 'S-1-5-21-1-2-3-1001'

$own = New-ElevationStart $installer $sid $app -PromptApp $app -OwnerWindow 197622
Expect $own.FileName $app 'program Windows names'
Expect $own.Arguments "--broker-elevated --user-sid=$sid" 'arguments: the SID only, no path'
Expect $own.Verb 'runas' 'verb'
Expect $own.UseShellExecute $true 'shell execute'
Expect "$($own.WindowStyle)" 'Normal' 'not hidden'
Expect $own.ErrorDialog $true 'owner needs ErrorDialog'
Expect $own.ErrorDialogParentHandle.ToInt64() ([long]197622) 'owner window'
$bare = New-ElevationStart $installer $sid $app -PromptApp $app -OwnerWindow 0
Expect $bare.ErrorDialog $false 'no owner window, no ErrorDialog'
Write-Output 'PASS: Autark prompt'

# The installer's legacy move and an uninstall keep PowerShell: -PromptApp is the app's own setup only.
$plain = New-ElevationStart $installer $sid $app
Expect $plain.FileName 'powershell.exe' 'program'
Expect $plain.Arguments "-NoProfile -ExecutionPolicy Bypass -File `"$installer`" -Elevated -UserSid $sid -AppExe `"$app`"" 'arguments'
Expect $plain.Verb 'runas' 'verb'
Expect "$($plain.WindowStyle)" 'Hidden' 'hidden'
Expect $plain.ErrorDialog $false 'no owner'
$remove = New-ElevationStart $installer $sid $null -Uninstall -PromptApp $app
Expect $remove.FileName 'powershell.exe' 'uninstall program'
Expect $remove.Arguments "-NoProfile -ExecutionPolicy Bypass -File `"$installer`" -Elevated -UserSid $sid -Uninstall" 'uninstall arguments'

# The PowerShell route's quoting, started for real without elevation against a stub: spaces stay inside their values.
$dir = Join-Path ([IO.Path]::GetTempPath()) ('autark broker quoting ' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $dir
try {
  $stub = Join-Path $dir 'install stub.ps1'
  Set-Content -LiteralPath $stub -Value @(
    'param([switch]$Elevated, [string]$UserSid, [string]$AppExe, [switch]$Uninstall)',
    'Set-Content -LiteralPath (Join-Path $PSScriptRoot "ran.txt") -Value "$Elevated|$UserSid|$AppExe|$Uninstall"'
  )
  $start = New-ElevationStart $stub $sid $app
  $start.FileName = (Get-Process -Id $PID).Path
  $start.Verb = ''
  $start.UseShellExecute = $false
  $start.CreateNoWindow = $true
  $process = [Diagnostics.Process]::Start($start)
  if (-not $process.WaitForExit(60000)) { $process.Kill(); throw 'stub did not end' }
  Expect ((Get-Content -LiteralPath (Join-Path $dir 'ran.txt') -Raw).Trim()) "True|$sid|$app|False" 'values at the script'
} finally {
  foreach ($file in @('ran.txt', 'install stub.ps1')) { Remove-Item -LiteralPath (Join-Path $dir $file) -Force -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $dir -Force -ErrorAction SilentlyContinue
}
Write-Output 'PASS: PowerShell route'
