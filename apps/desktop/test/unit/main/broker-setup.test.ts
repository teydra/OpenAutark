// The desktop broker's setup (main/broker-setup.ts). 01.12.2026: install.ps1 changes nothing and Windows is not asked
// before "Set up now" in Autark's dialog; after Later, a No, an expired prompt or a failure no start asks again for that
// broker build, and Settings' "Set up" asks again. The end of the script is read (exit 1223: the prompt got no Yes) and
// reported once (main forwards it to the runtime as 'broker.setup').
// 0.3.19 (23.11.2026): an exit 0 is "installed" only once a read-only `install.ps1 -Check` confirms it; PowerShell 5.1
// starts attached (never detached – without a console it ran nothing and exited 0) and without an inherited PSModulePath.
// A prompt left unanswered is ended after PROMPT_LIMIT_MS: 'unanswered' (0.3.28; declined before). broker-setup-0328.test.ts:
// one company at a time, an older broker that still runs.
// Owns: these assertions only. Never: UAC or a real service; on Windows two tests run powershell.exe against throwaway
// stub scripts in a temp folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BrokerSetupControl, DECLINED_EXIT, ELEVATED_LINE, PROMPT_LIMIT_MS, powershellEnv, setupResult, spawnOptions, type BrokerAnswer, type BrokerConsent, type BrokerSetup, type BrokerSetupDeps } from '../../../src/main/broker-setup.ts';
import type { BrokerStatus } from '../../../src/shared/api/desktop.ts';
import type { Settings } from '../../../src/shared/model/system.ts';

const ROOT = 'C:\\Users\\Jane Doe\\AppData\\Local\\Programs\\Autark\\resources\\app.asar';
const SCRIPT = 'C:\\Users\\Jane Doe\\AppData\\Local\\Programs\\Autark\\resources\\app.asar.unpacked\\resources\\broker\\install.ps1';
const EXE = 'C:\\Users\\Jane Doe\\AppData\\Local\\Programs\\Autark\\Autark.exe';
const BASE = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', SCRIPT];
const YES: BrokerConsent = { setUp: true, owner: '197622' };
const LATER: BrokerConsent = { setUp: false };

/** Long enough for every run and answer of one flow. */
const idle = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeChild extends EventEmitter {
  readonly stdout = new EventEmitter();
  killed = 0;
  kill() { this.killed++; }
}

function memory(first?: BrokerAnswer) {
  let value = first;
  const writes: BrokerAnswer[] = [];
  return { writes, read: () => value, write: (answer: BrokerAnswer) => { value = answer; writes.push(answer); } };
}

interface RigOptions extends Partial<BrokerSetupDeps> {
  /** The -Check runs' exit codes in order; the last one repeats. */
  checks?: number[];
  /** The setup runs' exit codes; 'open': Windows is still asking (the test ends it). */
  setups?: Array<number | 'open'>;
  answers?: Array<BrokerConsent | Promise<BrokerConsent>>;
}

function rig({ checks = [2], setups = [0], answers = [YES], ...patch }: RigOptions = {}) {
  const starts: Array<{ command: string; args: string[]; env: NodeJS.ProcessEnv; child: FakeChild }> = [];
  const lines: string[] = [];
  const reports: BrokerSetup[] = [];
  const shown: BrokerStatus[] = [];
  const asked = { times: 0 };
  const next = <T>(list: T[]): T => (list.length > 1 ? list.shift()! : list[0]!);
  const kept = memory();
  const deps: BrokerSetupDeps = {
    platform: 'win32', packaged: true, testMode: false, background: false, root: ROOT, exe: EXE,
    env: { SystemRoot: 'C:\\Windows' }, exists: (file) => file === SCRIPT, build: () => 'build-1', memory: kept, lock: { take: () => true, release: () => {} },
    consent: async () => { asked.times++; return next(answers); },
    start: (command, args, env) => {
      const child = new FakeChild();
      starts.push({ command, args, env, child });
      const code = args.includes('-Check') ? next(checks) : next(setups);
      if (code !== 'open') setImmediate(() => child.emit('exit', code, null));
      return child;
    },
    log: (line) => lines.push(line), report: (setup) => reports.push(setup), changed: (status) => shown.push(status), ...patch,
  };
  const control = new BrokerSetupControl(deps);
  return {
    control, deps, starts, lines, reports, shown, asked, kept,
    /** The runs that change something: everything but the read-only checks. */
    runs: () => starts.filter((start) => !start.args.includes('-Check')),
  };
}

test('the exit code tells installed, declined (1223) and failed apart', () => {
  assert.deepEqual(setupResult(0, SCRIPT), { state: 'installed', script: SCRIPT });
  assert.deepEqual(setupResult(DECLINED_EXIT, SCRIPT), { state: 'declined', script: SCRIPT });
  assert.equal(DECLINED_EXIT, 1223);
  assert.deepEqual(setupResult(1, SCRIPT), { state: 'failed', code: 1, script: SCRIPT });
  assert.deepEqual(setupResult(null, SCRIPT), { state: 'failed', script: SCRIPT }, 'ended without a code');
});

test('no start has Windows asked without "Set up now": Autark asks first, and until then the script only checks', async () => {
  let answer!: (consent: BrokerConsent) => void;
  const r = rig({ answers: [new Promise((resolve) => { answer = resolve; })] });
  void r.control.start();
  await idle();
  assert.equal(r.asked.times, 1);
  assert.deepEqual(r.starts.map((start) => start.args), [[...BASE, '-Check']], 'while the dialog is open');
  assert.deepEqual(r.control.status(), { state: 'asking' });
  assert.deepEqual(r.reports, []);
  answer(LATER);
  await idle();
  assert.deepEqual(r.runs(), [], 'Later runs nothing');
  assert.deepEqual(r.kept.writes, [{ build: 'build-1', answer: 'later' }]);
  assert.deepEqual(r.reports, [{ state: 'later', script: SCRIPT }]);
  assert.deepEqual(r.shown, [{ state: 'asking' }, { state: 'missing', why: 'later' }]);
});

test('"Set up now": one run with Autark.exe as the program Windows names and the clicked window as its owner; installed once -Check confirms', async () => {
  const r = rig({ checks: [2, 0] });
  await r.control.start();
  assert.equal(r.runs().length, 1);
  assert.equal(r.runs()[0]!.command, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.deepEqual(r.runs()[0]!.args, [...BASE, '-AppExe', EXE, '-PromptApp', EXE, '-OwnerWindow', '197622'], 'each path is one argument, spaces and all');
  assert.deepEqual(r.starts.map((start) => start.args.includes('-Check')), [true, false, true]);
  assert.deepEqual(r.shown, [{ state: 'asking' }, { state: 'waiting' }, { state: 'installed' }]);
  assert.deepEqual(r.reports, [{ state: 'installed', script: SCRIPT }]);
  assert.equal(r.lines.at(-1), 'desktop broker setup: installed and running');
  assert.deepEqual(r.kept.writes, [{ build: 'build-1', answer: 'asked' }], 'noted before Windows was asked');
});

for (const { name, checks, setups, why, code } of [
  { name: 'a No or an expired Windows prompt (1223)', checks: [2], setups: [1223], why: 'declined', code: undefined },
  { name: 'a failed script', checks: [2], setups: [1], why: 'failed', code: 1 },
  { name: 'an exit 0 the check does not confirm (0.3.18: old broker still running)', checks: [2, 2], setups: [0], why: 'failed', code: 2 },
] as const) {
  test(`${name} is ${why}, and neither a later start nor opening Settings asks again`, async () => {
    const first = rig({ checks: [...checks], setups: [...setups] });
    await first.control.start();
    await idle();
    assert.equal(first.asked.times, 1);
    assert.equal(first.runs().length, 1, 'no second try of its own');
    assert.deepEqual(first.control.status(), { state: 'missing', why });
    assert.deepEqual(first.reports, [{ state: why, ...(code === undefined ? {} : { code }), script: SCRIPT }]);
    await idle();
    const again = rig({ memory: first.kept });
    await again.control.start();
    again.control.status();
    again.control.status();
    await idle();
    assert.equal(again.asked.times, 0);
    assert.deepEqual(again.runs(), []);
    assert.deepEqual(again.control.status(), { state: 'missing', why });
    assert.deepEqual(again.reports, [{ state: why, script: SCRIPT }], 'said once, for the computer tools');
  });
}

test('a broker that would not stop (exit 4, D3CB074E) is failed, and the log says a Windows restart ends it', async () => {
  const r = rig({ checks: [2], setups: [4] });
  await r.control.start();
  await idle();
  assert.deepEqual(r.reports, [{ state: 'failed', code: 4, script: SCRIPT }]);
  assert.equal(r.lines.at(-1), 'desktop broker setup failed (exit 4, reason: service_stop_stuck): the running broker did not stop (its service, or a process it started); a restart of Windows ends it, then Settings › General sets it up');
});

test('after Later, and after an app that ended while Windows was asking, the next start asks nothing', async () => {
  for (const [answer, why] of [['later', 'later'], ['asked', 'declined']] as const) {
    const r = rig({ memory: memory({ build: 'build-1', answer }) });
    await r.control.start();
    assert.equal(r.asked.times, 0, answer);
    assert.deepEqual(r.runs(), []);
    assert.deepEqual(r.control.status(), { state: 'missing', why });
  }
});

test('a prompt nobody answers is ended after the limit: unanswered, shown in Settings, and not asked again', async () => {
  assert.equal(PROMPT_LIMIT_MS, 180_000);
  const r = rig({ setups: ['open'], promptLimitMs: 30 });
  void r.control.start();
  await idle();
  assert.deepEqual(r.control.status(), { state: 'waiting' });
  const child = r.runs()[0]!.child;
  await pause(80);
  await idle();
  assert.equal(child.killed, 1, 'the script that asked is ended, not left waiting');
  assert.deepEqual(r.control.status(), { state: 'missing', why: 'unanswered' });
  assert.deepEqual(r.reports, [{ state: 'unanswered', script: SCRIPT }]);
  assert.match(r.lines.at(-1)!, /^desktop broker setup: the Windows prompt got no answer in time.*: not answered within 0\.03 s, the request was ended$/);
  assert.deepEqual(r.kept.writes.at(-1), { build: 'build-1', answer: 'unanswered' });
  child.emit('exit', 0, null); // the ended process reports late: nothing changes
  await idle();
  assert.equal(r.reports.length, 1);
  const again = rig({ memory: r.kept });
  await again.control.start();
  assert.equal(again.asked.times, 0);
  assert.deepEqual(again.runs(), []);
});

test('once the prompt got its Yes the limit is off: a longer setup is waited for', async () => {
  const r = rig({ checks: [2, 0], setups: ['open'], promptLimitMs: 30 });
  const done = r.control.start();
  await idle();
  const child = r.runs()[0]!.child;
  child.stdout.emit('data', Buffer.from('AUTARK-ELE'));
  child.stdout.emit('data', Buffer.from('VATED\r\n'));
  await pause(80);
  assert.equal(child.killed, 0);
  assert.deepEqual(r.control.status(), { state: 'waiting' });
  child.emit('exit', 0, null);
  await done;
  assert.deepEqual(r.control.status(), { state: 'installed' });
});

test('a new broker build is asked about once; a broker that is current and running asks nothing', async () => {
  const update = rig({ build: () => 'build-2', memory: memory({ build: 'build-1', answer: 'declined' }), answers: [LATER] });
  await update.control.start();
  assert.equal(update.asked.times, 1);
  const installed = rig({ checks: [0] });
  await installed.control.start();
  assert.equal(installed.asked.times, 0);
  assert.deepEqual(installed.runs(), []);
  assert.deepEqual(installed.control.status(), { state: 'installed' });
  assert.deepEqual(installed.reports, [{ state: 'installed', script: SCRIPT }]);
  assert.deepEqual(installed.control.setUp(), { state: 'installed' }, 'nothing to set up');
  await idle();
  assert.equal(installed.starts.length, 1);
});

test('Settings "Set up" shows the dialog again, one at a time while it or the Windows prompt is open; Later there runs nothing', async () => {
  let answer!: (consent: BrokerConsent) => void;
  const r = rig({ memory: memory({ build: 'build-1', answer: 'declined' }), answers: [new Promise((resolve) => { answer = resolve; }), LATER], setups: ['open'] });
  await r.control.start();
  assert.equal(r.asked.times, 0);
  assert.deepEqual(r.control.setUp(), { state: 'asking' });
  assert.deepEqual(r.control.setUp(), { state: 'asking' });
  await idle();
  assert.equal(r.asked.times, 1);
  assert.equal(r.starts.length, 1, 'straight to the dialog: no second check delays it');
  answer(YES);
  await idle();
  assert.deepEqual(r.control.setUp(), { state: 'waiting' });
  assert.deepEqual(r.control.status(), { state: 'waiting' });
  await idle();
  assert.equal(r.asked.times, 1);
  assert.equal(r.starts.length, 2, 'no check and no second run while Windows asks');
  r.starts[1]!.child.emit('exit', DECLINED_EXIT, null);
  await idle();
  assert.deepEqual(r.shown.at(-1), { state: 'missing', why: 'declined' });
  r.control.setUp();
  await idle();
  assert.equal(r.asked.times, 2, 'the person may ask again');
  assert.equal(r.runs().length, 1, 'Later: no second run');
  assert.deepEqual(r.shown.at(-1), { state: 'missing', why: 'later' });
});

test('"Set up" before the first check checks, asks and runs', async () => {
  const r = rig({ background: true, checks: [2, 0] });
  r.control.setUp();
  await idle();
  assert.equal(r.asked.times, 1);
  assert.equal(r.runs().length, 1);
  assert.deepEqual(r.control.status(), { state: 'installed' });
});

test('a background start asks nothing; Settings there reads the state without asking', async () => {
  const r = rig({ background: true });
  await r.control.start();
  assert.deepEqual(r.starts, []);
  assert.deepEqual(r.control.status(), { state: 'checking' });
  await idle();
  assert.deepEqual(r.control.status(), { state: 'missing' });
  await idle();
  assert.equal(r.asked.times, 0);
  assert.deepEqual(r.runs(), []);
  assert.deepEqual(r.reports, []);
});

test('nothing runs and nothing is asked unpackaged, in test mode, off Windows or without the script', async () => {
  for (const patch of [{ packaged: false }, { testMode: true }, { platform: 'linux' }, { exists: () => false }]) {
    const r = rig(patch);
    await r.control.start();
    assert.deepEqual(r.control.status(), { state: 'unavailable' });
    assert.deepEqual(r.control.setUp(), { state: 'unavailable' });
    await idle();
    assert.deepEqual(r.starts, []);
    assert.equal(r.asked.times, 0);
    assert.deepEqual(r.reports, []);
  }
});

test('a dialog that went away with its window, or could not show, runs nothing and keeps no answer: the next start asks', async () => {
  const gone = rig({ answers: [{ setUp: false, unanswered: true }] });
  await gone.control.start();
  assert.deepEqual(gone.control.status(), { state: 'missing' });
  assert.deepEqual(gone.kept.writes, []);
  assert.deepEqual(gone.runs(), []);
  const broken = rig({ consent: async () => { throw new Error('no window'); } });
  await broken.control.start();
  assert.deepEqual(broken.shown.at(-1), { state: 'missing', why: 'failed' });
  assert.deepEqual(broken.kept.writes, []);
  assert.deepEqual(broken.runs(), []);
  assert.equal(broken.lines.at(-1), 'desktop broker setup failed (reason: internal_error)', 'the error\'s own words stay out of the log');
});

test('a check that cannot run asks nothing; a check that errs leads to an asked setup', async () => {
  for (const start of [() => undefined, () => { throw new Error('no handles'); }]) {
    const r = rig({ start });
    await r.control.start();
    assert.equal(r.asked.times, 0);
    assert.deepEqual(r.reports, [{ state: 'failed', script: SCRIPT }]);
    assert.equal(r.lines.at(-1), 'desktop broker setup failed (reason: powershell_not_started)');
  }
  const errs = rig({ checks: [1, 0] });
  await errs.control.start();
  assert.equal(errs.asked.times, 1);
  assert.ok(errs.lines.includes('desktop broker check ended with exit 1; a new setup may repair it'));
});

test('PowerShell 5.1 gets the app\'s environment without an inherited PSModulePath, in any spelling, for setup and check', async () => {
  const pwsh7 = 'C:\\Users\\me\\Documents\\PowerShell\\Modules;C:\\Program Files\\PowerShell\\Modules;C:\\Program Files\\PowerShell\\7\\Modules';
  const r = rig({ checks: [2, 0], env: { SystemRoot: 'C:\\Windows', PSModulePath: pwsh7, psmodulepath: pwsh7, Path: 'C:\\Windows\\System32', ProgramData: 'C:\\ProgramData' } });
  await r.control.start();
  assert.equal(r.starts.length, 3);
  for (const { env } of r.starts) {
    assert.deepEqual(Object.keys(env).filter((key) => key.toLowerCase() === 'psmodulepath'), []);
    assert.equal(env.Path, 'C:\\Windows\\System32', 'everything else stays');
    assert.equal(env.SystemRoot, 'C:\\Windows');
  }
  assert.ok(r.deps.env!.PSModulePath, "the app's own environment is left as it was");
  assert.deepEqual(powershellEnv({ PSMODULEPATH: 'x', TEMP: 't' }), { TEMP: 't' });
});

test('the script starts hidden and never detached: Windows PowerShell without a console runs nothing and exits 0', () => {
  const env = { SystemRoot: 'C:\\Windows' };
  const options = spawnOptions(env);
  assert.notEqual(options.detached, true);
  assert.equal(options.windowsHide, true);
  assert.equal(options.stdio, 'ignore');
  assert.equal(options.env, env);
});

test('the installer answers a No at the Windows prompt with exit 1223, reads the elevated exit code and never asks twice', () => {
  const script = readFileSync(path.join('resources', 'broker', 'install.ps1'), 'utf8');
  assert.match(script, /\$elevate\.Verb = 'runas'/);
  assert.match(script, /\[Diagnostics\.Process\]::Start\(\$elevate\)/);
  assert.match(script, /NativeErrorCode -eq 1223\) \{ exit 1223 \}/);
  assert.match(script, /\$process\.WaitForExit\(\)\r?\n\s*exit \$process\.ExitCode/);
  const said = script.indexOf(`[Console]::Out.WriteLine('${ELEVATED_LINE}')`);
  assert.ok(said > script.indexOf('exit 1223') && said < script.indexOf('$process.WaitForExit()'), 'said only after the Yes, before the wait');
  assert.match(script, /if \(\$Check\) \{ if \(\$oldParts -and \$old\.State -eq 'Running'\) \{ exit 3 \}; exit 2 \}/, 'the check the setup confirms with exits 2 for a missing or outdated broker, 3 while an older one runs');
  assert.match(script, /if \(-not \$admin\) \{\r?\n\s*if \(\$Elevated\) \{ throw /, 'an elevated run without rights ends instead of asking again');
  assert.match(script, /\$elevate = New-ElevationStart \$PSCommandPath \$UserSid \$AppExe -Uninstall:\$Uninstall -PromptApp \$PromptApp -OwnerWindow \$OwnerWindow/);
});

/** Runs a start with the real spawn against a stub install.ps1 in a temp app folder whose path holds spaces. */
async function realRun(stub: string, env: NodeJS.ProcessEnv, exe: string, promptLimitMs?: number) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark broker setup '));
  const broker = path.join(dir, 'resources', 'app.asar.unpacked', 'resources', 'broker');
  mkdirSync(broker, { recursive: true });
  writeFileSync(path.join(broker, 'install.ps1'), stub);
  const lines: string[] = [];
  const reports: BrokerSetup[] = [];
  const control = new BrokerSetupControl({
    platform: 'win32', packaged: true, testMode: false, background: false, root: path.join(dir, 'resources', 'app.asar'), exe,
    env, consent: async () => YES, memory: memory(), build: () => 'build-1', lock: { take: () => true, release: () => {} }, log: (line) => lines.push(line), report: (setup) => reports.push(setup), promptLimitMs,
  });
  const alive = setInterval(() => {}, 1_000); // the children are unref'd
  try { await control.start(); } finally { clearInterval(alive); }
  return { reports, lines, broker, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

test('on Windows, the real start checks, runs the script with whole paths, confirms it and hands PowerShell no PSModulePath', { skip: process.platform !== 'win32' ? 'powershell.exe' : undefined, timeout: 180_000 }, async () => {
  const env = { ...powershellEnv(process.env), PSModulePath: 'C:\\sentinel-pwsh7\\Modules' };
  const exe = 'C:\\Program Files\\Autark Test\\Autark.exe';
  const head = 'param([switch]$Check, [string]$AppExe, [string]$PromptApp, [long]$OwnerWindow)';
  const good = await realRun([
    head,
    '$marker = Join-Path $PSScriptRoot "ran.txt"',
    'if ($Check) { if (Test-Path -LiteralPath $marker) { exit 0 } else { exit 2 } }',
    'Set-Content -LiteralPath $marker -Value "$AppExe|$PromptApp|$OwnerWindow|$env:PSModulePath"',
    'exit 0',
  ].join('\r\n'), env, exe);
  try {
    assert.ok(existsSync(path.join(good.broker, 'ran.txt')), `the script really ran (${good.lines.join(' | ')})`);
    const [appExe, promptApp, owner, modulePath] = readFileSync(path.join(good.broker, 'ran.txt'), 'utf8').trim().split('|');
    assert.deepEqual([appExe, promptApp, owner], [exe, exe, '197622']);
    assert.doesNotMatch(modulePath!, /sentinel-pwsh7/i, 'PowerShell 5.1 built its own module path');
    assert.deepEqual(good.reports, [{ state: 'installed', script: path.join(good.broker, 'install.ps1') }]);
  } finally { good.remove(); }

  const declined = await realRun(`${head}\r\nif ($Check) { exit 2 }\r\nexit 1223`, env, exe);
  try {
    assert.deepEqual(declined.reports, [{ state: 'declined', script: path.join(declined.broker, 'install.ps1') }]);
  } finally { declined.remove(); }
});

test('on Windows, a real script waiting at its prompt is ended at the limit, and one that was answered is waited for', { skip: process.platform !== 'win32' ? 'powershell.exe' : undefined, timeout: 180_000 }, async () => {
  const env = powershellEnv(process.env);
  const head = 'param([switch]$Check, [string]$AppExe, [string]$PromptApp, [long]$OwnerWindow)\r\n$marker = Join-Path $PSScriptRoot "ran.txt"\r\nif ($Check) { if (Test-Path -LiteralPath $marker) { exit 0 } else { exit 2 } }';
  const limit = 20_000; // PowerShell's own start counts too
  const open = await realRun(`${head}\r\nStart-Sleep -Seconds 60\r\nSet-Content -LiteralPath $marker -Value late\r\nexit 0`, env, 'C:\\Autark\\Autark.exe', limit);
  try {
    assert.deepEqual(open.reports, [{ state: 'unanswered', script: path.join(open.broker, 'install.ps1') }]);
    assert.match(open.lines.at(-1)!, /not answered within 20 s, the request was ended$/);
    assert.equal(existsSync(path.join(open.broker, 'ran.txt')), false);
  } finally { open.remove(); }
  const answered = await realRun(`${head}\r\n[Console]::Out.WriteLine('${ELEVATED_LINE}'); [Console]::Out.Flush()\r\nStart-Sleep -Seconds 23\r\nSet-Content -LiteralPath $marker -Value done\r\nexit 0`, env, 'C:\\Autark\\Autark.exe', limit);
  try {
    assert.deepEqual(answered.reports, [{ state: 'installed', script: path.join(answered.broker, 'install.ps1') }], answered.lines.join(' | '));
  } finally { answered.remove(); }
});

test('the question waits for the first company: nothing before the first run is done, then one check and one question', async () => {
  const r = rig({ answers: [LATER] });
  r.control.heard({ onboarding: { completed: false, step: 'ai' } });
  await idle();
  assert.deepEqual([r.asked.times, r.starts.length], [0, 0], 'the terms are open, or no company is here yet');
  r.control.heard({ onboarding: { completed: true, step: 'done' } });
  await idle();
  assert.deepEqual([r.asked.times, r.starts.length], [1, 1]);
  r.control.heard({ onboarding: { completed: true, step: 'done' } });
  await idle();
  assert.deepEqual([r.asked.times, r.starts.length], [1, 1], 'later settings start nothing');
  const main = readFileSync(new URL('../../../src/main/desktop.ts', import.meta.url), 'utf8');
  assert.match(main, /broker\.heard\(next\)/);
  assert.doesNotMatch(main, /broker\.start\(/);
});

test('Secure mode has no use for the broker: a start does not ask for it, Settings still does, and an older one is updated', async () => {
  const secure = { onboarding: { completed: true, step: 'done' }, security: { mode: 'secure' } } as Settings;
  const r = rig({ checks: [2, 2, 0] });
  r.control.heard(secure);
  await idle();
  assert.equal(r.asked.times, 0);
  assert.equal(r.control.status().state, 'missing');
  await r.control.setUp();
  await idle();
  assert.equal(r.asked.times, 1);
  assert.equal(r.runs().length, 1);
  const older = rig({ checks: [3], answers: [LATER] });
  older.control.heard(secure);
  await idle();
  assert.equal(older.asked.times, 1, 'a broker that is there is kept up to date');
});