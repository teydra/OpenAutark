// The bound snapshot never infers an identity for a draft an older client saved.
// Owns: both ui.state views of one test company. Never: real devices or storage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ResultOf } from '../../../src/shared/api/methods.ts';
import { peopleRig } from '../people/rig.ts';

test('ui.state can return a complete bound view without changing what the legacy caller sees', async (t) => {
  const { chats, owner, cleanup } = peopleRig();
  t.after(cleanup);
  const legacy = chats.create({ agentIds: ['ag_manager'], createdBy: 'human' }).id;
  const id = chats.create({ agentIds: ['ag_research'], createdBy: 'human' }).id;
  const chatRef = chats.summary(id).chatRef;
  assert.ok(chatRef);
  const attachment = { fileId: 'a'.repeat(64), name: 'one.txt', mime: 'text/plain', size: 3 };
  await owner.call('ui.saveDraft', { conversationId: legacy, text: 'number only', attachments: [attachment] });
  await owner.call('ui.saveDraft', { conversationId: id, chatRef, text: 'bound' });
  const bound = () => owner.call<ResultOf<'ui.state'>>('ui.state', { boundDrafts: true });
  const first = await bound();
  assert.deepEqual(first.drafts, { [id]: 'bound' });
  assert.deepEqual(first.draftRefs, { [id]: chatRef });
  assert.equal(first.draftFiles, undefined);
  await owner.call('ui.saveDraft', { conversationId: id, chatRef, text: '' });
  const empty = await bound();
  assert.deepEqual(empty.drafts, {});
  assert.deepEqual(empty.draftRefs, {});
  const old = await owner.call<ResultOf<'ui.state'>>('ui.state');
  assert.deepEqual(old.drafts, { [legacy]: 'number only' });
  assert.deepEqual(old.draftFiles, { [legacy]: [attachment] });
  assert.deepEqual(old.draftRefs, {});
});
