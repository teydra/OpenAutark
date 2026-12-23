// Input secrets on the phone (owner 06.12.2026): phone.record_input stores the person's own touches as a secret of
// kind input-sequence and gives the agent only the handle and a description. Task 2.1.74, 22.12.2026: phone.act (type)
// with the handle enters it once on whatever screen shows, in a box when the agent names one; nothing is refused for the
// app, the lock or the layout, nobody is asked for one more try, and what differs comes back in the answer.
// Owns: these assertions only. Never: a real phone or adb.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { screenNodes } from '../../../src/runtime/phone/input-tools.ts';
import { darkOf } from '../../../src/runtime/phone/dark.ts';
import { recordingOf } from '../../../src/runtime/phone/app-driver.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';
import { W, H, APP, SERIAL, keypad, centre, recording, setup, text, DESCRIPTION, recorded, stored, type Screen } from './input-fixture.ts';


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
  assert.equal(info.hint, 'Recorded · phone input');
  assert.match(said, /Its field: x 140, y 1000, 800×1100 on a screen of 1080×2400/, 'the whole keypad, not the pressed keys');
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

// Review 06.12.2026, #198 finding 1: a recording the phone cannot replay – it keeps nothing and says so (the text since
// 21.12.2026: a pattern screen whose dots could not be read).
test('record: a recording the phone cannot replay (it answers conflict) stores nothing and tells the agent plainly', async () => {
  const lost = 'The pattern screen gave no readable dots (dotsFrom: none). Nothing was recorded. Ask the person to record it again and draw slowly, dot by dot.';
  const f = setup({ record: () => { throw new WorkforceError('conflict', lost); } });
  const out = await f.run('phone.record_input', { name: 'PIN', description: DESCRIPTION });
  assert.equal(out.isError, true);
  assert.match(text(out), /no readable dots.*record it again/);
  assert.equal(f.vault.list().length, 0);
});

// Re-review 06.12.2026, kept for the recording from the app's events (21.12.2026, task 2.1.74): it only works when
// Android delivers every event at once. With the service's notificationTimeout (1000 ms in accessibility_service.xml) it
// keeps only the newest click of a quick PIN and the newest change of a drawn pattern – the dots would be lost.
test('record: while the phone watches the app\'s events, its notificationTimeout is 0 and restored afterwards', () => {
  const android = new URL('../../../../android/', import.meta.url);
  const source = readFileSync(new URL('app/src/main/java/com/teydralab/autark/android/phoneuse/RecordWatch.java', android), 'utf8');
  const watch = source.slice(source.indexOf('private synchronized void events('), source.indexOf('private void run('));
  assert.ok(watch.length > 0, 'RecordWatch.events is found');
  assert.match(watch, /info\.notificationTimeout = RecordRule\.clickCountTimeout\(true,/, 'every click arrives on its own while counting');
  assert.match(watch, /info\.notificationTimeout = RecordRule\.clickCountTimeout\(false,/, 'the configured timeout comes back after');
  const config = readFileSync(new URL('app/src/main/res/xml/accessibility_service.xml', android), 'utf8');
  assert.match(config, /android:notificationTimeout="\d+"/, 'the configured timeout this guards against');
});

// Review 06.12.2026, #198 finding 2: the person may take 60 s; a replay must fit the phone's 15 s gesture.
test('slow recording: long pauses are shortened so the replay fits; a single over-long swipe runs faster', async () => {
  const slow = () => ({ ...recording(), strokes: recording().strokes.map((stroke, i) => ({ ...stroke, t: i * 10_000 })) });
  const f = setup({ record: slow });
  const { secret, id } = await recorded(f);
  assert.deepEqual((await stored(f, id)).strokes.map((stroke) => stroke.t), [0, 10_000, 20_000, 30_000], 'the stored timing stays as recorded');
  const out = await f.run('phone.enter_input', { secret });
  assert.equal(out.isError ?? false, false, text(out));
  const strokes = f.gestures[0].strokes;
  assert.deepEqual(strokes.map((stroke) => [stroke.t, stroke.d]), [[0, 60], [1560, 60], [3120, 60], [4680, 60]], 'pauses capped at 1.5 s, each touch its own length');
  assert.ok(Math.max(...strokes.map((stroke) => stroke.t + stroke.d)) <= 15_000, 'fits the phone gesture limit (REPLAY_MAX_MS)');

  const long = setup({ record: () => ({ ...recording(), strokes: [{ t: 0, d: 16_000, p: [[centre('1').x, centre('1').y, 0, 0], [centre('9').x, centre('9').y, 16_000, -1]] }] }) });
  const slowSwipe = await recorded(long);
  await long.run('phone.enter_input', { secret: slowSwipe.secret });
  assert.deepEqual(long.gestures[0].strokes.map((stroke) => [stroke.t, stroke.d]), [[0, 15_000]]);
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
    [() => { throw new WorkforceError('timeout', 'No Save within 90 s. Nothing was recorded.'); }, /No Save within 90 s/],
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

/** The step agents take: the handle as the value of phone.act (type). */
const enter = (f: ReturnType<typeof setup>, secret: string, more: Record<string, unknown> = {}) => f.run('phone.act', { action: 'type', value: secret, ...more });
const first = (f: ReturnType<typeof setup>) => f.gestures[0].strokes.map((stroke) => stroke.points[0]);
const keys = (dx = 0, dy = 0) => ['1', '3', '5', '7'].map((label) => ({ x: centre(label).x + dx, y: centre(label).y + dy }));

test('phone.act (type) with the handle of a recording enters it once, as phone.enter_input does; its text goes nowhere', async () => {
  for (const by of ['phone.act', 'phone.type', 'phone.enter_input']) {
    const f = setup();
    const { secret, id } = await recorded(f);
    const out = by === 'phone.act' ? await enter(f, secret) : await f.run(by, by === 'phone.type' ? { text: secret } : { secret });
    assert.equal(out.isError ?? false, false, text(out));
    assert.match(text(out), /^Entered secret:\/\/[\w-]+ once, in the field x 140, y 1000, 800×1100\. The screen changed\./, by);
    assert.equal(f.gestures.length, 1);
    assert.deepEqual(f.typed, [], 'never typed as text');
    assert.deepEqual(first(f), keys());
    assert.deepEqual(f.gestures[0].strokes.map((stroke) => [stroke.t, stroke.d]), [[0, 60], [400, 60], [800, 60], [1200, 60]]);
    assert.deepEqual(f.gestures[0].expect, { width: W, height: H }, 'the phone compares only the size it was planned for');
    for (const leak of [String(centre('1').x), '"label"']) assert.ok(!text(out).includes(leak));
    assert.deepEqual((await stored(f, id)).log.map((entry) => entry.action), ['record', 'replay']);
  }
});

test('the person reads which recording goes in, not a number of characters; in steps too', async () => {
  const f = setup();
  const { secret } = await recorded(f);
  const said = (args: unknown) => f.tools.get('phone.act')!.describe!(args as never, f.ctx).summary;
  assert.match(said({ action: 'type', value: secret }), /Enter a stored input recording on the phone.*Test keypad PIN/);
  assert.match(said({ steps: [{ action: 'type', value: secret }, { action: 'press', key: 'back' }] }), /Enter a stored input recording/);
  const out = await f.run('phone.act', { steps: [{ action: 'type', value: secret }] });
  assert.match(text(out), /1 of 1 steps done.*Entered secret:\/\//s);
});

test('nothing is refused for the screen: another app, layout, size, lock or an unreadable screen gets the touches, and the answer says what differs', async () => {
  const half = (screen: Screen) => { screen.nodes = keypad().map((node) => (node.clickable ? { ...node, bounds: [node.bounds![0] / 2, node.bounds![1] / 3, node.bounds![0] / 2 + 90, node.bounds![1] / 3 + 90] as [number, number, number, number], text: '' } : { ...node, text: undefined })); };
  const cases: Array<[string, (screen: Screen) => void, RegExp, Array<{ x: number; y: number }>]> = [
    ['app', (screen) => { screen.app = 'com.example.bank'; }, /Another app is in front \(com\.example\.bank\) than at record time/, keys()],
    ['layout', half, /does not look like it did at record time/, keys()],
    ['unreadable', (screen) => { screen.nodes = []; }, /gives no readable layout, so the touches went to their recorded place/, keys()],
    ['locked', (screen) => { screen.locked = true; }, /This time the phone was locked; it was recorded in com\.example\.keypad/, keys()],
    ['size', (screen) => { screen.w = H; screen.h = W; screen.nodes = []; }, /The screen is 2400×1080 now and was 1080×2400/, keys().map(({ x, y }) => ({ x: Math.round((x / W) * H), y: Math.round((y / H) * W) }))],
  ];
  for (const [name, change, fact, points] of cases) {
    const f = setup();
    const { secret, id } = await recorded(f);
    change(f.screen);
    const out = await enter(f, secret);
    assert.match(text(out), fact, name);
    assert.equal(f.gestures.length, 1, `${name}: it goes in`);
    first(f).forEach((point, i) => assert.ok(Math.abs(point.x - points[i].x) <= 1 && Math.abs(point.y - points[i].y) <= 1, `${name}: ${JSON.stringify(point)}`));
    assert.equal(f.asked.length, 0, name);
    assert.equal((await stored(f, id)).log.at(-1)!.action, 'replay', name);
  }
});

test('a keypad that moved or shuffled its keys is followed: each touch lands on the key it pressed', async () => {
  const f = setup();
  const { secret } = await recorded(f);
  f.screen.nodes = keypad(undefined, 60);
  assert.match(text(await enter(f, secret)), /shifted a little/);
  assert.deepEqual(first(f), keys(0, 60));

  const labels = ['7', '2', '9', '4', '0', '6', '1', '8', '3', '5'], shuffled = setup();
  const saved = await recorded(shuffled);
  shuffled.screen.nodes = keypad(labels);
  const out = await enter(shuffled, saved.secret);
  assert.match(text(out), /the touches followed the labels/);
  const slot = (label: string) => centre(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'][labels.indexOf(label)]);
  assert.deepEqual(first(shuffled), ['1', '3', '5', '7'].map((label) => ({ x: slot(label).x, y: slot(label).y })));
  assert.doesNotMatch(text(out), /[^\w]([1357]), ?[1357]/, 'no key is named');
});

test('a box puts the recording into another place at another size; it goes only with a recording', async () => {
  const f = setup();
  const { secret } = await recorded(f);
  const out = await enter(f, secret, { box: { x: 100, y: 200, width: 400, height: 550 } }); // the keypad's field at half its size
  assert.match(text(out), /in the field x 100, y 200, 400×550/);
  assert.deepEqual(first(f), keys().map(({ x, y }) => ({ x: 100 + (x - 140) / 2, y: 200 + (y - 1000) / 2 })));
  const edge = await enter(f, secret, { box: { x: 900, y: 200, width: 400, height: 550 } });
  assert.match(text(edge), /The box reaches over the edge of the screen/);
  await assert.rejects(enter(f, 'plain words', { box: { x: 1, y: 1, width: 10, height: 10 } }), /handle of an input recording/);
  assert.throws(() => f.tools.get('phone.act')!.describe!({ action: 'tap', x: 1, y: 2, box: { x: 1, y: 1, width: 10, height: 10 } } as never, f.ctx), /tap takes x, y, bubble, not box/);
});

test('a try after which the screen looks the same is told, and the next one asks nobody', async () => {
  const f = setup({ works: () => false, answer: 'no' });
  const { secret, id } = await recorded(f);
  for (const tries of [1, 2]) {
    const out = await enter(f, secret);
    assert.equal(out.isError, true);
    assert.match(text(out), /The screen looks the same as before; at record time it changed\./);
    assert.equal(f.gestures.length, tries, 'one try per call');
  }
  assert.deepEqual(f.asked, []);
  assert.deepEqual((await stored(f, id)).log.map((entry) => entry.action), ['record', 'replay', 'replay']);
});

test('a recording an older Autark held back as "check needed" goes in like any other, and its description loses the old refusals', async () => {
  const f = setup();
  const { secret, id } = await recorded(f);
  await f.vault.save({ id, label: 'Test keypad PIN', kind: 'input-sequence', value: `autark-input/1\n${JSON.stringify({ ...await stored(f, id), status: 'check' })}`, description: `${DESCRIPTION}\n\nAutark: an input recording for phone.enter_input on S9. Replay checks this layout first and touches nothing if it moved.` });
  assert.equal((await enter(f, secret)).isError ?? false, false);
  assert.deepEqual([f.asked.length, f.gestures.length], [0, 1]);
  const info = f.vault.list().find((entry) => entry.id === id)!;
  assert.ok(info.description!.startsWith(DESCRIPTION));
  assert.doesNotMatch(info.description!, /touches nothing/);
  assert.match(info.description!, /enters it on any screen/);
});

test('a phone stopping part-way says that part of it may be in; a phone refusing before touching says nothing was', async () => {
  const cases = [
    [new WorkforceError('timeout', 'The phone did not answer.'), /stopped part-way \(The phone did not answer\.\)\. Part of it may have reached the screen, so digits of a code may stand in its field already: I look, and empty the field before/],
    [new WorkforceError('conflict', 'The screen size changed (the phone turned?). Nothing was touched.'), /^Not entered: The screen size changed/],
  ] as const;
  for (const [error, said] of cases) {
    const f = setup({ works: () => { throw error; } });
    const { secret } = await recorded(f);
    const out = await enter(f, secret);
    assert.equal(out.isError, true);
    assert.match(text(out), said);
  }
});

// Review of PR 894, M1: while a recording runs the phone refuses every touching step with RecordRule.whileRecording, and
// its text says that nothing was touched.
test('a phone refusing a replay because a recording runs says that nothing was touched', async () => {
  const android = new URL('../../../../android/', import.meta.url);
  const rule = readFileSync(new URL('app/src/main/java/com/teydralab/autark/android/phoneuse/RecordRule.java', android), 'utf8');
  const body = rule.slice(rule.indexOf('static String whileRecording('), rule.indexOf('}', rule.indexOf('static String whileRecording(')));
  const parts = [...body.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => match[1]);
  assert.equal(parts.length, 2, 'the text around `what`');
  const said = `${parts[0]}touching the phone${parts[1]}`;
  const f = setup({ works: () => { throw new WorkforceError('conflict', said); } });
  const { secret } = await recorded(f);
  assert.match(text(await enter(f, secret)), /^Not entered: The person is entering a private code.*Nothing was touched\.$/);
});

test('a recording is never sent as text beside other words, and a text secret is no recording', async () => {
  const f = setup();
  const { secret } = await recorded(f);
  await assert.rejects(f.run('phone.type', { text: `PIN ${secret}` }), /is an input recording.*handle alone as value/);
  await assert.rejects(f.run('phone.open', { url: secret }), /is an input recording/);
  assert.deepEqual([f.typed, f.gestures], [[], []]);
  const password = await f.vault.save({ label: 'Mail', kind: 'password', value: 'Zq7vR2mK9wL4tX8' });
  await assert.rejects(f.run('phone.enter_input', { secret: `secret://${password.id}` }), /is not an input recording/);
  await enter(f, `secret://${password.id}`);
  assert.deepEqual(f.typed, ['Zq7vR2mK9wL4tX8'], 'a text secret is typed as before');
  await assert.rejects(f.vault.save({ label: 'Fake', kind: 'input-sequence', value: '1-3-5-7' }), /made on the device/);
});

test('the log for Settings › Secrets has the entries, no points or labels', async () => {
  const f = setup();
  const { secret, id } = await recorded(f);
  await enter(f, secret);
  const log = await f.vault.inputLog(id);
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
function locking(more: Parameters<typeof setup>[0] = {}): ReturnType<typeof setup> {
  const f = setup({
    ...more,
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
  assert.deepEqual(f.calls, ['key:wake', 'swipe', 'gesture']);
  assert.equal(f.gestures.length, 1);
  assert.equal(out.isError ?? false, false, text(out));
});

// 2.1.98: the wake under the black cover shows nothing, so a phone kept dark takes it; an app without that key is lit as before.
test('replay: an older Autark app is lit with wakeup, and a phone kept dark is not', async (t) => {
  const data = mkdtempSync(path.join(tmpdir(), 'phone-dark-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  for (const [noCover, dark, calls] of [
    [true, false, ['key:wake', 'key:wakeup', 'swipe', 'gesture']],
    [true, true, ['key:wake']],
    [false, true, ['key:wake', 'swipe', 'gesture']],
  ] as const) {
    const f = locking({ noCover, data });
    const { secret } = await recorded(f);
    Object.assign(f.screen, { interactive: false, locked: true, app: '', nodes: [] });
    f.calls.length = 0;
    darkOf(data).set(SERIAL, dark);
    const out = await f.run('phone.enter_input', { secret });
    assert.deepEqual(f.calls, calls, `noCover ${noCover}, dark ${dark}`);
    if (noCover && dark) assert.match(text(out), /keep its screen dark/);
    else assert.equal(out.isError ?? false, false, text(out));
  }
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
  assert.deepEqual(f.calls, ['key:wake', 'gesture']);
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

test('replay: a lock-screen recording whose keypad never shows goes to its recorded place and says so', async () => {
  const f = setup({ record: () => ({ ...recording(), app: 'keyguard', locked: true }), onWake: (screen) => { screen.interactive = true; } });
  const { secret } = await recorded(f);
  f.screen.interactive = false;
  f.screen.locked = true;
  f.screen.app = '';
  f.screen.nodes = [];
  f.calls.length = 0;
  const out = await enter(f, secret);
  assert.deepEqual(f.calls, ['key:wake', 'swipe', 'gesture']);
  assert.match(text(out), /The phone is unlocked now\..*gives no readable layout, so the touches went to their recorded place/);
});

// Second review of PR 894, F1: after a lock-screen entry the tree may be unreadable, or the keypad moved (a lockout
// countdown); neither is an unlock.
test('replay: a lock-screen entry after which the phone is still locked says so and names Android\'s waiting time, whatever the tree shows', async () => {
  for (const [name, after] of [['unreadable', () => [] as ReturnType<typeof keypad>], ['moved', () => keypad(undefined, 400)]] as const) {
    const entered = { done: false };
    const f = setup({ record: () => ({ ...recording(), app: 'keyguard', locked: true }), works: () => { entered.done = true; return false; }, onTree: (screen) => { if (entered.done) screen.nodes = after(); } });
    const { secret } = await recorded(f);
    f.screen.locked = true;
    f.screen.app = '';
    const out = await enter(f, secret);
    assert.equal(out.isError, true, name);
    assert.match(text(out), /The phone is still locked\. After several wrong patterns or PINs Android itself makes everyone wait/, name);
    assert.equal(f.gestures.length, 1, name);
  }
});

// 3.1.42: one whose screen did not change at record time counted as fine there, and the next step of the batch entered it again.
test('a batch with the same recording several times stops at the first entry after which the phone is still locked', async () => {
  for (const changed of [false, true]) {
    const f = setup({ record: () => ({ ...recording(), app: 'keyguard', locked: true, changed }), works: () => false });
    const { secret } = await recorded(f);
    f.screen.locked = true;
    f.screen.app = '';
    const out = await f.run('phone.act', { steps: [1, 2, 3].map(() => ({ action: 'type', value: secret })) });
    assert.equal(out.isError, true);
    assert.match(text(out), /Batch: 0 of 3 steps done – step 1 \(type\).*The phone is still locked/s);
    assert.equal(f.gestures.length, 1, 'one try at the lock, not three');
  }
});

test('replay: an app recording on a dark phone cannot land anywhere: no wake, no swipe, nothing touched', async () => {
  const f = setup();
  const { secret } = await recorded(f);
  f.screen.interactive = false;
  f.calls.length = 0;
  const out = await enter(f, secret);
  assert.equal(out.isError, true);
  assert.match(text(out), /phone screen is off\. phone\.act \(press wake\) turns it on for me under a black cover.*Nothing was touched/);
  assert.deepEqual(f.calls, []);
});
