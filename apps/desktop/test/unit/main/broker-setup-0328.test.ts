// 02.12.2026 (task_gvdwtm49, main/broker-setup.ts): after the 0.3.26 and 0.3.27 updates the service kept the old broker
// image – a --background start never reconciled, and the Windows prompt of the start after the update waited minimised in
// the taskbar of a locked PC. These cases: a --background start reconciles; one company at a time; the shown window's
// handle reaches install.ps1 (-OwnerWindow), which hands it to Windows as the request's owner; a prompt nobody answers ends
// after PROMPT_WAIT_MS as 'unanswered' (its PowerShell stopped); declined, unanswered or failed bring a message whose
// Try again asks once more from the shown window.
// Owns: these assertions only. Never: UAC, a real service or a real dialog.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  PROMPT_WAIT_MS, brokerNotice, ownerArgs, setupBroker, superviseBroker, windowHandle, type BrokerNotice, type BrokerSetup, type BrokerSetupDeps,
} from '../../../src/main/broker-setup.ts';

const ROOT = 'C:\\Users\\me\\AppData\\Local\\Programs\\Autark\\resources\\app.asar';
const SCRIPT = 'C:\\Users\\me\\AppData\\Local\\Programs\\Autark\\resources\\app.asar.unpacked\\resources\\broker\\install.ps1';

type Child = EventEmitter & { killed: number; kill(): void };

function rig(patch: Partial<BrokerSetupDeps> = {}) {
  const children: Child[] = [];
  const starts: string[][] = [];
  const reports: BrokerSetup[] = [];
  const lines: string[] = [];
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
  const lock = { held: false, takes: 0, take() { this.takes++; if (this.held) return false; this.held = true; return true; }, release() { this.held = false; } };
  const deps: BrokerSetupDeps = {
    platform: 'win32', packaged: true, testMode: false, root: ROOT, exe: 'C:\\Autark\\Autark.exe',
    env: { SystemRoot: 'C:\\Windows' }, exists: (file) => file === SCRIPT, lock,
    start: (_command, args) => {
      starts.push(args);
      const child = Object.assign(new EventEmitter(), { killed: 0, kill() { child.killed++; } }) as Child;
      children.push(child);
      return child;
    },
    setTimer: (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer; },
    clearTimer: (handle) => { (handle as { cleared: boolean }).cleared = true; },
    log: (line) => lines.push(line), report: (setup) => reports.push(setup), ...patch,
  };
  return { deps, children, starts, reports, lines, timers, lock };
}

test('a start without a window (--background: the launcher, the companies an update woke) reconciles the broker too', () => {
  const r = rig();
  assert.equal(setupBroker(r.deps), true, 'before 0.3.28 a --background start returned here without a setup');
  assert.equal(r.starts.length, 1);
  assert.deepEqual(r.starts[0]!.slice(-2), ['-AppExe', 'C:\\Autark\\Autark.exe'], 'no window: no -OwnerWindow');
});

test('the shown window\'s handle reaches install.ps1 as -OwnerWindow; only a plain positive number passes', () => {
  const r = rig({ ownerWindow: '1312834' });
  setupBroker(r.deps);
  assert.deepEqual(r.starts[0]!.slice(-4), ['-AppExe', 'C:\\Autark\\Autark.exe', '-OwnerWindow', '1312834']);
  for (const bad of ['0', '-5', '12 & calc', '', undefined, '1'.repeat(21)]) assert.deepEqual(ownerArgs(bad), [], String(bad));
  r.children[0]!.emit('exit', 0);
  assert.ok(!r.starts[1]!.includes('-OwnerWindow'), 'the read-only check asks nobody');
});

test('install.ps1 makes the asking window the owner of its Windows prompt', () => {
  const script = readFileSync(path.join('resources', 'broker', 'install.ps1'), 'utf8');
  assert.match(script, /\[long\]\$OwnerWindow = 0\)/);
  assert.match(script, /if \(\$OwnerWindow -gt 0\) \{ \$elevate\.ErrorDialog = \$true; \$elevate\.ErrorDialogParentHandle = \[IntPtr\]\$OwnerWindow \}/);
  assert.ok(script.indexOf('ErrorDialogParentHandle') < script.indexOf('[Diagnostics.Process]::Start($elevate)'), 'set before the request');
});

test('a native window handle (8 or 4 bytes, little-endian) becomes its decimal number; none or 0 is no owner', () => {
  const eight = Buffer.alloc(8); eight.writeBigUInt64LE(0x1408a2n);
  assert.equal(windowHandle(eight), String(0x1408a2));
  const four = Buffer.alloc(4); four.writeUInt32LE(0x2203c4);
  assert.equal(windowHandle(four), String(0x2203c4));
  assert.equal(windowHandle(Buffer.alloc(8)), undefined);
  assert.equal(windowHandle(undefined), undefined);
  assert.equal(windowHandle(null), undefined);
});

test('a Windows prompt nobody answers ends after PROMPT_WAIT_MS as unanswered: its PowerShell is stopped, reported once', () => {
  const r = rig();
  setupBroker(r.deps);
  assert.equal(r.timers.length, 1);
  assert.equal(r.timers[0]!.ms, PROMPT_WAIT_MS);
  assert.equal(PROMPT_WAIT_MS, 5 * 60_000);
  assert.equal(r.reports.length, 0, 'still waiting for the answer');
  r.timers[0]!.fn();
  assert.equal(r.children[0]!.killed, 1);
  assert.deepEqual(r.reports, [{ state: 'unanswered', script: SCRIPT }]);
  assert.match(r.lines.at(-1)!, /the Windows prompt got no answer in time.*: no answer within 5 minutes$/);
  r.children[0]!.emit('exit', null);
  assert.equal(r.reports.length, 1, 'the killed PowerShell\'s end says nothing more');
  assert.equal(r.lock.held, false, 'the next try may run');
});

test('an answer in time clears the wait', () => {
  const r = rig();
  setupBroker(r.deps);
  r.children[0]!.emit('exit', 1223);
  assert.equal(r.timers[0]!.cleared, true);
  assert.deepEqual(r.reports, [{ state: 'declined', script: SCRIPT }]);
});

test('one setup at a time on this PC: a second company starts none while the first runs, and may after it ended', () => {
  const first = rig();
  const second = rig({ lock: first.lock });
  assert.equal(setupBroker(first.deps), true);
  assert.equal(setupBroker(second.deps), false, 'before 0.3.28 every company asked Windows at once');
  assert.equal(second.starts.length, 0);
  assert.match(second.lines.at(-1)!, /left to another company/);
  first.children[0]!.emit('exit', 2);
  assert.equal(setupBroker(second.deps), true);
  const failedStart = rig({ start: () => { throw new Error('EPERM'); } });
  assert.equal(setupBroker(failedStart.deps), false);
  assert.equal(failedStart.lock.held, false, 'a start that throws frees the lock');
});

test('the message: declined, unanswered and failed say what happened and ask for Try again; installed says nothing', () => {
  assert.equal(brokerNotice({ state: 'installed', script: SCRIPT }), undefined);
  const unanswered = brokerNotice({ state: 'unanswered', script: SCRIPT })!;
  assert.equal(unanswered.message, 'Autark\'s desktop helper is not up to date');
  assert.match(unanswered.detail, /^Windows asked for permission to update it, and nobody answered within 5 minutes\. .*Click Try again and answer Yes in the Windows prompt\.$/);
  assert.match(brokerNotice({ state: 'declined', script: SCRIPT })!.detail, /^Windows asked for permission to update it and got No\./);
  assert.match(brokerNotice({ state: 'failed', code: 3, script: SCRIPT })!.detail, /^Its setup failed \(exit code 3\)\./);
});

function prompt(answers: boolean[], owner = '777') {
  const asked: BrokerNotice[] = [];
  return { asked, ask: (notice: BrokerNotice) => { asked.push(notice); return Promise.resolve(answers.shift() ?? false); }, owner: () => owner };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('Try again runs the setup once more from the shown window; Later leaves it; installed asks nothing', async () => {
  const r = rig();
  const p = prompt([true, false]);
  assert.equal(superviseBroker(r.deps, p), true);
  r.timers[0]!.fn(); // nobody answered Windows
  await settle();
  assert.equal(p.asked.length, 1);
  assert.equal(r.reports[0]!.state, 'unanswered', 'the runtime hears it as before');
  assert.equal(r.starts.length, 2, 'Try again');
  assert.deepEqual(r.starts[1]!.slice(-2), ['-OwnerWindow', '777'], 'asked from the shown window');
  r.children[1]!.emit('exit', 1223);
  await settle();
  assert.equal(p.asked.length, 2);
  assert.equal(r.starts.length, 2, 'Later: no third try');
  const ok = rig();
  const quiet = prompt([true]);
  superviseBroker(ok.deps, quiet);
  ok.children[0]!.emit('exit', 0);
  ok.children[1]!.emit('exit', 0);
  await settle();
  assert.deepEqual(quiet.asked, []);
  assert.deepEqual(ok.reports, [{ state: 'installed', script: SCRIPT }]);
});
