// Who owes the answer (round 48 A and C): a line edited so that it names someone else is no longer the first agent's
// (agents/awaited-line.ts), and a recording's transcript wakes whom it names (media/dictation.ts), not whom an empty body did.
// Owns: these assertions only. Never: real speech to text or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { awaitedLine, personWaits } from '../../../src/runtime/agents/awaited-line.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { Dictation } from '../../../src/runtime/media/dictation.ts';
import { agent, harness, tick } from './harness.ts';

const TOM = 'ag_tom';
const MARA = 'ag_mara';

function team(options: { reports?: boolean; heard?: () => string } = {}) {
  const h = harness();
  h.org.add(agent(TOM, 'Tom'));
  h.org.add(agent(MARA, 'Mara', options.reports ? { managerId: TOM } : {}));
  const services = h.services as RuntimeServices & Record<string, unknown>;
  services.files = { path: () => process.execPath } as unknown as RuntimeServices['files']; // a file that exists: the bytes are here
  services.stt = { state: () => 'ready', hearFile: async () => ({ text: options.heard?.() ?? '' }) } as unknown as RuntimeServices['stt'];
  if (options.heard) new Dictation({ services: () => h.services });
  const chat = h.chats.create({ agentIds: [TOM, MARA], createdBy: HUMAN_ID, lead: TOM, title: 'Planning' });
  const post = (body: string, extra: { authorId?: string; replyTo?: string } = {}) => h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body, ...extra });
  const voice = (extra: { replyTo?: string } = {}) => h.chats.send({
    conversationId: chat.id, authorId: HUMAN_ID, body: '', attachments: [{ fileId: 'f'.repeat(64), name: 'voice.webm', mime: 'audio/webm', size: 1200 }], ...extra,
  });
  const owed = (agentId: string) => awaitedLine(h.services, agentId, chat.id, 0)?.body;
  const due = () => h.dueRows().map((row) => row.agent_id).sort();
  return { ...h, chat, post, voice, owed, due };
}

test('A: a line edited to name someone else is no longer owed by the agent it first reached', () => {
  const h = team();
  const line = h.post('@Tom please chek');
  h.chats.edit(line.id, '@Tom please check', HUMAN_ID);
  assert.equal(h.owed(TOM), '@Tom please check', 'a spelling fix keeps the owner');
  const wakes = h.wakeRows().length;
  h.chats.edit(line.id, '@Mara instead', HUMAN_ID);
  assert.equal(h.owed(TOM), undefined, 'Tom no longer owes it');
  assert.equal(personWaits(h.services, TOM, { reason: 'message' }, h.chat.id), false);
  assert.equal(h.owed(MARA), undefined, 'an edit wakes nobody and gives nobody the right to answer');
  assert.equal(h.wakeRows().length, wakes);
  h.chats.edit(line.id, '@Tom after all', HUMAN_ID);
  assert.equal(h.owed(TOM), '@Tom after all', 'named again: owed again');
  h.chats.edit(line.id, 'please check', HUMAN_ID);
  assert.equal(h.owed(TOM), 'please check', 'only the name left out: nobody else was asked');
});

test('C: a recording wakes the colleague its transcript names, not the manager', async () => {
  const h = team({ reports: true, heard: () => '@Mara check build' });
  const line = h.voice();
  assert.deepEqual(h.due(), [], 'held for its transcript');
  await tick();
  assert.deepEqual(h.chats.message(line.id)!.mentions, [MARA]);
  assert.deepEqual(h.due(), [MARA]);
  assert.equal(h.wakeRows().filter((row) => row.reason === 'review').length, 0, 'a named line needs no nudge');
});
