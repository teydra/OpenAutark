# Starts one program of a Windows PC by the name people know it by (28.12.2026; runtime/computer/moon-open.ts).
# One short-lived Windows PowerShell 5.1 process, not the shared helper: an installed desktop broker of an older version needs no
# update for it.
#   powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File windows-open.ps1 -Request <base64 JSON {"name":"..."}>
# The exact name of one of Windows' own programs starts at once (listing the Start menu takes one to several seconds, and a
# German PC calls Notepad "Editor"). Every other name is looked for in the Start menu, then among Windows' own programs in
# another spelling, then in the list of installed programs (App Paths).
# It writes one JSON line (ASCII) and exits: {"opened":true} or {"opened":false}; a failure is {"opened":false,"message":"..."}.
# With {"list":true} it starts nothing and writes the names it could start: {"names":"<base64 of a JSON list, UTF-8>"}.
# Never: runs a command line, a path or a file somebody names, passes arguments, or starts anything as administrator by itself.

param([string]$Request = '')

$ErrorActionPreference = 'Stop'

function Get-Plain([string]$text) {
  return [regex]::Replace($text.Normalize([Text.NormalizationForm]::FormKC).ToLowerInvariant(), '[^\p{L}\p{N}]+', ' ').Trim()
}

function Write-Answer([bool]$opened, [string]$message = '') {
  $safe = [regex]::Replace($message, '[^\x20-\x7e]|["\\]', ' ')
  $line = if ($opened) { '{"opened":true}' } elseif ($safe) { '{"opened":false,"message":"' + $safe + '"}' } else { '{"opened":false}' }
  [Console]::Out.WriteLine($line)
}

$windowsOwn = @{
  'notepad' = 'notepad.exe'; 'editor' = 'notepad.exe'; 'calculator' = 'calc.exe'; 'paint' = 'mspaint.exe'
  'explorer' = 'explorer.exe'; 'file explorer' = 'explorer.exe'; 'windows explorer' = 'explorer.exe'
  'task manager' = 'taskmgr.exe'; 'control panel' = 'control.exe'; 'wordpad' = 'write.exe'; 'character map' = 'charmap.exe'
}

# False: this name is none of them, or this version of Windows has the program elsewhere (Paint) or no more (WordPad).
function Start-WindowsOwn([string]$name) {
  if (-not $windowsOwn.ContainsKey($name)) { return $false }
  $file = Join-Path $env:SystemRoot $(if ($name -like '*explorer') { 'explorer.exe' } else { 'System32\' + $windowsOwn[$name] })
  if (-not (Test-Path -LiteralPath $file)) { return $false }
  Start-Process -FilePath $file
  return $true
}

try {
  $ask = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Request)) | ConvertFrom-Json
  if ($ask.list) {
    $own = @($windowsOwn.Keys | Where-Object { Test-Path -LiteralPath (Join-Path $env:SystemRoot $(if ($_ -like '*explorer') { 'explorer.exe' } else { 'System32\' + $windowsOwn[$_] })) })
    $names = @(@(Get-StartApps | Where-Object { $_.Name -and $_.AppID } | ForEach-Object { [string]$_.Name }) + $own)
    [Console]::Out.WriteLine('{"names":"' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $names -Compress))) + '"}')
    exit 0
  }
  $want = Get-Plain ([string]$ask.name)
  if (-not $want) { Write-Answer $false; exit 0 }
  # As it was written: "Notepad++" is another program.
  if (Start-WindowsOwn ([string]$ask.name).Trim()) { Write-Answer $true; exit 0 }

  $removes = '^(un|de)install|uninstall$|deinstallieren$'
  $apps = @(Get-StartApps | Where-Object { $_.Name -and $_.AppID } | ForEach-Object {
    $name = Get-Plain $_.Name
    $rank = if ($name -eq $want) { 0 } elseif ("$name ".StartsWith("$want ")) { 1 } elseif (" $name ".Contains(" $want ")) { 2 } `
      elseif ($name.Length -ge 3 -and " $want ".Contains(" $name ")) { 4 } else { 9 }
    # The shortest name is the program itself, the longer ones are its tools. The other way round the longest says the most.
    $order = if ($rank -eq 4) { -$name.Length } else { $name.Length }
    [pscustomobject]@{ Id = $_.AppID; Name = $name; Rank = $rank; Order = $order }
  } | Where-Object { $_.Rank -lt 9 -and ($_.Name -notmatch $removes -or $want -match $removes) } | Sort-Object Rank, Order)

  if ($apps.Count -gt 0 -and $apps[0].Rank -lt 4) {
    Start-Process -FilePath ('shell:AppsFolder\' + $apps[0].Id)
    Write-Answer $true
    exit 0
  }
  if (Start-WindowsOwn $want) { Write-Answer $true; exit 0 }
  $file = ($want -replace ' ', '') + '.exe'
  foreach ($hive in 'HKCU:', 'HKLM:') {
    $key = "$hive\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$file"
    if (Test-Path -LiteralPath $key) {
      $path = [Environment]::ExpandEnvironmentVariables([string](Get-Item -LiteralPath $key).GetValue('')).Trim('"')
      if ($path -and (Test-Path -LiteralPath $path)) {
        Start-Process -FilePath $path
        Write-Answer $true
        exit 0
      }
    }
  }
  if ($apps.Count -gt 0) {
    Start-Process -FilePath ('shell:AppsFolder\' + $apps[0].Id)
    Write-Answer $true
    exit 0
  }
  Write-Answer $false
} catch {
  Write-Answer $false $_.Exception.Message
}