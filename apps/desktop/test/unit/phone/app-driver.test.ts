// B-078 (D6): phone use through the Android app – AppPhones sends one request per step on the bus and takes only the
// asked phone's answer (20 s timeout, the run's cancel); drivers.ts sends a step to the app phone or to ADB.
// Feedback 16.11.2026 F16: `by` names the agent, op 'say' (75 s for a question), the old-app text. Chat sweep 16.11.:
// an attached app phone comes before ADB, and a type step brings back the field's text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppPhones, FIELD_MAX, PHONE_USE_OFF, safeNode } from '../../../src/runtime/phone/app-driver.ts';
import { phoneGone, phoneLate, phoneWaits } from '../../../src/runtime/phone/late.ts';
import { mergedPhones } from '../../../src/runtime/phone/drivers.ts';
import type { PhoneUseRequest } from '../../../src/shared/api/methods-phone.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { recordingBus } from '../devices/fakes.ts';
import { RECORD_SECONDS, RECORD_WAIT_MS } from '../../../src/runtime/secrets/input-sequence.ts';

/** One-shot timers fired by hand: `fire(ms)` runs the ones set for at most `ms`. */
class HandTimers {
  private next = 1;
  readonly pending = new Map<number, { fn: () => void; ms: number }>();
  set(fn: () => void, ms: number): unknown { const id = this.next++; this.pending.set(id, { fn, ms }); return id; }
  clear(handle: unknown): void { this.pending.delete(handle as number); }
  fire(ms: number): void { for (const [id, timer] of [...this.pending]) if (timer.ms <= ms) { this.pending.delete(id); timer.fn(); } }
}

function rig(idleMs?: number) {
  const { bus } = recordingBus();
  const timers = new HandTimers();
  const phones = new AppPhones({ bus, devices: () => [{ id: 'dev_phone0000001', name: 'Pixel 8' } as never], timers, ...(idleMs ? { idleMs } : {}) });
  const requests: PhoneUseRequest[] = [];
  bus.on('phoneUse.request', (request) => requests.push(request));
  const reply = (deviceId: string, id: string, body: { result?: unknown; error?: { code: string; message: string } }) => bus.emit('phoneUse.reply', { deviceId, id, ...body });
  bus.emit('phoneUse.attached', { deviceId: 'dev_phone0000001', on: true, model: 'Pixel 8', ready: true });
  return { bus, phones, requests, reply, timers };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('the person keeps the stop button between model calls, without taking it from an agent', async () => {
  const { phones, requests, reply, timers } = rig(500);
  const id = 'dev_phone0000001';
  const ask = phones.key(id, 'home', { job: 'run' });
  assert.throws(() => phones.holdMoon(id, 'moonwalk:one'), /agent is using/);
  reply(id, requests[0].id, { result: {} });
  await ask;
  timers.fire(500);
  requests.length = 0;
  const job = 'moonwalk:two';
  const release = phones.holdMoon(id, job);
  const mine = phones.key(id, 'home', { job });
  reply(id, requests[0].id, { result: {} });
  await mine;
  timers.fire(500);
  await assert.rejects(phones.key(id, 'home', { job: 'run' }), /person is using Moonwalk/);
  assert.deepEqual(requests.map((one) => one.op), ['key']);
  release();
  timers.fire(500);
  assert.equal(requests.at(-1)?.op, 'done');
});

test('the last line of a personal job ends its hold on a phone that locked while it worked', async () => {
  const { phones, requests, reply, timers } = rig(500);
  const id = 'dev_phone0000001';
  const job = 'moonwalk:held';
  const release = phones.holdMoon(id, job);
  const step = phones.moon(id, {}, { job });
  reply(id, requests[0].id, { result: { relock: true } });
  await step;
  release();
  timers.fire(500);
  assert.deepEqual(requests.at(-1)?.args, { over: true });
  timers.fire(20_000);
  assert.deepEqual(requests.map((one) => one.op), ['moon', 'done']);
});

test('a reconnect during a model call cannot resume the old job on a changed phone', async () => {
  const { bus, phones, requests } = rig();
  const deviceId = 'dev_phone0000001';
  const job = 'moonwalk:one';
  const release = phones.holdMoon(deviceId, job);
  bus.emit('phoneUse.attached', { deviceId, on: false });
  bus.emit('phoneUse.attached', { deviceId, on: true, ready: true });
  await assert.rejects(phones.key(deviceId, 'home', { job }), { code: 'unavailable' });
  assert.equal(requests.length, 0);
  release();
});

test('state reads use the attached phone, handle older versions and do not accept incomplete replies', async () => {
  const { phones, requests, reply } = rig();
  const id = 'dev_phone0000001';
  const state = phones.state(undefined, { job: 'run' }, true);
  assert.deepEqual([requests[0].op, requests[0].args, requests[0].job], ['state', { aside: true }, 'run']);
  reply(id, requests[0].id, { result: { interactive: true, locked: false, biometric: false, pkg: 'org.example.notes', title: 'Notes' } });
  assert.deepEqual(await state, { serial: id, interactive: true, locked: false, biometric: false, front: { pkg: 'org.example.notes', title: 'Notes' } });
  const incomplete = phones.state(id);
  reply(id, requests[1].id, { result: { locked: false } });
  await assert.rejects(incomplete, /did not report its screen state/);
  const old = phones.state(id);
  reply(id, requests[2].id, { error: { code: 'bad_request', message: 'Unknown step state.' } });
  await assert.rejects(old, /cannot wait for the screen/);
});

test('show on an app that does not know it says what to press instead; any other refusal stays (3.1.58)', async () => {
  const { phones, requests, reply } = rig();
  const id = 'dev_phone0000001';
  const press = async (key: string, message: string) => {
    const pressed = phones.key(id, key);
    await tick();
    assert.deepEqual([requests.at(-1)!.op, requests.at(-1)!.args], ['key', { key }]);
    reply(id, requests.at(-1)!.id, { error: { code: 'bad_request', message } });
    return pressed;
  };
  const old = 'Through the Autark app the keys are wake, wakeup, lock, back, home, recents, notifications, quick_settings and enter.';
  await assert.rejects(press('show', old), /does not know show yet.*press lock, then wakeup.*unlocks the phone themselves/);
  await assert.rejects(press('delete', old), /the keys are wake/);
  await assert.rejects(press('show', 'The person paused me.'), /The person paused me/);
});

test('a gesture that opened the phone under the cover says so (3.1.58)', async () => {
  const { phones, requests, reply } = rig();
  const id = 'dev_phone0000001';
  for (const [result, told] of [[{ dark: true }, { dark: true }], [{}, {}], [undefined, {}]]) {
    const drawn = phones.gesture(id, [{ t: 0, d: 60, points: [{ x: 1, y: 2 }] }], { width: 10, height: 20 });
    await tick();
    reply(id, requests.at(-1)!.id, { result });
    assert.deepEqual(await drawn, told);
  }
});

test('a step goes to the attached phone and comes back with its answer only', async () => {
  const { phones, requests, reply } = rig();
  assert.deepEqual(await phones.devices(), [{ serial: 'dev_phone0000001', state: 'device', model: 'Pixel 8', transport: 'autark-app' }]);
  const tap = phones.tap(undefined, 10.4, 20.6);
  await tick();
  assert.deepEqual(requests[0].op, 'tap');
  assert.deepEqual(requests[0].args, { x: 10, y: 21 });
  reply('dev_other000001', requests[0].id, { result: {} }); // another phone cannot answer it
  reply('dev_phone0000001', requests[0].id, { result: {} });
  await tap;

  const tree = phones.uiTree();
  await tick();
  reply('dev_phone0000001', requests[1].id, { result: { nodes: [
    { depth: 0, parent: -1, cls: 'FrameLayout', bounds: [0, 0, 1080, 2400] },
    { depth: 1, parent: 0, cls: 'Button', text: 'Send', clickable: true, bounds: [100, 200, 300, 260], extra: 'x' },
  ], screen: { width: 1080, height: 2400 } } });
  const read = await tree;
  assert.equal(read.serial, 'dev_phone0000001');
  assert.match(read.text, /Button "Send" \(tap\) @200,230/);
  assert.deepEqual(read.screen, { width: 1080, height: 2400 });
});

test('phone use off, a pause on the phone, the timeout and the run\'s cancel each end a step', async () => {
  const { phones, requests, reply, timers } = rig();
  const off = phones.key(undefined, 'back');
  await tick();
  reply('dev_phone0000001', requests[0].id, { error: { code: 'off', message: 'Phone use is off on this phone.' } });
  await assert.rejects(off, (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable' && error.message === PHONE_USE_OFF);

  const paused = phones.type(undefined, 'hi');
  await tick();
  reply('dev_phone0000001', requests[1].id, { error: { code: 'paused', message: 'The person paused phone use for 30 s.' } });
  await assert.rejects(paused, /paused phone use/);

  const slow = phones.open(undefined, { package: 'com.whatsapp' });
  await tick();
  timers.fire(20_000);
  await assert.rejects(slow, (error: unknown) => error instanceof WorkforceError && error.code === 'timeout');

  const abort = new AbortController();
  const cancelled = phones.swipe(undefined, { x: 1, y: 2 }, { x: 3, y: 4 }, 300, { signal: abort.signal });
  abort.abort();
  await assert.rejects(cancelled, (error: unknown) => error instanceof WorkforceError && error.code === 'cancelled');
});

test('a timeout names a connection that dropped while the step waited, else puts the connection first (task_fcse84jh)', async () => {
  const { bus, phones, timers } = rig(1_000_000);
  bus.emit('phoneUse.attached', { deviceId: 'dev_phone0000001', on: true, ready: true }); // a second socket of the same phone
  const lost = phones.uiTree();
  await tick();
  bus.emit('phoneUse.attached', { deviceId: 'dev_phone0000001', on: false }); // one of the two ends: the phone stays listed
  timers.fire(20_000);
  await assert.rejects(lost, (error: unknown) => error instanceof WorkforceError && error.code === 'timeout'
    && /within 20 s: its connection to this PC dropped while the step waited/.test(error.message) && !/screen is locked/.test(error.message));
  const quiet = phones.uiTree();
  await tick();
  timers.fire(20_000);
  await assert.rejects(quiet, (error: unknown) => error instanceof WorkforceError && /its connection may have dropped, or the system closed the app, or the screen is locked/.test(error.message)
    && !/closed by the system, or the screen locked\)/.test(error.message));
  assert.equal(phoneLate(6_000, false).startsWith('The phone did not answer within 6 s'), true);
});

test('a phone that goes offline ends its open steps and leaves the list', async () => {
  const { bus, phones } = rig();
  const shot = phones.screenshot();
  await tick();
  bus.emit('phoneUse.attached', { deviceId: 'dev_phone0000001', on: false });
  await assert.rejects(shot, /went offline/);
  assert.deepEqual(await phones.devices(), []);
  await assert.rejects(phones.tap(undefined, 1, 1), (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable');
});

// task_cjh2j9p3 (0.3.28): after a sent step got no answer the agent must not repeat a tap or a typed text blindly.
test('a sent step that times out or loses its phone says it may have run and to look before repeating; a read step only says to read again', async () => {
  const mayHaveRun = /The step was sent, so it may have run: look at the phone with phone\.ui_tree or phone\.screenshot before repeating it\./;
  const { bus, phones, timers } = rig(1_000_000);
  const late = phones.tap(undefined, 1, 1);
  await tick();
  timers.fire(20_000);
  await assert.rejects(late, (error: unknown) => error instanceof WorkforceError && error.code === 'timeout' && mayHaveRun.test(error.message));

  bus.emit('phoneUse.attached', { deviceId: 'dev_phone0000001', on: true, ready: true }); // a second socket
  const dropped = phones.type(undefined, 'Hallo');
  await tick();
  bus.emit('phoneUse.attached', { deviceId: 'dev_phone0000001', on: false });
  timers.fire(20_000);
  await assert.rejects(dropped, (error: unknown) => error instanceof WorkforceError && /dropped while the step waited/.test(error.message)
    && mayHaveRun.test(error.message) && !/may not have run/.test(error.message));

  const read = phones.uiTree();
  await tick();
  timers.fire(20_000);
  await assert.rejects(read, (error: unknown) => error instanceof WorkforceError && error.code === 'timeout' && !mayHaveRun.test(error.message) && /read it again/.test(error.message));

  const gone = phones.open(undefined, { package: 'com.example.notes' });
  await tick();
  bus.emit('phoneUse.attached', { deviceId: 'dev_phone0000001', on: false });
  await assert.rejects(gone, (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable' && /went offline/.test(error.message) && mayHaveRun.test(error.message));
  assert.equal(phoneGone(false).includes('may have run'), false);
  assert.equal(phoneLate(6_000, true, false).includes('may have run'), false);
  assert.deepEqual(['state', 'open', 'tap', 'gesture', 'swipe', 'type'].map((op) => phoneWaits(op, true, 6_000, 3_000)), [20_000, 35_000, 6_000, 23_000, 23_000, 23_000], 'an iPhone looks and opens more slowly');
  assert.equal(phoneWaits('type', true, 20_000, 400_000), 80_000, 'it answers after 60 s at the latest');
  assert.equal(phoneWaits('state', false, 6_000), 6_000);

  // nothing left for the phone: the PC says so
  await assert.rejects(phones.tap(undefined, 1, 1), (error: unknown) => error instanceof WorkforceError && /The step was not sent\./.test(error.message));
  await assert.rejects(phones.tap('dev_gone00000001', 1, 1), (error: unknown) => error instanceof WorkforceError && error.code === 'not_found' && /The step was not sent\./.test(error.message));
});

test('drivers: a step without a serial goes to the app phone while ADB has none ready; a serial picks its phone', async () => {
  const { phones } = rig();
  const adbCalls: string[] = [];
  const adb = {
    available: async () => true,
    devices: async () => [] as never[],
    screenshot: async () => { adbCalls.push('screenshot'); return {} as never; },
    state: async () => ({}) as never,
    uiTree: async () => ({}) as never,
    tap: async (serial: string | undefined) => { adbCalls.push(`tap ${serial}`); },
    swipe: async () => undefined, type: async () => undefined, key: async () => 'KEYCODE_BACK', open: async () => '',
    say: async () => { adbCalls.push('say'); return { serial: '' }; },
    pair: async () => ({ address: '' }), connect: async () => ({ address: '', already: false }), disconnect: async () => ({ serial: '', was: false }), discover: async () => [], attached: () => [], installed: () => false,
  };
  const merged = mergedPhones(adb, phones);
  assert.deepEqual((await merged.devices()).map((device) => device.serial), ['dev_phone0000001']);
  await merged.tap('192.168.1.20:5555', 1, 1);
  assert.deepEqual(adbCalls, ['tap 192.168.1.20:5555'], 'an ADB serial goes to ADB');
  assert.equal(await merged.available(), true);
});

// Chat sweep 16.11.2026 (owner 10.11.: "Mach das über das Remote-System"): the paired Autark app comes first.
test('drivers: without a serial a step goes to the attached app phone even while ADB has a ready phone; an ADB serial goes to ADB; no app phone → ADB', async () => {
  const { bus, phones, requests, reply } = rig();
  const adbCalls: string[] = [];
  const adb = {
    available: async () => true,
    devices: async () => [{ serial: '192.168.1.20:5555', state: 'device', model: 'SM G960U' }] as never[],
    state: async () => ({}) as never,
    screenshot: async () => ({}) as never, uiTree: async () => ({}) as never,
    tap: async (serial: string | undefined) => { adbCalls.push(`tap ${serial}`); },
    swipe: async () => undefined, type: async () => undefined, key: async () => 'KEYCODE_BACK', open: async () => '',
    say: async () => ({ serial: '' }),
    pair: async () => ({ address: '' }), connect: async () => ({ address: '', already: false }), disconnect: async () => ({ serial: '', was: false }), discover: async () => [], attached: () => [], installed: () => false,
  };
  const merged = mergedPhones(adb, phones);
  const tap = merged.tap(undefined, 5, 6);
  await tick();
  assert.equal(requests[0]?.op, 'tap', 'the app phone got the step');
  reply('dev_phone0000001', requests[0].id, { result: {} });
  await tap;
  assert.deepEqual(adbCalls, []);
  await merged.tap('192.168.1.20:5555', 1, 1);
  assert.deepEqual(adbCalls, ['tap 192.168.1.20:5555'], 'an ADB serial goes to ADB');
  bus.emit('phoneUse.attached', { deviceId: 'dev_phone0000001', on: false });
  await merged.tap(undefined, 2, 2);
  assert.deepEqual(adbCalls, ['tap 192.168.1.20:5555', 'tap undefined'], 'without an app phone the step goes to ADB');
});

test('17.12.2026: a paired phone with agents off whose app is not attached refuses ADB steps and maintenance, with or without a serial', async () => {
  const { bus } = recordingBus();
  const phone = { id: 'dev_phone0000001', name: 'Pixel 8', kind: 'phone', commOnly: true };
  const phones = new AppPhones({ bus, devices: () => [phone as never] });
  const adbCalls: string[] = [];
  const adb = {
    available: async () => true,
    devices: async () => [{ serial: 'R5CT1234', state: 'device', model: 'Pixel 8' }] as never[],
    tap: async (serial: string | undefined) => { adbCalls.push(`tap ${serial}`); },
    runMaintenance: async (serial: string | undefined, _op: unknown, _signal: AbortSignal, check: (s: string | undefined, d?: never) => Promise<void>) => {
      await check(serial, { serial: 'R5CT1234', state: 'device', model: 'Pixel 8' } as never); adbCalls.push('maintain');
    },
    attached: () => ['R5CT1234'], installed: () => true,
  } as unknown as Parameters<typeof mergedPhones>[0];
  const merged = mergedPhones(adb, phones);
  await assert.rejects(merged.tap('R5CT1234', 1, 1), { code: 'forbidden', message: /agents off/ });
  await assert.rejects(merged.tap(undefined, 1, 1), { code: 'forbidden', message: /agents off/ });
  await assert.rejects(merged.maintenance!('R5CT1234', { kind: 'status' } as never, new AbortController().signal), { code: 'forbidden' });
  assert.deepEqual(adbCalls, [], 'no ADB command was sent');
  phone.commOnly = false;
  await merged.tap('R5CT1234', 1, 1);
  assert.deepEqual(adbCalls, ['tap R5CT1234'], 'agents on again: ADB takes it');
});

test('KI-Runde 17.11.2026: here() names the phones on this PC – app phones by device id, ADB phones as the driver last saw them', () => {
  const { bus, phones } = rig();
  let seen: string[] = [];
  const adb = { attached: () => seen } as unknown as Parameters<typeof mergedPhones>[0];
  const merged = mergedPhones(adb, phones);
  assert.deepEqual(merged.here(), { app: ['dev_phone0000001'], adb: [] });
  seen = ['R5CT1234'];
  bus.emit('phoneUse.attached', { deviceId: 'dev_phone0000001', on: false });
  assert.deepEqual(merged.here(), { app: [], adb: ['R5CT1234'] });
});

test('type: the app\'s answer brings back what the field reads (cut to FIELD_MAX); an older app answers nothing', async () => {
  const { phones, requests, reply } = rig();
  const typed = phones.type(undefined, 'Hallo');
  await tick();
  reply('dev_phone0000001', requests[0].id, { result: { text: 'MessageHallo' } });
  assert.equal(await typed, 'MessageHallo');
  const long = phones.type(undefined, 'x');
  await tick();
  reply('dev_phone0000001', requests[1].id, { result: { text: 'y'.repeat(400) } });
  assert.equal((await long)?.length, FIELD_MAX);
  const old = phones.type(undefined, 'x');
  await tick();
  reply('dev_phone0000001', requests[2].id, { result: {} });
  assert.equal(await old, undefined);
});

test('safeNode keeps order and parents honest and drops what uiautomator does not know', () => {
  assert.deepEqual(safeNode({ parent: 5, text: 'a'.repeat(400), bounds: [0, 0, 10, 10], clickable: 'yes' }, 2), { index: 2, depth: 0, parent: -1, text: 'a'.repeat(300), bounds: [0, 0, 10, 10] });
  assert.deepEqual(safeNode(null, 0), { index: 0, depth: 0, parent: -1 });
});

test('an off answer keeps the phone\'s own reason; only a bare "off" becomes the generic enable text', async () => {
  const { phones, requests, reply } = rig();
  const consent = phones.key(undefined, 'back');
  await tick();
  reply('dev_phone0000001', requests[0].id, { error: { code: 'off', message: 'The person has not yet agreed to the phone-use disclosure in the app.' } });
  await assert.rejects(consent, (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable' && error.message === 'The person has not yet agreed to the phone-use disclosure in the app.');
  const bare = phones.key(undefined, 'back');
  await tick();
  reply('dev_phone0000001', requests[1].id, { error: { code: 'off', message: '' } });
  await assert.rejects(bare, (error: unknown) => error instanceof WorkforceError && error.message === PHONE_USE_OFF);
});

test('each step names its run as job, so the phone ✕ ends exactly that job; paused and ended keep the phone\'s words', async () => {
  const { phones, requests, reply } = rig();
  const tap = phones.tap(undefined, 1, 1, { job: 'run_abc' });
  await tick();
  assert.equal(requests[0].job, 'run_abc');
  reply('dev_phone0000001', requests[0].id, { error: { code: 'paused', message: 'The person touched the phone, so phone use paused before this step (it did not run). The task stays.' } });
  await assert.rejects(tap, (error: unknown) => error instanceof WorkforceError && error.code === 'conflict' && error.message.includes('The task stays.'));
  const tree = phones.uiTree(undefined, { job: 'run_abc' });
  await tick();
  reply('dev_phone0000001', requests[1].id, { error: { code: 'ended', message: 'The person ended phone use for this task with ✕.' } });
  await assert.rejects(tree, (error: unknown) => error instanceof WorkforceError && error.message.includes('✕'));
  const bare = phones.tap(undefined, 2, 2);
  await tick();
  assert.equal('job' in requests[2], false, 'without a run no job field');
  reply('dev_phone0000001', requests[2].id, { result: {} });
  await bare;
});

// Feedback 16.11.2026 F16: the bubble names the agent, shows the AI's line and asks its question (✓ / ✕).
test('each step passes the agent\'s name on as by, as given (bubbleName in step.ts is the one rule that cuts it); without one there is no by field', async () => {
  const { phones, requests, reply } = rig();
  const tap = phones.tap(undefined, 1, 1, { job: 'run_abc', by: 'Felix Weber' });
  await tick();
  assert.equal(requests[0].by, 'Felix Weber');
  reply('dev_phone0000001', requests[0].id, { result: {} });
  await tap;
  const long = phones.key(undefined, 'back', { by: 'x'.repeat(80) });
  await tick();
  assert.equal(requests[1].by, 'x'.repeat(80));
  reply('dev_phone0000001', requests[1].id, { result: { key: 'back' } });
  await long;
  const bare = phones.key(undefined, 'back', { job: 'run_abc' });
  await tick();
  assert.equal('by' in requests[2], false);
  reply('dev_phone0000001', requests[2].id, { result: {} });
  await bare;
});

test('say: a line goes as op say within the step limit; a question waits up to 75 s and brings back yes, no or none', async () => {
  const { phones, requests, reply, timers } = rig(1_000_000); // the idle end has its own test
  const line = phones.say(undefined, '  Sending Anna\nthe photo ', undefined, { job: 'run_abc', by: 'Felix' });
  await tick();
  assert.deepEqual({ op: requests[0].op, args: requests[0].args, job: requests[0].job, by: requests[0].by }, { op: 'say', args: { text: 'Sending Anna the photo' }, job: 'run_abc', by: 'Felix' });
  reply('dev_phone0000001', requests[0].id, { result: { ok: true } });
  assert.deepEqual(await line, { serial: 'dev_phone0000001' });

  const long = phones.say(undefined, 'y'.repeat(200), undefined);
  await tick();
  assert.equal((requests[1].args.text as string).length, 120, 'one bubble line at most');
  assert.ok((requests[1].args.text as string).endsWith('…'));
  timers.fire(20_000);
  await assert.rejects(long, (error: unknown) => error instanceof WorkforceError && error.code === 'timeout' && /within 20 s/.test(error.message));

  const asked = phones.say(undefined, 'May I use the phone for 2 minutes?', ['✓'], { job: 'run_abc' });
  await tick();
  assert.deepEqual(requests[2].args, { text: 'May I use the phone for 2 minutes?', ask: true });
  timers.fire(60_000);
  reply('dev_phone0000001', requests[2].id, { result: { answer: 'yes' } }); // still waiting after the step limit
  assert.deepEqual(await asked, { serial: 'dev_phone0000001', answer: 'yes' });

  const no = phones.say(undefined, 'Now?', ['✓']);
  await tick();
  reply('dev_phone0000001', requests[3].id, { result: { answer: 'no' } });
  assert.equal((await no).answer, 'no');
  const odd = phones.say(undefined, 'Now?', ['✓']);
  await tick();
  reply('dev_phone0000001', requests[4].id, { result: { answer: 'Later' } });
  assert.equal((await odd).answer, 'Later', 'a button of mine answers with its label');

  const silent = phones.say(undefined, 'Now?', ['✓']);
  await tick();
  timers.fire(74_999);
  timers.fire(75_000);
  await assert.rejects(silent, (error: unknown) => error instanceof WorkforceError && error.code === 'timeout' && /within 75 s/.test(error.message));
  await assert.rejects(phones.say(undefined, ' \n ', undefined), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request');
});

test('say: the phone\'s refusals pass through in its own words (an app below the 0.3.21 floor gets none of its own)', async () => {
  const { phones, requests, reply } = rig();
  const old = phones.say(undefined, 'Hello', ['✓']);
  await tick();
  reply('dev_phone0000001', requests[0].id, { error: { code: 'bad_request', message: 'Unknown step say.' } });
  await assert.rejects(old, (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request' && error.message === 'Unknown step say.');
  const ended = phones.say(undefined, 'Hello', undefined, { job: 'run_abc' });
  await tick();
  reply('dev_phone0000001', requests[1].id, { error: { code: 'ended', message: 'The person ended my phone use for this task with ✕.' } });
  await assert.rejects(ended, (error: unknown) => error instanceof WorkforceError && error.message.includes('✕'));
});

test('drivers: say goes to the app phone even while ADB has a ready phone; an ADB serial hears that ADB has no bubble', async () => {
  const { phones, requests, reply } = rig();
  const adbCalls: string[] = [];
  const adb = {
    available: async () => true,
    devices: async () => [{ serial: '192.168.1.20:5555', state: 'device', model: 'SM G960U' }] as never[],
    state: async () => ({}) as never,
    screenshot: async () => ({}) as never, uiTree: async () => ({}) as never, tap: async () => undefined, swipe: async () => undefined,
    type: async () => undefined, key: async () => 'KEYCODE_BACK', open: async () => '',
    say: async (serial: string | undefined) => { adbCalls.push(`say ${serial}`); return { serial: serial ?? '' }; },
    pair: async () => ({ address: '' }), connect: async () => ({ address: '', already: false }), disconnect: async () => ({ serial: '', was: false }), discover: async () => [], attached: () => [], installed: () => false,
  };
  const merged = mergedPhones(adb, phones);
  const said = merged.say(undefined, 'Hello', undefined);
  await tick();
  assert.equal(requests[0].op, 'say');
  reply('dev_phone0000001', requests[0].id, { result: { ok: true } });
  await said;
  await merged.say('192.168.1.20:5555', 'Hello', undefined);
  assert.deepEqual(adbCalls, ['say 192.168.1.20:5555']);
});

test('the bubble line and the tapped button count an emoji once, like the Android choices', async () => {
  const { phones, requests, reply } = rig();
  const line = 'a'.repeat(118) + '😀!';
  const label = 'b'.repeat(39) + '😀';
  const asked = phones.say(undefined, line, [label]);
  await tick();
  reply('dev_phone0000001', requests[0].id, { result: { answer: label } });
  const result = await asked;
  assert.deepEqual(requests[0].args, { text: line, ask: true, buttons: [label] });
  assert.equal(result.answer, label);
});

// Owner 19.11.2026: my own buttons in the bubble, and the bubble goes when my run is over.
test('say with buttons sends my labels (folded, distinct, at most 8) with ask for older apps, and brings back the tapped one', async () => {
  const { phones, requests, reply } = rig();
  const asked = phones.say(undefined, 'Send now?', ['  Send  now ', 'Send now', 'Later', ...'abcdefgh'.split('')], { job: 'run_abc' });
  await tick();
  assert.deepEqual(requests[0].args, { text: 'Send now?', ask: true, buttons: ['Send now', 'Later', 'a', 'b', 'c', 'd', 'e', 'f'] });
  reply('dev_phone0000001', requests[0].id, { result: { answer: 'Later' } });
  assert.equal((await asked).answer, 'Later');
  const yes = phones.say(undefined, 'May I?', ['✓']);
  await tick();
  assert.deepEqual(requests[1].args, { text: 'May I?', ask: true }, '✓ alone is the plain ask');
  reply('dev_phone0000001', requests[1].id, { result: {} });
  assert.equal((await yes).answer, 'none', 'no label is no answer');
});

test('a run that used the phone sends done once when it ends; other runs and running states send nothing', async () => {
  const { bus, phones, requests, reply } = rig();
  const step = phones.key(undefined, 'back', { job: 'run_abc' });
  await tick();
  reply('dev_phone0000001', requests[0].id, { result: { key: 'back' } });
  await step;
  bus.emit('run.upserted', { id: 'run_abc', status: 'running' } as never);
  bus.emit('run.upserted', { id: 'run_other', status: 'done' } as never);
  assert.equal(requests.length, 1);
  bus.emit('run.upserted', { id: 'run_abc', status: 'done' } as never);
  assert.equal(requests.length, 2);
  assert.deepEqual({ deviceId: requests[1].deviceId, op: requests[1].op, args: requests[1].args, job: requests[1].job }, { deviceId: 'dev_phone0000001', op: 'done', args: { over: true }, job: 'run_abc' });
  bus.emit('run.upserted', { id: 'run_abc', status: 'done' } as never);
  assert.equal(requests.length, 2, 'once');
  reply('dev_phone0000001', requests[1].id, { error: { code: 'bad_request', message: 'Unknown step done.' } }); // an older app: nobody waits
});

test('a run without a phone step for the idle time sends done; a new step or a waiting step holds it back', async () => {
  const { phones, requests, reply, timers } = rig();
  const first = phones.key(undefined, 'back', { job: 'run_idle' });
  await tick();
  timers.fire(15_000);
  assert.equal(requests.length, 1, 'a step in flight is not idle');
  reply('dev_phone0000001', requests[0].id, { result: { key: 'back' } });
  await first;
  const second = phones.key(undefined, 'home', { job: 'run_idle' }); // before the idle time: the first timer is gone
  await tick();
  timers.fire(15_000);
  assert.equal(requests.length, 2);
  reply('dev_phone0000001', requests[1].id, { result: { key: 'home' } });
  await second;
  timers.fire(15_000);
  assert.equal(requests.length, 3);
  assert.deepEqual({ op: requests[2].op, args: requests[2].args, job: requests[2].job }, { op: 'done', args: {}, job: 'run_idle' }, 'idle is not the end of the run');
  timers.fire(15_000);
  assert.equal(requests.length, 3, 'once');
  const again = phones.key(undefined, 'back', { job: 'run_idle' }); // the next step brings the bubble back and counts anew
  await tick();
  reply('dev_phone0000001', requests[3].id, { result: {} });
  await again;
  timers.fire(15_000);
  assert.equal(requests.length, 5);
});

// Konrad 19.11.2026 guessed SimplySign's package twice and never opened it: an app opens by the name under its icon.
test('open with app sends the name; the phone\'s answer and its refusals come back as they are', async () => {
  const { phones, requests, reply } = rig();
  const named = phones.open(undefined, { app: 'SimplySign' });
  await tick();
  assert.equal(requests[0].op, 'open');
  assert.deepEqual(requests[0].args, { app: 'SimplySign' });
  reply('dev_phone0000001', requests[0].id, { result: { opened: 'com.assecods.certum.simplysign' } });
  assert.equal(await named, 'com.assecods.certum.simplysign');

  const missing = phones.open(undefined, { app: 'Banking' });
  await tick();
  reply('dev_phone0000001', requests[1].id, { error: { code: 'not_found', message: 'No app named "Banking" is on this phone. Its apps: Chrome, WhatsApp.' } });
  await assert.rejects(missing, (error: unknown) => error instanceof WorkforceError && error.code === 'not_found' && /Its apps: Chrome/.test(error.message));
});

test('open sends a tel: link to the app in the one form the dialer takes, and refuses junk before the wire', async () => {
  const { phones, requests, reply } = rig();
  const dialer = phones.open(undefined, { url: 'tel:*#61#' });
  await tick();
  assert.deepEqual(requests[0].args, { url: 'tel:*%2361%23' });
  reply('dev_phone0000001', requests[0].id, { result: { opened: 'tel:*%2361%23' } });
  assert.equal(await dialer, 'tel:*%2361%23');
  await assert.rejects(phones.open(undefined, { url: 'tel:abc' }), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request');
  assert.equal(requests.length, 1);
});

// 09.12.2026: Emil's and Mia's recordings at 09:37 ended each other. One recording per phone: the phone refuses the second at
// once ('conflict', RecordSession.ALREADY_OPEN – the one home of that rule), the PC passes its words on, and the first runs on.
test('record: the phone refuses a second recording and the first is left alone', async () => {
  const { phones, requests, reply } = rig();
  const id = 'dev_phone0000001';
  const open = 'A recording is already open on this phone. The person finishes or cancels it first; I did not touch it, and nothing new was recorded.';
  const first = phones.record(undefined, { job: 'emil' });
  await tick();
  const second = phones.record(undefined, { job: 'mia' });
  await tick();
  assert.deepEqual(requests.map((request) => request.op), ['record', 'record']);
  reply(id, requests[1].id, { error: { code: 'conflict', message: open } });
  await assert.rejects(second, (error: unknown) => error instanceof WorkforceError && error.code === 'conflict' && error.message === open);
  reply(id, requests[0].id, { error: { code: 'cancelled', message: 'The person tapped ✕. Nothing was recorded.' } });
  await assert.rejects(first, (error: unknown) => error instanceof WorkforceError && error.code === 'cancelled' && /tapped ✕/.test(error.message));
});

// Review 09.12.2026 (Felix): 90 s to tap Start and a fresh 90 s for Stop – the PC waits for both (one number, RECORD_WAIT_MS),
// and tells the link, whose own cap is 120 s.
test('record: the PC waits for both of the person\'s steps and names that wait on the request', async () => {
  const { phones, requests, timers } = rig();
  void phones.record(undefined, { job: 'emil' }).catch(() => {});
  await tick();
  assert.equal(requests[0].deadlineMs, RECORD_WAIT_MS);
  assert.ok(RECORD_WAIT_MS > 2 * RECORD_SECONDS * 1000, 'both steps and the way there and back');
  assert.ok([...timers.pending.values()].some((timer) => timer.ms === RECORD_WAIT_MS), 'its own timer waits that long too');
});
