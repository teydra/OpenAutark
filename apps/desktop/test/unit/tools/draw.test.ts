// The draw words as a timeline: what would break silently is a line landing on top of the one before, or a long one cut off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawing } from '../../../src/runtime/tools/draw.ts';

const starts = (words: string) => { const drawn = drawing(words); assert.ok(Array.isArray(drawn), String(drawn)); return drawn.map((stroke) => stroke.t); };

test('lines run one after another, fingers of a line together, a z line pauses, too much is said', () => {
  assert.deepEqual(starts('10,10\nz 300\n20,20 800ms\n30,30 & 40,40\n+200 50,50'), [0, 350, 1190, 1190, 1440]);
  assert.match(String(drawing('10,10\nfoo')), /^Line 2: /);
  assert.match(String(drawing('1,1 2,2 9000ms\n1,1 2,2 9000ms')), /this has 2 and 19 s/);
});
