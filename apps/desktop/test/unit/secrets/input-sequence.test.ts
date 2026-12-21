// The input-sequence value (owner 06.12.2026): built from a device's raw recording, stored as text and read back, and
// the replay plan's rules – one common offset within limits, labels compared, lock and size checked. Owns: these
// assertions only.
// Lock patterns as dots (owner 21.12.2026, task 2.1.74: a recorded lock pattern replayed its first move sideways; the
// pattern is stored as dots and replayed through the live dot centres once the screen is still): the planned path goes
// through the live centres in order, and a simulation of AOSP LockPatternView (android16-release: detectAndAddHit,
// detectCellHit, enlargeVertex) along that path at the planned speed registers exactly the recorded dots.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bestOffset, buildValue, describeInput, inputHint, judgeAfter, labelsReadable, layoutWords, logged, parseInput, planReplay, serializeInput, storedInputHint,
  MAX_STROKES, REPLAY_MAX_MS, type Box, type RawRecording, type ScreenNow, type PlannedStroke,
} from '../../../src/runtime/secrets/input-sequence.ts';
import { SEGMENT_MS } from '../../../src/runtime/secrets/input-pattern.ts';

const W = 1000, H = 2000;
const grid = (dy = 0): Box[] => [0, 1, 2].flatMap((row) => [0, 1, 2].map((col) => [100 + col * 300, 1000 + row * 300 + dy, 300 + col * 300, 1200 + row * 300 + dy] as Box));
/** An app's own 3×3 grid (unlocked phone): one finger through keys 0 → 4 → 8. On the lock screen such a trace is refused (S2 below). */
const APP = 'com.example.bank';
function raw(over: Partial<RawRecording> = {}): RawRecording {
  const dots = grid();
  return {
    screen: { w: W, h: H, rotation: 0 }, app: APP, changed: true,
    elements: [0, 4, 8].map((i) => ({ cls: 'View', b: dots[i] })),
    strokes: [{ t: 0, d: 600, p: [[200, 1100, 0, 0], [500, 1400, 300, 1], [800, 1700, 600, 2]] }],
    clickables: dots, ...over,
  };
}
const meta = { surface: 'android' as const, device: 'dev_s9', model: 'S9', at: 1, agent: 'Konrad' };
const now = (over: Partial<ScreenNow> = {}, dy = 0): ScreenNow => ({
  w: W, h: H, rotation: 0, app: APP, locked: false, readable: true,
  nodes: grid(dy).map((b) => ({ cls: 'View', b, clickable: true })), ...over,
});
/** One tap on the lock screen's keypad (a SIM PIN key): one point, as the app records every lock-screen touch today. */
const keyTap = { t: 0, d: 80, p: [[200, 1100, 0, 0]] as Array<[number, number, number, number]> };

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
  assert.equal(value.locked, undefined);
  assert.equal(buildValue(raw({ locked: true, app: 'com.android.systemui', strokes: [keyTap] }), meta).locked, true);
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

test('planReplay: a trace in an app follows a small shift, refuses a locked phone, a turned one and an empty tree', () => {
  const value = buildValue(raw(), meta);
  const shifted = planReplay(value, now({}, 30));
  assert.equal(shifted.ok, true);
  if (shifted.ok) {
    assert.deepEqual(shifted.strokes[0].points, [{ x: 200, y: 1130 }, { x: 500, y: 1430 }, { x: 800, y: 1730 }]);
    assert.equal(shifted.moved, true);
  }
  const codes = (screen: ScreenNow) => { const plan = planReplay(value, screen); return plan.ok ? 'ok' : plan.code; };
  assert.equal(codes(now({ locked: true })), 'locked');
  assert.equal(codes(now({ w: H, h: W })), 'size');
  assert.equal(codes(now({ rotation: 1 })), 'size');
  assert.equal(codes(now({ readable: false, nodes: [] })), 'unreadable');
  assert.equal(codes(now({ app: 'com.other' })), 'app');
  // A recording of the lock screen's keypad is refused on an unlocked phone.
  const keys = buildValue(raw({ locked: true, app: 'com.android.systemui', strokes: [keyTap] }), meta);
  assert.equal(planReplay(keys, now({ app: 'com.android.systemui', locked: true })).ok, true);
  const unlocked = planReplay(keys, now({ app: 'com.android.systemui' }));
  assert.equal(unlocked.ok ? 'ok' : unlocked.code, 'locked');
});

test('review of PR 894, S2: a lock-screen finger trace of an older app is neither stored nor entered; a key tap there and a trace in an app still are', () => {
  const lockedTrace = raw({ locked: true, app: 'com.android.systemui' });
  assert.throws(() => buildValue(lockedTrace, meta), (error: Error) => /Nothing was stored/.test(error.message) && /older version of the Autark app/.test(error.message) && /record it again/.test(error.message));
  // A value stored before the fix: as an older desktop built it (locked, the trace kept as points).
  const stored = { ...buildValue(raw(), meta), app: 'com.android.systemui', locked: true };
  const back = parseInput(serializeInput(stored));
  const plan = planReplay(back, now({ app: 'com.android.systemui', locked: true }));
  assert.equal(plan.ok ? 'ok' : plan.code, 'trace');
  if (!plan.ok) {
    assert.match(plan.reason, /older version of the Autark app/);
    assert.doesNotMatch(plan.reason, /Nothing was touched/, 'replayInput adds it');
  }
  // Before the size check too: nothing about it can be fixed by turning the phone.
  const turned = planReplay(back, now({ app: 'com.android.systemui', locked: true, w: H, h: W }));
  assert.equal(turned.ok ? 'ok' : turned.code, 'trace');
  // Not refused: several one-point taps on the lock screen (a SIM PIN), an older app's key tap of two points a few pixels
  // apart, a trace in an app, a PC drag.
  assert.equal(buildValue(raw({ locked: true, app: 'com.android.systemui', strokes: [keyTap, { ...keyTap, t: 300 }] }), meta).strokes.length, 2);
  const oldTap = { t: 0, d: 60, p: [[200, 1100, 0, 0], [204, 1103, 30, 0], [210, 1106, 60, 0]] as Array<[number, number, number, number]> };
  const oldPin = buildValue(raw({ locked: true, app: 'com.android.systemui', strokes: [oldTap, { ...oldTap, t: 400 }] }), meta);
  assert.equal(planReplay(oldPin, now({ app: 'com.android.systemui', locked: true })).ok, true);
  // 40 px on a 1000 px wide screen is more than a tap's jitter: refused like a pattern.
  const drag = { ...oldTap, p: [[200, 1100, 0, 0], [240, 1100, 60, 0]] as Array<[number, number, number, number]> };
  assert.throws(() => buildValue(raw({ locked: true, app: 'com.android.systemui', strokes: [drag] }), meta), /older version of the Autark app/);
  assert.equal(planReplay(buildValue(raw(), meta), now()).ok, true);
  assert.doesNotThrow(() => buildValue({ ...raw(), locked: true }, { ...meta, surface: 'windows' }));
});

test('planReplay: a recording made without a readable tree checks only size and app', () => {
  const value = buildValue(raw({ elements: [], clickables: [], strokes: [{ t: 0, d: 100, p: [[10, 10, 0, -1]] }] }), meta);
  const plan = planReplay(value, now({ readable: false, nodes: [] }));
  assert.equal(plan.ok, true);
  if (plan.ok) assert.equal(plan.layoutChecked, false);
});

test('judgeAfter: an unlocked phone or another app is a change; the same grid is not', () => {
  const value = buildValue(raw(), meta);
  assert.equal(judgeAfter(value, now(), now()), 'same');
  assert.equal(judgeAfter(value, now({ locked: true }), now()), 'changed');
  assert.equal(judgeAfter(value, now(), now({ app: 'com.android.launcher' })), 'changed');
  assert.equal(judgeAfter(value, now(), now({ nodes: [] , readable: true })), 'changed');
});

// Second review of PR 894, F1: a lock-screen entry worked only when the phone is seen unlocked. An unreadable tree, a
// keypad that no longer fits (a lockout countdown) or another screen on the lock screen is no unlock – kept 'ready', a
// wrong value would be entered again and again until the phone locks out.
test('judgeAfter: a lock-screen recording counts as worked only when the phone is seen unlocked afterwards', () => {
  const keys = buildValue(raw({ locked: true, app: 'com.android.systemui', strokes: [keyTap] }), meta);
  const lockScreen = (over: Partial<ScreenNow> = {}, dy = 0) => now({ app: 'com.android.systemui', locked: true, ...over }, dy);
  const before = lockScreen();
  assert.equal(judgeAfter(keys, before, lockScreen()), 'same', 'still locked, same keypad');
  assert.equal(judgeAfter(keys, before, lockScreen({ readable: false, nodes: [] })), 'same', 'still locked, the tree unreadable');
  assert.equal(judgeAfter(keys, before, lockScreen({}, 400)), 'same', 'still locked, the keypad no longer fits');
  assert.equal(judgeAfter(keys, before, lockScreen({ app: 'com.android.settings' })), 'same', 'still locked, another screen in front');
  assert.equal(judgeAfter(keys, before, lockScreen({ locked: undefined, readable: false, nodes: [] })), 'same', 'the lock state could not be read');
  assert.equal(judgeAfter(keys, before, now({ app: 'com.android.launcher' })), 'changed', 'unlocked');
  assert.equal(judgeAfter(keys, before, now({ app: 'com.android.systemui', readable: false, nodes: [] })), 'changed', 'unlocked, whatever the tree shows');
});

test('layoutWords names the grid and the area without labels', () => {
  const value = buildValue(raw(), meta);
  assert.equal(layoutWords(value), '9 clickable areas at record time, within 10–90 % across and 50–90 % down; 9 of them the same size, in 3 columns × 3 rows.');
  assert.match(layoutWords({ fingerprint: [] }), /not readable at record time/);
});

// ---------------------------------------------------------------- lock patterns as dots (task 2.1.74)

const SW = 1440, SH = 3088; // Galaxy S23
const PATTERN_VIEW = { cls: 'com.android.internal.widget.LockPatternView', id: 'com.android.systemui:id/lockPatternView' };
/** The pattern view at record time, and its padding: AOSP puts a centre at padding + col·sq + sq/2. */
const HOST: Box = [120, 1500, 1320, 2700];
type Pad = { l: number; r: number; t: number; b: number };
const PAD: Pad = { l: 60, r: 60, t: 40, b: 80 }, NO_PAD: Pad = { l: 0, r: 0, t: 0, b: 0 };
const EMERGENCY: Box = [470, 2820, 970, 2960], BACK: Box = [60, 2820, 400, 2960];
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
const shift = (b: Box, dx: number, dy: number): Box => [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy];

/** The AOSP centre of cell `dot` (1–9) on a view at box `b` with padding `pad`, in screen pixels. */
function aospCentre(dot: number, b: Box, pad = PAD) {
  const sqW = (b[2] - b[0] - pad.l - pad.r) / 3, sqH = (b[3] - b[1] - pad.t - pad.b) / 3;
  const col = (dot - 1) % 3, row = Math.floor((dot - 1) / 3);
  return { x: b[0] + pad.l + col * sqW + sqW / 2, y: b[1] + pad.t + row * sqH + sqH / 2 };
}
/** The grid the phone sends: the nine centres as shares of the view's box. */
const gridOf = (b: Box, pad = PAD) => [1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((dot) => {
  const c = aospCentre(dot, b, pad);
  return [r4((c.x - b[0]) / (b[2] - b[0])), r4((c.y - b[1]) / (b[3] - b[1]))];
});
type PatternOver = { grid?: unknown; host?: unknown; box?: Box };
function patternRaw(dots: unknown, over: PatternOver = {}): RawRecording {
  const box = over.box ?? HOST;
  const stroke = { t: 0, d: 2400, p: [], dots, host: 'host' in over ? over.host : 0, ...(over.grid === null ? {} : { grid: over.grid ?? gridOf(box) }) };
  return {
    screen: { w: SW, h: SH, rotation: 0, density: 600 }, app: 'com.android.systemui', locked: true, changed: true,
    elements: [{ ...PATTERN_VIEW, b: box }], strokes: [stroke as RawRecording['strokes'][number]],
    clickables: [EMERGENCY, BACK], dotsFrom: 'cells',
  };
}
function lockScreen(dx = 0, dy = 0, host: Box | null = shift(HOST, dx, dy)): ScreenNow {
  return {
    w: SW, h: SH, rotation: 0, app: 'com.android.systemui', locked: true, readable: true, nodes: [
      { cls: 'FrameLayout', b: [0, 0, SW, SH] },
      ...(host ? [{ ...PATTERN_VIEW, b: host }] : []),
      { cls: 'Button', b: shift(EMERGENCY, dx, dy), clickable: true, label: 'Emergency call' },
      { cls: 'Button', b: shift(BACK, dx, dy), clickable: true },
    ],
  };
}
function planned(dots: number[], screen = lockScreen(), over: PatternOver = {}): PlannedStroke {
  const plan = planReplay(buildValue(patternRaw(dots, over), meta), screen);
  assert.ok(plan.ok, plan.ok ? '' : plan.reason);
  assert.equal(plan.strokes.length, 1);
  return plan.strokes[0];
}

/**
 * AOSP LockPatternView (android16-release) on a view at box `b`: ACTION_DOWN at the first point, then one ACTION_MOVE every
 * 16 ms along the planned path at its uniform speed (the ACTION_UP is not hit-tested). detectCellHit: distance² < r² to a
 * cell's centre, r = min(sqH/2, sqW/2)·factor, corner cells min(sqW, sqH)/2 with enlargeVertex, first match row by row;
 * only an unused cell counts. detectAndAddHit: the cell between the last and the new one is filled in when |dRow| = 2 and
 * |dCol| ≠ 1 (or the other way round) and it is unused. Returns the cells it registered, 1–9.
 */
function aospRegisters(stroke: PlannedStroke, b: Box, factor: number, enlargeVertex: boolean, pad = PAD): number[] {
  const sqW = (b[2] - b[0] - pad.l - pad.r) / 3, sqH = (b[3] - b[1] - pad.t - pad.b) / 3;
  const maxR = Math.min(sqH / 2, sqW / 2), r = maxR * factor;
  const cx = (col: number) => pad.l + col * sqW + sqW / 2, cy = (row: number) => pad.t + row * sqH + sqH / 2;
  const pattern: Array<[number, number]> = [];
  const used = new Set<string>();
  const add = (row: number, col: number) => { pattern.push([row, col]); used.add(`${row},${col}`); };
  const cellHit = (x: number, y: number): [number, number] | undefined => {
    for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
      const radius = enlargeVertex && row !== 1 && col !== 1 ? maxR : r;
      if ((x - cx(col)) ** 2 + (y - cy(row)) ** 2 < radius * radius) return [row, col];
    }
    return undefined;
  };
  const hit = (x: number, y: number) => {
    const cell = cellHit(x, y);
    if (!cell || used.has(`${cell[0]},${cell[1]}`)) return;
    const last = pattern.at(-1);
    if (last) {
      const dRow = cell[0] - last[0], dCol = cell[1] - last[1];
      let fillRow = last[0], fillCol = last[1];
      if (Math.abs(dRow) === 2 && Math.abs(dCol) !== 1) fillRow = last[0] + Math.sign(dRow);
      if (Math.abs(dCol) === 2 && Math.abs(dRow) !== 1) fillCol = last[1] + Math.sign(dCol);
      if (!used.has(`${fillRow},${fillCol}`)) add(fillRow, fillCol);
    }
    add(cell[0], cell[1]);
  };
  const points = stroke.points;
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  const total = lengths.reduce((sum, n) => sum + n, 0);
  const at = (ms: number) => {
    let s = (ms / stroke.d) * total;
    for (let i = 0; i < lengths.length; i++) {
      if (s <= lengths[i]) {
        const f = lengths[i] ? s / lengths[i] : 0;
        return { x: points[i].x + f * (points[i + 1].x - points[i].x), y: points[i].y + f * (points[i + 1].y - points[i].y) };
      }
      s -= lengths[i];
    }
    return points[points.length - 1];
  };
  for (let ms = 0; ms < stroke.d; ms += 16) { const p = at(ms); hit(p.x - b[0], p.y - b[1]); }
  return pattern.map(([row, col]) => row * 3 + col + 1);
}

const PATTERNS = [
  [1, 5, 9, 6], // the S23 report: top-left, then down to the centre
  [1, 5, 7, 6, 2], // starts 1 → 5, then a knight move 7 → 6
  [1, 6, 7, 2], // knight moves only: 1 → 6, 6 → 7, 7 → 2
  [5, 2, 3, 7], // the diagonal 3 → 7 runs through the used centre
  [2, 5, 1, 3], // 1 → 3 runs through 2, already used
  [1, 2, 3, 6, 9, 8, 7, 4, 5], // all nine
  [3, 5, 7, 4, 1, 2, 6, 8, 9],
];

test('pattern (2.1.74): the plan goes through the live dot centres in order – down to the centre first, also on a shifted view', () => {
  for (const dots of [[1, 5, 9, 6], [1, 5, 7, 6, 2]]) {
    const value = buildValue(patternRaw(dots), meta);
    assert.deepEqual(value.strokes[0].p, []);
    assert.deepEqual(value.strokes[0].dots, dots);
    assert.equal(value.dotsFrom, 'cells');
    assert.deepEqual(parseInput(serializeInput(value)), value);
    for (const [dx, dy] of [[0, 0], [0, 90], [-15, 140]]) {
      const plan = planReplay(value, lockScreen(dx, dy));
      assert.ok(plan.ok, plan.ok ? '' : plan.reason);
      const live = shift(HOST, dx, dy);
      const points = plan.strokes[0].points;
      assert.equal(points.length, dots.length);
      dots.forEach((dot, i) => {
        const want = aospCentre(dot, live);
        assert.ok(Math.abs(points[i].x - want.x) <= 1 && Math.abs(points[i].y - want.y) <= 1, `dot ${i + 1} of the pattern at shift ${dx},${dy}`);
      });
      // The bug: the first move went sideways (top-left → top-middle). Now it goes down and right to the centre.
      assert.ok(points[1].y - points[0].y > 300 && points[1].x - points[0].x > 300);
      assert.equal(plan.moved, dx !== 0 || dy !== 0);
      assert.equal(plan.labelsChecked, true);
    }
  }
});

test('pattern: the recorded grid (a padded view) wins over the formula; without a grid the formula is exact on an unpadded view', () => {
  const withGrid = planned([1, 5, 9, 6]);
  assert.deepEqual(withGrid.points[0], { x: 360, y: 1720 }); // 120 + 60 + 360/2, 1500 + 40 + 360/2
  assert.notDeepEqual(withGrid.points[0], { x: 320, y: 1700 }); // what the formula says: 40 px and 20 px off
  const noGrid = planned([1, 5, 9, 6], lockScreen(), { grid: null });
  assert.deepEqual(noGrid.points, [1, 5, 9, 6].map((dot) => { const c = aospCentre(dot, HOST, NO_PAD); return { x: Math.round(c.x), y: Math.round(c.y) }; }));
  // A grid that is not 18 shares in 0–1 is dropped, and the formula takes over.
  for (const grid of [gridOf(HOST).slice(1), gridOf(HOST).map((n, i) => (i === 3 ? 1.2 : n)), 'grid']) {
    assert.equal(buildValue(patternRaw([1, 5, 9, 6], { grid }), meta).strokes[0].grid, undefined);
  }
});

test('planReplay (2#17, batch-5 A2 "when I am in the Autark app I cannot unlock the phone"): the keyguard reports no app, so the Autark app under the lock screen does not stop the pattern', () => {
  const value = buildValue(patternRaw([1, 5, 9, 6]), meta);
  const plan = planReplay(value, { ...lockScreen(), app: '' });
  assert.ok(plan.ok, plan.ok ? '' : plan.reason);
});

test('review of PR 894, S1: a pattern that left the phone locked (a wrong try) is neither stored nor entered; a SIM PIN that keeps it locked still is', () => {
  const wrongTry = { ...patternRaw([1, 5, 9, 6]), changed: false };
  assert.throws(() => buildValue(wrongTry, meta), (error: Error) => /Nothing was stored/.test(error.message) && /stayed locked/.test(error.message));
  // One stored before the fix: every replay would have entered the wrong try again.
  const stored = parseInput(serializeInput({ ...buildValue(patternRaw([1, 5, 9, 6]), meta), changes: false }));
  const plan = planReplay(stored, lockScreen());
  assert.equal(plan.ok ? 'ok' : plan.code, 'failed');
  if (!plan.ok) {
    assert.doesNotMatch(plan.reason, /[1-9]/, 'no dot and no count');
    assert.doesNotMatch(plan.reason, /Nothing was touched/, 'replayInput adds it');
  }
  // A SIM PIN keeps the phone locked by design, and an unlocking pattern (changed) is kept.
  const pin = buildValue(raw({ locked: true, app: 'com.android.systemui', changed: false, strokes: [keyTap, { ...keyTap, t: 300 }] }), meta);
  assert.equal(pin.changes, false);
  assert.equal(buildValue(patternRaw([1, 5, 9, 6]), meta).changes, true);
});

test('pattern: dots that are not 4–9 distinct cells 1–9, or no pattern view, store nothing', () => {
  for (const dots of [[1, 5, 5, 9], [1, 5, 9], [1, 2, 3, 4, 5, 6, 7, 8, 9, 1], [0, 1, 2, 3], [1, 2, 3, 10], [1.5, 2, 3, 4], 'x', []]) {
    assert.throws(() => buildValue(patternRaw(dots), meta), /lock pattern Autark cannot read/, JSON.stringify(dots));
  }
  for (const host of [1, -1, undefined, '0']) assert.throws(() => buildValue(patternRaw([1, 5, 9, 6], { host }), meta), /lock pattern Autark cannot read/);
});

test('pattern: a moved-away, resized or missing pattern view is refused with nothing planned', () => {
  const value = buildValue(patternRaw([1, 5, 9, 6]), meta);
  const code = (screen: ScreenNow) => { const plan = planReplay(value, screen); return plan.ok ? 'ok' : plan.code; };
  assert.equal(code(lockScreen(0, 0, [120, 1500, 1320, 2640])), 'missing'); // 60 px shorter
  assert.equal(code(lockScreen(0, 0, shift(HOST, 0, 200))), 'missing'); // the view moved, the buttons did not
  assert.equal(code(lockScreen(0, 0, null)), 'missing');
  assert.equal(code(lockScreen(0, 0, [120, 1500, 1330, 2700])), 'ok'); // within the tolerance
});

test('pattern: AOSP LockPatternView registers exactly the recorded dots along the planned path (hit factor 0.6 and 0.85, enlargeVertex)', () => {
  for (const dots of PATTERNS) {
    for (const [dx, dy] of [[0, 0], [0, 90]]) {
      const stroke = planned(dots, lockScreen(dx, dy));
      for (const factor of [0.6, 0.85]) {
        for (const enlarge of [false, true]) {
          assert.deepEqual(aospRegisters(stroke, shift(HOST, dx, dy), factor, enlarge), dots, `${dots.join('')} factor ${factor} enlarge ${enlarge}`);
        }
      }
    }
    // The formula on a view without padding, a small one too (a phone with a small pattern area).
    for (const box of [HOST, [570, 2000, 870, 2300] as Box]) {
      const stroke = planned(dots, lockScreen(0, 0, box), { grid: null, box });
      for (const factor of [0.6, 0.85]) {
        for (const enlarge of [false, true]) assert.deepEqual(aospRegisters(stroke, box, factor, enlarge, NO_PAD), dots, `${dots.join('')} on ${box.join(',')}`);
      }
    }
  }
});

// Samsung One UI (the CEO's S23, 21.12.2026): the pattern view exposes no dots, so the person draws on Autark's pad over it
// and the phone maps the finger path onto the view's grid (dotsFrom 'touch'). Its dots sit at 0.22 / 0.5 / 0.78 of the
// view's box (96 px padding on a 1200 px view, 336 px cells), not at the formula's 1/6 / 1/2 / 5/6.
const SAMSUNG_PAD: Pad = { l: 96, r: 96, t: 96, b: 96 };

test('pattern from touch (2.1.74, S23): top-left → centre → … on a Samsung-padded view, replayed on a shifted screen, registers exactly those dots – the first move goes 1 → 5, never sideways', () => {
  const grid = gridOf(HOST, SAMSUNG_PAD);
  assert.deepEqual(grid.slice(0, 2), [0.22, 0.22]);
  assert.deepEqual(grid.slice(8, 10), [0.5, 0.5]);
  assert.deepEqual(grid.slice(16, 18), [0.78, 0.78]);
  const dots = [1, 5, 9, 6, 3];
  const value = buildValue({ ...patternRaw(dots, { grid }), dotsFrom: 'touch' }, meta);
  assert.equal(value.dotsFrom, 'touch');
  assert.deepEqual(value.strokes[0].dots, dots);
  assert.deepEqual(value.strokes[0].grid, grid);
  const back = parseInput(serializeInput(value));
  assert.deepEqual(back, value);
  for (const [dx, dy] of [[0, 0], [-30, 210], [40, -300]]) {
    const plan = planReplay(back, lockScreen(dx, dy));
    assert.ok(plan.ok, plan.ok ? '' : plan.reason);
    const live = shift(HOST, dx, dy);
    const stroke = plan.strokes[0];
    dots.forEach((dot, i) => {
      const want = aospCentre(dot, live, SAMSUNG_PAD);
      assert.ok(Math.abs(stroke.points[i].x - want.x) <= 1 && Math.abs(stroke.points[i].y - want.y) <= 1, `dot ${i + 1} at shift ${dx},${dy}`);
    });
    // The old bug went sideways from 1 to 2 (or down to 4): the first move is a diagonal down to the centre.
    assert.ok(stroke.points[1].x - stroke.points[0].x > 300 && stroke.points[1].y - stroke.points[0].y > 300);
    for (const factor of [0.6, 0.85]) {
      for (const enlarge of [false, true]) {
        const got = aospRegisters(stroke, live, factor, enlarge, SAMSUNG_PAD);
        assert.deepEqual(got, dots, `shift ${dx},${dy} factor ${factor} enlarge ${enlarge}`);
        assert.deepEqual(got.slice(0, 2), [1, 5]);
      }
    }
  }
  // An unknown word is not kept; the pattern still is.
  const guessed = buildValue({ ...patternRaw(dots, { grid }), dotsFrom: 'guess' as never }, meta);
  assert.equal(guessed.dotsFrom, undefined);
  assert.deepEqual(guessed.strokes[0].dots, dots);
});

test('pattern: every segment takes at least 150 ms at one speed of at most 1 px/ms, within the replay limit', () => {
  for (const box of [HOST, [570, 2000, 870, 2300] as Box]) {
    for (const dots of PATTERNS) {
      const stroke = planned(dots, lockScreen(0, 0, box), { box });
      const lengths = stroke.points.slice(1).map((p, i) => Math.hypot(p.x - stroke.points[i].x, p.y - stroke.points[i].y));
      const total = lengths.reduce((sum, n) => sum + n, 0);
      for (const length of lengths) assert.ok((length / total) * stroke.d >= SEGMENT_MS, `${dots.join('')}: ${length} px of ${total} in ${stroke.d} ms`);
      assert.ok(total / stroke.d <= 1.0001);
      assert.ok(stroke.d <= REPLAY_MAX_MS);
      assert.equal(stroke.t, 0);
    }
  }
});

test('pattern: the description says "a lock pattern", never its dots or their number; dotsFrom only with a pattern', () => {
  const value = buildValue(patternRaw([1, 5, 9, 6]), meta);
  const said = describeInput('S23 lock screen, 3×3 pattern dots in the lower half.', value, 'S23');
  assert.match(said, /a lock pattern/);
  assert.doesNotMatch(said, /1,\s*5|1-5|4 dots|four/i);
  assert.equal(labelsReadable(value), true);
  assert.equal(buildValue({ ...raw(), dotsFrom: 'cells' }, meta).dotsFrom, undefined);
});

test('the PC path is unchanged: strokes keep their recorded times, durations and points', () => {
  const value = buildValue({
    screen: { w: 800, h: 600 }, app: 'notepad.exe', title: 'Untitled', changed: false,
    elements: [{ cls: 'Button', b: [100, 100, 200, 140], label: 'OK' }],
    strokes: [{ t: 0, d: 80, p: [[150, 120, 0, 0], [152, 121, 80, 0]] }, { t: 5000, d: 40, p: [[300, 300, 0, -1]] }],
    clickables: [[100, 100, 200, 140]],
  }, { ...meta, surface: 'windows', device: 'dev_pc' });
  const plan = planReplay(value, { w: 800, h: 600, app: 'notepad.exe', title: 'Untitled', readable: true, nodes: [{ cls: 'Button', b: [100, 100, 200, 140], label: 'OK', clickable: true }] });
  assert.ok(plan.ok, plan.ok ? '' : plan.reason);
  assert.deepEqual(plan.strokes, [{ t: 0, d: 80, points: [{ x: 150, y: 120 }, { x: 152, y: 121 }] }, { t: 80 + 1500, d: 40, points: [{ x: 300, y: 300 }] }]);
  assert.equal(labelsReadable(value), false);
  assert.equal(value.dotsFrom, undefined);
  assert.equal(value.strokes.some((stroke) => 'dots' in stroke), false);
});
