// task_dm3sz5fe (24.11.2026): the rail shows every plan (BCAC2C92: "alle Pläne sehen – nicht nur +1") and a full weekly
// share fits inside the ring (1BDDA1B3: "100% geht aus dem Kreis raus").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entrySize, hiddenEdges, planNumbers, ringText } from '../../../src/ui/shell/quota-stack.ts';

const read = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');

test('plans of one colour whose names look alike in a badge are numbered, all others are not', () => {
  const claude = (id: string, name: string) => ({ id, ink: 'ink-claude', name });
  assert.equal(planNumbers([claude('a', 'studio'), claude('b', 'atelier'), { id: 'c', ink: 'ink-codex', name: 'studio' }]).size, 0, 'the name or the colour tells them apart');
  assert.equal(planNumbers([claude('a', 'werksta'), claude('b', 'werkstatt-nord')]).size, 0, 'a name shown whole differs from a cut one');
  const numbers = planNumbers([claude('a', 'studio'), claude('b', 'werkstatt-nord'), claude('c', 'Studio'), claude('d', 'werkstatt-sued'), claude('e', 'atelier')]);
  assert.deepEqual(Object.fromEntries(numbers), { a: 1, c: 2, b: 1, d: 2 }, 'the same name, or the same beginning where the badge cuts');
});
