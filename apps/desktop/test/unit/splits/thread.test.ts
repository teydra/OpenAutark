// B-057 foundation: a split's thread key – `split:<splitId>`, every other turn the agent's main thread (shared/model/origin.ts
// threadKey; a split id or a SplitTurn such as ToolContext.split) – and the split.upserted event's topic.
// Owns: these shape checks. Never: split lifecycle behaviour.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { threadKey } from '../../../src/shared/model/origin.ts';
import { isSplitThread, splitThread, type SplitTurn } from '../../../src/shared/model/splits.ts';

const turn: SplitTurn = {
  splitId: 'sp_1', groupId: 'sg_1', idx: 1, of: 3, title: 'Check the tests', parentRunId: 'rn_1', parentThread: 'cv_1',
  parentConversationId: 'cv_1', context: 'fork', firstTurn: true,
};

test('a split thread is its own; every other turn is the main thread', () => {
  assert.equal(splitThread('sp_1'), 'split:sp_1');
  assert.equal(threadKey({ split: 'sp_1' }), 'split:sp_1');
  assert.equal(threadKey({ split: turn }), 'split:sp_1', 'a SplitTurn (ToolContext.split) names its split');
  assert.equal(threadKey({ split: undefined }), 'main');
  assert.equal(threadKey({ split: '' }), 'main');
  assert.ok(isSplitThread(threadKey({ split: 'sp_1' })));
  assert.ok(!isSplitThread('main'));
});
