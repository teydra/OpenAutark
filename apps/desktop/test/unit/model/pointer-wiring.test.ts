// The human pointer motion as the app's default and its speed setting (owner 21.11.2026): `human` is the style a call
// without `motion` gets, `pointer.pace` is stored, validated and reaches the planners, and the same start and target
// never give the same path twice. Planner shapes are in the *-human.test.ts files beside it; this file is the wiring only.
// Owns: these assertions. Never: Electron, the helpers or a real browser (those are checked in the installed candidate).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MOTION, freshSeed, planMotion, seededRandom } from '../../../src/shared/model/pointer-motion.ts';
import { DEFAULT_PACE, resolvePace } from '../../../src/shared/model/pointer-pace.ts';
import { motionStyle } from '../../../src/runtime/computer/pointer-input.ts';
import { approach, clickPath, dragPath } from '../../../src/runtime/computer/motion.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { clock, recordingBus } from '../store/helpers.ts';

const env = { locale: 'en-US', timezone: 'Europe/Berlin' };
const store = () => new SettingsStore({ bus: recordingBus().bus, clock: clock(), env });
const total = (path: readonly { t: number }[]) => path.at(-1)!.t;

test('a call without a motion style gets the human hand; the three ways start at 1 / 1 / 0.5', () => {
  assert.equal(DEFAULT_MOTION, 'human');
  assert.equal(motionStyle(undefined), 'human');
  assert.deepEqual([DEFAULT_PACE['side-browser'], DEFAULT_PACE['agent-browser'], DEFAULT_PACE.computer], [1, 1, 0.5]);
});

test('the same start and target never take the same way twice, and always end exactly on the target', () => {
  const from = { x: 100, y: 100 };
  const to = { x: 700, y: 420 };
  const ways = new Set<string>();
  for (let i = 0; i < 40; i++) {
    const path = planMotion(from, to, { style: 'human', targetSize: 24, seed: freshSeed(from, to) });
    assert.deepEqual([path.at(-1)!.x, path.at(-1)!.y], [to.x, to.y]);
    ways.add(JSON.stringify(path.map((step) => [step.x, step.y])));
  }
  assert.ok(ways.size >= 38, `40 runs gave ${ways.size} different paths`);
  const clicks = new Set(Array.from({ length: 20 }, () => JSON.stringify(clickPath(from, to, 'human', { targetSize: 24 }).args.steps)));
  assert.ok(clicks.size >= 19, 'computer use plans its clicks with a fresh seed too');
});

test('the speed factor reaches the planners: 0.5 takes about half the time of 1, and computer use\'s default is 0.5', (t) => {
  const from = { x: 50, y: 50 };
  const to = { x: 650, y: 350 };
  // Every path is drawn by chance (freshSeed), so only means over many of them compare; every arm draws the same random
  // sequence (one mock, its implementation set again per arm), so only the pace differs and the result is fixed.
  const random = t.mock.method(Math, 'random');
  const average = (ms: () => number) => (random.mock.mockImplementation(seededRandom(7)), Array.from({ length: 100 }, ms).reduce((a, b) => a + b, 0) / 100);
  const mean = (pace: number | undefined) => average(() => total(approach(from, to, 'human', 24, pace)));
  const [fast, normal, unset] = [mean(0.5), mean(1), mean(undefined)];
  assert.ok(fast < normal * 0.6 && fast > normal * 0.4, `0.5: ${Math.round(fast)} ms against ${Math.round(normal)} ms`);
  assert.equal(unset, mean(DEFAULT_PACE.computer), 'no pace given: computer use\'s default');
  assert.ok(Math.abs(unset / normal - 0.5) < 0.1, `computer use's default is 0.5 of the recorded hand (${Math.round(unset)} / ${Math.round(normal)})`);
  const drag = (pace: number) => average(() => dragPath(undefined, from, to, 'human', { pace }).ms);
  assert.ok(drag(0.5) < drag(1) * 0.75, 'a drag follows the pace too');
  assert.equal(resolvePace('computer', undefined, 9), 4, 'an out-of-range setting is clamped, never NaN');
});

test('pointer.pace: stored between 0.25 and 4, refused outside, cleared with null; absent = each way\'s default', () => {
  const settings = store();
  assert.equal(settings.get().pointer?.pace, undefined, 'a fresh install has no pace: the ways\' defaults apply');
  for (const pace of [0.25, 0.5, 0.7, 1, 1.5, 4]) assert.equal(settings.update({ pointer: { pace } } as never).pointer?.pace, pace);
  for (const bad of [0.24, 4.01, 0, -1, 'fast', Number.NaN, Number.POSITIVE_INFINITY, true]) {
    assert.throws(() => settings.update({ pointer: { pace: bad } } as never), /pointer\.pace/, String(bad));
    assert.equal(settings.get().pointer?.pace, 4, 'a refused value changes nothing');
  }
  assert.equal(settings.update({ pointer: { pace: null } } as never).pointer?.pace, undefined);
  assert.equal(settings.get().pointer, undefined, 'the optional section is gone again');
});
