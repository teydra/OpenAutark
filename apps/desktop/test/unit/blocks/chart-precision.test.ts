// Chart numbers: axis ticks and tooltips keep the digits a small scale needs (0.002 is not "0"), compact
// labels for large numbers stay, and a chart cut at the point limit says how many points it really had.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUiFence } from '../../../src/shared/blocks/parse.ts';
import { buildChart, pointsNote } from '../../../src/ui/blocks/ui/chart-svg.ts';

function chart(kind: string, values: number[], unit = '') {
  const data = values.map((v, i) => ({ x: String.fromCharCode(65 + (i % 26)) + (i >= 26 ? i : ''), v }));
  const [r] = parseUiFence(JSON.stringify({ type: 'chart', kind, x: 'x', y: 'v', data }));
  assert.ok(r.ok, r.ok ? '' : r.error);
  const b = r.block as unknown as { data: unknown[]; truncated?: number };
  return { b, warnings: r.warnings ?? [], model: buildChart({ ...(r.block as object), y: ['v'] } as never, unit) };
}
const titles = (m: ReturnType<typeof buildChart>) => m.shapes.map(s => s.title);
const ticks = (m: ReturnType<typeof buildChart>) => m.grid.map(g => g.label);

test('F: a small scale keeps its digits on the ticks and in the tooltips', () => {
  const { model } = chart('bar', [0.002, 0.004]);
  assert.deepEqual(titles(model), ['A: 0.002', 'B: 0.004']);
  assert.equal(new Set(ticks(model)).size, ticks(model).length, `ticks differ: ${ticks(model)}`);
  assert.equal(ticks(model).at(-1), '0.004');
  assert.ok(ticks(model).includes('0.002'));
});

test('F: small negatives get ticks and titles that tell them apart', () => {
  const { model } = chart('bar', [-0.003, 0.001]);
  assert.deepEqual(titles(model), ['A: -0.003', 'B: 0.001']);
  assert.equal(new Set(ticks(model)).size, ticks(model).length, `ticks differ: ${ticks(model)}`);
  assert.ok(ticks(model).includes('-0.003') || ticks(model).includes('-0.004'), `ticks: ${ticks(model)}`);
});

test('F: a unit follows the small numbers too', () => {
  const { model } = chart('bar', [0.002, 0.004], '%');
  assert.deepEqual(titles(model), ['A: 0.002%', 'B: 0.004%']);
  assert.equal(ticks(model).at(-1), '0.004%');
});

test('F: large numbers keep their compact labels and ordinary charts read as before', () => {
  const big = chart('bar', [1_234_567, 2_000_000]).model;
  assert.equal(titles(big)[0], 'A: 1.2M');
  assert.ok(ticks(big).every(t => /^(0|[\d.]+[kM])$/.test(t)), `ticks: ${ticks(big)}`);
  assert.deepEqual(ticks(chart('bar', [20, 80]).model), ['0', '20', '40', '60', '80']);
  assert.deepEqual(titles(chart('bar', [1234.5, 0, -2]).model), ['A: 1234.5', 'B: 0', 'C: -2']);
  assert.deepEqual(titles(chart('bar', [0.25, 0.5]).model), ['A: 0.25', 'B: 0.5']);
});

const readings = (n: number) => Array.from({ length: n }, (_, i) => (i === 2000 ? 99 : 1));

test('J: a chart cut at the limit carries its original count', () => {
  const { b, warnings } = chart('line', readings(2001));
  assert.deepEqual(warnings, ['chart cut to 2000 points']);
  assert.equal(b.data.length, 2000);
  assert.equal(b.truncated, 2001);
  assert.equal(pointsNote(b.data.length, b.truncated), '2,000 of 2,001 points');
});

test('J: a chart at or below the limit shows no note', () => {
  for (const n of [2000, 1999, 5]) {
    const { b, warnings } = chart('line', readings(n));
    assert.deepEqual(warnings, []);
    assert.equal(b.truncated, undefined);
    assert.equal(pointsNote(b.data.length, b.truncated), undefined);
  }
});
