// 02.12.2026 (task_gvdwtm49): the Windows update helper's stop pass, run right before the installer (install-helper.ts).
// On 01.12.2026 the setup ended with exit code 2 twice: files of the install folder were held by processes that had
// started from it again (the wake helper, the broker's shell jobs, a sleeper Autark.exe on sleeper.mjs). This pass stops
// every process whose image lies under the install folder – chosen by the image's full path, never by a name – except the
// app's own executable (exact path), which the installer closes itself with a close request first; that executable on
// sleeper.mjs is a wake helper and goes too. Only an installed Electron app's folder (resources\app.asar beside the
// executable): a development or test run, whose executable is node.exe or electron.exe in a shared folder, stops nothing
// (the first test run of this step ended every node.exe of the PC). One log line per process.
// Tests hand in a process list (AUTARK_UPDATE_PROCESS_LIST, CSV: ProcessId, Name, ExecutablePath, CommandLine) and a kill
// file (AUTARK_UPDATE_KILLS) that gets the process ids instead; no test lists or ends a real process.
// Owns: the PowerShell text of the stop pass. Never: runs it (the cmd helper does), stops anything outside the install
// folder, reads a value other than through the environment (paths, no `%`).

export const WINDOWS_STOP = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  '$dir = [IO.Path]::GetFullPath($env:AUTARK_UPDATE_DIR).TrimEnd([char]92) + [char]92',
  "if (!(Test-Path -LiteralPath ($dir + 'resources' + [char]92 + 'app.asar'))) { exit 0 }",
  '$app = [IO.Path]::GetFullPath($env:AUTARK_UPDATE_EXE)',
  '$list = if ($env:AUTARK_UPDATE_PROCESS_LIST) { @(Import-Csv -LiteralPath $env:AUTARK_UPDATE_PROCESS_LIST) } else { @(Get-CimInstance Win32_Process) }',
  'foreach ($p in $list) {'
    + ' $image = [string]$p.ExecutablePath;'
    + ' if (!$image) { continue }; $image = [IO.Path]::GetFullPath($image);'
    + ' if (!$image.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase)) { continue };'
    + " if ([string]::Equals($image, $app, [StringComparison]::OrdinalIgnoreCase) -and [string]$p.CommandLine -notlike '*sleeper.mjs*') { continue };"
    + " $done = 'stopped'; try { if ($env:AUTARK_UPDATE_KILLS) { Add-Content -LiteralPath $env:AUTARK_UPDATE_KILLS -Encoding ASCII -Value $p.ProcessId } else { Stop-Process -Id ([int]$p.ProcessId) -Force -ErrorAction Stop } } catch { $done = 'could not stop' };"
    + " Add-Content -LiteralPath $env:AUTARK_UPDATE_LOG -Encoding ASCII -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $done + ' ' + $p.Name + ' (pid ' + $p.ProcessId + ') from the install folder')"
    + ' }',
].join('; ');
