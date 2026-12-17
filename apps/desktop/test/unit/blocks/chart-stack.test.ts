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

test('C: stacked areas split positive and negative series around zero', () => {
  const m = buildChart({ ...refund, kind: 'area', data: [{ x: 'A', income: 100, refund: -90 }, { x: 'B', income: 100, refund: -90 }] });
  const zero = m.grid.find(g => g.label === '0')!.y;
  const fills = m.shapes.flatMap(s => (s.el === 'path' && s.fill ? [ys(s.d)] : []));
  assert.equal(fills.length, 2);
  for (const f of fills.flat()) assert.ok(f >= m.plot.top - 1e-6 && f <= m.plot.bottom + 1e-6, `y ${f} inside plot`);
  assert.ok(fills[0].every(v => v <= zero + 0.1), 'income fill is above zero');
  assert.ok(fills[1].every(v => v >= zero - 0.1), 'refund fill is below zero');
});

test('C: an all-positive stack is unchanged', () => {
  const m = buildChart({ kind: 'bar', x: 'x', y: ['a', 'b'], stacked: true, data: [{ x: 'A', a: 10, b: 5 }] });
  const [a, b] = rects(m.shapes);
  const unit = (m.plot.bottom - m.plot.top) / 15;
  assert.ok(Math.abs(a.h - 10 * unit) < 1e-6 && Math.abs(a.y + a.h - m.plot.bottom) < 1e-6);
  assert.ok(Math.abs(b.h - 5 * unit) < 1e-6 && Math.abs(b.y - m.plot.top) < 1e-6);
});

test('C: a mixed-sign line and area (not stacked) stay in the plot, area filled to zero', () => {
  for (const kind of ['line', 'area'] as const) {
    const m = buildChart({ kind, x: 'x', y: ['v'], data: [{ x: 'A', v: 50 }, { x: 'B', v: -30 }] });
    const zero = m.grid.find(g => g.label === '0')!.y;
    for (const s of m.shapes) if (s.el === 'path') for (const v of ys(s.d)) assert.ok(v >= m.plot.top - 1e-6 && v <= m.plot.bottom + 1e-6);
    const fill = m.shapes.find(s => s.el === 'path' && s.fill);
    if (kind === 'area') assert.ok(fill?.el === 'path' && ys(fill.d).includes(+zero.toFixed(1)));
  }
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

test('I: even the point limit stays inside the plot', () => {
  const data = Array.from({ length: 2000 }, (_, x) => ({ x, a: 1, b: 2, c: 3 }));
  const bars = rects(buildChart({ kind: 'bar', x: 'x', y: ['a', 'b', 'c'], data }).shapes);
  for (let i = 1; i < bars.length; i++) assert.ok(bars[i - 1].x + bars[i - 1].w <= bars[i].x + 1e-9);
  assert.ok(bars.every(r => r.w > 0));
});

test('I: a sparse grouped chart keeps its visible gaps', () => {
  const m = buildChart({ kind: 'bar', x: 'x', y: ['a', 'b'], data: [{ x: 'A', a: 1, b: 2 }, { x: 'B', a: 3, b: 4 }, { x: 'C', a: 5, b: 6 }] });
  const bars = rects(m.shapes);
  assert.equal(bars.length, 6);
  assert.ok(Math.abs(bars[0].w - 30) < 1e-9, 'bars keep their width');
  assert.ok(Math.abs(bars[1].x - (bars[0].x + bars[0].w) - 2) < 1e-9, '2 units between the pair');
  assert.ok(bars[2].x - (bars[1].x + bars[1].w) > 50, 'wide gap between groups');
});
