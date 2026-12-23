// The Windows update helper's cmd script: waits for the old app, runs the setup, starts the app again and says how it ended.
// How it is written, started and locked, and why each step is there: install-helper.ts. Values arrive as AUTARK_UPDATE_*.
// Owns: the script text, its times and its variables. Never: starts anything, reads a file.

import { INSTALL_LOCK, INSTALL_LOCK_STALE_MS } from '../../shared/model/launch.ts';
import { WINDOWS_LEFT, WINDOWS_STOP } from './install-stop.ts';

/** Grace period for the old app to exit naturally. */
export const WAIT_SECONDS = 45;
/** The Windows hand-over cannot observe the helper's exit. Leave room for PowerShell and its post-kill wait. */
export const HANDOFF_LIFETIME_MS = WAIT_SECONDS * 2 * 1000;
const FORCE_EXIT_WAIT_MS = 3000;
export const UPDATE_QUIT_LINE = 'runtime stopped; update quitting: ';

/**
 * Wait on a handle to the specific old process. Keeping it open also prevents recycling its PID before taskkill.
 * Check creation time against the launch request before waiting: a recycled PID may already exist when we get here.
 * Only this attempt's synchronous, post-drain log line authorizes killing, and only for the expected executable.
 * 0 = already gone, 3 = not safe to install, 4 = forced exit verified. Paths arrive through the environment.
 */
const WINDOWS_WAIT = [
  "$ErrorActionPreference = 'Stop'",
  '$pidToWaitFor = [int]$env:AUTARK_UPDATE_PID',
  '$old = Get-Process -Id $pidToWaitFor -ErrorAction SilentlyContinue',
  'if (!$old) { exit 0 }',
  'try { $null = $old.Handle } catch { if (!(Get-Process -Id $pidToWaitFor -ErrorAction SilentlyContinue)) { exit 0 }; exit 3 }',
  '$latestStart = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$env:AUTARK_UPDATE_REQUESTED_AT).UtcDateTime',
  'if ($old.StartTime.ToUniversalTime() -gt $latestStart) { exit 3 }',
  'if ($old.WaitForExit(' + WAIT_SECONDS * 1000 + ')) { exit 0 }',
  'if ($old.Path -ne $env:AUTARK_UPDATE_EXE) { exit 3 }',
  "$line = '[main] " + UPDATE_QUIT_LINE + "' + $env:AUTARK_UPDATE_ATTEMPT",
  'if (!(Get-Content -LiteralPath $env:AUTARK_UPDATE_MAIN_LOG | Select-String -SimpleMatch -Pattern $line -Quiet)) { exit 3 }',
  "& (Join-Path $env:SystemRoot 'System32/taskkill.exe') /PID $old.Id /T /F | Out-Null",
  'if (!$old.WaitForExit(' + FORCE_EXIT_WAIT_MS + ')) { exit 3 }',
  'exit 4',
].join('; ');
/** The install lock's folder name in the temp folder: one for every company of this PC's user (also the launcher's hold-off). */
export const LOCK_NAME = INSTALL_LOCK;
/**
 * A lock this old was left by a helper that never ended (a shutdown during the install); the next install takes it over.
 * It lies far past a helper's wait for its app plus a slow install, and it is how long a waiting helper waits at most.
 */
export const LOCK_STALE_MS = INSTALL_LOCK_STALE_MS;
const LOCK_WAIT_ROUNDS = LOCK_STALE_MS / 1000; // one ping pause of about 1 s per round
/** The installer's second name (a hard link beside it): the broker's waker holds off while a process named *setup* runs. */
export const SETUP_LINK_NAME = 'autark-update-setup.exe';

/**
 * The script's own variables. `start` hands them to the app, which hands them to the next helper: after the failed install
 * of 23.12.2026 17:01 its failed=2 made the good one at 17:07 write "did not land". So the script begins without them and
 * starts the app without them, and spawnHelper takes them out where an older helper left them in the app.
 */
export const HELPER_VARIABLES = ['failed', 'code', 'tries'];
const CLEAR = HELPER_VARIABLES.map((name) => `set "${name}="`).join(' & ');
const POWERSHELL = String.raw`"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command`;

/** The cmd helper (LF here; windowsHelper() hands it out with CRLF, which cmd's label search needs). */
export const WINDOWS_HELPER_SCRIPT = `@echo off
setlocal
${CLEAR}
call :note "helper started; waiting for the app (pid %AUTARK_UPDATE_PID%) to end"
${POWERSHELL} "${WINDOWS_WAIT}"
if "%errorlevel%"=="0" goto gone
if "%errorlevel%"=="4" goto killed
if not defined AUTARK_UPDATE_AFTER rmdir "%AUTARK_UPDATE_LOCK%" 2>nul
call :note "the app still runs after ${WAIT_SECONDS} s; update left for the next try"
exit /b 3
:killed
call :note "the drained app did not exit; its process tree was stopped"
:gone
if defined AUTARK_UPDATE_AFTER goto after
if exist "%AUTARK_UPDATE_INSTALLER%" goto present
call :note "the installer is missing; update left for the next try"
rmdir "%AUTARK_UPDATE_LOCK%" 2>nul
set "failed=missing"
goto launch
:present
call :note "app ended; installer starts"
${POWERSHELL} "${WINDOWS_STOP}"
if "%AUTARK_UPDATE_SETUP%"=="%AUTARK_UPDATE_INSTALLER%" goto setup
del "%AUTARK_UPDATE_SETUP%" 2>nul
mklink /H "%AUTARK_UPDATE_SETUP%" "%AUTARK_UPDATE_INSTALLER%" >nul 2>nul
if not errorlevel 1 goto linked
set "AUTARK_UPDATE_SETUP=%AUTARK_UPDATE_INSTALLER%"
call :note "no setup-named link; the installer runs under its own name"
goto setup
:linked
call :note "the installer runs as ${SETUP_LINK_NAME}"
:setup
if defined AUTARK_UPDATE_PACKAGE goto package
start "" /wait "%AUTARK_UPDATE_SETUP%" --updated /S
goto installed
:package
start "" /wait "%AUTARK_UPDATE_SETUP%" --updated /S "--package-file=%AUTARK_UPDATE_PACKAGE%"
:installed
set "code=%errorlevel%"
call :note "installer ended (exit code %code%)"
if "%code%"=="0" goto over
${POWERSHELL} "${WINDOWS_LEFT}"
if not "%code%"=="2" goto over
if defined AUTARK_UPDATE_AGAIN goto over
set "AUTARK_UPDATE_AGAIN=1"
call :note "the setup could not replace the old version; it runs once more"
${POWERSHELL} "${WINDOWS_STOP}"
goto setup
:over
if not "%AUTARK_UPDATE_SETUP%"=="%AUTARK_UPDATE_INSTALLER%" del "%AUTARK_UPDATE_SETUP%" 2>nul
rmdir "%AUTARK_UPDATE_LOCK%" 2>nul
if "%code%"=="0" goto launch
set "failed=%code%"
call :note "INSTALL FAILED: the setup ended with exit code %code%; the installed version starts again"
:launch
if exist "%AUTARK_UPDATE_EXE%" goto run
call :note "the app file is missing after the install; nothing to start"
exit /b 1
:run
setlocal
${CLEAR} & (for /f "delims==" %%v in ('set AUTARK_UPDATE_') do set "%%v=") & start "" /D "%AUTARK_UPDATE_DIR%" "%AUTARK_UPDATE_EXE%" --updated %AUTARK_UPDATE_ARGS%
endlocal
if defined failed goto notlanded
if not defined code goto waited
call :note "new version started; the update landed"
exit /b 0
:waited
call :note "this company started again; the other company's lines say how the install ended"
exit /b 0
:notlanded
call :note "the installed version started again; the update did not land"
exit /b 2
:after
call :note "app ended; another company installs this update, this one starts after it"
set /a tries=0
:other
if not exist "%AUTARK_UPDATE_LOCK%" goto launch
set /a tries+=1
if %tries% geq ${LOCK_WAIT_ROUNDS} goto overdue
"%SystemRoot%\\System32\\PING.EXE" -n 2 127.0.0.1 >nul
goto other
:overdue
call :note "the other install still runs after ${LOCK_STALE_MS / 60_000} min; this company starts anyway"
goto launch
:note
>>"%AUTARK_UPDATE_LOG%" echo %date% %time% %~1
exit /b 0
`;
