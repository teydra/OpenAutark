// Input secrets on the phone (owner 06.12.2026): phone.record_input stores the person's own touches as a secret of
// kind input-sequence and gives the agent only the handle and a description; phone.enter_input replays it once after
// checking size, app, layout and labels – a shifted layout is followed, a shuffled keypad or another screen is refused
// with nothing touched, and a replay after which the screen looks the same marks it "check needed", so the next one needs
// the person's ✓. Owns: these assertions only. Never: a real phone or adb.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { screenNodes } from '../../../src/runtime/phone/input-tools.ts';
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
test('slow recording: long pauses are shortened so the replay fits; a single over-long swipe is refused at save', async () => {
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

// Review of PR 894, M1: while a recording runs the phone refuses every touching step with RecordRule.whileRecording. Its
// text must say that nothing was touched, or a replay that came in then would mark the recording "check needed".
test('a phone refusing a replay because a recording runs leaves the recording ready', async () => {
  const android = new URL('../../../../android/', import.meta.url);
  const rule = readFileSync(new URL('app/src/main/java/com/teydralab/autark/android/phoneuse/RecordRule.java', android), 'utf8');
  const body = rule.slice(rule.indexOf('static String whileRecording('), rule.indexOf('}', rule.indexOf('static String whileRecording(')));
  const parts = [...body.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => match[1]);
  assert.equal(parts.length, 2, 'the text around `what`');
  const said = `${parts[0]}touching the phone${parts[1]}`;
  assert.match(said, /Nothing was touched\.$/);
  const f = setup({ works: () => { throw new WorkforceError('conflict', said); } });
  const { secret, id } = await recorded(f);
  const out = await f.run('phone.enter_input', { secret });
  assert.equal(out.isError, true);
  assert.match(text(out), /^Not entered: The person is entering a private code/);
  assert.equal((await stored(f, id)).status, 'ready');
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

// Second review of PR 894, F1: after a lock-screen entry the tree may be unreadable, or the keypad moved (a lockout
// countdown); neither is an unlock. Before, both counted as "the screen changed" and the value stayed ready.
test('replay: a lock-screen entry after which the phone is still locked is marked check needed, whatever the tree shows', async () => {
  for (const [name, after] of [['unreadable', () => [] as ReturnType<typeof keypad>], ['moved', () => keypad(undefined, 400)]] as const) {
    const entered = { done: false };
    const f = setup({ record: () => ({ ...recording(), app: 'keyguard', locked: true }), works: () => { entered.done = true; return false; }, answer: 'no', onTree: (screen) => { if (entered.done) screen.nodes = after(); } });
    const { secret, id } = await recorded(f);
    f.screen.locked = true;
    f.screen.app = '';
    const out = await f.run('phone.enter_input', { secret });
    assert.equal(out.isError, true, name);
    assert.match(text(out), /not seen unlocked afterwards .* I do not try again/s, name);
    assert.equal((await stored(f, id)).status, 'check', name);
    const again = await f.run('phone.enter_input', { secret });
    assert.match(text(again), /did not OK another try/, name);
    assert.equal(f.gestures.length, 1, `${name}: no second try without the person's OK`);
  }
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
