// Round 48 (research 2026-12-16): B – the waiting check sees a request wherever it stands above the read cursor, also behind
// a full page of other lines. H – a deleted question takes its five-minute nudge with it; another open one keeps its own.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { awaitedLine, personWaits } from '../../../src/runtime/agents/awaited-line.ts';
import { NUDGE_MS, nudgeNote } from '../../../src/runtime/chat/group-wake.ts';
import { agent, harness } from './harness.ts';

function team() {
  const h = harness();
  for (const [id, name] of [['ag_tom', 'Tom'], ['ag_mara', 'Mara']]) h.org.add(agent(id, name));
  const chat = h.chats.create({ agentIds: ['ag_tom', 'ag_mara'], createdBy: HUMAN_ID, lead: 'ag_tom' });
  const post = (body: string, authorId = HUMAN_ID) =>
    h.chats.send({ conversationId: chat.id, authorId, authorKind: authorId.startsWith('ag_') ? 'agent' : 'human', body });
  const notes = (count: number) => { for (let i = 0; i < count; i++) h.chats.status(chat.id, { type: 'note', text: `Progress ${i}` }); };
  const nudges = () => h.wakeRows().filter((row) => row.reason === 'review').map((row) => ({ note: row.note, due: row.due_at }));
  return { ...h, chat, post, notes, nudges };
}

test('an older request under pages of newer lines is found; the read cursor and the upper bound still hold', () => {
  const t = team();
  const asked = t.post('@Tom please stop');
  t.notes(450);
  const found = (after: number, upTo?: number) => awaitedLine(t.services, 'ag_tom', t.chat.id, after, upTo)?.id;
  assert.equal(found(0), asked.id);
  assert.equal(found(asked.seq), undefined);
  assert.equal(found(0, asked.seq), asked.id);
  assert.equal(found(0, asked.seq - 1), undefined);
});

test('deleting the only open question withdraws its nudge', () => {
  const t = team();
  const asked = t.post('Please send it');
  assert.equal(t.nudges().length, 1);
  t.chats.removeMessage(asked.id, HUMAN_ID);
  assert.deepEqual(t.nudges(), []);
});
