// Input secrets on the phone (owner 06.12.2026): phone.record_input stores the person's own touches as a secret of
// kind input-sequence and gives the agent only the handle and a description; phone.enter_input replays it once after
// checking size, app, layout and labels – a shifted layout is followed, a shuffled keypad or another screen is refused
// with nothing touched, and a replay after which the screen looks the same marks it "check needed", so the next one needs
// the person's ✓. Owns: these assertions only. Never: a real phone or adb.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { phoneInputTools, screenNodes } from '../../../src/runtime/phone/input-tools.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { recordingOf } from '../../../src/runtime/phone/app-driver.ts';
import { parseInput, type RawRecording } from '../../../src/runtime/secrets/input-sequence.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { PhoneNode } from '../../../src/runtime/phone/uiautomator.ts';
import type { PhoneStroke, PhoneExpect } from '../../../src/runtime/phone/driver.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

const host = {
  encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
  decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
};
const W = 1080, H = 2400, APP = 'com.example.keypad', SERIAL = 'dev_s9';
const KEY = 200; // key size in px

/** A 0–9 keypad: 1–9 in 3×3, 0 under 8; `labels` in reading order, `dy` moves the whole pad. */
function keypad(labels = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'], dy = 0): PhoneNode[] {
  const nodes: PhoneNode[] = [{ index: 0, depth: 0, parent: -1, cls: 'FrameLayout', pkg: APP, bounds: [0, 0, W, H] }];
  labels.forEach((label, i) => {
    const col = i < 9 ? i % 3 : 1, row = i < 9 ? Math.floor(i / 3) : 3;
    const l = 140 + col * 300, t = 1000 + row * 300 + dy;
    // The key is a clickable frame; its digit is a TextView inside it (the label comes from the child).
    const key = nodes.length;
    nodes.push({ index: key, depth: 1, parent: 0, cls: 'FrameLayout', id: `${APP}:id/key`, pkg: APP, bounds: [l, t, l + KEY, t + KEY], clickable: true });
    nodes.push({ index: key + 1, depth: 2, parent: key, cls: 'TextView', text: label, pkg: APP, bounds: [l + 60, t + 60, l + 140, t + 140] });
  });
  return nodes;
}
const centre = (label: string) => {
  const i = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].indexOf(label);
  const col = i < 9 ? i % 3 : 1, row = i < 9 ? Math.floor(i / 3) : 3;
  return { x: 140 + col * 300 + KEY / 2, y: 1000 + row * 300 + KEY / 2, b: [140 + col * 300, 1000 + row * 300, 140 + col * 300 + KEY, 1000 + row * 300 + KEY] as [number, number, number, number] };
};

/** The person taps 1 3 5 7 on the keypad; the screen moves on afterwards. */
function recording(): RawRecording {
  const pin = ['1', '3', '5', '7'];
  return {
    screen: { w: W, h: H, rotation: 0, density: 420 }, app: APP, locked: false,
    elements: pin.map((label) => ({ cls: 'FrameLayout', id: `${APP}:id/key`, b: centre(label).b, label })),
    strokes: pin.map((label, i) => ({ t: i * 400, d: 60, p: [[centre(label).x, centre(label).y, 0, i], [centre(label).x + 2, centre(label).y + 1, 60, i]] })),
    clickables: keypad().filter((node) => node.clickable).map((node) => node.bounds!),
    changed: true,
  };
}

interface Screen { app: string; locked: boolean; w: number; h: number; nodes: PhoneNode[]; interactive: boolean }

function setup(options: { works?: (strokes: PhoneStroke[]) => boolean; answer?: 'yes' | 'no' | 'none'; record?: () => RawRecording; adbOnly?: boolean; onWake?: (screen: Screen) => void; onSwipe?: (screen: Screen) => void } = {}) {
  const db = new Db(':memory:');
  migrate(db);
  const vault = new SecretVault({ db, host, clock: new ManualClock() });
  const screen: Screen = { app: APP, locked: false, w: W, h: H, nodes: keypad(), interactive: true };
  const gestures: Array<{ strokes: PhoneStroke[]; expect: PhoneExpect }> = [];
  const asked: string[] = [];
  const typed: string[] = [];
  const calls: string[] = []; // the order of what the phone was told: key, swipe, gesture
  const aborted = new AbortController();
  const phone = {
    devices: async () => [{ serial: SERIAL, state: 'device', transport: 'autark-app', model: 'Galaxy S9' }],
    state: async () => ({ serial: SERIAL, interactive: screen.interactive, locked: screen.locked, biometric: false, front: { pkg: screen.app } }),
    uiTree: async () => ({ serial: SERIAL, text: '(tree text)', count: screen.nodes.length, truncated: false, nodes: screen.nodes, screen: { width: screen.w, height: screen.h } }),
    say: async (_serial: unknown, line: string) => { asked.push(line); return { serial: SERIAL, answer: options.answer ?? 'yes' }; },
    type: async (_serial: unknown, value: string) => { typed.push(value); },
    key: async (_serial: unknown, name: string) => { calls.push(`key:${name}`); options.onWake?.(screen); return name; },
    swipe: async () => { calls.push('swipe'); options.onSwipe?.(screen); },
    ...(options.adbOnly ? {} : {
      record: async () => ({ serial: SERIAL, ...(options.record ?? recording)() }),
      gesture: async (_serial: unknown, strokes: PhoneStroke[], expect: PhoneExpect) => {
        gestures.push({ strokes, expect });
        calls.push('gesture');
        if ((options.works ?? (() => true))(strokes)) { screen.app = 'com.example.home'; screen.nodes = [{ index: 0, depth: 0, parent: -1, cls: 'FrameLayout', bounds: [0, 0, W, H] }]; }
      },
    }),
  };
  const services = { db, secrets: vault, devices: { self: () => ({ id: 'dev_pc', name: 'Desk' }), list: () => [] } } as unknown as RuntimeServices;
  const ctx = { agent: { id: 'ag_konrad', name: 'Konrad' }, runId: 'run_1', mode: 'computer', services, signal: aborted.signal, status() {} } as unknown as ToolContext;
  const tools = new Map([...phoneInputTools(phone as never), ...phoneTools(phone as never)].map((tool) => [tool.name, tool]));
  const run = (name: string, args: Record<string, unknown>) => tools.get(name)!.run(args as never, ctx);
  return { vault, screen, gestures, asked, typed, run, tools, ctx, calls, aborted };
}
const text = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const DESCRIPTION = 'Test page keypad 0–9 on the S9, keys in the lower half.';

async function recorded(f: ReturnType<typeof setup>) {
  const out = await f.run('phone.record_input', { name: 'Test keypad PIN', description: DESCRIPTION });
  assert.equal(out.isError ?? false, false, text(out));
  const secret = /secret:\/\/[\w-]+/.exec(text(out))![0];
  return { out, secret, id: secret.slice('secret://'.length) };
}
const stored = async (f: ReturnType<typeof setup>, id: string) => parseInput(await f.vault.use(id, 'ag_test', SERIAL, true));

test('record: the agent gets the handle and a description with the layout, never a point, a label or the value', async () => {
  const f = setup();
  const { out, id } = await recorded(f);
  const said = text(out);
  assert.match(said, /Stored the person's input as secret:\/\//);
  assert.match(said, new RegExp(DESCRIPTION.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(said, /10 clickable areas at record time/);
  assert.match(said, /3 columns × 4 rows/);
  for (const leak of ['autark-input', '"strokes"', String(centre('3').x), String(centre('7').y), 'id/key', '0.2222']) assert.ok(!said.includes(leak), `output leaks ${leak}`);
  const info = f.vault.list().find((entry) => entry.id === id)!;
  assert.equal(info.kind, 'input-sequence');
  assert.equal(info.hint, 'Ready · phone input');
  assert.ok(info.tags?.includes('input-sequence'));
  assert.ok(!info.description?.includes('"label"'));
  const value = await stored(f, id);
  assert.equal(value.device, SERIAL);
  assert.equal(value.app, APP);
  assert.deepEqual(value.screen, { w: W, h: H, rotation: 0, density: 420 });
  assert.deepEqual(value.elements.map((element) => element.label), ['1', '3', '5', '7'], 'the labels stay inside the secret');
  assert.equal(value.fingerprint.length, 10);
  assert.equal(value.strokes[0].p[0][0], Math.round((centre('1').x / W) * 10_000) / 10_000, 'points are stored normalized');
  assert.deepEqual(value.log.map((entry) => [entry.action, entry.agent, entry.device]), [['record', 'Konrad', SERIAL]]);
});

test('record: ✕, the timeout and an ADB-only phone store nothing', async () => {
  for (const code of ['cancelled', 'timeout'] as const) {
    const f = setup({ record: () => { throw new WorkforceError(code, 'stopped'); } });
    const out = await f.run('phone.record_input', { name: 'PIN', description: DESCRIPTION });
    assert.equal(out.isError, true);
    assert.match(text(out), /Nothing was recorded/);
    assert.equal(f.vault.list().length, 0);
  }
  const adb = setup({ adbOnly: true });
  const out = await adb.run('phone.record_input', { name: 'PIN', description: DESCRIPTION });
  assert.equal(out.isError, true);
  assert.match(text(out), /Autark app/);
});

// Review 06.12.2026, #198 finding 1: a touch the app got and the recording missed – the phone keeps nothing and says so.
test('record: a touch the recording missed (the phone answers conflict) stores nothing and tells the agent plainly', async () => {
  const lost = 'The app got a touch the recording missed (made while the red frame was faded). Nothing was recorded. Record it again: one touch at a time, each after the red frame is bright again.';
  const f = setup({ record: () => { throw new WorkforceError('conflict', lost); } });
  const out = await f.run('phone.record_input', { name: 'PIN', description: DESCRIPTION });
  assert.equal(out.isError, true);
  assert.match(text(out), /recording missed.*Record it again/);
  assert.equal(f.vault.list().length, 0);
});

// Re-review 06.12.2026: the click count only works when Android delivers every click at once. With the service's
// notificationTimeout (1000 ms in accessibility_service.xml) it keeps only the newest click of a quick PIN and delivers it
// after the count ended – so a touch that slipped through the faded layer would never show.
test('record: while the phone counts the apps\' clicks, its notificationTimeout is 0 and restored afterwards', () => {
  const android = new URL('../../../../android/', import.meta.url);
  const service = readFileSync(new URL('app/src/main/java/com/teydralab/autark/android/phoneuse/UseService.java', android), 'utf8');
  const watch = service.slice(service.indexOf('private int watchClicks('), service.indexOf('private boolean passStroke('));
  assert.ok(watch.length > 0, 'watchClicks is found');
  assert.match(watch, /info\.notificationTimeout = RecordRule\.clickCountTimeout\(true,/, 'every click arrives on its own while counting');
  assert.match(watch, /info\.notificationTimeout = RecordRule\.clickCountTimeout\(false,/, 'the configured timeout comes back after');
  const config = readFileSync(new URL('app/src/main/res/xml/accessibility_service.xml', android), 'utf8');
  assert.match(config, /android:notificationTimeout="\d+"/, 'the configured timeout this guards against');
});

// Review 06.12.2026, #198 finding 2: the person may take 60 s; a replay must fit the phone's 15 s gesture.
test('slow recording: long pauses are shortened so the replay fits; a single over-long swipe is refused at save', async () => {
  const slow = () => ({ ...recording(), strokes: recording().strokes.map((stroke, i) => ({ ...stroke, t: i * 10_000 })) });
  const f = setup({ record: slow });
  const { secret, id } = await recorded(f);
  assert.deepEqual((await stored(f, id)).strokes.map((stroke) => stroke.t), [0, 10_000, 20_000, 30_000], 'the stored timing stays as recorded');
  const out = await f.run('phone.enter_input', { secret });
  assert.equal(out.isError ?? false, false, text(out));
  const strokes = f.gestures[0].strokes;
  assert.deepEqual(strokes.map((stroke) => [stroke.t, stroke.d]), [[0, 60], [1560, 60], [3120, 60], [4680, 60]], 'pauses capped at 1.5 s, each touch its own length');
  assert.ok(Math.max(...strokes.map((stroke) => stroke.t + stroke.d)) <= 15_000, 'fits the phone gesture limit (app-driver GESTURE_MAX_MS)');

  const long = setup({ record: () => ({ ...recording(), strokes: [{ t: 0, d: 16_000, p: [[centre('1').x, centre('1').y, 0, 0], [centre('9').x, centre('9').y, 16_000, -1]] }] }) });
  await assert.rejects(long.run('phone.record_input', { name: 'Slow', description: DESCRIPTION }), /longer than 15 s.*nothing was stored/);
  assert.equal(long.vault.list().length, 0);
});

// Review 06.12.2026, #198 finding 3: a custom-drawn keypad without readable labels cannot be checked for shuffling – say so.
test('unlabeled keys: record and replay say a shuffled keypad cannot be detected; labelled keys do not', async () => {
  const bare = () => keypad().filter((node) => node.cls !== 'TextView');
  const unlabeled = () => ({ ...recording(), elements: recording().elements.map(({ label: _label, ...element }) => element) });
  const f = setup({ record: unlabeled });
  f.screen.nodes = bare();
  const { out, secret } = await recorded(f);
  assert.match(text(out), /no readable labels, so a keypad that shuffles its keys cannot be detected/);
  const replay = await f.run('phone.enter_input', { secret });
  assert.equal(replay.isError ?? false, false, text(replay));
  assert.match(text(replay), /no readable labels, so a keypad that shuffles its keys cannot be detected/);

  const labelled = setup();
  const done = await recorded(labelled);
  assert.doesNotMatch(text(done.out), /no readable labels/);
  assert.doesNotMatch(text(await labelled.run('phone.enter_input', { secret: done.secret })), /no readable labels/);
});

// 09.12.2026: the person locks the phone first and wakes it themselves; the bar waits for their Start, so a dark screen is no refusal.
test('record: a dark screen does not stop it – the bar waits for the person', async () => {
  const f = setup();
  f.screen.interactive = false;
  const out = await f.run('phone.record_input', { name: 'PIN', description: DESCRIPTION });
  assert.equal(out.isError ?? false, false, text(out));
  assert.equal(f.vault.list().length, 1);
});

test('record: every end says what it was – ✕, a stopped task, the link, a missing Start or Stop, a second call', async () => {
  const ends: Array<[() => never, RegExp]> = [
    [() => { throw new WorkforceError('cancelled', 'The person tapped ✕. Nothing was recorded.'); }, /^The person tapped ✕\. Nothing was recorded\.$/],
    [() => { throw new WorkforceError('cancelled', 'The recording was stopped by the task or the link, not by the person. Nothing was recorded.'); }, /stopped by the task or the link, not by the person/],
    [() => { throw new WorkforceError('cancelled', 'Cancelled.'); }, /stopped by the task or the link, not by the person/],
    [() => { throw new WorkforceError('timeout', 'No Start within 90 s. Nothing was recorded.'); }, /No Start within 90 s/],
    [() => { throw new WorkforceError('timeout', 'No Stop within 90 s. Nothing was recorded.'); }, /No Stop within 90 s/],
    [() => { throw new WorkforceError('timeout', 'No Stop within 180 s in all. Nothing was recorded.'); }, /No Stop within 180 s in all/],
    [() => { throw new WorkforceError('conflict', 'A recording is already open on this phone. The person finishes or cancels it first; I did not touch it, and nothing new was recorded.'); }, /already open on this phone/],
    [() => { throw new WorkforceError('unavailable', 'Android did not show the recording bar. Nothing was recorded.'); }, /did not show the recording bar/],
  ];
  const seen = new Set<string>();
  for (const [end, expected] of ends) {
    const f = setup({ record: end });
    let out: ToolOutput;
    try { out = await f.run('phone.record_input', { name: 'PIN', description: DESCRIPTION }); }
    catch (error) { assert.match(String((error as Error).message), expected); continue; }
    assert.equal(out.isError, true);
    assert.match(text(out), expected);
    assert.doesNotMatch(text(out), /✕ \(or the task stopped\)/);
    seen.add(text(out));
    assert.equal(f.vault.list().length, 0);
  }
  const stopped = setup({ record: () => { throw new WorkforceError('cancelled', 'Cancelled.'); } });
  stopped.aborted.abort();
  assert.match(text(await stopped.run('phone.record_input', { name: 'PIN', description: DESCRIPTION })), /My task stopped while the person was recording/);
  assert.ok(seen.size >= 5, 'the reasons read differently');
});

test('replay: the same screen gets the recorded points once, with the expectation the phone checks itself', async () => {
  const f = setup();
  const { secret, id } = await recorded(f);
  const out = await f.run('phone.enter_input', { secret });
  assert.equal(out.isError ?? false, false, text(out));
  assert.match(text(out), /Entered secret:\/\/[\w-]+ once\. The screen changed/);
  assert.equal(f.gestures.length, 1);
  assert.deepEqual(f.gestures[0].strokes.map((stroke) => stroke.points[0]), ['1', '3', '5', '7'].map((label) => ({ x: centre(label).x, y: centre(label).y })));
  assert.deepEqual(f.gestures[0].strokes.map((stroke) => [stroke.t, stroke.d]), [[0, 60], [400, 60], [800, 60], [1200, 60]]);
  assert.deepEqual(f.gestures[0].expect, { pkg: APP, locked: false, width: W, height: H, rotation: 0 });
  for (const leak of [String(centre('1').x), '"label"']) assert.ok(!text(out).includes(leak));
  const value = await stored(f, id);
  assert.equal(value.status, 'ready');
  assert.deepEqual(value.log.map((entry) => entry.action), ['record', 'replay']);
});

test('replay: a keypad shifted down a little is followed – each point lands on its own key', async () => {
  const f = setup();
  const { secret } = await recorded(f);
  f.screen.nodes = keypad(undefined, 60);
  const out = await f.run('phone.enter_input', { secret });
  assert.equal(out.isError ?? false, false, text(out));
  assert.match(text(out), /shifted a little/);
  assert.deepEqual(f.gestures[0].strokes.map((stroke) => stroke.points[0]), ['1', '3', '5', '7'].map((label) => ({ x: centre(label).x, y: centre(label).y + 60 })));
});

test('replay: a shuffled keypad, another layout, another size or another app is refused and nothing is touched', async () => {
  const cases: Array<[string, (screen: Screen) => void, RegExp]> = [
    ['shuffled', (screen) => { screen.nodes = keypad(['7', '2', '9', '4', '0', '6', '1', '8', '3', '5']); }, /other labels than at record time/],
    ['layout', (screen) => { screen.nodes = keypad().map((node) => (node.clickable ? { ...node, bounds: [node.bounds![0] / 2, node.bounds![1] / 3, node.bounds![0] / 2 + 90, node.bounds![1] / 3 + 90] as [number, number, number, number] } : node)); }, /does not look like it did at record time/],
    ['big shift', (screen) => { screen.nodes = keypad(undefined, 700); }, /does not look like it did at record time/],
    ['size', (screen) => { screen.w = H; screen.h = W; }, /landscape now; it was recorded at 1080×2400 portrait/],
    ['app', (screen) => { screen.app = 'com.example.bank'; }, /Another app is in front/],
    ['locked', (screen) => { screen.locked = true; }, /The phone is locked/],
    ['unreadable', (screen) => { screen.nodes = []; }, /no readable layout/],
  ];
  for (const [name, change, reason] of cases) {
    const f = setup();
    const { secret, id } = await recorded(f);
    change(f.screen);
    const out = await f.run('phone.enter_input', { secret });
    assert.equal(out.isError, true, name);
    assert.match(text(out), reason, name);
    assert.match(text(out), /Nothing was touched/, name);
    assert.equal(f.gestures.length, 0, `${name}: no gesture`);
    const value = await stored(f, id);
    assert.equal(value.status, 'ready', `${name}: a refusal is no failed try`);
    assert.equal(value.log.at(-1)!.action, 'refused', name);
  }
});

test('check needed: a replay after which the screen looks the same is not repeated; the next one needs the person\'s ✓', async () => {
  const f = setup({ works: () => false, answer: 'no' });
  const { secret, id } = await recorded(f);
  const first = await f.run('phone.enter_input', { secret });
  assert.equal(first.isError, true);
  assert.match(text(first), /probably did not work/);
  assert.match(text(first), /I do not try again/);
  assert.equal(f.gestures.length, 1, 'one try per call');
  assert.equal((await stored(f, id)).status, 'check');
  assert.equal(f.vault.list().find((entry) => entry.id === id)!.hint, 'Check needed · phone input');

  const refused = await f.run('phone.enter_input', { secret });
  assert.equal(refused.isError, true);
  assert.match(text(refused), /did not OK another try/);
  assert.equal(f.asked.length, 1);
  assert.match(f.asked[0], /One more try of "Test keypad PIN"\?/);
  assert.equal(f.gestures.length, 1, 'without the ✓ nothing is touched');
});

test('check needed: with the person\'s ✓ one more try runs, and a working one makes it ready again', async () => {
  let works = false;
  const f = setup({ works: () => works, answer: 'yes' });
  const { secret, id } = await recorded(f);
  await f.run('phone.enter_input', { secret });
  f.screen.app = APP;
  f.screen.nodes = keypad();
  works = true;
  const out = await f.run('phone.enter_input', { secret });
  assert.equal(out.isError ?? false, false, text(out));
  assert.equal(f.asked.length, 1);
  assert.equal(f.gestures.length, 2);
  const value = await stored(f, id);
  assert.equal(value.status, 'ready');
  assert.deepEqual(value.log.map((entry) => entry.action), ['record', 'replay', 'approved', 'replay']);
});

test('a phone stopping part-way marks the recording check needed; a phone refusing before touching does not', async () => {
  const cases = [
    [new WorkforceError('timeout', 'The phone did not answer.'), 'check', /stopped part-way/],
    [new WorkforceError('conflict', 'Another app is in front now. Nothing was touched.'), 'ready', /^Not entered: Another app/],
  ] as const;
  for (const [error, status, said] of cases) {
    const f = setup({ works: () => { throw error; } });
    const { secret, id } = await recorded(f);
    const out = await f.run('phone.enter_input', { secret });
    assert.equal(out.isError, true);
    assert.match(text(out), said);
    assert.equal((await stored(f, id)).status, status);
  }
});

test('an input recording is never typed or sent as text, and a text secret is no input recording', async () => {
  const f = setup();
  const { secret } = await recorded(f);
  await assert.rejects(f.run('phone.type', { text: secret }), /is an input recording/);
  assert.deepEqual(f.typed, []);
  const password = await f.vault.save({ label: 'Mail', kind: 'password', value: 'Zq7vR2mK9wL4tX8' });
  await assert.rejects(f.run('phone.enter_input', { secret: `secret://${password.id}` }), /is not an input recording/);
  await assert.rejects(f.vault.save({ label: 'Fake', kind: 'input-sequence', value: '1-3-5-7' }), /made on the device/);
});

test('the log for Settings › Secrets has status and entries, no points or labels', async () => {
  const f = setup();
  const { secret, id } = await recorded(f);
  await f.run('phone.enter_input', { secret });
  const log = await f.vault.inputLog(id);
  assert.equal(log.status, 'ready');
  assert.equal(log.device, 'Galaxy S9 (dev_s9)');
  assert.deepEqual(log.entries.map((entry) => entry.action), ['record', 'replay']);
  assert.ok(!JSON.stringify(log).includes('"strokes"') && !JSON.stringify(log).includes('"label"'));
});

test('screenNodes takes a clickable key\'s label from the text inside it', () => {
  const nodes = screenNodes({ nodes: keypad() });
  const keys = nodes.filter((node) => node.clickable);
  assert.equal(keys.length, 10);
  assert.deepEqual(keys.map((node) => node.label), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']);
});

test('recordingOf reads the phone\'s flat point lists and screen fields', () => {
  const raw = recordingOf({
    screen: { width: 1080, height: 2400, rotation: 1, density: 420 }, pkg: APP, locked: false, changed: true,
    elements: [{ cls: 'Button', id: 'x:id/k', b: [1, 2, 3, 4], label: '5' }],
    strokes: [{ t: 0, d: 80, p: [10, 20, 0, 0, 12, 22, 40, 0, 14, 24, 80, -1] }],
    clickables: [[1, 2, 3, 4], 'bad'],
  });
  assert.deepEqual(raw.screen, { w: 1080, h: 2400, rotation: 1, density: 420 });
  assert.equal(raw.app, APP);
  assert.deepEqual(raw.strokes[0].p, [[10, 20, 0, 0], [12, 22, 40, 0], [14, 24, 80, -1]]);
  assert.deepEqual(raw.clickables, [[1, 2, 3, 4]]);
  assert.equal(raw.changed, true);
});

// 09.12.2026: the pattern is drawn on the lock screen, so the replay brings that screen up itself: wake, swipe up, wait, enter.
function locking(): ReturnType<typeof setup> {
  const f = setup({
    record: () => ({ ...recording(), app: 'keyguard', locked: true }),
    onWake: (screen) => { screen.interactive = true; screen.nodes = [{ index: 0, depth: 0, parent: -1, cls: 'FrameLayout', bounds: [0, 0, W, H] }]; },
    onSwipe: (screen) => { screen.nodes = keypad(); },
  });
  return f;
}

test('replay: a lock-screen recording on a dark phone wakes it, swipes up, waits for the keypad, then enters – in that order', async () => {
  const f = locking();
  const { secret } = await recorded(f);
  f.screen.interactive = false;
  f.screen.locked = true;
  f.screen.app = ''; // the phone names no app on its lock screen
  f.screen.nodes = [];
  f.calls.length = 0;
  const out = await f.run('phone.enter_input', { secret });
  assert.deepEqual(f.calls, ['key:wakeup', 'swipe', 'gesture']);
  assert.equal(f.gestures.length, 1);
  assert.equal(f.gestures[0].expect.locked, true);
  assert.equal(out.isError ?? false, false, text(out));
});

// Review 09.12.2026 (Felix): some phones wake straight onto the PIN pad or the pattern grid – a swipe there would press keys.
test('replay: a phone that wakes straight onto the keypad is not swiped – wake, then enter', async () => {
  const f = setup({
    record: () => ({ ...recording(), app: 'keyguard', locked: true }),
    onWake: (screen) => { screen.interactive = true; screen.nodes = keypad(); },
  });
  const { secret } = await recorded(f);
  f.screen.interactive = false;
  f.screen.locked = true;
  f.screen.app = '';
  f.screen.nodes = [];
  f.calls.length = 0;
  const out = await f.run('phone.enter_input', { secret });
  assert.deepEqual(f.calls, ['key:wakeup', 'gesture']);
  assert.equal(out.isError ?? false, false, text(out));
});

test('replay: a lock-screen recording on a lit lock screen without the keypad swipes up only', async () => {
  const f = locking();
  const { secret } = await recorded(f);
  f.screen.locked = true;
  f.screen.app = '';
  f.screen.nodes = [{ index: 0, depth: 0, parent: -1, cls: 'FrameLayout', bounds: [0, 0, W, H] }];
  f.calls.length = 0;
  await f.run('phone.enter_input', { secret });
  assert.deepEqual(f.calls, ['swipe', 'gesture']);
});

test('replay: a lock-screen recording whose keypad never comes is refused after the wait with nothing entered', async () => {
  const f = setup({ record: () => ({ ...recording(), app: 'keyguard', locked: true }), onWake: (screen) => { screen.interactive = true; } });
  const { secret } = await recorded(f);
  f.screen.interactive = false;
  f.screen.locked = true;
  f.screen.app = '';
  f.screen.nodes = [];
  f.calls.length = 0;
  const out = await f.run('phone.enter_input', { secret });
  assert.equal(out.isError, true);
  assert.match(text(out), /^Not entered: the lock screen did not show the keypad within 5 s\. Nothing was touched\.$/);
  assert.deepEqual(f.calls, ['key:wakeup', 'swipe']);
  assert.equal(f.gestures.length, 0);
});

test('replay: an app recording on a dark phone still fails as before – no wake, no swipe, nothing touched', async () => {
  const f = setup();
  const { secret } = await recorded(f);
  f.screen.interactive = false;
  f.calls.length = 0;
  const out = await f.run('phone.enter_input', { secret });
  assert.equal(out.isError, true);
  assert.match(text(out), /phone screen is off/);
  assert.match(text(out), /Nothing was touched/);
  assert.deepEqual(f.calls, []);
});
