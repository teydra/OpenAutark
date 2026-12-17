// Chart readings: grouped numbers ("1,234,567") parse right, and a missing reading (null) stays a gap –
// never a fall to zero – while a real 0 still plots at zero.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toNumber } from '../../../src/shared/blocks/coerce.ts';
import { parseUiFence } from '../../../src/shared/blocks/parse.ts';
import { buildChart } from '../../../src/ui/blocks/ui/chart-svg.ts';

function chart(kind: string, values: unknown[]) {
  const data = values.map((v, i) => ({ x: String.fromCharCode(65 + i), v }));
  const [r] = parseUiFence(JSON.stringify({ type: 'chart', kind, x: 'x', y: 'v', data }));
  assert.ok(r.ok, r.ok ? '' : r.error);
  const b = r.block as unknown as { data: Array<Record<string, unknown>> };
  return { b, model: buildChart({ ...(r.block as object), y: ['v'] } as never) };
}
const titles = (m: ReturnType<typeof buildChart>) => m.shapes.map(s => s.title);

test('D: repeated groups of three parse as one number', () => {
  assert.equal(toNumber('1,234,567'), 1234567);
  assert.equal(toNumber('1.234.567'), 1234567);
  assert.equal(toNumber('1,234,567.00'), 1234567);
  assert.equal(toNumber('1.234.567,5'), 1234567.5);
  assert.equal(toNumber('12,345,678 k'), 12345678000);
  assert.equal(toNumber('-1 234 567'), -1234567);
});

test('D: single separators and suffixes keep working', () => {
  assert.equal(toNumber('1.234,5'), 1234.5);
  assert.equal(toNumber('1,234.5'), 1234.5);
  assert.equal(toNumber('12,5'), 12.5);
  assert.equal(toNumber('45%'), 45);
  assert.equal(toNumber('1.2k'), 1200);
  assert.equal(toNumber('€1.234.567'), 1234567);
});

test('D: grouped strings reach the chart data as numbers and real bars', () => {
  const { b, model } = chart('bar', ['1,234,567', '1.234.567', '1,234,567.00']);
  assert.deepEqual(b.data.map(r => r.v), [1234567, 1234567, 1234567]);
  assert.deepEqual(titles(model), ['A: 1.2M', 'B: 1.2M', 'C: 1.2M']);
});

test('B: a missing reading breaks the line and has no marker', () => {
  const { b, model } = chart('line', [81, null, 83]);
  assert.equal(b.data[1].v, null);
  assert.deepEqual(model.shapes.filter(s => s.el === 'circle').map(s => s.title), ['A: 81', 'C: 83']);
  const paths = model.shapes.filter(s => s.el === 'path' && !s.fill);
  assert.equal(paths.length, 2);
  assert.ok(paths.every(p => p.el === 'path' && p.d.split('L').length === 1), 'each piece is one point');
  assert.ok(paths.every(p => p.el === 'path' && !p.d.includes(`${model.plot.bottom}`)), 'no dip to the baseline');
});

test('B: a real zero still plots at zero', () => {
  const { model } = chart('line', [81, 0, 83]);
  assert.deepEqual(model.shapes.filter(s => s.el === 'circle').map(s => s.title), ['A: 81', 'B: 0', 'C: 83']);
  const path = model.shapes.find(s => s.el === 'path');
  assert.equal(path?.el === 'path' && path.d.split('L').length, 3);
});

test('B: area fills split at a gap; scatter and bar omit the missing point', () => {
  const area = chart('area', [5, 6, null, 7, 8]).model;
  const fills = area.shapes.filter(s => s.el === 'path' && s.fill);
  assert.equal(fills.length, 2);
  assert.equal(area.shapes.filter(s => s.el === 'circle').length, 4);
  const scatter = chart('scatter', [1, null, 3]).model;
  assert.equal(scatter.shapes.length, 2);
  const bar = chart('bar', [1, null, 3]).model;
  assert.deepEqual(titles(bar), ['A: 1', 'C: 3']);
  const zero = chart('bar', [1, 0, 3]).model;
  assert.deepEqual(titles(zero), ['A: 1', 'B: 0', 'C: 3']);
});
