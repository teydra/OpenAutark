// Piece C: what the agent reads of a part that stays with a task or chat: the part itself in its section, the main part in
// "My parts" (always by name, also from an old or a big group), in "My chats" and in its quest's thread. A part without a
// stay reads how it comes back and that it can take a place itself; it is read as before.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatOverview } from '../../../src/runtime/context/chat-overview.ts';
import { AVA, stayWorld } from './stay-world.ts';

test('"My chats" says who stays in a chat in place of its new lines, and only there', () => {
  const w = stayWorld();
  const group = w.s.chats.create({ agentIds: [AVA], createdBy: 'human', title: 'Launch' }).id;
  const other = w.s.chats.create({ agentIds: [AVA], createdBy: 'human', title: 'Office' }).id;
  w.s.chats.send({ conversationId: group, authorId: 'human', authorKind: 'human', body: 'Is it out?' });
  w.s.chats.send({ conversationId: other, authorId: 'human', authorKind: 'human', body: 'Who has the key?' });
  const id = w.row(w.split([{ title: 'Launch care', brief: 'Answer there.' }])).id;
  w.splits.stayWith(id, { conversationId: group });
  const lines = chatOverview(w.s, AVA).split('\n');
  const of = (chat: string) => lines.find((line) => line.includes(chat))!;
  assert.match(of(group), / · part “Launch care” stays here$/);
  assert.doesNotMatch(of(group), /new/);
  assert.match(of(other), /1 new · newest/);
});
