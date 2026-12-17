// Round 48 D and G: a person's unanswered group line has exactly one reminder, held by an agent who hears it – the
// chat's lead unless that one answers only @mentions (chat/delivery-route.ts).
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { NUDGE_MS } from '../../../src/runtime/chat/group-wake.ts';
import { setReplyMode } from '../../../src/runtime/chat/reply-modes.ts';
import { agent, harness } from './harness.ts';

function team() {
  const h = harness();
  for (const [id, name] of [['ag_tom', 'Tom'], ['ag_mara', 'Mara'], ['ag_lin', 'Lin']]) h.org.add(agent(id, name));
  const id = h.chats.create({ agentIds: ['ag_tom', 'ag_mara', 'ag_lin'], createdBy: HUMAN_ID, lead: 'ag_tom' }).id;
  const ask = (body: string) => h.chats.send({ conversationId: id, authorId: HUMAN_ID, authorKind: 'human', body });
  const reminders = () => h.wakeRows().filter((row) => row.reason === 'review').map((row) => [row.agent_id, row.due_at]);
  const mentionsOnly = (agentId: string) => setReplyMode(h.services, id, agentId, 'mentions', HUMAN_ID);
  return { ...h, id, ask, reminders, mentionsOnly };
}

test('a lead who answers only @mentions is not reminded: the next agent who hears the chat is; all opted out, nobody', () => {
  const t = team();
  t.mentionsOnly('ag_tom');
  t.ask('Who has the report?');
  assert.deepEqual(t.reminders(), [['ag_lin', t.clock.now() + NUDGE_MS]]); // first by member order
  assert.doesNotMatch(t.wakeRows().find((row) => row.reason === 'review')!.note!, /lead/, 'Lin is not told she leads');
  const quiet = team();
  for (const agentId of ['ag_tom', 'ag_mara', 'ag_lin']) quiet.mentionsOnly(agentId);
  quiet.ask('Who has the report?');
  assert.deepEqual(quiet.reminders(), []);
});

test('a new lead takes the pending reminder over, due as before; a follow-up adds no second one', () => {
  const t = team();
  t.ask('Who has the report?');
  const due = t.clock.now() + NUDGE_MS;
  t.clock.advance(60_000);
  t.chats.setMembers(t.id, { lead: 'ag_mara' }, HUMAN_ID);
  assert.deepEqual(t.reminders(), [['ag_mara', due]]);
  t.ask('Hello?');
  assert.deepEqual(t.reminders(), [['ag_mara', due]]);
});

test('the reminder of a lead who leaves the chat moves on; with no agent left it is withdrawn', () => {
  const t = team();
  t.ask('Who has the report?');
  const due = t.clock.now() + NUDGE_MS;
  t.chats.setMembers(t.id, { remove: ['ag_tom'] }, HUMAN_ID);
  const lead = t.chats.lead(t.id)!;
  assert.notEqual(lead, 'ag_tom');
  assert.deepEqual(t.reminders(), [[lead, due]]);
  t.chats.setMembers(t.id, { remove: ['ag_mara', 'ag_lin'] }, HUMAN_ID);
  assert.deepEqual(t.reminders(), []);
});

test('a lead who turns to @mentions only keeps no second reminder beside the next one', () => {
  const t = team();
  t.ask('Who has the report?');
  const due = t.clock.now() + NUDGE_MS;
  t.clock.advance(60_000);
  t.mentionsOnly('ag_tom');
  t.ask('Hello?');
  assert.deepEqual(t.reminders(), [['ag_lin', due]]);
});
