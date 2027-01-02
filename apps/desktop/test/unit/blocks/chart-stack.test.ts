// Chart geometry: a stack with income and a refund keeps both segments on the chart (positive above
// zero, negative below), and a year of daily grouped bars never overlaps or leaves the plot.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildChart, type ChartInput, type Shape } from '../../../src/ui/blocks/ui/chart-svg.ts';

const rects = (shapes: Shape[]) => shapes.flatMap(s => (s.el === 'rect' ? [s] : []));
const ys = (d: string) => d.split(/[ML]|Z/).filter(Boolean).map(p => Number(p.split(',')[1]));
const refund: ChartInput = { kind: 'bar', x: 'x', y: ['income', 'refund'], stacked: true, data: [{ x: 'Apr', income: 100, refund: -90 }] };

test('C: a refund stacks below zero and both segments stay in the plot', () => {
  const m = buildChart(refund);
  const zero = m.grid.find(g => g.label === '0')!.y;
  const [pos, neg] = rects(m.shapes);
  for (const r of [pos, neg]) assert.ok(r.y >= m.plot.top && r.y + r.h <= m.plot.bottom && r.h > 0, `inside plot: ${JSON.stringify(r)}`);
  assert.ok(Math.abs(pos.y + pos.h - zero) < 1e-6, 'income sits on zero');
  assert.ok(Math.abs(neg.y - zero) < 1e-6, 'refund hangs from zero');
  const labels = m.grid.map(g => g.label);
  assert.ok(labels.includes('100') && labels.includes('-100'), `axis spans both totals: ${labels}`);
});

test('I: a year of daily grouped bars never overlaps or leaves the plot', () => {
  const data = Array.from({ length: 365 }, (_, x) => ({ x, a: 10, b: 4 }));
  const m = buildChart({ kind: 'bar', x: 'x', y: ['a', 'b'], data });
  const bars = rects(m.shapes);
  assert.equal(bars.length, 730);
  assert.ok(bars.every(r => r.w > 0));
  for (let i = 1; i < bars.length; i++) assert.ok(bars[i - 1].x + bars[i - 1].w <= bars[i].x + 1e-9, `bar ${i} starts before bar ${i - 1} ends`);
  assert.ok(bars[0].x >= m.plot.left && bars.at(-1)!.x + bars.at(-1)!.w <= m.plot.right + 1e-9);
});
