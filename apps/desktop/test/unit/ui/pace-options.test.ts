// Settings > General > Pointer speed (ui/settings/pace-options.ts, review of PR #69): a stored pace that is no offered
// speed is its own marked choice. Owns: these checks. Never: the rendered control.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paceChoices } from '../../../src/ui/settings/pace-options.ts';

test('every stored pace has its marked choice; only a pace that is no offered speed adds one', () => {
  for (const pace of [undefined, 0.5, 0.7, 1, 1.5]) {
    const { value, options } = paceChoices(pace);
    assert.deepEqual(options.map((option) => option.label), ['Default', 'Fast', 'Quick', 'Like you', 'Slow'], String(pace));
    assert.ok(options.some((option) => option.value === value), String(pace));
  }
  for (const pace of [0.25, 0.8, 2, 4]) {
    const { value, options } = paceChoices(pace);
    assert.equal(value, String(pace));
    assert.deepEqual(options.at(-1), { value: String(pace), label: `Custom (${pace})` });
    assert.equal(options.length, 6);
    assert.equal(Number(value), pace, 'clicking it saves the same pace again');
  }
});
