// Small rules of the pane's Chrome features: Mark a region's rectangle (ui/workspace/region.ts) and the pointer "Comment
// at" puts into a chat's draft (ui/workspace/video-pointer.ts).
// Owns: these assertions. Never: a DOM, a player or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regionPixels } from '../../../src/shared/text/media-ref.ts';
import { isRegion, regionBox, regionPoint } from '../../../src/ui/workspace/region.ts';
import { joinPointer, pointerText } from '../../../src/ui/workspace/video-pointer.ts';
import { timecode } from '../../../src/shared/text/media-ref.ts';

test('a region: any drag direction, held inside the picture, a slip is none, the cut is whole pixels inside it', () => {
  const rect = { left: 100, top: 50, width: 200, height: 100 };
  assert.deepEqual(regionPoint(200, 100, rect), { x: 0.5, y: 0.5 });
  assert.deepEqual(regionPoint(0, 500, rect), { x: 0, y: 1 }, 'a drag past the edge stops at the edge');
  assert.deepEqual(regionBox({ x: 0.75, y: 0.5 }, { x: 0.25, y: 0.25 }), { x: 0.25, y: 0.25, width: 0.5, height: 0.25 });
  assert.equal(isRegion({ x: 0, y: 0, width: 0.5, height: 0.001 }), false);
  assert.equal(isRegion({ x: 0, y: 0, width: 0.02, height: 0.02 }), true);
  assert.deepEqual(regionPixels({ x: 0.25, y: 0.5, width: 0.5, height: 0.5 }, { width: 800, height: 600 }), { x: 200, y: 300, width: 400, height: 300 });
  assert.deepEqual(regionPixels({ x: 1, y: 1, width: 0, height: 0 }, { width: 10, height: 10 }), { x: 9, y: 9, width: 1, height: 1 }, 'at least one pixel, never past the edge');
});

const hex = (n: number) => String(n).repeat(64).slice(0, 64);
