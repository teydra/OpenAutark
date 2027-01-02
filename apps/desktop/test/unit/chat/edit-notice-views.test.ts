// C6 leftovers (INT-13): the notice an edit or delete of the person leaves for agents is a row only
// agents read – it keeps the chat's place in the person's list (ConversationRepo.nextSeq quiet) and
// stays out of the person's other views: `wf read`
// (wf-cli/format.ts) and `wf watch` (wf-cli/stream.ts; with --json too, so --count counts only
// lines the person sees). The tombstone of a deleted message stays.
// Owns: these assertions only. Never: a real engine, window or runtime process.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../context/fixture.ts';
import { formatMessages } from '../../../src/runtime/wf-cli/format.ts';
import { isAgentNotice, tombstoneOf } from '../../../src/shared/model/message-changes.ts';
import { message } from '../cli/fixtures.ts';
import { fakeRuntime, launch, manager, wf } from '../cli/fake-runtime.ts';

function setup() {
  const f = fixture();
  const group = f.chats.create({ title: 'Launch', agentIds: [f.manager.id, f.vid.id], createdBy: 'human' });
  const other = f.chats.create({ title: 'Budget', agentIds: [f.manager.id], createdBy: 'human' });
  return { ...f, group, other };
}

test("an edit or delete notice keeps the chat's place in the person's list and its updatedAt", () => {
  const f = setup();
  const mine = f.chats.send({ conversationId: f.group.id, body: 'Ship on Fridy', authorId: 'human' });
  const typo = f.chats.send({ conversationId: f.group.id, body: 'typo', authorId: 'human' });
  const before = f.chats.get(f.group.id)!;
  f.clock.advance(60_000);
  f.chats.send({ conversationId: f.other.id, body: 'Numbers are in.', authorId: f.manager.id });
  const order = () => f.chats.list().map((chat) => chat.id).filter((id) => id === f.group.id || id === f.other.id);
  assert.deepEqual(order(), [f.other.id, f.group.id]);

  f.clock.advance(60_000);
  f.chats.edit(mine.id, 'Ship on Friday', 'human');
  f.clock.advance(60_000);
  f.chats.removeMessage(typo.id, 'human');
  const notices = f.chats.messages(f.group.id).filter((line) => isAgentNotice(line));
  assert.equal(notices.length, 2, 'agents still get both notices');
  const after = f.chats.get(f.group.id)!;
  assert.equal(after.lastSeq, notices[1].seq, 'each notice takes the next seq');
  assert.deepEqual([after.lastMessageAt, after.updatedAt], [before.lastMessageAt, before.updatedAt], 'neither notice moved the chat');
  assert.deepEqual(order(), [f.other.id, f.group.id], 'the chat keeps its place in the list');
  assert.equal(f.chats.summary(f.group.id).last?.body, 'Ship on Friday', 'the newest line is the edited message');
});
