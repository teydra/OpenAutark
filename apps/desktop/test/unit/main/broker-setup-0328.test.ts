// 0.3.28 (02.12.2026, task_ny1zxv2y, merged with task_gvdwtm49/#99): main/broker-setup.ts after the rebase. At most one
// Windows prompt, and only after Autark's dialog: a --background start never asks (#99 had it ask Windows without a
// dialog); one company of this PC at a time (two companies started together show one dialog, the other reads its
// answer); an older broker that still runs after an update is "older" – Settings says "Broker update available" and the
// dialog says "Update now" – until an update is confirmed.
// Owns: these assertions only. Never: UAC, a real service, a real lock folder or a real dialog.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { CHECK_OLDER_EXIT, BrokerSetupControl, type BrokerAnswer, type BrokerConsent, type BrokerSetupDeps } from '../../../src/main/broker-setup.ts';
import { BROKER_DIALOG, BROKER_UPDATE_DIALOG, askForBroker } from '../../../src/main/broker-consent.ts';
import type { BrokerStatus } from '../../../src/shared/api/desktop.ts';

const ROOT = 'C:\\Autark\\resources\\app.asar';
const SCRIPT = 'C:\\Autark\\resources\\app.asar.unpacked\\resources\\broker\\install.ps1';
const idle = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };

/** One answer file and one lock, as every company of one Windows user shares them. */
function shared() {
  let answer: BrokerAnswer | undefined;
  const lock = { held: false, take() { if (lock.held) return false; lock.held = true; return true; }, release() { lock.held = false; } };
  return { lock, memory: { read: () => answer, write: (next: BrokerAnswer) => { answer = next; } } };
}

function company(pc: ReturnType<typeof shared>, { checks = [2], setups = [0], consent, ...patch }: Partial<BrokerSetupDeps> & { checks?: number[]; setups?: number[] } = {}) {
  const runs: string[][] = [];
  const asked: boolean[] = [];
  const shown: BrokerStatus[] = [];
  const lines: string[] = [];
  const next = (list: number[]) => (list.length > 1 ? list.shift()! : list[0]!);
  const control = new BrokerSetupControl({
    platform: 'win32', packaged: true, testMode: false, background: false, root: ROOT, exe: 'C:\\Autark\\Autark.exe',
    env: { SystemRoot: 'C:\\Windows' }, exists: (file) => file === SCRIPT, build: () => 'build-2', lock: pc.lock, memory: pc.memory,
    consent: consent ?? (async (older) => { asked.push(older); return { setUp: false }; }),
    start: (_command, args) => {
      runs.push(args);
      const child = new EventEmitter();
      const code = next(args.includes('-Check') ? checks : setups);
      setImmediate(() => child.emit('exit', code, null));
      return child;
    },
    log: (line) => lines.push(line), changed: (status) => shown.push(status), ...patch,
  });
  return { control, runs, asked, shown, lines, setUps: () => runs.filter((args) => !args.includes('-Check')) };
}

test('a --background start asks nothing and starts nothing – unlike #99, no Windows prompt comes without the dialog', async () => {
  const pc = shared();
  const quiet = company(pc, { background: true });
  await quiet.control.start();
  await idle();
  assert.deepEqual(quiet.runs, [], 'not even the read-only check');
  assert.deepEqual(quiet.asked, []);
  assert.equal(pc.lock.held, false);
});

test('two companies started together show one dialog; the second reads the answer and asks nothing', async () => {
  const pc = shared();
  let answer!: (consent: BrokerConsent) => void;
  const first = company(pc, { consent: () => new Promise((resolve) => { answer = resolve; }) });
  const second = company(pc);
  void first.control.start();
  await idle();
  assert.equal(pc.lock.held, true, 'the first company\'s dialog is open');
  await second.control.start();
  assert.deepEqual(second.asked, [], 'no second dialog');
  assert.deepEqual(second.setUps(), []);
  assert.ok(second.lines.includes('desktop broker setup left to another company of this PC, which asks the person now'));
  answer({ setUp: false });
  await idle();
  assert.equal(pc.lock.held, false, 'released after the answer');
  const later = company(pc);
  await later.control.start();
  assert.deepEqual(later.asked, [], 'the first company\'s Later stands for every company of this user');
  assert.deepEqual(later.control.status(), { state: 'missing', why: 'later' });
});

test('the lock is freed however the setup ends, also when the dialog throws', async () => {
  const pc = shared();
  const broken = company(pc, { consent: async () => { throw new Error('no window'); } });
  await broken.control.start();
  assert.equal(pc.lock.held, false);
  const declined = company(pc, { consent: async () => ({ setUp: true, owner: '1' }), setups: [1223] });
  declined.control.setUp();
  await idle();
  assert.equal(declined.setUps().length, 1);
  assert.equal(pc.lock.held, false);
});

test('an older broker that still runs (-Check exit 3) is offered as an update, in the dialog and in Settings', async () => {
  assert.equal(CHECK_OLDER_EXIT, 3);
  const pc = shared();
  const c = company(pc, { checks: [CHECK_OLDER_EXIT] });
  await c.control.start();
  assert.deepEqual(c.asked, [true], 'the dialog is told it is an update');
  assert.deepEqual(c.control.status(), { state: 'missing', why: 'later', older: true });
  assert.ok(!c.lines.some((line) => line.includes('ended with exit 3')), 'an older broker is no failure');
  const missing = company(shared());
  await missing.control.start();
  assert.deepEqual(missing.asked, [false]);
  assert.deepEqual(missing.control.status(), { state: 'missing', why: 'later' });
});

test('after a confirmed update the broker is current: "older" goes', async () => {
  const c = company(shared(), { checks: [CHECK_OLDER_EXIT, 0], consent: async () => ({ setUp: true, owner: '1' }) });
  await c.control.start();
  assert.deepEqual(c.shown.map((status) => status.older === true), [true, true, false]);
  assert.deepEqual(c.control.status(), { state: 'installed' });
});

test('the dialog for an older broker says Update; both name the Windows prompt, the purpose and that it can be skipped', async () => {
  for (const box of [BROKER_DIALOG, BROKER_UPDATE_DIALOG]) {
    assert.match(String(box.detail), /^Windows will ask once for permission to (install|update) the desktop broker, which lets agents in Trust AI mode operate the lock screen and Windows prompts\. You can skip this and (set it up|update it) later in Settings › General\.$/);
    assert.equal(box.cancelId, 1, 'Escape and the close box are Later');
  }
  assert.deepEqual(BROKER_UPDATE_DIALOG.buttons, ['Update now', 'Later']);
  assert.equal(BROKER_UPDATE_DIALOG.message, 'Update the desktop broker?');
  const handle = Buffer.alloc(8);
  const window = { getNativeWindowHandle: () => handle, isDestroyed: () => false };
  const boxes: unknown[] = [];
  const dialog = { showMessageBox: async (_parent: unknown, box: unknown) => { boxes.push(box); return { response: 1 }; } };
  await askForBroker({ show: () => {}, browserWindow: window }, dialog, true);
  await askForBroker({ show: () => {}, browserWindow: window }, dialog);
  assert.deepEqual(boxes, [BROKER_UPDATE_DIALOG, BROKER_DIALOG]);
});
