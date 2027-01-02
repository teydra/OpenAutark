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
