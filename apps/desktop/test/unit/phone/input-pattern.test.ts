// Lock patterns and a still screen on the phone (owner 21.12.2026, task 2.1.74: his pattern from the top-left dot down to
// the centre was replayed sideways): phone.record_input stores a pattern as its dots 1-9 with the pattern view and tells
// the agent only where the dots were read from (dotsFrom); a replay waits until two reads of the screen agree and draws one
// stroke through the live dot centres – of the lock screen, of Android's own prompt inside an app, or of an app's own field. Owns: these assertions only. Never: a real phone or adb.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordingOf } from '../../../src/runtime/phone/app-driver.ts';
import type { RawRecording } from '../../../src/runtime/secrets/input-sequence.ts';
import type { PhoneNode } from '../../../src/runtime/phone/uiautomator.ts';
import { W, H, APP, keypad, centre, setup, text, recorded, stored } from './input-fixture.ts';

const PATTERN_CLS = 'com.android.internal.widget.LockPatternView';
const PV: [number, number, number, number] = [90, 1000, 990, 1900]; // 900 × 900, no padding: a dot every 300 px
const ROOT: PhoneNode = { index: 0, depth: 0, parent: -1, cls: 'FrameLayout', pkg: APP, bounds: [0, 0, W, H] };
const patternView = (dy = 0): PhoneNode[] => [ROOT, { index: 1, depth: 1, parent: 0, cls: PATTERN_CLS, pkg: APP, bounds: [PV[0], PV[1] + dy, PV[2], PV[3] + dy] }];
/** An app lock drawn as a pattern 1 → 5 → 9 → 6; the phone read the dots from `from`. */
function patternRecording(from: 'cells' | 'announcements' | 'touch' = 'cells'): RawRecording {
  return {
    screen: { w: W, h: H, rotation: 0, density: 420 }, app: APP, locked: false, changed: true,
    elements: [{ cls: PATTERN_CLS, b: PV }], strokes: [{ t: 0, d: 1800, p: [], dots: [1, 5, 9, 6], host: 0 }],
    clickables: [], dotsFrom: from,
  };
}

test('replay waits for a still screen: a keypad still sliding is entered where it stops, a ticking text does not count as moving', async () => {
  const slide = [0, 20, 40, 60]; // px per read, then it stays at 60
  let reads = 0;
  const f = setup({
    onTree: (screen) => {
      if (screen.app !== APP || reads < 0) return; // recording, or after the gesture: left alone
      screen.nodes = [...keypad(undefined, slide[Math.min(reads, slide.length - 1)]), { index: 99, depth: 1, parent: 0, cls: 'TextView', pkg: APP, text: `12:0${reads % 10}`, bounds: [400, 100, 680, 160] }];
      reads++;
    },
  });
  reads = -1;
  const { secret } = await recorded(f);
  reads = 0;
  const out = await f.run('phone.enter_input', { secret });
  assert.equal(out.isError ?? false, false, text(out));
  assert.equal(f.gestures.length, 1);
  assert.deepEqual(f.gestures[0].strokes.map((stroke) => stroke.points[0]), ['1', '3', '5', '7'].map((label) => ({ x: centre(label).x, y: centre(label).y + 60 })), 'the plan comes from the still read');
  assert.ok(reads >= slide.length + 1, `${reads} reads: it read again until two agreed`);
});

test('replay on a screen that never stops moving goes in after 3 s and says so', async () => {
  let reads = -1;
  const f = setup({ onTree: (screen) => { if (reads >= 0 && screen.app === APP) screen.nodes = keypad(undefined, (reads++ % 2) * 20); } });
  const { secret } = await recorded(f);
  reads = 0;
  const started = Date.now();
  const out = await f.run('phone.enter_input', { secret });
  assert.equal(f.gestures.length, 1);
  assert.match(text(out), /The screen was still moving when it went in/);
  assert.ok(Date.now() - started >= 2_900, 'it waited about 3 s');
});

// Task 2.1.74, 22.12.2026: the pattern recorded on the lock screen goes in wherever a pattern field shows.
const LOCK_VIEW = { cls: PATTERN_CLS, id: 'com.android.systemui:id/lockPatternView' };
const lockRecording = (): RawRecording => ({ ...patternRecording(), app: 'keyguard', locked: true, elements: [{ ...LOCK_VIEW, b: PV }] });
/** Android's own prompt over an app, as its service sees it on Android 14 and 16 (emulator run 51042449198). */
const PROMPT_BOX: [number, number, number, number] = [83, 1067, 997, 1981];
const prompt = (field = true): PhoneNode[] => [
  { index: 0, depth: 0, parent: -1, cls: 'android.widget.FrameLayout', pkg: 'com.android.systemui', bounds: [0, 0, W, H] },
  { index: 1, depth: 1, parent: 0, cls: 'android.widget.TextView', id: 'com.android.systemui:id/title', pkg: 'com.android.systemui', text: 'Sign in', bounds: [126, 443, 375, 570] },
  ...(field ? [{ index: 2, depth: 1, parent: 0, cls: 'android.view.View', id: 'com.android.systemui:id/lockPattern', pkg: 'com.android.systemui', bounds: PROMPT_BOX } as PhoneNode] : []),
];
/** The dots 1 5 9 6 of the recording on a field at box `b`. */
const dotsOn = (b: readonly number[]) => [[1, 1], [3, 3], [5, 5], [5, 3]].map(([x, y]) => ({ x: Math.round(b[0] + (x / 6) * (b[2] - b[0])), y: Math.round(b[1] + (y / 6) * (b[3] - b[1])) }));

test('a pattern recorded on the lock screen goes into Android\'s own prompt inside an app, drawn on that prompt\'s field', async () => {
  for (const biometric of [false, true]) { // the phone's own word for the prompt, which misses one that opens straight onto the pattern
    const f = setup({ record: lockRecording });
    const { secret } = await recorded(f);
    Object.assign(f.screen, { app: biometric ? '' : 'com.android.systemui', biometric, nodes: prompt() });
    f.calls.length = 0;
    const out = await f.run('phone.act', { action: 'type', value: secret });
    assert.equal(out.isError ?? false, false, text(out));
    assert.deepEqual(f.calls, ['gesture'], 'no wake and no swipe over the prompt');
    assert.deepEqual(f.gestures[0].strokes[0].points, dotsOn(PROMPT_BOX));
    assert.match(text(out), /in the field x 83, y 1067, 914×914\. Android's own prompt has closed\. It was recorded on the lock screen; this time the phone was already unlocked\./);
  }
});

test('a prompt that still shows afterwards is told plainly: a wrong pattern, or an Android that keeps apps out', async () => {
  const f = setup({ record: lockRecording, works: () => false });
  const { secret } = await recorded(f);
  // Android 17: the service sees the prompt's sheet without the field in it, and the phone does not call it a prompt.
  const sheet: PhoneNode = { index: 2, depth: 1, parent: 0, cls: 'androidx.compose.ui.platform.ComposeView', id: 'com.android.systemui:id/compose_credential_view', pkg: 'com.android.systemui', bounds: [0, 633, W, H] };
  Object.assign(f.screen, { app: 'com.android.systemui', biometric: false, nodes: [...prompt(false), sheet] });
  const out = await f.run('phone.act', { action: 'type', value: secret });
  assert.equal(out.isError, true);
  assert.equal(f.gestures.length, 1, 'one try');
  assert.match(text(out), /Android's own prompt still shows, so the input was probably wrong, or this Android keeps apps out of the prompt \(17 does\): then it takes the phone's ADB link, or the person enters it\./);
  assert.match(text(out), /No pattern field could be read on the screen/);
});

for (const [version, view] of [['up to Android 16', LOCK_VIEW], ['of Android 17', { cls: 'android.view.View', id: 'com.android.systemui:id/bouncer_pattern_root' }]] as const) test(`a pattern recorded in an app unlocks the phone too: it wakes, swipes up and draws on the lock screen's field ${version}`, async () => {
  const lockBox: [number, number, number, number] = [140, 1200, 940, 2000];
  const f = setup({
    record: () => patternRecording(),
    onWake: (screen) => { screen.interactive = true; screen.nodes = [ROOT]; },
    onSwipe: (screen) => { screen.nodes = [ROOT, { index: 1, depth: 1, parent: 0, ...view, pkg: 'com.android.systemui', bounds: lockBox }]; },
  });
  const { secret } = await recorded(f);
  Object.assign(f.screen, { interactive: false, locked: true, app: '', nodes: [] });
  f.calls.length = 0;
  const out = await f.run('phone.act', { action: 'type', value: secret });
  assert.deepEqual(f.calls, ['key:wake', 'swipe', 'gesture']);
  assert.deepEqual(f.gestures[0].strokes[0].points, dotsOn(lockBox));
  assert.match(text(out), /The phone is unlocked now\. This time the phone was locked; it was recorded in /, 'what was and what is do not contradict each other');
  assert.doesNotMatch(text(out), /cover/);
});

test('a pattern that opened the phone under the cover says that the person sees black, and how they get it (3.1.58)', async () => {
  const f = setup({
    covers: true, record: () => patternRecording(),
    onWake: (screen) => { screen.interactive = true; screen.nodes = [ROOT, { index: 1, depth: 1, parent: 0, ...LOCK_VIEW, pkg: 'com.android.systemui', bounds: [140, 1200, 940, 2000] }]; },
  });
  const { secret } = await recorded(f);
  Object.assign(f.screen, { interactive: false, locked: true, app: '', nodes: [] });
  const out = await f.run('phone.act', { action: 'type', value: secret });
  assert.equal(out.isError ?? false, false, text(out));
  assert.match(text(out), /The phone is unlocked now\..*The phone is open under a black cover, so to the person it looks black\. When they are at the phone and want it, show gives it to them; with nobody there I press lock when done\./);
});

test('a phone busy waking up drops the swipe: Autark swipes once more, and the pattern waits for its field', async () => {
  const lockBox: [number, number, number, number] = [140, 1200, 940, 2000];
  let swipes = 0;
  const f = setup({
    record: lockRecording,
    onWake: (screen) => { screen.interactive = true; screen.nodes = [ROOT]; },
    onSwipe: (screen) => { if (++swipes === 2) screen.nodes = [ROOT, { index: 1, depth: 1, parent: 0, ...LOCK_VIEW, pkg: 'com.android.systemui', bounds: lockBox }]; },
  });
  const { secret } = await recorded(f);
  Object.assign(f.screen, { interactive: false, locked: true, app: '', nodes: [] });
  f.calls.length = 0;
  const out = await f.run('phone.act', { action: 'type', value: secret });
  assert.deepEqual(f.calls, ['key:wake', 'swipe', 'swipe', 'gesture']);
  assert.deepEqual(f.gestures[0].strokes[0].points, dotsOn(lockBox));
  assert.match(text(out), /The phone is unlocked now\./);
});

test('phone.ui_tree reads Android\'s prompt and says how it is answered', async () => {
  const f = setup();
  Object.assign(f.screen, { app: '', biometric: true, nodes: prompt() });
  const out = text(await f.run('phone.ui_tree', {}));
  assert.match(out, /^Android is showing its unlock prompt\. A stored recording of the person's pattern enters it \(phone\.act type/);
  assert.match(out, /\(tree text\)/, 'its buttons and its field are there to act on');
});

test('record: a lock pattern is stored as its dots; the agent reads only where the dots came from (dotsFrom), never the dots', async () => {
  const named = { cells: /read from the pattern view's cells/, announcements: /read from the pattern view's announcements/, touch: /read from the person's finger path over the pattern, mapped onto its dots/ };
  for (const from of ['cells', 'announcements', 'touch'] as const) {
    const f = setup({ record: () => patternRecording(from) });
    f.screen.nodes = patternView();
    const { out, id } = await recorded(f);
    const said = text(out);
    assert.match(said, new RegExp(`\\(dotsFrom: ${from}\\)`));
    assert.match(said, named[from]);
    assert.match(said, /a lock pattern/);
    assert.equal((out as { structured?: { dotsFrom?: string } }).structured?.dotsFrom, from);
    for (const leak of ['1, 5', '1,5,9', '[1', '4 dots', 'four', '"dots"']) assert.ok(!said.includes(leak), `output leaks ${leak}`);
    const value = await stored(f, id);
    assert.deepEqual(value.strokes[0].dots, [1, 5, 9, 6]);
    assert.equal(value.dotsFrom, from);
  }
  const keys = setup();
  const { out } = await recorded(keys);
  assert.doesNotMatch(text(out), /dotsFrom/);
  assert.equal((out as { structured?: { dotsFrom?: string } }).structured?.dotsFrom, undefined);
});

test('replay: a lock pattern is drawn through the dot centres of the pattern view once it stopped sliding', async () => {
  const slide = [12, 8, 4, 0];
  let reads = -1;
  const f = setup({
    record: () => patternRecording(),
    onTree: (screen) => { if (reads >= 0 && screen.app === APP) screen.nodes = patternView(slide[Math.min(reads++, slide.length - 1)]); },
  });
  f.screen.nodes = patternView();
  const { secret } = await recorded(f);
  reads = 0;
  const out = await f.run('phone.enter_input', { secret });
  assert.equal(out.isError ?? false, false, text(out));
  assert.equal(f.gestures.length, 1);
  const [stroke] = f.gestures[0].strokes;
  assert.deepEqual(stroke.points, [{ x: 240, y: 1150 }, { x: 540, y: 1450 }, { x: 840, y: 1750 }, { x: 840, y: 1450 }]);
  assert.equal(stroke.t, 0);
  assert.ok(stroke.d >= 4 * 150 && stroke.d <= 15_000);
});

test('recordingOf passes a pattern stroke\'s dots, host and grid and the word dotsFrom through', () => {
  const grid = Array.from({ length: 18 }, (_, i) => (i % 2 ? 0.2 : 0.3));
  const raw = recordingOf({
    screen: { width: 1080, height: 2400 }, pkg: 'com.android.systemui', locked: true, changed: true,
    elements: [{ cls: PATTERN_CLS, b: PV }], strokes: [{ t: 0, d: 1800, p: [], dots: [1, 5, 9, 6], host: 0, grid }],
    clickables: [], dotsFrom: 'announcements',
  });
  assert.deepEqual(raw.strokes[0], { t: 0, d: 1800, p: [], dots: [1, 5, 9, 6], host: 0, grid });
  assert.equal(raw.dotsFrom, 'announcements');
  // Samsung One UI: the dots came from the finger's path over Autark's pad, mapped onto the view's grid.
  assert.equal(recordingOf({ screen: { width: 1, height: 1 }, pkg: APP, strokes: [], dotsFrom: 'touch' }).dotsFrom, 'touch');
  assert.equal(recordingOf({ screen: { width: 1, height: 1 }, pkg: APP, strokes: [], dotsFrom: 'guess' }).dotsFrom, undefined);
  assert.equal('dots' in recordingOf({ screen: { width: 1, height: 1 }, pkg: APP, strokes: [{ t: 0, d: 60, p: [5, 5, 0, -1] }] }).strokes[0], false);
});
