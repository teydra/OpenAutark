// An agent's own second screen on an Android phone (2.1.98): where a step goes, what happens when that screen ends, and how the
// helper is sent and started. The helper on the phone is a fake process here that speaks its lines; what Android does with the real
// one was proven on emulators (docs/PHONE_SECOND_SCREEN.md).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AdbPhone, type ExecResult } from '../../../src/runtime/phone/adb.ts';
import { parseAdbState, parseFrontApp } from '../../../src/runtime/phone/adb-state.ts';
import type { PhoneDriver, PhoneEntry, PhoneOpenTarget, PhoneState, PhoneStepOptions } from '../../../src/runtime/phone/driver.ts';
import type { PhoneAdbLink } from '../../../src/runtime/phone/drivers.ts';
import { pressedLine } from '../../../src/runtime/phone/lock-words.ts';
import { secondScreens } from '../../../src/runtime/phone/second-screen.ts';
import { companySign } from '../../../src/runtime/phone/second-screen-words.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { MemoryLogger } from '../fakes.ts';
import { fakeSpawn, testSupervisor, tick, type FakeChild } from '../engines/fakes.ts';
import { DEVICES, fakeAdb, out, utf8 } from './fakes.ts';

const RESOURCES = new URL('../../../resources/phone-display/', import.meta.url);
const JAR = fileURLToPath(new URL('autark-display.jar', RESOURCES));
const PIXEL = '192.168.1.20:37099';
const CLARA: PhoneStepOptions = { screen: 'ag_clara:c1', job: 'run_1', by: 'Clara' };
const NODE = (text: string) => `<hierarchy><node text="${text}" class="android.widget.Button" package="com.maps" clickable="true" enabled="true" bounds="[0,100][1080,300]"></node></hierarchy>`;

type Told = Record<string, unknown>;

/** The layer over a pretend phone: `person` collects what reached the screen the person holds, `helpers` the pretend helper processes. */
function rig(options: { sdk?: number; link?: () => PhoneAdbLink; answer?: (op: string, request: Told) => Told | undefined; state?: Partial<PhoneState> | (() => Partial<PhoneState>); pkg?: string; start?: { package: string } | { refused: string }; trust?: boolean; sign?: string } = {}) {
  const person: string[] = [];
  const helpers: FakeChild[] = [];
  const waits: Array<{ fn: () => void; ms: number }> = [];
  const listeners: Array<{ event: string; hear: (told?: { id: string; status: string }) => void }> = [];
  const mode = { trust: options.trust ?? true };
  const at = { now: 0 };
  const entries: unknown[] = [];
  let starts = 0;
  const note = (what: string) => { person.push(what); };
  const phones = {
    adbLink: async () => (options.link ?? (() => ({ adb: PIXEL, shown: 'phone_1' })))(),
    open: async (_serial: string | undefined, target: PhoneOpenTarget) => { note(`open ${target.package ?? target.app ?? target.url ?? target.shortcut?.kind}`); return target.package ?? 'com.front'; },
    screenshot: async () => { note('screenshot'); return { serial: PIXEL, data: Buffer.alloc(1), mime: 'image/png', width: 1, height: 1, scale: 1, screen: { width: 1, height: 1 } }; },
    uiTree: async () => { note('tree'); return { serial: PIXEL, text: 'the person\'s screen', count: 1, truncated: false }; },
    state: async (_serial?: string, _step?: unknown, aside?: boolean) => { if (!aside) note('state'); return { serial: PIXEL, interactive: true, locked: false, biometric: false, ...(typeof options.state === 'function' ? options.state() : options.state) }; },
    appFor: async (_serial: string | undefined, target?: { app?: string; package?: string }) => target?.package ? { pkg: target.package, name: 'Maps' }
      : { pkg: target?.app ? options.pkg ?? `name:${target.app}` : 'com.front' },
    tap: async () => note('tap'), swipe: async () => note('swipe'), type: async () => note('type'),
    gesture: async () => note('gesture'),
    key: async (_serial: string | undefined, name: string) => { note(`key ${name}`); return name; },
  } as unknown as PhoneDriver & { adbLink(serial?: string): Promise<PhoneAdbLink> };
  const { spawn } = fakeSpawn(({ child }) => {
    helpers.push(child);
    child.stdin.on('end', () => child.exit(0)); // the end of its input ends the helper
    child.onLine = (request: Told) => {
      const usual: Record<string, Told> = {
        start: { display: 7, width: 1080, height: 2400 }, open: { opened: request.package ?? 'com.browser', activity: 'Main' },
        tree: { windows: 1, xml: NODE('Search') }, shot: { width: 720, height: 1600, scale: 2 / 3, jpeg: 'AAAA' }, state: { package: 'com.maps', activity: 'Main' },
      };
      const told = options.answer?.(String(request.op), request) ?? usual[String(request.op)] ?? {};
      if (told.silent) return;
      child.send({ id: request.id, ...(told.error ? {} : { ok: true }), ...told });
    };
  });
  const supervisor = testSupervisor(spawn);
  const log = new MemoryLogger();
  const screens = secondScreens({
    phones, jar: JAR, log, now: () => at.now,
    adb: { startDisplay: async () => {
      starts++;
      const sdk = options.sdk ?? 34;
      return sdk < 34 ? { sdk } : { sdk, lease: supervisor.spawn({ command: 'adb', args: [], owner: 'adb', kind: 'light', stdio: ['pipe', 'pipe', 'pipe'] }) };
    }, startEntry: async (serial, entry, _step, display) => { entries.push([serial, entry, display]); return options.start ?? { package: 'com.maps' }; } },
    bus: { on: (event: string, hear: never) => { listeners.push({ event, hear }); return () => undefined; } } as never,
    trust: () => mode.trust, sign: () => 'sign' in options ? options.sign : '0123456789abcdef',
    timers: { set: (fn, ms) => { if (ms === 250) setImmediate(fn); const wait = { fn, ms }; waits.push(wait); return wait; }, clear: (handle) => { const i = waits.indexOf(handle as never); if (i >= 0) waits.splice(i, 1); } },
  });
  const asked = (helper = helpers.at(-1)!) => (helper.lines as Told[]).map((line) => String(line.op));
  return {
    phone: screens.phone, stop: screens.stop, person, helpers, asked, at, log, mode,
    starts: () => starts, entries,
    waits: () => waits.map((item) => item.ms),
    idle: () => { const wait = waits.find((item) => item.ms === 10 * 60_000); assert.ok(wait, 'an open second screen waits for its idle end'); wait.fn(); },
    run: (id: string, status: string) => { for (const { event, hear } of listeners) if (event === 'run.upserted') hear({ id, status }); },
    settings: () => { for (const { event, hear } of listeners) if (event === 'settings.updated') hear(); },
  };
}

const refused = (code: string, words: RegExp) => (error: unknown) => {
  assert.ok(error instanceof WorkforceError, String(error));
  assert.equal(error.code, code, error.message);
  assert.match(error.message, words);
  return true;
};

const SECOND = { package: 'com.maps', screen: 'second' } as const;

async function staysOffMain(h: ReturnType<typeof rig>, step = CLARA) {
  for (const attempt of [
    () => h.phone.uiTree(undefined, step), () => h.phone.uiTree(undefined, step),
    () => h.phone.screenshot(PIXEL, step), () => h.phone.state(undefined, step),
    () => h.phone.tap('phone_1', 1, 1, step), () => h.phone.tap(undefined, 1, 1, { ...step, bubble: true }),
    () => h.phone.swipe(undefined, { x: 2, y: 1 }, { x: 1, y: 2 }, undefined, step),
    () => h.phone.gesture!(undefined, [{ t: 0, d: 50, points: [{ x: 1, y: 1 }] }], { width: 1080, height: 2400 }, step),
    () => h.phone.type(undefined, 'hello', step), () => h.phone.key(undefined, 'back', step), () => h.phone.key(undefined, 'wake', step),
  ]) await assert.rejects(attempt(), /second screen/i);
  assert.deepEqual(h.person, []);
}

test('second only: no ADB, Secure mode, old Android or failed start never fall back, not even on a later step', async () => {
  for (const [h, why] of [
    [rig({ link: () => ({ shown: 'phone_1' }) }), /Full access/],
    [rig({ trust: false }), /Secure mode/],
    [rig({ sdk: 33 }), /needs Android 14/],
    [rig({ answer: (op) => op === 'start' ? { error: 'no display', code: 'failed' } : undefined }), /did not start.*no display/],
  ] as const) {
    await assert.rejects(h.phone.open(undefined, SECOND, CLARA), why);
    await assert.rejects(h.phone.open(undefined, { package: 'com.maps' }, CLARA), why);
    await staysOffMain(h);
    await h.phone.open(undefined, { package: 'com.maps', screen: 'main' }, CLARA);
    await h.phone.tap(undefined, 1, 1, CLARA);
    assert.deepEqual(h.person, ['open com.maps', 'tap']);
  }
});

test('second only: no place to work, or a target that belongs to the person', async () => {
  const h = rig();
  const guest = { ...CLARA, screen: undefined };
  await assert.rejects(h.phone.open(undefined, SECOND, guest), /second screen/i);
  await staysOffMain(h, guest);
  await assert.rejects(h.phone.open(undefined, { url: 'tel:123', screen: 'second' }, CLARA), /call belongs/);
  await assert.rejects(h.phone.open(undefined, { iphone: 'app', screen: 'second' }, CLARA), /second screen/i);
  await staysOffMain(h);
  assert.equal(h.starts(), 0);
});

test('second only: a refusal before there is a seat covers this run, not another agent or a later run', async () => {
  const h = rig({ trust: false });
  await assert.rejects(h.phone.open(undefined, SECOND, CLARA), /Secure mode/);
  await h.phone.tap(undefined, 1, 1, { ...CLARA, screen: 'ag_max:c1', job: 'run_max' });
  await h.phone.uiTree(undefined, { ...CLARA, job: 'run_2' });
  await assert.rejects(h.phone.tap(undefined, 1, 1, CLARA), /second screen/i);
  assert.deepEqual(h.person, ['tap', 'tree']);
});

test('second only: a lost display stays off main even after reading the reason; reopening works', async () => {
  const h = rig();
  await h.phone.open(undefined, SECOND, CLARA);
  await h.phone.tap(PIXEL, 1, 1, CLARA);
  await assert.rejects(h.phone.key(undefined, 'wake', CLARA), /second screen/i);
  await assert.rejects(h.phone.uiTree(undefined, { ...CLARA, bubble: true }), /second screen/i);
  h.helpers[0].exit(1);
  await tick(); await tick();
  await assert.rejects(h.phone.uiTree(undefined, CLARA), /link is gone/);
  await staysOffMain(h);
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  await h.phone.tap(undefined, 1, 1, CLARA);
  assert.deepEqual(h.asked(), ['start', 'open', 'tap']);
  h.mode.trust = false;
  h.settings();
  await staysOffMain(h);
});

test('second only: losing the screen during a read never directs the next tap to main', async () => {
  const h = rig({ answer: (op) => op === 'tree' ? { silent: true } : undefined });
  await h.phone.open(undefined, SECOND, CLARA);
  const reading = h.phone.uiTree(undefined, CLARA);
  await tick(); await tick();
  h.helpers[0].exit(1);
  await assert.rejects(reading, (error: Error) => {
    assert.match(error.message, /link is gone/);
    assert.doesNotMatch(error.message, /steps go to the person's/);
    return true;
  });
  await staysOffMain(h);
});

test('second only: the app put itself on main; report the move and never follow it', async () => {
  const h = rig({ answer: (op, r) => op === 'open' && r.package === 'com.moves' ? { elsewhere: 'com.moves' } : undefined });
  await h.phone.open(undefined, SECOND, CLARA);
  await assert.rejects(h.phone.open(undefined, { package: 'com.moves' }, CLARA), /put itself on the person's screen/);
  await staysOffMain(h);
});

test('an app opens on the agent\'s own screen, and every later step goes there: nothing reaches the person\'s', async () => {
  const h = rig();
  assert.deepEqual(await h.phone.open(undefined, { package: 'com.maps' }, CLARA), { opened: 'com.maps', screen: 'second' });
  await h.phone.tap(PIXEL, 540, 200, CLARA);
  await h.phone.swipe('phone_1', { x: 500, y: 1500 }, { x: 500, y: 500 }, undefined, CLARA); // the phone by its other name
  await h.phone.type(undefined, 'Grüße 😀', CLARA);
  assert.equal(await h.phone.key(undefined, 'back', CLARA), 'KEYCODE_BACK');
  const tree = await h.phone.uiTree(undefined, CLARA);
  assert.match(tree.text, /Search/);
  assert.match(tree.where!, /second screen/);
  const shot = await h.phone.screenshot(undefined, CLARA);
  assert.deepEqual([shot.width, shot.height, shot.scale, shot.screen], [720, 1600, 1.5, { width: 1080, height: 2400 }]);
  assert.deepEqual(await h.phone.appFor!(undefined, undefined, CLARA), { pkg: 'com.maps', name: 'Maps' }, 'the app it acts on is the one on its own screen');
  assert.equal(await h.phone.onSecond!(undefined, CLARA), true);
  assert.deepEqual(h.person, []);
  assert.deepEqual(h.asked(), ['start', 'open', 'tap', 'swipe', 'type', 'key', 'tree', 'shot', 'state']);
  const [start, , tap, , type, key] = h.helpers[0].lines as Told[];
  assert.equal(start.sign, '0123456789abcdef', 'the screen carries whose agent it is');
  assert.match((start.notice as { title: string }).title, /^Clara works on a second screen$/);
  assert.deepEqual([tap.x, tap.y, type.text, key.code], [540, 200, 'Grüße 😀', 4]);
});

test('a drawing goes there line by line, one finger, and never to the person\'s screen', async () => {
  const h = rig();
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  const size = { width: 1080, height: 2400 };
  const line = (t: number, ...points: Array<[number, number]>) => ({ t, d: 60, points: points.map(([x, y]) => ({ x, y })) });
  await h.phone.gesture!(undefined, [line(0, [540, 200]), line(100, [500, 1500], [500, 500])], size, CLARA);
  assert.deepEqual(h.asked(), ['start', 'open', 'tap', 'swipe']);
  await assert.rejects(h.phone.gesture!(undefined, [line(0, [1, 1]), line(0, [9, 9])], size, CLARA), refused('bad_request', /one finger/));
  assert.deepEqual(h.person, []);
});

test('only that agent in that chat is there: another agent, and a step for the person, stay on the person\'s screen', async () => {
  const h = rig();
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  await h.phone.tap(undefined, 1, 1, { ...CLARA, screen: 'ag_max:c1' });
  await h.phone.tap(undefined, 1, 1, { ...CLARA, screen: undefined });
  await h.phone.uiTree(undefined, { ...CLARA, bubble: true });
  assert.deepEqual(h.person, ['tap', 'tap', 'tree']);
  assert.deepEqual(await h.phone.open(undefined, { package: 'com.maps' }, { ...CLARA, screen: 'ag_max:c1' }), { opened: 'com.maps', screen: 'second' });
  assert.equal(h.helpers.length, 2, 'each has a screen of its own');
});

test('how the phone itself is (its lock) is told for the phone, also while the agent works beside it', async () => {
  const h = rig({ state: { locked: true, interactive: false } });
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  assert.equal((await h.phone.state(undefined, CLARA, true)).locked, true);
  const own = await h.phone.state(undefined, CLARA);
  assert.deepEqual([own.locked, own.interactive, own.front], [false, true, { pkg: 'com.maps' }], 'the lock of the person\'s screen does not hold up the steps on the second one');
});

test('a phone that cannot do it opens the app in front of the person and says why; Android 13 is asked once', async () => {
  const h = rig({ sdk: 33 });
  const opened = await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  assert.ok(typeof opened === 'object');
  assert.equal(opened.screen, 'main');
  assert.match(opened.why!, /needs Android 14 .*this phone has 33/);
  h.at.now = 24 * 3600_000;
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  assert.equal(h.starts(), 1);
  await h.phone.tap(undefined, 1, 1, CLARA);
  assert.deepEqual(h.person, ['open com.maps', 'open com.maps', 'tap']);

  const noAdb = rig({ link: () => ({ shown: 'phone_1' }) });
  const beside = await noAdb.phone.open(undefined, { package: 'com.maps' }, CLARA);
  assert.match((beside as { why: string }).why, /switches on Full access in the settings of the Autark app/);
  assert.equal(noAdb.starts(), 0);
});

test('a helper that does not start is left alone for five minutes, then tried again', async () => {
  let broken = true;
  const h = rig({ answer: (op) => op === 'start' && broken ? { error: 'no display for you', code: 'failed' } : undefined });
  assert.match((await h.phone.open(undefined, { package: 'com.maps' }, CLARA) as { why: string }).why, /did not start \(no display for you\)/);
  broken = false;
  assert.equal((await h.phone.open(undefined, { package: 'com.maps' }, CLARA) as { screen: string }).screen, 'main');
  h.at.now = 5 * 60_000 + 1;
  assert.equal((await h.phone.open(undefined, { package: 'com.maps' }, CLARA) as { screen: string }).screen, 'second');
});

test('a phone that gives no safe second screen: the answer says what lacks, the log what was tried, and after five minutes it is asked again', async () => {
  const facts = { sdk: 37, oneUi: '9.0', way: 'none', plain: { flags: 1, group: 0, ms: 1000 }, deviceError: 'no role' };
  let safe = false;
  const h = rig({ answer: (op) => op !== 'start' ? undefined : safe ? { display: 7, width: 1080, height: 2400, facts: { ...facts, way: 'device' } }
    : { error: 'This phone gives a second screen without a screen group of its own.', code: 'unsupported', facts } });
  const first = await h.phone.open(undefined, { package: 'com.maps' }, CLARA) as { screen: string; why: string };
  assert.equal(first.screen, 'main');
  assert.equal(first.why, 'This phone gives a second screen without a screen group of its own.');
  assert.deepEqual(h.log.entries.find((entry) => entry.message === 'second screen did not open')?.data?.facts, facts);
  safe = true; // an update of the phone, or an answer that came too early
  h.at.now = 5 * 60_000 - 1;
  assert.equal((await h.phone.open(undefined, { package: 'com.maps' }, CLARA) as { screen: string }).screen, 'main');
  assert.equal(h.starts(), 1, 'not asked again at every step');
  h.at.now = 5 * 60_000 + 1;
  assert.equal((await h.phone.open(undefined, { package: 'com.maps' }, CLARA) as { screen: string }).screen, 'second');
  assert.deepEqual(h.log.entries.find((entry) => entry.message === 'second screen open')?.data?.facts, { ...facts, way: 'device' });
});

test('an app that does not let itself be used on a second screen: the agent hears it, and nothing goes to the person\'s', async () => {
  const words = 'This app does not let itself be used on a second screen. phone.open with screen "main" opens it in front of the person.';
  const h = rig({ answer: (op) => op === 'open' ? { error: words, code: 'unavailable' } : undefined });
  await assert.rejects(h.phone.open(undefined, { package: 'com.bank' }, CLARA), refused('unavailable', /does not let itself be used on a second screen.*screen "main"/));
  assert.deepEqual(h.person, []);
  assert.equal(h.helpers[0].stdin.writableEnded, true, 'a screen made for nothing goes again');
});

test('the cable comes out: the next step that acts is refused instead of landing in front of the person', async () => {
  const h = rig();
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  h.helpers[0].exit(1);
  await tick(); await tick();
  for (let i = 0; i < 2; i++) await assert.rejects(h.phone.tap(undefined, 1, 1, CLARA), refused('conflict', /has ended.*Nothing was sent\. phone\.open/));
  await assert.rejects(h.phone.uiTree(undefined, CLARA), refused('conflict', /has ended.*Until then my steps go to the person's own screen/));
  assert.deepEqual(h.person, [], 'nothing went over by itself');
  await h.phone.uiTree(undefined, CLARA); // told once: now it knows whose screen it reads
  assert.deepEqual(h.person, ['tree']);
  assert.deepEqual(await h.phone.open(undefined, { package: 'com.maps' }, CLARA), { opened: 'com.maps', screen: 'second' });
});

test('the phone links again under another ADB name: phone.open brings the second screen back there', async () => {
  let link: PhoneAdbLink = { adb: '127.0.0.1:50001', shown: 'phone_1' };
  const h = rig({ link: () => link });
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  link = { shown: 'phone_1' }; // the stream ended with the phone's link, and its helper with it
  h.helpers[0].exit(1);
  await tick(); await tick();
  await assert.rejects(h.phone.tap('phone_1', 1, 1, CLARA), refused('conflict', /link is gone.*Nothing was sent\. phone\.open/));
  link = { adb: '127.0.0.1:50002', shown: 'phone_1' };
  assert.deepEqual(await h.phone.open('phone_1', { package: 'com.maps' }, CLARA), { opened: 'com.maps', screen: 'second' });
  for (const name of ['phone_1', '127.0.0.1:50002']) await h.phone.tap(name, 1, 1, CLARA);
  assert.deepEqual([h.asked().filter((op) => op === 'tap').length, h.starts(), h.person], [2, 2, []]);
});

test('through the meeting server the pictures are smaller', async () => {
  let relay = true;
  const h = rig({ link: () => ({ adb: PIXEL, shown: 'phone_1', ...(relay ? { relay } : {}) }) });
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  await h.phone.screenshot(undefined, CLARA);
  relay = false; // a direct link came up meanwhile
  await h.phone.screenshot(undefined, CLARA);
  assert.deepEqual((h.helpers[0].lines as Told[]).filter((line) => line.op === 'shot').map((line) => line.edge), [1120, 1600]);
});

test('it ends under a step: nobody claims that the step did nothing', async () => {
  const h = rig({ answer: (op) => op === 'type' ? { silent: true } : undefined });
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  const typing = h.phone.type(undefined, 'hello', CLARA);
  await tick(); await tick();
  h.helpers[0].exit(1);
  await assert.rejects(typing, refused('unknown_effect', /not known/));
  assert.deepEqual(h.person, []);
});

test('the person ends it from its notification: this run keeps off the phone, the next one may ask again', async () => {
  const h = rig();
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  h.helpers[0].send({ event: 'dismissed' });
  await tick(); await tick();
  for (const step of [() => h.phone.tap(undefined, 1, 1, CLARA), () => h.phone.uiTree(undefined, CLARA),
    () => h.phone.open(undefined, { package: 'com.maps' }, CLARA), () => h.phone.open(undefined, { package: 'com.maps', screen: 'main' }, CLARA)]) {
    await assert.rejects(step(), refused('forbidden', /person ended the second screen/));
  }
  assert.deepEqual(h.person, []);
  assert.equal((await h.phone.open(undefined, { package: 'com.maps' }, { ...CLARA, job: 'run_2' }) as { screen: string }).screen, 'second');
});

test('a stopped run takes its second screen with it; a finished one leaves the app for the next message, until ten idle minutes', async () => {
  const h = rig();
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  h.run('run_1', 'completed');
  h.run('run_other', 'interrupted');
  await h.phone.tap(undefined, 1, 1, { ...CLARA, job: 'run_2' });
  h.run('run_2', 'interrupted');
  await assert.rejects(h.phone.tap(undefined, 1, 1, { ...CLARA, job: 'run_3' }), refused('conflict', /closed when my last turn was stopped/));
  await h.phone.uiTree(undefined, { ...CLARA, job: 'run_3' });
  assert.deepEqual(h.person, ['tree'], 'a new turn that only reads starts on the person\'s screen');

  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  h.idle();
  await assert.rejects(h.phone.key(undefined, 'back', CLARA), refused('conflict', /10 minutes/));
});

test('the person\'s switches hold there too: a phone whose use is off takes no step on the second screen', async () => {
  let off = false;
  const h = rig({ link: () => { if (off) throw new WorkforceError('forbidden', 'Phone use is off for this phone.'); return { adb: PIXEL, shown: 'phone_1' }; } });
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  off = true;
  await assert.rejects(h.phone.tap(undefined, 1, 1, CLARA), refused('forbidden', /use is off/));
  await assert.rejects(h.phone.uiTree(undefined, CLARA), refused('forbidden', /use is off/));
  assert.deepEqual(h.asked(), ['start', 'open']);
});

const OWN_APP = 'com.teydralab.autark.android';
type Opened = { opened: string; screen: string; why?: string };

test('a call stays on the screen the person holds', async () => {
  const h = rig();
  assert.equal((await h.phone.open(undefined, { url: 'tel:123' }, CLARA) as Opened).screen, 'main');
  assert.equal(h.starts(), 0);
  const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { build: { asarUnpack: string[] } };
  assert.ok(pkg.build.asarUnpack.includes('resources/phone-display/*.jar'), 'adb reads the helper as a file of its own');
});

test('Trust AI: Autark\'s own app opens and is used on the second screen like any other', async () => {
  const h = rig();
  for (const target of [{ package: OWN_APP }, { package: `${OWN_APP}.preview` }]) {
    assert.deepEqual(await h.phone.open(undefined, target, CLARA), { opened: target.package, screen: 'second' });
  }
  await h.phone.tap(undefined, 5, 5, CLARA);
  await h.phone.uiTree(undefined, CLARA);
  assert.deepEqual([h.asked(), h.person], [['start', 'open', 'open', 'tap', 'tree'], []]);
});

test('an Autark app from before that is not opened there: in front of the person, with what it needs', async () => {
  const h = rig({ sign: undefined, answer: (op, request) => op === 'open' && request.package === OWN_APP ? { update: OWN_APP } : undefined });
  const opened = await h.phone.open(undefined, { package: OWN_APP }, CLARA) as Opened;
  assert.equal(opened.screen, 'main');
  assert.match(opened.why!, /needs its update first/);
  assert.equal('sign' in (h.helpers[0].lines as Told[])[0], false, 'no company key yet: the screen names none');
  assert.equal(h.helpers[0].stdin.writableEnded, true, 'a screen made for nothing goes again');
  assert.equal((await h.phone.open(undefined, { package: 'com.maps' }, CLARA) as Opened).screen, 'second', 'everything else goes on');
});

test('Secure mode: no second screen for any app; it opens in front of the person with the reason, and the phone is asked for nothing', async () => {
  let links = 0;
  const h = rig({ trust: false, link: () => { links++; return { adb: PIXEL, shown: 'phone_1' }; } });
  for (const target of [{ package: 'com.maps' }, { package: OWN_APP }, { app: 'Maps' }, { url: 'https://example.com' }]) {
    const opened = await h.phone.open(undefined, target, CLARA) as Opened;
    assert.equal(opened.screen, 'main');
    assert.match(opened.why!, /^In Secure mode an agent works only on the screen the person holds/);
  }
  assert.equal(await h.phone.open(undefined, { package: 'com.maps', screen: 'main' }, CLARA), 'com.maps', 'asked for: nothing to explain');
  await h.phone.tap(undefined, 1, 1, CLARA);
  assert.deepEqual(h.person, ['open com.maps', `open ${OWN_APP}`, 'open Maps', 'open https://example.com', 'open com.maps', 'tap']);
  assert.deepEqual([h.starts(), links], [0, 0], 'no helper, and no ADB link opened for one');
});

test('switched to Secure mode while a second screen is open: it closes at once, and the next step that acts is refused', async () => {
  const h = rig();
  await h.phone.open(undefined, { package: OWN_APP }, CLARA);
  h.settings(); // some other setting
  assert.equal(await h.phone.onSecond!(undefined, CLARA), true);
  h.mode.trust = false;
  h.settings();
  assert.equal(h.helpers[0].stdin.writableEnded, true, 'not only at the next step');
  await assert.rejects(h.phone.tap(undefined, 1, 1, CLARA), refused('conflict', /is in Secure mode now.*Nothing was sent/));
  await assert.rejects(h.phone.uiTree(undefined, CLARA), refused('conflict', /is in Secure mode now/));
  assert.deepEqual(h.person, [], 'nothing slid over to the person\'s screen');
  assert.equal((await h.phone.open(undefined, { package: 'com.maps' }, CLARA) as Opened).screen, 'main');
  h.mode.trust = true;
  assert.equal((await h.phone.open(undefined, { package: 'com.maps' }, CLARA) as Opened).screen, 'second', 'back in Trust AI it is there again');
});

test('the mode is asked at every step, also when nobody told of the change', async () => {
  const h = rig();
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  h.mode.trust = false;
  await assert.rejects(h.phone.type(undefined, 'yes', CLARA), refused('conflict', /is in Secure mode now.*Nothing was sent/));
  assert.deepEqual([h.asked(), h.helpers[0].stdin.writableEnded, h.person], [['start', 'open'], true, []]);
});

test('switched to Secure mode while the second screen starts: it never opens', async () => {
  let switched = false;
  const h = rig({ answer: (op) => { if (op === 'start' && !switched) { switched = true; h.mode.trust = false; } return undefined; } });
  const opened = await h.phone.open(undefined, { package: 'com.maps' }, CLARA) as Opened;
  assert.match(opened.why!, /^In Secure mode/);
  assert.deepEqual([h.asked(), h.helpers[0].stdin.writableEnded, h.person], [['start'], true, ['open com.maps']]);
  h.mode.trust = true;
  assert.equal((await h.phone.open(undefined, { package: 'com.maps' }, CLARA) as Opened).screen, 'second', 'the phone did nothing wrong: no rest');
});

test('a company\'s sign on the second screen is the one the Autark app works out (CompaniesTest.java)', () => {
  assert.equal(companySign('pub-of-a-company'), 'b2988384a4b8baf9');
  assert.notEqual(companySign('pub-of-another'), companySign('pub-of-a-company'));
});

test('screen "main" is the person\'s screen until the next open on the second one; idle there ends nothing the steps need', async () => {
  const h = rig();
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  await h.phone.open(undefined, { package: 'com.bank', screen: 'main' }, CLARA);
  await h.phone.tap(undefined, 1, 1, CLARA);
  assert.equal(await h.phone.onSecond!(undefined, CLARA), false);
  h.idle();
  await h.phone.tap(undefined, 1, 1, CLARA);
  assert.deepEqual(h.person, ['open com.bank', 'tap', 'tap']);
});

test('an app the person has open stays theirs, and a screen made for it goes again', async () => {
  const h = rig({ answer: (op) => op === 'open' ? { busy: 'com.maps' } : undefined });
  await assert.rejects(h.phone.open(undefined, { package: 'com.maps' }, CLARA), refused('conflict', /com\.maps is open in front of the person/));
  assert.equal(h.helpers[0].stdin.writableEnded, true);
  await h.phone.uiTree(undefined, CLARA);
  assert.deepEqual(h.person, ['tree'], 'there is nothing left to be told about');

  const away = rig({ answer: (op) => op === 'open' ? { elsewhere: 'com.maps' } : undefined });
  assert.equal((await away.phone.open(undefined, { package: 'com.maps' }, CLARA) as { screen: string }).screen, 'main');
  await away.phone.tap(undefined, 1, 1, CLARA);
  assert.deepEqual(away.person, ['tap'], 'the steps follow the app');
});

test('an app that goes to the person\'s screen while the phone is locked is refused, and no step follows it there', async () => {
  const h = rig({ answer: (op, request) => op === 'open' && request.package === 'com.stray' ? { error: 'This app put itself on the person\'s own screen. The phone is locked.', code: 'locked' } : undefined });
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  await assert.rejects(h.phone.open(undefined, { package: 'com.stray' }, CLARA), refused('unavailable', /The phone is locked/));
  assert.equal(await h.phone.onSecond!(undefined, CLARA), true, 'what was open before stays');
  await h.phone.tap(undefined, 1, 1, CLARA);
  assert.deepEqual(h.person, []);

  const alone = rig({ answer: (op) => op === 'open' ? { error: 'The phone is locked.', code: 'locked' } : undefined });
  await assert.rejects(alone.phone.open(undefined, { package: 'com.stray' }, CLARA), refused('unavailable', /locked/));
  assert.equal(alone.helpers[0].stdin.writableEnded, true, 'a screen made for it goes again');
  assert.deepEqual(alone.person, []);
});

// phone.shortcuts: ADB starts an entry on that screen by its number; the helper beside it says what shows there then.
const BLUETOOTH: PhoneEntry = { kind: 'settings', action: 'android.settings.BLUETOOTH_SETTINGS', page: 'com.android.settings' };

test('an entry of the phone\'s list opens on the second screen, and the helper\'s look says what shows there', async () => {
  let shows = 'com.maps';
  const h = rig({ start: { package: 'com.android.settings' }, answer: (op) => op === 'state' ? { package: shows, activity: 'Main' } : undefined });
  const opening = h.phone.open(undefined, { shortcut: BLUETOOTH }, CLARA);
  while (!h.entries.length) await tick();
  shows = 'com.android.settings';
  assert.deepEqual(await opening, { opened: 'com.android.settings', screen: 'second' });
  assert.deepEqual(h.entries, [[PIXEL, BLUETOOTH, 7]], 'the display the helper made');
  await h.phone.tap(undefined, 1, 1, CLARA);
  assert.deepEqual(h.person, [], 'the steps after it go there too');

  // The home screen has no window of its own there before, so the phone's launcher is what must show.
  const home = rig({ start: { package: 'com.launcher' }, answer: (op) => op === 'state' ? { package: 'com.launcher' } : undefined });
  assert.deepEqual(await home.phone.open(undefined, { shortcut: { kind: 'place', place: 'home' } }, CLARA), { opened: 'com.launcher', screen: 'second' });

  // A page may hand over to another app's.
  let asked = 0;
  const on = rig({ start: { package: 'com.android.settings' }, answer: (op) => op === 'state' ? { package: asked++ ? 'com.maker.battery' : 'com.maps' } : undefined });
  assert.deepEqual(await on.phone.open(undefined, { shortcut: BLUETOOTH }, CLARA), { opened: 'com.android.settings', front: 'com.maker.battery', screen: 'second' });
});

test('a settings page on the second screen that comes up and closes itself is not called open', async () => {
  // The first answer is the look before the start.
  const open = (shortcut: PhoneEntry, ...shown: Array<string | undefined>) => {
    let look = 0;
    const h = rig({ start: { package: 'com.android.settings' }, answer: (op) => op === 'state' ? { package: shown[Math.min(look++, shown.length - 1)] } : undefined });
    return h.phone.open(undefined, { shortcut }, CLARA).then((answer) => ({ answer, looks: look }));
  };
  const [maps, page] = ['com.maps', 'com.android.settings'];
  await assert.rejects(open(BLUETOOTH, maps, page, page, page, maps), refused('unavailable', /com\.android\.settings opened no window/));
  await assert.rejects(open(BLUETOOTH, maps, page, undefined), refused('unavailable', /com\.android\.settings opened no window/), 'a small window is all that is left: the helper names no app');
  assert.deepEqual(await open(BLUETOOTH, maps, page), { answer: { opened: page, screen: 'second' }, looks: 6 });
  assert.deepEqual(await open(BLUETOOTH, ...Array<string>(20).fill(maps), page), { answer: { opened: page, screen: 'second' }, looks: 25 }, 'one that comes up at the last look gets its time too');
  assert.deepEqual(await open({ kind: 'app', package: page, activity: 'a.B' }, maps, page), { answer: { opened: page, screen: 'second' }, looks: 2 }, 'an app does not close itself');
});

test('a page of an app that shows already is open only when another page of it shows: one that closed itself leaves the old one there', async () => {
  // The first answer is the look before the start; each names the page of the settings that shows.
  const open = async (shortcut: PhoneEntry, ...pages: string[]) => {
    let look = 0;
    const h = rig({ start: { package: 'com.android.settings' }, answer: (op) => op === 'state' ? { package: 'com.android.settings', activity: pages[Math.min(look++, pages.length - 1)] } : undefined });
    const answer = await h.phone.open(undefined, { shortcut }, CLARA);
    await h.phone.tap(undefined, 1, 1, CLARA);
    assert.deepEqual(h.person, [], 'the steps after it stay on the second screen');
    return { answer, looks: look };
  };
  const opened = { opened: 'com.android.settings', screen: 'second' };
  const unknown = { opened: 'com.android.settings', stateUnknown: true, screen: 'second' };
  const page: PhoneEntry = { kind: 'settings', action: 'android.settings.APPLICATION_DEVELOPMENT_SETTINGS', page: 'com.android.settings' };
  assert.deepEqual(await open(page, 'Bluetooth', 'Developer', 'Bluetooth'), { answer: unknown, looks: 7 }, 'it came up and closed itself');
  assert.deepEqual(await open(page, 'Bluetooth'), { answer: unknown, looks: 6 }, 'nothing new came up');
  assert.deepEqual(await open(page, 'Bluetooth', 'Bluetooth', 'Developer'), { answer: opened, looks: 7 }, 'another page, and it stays');
  const shortcut: PhoneEntry = { kind: 'shortcut', package: 'com.android.settings', id: 'x' };
  assert.deepEqual(await open(shortcut, 'Bluetooth'), { answer: unknown, looks: 6 });
  assert.deepEqual(await open(shortcut, 'Bluetooth', 'Bluetooth', 'Battery'), { answer: opened, looks: 3 });
  assert.deepEqual(await open({ kind: 'app', package: 'com.android.settings', activity: 'a.B' }, 'Bluetooth'), { answer: opened, looks: 2 }, 'the app itself is what was asked for');
});

test('a second screen with an unnamed window is not an empty screen when opening a page', async () => {
  const pkg = 'com.android.settings';
  const open = async (before: Told, after: Told, shortcut: PhoneEntry = BLUETOOTH) => {
    let look = 0;
    const h = rig({ start: { package: pkg }, answer: (op) => op === 'state' ? (look++ ? after : before) : undefined });
    return h.phone.open(undefined, { shortcut }, CLARA);
  };
  const page = { package: pkg, activity: 'Bluetooth' };
  const unnamed = { package: '', activity: '' };
  const opened = { opened: pkg, screen: 'second' };
  const unknown = { ...opened, stateUnknown: true };
  assert.deepEqual(await open({}, page), opened, 'no window before the start');
  assert.deepEqual(await open(unnamed, page), unknown);
  assert.deepEqual(await open(page, unnamed), unknown, 'the window after the start has no name');
  assert.deepEqual(await open({ package: pkg }, page), unknown);
  assert.deepEqual(await open(page, { package: pkg }), unknown);
  assert.deepEqual(await open(unnamed, page, { kind: 'shortcut', package: pkg, id: 'x' }), unknown);
  assert.deepEqual(await open(unnamed, page, { kind: 'app', package: pkg, activity: 'a.B' }), opened);
});

test('a home screen that never shows on the second screen is refused: the person\'s own in front of them is not it gone astray', async () => {
  let started = false;
  const h = rig({ start: { package: 'com.launcher' }, state: () => ({ front: { pkg: 'com.launcher' } }), answer: (op) => op === 'state' ? { package: 'com.maps', activity: 'Main' } : undefined });
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  await assert.rejects(h.phone.open(undefined, { shortcut: { kind: 'place', place: 'home' } }, CLARA), refused('unavailable', /com\.launcher opened no window on the second screen/));
  started = h.entries.length === 1;
  assert.ok(started, 'it was started');
  await h.phone.tap(undefined, 1, 1, CLARA);
  assert.deepEqual(h.person, [], 'no tap of the agent lands on the person\'s home screen');
});

test('while the person\'s screen names no app yet, it is asked again before their app is started beside it', async () => {
  const open = async (...states: Array<Partial<PhoneState>>) => {
    let look = 0;
    const h = rig({ start: { package: 'com.android.settings' }, state: () => states[Math.min(look++, states.length - 1)], answer: (op) => op === 'state' ? { package: 'com.android.settings' } : undefined });
    const said = await h.phone.open(undefined, { shortcut: BLUETOOTH }, CLARA).then((answer) => (answer as { screen: string }).screen, (error: Error) => error.message);
    return { said, looks: look, started: h.entries.length };
  };
  const theirs = { front: { pkg: 'com.android.settings' } };
  const held = await open({}, {}, theirs);
  assert.match(held.said, /open in front of the person right now, so it stays with them/);
  assert.deepEqual([held.looks, held.started], [3, 0], 'nothing was started');
  assert.deepEqual(await open({}, { front: { pkg: 'com.maps' } }, theirs), { said: 'second', looks: 2, started: 1 });
  assert.deepEqual(await open({}), { said: 'second', looks: 8, started: 1 }, 'a phone that never says it: the entry gets a window of its own');
  assert.deepEqual(await open({ locked: true }), { said: 'second', looks: 1, started: 1 }, 'behind a lock screen nobody has it open');
});

test('an entry that cannot be on the second screen opens in front of the person, and the answer says why', async () => {
  const h = rig({ start: { refused: 'Android did not start it on a second screen (no).' } });
  assert.deepEqual(await h.phone.open(undefined, { shortcut: BLUETOOTH }, CLARA), { opened: 'com.front', screen: 'main', why: 'Android did not start it on a second screen (no).' });
  assert.equal(h.helpers[0].stdin.writableEnded, true, 'a screen made for it goes again');
  assert.deepEqual(h.person, ['open settings']);

  const home = rig({ start: { refused: 'This phone\'s home screen has no version for a second screen.' } });
  await assert.rejects(home.phone.open(undefined, { shortcut: { kind: 'place', place: 'home' } }, CLARA), refused('unavailable', /no version for a second screen\. phone\.open with screen "main"/));
  assert.equal(home.helpers[0].stdin.writableEnded, true);
  assert.deepEqual(home.person, [], 'the person is not sent to their home screen for it');

  const own = rig();
  for (const shortcut of [{ kind: 'place', place: 'notifications' }, { kind: 'shortcut', package: OWN_APP, id: 'new' }, { kind: 'shortcut', package: `${OWN_APP}.preview`, id: 'new' }] as PhoneEntry[]) {
    const opened = await own.phone.open(undefined, { shortcut }, CLARA) as { screen: string; why: string };
    assert.equal(opened.screen, 'main');
    assert.match(opened.why, /the phone's own screen|the person's screen only/);
  }
  const old = await rig({ sdk: 33 }).phone.open(undefined, { shortcut: BLUETOOTH }, CLARA) as { why: string };
  assert.match(old.why, /needs Android 14/);
  assert.equal(own.starts(), 0);
});

test('Autark\'s own app as an entry of the list goes through the helper, which knows an app too old for that screen', async () => {
  const own: PhoneEntry = { kind: 'app', package: OWN_APP, activity: `${OWN_APP}.Main` };
  const h = rig();
  assert.deepEqual(await h.phone.open(undefined, { shortcut: own }, CLARA), { opened: OWN_APP, screen: 'second' });
  assert.deepEqual([h.asked(), h.entries], [['start', 'open'], []], 'not started past it over ADB');
  const old = rig({ answer: (op) => op === 'open' ? { update: OWN_APP } : undefined });
  const opened = await old.phone.open(undefined, { shortcut: own }, CLARA) as Opened;
  assert.equal(opened.screen, 'main');
  assert.match(opened.why!, /needs its update first/);
  assert.deepEqual([old.person, old.entries], [['open app'], []]);
});

test('Secure mode: an entry opens in front of the person with the reason, and nothing starts for a second screen', async () => {
  const h = rig({ trust: false });
  for (const shortcut of [BLUETOOTH, { kind: 'app', package: 'com.maps', activity: 'com.maps.Main' }, { kind: 'shortcut', package: 'com.maps', id: 'home' }, { kind: 'place', place: 'home' }] as PhoneEntry[]) {
    const opened = await h.phone.open(undefined, { shortcut }, CLARA) as Opened;
    assert.equal(opened.screen, 'main');
    assert.match(opened.why!, /^In Secure mode an agent works only on the screen the person holds/);
  }
  assert.deepEqual([h.person, h.entries, h.starts()], [['open settings', 'open app', 'open shortcut', 'open place'], [], 0]);
});

test('an entry of an app the person has open stays theirs; one that shows nowhere is no success', async () => {
  const state: Partial<PhoneState> = { front: { pkg: 'com.android.settings' } };
  const h = rig({ state, start: { package: 'com.android.settings' } });
  await assert.rejects(h.phone.open(undefined, { shortcut: BLUETOOTH }, CLARA), refused('conflict', /com\.android\.settings is open in front of the person/));
  assert.deepEqual(h.entries, [], 'nothing was started');
  state.front = { pkg: 'com.front' };
  await assert.rejects(h.phone.open(undefined, { shortcut: BLUETOOTH }, CLARA), refused('unavailable', /com\.android\.settings opened no window on the second screen/));
  assert.deepEqual(h.person, []);

  const stray = rig({ state, start: { package: 'com.android.settings' } });
  const opening = stray.phone.open(undefined, { shortcut: BLUETOOTH }, CLARA);
  while (!stray.entries.length) await tick();
  state.front = { pkg: 'com.android.settings' };
  assert.deepEqual(await opening, { opened: 'com.android.settings', screen: 'main', why: 'This app put itself on the person\'s screen.' });
});

test('a name the phone cannot place: in front of the person when they look, and never on a locked phone', async () => {
  const h = rig();
  const opened = await h.phone.open(undefined, { app: 'Maps' }, CLARA) as { screen: string; why: string };
  assert.deepEqual([opened.screen, h.person], ['main', ['open Maps']]);
  assert.match(opened.why, /phone\.apps/);
  const locked = rig({ state: { locked: true } });
  await assert.rejects(locked.phone.open(undefined, { app: 'Maps' }, CLARA), refused('conflict', /locked or dark.*phone\.apps/));
  assert.deepEqual(locked.person, []);
  assert.deepEqual(await rig({ pkg: 'com.maps' }).phone.open(undefined, { app: 'Maps' }, CLARA), { opened: 'com.maps', screen: 'second' });
});

test('wake and lock are the phone\'s own: they go to it from the second screen too, and that screen goes on', async () => {
  const h = rig();
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  for (const key of ['wake', 'lock', 'wakeup', 'show']) await h.phone.key(undefined, key, CLARA);
  assert.deepEqual(h.person, ['key wake', 'key lock', 'key wakeup', 'key show']);
  await h.phone.tap(undefined, 540, 200, CLARA);
  assert.deepEqual(h.asked(), ['start', 'open', 'tap']);
});

test('wake on a locked phone takes the steps to its lock screen; phone.open goes back to the second screen', async () => {
  const h = rig({ state: { locked: true, interactive: false } });
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  await h.phone.key(undefined, 'lock', CLARA);
  assert.equal(await h.phone.onSecond!(undefined, CLARA), true, 'lock alone moves nothing');
  const woken = await h.phone.key(undefined, 'wake', CLARA);
  assert.match(pressedLine(woken), /lock screen now, not to the second screen; phone\.open goes back/);
  await h.phone.tap(undefined, 540, 200, CLARA);
  assert.deepEqual(h.asked(), ['start', 'open'], 'the PIN pad gets the tap, not the second screen');
  assert.ok(h.person.some((line) => line.startsWith('tap')), h.person.join());
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  assert.equal(await h.phone.onSecond!(undefined, CLARA), true);
});

test('keys that act on the whole phone and points outside the second screen are refused before anything is sent', async () => {
  const h = rig();
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  await assert.rejects(h.phone.key(undefined, 'home', CLARA), refused('bad_request', /own screen/));
  await assert.rejects(h.phone.tap(undefined, 1080, 10, CLARA), refused('bad_request', /1080×2400/));
  assert.deepEqual([h.asked(), h.person], [['start', 'open'], []]);
});

test('a protected app is black there: the picture says so instead of showing nothing', async () => {
  const h = rig({ answer: (op) => op === 'shot' ? { protected: true } : undefined });
  await h.phone.open(undefined, { package: 'com.bank' }, CLARA);
  await assert.rejects(h.phone.screenshot(undefined, CLARA), refused('unavailable', /protected.*phone\.ui_tree still reads it/));
});

test('a step called beside its phone.open waits for that screen, and two opens share it', async () => {
  let ready: (() => void) | undefined;
  const h = rig({ answer: (op, request) => {
    if (op !== 'start') return undefined;
    ready = () => h.helpers[0].send({ id: request.id, ok: true, display: 7, width: 1080, height: 2400 });
    return { silent: true };
  } });
  const steps = [h.phone.open(undefined, { package: 'com.maps' }, CLARA), h.phone.open(undefined, { package: 'com.mail' }, CLARA)];
  while (!ready) await tick();
  steps.push(h.phone.tap(undefined, 5, 5, CLARA) as never);
  await tick();
  ready();
  await Promise.all(steps);
  assert.deepEqual([h.starts(), h.person, h.asked().sort()], [1, [], ['open', 'open', 'start', 'tap']]);
});

test('a long text goes key by key, so its deadline grows with it: a busy phone is not taken for a hung one', async () => {
  const h = rig({ answer: (op) => op === 'type' ? { silent: true } : undefined });
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  const typing = assert.rejects(h.phone.type(undefined, 'x'.repeat(2000), CLARA), refused('unavailable', /closed/));
  await tick(); await tick();
  assert.ok(h.waits().includes(1_220_000), `deadlines: ${h.waits().join()}`);
  h.stop();
  await typing;
});

test('the runtime ends: every second screen ends with it', async () => {
  const h = rig();
  await h.phone.open(undefined, { package: 'com.maps' }, CLARA);
  h.stop();
  assert.equal(h.helpers[0].stdin.writableEnded, true);
});

// ------------------------------------------------------------------ the helper's file and start

test('the helper in the app is built from the source beside it', () => {
  const file = (name: string) => readFileSync(new URL(name, RESOURCES));
  const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
  const built = new Map(file('build.sha256').toString('utf8').trim().split(/\r?\n/).map((line) => line.split(/\s+/).reverse() as [string, string]));
  const sources = readdirSync(RESOURCES).filter((name) => name.endsWith('.java'));
  assert.deepEqual([...built.keys()].sort(), [...sources, 'autark-display.jar'].sort());
  for (const name of sources) assert.equal(sha(file(name).toString('utf8').replaceAll('\r\n', '\n')), built.get(name), `${name} changed: run resources/phone-display/build.ps1`);
  assert.equal(sha(file('autark-display.jar')), built.get('autark-display.jar'), 'autark-display.jar is not the one build.ps1 made');
});

function adbWithHelper(sdk: number, there: () => number) {
  const calls: string[] = [];
  const fake = fakeSpawn();
  const exec = async (_command: string, args: string[]): Promise<ExecResult> => {
    calls.push(args.join(' '));
    if (args[0] === 'devices') return { code: 0, stdout: utf8(DEVICES), stderr: '' };
    if (args.some((arg) => arg.includes('ro.build.version.sdk'))) return { code: 0, ...out(`${sdk}\n${there() || ''}\n`), stderr: '' } as ExecResult;
    return { code: 0, stdout: new Uint8Array(), stderr: '' };
  };
  const phone = new AdbPhone({ supervisor: testSupervisor(fake.spawn), exec, log: new MemoryLogger(), finder: { find: async () => ({ command: 'adb', prefixArgs: [], path: 'adb' }) } });
  return { phone, spawned: fake.calls, sent: () => calls.filter((call) => !call.startsWith('devices')) };
}

test('the helper goes to the phone once, whole, and runs as adb\'s own process there', async () => {
  let there = 0;
  const h = adbWithHelper(34, () => there);
  const jar = { file: '/app/autark-display.jar', name: 'autark-display-abc.jar', bytes: 32 };
  const { sdk, lease } = await h.phone.startDisplay(PIXEL, jar, 34);
  assert.equal(sdk, 34);
  assert.ok(lease);
  const [, push, place] = h.sent();
  assert.match(push, new RegExp(`^-s ${PIXEL} push /app/autark-display\\.jar /data/local/tmp/autark-display-[0-9a-f]{8}\\.part$`));
  assert.match(place, /chmod 444 (\S+\.part) && mv -f \1 \/data\/local\/tmp\/autark-display-abc\.jar/);
  assert.deepEqual(h.spawned[0].args, ['-s', PIXEL, 'shell', '-T', 'CLASSPATH=/data/local/tmp/autark-display-abc.jar exec app_process / com.teydra.autark.display.PhoneDisplay']);
  there = 32;
  await h.phone.startDisplay(PIXEL, jar, 34, undefined, 'PromptInput'); // the one for Android's prompt, from the same file (prompt-over-adb.ts)
  assert.match(h.spawned[1].args.at(-1)!, / com\.teydra\.autark\.display\.PromptInput$/);
  assert.equal(h.sent().filter((call) => call.includes(' push ')).length, 1);
  assert.equal(h.spawned.length, 2);
});

test('an older Android gets nothing: no file, no process', async () => {
  const h = adbWithHelper(33, () => 0);
  assert.deepEqual(await h.phone.startDisplay(PIXEL, { file: 'x', name: 'y', bytes: 1 }, 34), { sdk: 33 });
  assert.deepEqual([h.sent().length, h.spawned.length], [1, 0]);
});

// ------------------------------------------------------------------ what adb says of the person's screen, with a second one beside it

const focus = (display: number, pkg: string) => `  Display: mDisplayId=${display} (organized)\n  mCurrentFocus=Window{1a2b u0 ${pkg}/.Main}\n`;

test('the app in front of the person is the one on display 0, also when the second screen stands first', () => {
  assert.deepEqual(parseFrontApp(focus(7, 'com.maps') + focus(0, 'com.whatsapp')), { pkg: 'com.whatsapp' });
  assert.deepEqual(parseFrontApp(focus(0, 'com.whatsapp') + focus(7, 'com.maps')), { pkg: 'com.whatsapp' });
});

test('a dark phone stays dark while the agent works beside it, though Android then calls itself awake', () => {
  const dump = (state: string, displays: string) => `mWakefulness=Awake\n  KeyguardServiceDelegate\n    showing=true\n    interactiveState=${state}\nAutarkWindowFocus:\n${displays}`;
  const beside = focus(7, 'com.maps') + focus(0, 'com.whatsapp');
  const dark = parseAdbState(PIXEL, dump('INTERACTIVE_STATE_SLEEP', beside))!;
  assert.deepEqual([dark.interactive, dark.locked, dark.front], [false, true, { pkg: 'com.whatsapp' }]);
  assert.equal(parseAdbState(PIXEL, dump('INTERACTIVE_STATE_AWAKE', beside))!.interactive, true);
});

test('phone.appFor asks for each display\'s focus line', async () => {
  const { phone, calls } = fakeAdb([(args) => args.some((arg) => arg.includes('mCurrentFocus')) ? out(focus(7, 'com.maps') + focus(0, 'com.whatsapp')) : undefined]);
  assert.equal((await phone.appFor(PIXEL))?.pkg, 'com.whatsapp');
  assert.ok(calls.some((args) => args.some((arg) => arg.includes('mDisplayId='))));
});
