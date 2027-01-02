// The large view over a chat (workspace/viewer.ts): which files it takes, and the row the arrows and a swipe go through.
// Owns: these assertions only. Never: a window, the network.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { around, closeViewer, stepViewer, viewable, viewer } from '../../../src/ui/workspace/viewer.ts';

const file = (fileId: string, mime = 'image/png', name = `${fileId}.png`) => ({ fileId, mime, name, size: 1 });

test('the row is the chat\'s pictures and videos in their order, each once, and starts at the one clicked', () => {
  const [a, b, c] = [file('a'), file('b'), file('c', 'video/mp4', 'c.mp4')];
  const row = around(b, [a, file('p', 'application/pdf', 'p.pdf'), b, a, c]);
  assert.deepEqual(row.items.map((one) => one.fileId), ['a', 'b', 'c']);
  assert.equal(row.at, 1);
});
