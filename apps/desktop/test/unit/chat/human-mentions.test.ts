// Review #35 – an agent's @mention of the person reaches them under every name agents use for
// them: the profile name (what agents see in their context), "CEO", "Human" and "You". A quiet
// background turn that mentions the person is posted loud and notifies them as important; an
// agent named like the person loses the tie; agent-only rooms and the person's own messages
// never mention the person. Titles and status lines still say "You" (nameOf unchanged).
// Owns: these assertions only. Never: real engines, accounts or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { findMentions } from '../../../src/shared/text/chat-names.ts';
import { humanAliases, mentionCandidates } from '../../../src/runtime/chat/mentions.ts';
import { chatTitleFor } from '../../../src/runtime/chat/titles.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { agent, harness } from './harness.ts';
const profile = (name?: string) => ({ get: () => ({ profile: { name, timezone: 'UTC' } }) }) as unknown as RuntimeServices['settings'];

test('a quiet agent message that mentions the person by profile name is loud, mentions them and notifies them as a reply', () => {
  const h = harness();
  Object.assign(h.services, { settings: profile('Gerd') });
  const tom = h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: [tom.id], createdBy: HUMAN_ID });
  const done = h.chats.postAgentMessage(chat.id, tom.id, 'run_1', { body: '@Gerd the upload needs your login code', state: 'final', silent: true });
  assert.deepEqual(done.mentions, [HUMAN_ID]);
  assert.equal(done.silent, false);
  assert.equal(h.notified.at(-1)?.kind, 'reply', 'KI-Runde 17.11.2026: the @mention by an agent addresses the person and does not ring them');
  assert.equal(h.chats.summary(chat.id).unread, 1);
});

test('an @ inside an e-mail address names nobody; an @ after a space, a bracket or at the start does', () => {
  const candidates = [...['Gerd', 'CEO', 'Human', 'You'].map((name) => ({ id: HUMAN_ID, name })), { id: 'ag_ben', name: 'Ben' }];
  for (const body of ['Report sent to info@karl-weber.de.', 'Mailed office@ceo.com', 'Replied to anna@ben.org', 'x.y_z+1@Ben.de']) {
    assert.deepEqual(findMentions(body, candidates), [], body);
  }
  assert.deepEqual(findMentions('@Ben, fertig', candidates), ['ag_ben']);
  assert.deepEqual(findMentions('Quiet note for @Ben', candidates), ['ag_ben']);
  assert.deepEqual(findMentions('(@Gerd) gerd@example.com', candidates), [HUMAN_ID]);
});
