import test from 'node:test';
import assert from 'node:assert/strict';
import { shapes, type Shape } from '../../src/runtime/moonwalk/shapes.ts';

const one = (words: string, at?: (n: number) => { x: number; y: number } | undefined): Shape => {
  const all = shapes(words, { at });
  assert.ok(typeof all !== 'string', String(all));
  return all[0];
};

test('taps, holds, lines, shapes and a formula become points and times', () => {
  assert.deepEqual(one('10,20'), { t: 0, d: 50, points: [{ x: 10, y: 20 }] });
  assert.equal(one('10,20 800ms').d, 800);
  assert.deepEqual(one('+200 10,20 30,40 300ms'), { t: 200, d: 300, points: [{ x: 10, y: 20 }, { x: 30, y: 40 }] });
  assert.equal(one('box 0,0 10,20').points.length, 5);
  for (const words of ['circle 100,100 50', 'x=100+50*cos(t) y=100+50 sin(t) t=0..2pi']) {
    for (const p of one(words).points) assert.ok(Math.abs(Math.hypot(p.x - 100, p.y - 100) - 50) < 1e-9);
  }
  assert.deepEqual(one('x=t y=-t^2+3 t=0..2').points.at(-1), { x: 2, y: -1 });
  assert.deepEqual(one('curve 0,0 50,80 100,0').points.at(-1), { x: 100, y: 0 });
  assert.ok(one('fill 0,0 100,400').points.length < 400);
});

test('several fingers, a thing by its number, and one sentence for what cannot be read', () => {
  const both = shapes('923 & +100 circle 50,50 20', { at: (n) => (n === 923 ? { x: 7, y: 8 } : undefined) });
  assert.ok(typeof both !== 'string');
  assert.deepEqual([both[0].points[0], both[1].t], [{ x: 7, y: 8 }, 100]);
  for (const words of ['', '924', 'circle 5,5', 'star 5,5', 'x=process.exit() y=t t=0..1', 'x=1/t y=t t=0..1']) assert.equal(typeof shapes(words), 'string', words);
});