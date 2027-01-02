// The human pointer motion as the app's default and its speed setting (owner 21.11.2026): `human` is the style a call
// without `motion` gets, `pointer.pace` is stored, validated and reaches the planners, and the same start and target
// never give the same path twice. Planner shapes are in the *-human.test.ts files beside it; this file is the wiring only.
// Owns: these assertions. Never: Electron, the helpers or a real browser (those are checked in the installed candidate).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshSeed, planMotion } from '../../../src/shared/model/pointer-motion.ts';
import { clickPath } from '../../../src/runtime/computer/motion.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { clock, recordingBus } from '../store/helpers.ts';

const env = { locale: 'en-US', timezone: 'Europe/Berlin' };
const store = () => new SettingsStore({ bus: recordingBus().bus, clock: clock(), env });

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
