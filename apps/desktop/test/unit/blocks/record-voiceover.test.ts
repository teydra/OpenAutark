// The record block as a voice-over (task_2xr88cmc, 17.11.2026): `video` + `cues` are read, a wrong line comes back to the
// agent as the block's error, only a voice is recorded, and the video's file id counts as a file the message shows.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { specFor } from '../../../src/shared/blocks/catalog.ts';
import { validateBlock } from '../../../src/shared/blocks/validate.ts';
import { blockFileIds, hasOutputRefs } from '../../../src/runtime/media/outputs.ts';

const VIDEO = 'ab'.repeat(32);

test('a voice-over block: the video by file id or path, the lines sorted, the mode only audio', () => {
  const byId = validateBlock({ type: 'record', mode: 'video', video: VIDEO, cues: [{ text: 'Second', start: '0:04', end: 6 }, { text: 'First', start: 1, end: 3 }] });
  assert.ok(byId.ok);
  assert.equal(byId.block.mode, 'audio', 'a voice-over records the voice only, whatever the agent wrote');
  assert.equal(byId.block.video, VIDEO);
  assert.deepEqual(byId.block.cues, [{ text: 'First', start: 1, end: 3 }, { text: 'Second', start: 4, end: 6 }]);

  const byPath = validateBlock({ type: 'record', video: 'exports/drone-v3.mp4', cues: [{ text: 'Hi', start: 0, end: 2 }], instructions: 'Speak calmly' });
  assert.ok(byPath.ok);
  assert.equal(byPath.block.video, 'exports/drone-v3.mp4');

  const stored = validateBlock({ type: 'record', mode: 'audio', fileId: VIDEO.toUpperCase(), cues: [{ text: 'Hi', start: 0, end: 2 }] });
  assert.ok(stored.ok);
  assert.equal(stored.block.fileId, VIDEO, 'the host stores a path and writes its file id');
  assert.equal(stored.block.video, VIDEO, 'a block given only by file id speaks to that video');
});

test('the video of a voice-over is a file the message shows (reclaim, references, access)', () => {
  const body = ['A voice-over:', '```ui', JSON.stringify({ type: 'record', video: 'drone.mp4', fileId: VIDEO, cues: [{ text: 'Hi', start: 0, end: 2 }] }), '```'].join('\n');
  assert.deepEqual(blockFileIds(body), [VIDEO]);
  assert.equal(hasOutputRefs(body), true);
  const pathOnly = ['```ui', JSON.stringify({ type: 'record', video: 'exports/drone-v3.mp4' }), '```'].join('\n');
  assert.equal(hasOutputRefs(pathOnly), true, 'a workspace path is imported like a media block\'s');
  const plain = ['```ui', JSON.stringify({ type: 'record', mode: 'audio' }), '```'].join('\n');
  assert.equal(hasOutputRefs(plain), false);
  assert.deepEqual(blockFileIds(plain), []);
});
