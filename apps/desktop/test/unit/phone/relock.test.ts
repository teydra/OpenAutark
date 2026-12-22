// A phone found locked is locked again after the work (2.1.98): who holds it, the life signs, the end – in the rule itself, over the
// Autark app and over ADB. What the phone does with them is proven in apps/android (RelockRuleTest) and on emulators.
// Owns: these assertions. Never: a real phone, adb or a real timer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AdbPhone, type ExecResult } from '../../../src/runtime/phone/adb.ts';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { BEAT_MS, HeldPhones, QUIET_BEATS } from '../../../src/runtime/phone/relock.ts';
import type { PhoneUseRequest } from '../../../src/shared/api/methods-phone.ts';
import { recordingBus } from '../devices/fakes.ts';
import { MemoryLogger } from '../fakes.ts';
import { DEVICES, sentTo } from './fakes.ts';

const PHONE = 'dev_phone0000001';
const PIXEL = '192.168.1.20:37099';
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Timers that run when the test says how much time went by. */
class Clock {
  private now = 0;
  private next = 1;
  readonly pending = new Map<number, { fn: () => void; at: number }>();
  set(fn: () => void, ms: number): unknown { const id = this.next++; this.pending.set(id, { fn, at: this.now + ms }); return id; }
  clear(handle: unknown): void { this.pending.delete(handle as number); }
  async pass(ms: number): Promise<void> {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.pending].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.pending.delete(due[0]);
      this.now = due[1].at;
      due[1].fn();
      await tick();
    }
    this.now = end;
  }
}

test('a held phone gets a life sign every 20 s; a no, the run\'s end and five quiet minutes end them', async () => {
  const clock = new Clock();
  const held = new HeldPhones(clock);
  let signs = 0;
  let answer: boolean | undefined | Error = true;
  const beat = async () => { signs += 1; if (answer instanceof Error) throw answer; return answer; };
  held.hold('A', 'run_1', beat);
  await clock.pass(BEAT_MS * 2);
  assert.equal(signs, 2);
  for (const lost of [undefined, new Error('not reached')]) { answer = lost; await clock.pass(BEAT_MS); }
  assert.deepEqual([signs, held.has('A')], [4, true], 'a phone that is not reached now is tried again');
  answer = false;
  await clock.pass(BEAT_MS * 3);
  assert.deepEqual([signs, held.has('A')], [5, false], 'the phone is not held any more: it was asked once');

  answer = true;
  held.hold('A', 'run_1', beat);
  await clock.pass(BEAT_MS * (QUIET_BEATS - 1));
  held.hold('A', 'run_1', beat); // a step: five minutes more
  await clock.pass(BEAT_MS * (QUIET_BEATS - 1));
  assert.equal(held.has('A'), true);
  await clock.pass(BEAT_MS * 5);
  assert.equal(held.has('A'), false, 'a run that does nothing there leaves no phone open');
  assert.equal(signs, 5 + 2 * QUIET_BEATS - 1);

  held.hold('A', 'run_1', beat);
  held.hold('B', 'run_1', beat);
  held.hold('A', 'run_2', beat);
  assert.deepEqual(held.over('run_1'), ['B'], 'the run that stepped last holds a phone');
  assert.deepEqual([held.has('A'), clock.pending.size], [true, 1]);
  held.close();
  assert.deepEqual([held.has('A'), clock.pending.size], [false, 0]);
});

function appRig() {
  const { bus } = recordingBus();
  const clock = new Clock();
  const phones = new AppPhones({ bus, devices: () => [{ id: PHONE, name: 'Pixel 8' } as never], timers: clock });
  const requests: PhoneUseRequest[] = [];
  let relock = true;
  bus.on('phoneUse.request', (request) => {
    requests.push(request);
    if (request.op === 'done') return;
    queueMicrotask(() => bus.emit('phoneUse.reply', { deviceId: PHONE, id: request.id, result: request.op === 'alive' ? { relock } : { key: 'back', ...(relock ? { relock } : {}) } }));
  });
  bus.emit('phoneUse.attached', { deviceId: PHONE, on: true, model: 'Pixel 8', ready: true });
  return { bus, phones, clock, ops: () => requests.splice(0).map((request) => [request.op, request.job, request.args]), relock: (on: boolean) => { relock = on; } };
}

test('app: a step on a phone found locked starts the life signs, the idle "done" leaves them, the run\'s end locks', async () => {
  const h = appRig();
  await h.phones.key(undefined, 'back', { job: 'run_1' });
  await h.clock.pass(BEAT_MS * 2);
  assert.deepEqual(h.ops(), [['key', 'run_1', { key: 'back' }], ['done', 'run_1', {}], ['alive', 'run_1', {}], ['alive', 'run_1', {}]], 'idle for 15 s is not the end of the run');
  h.bus.emit('run.upserted', { id: 'run_1', status: 'running' } as never);
  h.bus.emit('run.upserted', { id: 'run_2', status: 'done' } as never);
  assert.deepEqual(h.ops(), []);
  h.bus.emit('run.upserted', { id: 'run_1', status: 'interrupted' } as never); // stopped in the middle
  assert.deepEqual(h.ops(), [['done', 'run_1', { over: true }]]);
  await h.clock.pass(BEAT_MS * 3);
  assert.deepEqual(h.ops(), [], 'no sign after the end');
});

test('app: no life signs for a phone found open, after its "no", or once this PC stops', async () => {
  const h = appRig();
  h.relock(false);
  await h.phones.key(undefined, 'back', { job: 'run_1' });
  await h.clock.pass(BEAT_MS * 2);
  assert.deepEqual(h.ops().map(([op]) => op), ['key', 'done']);
  h.relock(true);
  await h.phones.key(undefined, 'back', { job: 'run_1' });
  h.relock(false); // the person has the phone back
  await h.clock.pass(BEAT_MS * 4);
  assert.deepEqual(h.ops().map(([op]) => op), ['key', 'done', 'alive']);
  h.relock(true);
  await h.phones.key(undefined, 'back', { job: 'run_1' });
  h.ops();
  h.phones.stop();
  await h.clock.pass(BEAT_MS * 4);
  assert.deepEqual(h.ops(), [], 'the phone locks by itself then');
});

/** AdbPhone over a pretend phone whose lock screen shows while `locked`; `shell` holds what went to it. */
function adbRig() {
  const { bus } = recordingBus();
  const clock = new Clock();
  const at = { locked: true, watch: true, awake: true, lockIn: 0 };
  const shell: string[] = [];
  const exec = async (_command: string, line: string[], options?: { stdin?: string }): Promise<ExecResult> => {
    const args = sentTo(line, options);
    const out = (text: string) => ({ code: 0, stdout: Buffer.from(text), stderr: '' });
    if (args[0] === 'devices') return out(DEVICES);
    const command = args.slice(3).join(' ');
    if (command.includes('dumpsys -t 2 power')) return out(`mWakefulness=${at.awake ? 'Awake' : 'Asleep'}\n  KeyguardServiceDelegate\n   showing=${at.locked}\nAutarkWindowFocus:\nmCurrentFocus=Window{abc u0 com.example/.Main}`);
    shell.push(command);
    if (command.endsWith('KEYCODE_SLEEP')) { at.awake = false; if (at.lockIn-- === 0) at.locked = true; }
    return out(command.startsWith('if dumpsys') ? (at.locked ? 'autark-relock\n' : '') : command.includes('kill -0') && !command.includes('echo over') && at.watch ? 'autark-relock\n' : '');
  };
  const phone = new AdbPhone({ log: new MemoryLogger(), exec, bus, timers: clock, finder: { find: async () => ({ command: 'adb', prefixArgs: [], path: 'adb' }) } });
  return { bus, clock, phone, at, sent: () => shell.splice(0) };
}

test('ADB: a run\'s step brings its watch along, which locks a phone the step unlocked; a step without a run is as before', async () => {
  const h = adbRig();
  await h.phone.key(PIXEL, 'back');
  assert.deepEqual(h.sent(), ['input keyevent KEYCODE_BACK']);
  await h.phone.swipe(PIXEL, { x: 1, y: 2 }, { x: 3, y: 4 }, 2_100, { job: 'run_1' });
  const sent = h.sent().at(-1)!;
  assert.match(sent, /^if dumpsys -t 2 window policy \| grep .* then nohup setsid sh -c .* autark-relock 8 >\/dev\/null 2>&1 <\/dev\/null & echo autark-relock; fi; input swipe 1 2 3 4 2100$/s, 'only while the lock screen shows, beside the step, 5 s longer than it');
  assert.match(sent, /input keyevent KEYCODE_SLEEP/);
});

test('ADB: the watch gets a sign every 20 s and is told the run\'s end; without a watch the signs stop', async () => {
  const h = adbRig();
  await h.phone.key(PIXEL, 'back', { job: 'run_1' });
  h.sent();
  h.at.locked = false; // the run unlocked it
  await h.phone.key(PIXEL, 'home', { job: 'run_1' });
  assert.match(h.sent()[0]!, /input keyevent KEYCODE_HOME$/);
  await h.clock.pass(BEAT_MS * 2);
  const signs = h.sent();
  assert.equal(signs.length, 2);
  for (const sign of signs) assert.match(sign, /kill -0 .*\/proc\/uptime.*mv -f \$P\.new \$P/s);
  h.bus.emit('run.upserted', { id: 'run_1', status: 'failed' } as never);
  await tick();
  assert.match(h.sent().join('\n'), /kill -0 .*echo over >\$P; .* \|\| input keyevent KEYCODE_SLEEP/s);
  await h.clock.pass(BEAT_MS * 3);
  assert.deepEqual(h.sent(), []);

  h.at.locked = true;
  await h.phone.key(PIXEL, 'back', { job: 'run_2' });
  h.at.watch = false; // the person's own unlock or lock: the watch went
  await h.clock.pass(BEAT_MS * 3);
  assert.equal(h.sent().length, 2, 'the step and one sign');
  h.at.watch = true;
  await h.phone.key(PIXEL, 'back', { job: 'run_2' });
  h.sent();
  h.phone.stop();
  await h.clock.pass(BEAT_MS * 3);
  assert.deepEqual(h.sent(), []);
});

test('ADB lock: says that it locked, that it was locked already, and that a phone stayed open', async () => {
  const h = adbRig();
  const lock = async () => { const pressed = h.phone.key(PIXEL, 'lock', { job: 'run_1' }); for (let n = 0; n < 40; n++) { await tick(); await h.clock.pass(500); } return pressed; };
  Object.assign(h.at, { locked: false });
  assert.deepEqual(await lock(), { key: 'lock' });
  assert.match(h.sent()[0]!, /input keyevent KEYCODE_SLEEP$/);
  assert.deepEqual(await lock(), { key: 'lock', already: true });
  assert.deepEqual(h.sent().filter((command) => command.endsWith('KEYCODE_SLEEP')), [], 'locked and dark: nothing was pressed');
  Object.assign(h.at, { locked: false, awake: true, lockIn: 99 });
  assert.deepEqual(await lock(), { key: 'lock', open: true }, 'dark, but not locked');
});
