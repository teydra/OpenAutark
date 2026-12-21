// Lock patterns and a still screen on the phone (owner 21.12.2026, task 2.1.74: his pattern from the top-left dot down to
// the centre was replayed sideways): phone.record_input stores a pattern as its dots 1-9 with the pattern view and tells
// the agent only where the dots were read from (dotsFrom); phone.enter_input waits until two reads of the screen agree and
// draws one stroke through the live dot centres. Owns: these assertions only. Never: a real phone or adb.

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

test('replay on a screen that never stops moving touches nothing and says so', async () => {
  let reads = -1;
  const f = setup({ onTree: (screen) => { if (reads >= 0 && screen.app === APP) screen.nodes = keypad(undefined, (reads++ % 2) * 20); } });
  const { secret, id } = await recorded(f);
  reads = 0;
  const started = Date.now();
  const out = await f.run('phone.enter_input', { secret });
  assert.equal(out.isError, true);
  assert.match(text(out), /^The screen kept moving, so nothing was entered\. The phone did not show a still layout within 3 s/);
  assert.match(text(out), /Nothing was touched/);
  assert.equal(f.gestures.length, 0);
  assert.ok(Date.now() - started >= 2_900, 'it waited about 3 s');
  const value = await stored(f, id);
  assert.equal(value.status, 'ready', 'a refusal before touching does not mark it check needed');
  assert.deepEqual(value.log.map((entry) => [entry.action, entry.result]).at(-1), ['refused', 'the screen kept moving']);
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
