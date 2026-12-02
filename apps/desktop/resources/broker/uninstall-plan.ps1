# Owns: the read-only answer whether an uninstall may remove the machine-wide desktop broker (assets/installer.nsh
# customUnInstall; 02.12.2026, task_yr9qwymd). Exit 10: remove it – it serves this Windows user, and no other user
# profile of this PC has Autark. Exit 11: it stays, with its firewall rule, and the one line printed says why.
# -Query: `sc query AutarkDesktopBroker`'s exit code; 5 (access denied: the service's DACL serves another user) and any
# other failure mean "present, but not mine". Before 0.3.28 the uninstaller quit on error 5 without a word and removed
# nothing (Mika's customer test 02.12.2026 with a second Windows account).
# Never: changes anything, asks Windows, or answers 10 while it is unclear (an unreadable profile, an unreadable service).
param([int]$Query = -1, [string]$UserSid, [string]$InstallDir, [string]$ProgramFiles = [Environment]::GetFolderPath('ProgramFiles'))
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # nsExec reads stderr too: no progress records in the one line
$keep = 'Autark is removed for you only; the desktop broker and its firewall rule stay, because'
$profiles = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList'
# Where an Autark of another user shows: its per-user program folder and its data (also with a program folder elsewhere).
$traces = @('AppData\Local\Programs\Autark', 'AppData\Roaming\Autark', 'AppData\Roaming\Autark Companies')
try {
  if (-not $UserSid) { $UserSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value }
  if ($Query -ne 0) { Write-Output "$keep they belong to another Windows user of this PC."; exit 11 }
  $image = (Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\AutarkDesktopBroker').ImagePath
  if ("$image" -notmatch ' service (S-1-[0-9-]+)$' -or $Matches[1] -ne $UserSid) {
    Write-Output "$keep they belong to another Windows user of this PC."; exit 11
  }
  $machine = Join-Path $ProgramFiles 'Autark'
  if ((Test-Path -LiteralPath (Join-Path $machine 'Autark.exe')) -and $machine.TrimEnd('\') -ne "$InstallDir".TrimEnd('\')) {
    Write-Output "$keep Autark is also installed for all users of this PC."; exit 11
  }
  foreach ($entry in @(Get-ChildItem -LiteralPath $profiles)) {
    $sid = $entry.PSChildName
    if ($sid -eq $UserSid -or $sid -notmatch '^S-1-5-21-') { continue } # this user, or a system account
    $folder = (Get-ItemProperty -LiteralPath "$profiles\$sid").ProfileImagePath
    if (-not $folder -or -not (Test-Path -LiteralPath $folder)) { continue } # a profile without a folder holds no Autark
    # Another user's profile is closed to a non-elevated uninstall: then nobody can tell, and the broker stays.
    try { $null = @(Get-ChildItem -LiteralPath $folder -Force -ErrorAction Stop) } catch {
      Write-Output "$keep another Windows user of this PC may still use them."; exit 11
    }
    foreach ($trace in $traces) {
      if (Test-Path -LiteralPath (Join-Path $folder $trace)) { Write-Output "$keep another Windows user of this PC has Autark."; exit 11 }
    }
  }
  exit 10
} catch {
  Write-Output "$keep it could not be checked whether another Windows user of this PC uses them."
  exit 11
}
