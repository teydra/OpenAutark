// Gap b2 G3 (chat/publish-message.ts forColleaguesOnly): in a chat with the person, an agent's line that @mentions only
// colleagues is quiet for the person – history only, still addressed to whom it names; a line to everyone, one naming
// the person and a push line stay as they were.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { forColleaguesOnly, isGroupChat } from '../../../src/runtime/chat/publish-message.ts';
import { agent, harness } from './harness.ts';

function office() {
  const h = harness();
  h.services.settings = { get: () => ({ profile: { name: 'Alex', timezone: 'UTC' } }) } as never;
  for (const [id, name] of [['ag_lukas', 'Lukas'], ['ag_konrad', 'Konrad']]) h.org.add(agent(id, name));
  const group = h.chats.create({ title: 'Leadership', agentIds: ['ag_lukas', 'ag_konrad'], createdBy: HUMAN_ID, lead: 'ag_lukas' });
  const say = (body: string, extra: Record<string, unknown> = {}) =>
    h.chats.send({ conversationId: group.id, authorId: 'ag_lukas', authorKind: 'agent', body, ...extra });
  return { ...h, group, say };
}

test('a line naming only colleagues is quiet for the person and still names them', () => {
  const o = office();
  const toKonrad = o.say('@Konrad please take the build check.');
  assert.equal(toKonrad.silent, true);
  assert.deepEqual(toKonrad.mentions, ['ag_konrad']);
});

test('a line to everyone, one naming the person and a push line stay normal', () => {
  const o = office();
  assert.equal(o.say('The release is out.').silent, false, 'no mention: for everyone here');
  assert.equal(o.say('@Alex and @Konrad: the release is out.').silent, false, 'names the person');
  assert.equal(o.say('@Konrad the server is down.', { priority: 'important' }).silent, false, 'push stays push');
  assert.equal(forColleaguesOnly([], undefined), false);
  assert.equal(forColleaguesOnly([HUMAN_ID], 'normal'), false);
  assert.equal(forColleaguesOnly(['ag_konrad'], 'normal'), true);
});

test('review 861: not in a chat with the person alone, and not as a reply to one of their lines', () => {
  assert.equal(forColleaguesOnly(['ag_konrad'], 'normal', { group: false }), false, 'a 1:1 answer is never hidden');
  assert.equal(forColleaguesOnly(['ag_konrad'], 'normal', { group: true, repliesToPerson: true }), false, 'an address to the person');
  assert.equal(forColleaguesOnly(['ag_konrad'], 'normal', { group: true }), true);
  assert.equal(isGroupChat([{}, {}]), false);
  assert.equal(isGroupChat([{}, {}, {}]), true);
  assert.equal(isGroupChat([{}, {}, { leftAt: 5 }]), false, 'a member who left does not count');
});

test('review 861: a reply to the person\'s line stays normal; a run answer in a group is quiet too (postAgentMessage path)', () => {
  const o = office();
  const asked = o.chats.send({ conversationId: o.group.id, authorId: HUMAN_ID, body: 'Who takes the build?' });
  assert.equal(o.say('@Konrad please take it.', { replyTo: asked.id }).silent, false, 'a reply to the person is an address to them');
  const answer = o.chats.postAgentMessage(o.group.id, 'ag_lukas', 'run_1', { body: '@Konrad please take the build check.', state: 'final' });
  assert.equal(answer.silent, true, 'quiet in history, reaches Konrad');
  assert.deepEqual(answer.mentions, ['ag_konrad']);
  const normal = o.chats.postAgentMessage(o.group.id, 'ag_lukas', 'run_2', { body: 'The release is out.', state: 'final' });
  assert.equal(normal.silent, false);
});
