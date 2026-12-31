// The large view over a chat (workspace/viewer.ts): which files it takes, and the row the arrows and a swipe go through.
// Owns: these assertions only. Never: a window, the network.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { around, closeViewer, stepViewer, viewable, viewer } from '../../../src/ui/workspace/viewer.ts';

const file = (fileId: string, mime = 'image/png', name = `${fileId}.png`) => ({ fileId, mime, name, size: 1 });

test('pictures and videos open large; a recording and a document do not', () => {
  assert.equal(viewable(file('a')), true);
  assert.equal(viewable(file('v', 'video/mp4', 'tour.mp4')), true);
  assert.equal(viewable(file('p', 'application/pdf', 'bill.pdf')), false);
  assert.equal(viewable(file('s', 'audio/mp4', 'note.m4a')), false);
});

test('the row is the chat\'s pictures and videos in their order, each once, and starts at the one clicked', () => {
  const [a, b, c] = [file('a'), file('b'), file('c', 'video/mp4', 'c.mp4')];
  const row = around(b, [a, file('p', 'application/pdf', 'p.pdf'), b, a, c]);
  assert.deepEqual(row.items.map((one) => one.fileId), ['a', 'b', 'c']);
  assert.equal(row.at, 1);
});

test('a picture the loaded messages do not hold stands alone', () => {
  const row = around(file('x'), [file('a')]);
  assert.deepEqual(row.items.map((one) => one.fileId), ['x']);
  assert.equal(row.at, 0);
});

test('a step stops at both ends', () => {
  viewer.value = { items: [file('a'), file('b')], at: 0 };
  stepViewer(-1);
  assert.equal(viewer.value?.at, 0);
  stepViewer(1);
  stepViewer(1);
  assert.equal(viewer.value?.at, 1);
  closeViewer();
  assert.equal(viewer.value, null);
});
