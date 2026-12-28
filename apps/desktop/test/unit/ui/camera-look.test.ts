// The own camera's picture (ui/camera/camera-look.ts): turn, section and mirror together give the right part of the frame, in the right size.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dragged, drawing, PLAIN, type CameraLook } from '../../../src/ui/camera/camera-look.ts';

/** The point of a 1280 × 720 camera frame that stands at `right`, `down` (0 to 1) of the drawn picture. */
function seenAt(look: CameraLook, right: number, down: number): [number, number] {
  const { size, section, matrix: [a, b, c, d, e, f] } = drawing(look, 1280, 720);
  const [x, y] = [right * size.width - e, down * size.height - f];
  const det = a * d - b * c;
  const [u, v] = [(d * x - c * y) / det, (a * y - b * x) / det]; // back through the matrix, into the 1280 × 720 the section fills
  return [Math.round(section.x + (u / 1280) * section.width), Math.round(section.y + (v / 720) * section.height)];
}

test('a turned, zoomed and mirrored camera shows the right section in the right size', () => {
  assert.deepEqual(seenAt(PLAIN, 0, 0), [0, 0]);
  const look: CameraLook = { turn: 90, mirror: false, zoom: 2, x: 1, y: 0 }; // the right upper quarter: 640..1280 × 0..360
  assert.deepEqual(drawing(look, 1280, 720).size, { width: 720, height: 1280 });
  assert.deepEqual([seenAt(look, 0, 0), seenAt(look, 1, 0), seenAt(look, 1, 1)], [[640, 360], [640, 0], [1280, 0]]); // clockwise: the lower left corner comes to the top left
  assert.deepEqual([seenAt({ ...look, mirror: true }, 0, 0), seenAt({ ...look, mirror: true }, 1, 0)], [[640, 0], [640, 360]]);
  assert.deepEqual(seenAt({ ...look, turn: 180 }, 0, 0), [1280, 360]);
  assert.deepEqual(seenAt({ ...look, turn: 270 }, 0, 0), [1280, 0]);

  for (const turn of [0, 90, 180, 270] as const) for (const mirror of [false, true]) {
    const before: CameraLook = { turn, mirror, zoom: 2, x: 0.5, y: 0.5 };
    const after = { ...before, ...dragged(before, 0.1, -0.2) };
    assert.deepEqual(seenAt(after, 0.6, 0.3), seenAt(before, 0.5, 0.5), `what is dragged stays under the finger (${turn}, ${mirror})`);
  }
});
