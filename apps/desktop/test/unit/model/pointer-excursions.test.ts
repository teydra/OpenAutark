import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planMotion } from '../../../src/shared/model/pointer-motion.ts';

test('diagonal aims still curve and land exactly, with absolute and distance-relative caps', () => {
  for (const distance of [24, 1100, 2000]) {
    const from = { x: distance * 0.6, y: distance * 0.8 }, to = { x: 0, y: 0 };
    for (const pace of [0.25, 1, 4]) {
      for (let seed = 1; seed <= 80; seed += 1) {
        const path = planMotion(from, to, { style: 'human', seed, pace });
        assert.deepEqual(path.at(-1), { ...to, t: path.at(-1)!.t });
        for (const point of path) {
          const x = point.x - from.x, y = point.y - from.y;
          const along = -0.6 * x - 0.8 * y;
          const cross = 0.8 * x - 0.6 * y;
          const crossCap = Math.min(96, 0.30 * distance) + 1e-8;
          const endCap = Math.min(64, 0.20 * distance) + 1e-8;
          assert.ok(Math.abs(cross) <= crossCap && along >= -endCap && along <= distance + endCap,
            `distance=${distance} seed=${seed} pace=${pace} along=${along} cross=${cross}`);
        }
      }
    }
  }
});
