// "Keep agents running" (B-044, src/main/launcher-tasks.ts + launcher-windows.ts), the OS registrations with a fake command
// runner: Windows – ONE per-user Task Scheduler task (UTF-16 XML through schtasks /Create /XML) whose action
// is the app with --background --launcher (IgnoreNew), triggered at sign-in, 30 s after a crash or hang
// event naming the executable's full path, and – written only by a deliberate quit, only when it changed –
// at the next due work (next-due.json); its sign-in trigger is the login item (none of its own); not created again
// while unchanged, again when the installation moved; removed when turned off (only when this installation
// registered it); on Windows also Task Scheduler's own validate-only check of both XML variants (nothing is
// registered). macOS – the LaunchAgent (KeepAlive on a failed exit, no periodic start); Linux – the
// autostart entry plus a systemd --user service and a timer that starts it once after sign-in. Nothing in
// development or test mode; a failing command is logged, never thrown. B-072: another company has its own of each,
// started with --company=<id>, and leaves the login item to the first company. 12.1.3: "Wake while closed" alone registers the
// same task, agent or units, never a login item; only both switches off remove them; when the session began (sessionStart).
// 27.12.2026, Linux: the drop-ins for the scopes the app runs in (what systemd does after a memory kill, and after an end with an error).
// 30.12.2026, Linux: the watcher of a run; where this user has a systemd session also for real, with services of the test's own, removed after it.
// Owns: these assertions only. Never: runs schtasks or launchctl, registers a task or touches the real profile.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { linuxScreen } from '../../../src/host/linux-screen.ts';
import { sessionStart, windowsSignedInAt } from '../../../src/host/session-start.ts';
import { applyLauncher, autostartFile, linuxAutostartEntry, linuxUnits, macLaunchAgent, runCommand, type LauncherDeps } from '../../../src/main/launcher-tasks.ts';
import { CRASH_DELAY, armDueStart, crashQuery, windowsTaskName, windowsTaskXml } from '../../../src/main/launcher-windows.ts';

const MIN = 60_000;
const NOW = Date.UTC(2026, 9, 25, 12, 0);
const EXE = 'C:\\Users\\Ann\\AppData\\Local\\Programs\\Workforce & Co\\Workforce.exe';
const TASK = 'Autark Launcher (Ann)';
const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-launcher-tasks-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const unxml = (text: string) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function harness(platform: string, name: string, results: Record<string, number> = {}) {
  const calls: string[][] = [];
  const timeouts: Array<number | undefined> = [];
  const xmls: string[] = [];
  const set: unknown[] = [];
  const lines: string[] = [];
  let current = true; // an "Open at login" entry of an earlier version
  const root = path.join(tmp, name);
  const deps: LauncherDeps = {
    platform, packaged: true, testMode: false,
    getLoginItemSettings: () => ({ openAtLogin: current }),
    setLoginItemSettings: (settings) => { set.push(settings); current = settings.openAtLogin; },
    executable: platform === 'win32' ? EXE : '/opt/Work "force"/app $HOME',
    name: 'Autark', user: platform === 'win32' ? 'DESKTOP-1\\Ann' : 'ann', uid: 501,
    home: path.join(root, 'home'), configHome: path.join(root, 'config'), dataDir: path.join(root, 'data'),
    now: () => NOW,
    run: async (command, args, timeoutMs) => {
      calls.push([command, ...args]);
      timeouts.push(timeoutMs);
      const xml = args.indexOf('/XML');
      if (xml >= 0) xmls.push(readFileSync(args[xml + 1]).toString('utf16le'));
      return { code: results[`${command} ${args[0]}`] ?? 0, stdout: '', stderr: 'failed' };
    },
    log: (line) => lines.push(line),
  };
  const due = (at: number | null) => { mkdirSync(deps.dataDir, { recursive: true }); writeFileSync(path.join(deps.dataDir, 'next-due.json'), JSON.stringify({ at })); };
  const marker = () => JSON.parse(readFileSync(path.join(deps.dataDir, 'launcher.json'), 'utf8')) as { task: string; due: number | null };
  return { deps, calls, timeouts, xmls, set, lines, due, marker };
}

test('the Windows task XML: one task – sign-in, crash/hang events of this executable, the app itself with IgnoreNew', () => {
  const text = windowsTaskXml({ name: 'Autark', user: 'DESKTOP-1\\Ann', executable: 'C:\\Apps\\W & Co\\Workforce.exe' });
  assert.match(text, /^<\?xml version="1.0" encoding="UTF-16"\?>/);
  assert.match(text, /<Task version="1.2" xmlns="http:\/\/schemas.microsoft.com\/windows\/2004\/02\/mit\/task">/);
  assert.match(text, /<LogonTrigger><Enabled>true<\/Enabled><UserId>DESKTOP-1\\Ann<\/UserId><Delay>PT30S<\/Delay><\/LogonTrigger>/, 'only this user\'s sign-in (no admin)');
  const event = /<EventTrigger><Enabled>true<\/Enabled><Subscription>(.*)<\/Subscription><Delay>(.*)<\/Delay><\/EventTrigger>/.exec(text);
  assert.ok(event, text);
  assert.equal(event[2], CRASH_DELAY);
  const query = unxml(event[1]);
  assert.equal(query, crashQuery('C:\\Apps\\W & Co\\Workforce.exe'));
  assert.match(query, /^<QueryList><Query Id="0" Path="Application">.*<\/Query><\/QueryList>$/);
  const selects = [...query.matchAll(/<Select Path="Application">(.*?)<\/Select>/g)].map((match) => unxml(match[1]));
  assert.deepEqual(selects, [
    "*[System[Provider[@Name='Application Error'] and EventID=1000]] and *[EventData[Data='C:\\Apps\\W & Co\\Workforce.exe']]",
    "*[System[Provider[@Name='Application Hang'] and EventID=1002]] and *[EventData[Data='C:\\Apps\\W & Co\\Workforce.exe']]",
  ]);
  assert.match(unxml(crashQuery("C:\\Users\\O'Brien\\W.exe")), /Data="C:\\Users\\O'Brien\\W\.exe"/, 'an apostrophe in the path: the other quote');
  assert.doesNotMatch(text, /<TimeTrigger>|<Repetition>|powershell|launcher-check/i, 'no time trigger outside a quit, no periodic start, no script');
  assert.match(text, /<Principal id="Author"><UserId>DESKTOP-1\\Ann<\/UserId><LogonType>InteractiveToken<\/LogonType><RunLevel>LeastPrivilege<\/RunLevel><\/Principal>/);
  for (const setting of ['<MultipleInstancesPolicy>IgnoreNew<', '<DisallowStartIfOnBatteries>false<', '<StopIfGoingOnBatteries>false<', '<StartWhenAvailable>true<',
    '<WakeToRun>false<', '<Hidden>false<', '<ExecutionTimeLimit>PT5M<', '<Priority>5<']) assert.ok(text.includes(setting), setting);
  const action = /<Exec><Command>(.*)<\/Command><Arguments>(.*)<\/Arguments><WorkingDirectory>(.*)<\/WorkingDirectory><\/Exec>/.exec(text);
  assert.ok(action, text);
  assert.deepEqual([action[1], action[2], action[3]], ['C:\\Apps\\W &amp; Co\\Workforce.exe', '--background --launcher', 'C:\\Apps\\W &amp; Co'], 'the app itself');
  const due = windowsTaskXml({ name: 'W', user: 'DESKTOP-1\\Ann', executable: 'C:\\W.exe', due: NOW + 90 * MIN + 1234 });
  assert.match(due, /<TimeTrigger><Enabled>true<\/Enabled><StartBoundary>2026-10-25T13:30:01Z<\/StartBoundary><\/TimeTrigger>\r\n {2}<\/Triggers>/, 'UTC, whole seconds, last');
  assert.equal(windowsTaskName('Autark', 'DESKTOP-1\\Ann'), TASK);
});

test('Task Scheduler accepts both variants (validate only – nothing is registered)', { skip: process.platform !== 'win32' }, () => {
  const user = `${process.env.USERDOMAIN ?? ''}\\${process.env.USERNAME ?? ''}`;
  const dir = path.join(tmp, 'validate');
  mkdirSync(dir, { recursive: true });
  const files = [null, NOW + 365 * 24 * 60 * MIN].map((due, index) => {
    const file = path.join(dir, `task-${index}.xml`);
    writeFileSync(file, windowsTaskXml({ name: 'Autark', user, executable: "C:\\Programs\\W & O'Co\\Workforce.exe", due, wake: due !== null }), 'utf8');
    return file;
  });
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$service = New-Object -ComObject Schedule.Service; $service.Connect(); $folder = $service.GetFolder("\\")',
    // TASK_VALIDATE_ONLY (1): the service checks the XML and registers nothing; 3 = TASK_LOGON_INTERACTIVE_TOKEN
    ...files.map((file) => `$null = $folder.RegisterTask('Workforce XML check', [IO.File]::ReadAllText('${file.replace(/'/g, "''")}'), 1, $null, $null, 3, $null); 'valid'`),
  ].join('\n');
  const powershell = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const out = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  assert.deepEqual(out.trim().split(/\r?\n/), ['valid', 'valid']);
});

test('Windows: one task, created once, again when the installation moved, no login item of its own, removed when turned off', async () => {
  const h = harness('win32', 'win');
  await applyLauncher('login', h.deps);
  assert.deepEqual(h.set, [], 'the task signs in');
  assert.deepEqual(h.calls.map((call) => call.slice(0, 4)), [['schtasks', '/Create', '/TN', TASK]]);
  assert.deepEqual(h.calls[0].slice(4), ['/XML', path.join(h.deps.dataDir, 'tmp', 'launcher-task.xml'), '/F']);
  assert.match(h.xmls[0], /^\uFEFF<\?xml/, 'UTF-16 with BOM');
  assert.doesNotMatch(h.xmls[0], /<TimeTrigger>/, 'a start writes no time trigger');
  assert.ok(!existsSync(path.join(h.deps.dataDir, 'tmp', 'launcher-task.xml')), 'the XML file is removed');
  assert.deepEqual([h.marker().task, h.marker().due], [TASK, null]);
  await applyLauncher('login', h.deps);
  assert.deepEqual(h.calls.slice(1), [['schtasks', '/Query', '/TN', TASK]], 'unchanged and present: only a query');
  await applyLauncher('login', { ...h.deps, executable: 'D:\\Other\\Workforce.exe' });
  assert.equal(h.calls.filter((call) => call[1] === '/Create').length, 2, 'a moved installation registers again');
  assert.match(h.xmls[1], /<Command>D:\\Other\\Workforce\.exe<\/Command>/);
  await applyLauncher('off', h.deps);
  assert.deepEqual(h.calls.at(-1), ['schtasks', '/Delete', '/TN', TASK, '/F']);
  assert.ok(!existsSync(path.join(h.deps.dataDir, 'launcher.json')));
  const count = h.calls.length;
  await applyLauncher('off', h.deps);
  assert.equal(h.calls.length, count, 'never registered here: no schtasks process at every start');
  assert.deepEqual(h.lines, []);
});

test('Windows: a company that goes to rest leaves the time trigger at its next due work', async () => {
  const h = harness('win32', 'win-rest');
  await applyLauncher('login', h.deps);
  h.due(NOW + 120 * MIN);
  await armDueStart(true, 'rest', h.deps);
  assert.match(h.xmls.at(-1)!, /<StartBoundary>2026-10-25T14:00:00Z<\/StartBoundary>/);
});

test('Windows: an update quit writes the one time trigger at the next due work, a quit by the person removes it – only when that time changed', async () => {
  const h = harness('win32', 'win-due');
  await applyLauncher('login', h.deps);
  const creates = () => h.calls.filter((call) => call[1] === '/Create').length;
  h.due(NOW + 120 * MIN);
  await armDueStart(true, 'update', h.deps);
  assert.equal(creates(), 2);
  assert.match(h.xmls[1], /<StartBoundary>2026-10-25T14:00:00Z<\/StartBoundary>/);
  assert.equal(h.timeouts.at(-1), 5000, 'a quit waits at most 5 s');
  assert.equal(h.marker().due, NOW + 120 * MIN);
  await armDueStart(true, 'update', h.deps);
  assert.equal(creates(), 2, 'the same time: no schtasks process');
  await armDueStart(true, 'person', h.deps);
  assert.equal(creates(), 3);
  assert.doesNotMatch(h.xmls.at(-1)!, /<TimeTrigger>/, 'the person closed it: no start for due work (14.11.2026)');
  assert.equal(h.marker().due, null);
  await armDueStart(true, 'person', h.deps);
  assert.equal(creates(), 3, 'nothing to remove: no schtasks process');
  await armDueStart(true, 'update', h.deps);
  assert.equal(creates(), 4);
  await applyLauncher('login', h.deps);
  assert.equal(creates(), 4, 'the next start keeps it (only a query)');
  h.due(NOW + 30 * 1000);
  await armDueStart(true, 'update', h.deps);
  assert.match(h.xmls.at(-1)!, /<StartBoundary>2026-10-25T12:01:00Z<\/StartBoundary>/, 'due within the minute: one minute after the quit');
  h.due(null);
  await armDueStart(true, 'update', h.deps);
  assert.doesNotMatch(h.xmls.at(-1)!, /<TimeTrigger>/, 'nothing due: the old time trigger goes');
  const before = creates();
  h.due(NOW - 60 * MIN);
  await armDueStart(true, 'update', h.deps);
  assert.equal(creates(), before, 'overdue work waits for the next start (no trigger, unchanged)');
  h.due(NOW + 240 * MIN);
  for (const [enabled, by, patch] of [[true, 'system', {}], [true, undefined, {}], [false, 'update', {}], [true, 'update', { packaged: false }],
    [true, 'update', { testMode: true }], [true, 'update', { platform: 'darwin' }]] as const) await armDueStart(enabled, by, { ...h.deps, ...patch });
  assert.equal(creates(), before, 'no due start for an ending session, when turned off, in development, test mode or elsewhere');
  const failing = harness('win32', 'win-due-fail', { 'schtasks /Create': 1 });
  failing.due(NOW + 120 * MIN);
  await armDueStart(true, 'update', failing.deps);
  assert.match(failing.lines[0], /launcher task not created: failed/);
  assert.ok(!existsSync(path.join(failing.deps.dataDir, 'launcher.json')), 'not recorded: the next quit tries again');
});

test('"Wake this PC for scheduled work": while the app runs the trigger follows the next due work with WakeToRun; off, nothing is armed', async () => {
  const h = harness('win32', 'win-wake');
  const creates = () => h.calls.filter((call) => call[1] === '/Create').length;
  h.due(NOW + 120 * MIN);
  await armDueStart(true, 'running', h.deps);
  assert.equal(creates(), 0, 'off: a running app arms nothing');
  const wake = { ...h.deps, wake: true };
  await applyLauncher('login', wake);
  assert.match(h.xmls[0], /<WakeToRun>true<\/WakeToRun>/);
  await armDueStart(true, 'running', wake);
  assert.equal(creates(), 2);
  assert.match(h.xmls[1], /<WakeToRun>true<\/WakeToRun>/);
  assert.match(h.xmls[1], /<StartBoundary>2026-10-25T14:00:00Z<\/StartBoundary>/);
  await armDueStart(true, 'running', wake);
  assert.equal(creates(), 2, 'the same time: no schtasks process');
  await armDueStart(true, 'person', wake);
  assert.doesNotMatch(h.xmls.at(-1)!, /<TimeTrigger>/, 'the person quits: the trigger goes (14.11.2026)');
  await armDueStart(false, 'running', wake);
  assert.equal(creates(), 3, 'without "Start with Windows" there is no task to arm');
});

test('Windows: a refused task is logged and retried at the next start; development and test mode register nothing', async () => {
  const h = harness('win32', 'win-fail', { 'schtasks /Create': 1 });
  await applyLauncher('login', h.deps);
  assert.match(h.lines[0], /launcher task not created: failed/);
  assert.ok(!existsSync(path.join(h.deps.dataDir, 'launcher.json')));
  const dev = harness('win32', 'win-dev');
  await applyLauncher('login', { ...dev.deps, packaged: false });
  await applyLauncher('login', { ...dev.deps, testMode: true });
  assert.deepEqual([dev.calls, dev.set], [[], []], 'never registers electron.exe');
});

test('macOS: the login item plus a LaunchAgent (KeepAlive on a failed exit, no periodic start) through launchctl', async () => {
  const plist = macLaunchAgent({ executable: '/Applications/W.app/Contents/MacOS/W' });
  assert.match(plist, /<key>KeepAlive<\/key><dict><key>SuccessfulExit<\/key><false\/><\/dict>/);
  assert.doesNotMatch(plist, /StartCalendarInterval|StartInterval/);
  assert.match(plist, /<string>--background<\/string><string>--launcher<\/string>/);
  const h = harness('darwin', 'mac');
  await applyLauncher('login', h.deps);
  assert.deepEqual(h.set, [], 'the login item is already on');
  const file = path.join(h.deps.home, 'Library', 'LaunchAgents', 'com.teydralab.workforce.launcher.plist');
  assert.ok(readFileSync(file, 'utf8').includes('&quot;force&quot;'), 'the path is escaped');
  assert.deepEqual(h.calls, [['launchctl', 'bootout', 'gui/501/com.teydralab.workforce.launcher'], ['launchctl', 'bootstrap', 'gui/501', file]]);
  await applyLauncher('login', h.deps);
  assert.equal(h.calls.length, 2, 'unchanged: not loaded again');
  await applyLauncher('off', h.deps);
  assert.deepEqual(h.set, [{ openAtLogin: false }], 'no arguments on macOS');
  assert.ok(!existsSync(file));
  assert.deepEqual(h.calls.at(-1), ['launchctl', 'bootout', 'gui/501/com.teydralab.workforce.launcher']);
});

test('Linux: the autostart entry plus a systemd user service (restart on failure) and a timer that starts it once after sign-in', async () => {
  const units = linuxUnits({ name: 'Autark', executable: '/opt/a b/app%1' });
  assert.match(units.service, /^ExecStart=\/bin\/sh -c .* sh "\/opt\/a b\/app%%1" --background --launcher$/m);
  assert.match(units.service, /^Restart=on-failure$/m);
  assert.match(units.timer, /^OnStartupSec=2min$/m);
  assert.doesNotMatch(units.timer, /OnUnitInactiveSec|OnCalendar/, 'no periodic start');
  assert.equal(units.timerName, 'autark-launcher.timer');
  const h = harness('linux', 'linux');
  await applyLauncher('login', h.deps);
  const entry = readFileSync(autostartFile(h.deps.configHome, h.deps.name), 'utf8');
  assert.match(entry, /^Exec="\/opt\/Work \\"force\\"\/app \\\$HOME" --background --sign-in$/m);
  assert.match(linuxAutostartEntry({ name: 'A\nB', executable: '/x' }), /^Name=A B$/m);
  assert.deepEqual(h.calls, [['systemctl', '--user', 'daemon-reload'], ['systemctl', '--user', 'enable', '--now', 'autark-launcher.timer']]);
  await applyLauncher('off', h.deps);
  assert.ok(!existsSync(autostartFile(h.deps.configHome, h.deps.name)));
  assert.ok(!existsSync(path.join(h.deps.configHome, 'systemd', 'user', units.timerName)));
  const plain = harness('linux', 'no-systemd', { 'systemctl --user': 1 });
  await applyLauncher('login', plain.deps);
  assert.match(plain.lines[0], /no systemd user session/);
  assert.ok(existsSync(autostartFile(plain.deps.configHome, plain.deps.name)), 'the sign-in start still works');
});

test('Linux: systemd leaves the app alone when a program in its scope is killed for memory, and starts the service after an end with an error', async () => {
  const h = harness('linux', 'linux-scope');
  const reload = ['systemctl', '--user', 'daemon-reload'];
  const dir = path.join(h.deps.configHome, 'systemd', 'user', 'app-autark-.scope.d');
  const files = () => Object.fromEntries(readdirSync(dir).sort().map((name) => [name, readFileSync(path.join(dir, name), 'utf8')]));
  const memory = { 'memory.conf': '[Scope]\nOOMPolicy=continue\n' };
  const first = { 'autark-launcher.conf': '[Unit]\nOnFailure=autark-launcher.service\n' };
  const second = { 'autark-company-2-launcher.conf': '[Unit]\nOnFailure=autark-company-2-launcher.service\n' };
  await applyLauncher('login', h.deps);
  assert.ok(!existsSync(dir), 'in no scope of its own: nothing to say');
  assert.match(readFileSync(path.join(dir, '..', 'autark-launcher.service'), 'utf8'), /^OOMPolicy=continue$/m, 'the same for what stays in the service');

  const deps = { ...h.deps, scope: 'app-autark-' }, other = { ...deps, name: 'Autark company-2', company: 'company-2' };
  h.calls.length = 0;
  await applyLauncher('login', deps);
  assert.deepEqual(files(), { ...memory, ...first });
  assert.deepEqual(h.calls, [reload], 'the scope that already runs gets them as well');
  await applyLauncher('login', deps);
  assert.equal(h.calls.length, 1, 'unchanged: no reload');
  await applyLauncher('wake', other);
  assert.deepEqual(files(), { ...memory, ...first, ...second });
  await applyLauncher('off', deps);
  assert.deepEqual(files(), { ...memory, ...second }, 'only its own start goes, the memory rule stays');
  assert.deepEqual(h.calls.at(-1), reload);

  const off = harness('linux', 'linux-scope-off');
  await applyLauncher('off', { ...off.deps, scope: 'app-autark-' });
  assert.deepEqual(readdirSync(path.join(off.deps.configHome, 'systemd', 'user', 'app-autark-.scope.d')), ['memory.conf'], 'with both switches off too');
  assert.deepEqual(off.calls, [reload]);
});

test('Linux: each run gets one watcher, named after its process; none with both switches off', async () => {
  const h = harness('linux', 'linux-watch');
  const deps = { ...h.deps, pid: 4711, dataDir: '/home/ann/$x data' };
  const watchers = () => h.calls.filter(([command]) => command === 'systemd-run');
  await applyLauncher('login', deps);
  const [call] = watchers();
  assert.deepEqual(call.slice(0, 8), ['systemd-run', '--user', '--quiet', '--collect', '--unit=autark-launcher-watch-4711', '--', '/bin/sh', '-c']);
  assert.deepEqual(call.slice(9), ['sh', '4711', path.join('/home/ann/$$x data', 'run-state.json'), 'autark-launcher.service'], 'doubled for systemd');
  assert.doesNotMatch(call[8].replaceAll('$$', ''), /\$/);
  await applyLauncher('wake', { ...deps, name: 'Autark company-2', company: 'company-2' });
  assert.equal(watchers()[1][4], '--unit=autark-company-2-launcher-watch-4711');
  await applyLauncher('off', deps);
  assert.equal(watchers().length, 2);
  assert.deepEqual(h.lines, []);

  const failing = harness('linux', 'linux-watch-fails', { 'systemd-run --user': 1 });
  await applyLauncher('login', { ...failing.deps, pid: 4711 });
  assert.match(failing.lines.join('\n'), /^no watcher: .*failed$/);
  failing.lines.length = 0;
  await applyLauncher('login', { ...failing.deps, pid: 4711, run: async () => ({ code: 1, stdout: '', stderr: 'Unit autark-launcher-watch-4711.service was already loaded or has a fragment file.' }) });
  assert.deepEqual(failing.lines, [], 'the one that watches already is enough');
});

const systemd = process.platform === 'linux' && spawnSync('systemctl', ['--user', 'show-environment'], { stdio: 'ignore' }).status === 0;
test('Linux: a killed app is started again by our service; a quit stays a quit, a newer run is left alone', { skip: !systemd && 'no systemd session of this user here', timeout: 60_000 }, async (t) => {
  const units = path.join(process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid!()}`, 'systemd', 'user');
  mkdirSync(units, { recursive: true });
  const run = (name: string, state: (pid: number) => object) => {
    const h = harness('linux', name);
    const app = spawn('sleep', ['300'], { stdio: 'ignore' });
    const deps: LauncherDeps = { ...h.deps, name: `Autark ${name} ${process.pid}`, pid: app.pid, run: (command, args, ms) => (command === 'systemd-run' ? runCommand : h.deps.run)(command, args, ms) };
    const { serviceName } = linuxUnits(deps), started = path.join(deps.home, 'started');
    mkdirSync(deps.home, { recursive: true });
    mkdirSync(deps.dataDir, { recursive: true });
    writeFileSync(path.join(deps.dataDir, 'run-state.json'), JSON.stringify(state(app.pid!)));
    writeFileSync(path.join(units, serviceName), `[Service]\nType=oneshot\nExecStart=/bin/touch "${started}"\n`);
    t.after(() => { app.kill('SIGKILL'); rmSync(path.join(units, serviceName), { force: true }); spawnSync('systemctl', ['--user', 'daemon-reload']); });
    return { app, deps, h, came: () => existsSync(started) };
  };
  const killed = run('killed', (pid) => ({ state: 'running', at: 1, pid }));
  const quit = run('quit', () => ({ state: 'quit', by: 'person', at: 1 }));
  const newer = run('newer', (pid) => ({ state: 'running', at: 1, pid: pid * 10 }));
  const alive = run('alive', (pid) => ({ state: 'running', at: 1, pid }));
  const all = [killed, quit, newer, alive];
  assert.equal(spawnSync('systemctl', ['--user', 'daemon-reload']).status, 0);
  for (const { deps } of all) { await applyLauncher('login', deps); await applyLauncher('login', deps); }
  assert.deepEqual(all.flatMap(({ h }) => h.lines), []);
  for (const { app } of [killed, quit, newer]) app.kill('SIGKILL');
  for (let i = 0; i < 300 && !killed.came(); i++) await wait(100);
  assert.equal(killed.came(), true, 'started again');
  await wait(6000); // the others may look up to 5 s later
  assert.deepEqual([quit, newer, alive].map((one) => one.came()), [false, false, false]);
});

test('B-072: another company keeps its own task, LaunchAgent, units and entry, started with --company=<id>; the first stays as it was', async () => {
  const xml = windowsTaskXml({ name: 'Autark company-2', user: 'DESKTOP-1\\Ann', executable: 'C:\\W.exe', company: 'company-2' });
  assert.match(xml, /<Arguments>--background --launcher --company=company-2<\/Arguments>/);
  assert.equal(windowsTaskName('Autark company-2', 'DESKTOP-1\\Ann'), 'Autark company-2 Launcher (Ann)');
  assert.match(windowsTaskXml({ name: 'Autark', user: 'DESKTOP-1\\Ann', executable: 'C:\\W.exe', company: null }), /<Arguments>--background --launcher<\/Arguments>/);
  const win = harness('win32', 'win-company');
  const deps = { ...win.deps, name: 'Autark company-2', company: 'company-2' };
  await applyLauncher('login', deps);
  assert.deepEqual(win.calls[0].slice(0, 4), ['schtasks', '/Create', '/TN', 'Autark company-2 Launcher (Ann)']);
  assert.match(win.xmls[0], /--company=company-2/);
  await applyLauncher('off', deps);
  assert.deepEqual(win.calls.at(-1), ['schtasks', '/Delete', '/TN', 'Autark company-2 Launcher (Ann)', '/F'], 'only its own task goes');

  assert.match(macLaunchAgent({ executable: '/A', company: 'company-2' }), /<key>Label<\/key><string>com\.teydralab\.workforce\.launcher\.company-2<\/string>[\s\S]*<string>--background<\/string><string>--launcher<\/string><string>--company=company-2<\/string>/);
  const mac = harness('darwin', 'mac-company');
  await applyLauncher('login', { ...mac.deps, name: 'Autark company-2', company: 'company-2' });
  assert.deepEqual(mac.set, [], 'the login item (no arguments) is the first company\'s');
  assert.ok(existsSync(path.join(mac.deps.home, 'Library', 'LaunchAgents', 'com.teydralab.workforce.launcher.company-2.plist')));
  assert.deepEqual(mac.calls.at(-1)!.slice(0, 2), ['launchctl', 'bootstrap']);

  const units = linuxUnits({ name: 'Autark company-2', executable: '/opt/a', company: 'company-2' });
  assert.equal(units.timerName, 'autark-company-2-launcher.timer');
  assert.match(units.service, /^ExecStart=\/bin\/sh -c .* sh "\/opt\/a" --background --launcher --company=company-2$/m);
  assert.match(linuxAutostartEntry({ name: 'Autark company-2', executable: '/opt/a', company: 'company-2' }), /^Exec="\/opt\/a" --background --sign-in --company=company-2$/m);
  assert.equal(path.basename(autostartFile('/cfg', 'Autark company-2')), 'autark-company-2.desktop');
});

test('12.1.3 Windows, "Wake while closed" alone: the same task without a time trigger; only both switches off remove it', async () => {
  const h = harness('win32', 'win-wake-only');
  const creates = () => h.calls.filter((call) => call[1] === '/Create').length;
  h.due(NOW + 120 * MIN);
  await applyLauncher('wake', h.deps);
  assert.deepEqual(h.calls.map((call) => call.slice(0, 4)), [['schtasks', '/Create', '/TN', TASK]]);
  assert.match(h.xmls[0], /<LogonTrigger>[\s\S]*<Arguments>--background --launcher<\/Arguments>/);
  assert.doesNotMatch(h.xmls[0], /<TimeTrigger>/, 'the wake helper keeps the due times');
  await applyLauncher('login', h.deps);
  assert.equal(creates(), 1, '"Keep agents running" on: the same task, only a query');
  await armDueStart(true, 'update', h.deps);
  assert.match(h.xmls.at(-1)!, /<TimeTrigger>/);
  await applyLauncher('login', h.deps);
  assert.equal(creates(), 2, 'still on: its time trigger stays');
  await applyLauncher('wake', h.deps);
  assert.equal(creates(), 3);
  assert.doesNotMatch(h.xmls.at(-1)!, /<TimeTrigger>/, 'turned off: the time trigger it left goes');
  assert.equal(h.marker().due, null);
  await applyLauncher('wake', h.deps);
  assert.equal(creates(), 3, 'unchanged: only a query');
  await applyLauncher('off', h.deps);
  assert.deepEqual(h.calls.at(-1), ['schtasks', '/Delete', '/TN', TASK, '/F']);
  assert.ok(!existsSync(path.join(h.deps.dataDir, 'launcher.json')));
});

test('12.1.3 macOS and Linux, "Wake while closed" alone: the agent or the units, never a login item or an autostart entry', async () => {
  const mac = harness('darwin', 'mac-wake-only'); // an "Open at login" entry is there
  const agent = path.join(mac.deps.home, 'Library', 'LaunchAgents', 'com.teydralab.workforce.launcher.plist');
  await applyLauncher('wake', mac.deps);
  assert.deepEqual(mac.set, [{ openAtLogin: false }], 'it would open the app at every sign-in');
  assert.ok(existsSync(agent));
  await applyLauncher('off', mac.deps);
  assert.ok(!existsSync(agent));

  const linux = harness('linux', 'linux-wake-only');
  const entry = autostartFile(linux.deps.configHome, linux.deps.name), timer = path.join(linux.deps.configHome, 'systemd', 'user', 'autark-launcher.timer');
  await applyLauncher('login', linux.deps);
  assert.deepEqual([existsSync(entry), existsSync(timer)], [true, true]);
  await applyLauncher('wake', linux.deps);
  assert.deepEqual([existsSync(entry), existsSync(timer)], [false, true], 'the entry goes, the timer stays');
  await applyLauncher('off', linux.deps);
  assert.deepEqual([existsSync(entry), existsSync(timer)], [false, false]);
});

test('12.1.3 macOS: an app its own agent started changes only the file – ending that job would end the app', async () => {
  const h = harness('darwin', 'mac-own-job');
  const label = 'com.teydralab.workforce.launcher', file = path.join(h.deps.home, 'Library', 'LaunchAgents', `${label}.plist`);
  const own = { ...h.deps, job: label };
  await applyLauncher('wake', own);
  assert.ok(existsSync(file));
  await applyLauncher('off', own);
  assert.ok(!existsSync(file));
  assert.deepEqual(h.calls, []);
  await applyLauncher('wake', { ...h.deps, job: `${label}.company-2` });
  assert.equal(h.calls.length, 2, 'another company\'s job: loaded as usual');
});

test('12.1.3 when this session began: a sign-in after the PC\'s start counts (Fast Startup, sign-out); the log is asked once, only when it matters', () => {
  const boot = NOW - 300 * MIN, signIn = NOW - MIN;
  let asked = 0;
  const since = sessionStart(boot, () => { asked++; return signIn; });
  assert.equal(since(undefined), boot);
  assert.equal(since(boot - MIN), boot);
  assert.equal(asked, 0, 'a mark from before the PC\'s start: no process');
  assert.equal(since(NOW - 60 * MIN), signIn, 'a quit before the last sign-in is no quit of this session');
  assert.equal(since(NOW - 1), signIn);
  assert.equal(asked, 1);
  assert.equal(sessionStart(boot, () => undefined)(NOW - MIN), boot, 'no answer: the PC\'s start');
  assert.equal(sessionStart(boot, () => boot - 60 * MIN)(NOW - MIN), boot, 'an older sign-in says nothing');
  const event = "<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System><EventID>7001</EventID><TimeCreated SystemTime='2026-10-25T11:59:00.1234567Z'/></System></Event>";
  assert.equal(windowsSignedInAt(() => event), Date.UTC(2026, 9, 25, 11, 59, 0, 123));
  for (const bad of ['', "SystemTime='soon'"]) assert.equal(windowsSignedInAt(() => bad), undefined);
  assert.equal(windowsSignedInAt(() => { throw new Error('blocked'); }), undefined);
});

test('b5 G2 a PC with no screen at all: the systemd service starts the app on Xvfb, escaped for systemd, never over a real screen', () => {
  const line = linuxUnits({ name: 'Autark', executable: '/opt/a' }).service.split('\n').find((l) => l.startsWith('ExecStart='))!;
  const script = /^ExecStart=\/bin\/sh -c '(.*)' sh "\/opt\/a" --background --launcher$/.exec(line)![1]!;
  assert.doesNotMatch(script.replace(/\$\$/g, ''), /\$/, 'every $ doubled, so systemd leaves the variables to sh');
  assert.doesNotMatch(script, /'/, 'no single quote inside the quoted script');
  const wait = 'i=0; while [ -e "$a" ] && [ $i -lt 90 ] && ! real; do sleep 1; i=$((i+1)); done;'; // a sign-in start waits for the graphical session before choosing Xvfb
  assert.equal(script.replace(/\$\$/g, '$'), `a="\${XDG_CONFIG_HOME:-$HOME/.config}/autostart/autark.desktop"; ${linuxScreen(wait)} exec "$@"`, 'then the same text as every other start (host/linux-screen.ts)');
});

test('12.1.16 the service\'s own line in a real sh: after a sign-in it waits for the desktop, 90 rounds at most, and then the app starts', { skip: process.platform === 'linux' ? false : 'needs Linux', timeout: 60_000 }, (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark unit '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin'), waited = path.join(dir, 'waited'), desktop = path.join(dir, 'desktop'), config = path.join(dir, 'config');
  mkdirSync(bin);
  for (const tool of ['id', 'ls']) symlinkSync(spawnSync('/bin/sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim(), path.join(bin, tool)); // and no Xvfb
  writeFileSync(path.join(bin, 'loginctl'), '#!/bin/sh\nif [ "$1" = show-user ]; then echo Sessions=2; elif [ -e "$STUB/desktop" ]; then echo Type=wayland; fi\n', { mode: 0o755 });
  writeFileSync(path.join(bin, 'sleep'), '#!/bin/sh\nn=0; [ -e "$STUB/waited" ] && read -r n < "$STUB/waited"; n=$((n+1)); echo $n > "$STUB/waited"\nif [ "$n" = "$DESKTOP_AFTER" ]; then : > "$STUB/desktop"; fi\n', { mode: 0o755 });
  const line = linuxUnits({ name: 'Autark', executable: '/opt/a' }).service.split('\n').find((l) => l.startsWith('ExecStart='))!;
  const script = /^ExecStart=\/bin\/sh -c '(.*)' sh "/.exec(line)![1]!.replace(/\$\$/g, '$').replace(/%%/g, '%'); // as systemd hands it on
  const run = (after = '') => {
    for (const file of [waited, desktop]) rmSync(file, { force: true });
    const result = spawnSync('/bin/sh', ['-c', script, 'sh', '/bin/sh', '-c', 'echo "started on [$DISPLAY]"'], { encoding: 'utf8', env: { PATH: bin, HOME: dir, XDG_CONFIG_HOME: config, STUB: dir, DESKTOP_AFTER: after } });
    assert.deepEqual([result.status, result.stderr, result.stdout], [0, '', 'started on []\n']);
    return existsSync(waited) ? Number(readFileSync(waited, 'utf8')) : 0;
  };
  assert.equal(run(), 0, 'no sign-in start: no desktop is expected, so no wait');
  mkdirSync(path.join(config, 'autostart'), { recursive: true });
  writeFileSync(autostartFile(config, 'Autark'), '');
  assert.equal(run('3'), 3, 'the desktop came in the third round');
  assert.equal(run(), 90, 'only a login screen: the wait ends');
});
