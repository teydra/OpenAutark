// Donut input: a share chart takes one series of non-negative values. Anything else is warned about
// in the parser and drawn as bars, so no wrong share is ever shown.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUiFence } from '../../../src/shared/blocks/parse.ts';
import { blockHelp } from '../../../src/shared/blocks/prompt.ts';
import { buildChart } from '../../../src/ui/blocks/ui/chart-svg.ts';

function read(spec: object) {
  const [r] = parseUiFence(JSON.stringify({ type: 'chart', x: 'x', ...spec }));
  assert.ok(r.ok, r.ok ? '' : r.error);
  const b = r.block as unknown as { kind: string; y: string | string[] };
  return { b, warnings: r.warnings, model: buildChart({ ...(r.block as object), y: [b.y].flat() } as never) };
}
const rows = (...values: number[]) => values.map((v, i) => ({ x: String.fromCharCode(65 + i), v }));
const titles = (m: ReturnType<typeof buildChart>) => m.shapes.map(s => s.title);

test('E: a negative slice is warned about and no wrong share is drawn', () => {
  const { b, warnings, model } = read({ kind: 'donut', y: 'v', data: rows(80, -20) });
  assert.ok(warnings.some(w => /negative/i.test(w)), `warnings: ${JSON.stringify(warnings)}`);
  assert.equal(b.kind, 'bar');
  assert.deepEqual(titles(model), ['A: 80', 'B: -20']);
});

test('E: positive shares and a zero slice still make a donut', () => {
  const ok = read({ kind: 'donut', y: 'v', data: rows(1, 3) });
  assert.deepEqual(ok.warnings, []);
  assert.deepEqual(titles(ok.model), ['A: 1 (25 %)', 'B: 3 (75 %)']);
  const zero = read({ kind: 'donut', y: 'v', data: rows(0, 5, 5) });
  assert.deepEqual(zero.warnings, []);
  assert.equal(zero.b.kind, 'donut');
  assert.deepEqual(titles(zero.model), ['B: 5 (50 %)', 'C: 5 (50 %)']);
});

test('G: a donut with two series is warned about and both series stay visible', () => {
  const data = [{ x: 'A', old: 90, new: 10 }, { x: 'B', old: 10, new: 90 }];
  const { b, warnings, model } = read({ kind: 'donut', y: ['old', 'new'], data });
  assert.ok(warnings.some(w => /one series/i.test(w) && w.includes('old') && w.includes('new')), `warnings: ${JSON.stringify(warnings)}`);
  assert.equal(b.kind, 'bar');
  assert.equal(model.shapes.length, 4);
});

test('G: a donut with one series in a list is fine, and bars and lines keep several series', () => {
  assert.deepEqual(read({ kind: 'donut', y: ['v'], data: rows(1, 3) }).warnings, []);
  const data = [{ x: 'A', old: 90, new: 10 }, { x: 'B', old: 10, new: 90 }];
  for (const kind of ['bar', 'line']) {
    const r = read({ kind, y: ['old', 'new'], data });
    assert.deepEqual(r.warnings, []);
    assert.deepEqual(r.b.y, ['old', 'new']);
    assert.equal(r.b.kind, kind);
  }
});

test('G: the chart help says a donut takes one series of non-negative values', () => {
  assert.match(blockHelp('chart'), /donut[^.]*one series/i);
});
