// The input-sequence value (owner 06.12.2026): built from a device's raw recording, stored as text and read back, and
// the replay plan's rules – one common offset within limits, labels compared, lock and size checked. Owns: these
// assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bestOffset, buildValue, inputHint, judgeAfter, layoutWords, logged, parseInput, planReplay, serializeInput, storedInputHint,
  MAX_STROKES, type Box, type RawRecording, type ScreenNow,
} from '../../../src/runtime/secrets/input-sequence.ts';

const W = 1000, H = 2000;
const grid = (dy = 0): Box[] => [0, 1, 2].flatMap((row) => [0, 1, 2].map((col) => [100 + col * 300, 1000 + row * 300 + dy, 300 + col * 300, 1200 + row * 300 + dy] as Box));
/** A 3×3 pattern: one finger through dots 0 → 4 → 8. */
function raw(over: Partial<RawRecording> = {}): RawRecording {
  const dots = grid();
  return {
    screen: { w: W, h: H, rotation: 0 }, app: 'com.android.systemui', locked: true, changed: true,
    elements: [0, 4, 8].map((i) => ({ cls: 'View', b: dots[i] })),
    strokes: [{ t: 0, d: 600, p: [[200, 1100, 0, 0], [500, 1400, 300, 1], [800, 1700, 600, 2]] }],
    clickables: dots, ...over,
  };
}
const meta = { surface: 'android' as const, device: 'dev_s9', model: 'S9', at: 1, agent: 'Konrad' };
const now = (over: Partial<ScreenNow> = {}, dy = 0): ScreenNow => ({
  w: W, h: H, rotation: 0, app: 'com.android.systemui', locked: true, readable: true,
  nodes: grid(dy).map((b) => ({ cls: 'View', b, clickable: true })), ...over,
});

test('a value survives the text round trip and its hint names its state, never its content', () => {
  const value = buildValue(raw(), meta);
  const back = parseInput(serializeInput(value));
  assert.deepEqual(back, value);
  assert.equal(storedInputHint(serializeInput(value)), 'Ready · phone input');
  assert.equal(inputHint({ ...value, status: 'check' }), 'Check needed · phone input');
  assert.equal(storedInputHint('1357'), undefined);
  assert.throws(() => parseInput('autark-input/1\n{nope'), /cannot be read/);
});

test('buildValue normalizes points, refuses empty or oversized recordings, and keeps the last 20 log lines', () => {
  const value = buildValue(raw(), meta);
  assert.deepEqual(value.strokes[0].p[1], [0.5, 0.7, 300, 1]);
  assert.equal(value.locked, true);
  assert.throws(() => buildValue(raw({ strokes: [] }), meta), /no touch or click/);
  assert.throws(() => buildValue(raw({ strokes: Array.from({ length: MAX_STROKES + 1 }, () => raw().strokes[0]) }), meta), /at most/);
  assert.throws(() => buildValue(raw({ screen: { w: 0, h: 0 } }), meta), /screen size/);
  let many = value;
  for (let i = 0; i < 30; i++) many = logged(many, { at: i, agent: 'a', device: 'd', action: 'replay', result: `r${i}` });
  assert.equal(many.log.length, 20);
  assert.equal(many.log.at(-1)!.result, 'r29');
});

test('bestOffset finds one common shift and none beyond 15 %', () => {
  assert.deepEqual(bestOffset(grid(), grid(40), W, H), { dx: 0, dy: 40, matched: 9 });
  assert.ok(bestOffset(grid(), grid(700), W, H).matched <= 3, '700 px of 2000 is beyond the 15 % limit: at most one row lines up by chance');
  // A uniform grid moved by one row: one row pitch lines up 6 of 9 – below the 80 % planReplay needs.
  assert.equal(bestOffset(grid(), grid(300), W, H).matched, 9);
  assert.equal(bestOffset(grid(), grid(400), W, H).matched, 6);
  const plan = planReplay(buildValue(raw(), meta), now({}, 400));
  assert.equal(plan.ok ? 'ok' : plan.code, 'layout');
});

test('planReplay: pattern on the lock screen follows a small shift, refuses an unlocked phone, a turned one and an empty tree', () => {
  const value = buildValue(raw(), meta);
  const shifted = planReplay(value, now({}, 30));
  assert.equal(shifted.ok, true);
  if (shifted.ok) {
    assert.deepEqual(shifted.strokes[0].points, [{ x: 200, y: 1130 }, { x: 500, y: 1430 }, { x: 800, y: 1730 }]);
    assert.equal(shifted.moved, true);
  }
  const codes = (screen: ScreenNow) => { const plan = planReplay(value, screen); return plan.ok ? 'ok' : plan.code; };
  assert.equal(codes(now({ locked: false })), 'locked');
  assert.equal(codes(now({ w: H, h: W })), 'size');
  assert.equal(codes(now({ rotation: 1 })), 'size');
  assert.equal(codes(now({ readable: false, nodes: [] })), 'unreadable');
  assert.equal(codes(now({ app: 'com.other' })), 'app');
});

test('planReplay (2#17, batch-5 A2 "when I am in the Autark app I cannot unlock the phone"): the keyguard reports no app, so the Autark app under the lock screen does not stop the pattern', () => {
  const value = buildValue(raw(), meta);
  const plan = planReplay(value, now({ app: '' }));
  assert.equal(plan.ok, true);
});

test('planReplay: a recording made without a readable tree checks only size and app', () => {
  const value = buildValue(raw({ elements: [], clickables: [], strokes: [{ t: 0, d: 100, p: [[10, 10, 0, -1]] }] }), meta);
  const plan = planReplay(value, now({ readable: false, nodes: [] }));
  assert.equal(plan.ok, true);
  if (plan.ok) assert.equal(plan.layoutChecked, false);
});

test('judgeAfter: an unlocked phone or another app is a change; the same pattern grid is not', () => {
  const value = buildValue(raw(), meta);
  assert.equal(judgeAfter(value, now(), now()), 'same');
  assert.equal(judgeAfter(value, now(), now({ locked: false, app: 'com.android.launcher' })), 'changed');
  assert.equal(judgeAfter(value, now(), now({ nodes: [] , readable: true })), 'changed');
});

test('layoutWords names the grid and the area without labels', () => {
  const value = buildValue(raw(), meta);
  assert.equal(layoutWords(value), '9 clickable areas at record time, within 10–90 % across and 50–90 % down; 9 of them the same size, in 3 columns × 3 rows.');
  assert.match(layoutWords({ fingerprint: [] }), /not readable at record time/);
});
