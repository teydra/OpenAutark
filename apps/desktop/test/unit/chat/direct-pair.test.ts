// B-050 K1 regressions: a pair never gets a second default 1:1 – not after the first-run chat named after
// its agent (adopted), not after archiving it, and a member leaving ends the mark (it never moves to another pair).
// B-078 D7: a 1:1 stays two – work given there (a task owner) joins nothing, every add is refused with the
// first-person text, the owner's line in two agents' 1:1 posts without joining it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from './harness.ts';
import { findDirect, findOrCreateDirect, isDirect } from '../../../src/runtime/chat/direct.ts';
import { DIRECT_STAYS_TWO, DIRECT_STAYS_TWO_PERSON } from '../../../src/runtime/chat/members-change.ts';
import { chatTitleFor } from '../../../src/runtime/chat/titles.ts';
import { managerFirstChat } from '../../../src/shared/text/manager-chat.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_ada', 'Ada', { mode: 'manager' }));
  h.org.add(agent('ag_tom', 'Tom', { managerId: 'ag_ada' }));
  h.org.add(agent('ag_lea', 'Lea', { managerId: 'ag_ada' }));
  Object.assign(h.services, { settings: { get: () => ({ profile: { name: 'Mara' } }) } as unknown as RuntimeServices['settings'] });
  return h;
}

/** Marked chats whose pair is `a` and `b` (archived too). */
const defaults = (h: ReturnType<typeof harness>, a: string, b: string) => h.chats.list({ includeHidden: true })
  .filter((chat) => chat.settings.direct === true && [a, b].every((id) => chat.members.some((member) => member.memberId === id && !member.leftAt)))
  .filter((chat) => !chat.settings.directPair || chat.settings.directPair.includes(a) && chat.settings.directPair.includes(b));
const memberIds = (h: ReturnType<typeof harness>, id: string) => h.chats.members(id).map((member) => member.memberId).sort();

test('D7: work given in the default 1:1 joins nobody; an add is refused; it stays the pair\'s one default', () => {
  const h = setup();
  const d = findOrCreateDirect(h.services, 'human', 'ag_ada', { createdBy: 'human' });
  h.chats.send({ conversationId: d, body: 'Ada, please get the site redone', authorId: 'human', authorKind: 'human' });
  h.tasks.create({ conversationId: d, title: 'Redo the site', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'ag_ada' }); // tasks/owners.ts joinChat
  assert.deepEqual(memberIds(h, d), ['ag_ada', 'human'], 'Tom did not join the 1:1');
  assert.throws(() => h.chats.setMembers(d, { add: ['ag_lea'] }, 'ag_ada'), (error: Error & { code?: string }) => error.code === 'conflict' && error.message === DIRECT_STAYS_TWO);
  assert.throws(() => h.chats.setMembers(d, { add: ['ag_lea'] }, 'human'), (error: Error) => error.message === DIRECT_STAYS_TWO_PERSON, 'the person reads the window’s words, not an agent’s tool hint');
  assert.deepEqual(memberIds(h, d), ['ag_ada', 'human'], 'nothing changed');
  assert.equal(isDirect(h.chats.get(d)!), true);
  assert.equal(findOrCreateDirect(h.services, 'human', 'ag_ada', { createdBy: 'human' }), d, '"Message" on Ada opens the chat with her history');
  assert.equal(managerFirstChat(h.chats.list(), 'ag_ada')?.id, d, 'the manager reports there');
  assert.equal(defaults(h, 'human', 'ag_ada').length, 1);
  // a bridged outside contact is the chat's channel, not a third partner: it still joins
  h.chats.setMembers(d, { add: ['ext:tg:42:Sam'] }, 'system');
  assert.equal(isDirect(h.chats.get(d)!), true);
});

test('a member leaving ends the mark: it never passes to another pair, and then the chat takes members again', () => {
  const h = setup();
  const d = findOrCreateDirect(h.services, 'human', 'ag_tom', { createdBy: 'human' });
  const leas = findOrCreateDirect(h.services, 'human', 'ag_lea', { createdBy: 'human' });
  assert.throws(() => h.chats.setMembers(d, { add: ['ag_lea'], remove: ['ag_tom'] }, 'human'), /A 1:1 stays two. For more people, start a group with them./, 'a swap is an add: refused');
  h.chats.setMembers(d, { remove: ['ag_tom'] }, 'human');
  assert.equal(isDirect(h.chats.get(d)!), false);
  h.chats.setMembers(d, { add: ['ag_lea'] }, 'human');
  assert.deepEqual(defaults(h, 'human', 'ag_lea').map((chat) => chat.id), [leas], 'Lea keeps one default 1:1');
  const toms = findOrCreateDirect(h.services, 'human', 'ag_tom', { createdBy: 'human' });
  assert.notEqual(toms, d);
  assert.deepEqual(memberIds(h, toms), ['ag_tom', 'human']);
});
