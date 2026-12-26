// task_dm3sz5fe (24.11.2026): the rail shows every plan (BCAC2C92: "alle Pläne sehen – nicht nur +1") and a full weekly
// share fits inside the ring (1BDDA1B3: "100% geht aus dem Kreis raus").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entrySize, hiddenEdges, ringText } from '../../../src/ui/shell/quota-stack.ts';

const read = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');

test('the ring: "100" when full (three digits fit inside), "n%" below, "–" while unknown', () => {
  assert.equal(ringText(100), '100');
  assert.equal(ringText(99), '99%');
  assert.equal(ringText(0), '0%');
  assert.equal(ringText(undefined), '–');
});

test('a scrolled stack marks the edges that hide badges', () => {
  assert.deepEqual(hiddenEdges(0, 300, 300), { above: false, below: false });
  assert.deepEqual(hiddenEdges(0, 300, 420), { above: false, below: true });
  assert.deepEqual(hiddenEdges(60, 300, 420), { above: true, below: true });
  assert.deepEqual(hiddenEdges(120, 300, 420), { above: true, below: false });
  assert.deepEqual(hiddenEdges(0.5, 300, 300.6), { above: false, below: false }, 'fractional layout is no hidden badge');
});

test('more entries than fit: a part of the next one always shows at the edge, whatever the room', () => {
  assert.equal(entrySize(300, 5, 60), undefined, 'all fit: they share the room');
  assert.equal(entrySize(299.4, 5, 60), undefined, 'fractional layout hides nothing');
  assert.ok(Math.abs(entrySize(180, 4, 60)! - 180 / 2.7) < 1e-9, 'three would fit exactly and look like all there are: two and a part');
  assert.equal(entrySize(50, 2, 60), 60, 'never below the least size');
  for (const least of [42, 60, 112]) {
    for (let room = Math.ceil(least * 1.7); room < 1_400; room += 1) {
      const count = Math.floor(room / least) + 2;
      const size = entrySize(room, count, least)!;
      assert.ok(size >= least - 1e-9 && size < least * 1.6, `${room}: entries of ${size}`);
      assert.ok(Math.abs((room / size) % 1 - 0.7) < 1e-6, `${room}: ${room / size} entries in view`);
      assert.ok(count * size > room + 1, `${room}: there is still something to scroll to`);
    }
  }
});

test('every plan has its badge: no cap, no "+n", the stack scrolls instead of a fixed height', () => {
  const rail = read('src/ui/shell/QuotaRail.tsx');
  assert.doesNotMatch(rail, /VISIBLE|usage-more|\.slice\(0,/);
  assert.match(rail, /list\.map\(\(entry\) => <Badge/);
  const css = read('src/ui/styles/shell.css');
  const stack = css.slice(css.indexOf('.usage-stack {'), css.indexOf('}', css.indexOf('.usage-stack {')));
  assert.doesNotMatch(stack, /max-height/);
  assert.match(stack, /overflow: hidden auto/);
  assert.match(css, /\.usage-stack\.more-below \{ mask-image/);
});
