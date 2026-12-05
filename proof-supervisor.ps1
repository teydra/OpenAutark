<#
  Beaufsichtigt einen Prozess samt aller Kindprozesse (Windows-Job-Objekt), gibt Zeitmarken sofort aus und bricht an einer festen Frist ab.
  Run 3 fuer #176 (Noah, 05.12.2026). Aus run-offline-proof.ps1 per Dot-Source geladen; auch lokal mit einem harmlosen Stellvertreter-Prozess pruefbar.
  Ins Joblog gelangen nur: eigene MARK-/INFO-/Ergebniszeilen dieses Skripts und Treiberzeilen fester Formen (siehe $script:ProofLine). Alles andere,
  was der Prozess ausgibt, bleibt in zwei Dateien auf dem Runner und wird weder gelesen noch hochgeladen.
#>

if (-not ('ProofJob' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ProofJob {
  [StructLayout(LayoutKind.Sequential)] struct BASIC { public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags; public UIntPtr MinimumWorkingSetSize; public UIntPtr MaximumWorkingSetSize; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass; }
  [StructLayout(LayoutKind.Sequential)] struct IOC { public ulong R, W, O, RT, WT, OT; }
  [StructLayout(LayoutKind.Sequential)] struct EXT { public BASIC Basic; public IOC Io; public UIntPtr ProcessMemoryLimit; public UIntPtr JobMemoryLimit; public UIntPtr PeakProcessMemoryUsed; public UIntPtr PeakJobMemoryUsed; }
  [StructLayout(LayoutKind.Sequential)] struct ACCT { public long TotalUserTime; public long TotalKernelTime; public long ThisPeriodTotalUserTime; public long ThisPeriodTotalKernelTime; public uint TotalPageFaultCount; public uint TotalProcesses; public uint ActiveProcesses; public uint TotalTerminatedProcesses; }
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObjectW(IntPtr attrs, string name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int cls, ref EXT info, int len);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool QueryInformationJobObject(IntPtr job, int cls, out ACCT info, int len, IntPtr ret);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr proc);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateJobObject(IntPtr job, uint code);
  // A job that kills every member when its last handle closes (also if this script dies), so no child can outlive the step.
  public static IntPtr Create() {
    IntPtr j = CreateJobObjectW(IntPtr.Zero, null);
    if (j == IntPtr.Zero) return IntPtr.Zero;
    EXT e = new EXT();
    e.Basic.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if (!SetInformationJobObject(j, 9, ref e, Marshal.SizeOf(typeof(EXT)))) return IntPtr.Zero;
    return j;
  }
  public static bool Assign(IntPtr j, IntPtr p) { return AssignProcessToJobObject(j, p); }
  public static int[] Counts(IntPtr j) { ACCT a; if (!QueryInformationJobObject(j, 1, out a, Marshal.SizeOf(typeof(ACCT)), IntPtr.Zero)) return new int[] { -1, -1 }; return new int[] { (int)a.ActiveProcesses, (int)a.TotalProcesses }; }
  public static bool Kill(IntPtr j) { return TerminateJobObject(j, 1); }
}
'@
}

function Get-Stamp { (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ') }
# One mark per call, written at once. $name: lowercase letters, digits, hyphen.
function Write-Mark([string]$Kind, [string]$Name, [string]$Extra = '') { [Console]::Out.WriteLine(('MARK {0} {1} t={2}{3}' -f $Kind, $Name, (Get-Stamp), $Extra)); [Console]::Out.Flush() }
function Write-Line([string]$Text) { [Console]::Out.WriteLine($Text); [Console]::Out.Flush() }

# The only driver lines that reach the job log: verdicts, phase marks, short INFO facts. Never content.
$script:ProofLine = [regex]'^(?:(?:PASS|FAIL) [a-z0-9][a-z0-9.-]{0,79}|OVERALL (?:PASS|FAIL)|MARK (?:begin|end|deadline|error) [a-z0-9][a-z0-9-]{0,39} t=\d{4}-\d\d-\d\dT[0-9:.]{8,14}Z(?: (?:limit|ms)=\d{1,7}s?)?|INFO [a-z0-9][a-z0-9 ._=-]{0,100})$'

function Read-NewLines([string]$Path, [ref]$Position, [ref]$Partial) {
  if (-not (Test-Path -LiteralPath $Path)) { return @() }
  $fs = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, ([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
  try {
    if ($fs.Length -le $Position.Value) { return @() }
    [void]$fs.Seek($Position.Value, [IO.SeekOrigin]::Begin)
    $buf = New-Object byte[] ($fs.Length - $Position.Value)
    $n = $fs.Read($buf, 0, $buf.Length)
    $Position.Value += $n
  } finally { $fs.Dispose() }
  $text = $Partial.Value + [Text.Encoding]::UTF8.GetString($buf, 0, $n)
  $parts = $text -split "`n"
  $Partial.Value = $parts[-1]
  if ($parts.Count -le 1) { return @() }
  return @($parts[0..($parts.Count - 2)] | ForEach-Object { $_.TrimEnd("`r") })
}

function Get-ProcCounts([hashtable]$Before) {
  $adb = @(Get-Process -Name adb -ErrorAction SilentlyContinue)
  $new = @($adb | Where-Object { -not $Before.ContainsKey($_.Id) })
  return [pscustomobject]@{ Adb = $adb.Count; AdbNew = $new.Count; NewIds = @($new | ForEach-Object { $_.Id }) }
}

<#
  Starts $Exe with $Arguments under a job object, redirects its output to files, prints new whitelisted lines at once and
  stops everything at $OverallSeconds. Returns Exited, TimedOut, ExitCode, SawPass, LastPhase, Orphans.
#>
function Invoke-BoundedProcess {
  param([string]$Exe, [string[]]$Arguments, [string]$Out, [string]$Err, [int]$OverallSeconds, [string]$Root, [hashtable]$AdbBefore)
  $result = [ordered]@{ Exited = $false; TimedOut = $false; ExitCode = $null; SawPass = $false; LastPhase = 'none'; Orphans = -1; JobTotal = -1; JobAssigned = $false }
  $job = [ProofJob]::Create()
  Write-Line ('INFO job-object ' + $(if ($job -ne [IntPtr]::Zero) { 'created' } else { 'missing' }))
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $quoted = ($Arguments | ForEach-Object { '"' + ($_ -replace '"', '\"') + '"' }) -join ' '
  Write-Mark 'begin' 'driver-process' " limit=$($OverallSeconds)s"
  $proc = Start-Process -FilePath $Exe -ArgumentList $quoted -RedirectStandardOutput $Out -RedirectStandardError $Err -PassThru -WindowStyle Hidden
  $handle = $proc.Handle # keeps ExitCode readable
  if ($job -ne [IntPtr]::Zero) { $result.JobAssigned = [ProofJob]::Assign($job, $handle) }
  Write-Line ('INFO job-assigned ' + $(if ($result.JobAssigned) { 'yes' } else { 'no' }))
  $pos = [ref][long]0; $partial = [ref]''
  $lastSample = -100.0; $lastInfo = ''
  $pump = {
    foreach ($line in (Read-NewLines $Out $pos $partial)) {
      if ($script:ProofLine.IsMatch($line)) {
        Write-Line $line
        if ($line -match '^MARK begin ([a-z0-9-]+) ') { $result.LastPhase = $Matches[1] }
        if ($line -ceq 'OVERALL PASS') { $result.SawPass = $true }
      }
    }
  }
  while (-not $proc.HasExited) {
    & $pump
    if (($sw.Elapsed.TotalSeconds - $lastSample) -ge 5) {
      $lastSample = $sw.Elapsed.TotalSeconds
      $c = Get-ProcCounts $AdbBefore
      $j = if ($job -ne [IntPtr]::Zero) { [ProofJob]::Counts($job) } else { @(-1, -1) }
      $info = "INFO procs adb=$($c.Adb) adb-new=$($c.AdbNew) job-active=$($j[0]) job-total=$($j[1])"
      if ($info -cne $lastInfo) { Write-Line ($info + ' at=' + [int]$sw.Elapsed.TotalSeconds + 's'); $lastInfo = $info }
    }
    if ($sw.Elapsed.TotalSeconds -ge $OverallSeconds) {
      $result.TimedOut = $true
      Write-Mark 'deadline' 'driver-process' " ms=$([int]$sw.Elapsed.TotalMilliseconds)"
      Write-Line ('INFO deadline-last-phase ' + $result.LastPhase)
      break
    }
    Start-Sleep -Milliseconds 400
  }
  Start-Sleep -Milliseconds 300
  & $pump
  $result.Exited = $proc.HasExited
  if ($result.Exited) { $result.ExitCode = $proc.ExitCode }
  # who is still alive from the driver's tree, before we end it
  if ($job -ne [IntPtr]::Zero) { $j = [ProofJob]::Counts($job); $result.Orphans = $j[0] - $(if ($result.Exited) { 0 } else { 1 }); $result.JobTotal = $j[1] }
  Write-Mark 'begin' 'tree-kill'
  if ($job -ne [IntPtr]::Zero -and $result.JobAssigned) { [void][ProofJob]::Kill($job) }
  if (-not $proc.HasExited) { & taskkill.exe /PID $proc.Id /T /F 2>&1 | Out-Null }
  # anything with the proof package's path or a new adb the job did not catch
  $strays = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
      if ($_.Name -eq 'adb') { return (-not $AdbBefore.ContainsKey($_.Id)) }
      if ($_.Name -eq 'Autark') { $p = $null; try { $p = $_.Path } catch { }; return ([bool]$p -and $p.StartsWith($Root, [StringComparison]::OrdinalIgnoreCase)) }
      return $false
    })
  foreach ($s in $strays) { try { Stop-Process -Id $s.Id -Force -ErrorAction Stop } catch { } }
  Write-Line "INFO strays-stopped $($strays.Count)"
  Start-Sleep -Milliseconds 500
  $after = Get-ProcCounts $AdbBefore
  $left = if ($job -ne [IntPtr]::Zero) { ([ProofJob]::Counts($job))[0] } else { -1 }
  Write-Mark 'end' 'tree-kill'
  Write-Line "INFO after-kill job-active=$left adb=$($after.Adb) adb-new=$($after.AdbNew)"
  $result.AfterAdbNew = $after.AdbNew
  return [pscustomobject]$result
}
