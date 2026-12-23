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
// WINDOWS_LEFT, after a setup that failed: it stops nothing and writes into the same log what still runs from the install
// folder or has a file of it loaded, and which program files are still open (23.12.2026 17:01: the log said only "exit
// code 2"). A command line can hold tokens and a path the user's name, so files stand there from the install folder on
// and of a command line only the first script's file name.
// Owns: the PowerShell text of the stop pass and of that list. Never: runs it (the cmd helper does), stops anything outside the install
// folder, reads a value other than through the environment (paths, no `%`).

const DIR = '$dir = [IO.Path]::GetFullPath($env:AUTARK_UPDATE_DIR).TrimEnd([char]92) + [char]92';
const LIST = '$list = if ($env:AUTARK_UPDATE_PROCESS_LIST) { @(Import-Csv -LiteralPath $env:AUTARK_UPDATE_PROCESS_LIST) } else { @(Get-CimInstance Win32_Process) }';

export const WINDOWS_STOP = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  DIR,
  "if (!(Test-Path -LiteralPath ($dir + 'resources' + [char]92 + 'app.asar'))) { exit 0 }",
  '$app = [IO.Path]::GetFullPath($env:AUTARK_UPDATE_EXE)',
  LIST,
  'foreach ($p in $list) {'
    + ' $image = [string]$p.ExecutablePath;'
    + ' if (!$image) { continue }; $image = [IO.Path]::GetFullPath($image);'
    + ' if (!$image.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase)) { continue };'
    + " if ([string]::Equals($image, $app, [StringComparison]::OrdinalIgnoreCase) -and [string]$p.CommandLine -notlike '*sleeper.mjs*') { continue };"
    + " $done = 'stopped'; try { if ($env:AUTARK_UPDATE_KILLS) { Add-Content -LiteralPath $env:AUTARK_UPDATE_KILLS -Encoding ASCII -Value $p.ProcessId } else { Stop-Process -Id ([int]$p.ProcessId) -Force -ErrorAction Stop } } catch { $done = 'could not stop' };"
    + " Add-Content -LiteralPath $env:AUTARK_UPDATE_LOG -Encoding ASCII -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $done + ' ' + $p.Name + ' (pid ' + $p.ProcessId + ') from the install folder')"
    + ' }',
].join('; ');

/** At most this many processes, and this many open files, are named: the app reads only the log's last 4 KB. */
const LEFT_MAX = 8;
/** Asking every process of a PC for its loaded files took 47.5 s here (487 processes, one alone 18 s), and Autark stays closed meanwhile. */
const LOADED_MS = 15_000;
/**
 * The app's image name without a readable path is a process with more rights (an elevated start), which the setup cannot
 * end. An open file is found by opening it alone, read only, for a moment; Windows does not say here who has it open.
 */
export const WINDOWS_LEFT = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  DIR,
  '$app = [IO.Path]::GetFileName($env:AUTARK_UPDATE_EXE)',
  "function say($text) { Add-Content -LiteralPath $env:AUTARK_UPDATE_LOG -Encoding ASCII -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $text) }",
  'function inside($file) { $file -and [IO.Path]::GetFullPath($file).StartsWith($dir, [StringComparison]::OrdinalIgnoreCase) }',
  LIST,
  '$clock = [Diagnostics.Stopwatch]::StartNew()',
  '$left = @(foreach ($p in $list) {'
    + " $image = [string]$p.ExecutablePath; $how = '';"
    + " if (inside $image) { $how = 'still runs from the install folder: ' + [IO.Path]::GetFullPath($image).Substring($dir.Length) }"
    + " elseif (!$image -and $app -eq $p.Name) { $how = 'still runs, its path is not readable (started with more rights?)' }"
    + ` elseif (!$env:AUTARK_UPDATE_PROCESS_LIST -and $clock.ElapsedMilliseconds -lt ${LOADED_MS}) { foreach ($m in (Get-Process -Id $p.ProcessId).Modules) {`
    + " if (inside $m.FileName) { $how = 'has a file of the install folder loaded: ' + [IO.Path]::GetFullPath($m.FileName).Substring($dir.Length); break } } };"
    + ' if (!$how) { continue };'
    + " $ran = [regex]::Match([string]$p.CommandLine, '[A-Za-z]:[\\\\/](?:(?! -|\\.exe )[^\\x22:*?<>|])*?\\.(?:mjs|cjs|js|ps1)\\b').Value;"
    + " $p.Name + ' (pid ' + $p.ProcessId + ', started by pid ' + $p.ParentProcessId + $(if ($p.CreationDate -is [DateTime]) { ' at ' + $p.CreationDate.ToString('HH:mm:ss') }) + ') '"
    + " + $how + $(if ($ran) { ', script ' + [IO.Path]::GetFileName($ran) })"
    + ' })',
  `$left | Select-Object -First ${LEFT_MAX} | ForEach-Object { say $_ }`,
  `if (!$env:AUTARK_UPDATE_PROCESS_LIST -and $clock.ElapsedMilliseconds -ge ${LOADED_MS}) { say 'not every program was asked for its loaded files: it took too long' }`,
  `if ($left.Count -gt ${LEFT_MAX}) { say ('and ' + ($left.Count - ${LEFT_MAX}) + ' more') }`,
  "if (!$left) { say 'nothing runs from the install folder any more' }",
  "$open = @(Get-ChildItem -LiteralPath $dir -Recurse -File | Where-Object { '.exe', '.dll', '.node', '.asar', '.pak' -contains $_.Extension } | ForEach-Object {"
    + " $file = $_.FullName; try { [IO.File]::Open($file, 'Open', 'Read', 'None').Dispose() } catch { $file.Substring($dir.Length) } })",
  `if ($open) { say ('files still open in some program: ' + (($open | Select-Object -First ${LEFT_MAX}) -join ', ')) }`,
].join('; ');
