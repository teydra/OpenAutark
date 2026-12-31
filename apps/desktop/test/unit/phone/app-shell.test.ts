// ADB through the Autark app (2.1.98): the phone's helper as a device of this PC's adb. A pretend phone answers the contract, a pretend
// adb dials the port it is told; the real adb client has its own test (app-shell-adb.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Duplex } from 'node:stream';
import { APP_TOO_OLD, appShell, CANNOT, RELAY_SPENT, SHELL_RELAY_BYTES, type AppShellDeps } from '../../../src/runtime/phone/app-shell.ts';
import { pipeShell, SHELL_CHUNK, SHELL_READS } from '../../../src/runtime/phone/app-shell-stream.ts';
import { MemoryLogger } from '../fakes.ts';
import { recordingBus } from '../devices/fakes.ts';
import { dialingAdb, phoneShell, until } from './shell-fakes.ts';

const PHONE = 'dev_pixel0000001';
const IDLE = 10 * 60_000;
const DAY = 86_400_000;

function rig(t: TestContext, device?: Parameters<typeof phoneShell>[2], here?: AppShellDeps['here']) {
  const { bus } = recordingBus();
  const phone = phoneShell(bus, PHONE, device);
  const adb = dialingAdb();
  const at = { direct: true, use: 'on' as 'on' | 'off' | undefined, agentsOff: false, now: 0 };
  const waits = new Set<{ fn: () => void; ms: number }>();
  const shell = appShell({
    bus, adb: adb as never, log: new MemoryLogger(), useOf: () => at.use, agentsOff: () => at.agentsOff, direct: () => at.direct, now: () => at.now, ...(here ? { here } : {}),
    timers: { set: (fn, ms) => { const wait = { fn, ms }; if (ms < 1000) setImmediate(fn); else waits.add(wait); return wait; }, clear: (wait) => { waits.delete(wait as never); } },
  });
  t.after(() => shell.stop());
  return { bus, phone, adb, at, shell, idle: () => [...waits].filter((wait) => wait.ms === IDLE), count: (what: string) => phone.asked.filter((item) => item.do === what).length };
}

test('the phone becomes a device of adb: one port on 127.0.0.1, taken once, its serial known to be this phone', async (t) => {
  const h = rig(t, (data, say) => say(Buffer.from(data.toString().toUpperCase())));
  const [first, second] = await Promise.all([h.shell.open(PHONE), h.shell.open(PHONE)]);
  assert.match(first.serial!, /^127\.0\.0\.1:\d+$/);
  assert.deepEqual([second, h.adb.dialed.length, h.count('open')], [first, 1, 1], 'two steps at once open one');
  assert.deepEqual([h.shell.serialOf(PHONE), h.shell.deviceOf(first.serial), h.shell.deviceOf('R58N999')], [first.serial, PHONE, undefined]);
  await assert.rejects(new Promise((resolve, reject) => { connect(Number(first.serial!.split(':')[1]), '127.0.0.1', () => resolve(1)).on('error', reject); }), /ECONNREFUSED/, 'nobody else finds a door');
  h.adb.socket(first.serial!).write('cnxn');
  await until(() => h.adb.got.toString() === 'CNXN', 'the helper\'s answer');
  assert.deepEqual(await h.shell.open(PHONE), first, 'the next step finds it open');
});

test('the first question waits longer than the app may take to bring its helper back', async (t) => {
  const h = rig(t);
  const waits = new Map<string, number>();
  h.bus.on('phoneUse.request', ({ args, deadlineMs }) => { waits.set(String(args.do), deadlineMs ?? 0); });
  assert.ok((await h.shell.open(PHONE)).serial);
  const app = readFileSync(new URL('../../../../android/app/src/site/java/com/teydralab/autark/android/shell/FullAccess.java', import.meta.url), 'utf8');
  const takes = Number(/ COMES_MS = ([\d_]+);/.exec(app)![1].replaceAll('_', ''));
  assert.ok(waits.get('state')! >= takes + 5_000, `the PC waits ${waits.get('state')} ms, the app takes up to ${takes}, and the way there and back comes on top`);
});

test('an app without this way, a phone where it is off and one that is not used leave the way free for the PC\'s own ADB', async (t) => {
  const h = rig(t);
  h.phone.answer = () => ({ error: { code: 'bad_request', message: 'Unknown step shell.' } });
  assert.deepEqual(await h.shell.open(PHONE), { why: APP_TOO_OLD });
  h.phone.answer = () => ({ result: { state: 'none' } });
  assert.deepEqual(await h.shell.open(PHONE), { why: CANNOT }, 'nobody is sent to a switch that is not there');
  h.phone.answer = () => ({ result: { state: 'off' } });
  assert.deepEqual(await h.shell.open(PHONE), {}, 'only here the advice to switch it on is right');
  h.phone.answer = (args) => (args.do === 'open' ? { error: { code: 'off', message: 'Full access is off.' } } : undefined);
  assert.deepEqual(await h.shell.open(PHONE), {}, 'switched off in between');
  h.phone.answer = () => ({ result: { state: 'waiting', why: 'It starts again at a Wi-Fi it knows.' } });
  assert.deepEqual(await h.shell.open(PHONE), { why: 'It starts again at a Wi-Fi it knows.' });
  h.phone.answer = (args) => (args.do === 'open' ? { error: { code: 'unavailable', message: 'The helper is starting.' } } : undefined);
  assert.match((await h.shell.open(PHONE)).why!, /did not start: The helper is starting\./);
  assert.deepEqual(h.adb.dialed, []);
  const before = h.phone.asked.length;
  h.at.agentsOff = true;
  assert.deepEqual(await h.shell.open(PHONE), {});
  h.at.agentsOff = false; h.at.use = 'off';
  assert.deepEqual(await h.shell.open(PHONE), {});
  h.at.use = 'on'; h.adb.here = false;
  assert.match((await h.shell.open(PHONE)).why!, /not installed on this PC/);
  assert.equal(h.phone.asked.length, before, 'the phone was not asked');
});

test('what a call still needs is what the phone says now, not what it said before', async (t) => {
  const h = rig(t);
  const says = (answer: ReturnType<typeof h.phone.answer>) => { h.phone.answer = () => answer; return h.shell.missing(PHONE); };
  assert.equal(await says({ result: { state: 'off' } }), 'off');
  h.at.direct = false;
  assert.equal(await says({ result: { state: 'on', sdk: 34 } }), undefined, 'switched on since; the network is no condition');
  assert.equal(await says({ result: { state: 'on' } }), undefined, 'an app that does not name its Android');
  assert.equal(await says({ result: { state: 'on', sdk: 32 } }), 'android');
  assert.equal(await says({ result: { state: 'waiting', why: 'It starts again.' } }), 'waiting');
  assert.equal(await says({ result: { state: 'none' } }), 'none');
  assert.equal(await says({ error: { code: 'bad_request', message: 'Unknown step shell.' } }), 'old');
  assert.equal(await says({ error: { code: 'off', message: 'The person does not let agents work on this phone.' } }), 'agents');
  assert.equal(await says({ error: { code: 'unavailable', message: 'gone' } }), 'away');
  const before = h.phone.asked.length;
  h.adb.here = false; assert.equal(await h.shell.missing(PHONE), 'adb');
  h.at.use = 'off'; assert.equal(await h.shell.missing(PHONE), 'screen');
  h.at.agentsOff = true; assert.equal(await h.shell.missing(PHONE), 'agents');
  h.at.use = undefined; assert.equal(await h.shell.missing(PHONE), 'away');
  assert.equal(h.phone.asked.length, before, 'the phone was not asked');
  assert.equal(h.count('open'), 0, 'asking opens nothing');
});

test('on a phone without a PC adb is fetched once Full access is on, and it comes to a file, not to a port', async (t) => {
  // Every app on a phone reaches 127.0.0.1. Windows has no file for a socket: there a pipe stands in for it.
  const file = process.platform === 'win32' ? `\\\\.\\pipe\\adb-${randomBytes(4).toString('hex')}` : path.join(tmpdir(), `adb-${randomBytes(4).toString('hex')}`);
  let fetched = 0;
  let missing: string | undefined = 'Autark is fetching adb.';
  let during = () => {};
  const h = rig(t, (data, say) => say(Buffer.from(data.toString().toUpperCase())), { fetch: async () => { fetched++; during(); return missing; }, door: async () => file });
  h.phone.answer = () => ({ result: { state: 'off' } });
  assert.deepEqual([await h.shell.open(PHONE), fetched], [{}, 0], 'nothing is fetched for a phone where Full access is off');
  h.phone.answer = () => undefined;
  h.adb.here = false;
  assert.deepEqual([await h.shell.open(PHONE), fetched], [{ why: missing }, 1], 'the agent hears that it is on its way');
  missing = undefined; h.adb.here = true;
  during = () => { h.at.use = 'off'; h.bus.emit('phoneUse.attached', { deviceId: PHONE, on: false } as never); };
  assert.deepEqual([await h.shell.open(PHONE), h.count('open'), h.adb.dialed], [{}, 0, []], 'switched off while it came');
  during = () => {}; h.at.use = 'on';
  const { serial } = await h.shell.open(PHONE);
  assert.deepEqual([serial, h.adb.dialed, h.shell.deviceOf(serial)], [`localfilesystem:${file}`, [serial], PHONE]);
  h.adb.socket(serial!).write('cnxn');
  await until(() => h.adb.got.toString() === 'CNXN', 'the helper\'s answer');
  if (process.platform !== 'win32') await assert.rejects(new Promise((resolve, reject) => { connect({ path: file }, () => resolve(1)).on('error', reject); }), /ENOENT|ECONNREFUSED/, 'taken once');
  await h.shell.close(PHONE);
  assert.deepEqual(h.adb.gone, [serial]);
});

test('what the person switches off closes it at once, and so do its idle end, the phone\'s end and the runtime\'s', async (t) => {
  const h = rig(t);
  const closed = async (serial: string, why: string) => {
    await until(() => h.adb.gone.at(-1) === serial && h.phone.streams.size === 0, why);
    assert.deepEqual([h.shell.serialOf(PHONE), h.shell.deviceOf(serial)], [undefined, PHONE], `${why}: over, and still this phone's serial`);
  };
  const open = async () => (await h.shell.open(PHONE)).serial!;
  let serial = await open();
  h.at.use = 'off'; h.bus.emit('phoneUse.attached', { deviceId: PHONE, on: false } as never);
  await closed(serial, 'phone use off');
  h.at.use = 'on'; serial = await open();
  h.at.agentsOff = true; h.bus.emit('numbers.changed', { list: 'devices' } as never);
  await closed(serial, 'agents off');
  h.at.agentsOff = false; serial = await open();
  assert.equal(h.idle().length, 1);
  h.idle()[0].fn();
  await closed(serial, 'idle');
  serial = await open();
  h.phone.end();
  await closed(serial, 'the helper ended');
  serial = await open();
  h.adb.socket(serial).destroy();
  await closed(serial, 'adb hung up');
  serial = await open();
  assert.equal(await h.shell.close(PHONE), true);
  await closed(serial, 'asked for');
  assert.equal(await h.shell.close(PHONE), false);
  serial = await open();
  await h.shell.stop();
  await closed(serial, 'the runtime stops');
  assert.deepEqual(await h.shell.open(PHONE), {});
});

test('over the meeting server a day has its limit, with a plain sentence; a direct link and the next day have none', async (t) => {
  const h = rig(t);
  const raw = SHELL_RELAY_BYTES * 3 / 4; // it goes as base64
  h.at.direct = false;
  const { serial } = await h.shell.open(PHONE);
  assert.equal(h.shell.relayed(PHONE), true);
  const socket = h.adb.socket(serial!);
  socket.on('error', () => {});
  socket.write(Buffer.alloc(raw + 1024 * 1024, 1));
  await until(() => h.adb.gone.length === 1, 'the limit');
  assert.ok(h.count('write') >= raw / SHELL_CHUNK - 1, 'up to it all went');
  assert.equal(h.shell.spent(PHONE), RELAY_SPENT);
  assert.deepEqual(await h.shell.open(PHONE), { why: RELAY_SPENT });
  h.at.direct = true;
  assert.ok((await h.shell.open(PHONE)).serial);
  await h.shell.close(PHONE);
  h.at.direct = false; h.at.now = DAY;
  assert.ok((await h.shell.open(PHONE)).serial);
  // The meeting server's own limit came first: the same words, for the rest of the day.
  h.phone.answer = (args) => (args.do === 'write' ? { error: { code: 'rate_limited', message: 'The meeting server reached its daily transfer limit.' } } : undefined);
  h.adb.socket(h.shell.serialOf(PHONE)!).write('x');
  await until(() => h.adb.gone.length === 3, 'its end');
  assert.deepEqual(await h.shell.open(PHONE), { why: RELAY_SPENT });
});

/** The pipe alone: what adb says comes from `say`, what reaches adb is in `toAdb`, and each call waits for its answer by hand. */
function pipe(maxData = SHELL_CHUNK) {
  const toAdb: Buffer[] = [];
  const socket = new Duplex({ read() {}, write(data, _encoding, done) { toAdb.push(data as Buffer); done(); } });
  const calls: Array<{ args: Record<string, unknown>; ok(result: unknown): void; fail(error: Error): void }> = [];
  const ended: unknown[] = [];
  const hangUp = pipeShell({ call: (args) => new Promise((ok, fail) => { calls.push({ args, ok, fail }); }), stream: 's', socket, maxData, moved: () => {}, ended: (error) => { ended.push(error); } });
  const of = (what: string) => calls.filter((call) => call.args.do === what);
  const say = async (...data: Buffer[]) => { for (const item of data) socket.push(item); await tick(); };
  return { say, of, toAdb, ended, hangUp };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const b64 = (text: string) => ({ data: Buffer.from(text).toString('base64') });
/** The head of an adb packet that carries `payload` bytes. */
function head(payload: number): Buffer {
  const data = Buffer.alloc(24);
  data.write('WRTE', 0, 'latin1');
  data.writeUInt32LE(payload, 12);
  data.writeInt32LE(~data.readInt32LE(0), 20);
  return data;
}

test('reads: a few always wait, and what overtook on the way goes to adb in order', async () => {
  const p = pipe();
  assert.deepEqual(p.of('read').map((call) => call.args.seq), [0, 1, 2, 3]);
  p.of('read')[1].ok(b64('B')); p.of('read')[2].ok({ data: '' });
  await tick();
  assert.equal(p.toAdb.length, 0);
  p.of('read')[0].ok(b64('A'));
  await tick();
  assert.equal(Buffer.concat(p.toAdb).toString(), 'AB');
  assert.equal(p.of('read').length, 3 + SHELL_READS);
  p.of('read')[3].ok({ end: true });
  await tick();
  assert.deepEqual([p.ended, p.of('close').length], [[undefined], 1]);
});

test('writes: one at a time, small packets together, a packet\'s head with its payload, and no byte is left lying', async () => {
  const p = pipe(1024);
  const sent = () => p.of('write').map((call) => Buffer.from(String(call.args.data), 'base64').length);
  await p.say(head(1024));
  assert.deepEqual(sent(), [], 'the head waits for what follows it');
  await p.say(Buffer.alloc(1024, 7));
  assert.deepEqual(sent(), [1024], 'the second waits for the answer');
  p.of('write')[0].ok({});
  await tick();
  assert.deepEqual(sent(), [1024, 24], 'the last 24 bytes are no head: they go');
  await p.say(head(0), head(0));
  p.of('write')[1].ok({});
  await tick();
  assert.deepEqual(sent(), [1024, 24, 48]);
  assert.deepEqual(p.of('write').map((call) => call.args.seq), [0, 1, 2]);
});

test('a failed call ends the stream: nothing is sent again, and it is told once', async () => {
  const p = pipe();
  await p.say(Buffer.from('one'));
  await p.say(Buffer.from('two'));
  p.of('write')[0].fail(new Error('the link is gone'));
  await tick();
  assert.deepEqual([p.of('write').length, p.of('close').length, p.ended.length], [1, 1, 1]);
  assert.match(String(p.ended[0]), /the link is gone/);
  p.of('read')[0].ok(b64('late'));
  p.hangUp();
  await tick();
  assert.deepEqual([p.toAdb.length, p.of('read').length, p.ended.length], [0, SHELL_READS, 1]);
});
