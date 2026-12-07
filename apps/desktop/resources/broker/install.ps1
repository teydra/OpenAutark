# Owns: elevated broker installation/migration into an admin-controlled, hash-addressed directory.
# Never: runs a user-writable service image, rotates an existing key, or rolls back to an unsafe image.
# -PromptApp (the app's own setup, main/broker-setup.ts): the signed Autark.exe Windows' prompt names instead of
# Windows PowerShell; -OwnerWindow: the window in front the prompt is raised over.
# 03.12.2026 (0.3.29): exit codes besides 0/1 tell the app (main/broker-setup.ts) one fixed reason and nothing else:
# 2/3 -Check (missing / older broker running), 4 the broker would not stop, 5 the broker serves another Windows user of
# this PC (-Check and the app's setup ask nothing then), 6 a protected path was refused (owner, writable, reparse
# point), 7 the service did not start, 8 its configuration failed, 1223 the Windows prompt got no Yes.
param([switch]$Uninstall, [switch]$Check, [string]$AppExe, [string]$UserSid, [switch]$Elevated, [string]$PromptApp, [long]$OwnerWindow)
$ErrorActionPreference = 'Stop'
$name = 'AutarkDesktopBroker'
$store = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) $name
$dataDir = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) $name
$trusted = @('S-1-5-18', 'S-1-5-32-544', 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')

function Assert-TrustedPath([string]$Path, [switch]$Ancestor) {
  $item = Get-Item -LiteralPath $Path -Force
  $leaf = -not $Ancestor
  # A refusal is a SecurityException: the catch at the end tells it apart as exit 6.
  while ($item) {
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw [Security.SecurityException]::new("Reparse point: $($item.FullName)") }
    $acl = Get-Acl -LiteralPath $item.FullName
    if ($trusted -notcontains $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value) { throw [Security.SecurityException]::new("Untrusted owner: $($item.FullName)") }
    # Ancestors: no replacement of children. Leaf: no writes. Inherit-only ACEs do not apply here.
    $mask = if ($leaf) { 0xD0156 } else { 0xD0040 }
    foreach ($ace in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
      if ($ace.AccessControlType -eq 'Allow' -and -not ($ace.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) -and
          $trusted -notcontains $ace.IdentityReference.Value -and ([int]$ace.FileSystemRights -band $mask)) {
        throw [Security.SecurityException]::new("Writable path: $($item.FullName)")
      }
    }
    $leaf = $false
    $item = if ($item.PSIsContainer) { $item.Parent } else { $item.Directory }
  }
}
function New-ProtectedDirectory([string]$Path, [switch]$PublicRead) {
  if (Test-Path -LiteralPath $Path) { Assert-TrustedPath $Path; return }
  Assert-TrustedPath (Split-Path -Parent $Path) -Ancestor
  $acl = New-Object Security.AccessControl.DirectorySecurity
  $acl.SetOwner((New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')))
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($sid in @('S-1-5-18', 'S-1-5-32-544')) {
    $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier($sid)), 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')))
  }
  if ($PublicRead) {
    $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier('S-1-5-32-545')), 'ReadAndExecute', 'ContainerInherit,ObjectInherit', 'None', 'Allow')))
  }
  [IO.Directory]::CreateDirectory($Path, $acl) | Out-Null
  Assert-TrustedPath $Path
}
function Service-Info {
  # 05.12.2026 (hosted run 4): WMI answered "Access denied" to a user whose token may not list services (a batch logon), and
  # -Check ended with exit 1, a state the app has no word for. The same facts come from HKLM and a query of this one service.
  $failed = $false
  try { $info = Get-CimInstance Win32_Service -Filter "Name='$name'" } catch { $failed = $true }
  # WMI can redact configuration with a read-only service DACL. Read the same SCM
  # configuration from HKLM instead of granting the user service-control rights.
  if ($failed -or ($info -and (-not $info.PathName -or -not $info.StartName))) {
    $config = Get-ItemProperty -LiteralPath "HKLM:\SYSTEM\CurrentControlSet\Services\$name" -ErrorAction SilentlyContinue
    if (-not $config) { if ($failed) { return $null }; throw 'Broker configuration is unreadable.' } # no key: no service
    if (-not $config.ImagePath -or -not $config.ObjectName) { throw 'Broker configuration is unreadable.' }
    $state = if ($failed) { "$((Get-Service $name -ErrorAction SilentlyContinue).Status)" } else { $info.State }
    return [pscustomobject]@{ PathName=$config.ImagePath; StartName=$config.ObjectName; State=$state }
  }
  return $info
}
function Set-AdminOwner([string]$Path) {
  $acl = Get-Acl -LiteralPath $Path
  $acl.SetOwner((New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')))
  Set-Acl -LiteralPath $Path -AclObject $acl
}
function Image-Parts($Service) {
  if ($Service -and $Service.PathName -match '^"([^"]+)" service (S-1-[0-9-]+)$') { return @($Matches[1], $Matches[2]) }
  if ($Service) { throw 'Unrecognized broker command; inspect it before migration.' }
}
function Assert-ProtectedImage([string]$Image) {
  if ($Image -notmatch ('^' + [regex]::Escape($store) + '\\[A-Fa-f0-9]{64}\\AutarkDesktopBroker\.exe$')) { throw 'Service image outside protected store.' }
  Assert-TrustedPath $Image
  if ((Get-FileHash -LiteralPath $Image -Algorithm SHA256).Hash -ne (Split-Path (Split-Path $Image) -Leaf)) { throw 'Stored broker hash mismatch.' }
}
# 03.12.2026 (0.3.29): the Windows user the broker serves – the SID in its command, read from HKLM, which every user may
# read (the service's own DACL lets only that user query it). Nothing when there is no broker or the command is not ours.
function Broker-Owner {
  $config = Get-ItemProperty -LiteralPath "HKLM:\SYSTEM\CurrentControlSet\Services\$name" -ErrorAction SilentlyContinue
  if ($config -and "$($config.ImagePath)" -match '^"[^"]+" service (S-1-[0-9-]+)$') { return $Matches[1] }
}
# 03.12.2026 (0.3.29): an update left the previous version's folder in the store (0.3.27 → 0.3.28). Once the service runs
# the new image the old folder goes, but only <store>\<64 hex> that the old service ran (checked by Assert-ProtectedImage
# before the stop), never the new one, and only while it holds nothing but the broker image: that file, then the empty
# folder – never recursive. Anything else stays (the app logs old_version_kept). $true: removed.
function Remove-OldVersion([string]$OldImage, [string]$NewDir) {
  $dir = Split-Path -Parent $OldImage
  if ($dir -notmatch ('^' + [regex]::Escape($store) + '\\[A-Fa-f0-9]{64}$') -or $dir -ieq $NewDir -or (Split-Path -Leaf $OldImage) -ne "$name.exe") { return $false }
  try {
    if ((Get-Item -LiteralPath $dir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { return $false }
    $entries = @(Get-ChildItem -LiteralPath $dir -Force)
    if ($entries.Count -ne 1 -or $entries[0].Name -ne "$name.exe" -or $entries[0].PSIsContainer -or
        ($entries[0].Attributes -band [IO.FileAttributes]::ReparsePoint)) { return $false }
    [IO.File]::Delete($entries[0].FullName)
    [IO.Directory]::Delete($dir, $false) # not recursive: a folder that is not empty stays
    return $true
  } catch { return $false }
}
function Change-Image([string]$Command) {
  $result = Invoke-CimMethod -InputObject (Service-Info) -MethodName Change -Arguments @{ PathName = $Command; StartName = 'LocalSystem'; StartMode = 'Automatic' }
  if ($result.ReturnValue -ne 0) { throw "Service Change failed ($($result.ReturnValue))" }
}
function Wait-Stopped([int]$Seconds) {
  for ($i = 0; $i -le $Seconds * 4; $i++) {
    $service = Get-Service $name -ErrorAction SilentlyContinue
    if (-not $service -or $service.Status -eq 'Stopped') { return $true }
    Start-Sleep -Milliseconds 250
  }
  return $false
}
# D3CB074E (02.12.2026): Stop-Service blocked without limit, and a broker left in STOP_PENDING hung the setup. Now: a stop
# request that does not wait, 20 s, then only the process this service runs – its PID from SCM, its path the service's own
# image – is ended (recovery restarts off meanwhile), 10 s more. Else STOP_STUCK_EXIT with one line: name, state, PID.
# Never ends PID 0 or a process at another path.
# 05.12.2026 (hosted run 5, D3CB074E): ending the service's PID left the worker it had started – the same image, as SYSTEM, in
# the console session – running, and the uninstall still said "Service removed". Now every process that runs a broker image
# from the store goes with it (the service's own process, a worker, a sign-in or waker run; one that restarts is ended
# again), and Stop-Broker returns only when none is left: else STOP_STUCK_EXIT, a restart of Windows ends it. Found by image
# path, not by parent: the helper the waker starts for the person (and the app it wakes) is no broker process and stays.
$stopStuck = $false
$recovery = @('reset=', '86400', 'actions=', 'restart/5000/restart/5000/restart/30000')
# The processes of the broker: any that runs <store>\<64 hex>\AutarkDesktopBroker.exe, and $Root – the service's own
# process, found by its PID and trusted only with the start time it had when it was identified (a reused PID has another).
function Get-BrokerProcesses($Root) {
  $pattern = '^' + [regex]::Escape($store) + '\\[A-Fa-f0-9]{64}\\' + [regex]::Escape("$name.exe") + '$'
  @(Get-CimInstance Win32_Process | Where-Object {
    $_.ProcessId -ne $PID -and ($_.ExecutablePath -match $pattern -or ($Root -and $_.ProcessId -eq $Root.ProcessId -and $_.CreationDate -eq $Root.CreationDate))
  })
}
# Ends them until none is left or $Seconds x 4 rounds are over (250 ms plus one process query each: about 17 s for 10);
# answers those still running.
function Stop-BrokerProcesses($Root, [int]$Seconds) {
  for ($i = 0; ; $i++) {
    $left = @(Get-BrokerProcesses $Root)
    if (-not $left.Count -or $i -ge $Seconds * 4) { return $left }
    foreach ($process in $left) { Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Milliseconds 250
  }
}
function Stop-Broker {
  $service = Get-Service $name -ErrorAction SilentlyContinue
  if ($service -and $service.Status -ne 'Stopped') {
    & sc.exe stop $name | Out-Null # 1061 for a stop already pending; the state below decides
    if (-not (Wait-Stopped 20)) {
      $info = Get-CimInstance Win32_Service -Filter "Name='$name'"
      $procId = [int]$info.ProcessId
      $image = $null; try { $image = (Image-Parts (Service-Info))[0] } catch { }
      $process = if ($procId) { Get-CimInstance Win32_Process -Filter "ProcessId=$procId" }
      $own = $procId -and $image -and $process.ExecutablePath -and $process.ExecutablePath -ieq $image
      $left = @()
      if ($own) {
        & sc.exe failure $name reset= 0 actions= none/0 | Out-Null
        try {
          $left = @(Stop-BrokerProcesses $process 10)
          $stopped = Wait-Stopped 10
        } finally {
          & sc.exe failure $name @recovery | Out-Null # restarts after a crash come back either way, also when a query above throws
        }
        if ($stopped -and -not $left.Count) { return }
      }
      $script:stopStuck = $true
      $why = if ($own) { 'its process was ended' + $(if ($left.Count) { ", but still running: PID $($left.ProcessId -join ', ')" }) } elseif ($procId) { 'that process is not the broker image and was not ended' } else { 'no process to end' }
      throw "Broker service $name did not stop: state $($info.State), PID $procId; $why."
    }
  }
  # Stopped, or never there: a worker the service left behind must not run on either.
  $left = @(Stop-BrokerProcesses $null 10)
  if ($left.Count) {
    $script:stopStuck = $true
    throw "Broker service $name is stopped, but broker processes still run: PID $($left.ProcessId -join ', ')."
  }
}
# The start Windows asks the person about. With -PromptApp the prompt names that program: Autark.exe, started elevated,
# runs this script itself (main/broker-elevated.ts) and takes only the user's SID from its command line. An uninstall
# stays with PowerShell. Without a window as owner Windows may leave the prompt minimized in the taskbar.
function New-ElevationStart([string]$ScriptPath, [string]$Sid, [string]$AppExe, [switch]$Uninstall, [string]$PromptApp, [long]$OwnerWindow) {
  if ($PromptApp -and -not $Uninstall) {
    $elevate = New-Object Diagnostics.ProcessStartInfo $PromptApp
    $elevate.Arguments = "--broker-elevated --user-sid=$Sid"
  } else {
    $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$ScriptPath`"", '-Elevated', '-UserSid', $Sid)
    if ($AppExe) { $arguments += @('-AppExe', "`"$AppExe`"") }
    if ($Uninstall) { $arguments += '-Uninstall' }
    $elevate = New-Object Diagnostics.ProcessStartInfo 'powershell.exe'
    $elevate.Arguments = $arguments -join ' '
    $elevate.WindowStyle = 'Hidden'
  }
  $elevate.Verb = 'runas'
  $elevate.UseShellExecute = $true
  # ShellExecuteEx gets an owner window only together with ErrorDialog.
  if ($OwnerWindow) { $elevate.ErrorDialog = $true; $elevate.ErrorDialogParentHandle = [IntPtr]$OwnerWindow }
  return $elevate
}

$old = $null; $oldParts = $null; $rollback = $false; $changed = $false; $created = $false; $stage = 0
try {
  # 03.12.2026 (0.3.29, Mika's sandbox): a second Windows user's app found A's broker "not set up" and asked again; its
  # setup would have refreshed A's broker. The app's own routes (-Check, -PromptApp) now stop at once with exit 5: the
  # broker stays with the user who set it up, and this user is never asked. The installer's routes keep the old SID.
  if (($Check -or $PromptApp) -and -not $Uninstall) {
    $owner = Broker-Owner
    if ($owner -and $owner -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) { exit 5 }
  }
  $old = Service-Info
  $oldParts = Image-Parts $old
  if ($oldParts) { $UserSid = $oldParts[1] } # Preserve pipe identity across over-the-shoulder UAC.
  if (-not $UserSid) { $UserSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value }
  $null = New-Object Security.Principal.SecurityIdentifier($UserSid)
  $source = Join-Path $PSScriptRoot "$name.exe"
  if (-not $Uninstall) {
    $hash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
    $versionDir = Join-Path $store $hash
    $exe = Join-Path $versionDir "$name.exe"
    $command = "`"$exe`" service $UserSid"
  }
  if (-not $Uninstall -and $old -and $old.PathName -eq $command -and $old.StartName -eq 'LocalSystem' -and $old.State -eq 'Running') {
    try {
      Assert-ProtectedImage $exe
      Assert-TrustedPath $dataDir
      Assert-TrustedPath (Join-Path $dataDir 'broker.key')
      exit 0
    } catch { if ($Check) { throw } }
  }
  # -Check: 2 – missing or not current; 3 – an older broker is installed and running (it serves until it is updated; the
  # app then offers "Update", main/broker-setup.ts CHECK_OLDER_EXIT, 02.12.2026).
  if ($Check) { if ($oldParts -and $old.State -eq 'Running') { exit 3 }; exit 2 }
  $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $admin) {
    if ($Elevated) { throw 'The elevated setup runs without administrator rights.' } # never asks a second time
    $elevate = New-ElevationStart $PSCommandPath $UserSid $AppExe -Uninstall:$Uninstall -PromptApp $PromptApp -OwnerWindow $OwnerWindow
    # Process.Start, not Start-Process: Start-Process drops the Win32 error code that tells a No at the Windows prompt apart.
    try { $process = [Diagnostics.Process]::Start($elevate) }
    catch {
      # The person answered the Windows prompt with No: ERROR_CANCELLED (1223) is the exit code main/broker-setup.ts reads.
      $cause = $_.Exception
      while ($cause -and -not ($cause -is [ComponentModel.Win32Exception])) { $cause = $cause.InnerException }
      if ($cause -and $cause.NativeErrorCode -eq 1223) { exit 1223 }
      throw
    }
    # The prompt got its Yes: main/broker-setup.ts ends this script only while the prompt is still unanswered.
    [Console]::Out.WriteLine('AUTARK-ELEVATED'); [Console]::Out.Flush()
    $process.WaitForExit()
    exit $process.ExitCode
  }
  $mutex = New-Object Threading.Mutex($false, 'Global\AutarkDesktopBroker.Install')
  if (-not $mutex.WaitOne(0)) { throw 'Another broker setup is running.' }
  try {
    if ($Uninstall) {
      if (Test-Path -LiteralPath $store) { Assert-TrustedPath $store }
      if (Test-Path -LiteralPath $dataDir) { Assert-TrustedPath $dataDir }
      Stop-Broker
      if ($old) { & sc.exe delete $name | Out-Null; if ($LASTEXITCODE) { throw 'Service delete failed.' } }
      # Retain protected data/versions for explicit admin cleanup, not recursive traversal of unknown children.
      Remove-NetFirewallRule -DisplayName 'Autark' -ErrorAction SilentlyContinue
      Write-Output "Service removed. Protected data and versions retained at $dataDir and $store."
    } else {
      New-ProtectedDirectory $store -PublicRead
      New-ProtectedDirectory $versionDir -PublicRead
      if (-not (Test-Path -LiteralPath $exe)) {
        $inputFile = [IO.File]::OpenRead($source)
        try {
          $outputFile = New-Object IO.FileStream($exe, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
          try { $inputFile.CopyTo($outputFile) } finally { $outputFile.Dispose() }
        } finally { $inputFile.Dispose() }
        Set-AdminOwner $exe
      }
      Assert-ProtectedImage $exe
      New-ProtectedDirectory $dataDir
      $keyPath = Join-Path $dataDir 'broker.key'
      if (Test-Path -LiteralPath $keyPath) { Assert-TrustedPath $keyPath }
      elseif ($old) { throw 'Existing service has no key; explicit recovery required.' }
      else {
        $key = New-Object byte[] 32
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($key); [IO.File]::WriteAllText($keyPath, [Convert]::ToBase64String($key)) }
        finally { [Array]::Clear($key, 0, $key.Length); $rng.Dispose() }
        Set-AdminOwner $keyPath
      }
      # Replace complete directory DACL; existing key bytes are unchanged.
      $acl = Get-Acl -LiteralPath $dataDir
      foreach ($ace in @($acl.Access)) { $null = $acl.RemoveAccessRuleSpecific($ace) }
      foreach ($sid in @('S-1-5-18', 'S-1-5-32-544', $UserSid)) {
        $rights = if ($sid -eq $UserSid) { 'ReadAndExecute' } else { 'FullControl' }
        $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier($sid)), $rights, 'ContainerInherit,ObjectInherit', 'None', 'Allow')))
      }
      Set-Acl -LiteralPath $dataDir -AclObject $acl
      Assert-TrustedPath $keyPath
      if ($oldParts) { try { Assert-ProtectedImage $oldParts[0]; $rollback = $true } catch { $rollback = $false } }
      Stop-Broker
      $changed = $true
      $stage = 8 # configuration
      if ($old) { Change-Image $command }
      else { New-Service -Name $name -BinaryPathName $command -StartupType Automatic -DisplayName 'Autark Desktop Broker' | Out-Null; $created = $true }
      & sc.exe sdset $name "D:(A;;GA;;;SY)(A;;GA;;;BA)(A;;CCLCRC;;;$UserSid)" | Out-Null
      if ($LASTEXITCODE) { throw 'Service ACL failed.' }
      & sc.exe failure $name @recovery | Out-Null
      if ($LASTEXITCODE) { throw 'Service recovery configuration failed.' }
      $stage = 7 # start
      Start-Service $name
      (Get-Service $name).WaitForStatus('Running', [TimeSpan]::FromSeconds(15))
      $stage = 0
      if ($rollback -and $oldParts[0] -ne $exe) { $null = Remove-OldVersion $oldParts[0] $versionDir }
      if ($AppExe) {
        try {
          Remove-NetFirewallRule -DisplayName 'Autark' -ErrorAction SilentlyContinue
          New-NetFirewallRule -DisplayName 'Autark' -Direction Inbound -Program $AppExe -Action Allow -Profile Any | Out-Null
        } catch { Write-Warning "Firewall rule not set: $($_.Exception.Message)" }
      }
      Write-Output "Broker installed: $exe (user $UserSid)."
    }
  } finally { $mutex.ReleaseMutex(); $mutex.Dispose() }
} catch {
  $failure = $_.Exception
  Write-Output "FAILED: $($failure.Message)"
  if ($changed) {
    try {
      Stop-Broker
      if ($rollback) { Change-Image $old.PathName; if ($old.State -eq 'Running') { Start-Service $name } }
      elseif ($created) { & sc.exe delete $name | Out-Null }
      else { Set-Service $name -StartupType Disabled }
    } catch { Write-Output "Recovery requires administrator: $($_.Exception.Message)" }
  }
  # 4 (STOP_STUCK_EXIT, main/broker-setup.ts): the running broker would not stop; a Windows restart ends it.
  if ($stopStuck) { exit 4 }
  if ($failure -is [Security.SecurityException]) { exit 6 }
  if ($stage) { exit $stage }
  exit 1
}
exit 0
