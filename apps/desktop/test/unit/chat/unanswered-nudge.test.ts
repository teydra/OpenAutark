// A group line that names no one (06.12.2026, owner: "sie müssen auch nicht direkt alle antworten … dass sie
// Selbstinitiative greifen, wenn niemand es tut"): it is nobody's own – the agents it wakes get no addressed mark, so its
// writer awaits none of them (agents/awaited-line.ts) – and a person's such line nudges the chat's
// lead once after five minutes, unless an agent wrote in that chat first (chat/delivery-route.ts nudgeLater).
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { groupWakes, notesOf } from '../../../src/runtime/agents/dispatch-groups.ts';
import { awaitedLine } from '../../../src/runtime/agents/awaited-line.ts';
import { addressedSeqs } from '../../../src/runtime/chat/addressed.ts';
import { GROUP_NOTE, NUDGE_MS, nudgeNote } from '../../../src/runtime/chat/group-wake.ts';
import { agent, harness } from './harness.ts';

function team() {
  const h = harness();
  for (const [id, name] of [['ag_tom', 'Tom'], ['ag_mara', 'Mara'], ['ag_lin', 'Lin']]) h.org.add(agent(id, name));
  const chat = h.chats.create({ agentIds: ['ag_tom', 'ag_mara', 'ag_lin'], createdBy: HUMAN_ID, lead: 'ag_mara' });
  const post = (authorId: string, body: string, extra: Record<string, unknown> = {}) =>
    h.chats.send({ conversationId: chat.id, authorId, authorKind: authorId.startsWith('ag_') ? 'agent' : 'human', body, ...extra });
  const nudges = () => h.wakeRows().filter((row) => row.reason === 'review');
  return { ...h, chat, post, nudges };
}

test('a group line that names no one is nobody\'s own; an @mention, a 1:1 and a one-agent chat stay addressed', () => {
  const t = team();
  const open = t.post(HUMAN_ID, 'Is anyone using my phone?');
  assert.ok(t.dueRows().every((row) => row.note === GROUP_NOTE), 'the three tops are woken with the group note');
  for (const id of ['ag_tom', 'ag_mara', 'ag_lin']) assert.equal(addressedSeqs(t.services, id, t.chat.id).has(open.seq), false, id);
  const named = t.post(HUMAN_ID, '@Tom is that your helper?');
  assert.ok(addressedSeqs(t.services, 'ag_tom', t.chat.id).has(named.seq), 'an @mention is its own');
  const direct = t.chats.create({ agentIds: ['ag_lin'], createdBy: HUMAN_ID });
  const mine = t.chats.send({ conversationId: direct.id, authorId: HUMAN_ID, authorKind: 'human', body: 'Is it you?' });
  assert.ok(addressedSeqs(t.services, 'ag_lin', direct.id).has(mine.seq), 'a 1:1 line is its agent\'s own');
});

test('a person\'s un-addressed group line nudges the lead once, five minutes later; a second line merges into it', () => {
  const t = team();
  const first = t.post(HUMAN_ID, 'Is anyone using my phone?');
  assert.deepEqual(t.nudges().map((row) => ({ ...row })), [{ agent_id: 'ag_mara', reason: 'review', conversation_id: t.chat.id, task_id: null, note: nudgeNote(first.seq), due_at: t.clock.now() + NUDGE_MS }]);
  t.clock.advance(60_000);
  t.post(HUMAN_ID, 'Hello?');
  const rows = t.nudges();
  assert.equal(rows.length, 1, 'one nudge per chat');
  assert.equal(rows[0].due_at, t.clock.now() - 60_000 + NUDGE_MS, 'the earlier due time stays');
});

test('any agent line in the chat withdraws the nudge; an agent\'s own un-addressed line and an @mention set none', () => {
  const t = team();
  t.post(HUMAN_ID, 'Is anyone using my phone?');
  assert.equal(t.nudges().length, 1);
  t.post('ag_tom', 'Yes, my helper – it is done now.');
  assert.deepEqual(t.nudges(), [], 'Tom answered: the lead is not nudged');
  t.db.run('DELETE FROM wakes');
  t.post('ag_lin', 'Draft is done.');
  t.post(HUMAN_ID, '@Lin thanks, looks good');
  assert.deepEqual(t.nudges(), [], 'an agent\'s line and a person\'s @mention are no unclaimed question');
});

test('the lead not among the agents: the first agent of the chat is nudged', () => {
  const h = harness();
  for (const [id, name] of [['ag_tom', 'Tom'], ['ag_mara', 'Mara']]) h.org.add(agent(id, name));
  const chat = h.chats.create({ agentIds: ['ag_tom', 'ag_mara'], createdBy: HUMAN_ID });
  h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, authorKind: 'human', body: 'Anyone?' });
  const lead = h.chats.lead(chat.id);
  const rows = h.wakeRows().filter((row) => row.reason === 'review');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].agent_id, lead && ['ag_tom', 'ag_mara'].includes(lead) ? lead : 'ag_tom');
});

test('a named follow-up joins the group wake: its one note speaks only of lines that name no one', () => {
  const t = team();
  t.post(HUMAN_ID, 'Anyone?');
  const named = t.post(HUMAN_ID, '@Tom this is for you');
  const groups = groupWakes(t.wakes.list('ag_tom').filter((wake) => wake.reason === 'message'));
  assert.equal(groups.length, 1, 'one wake, one turn');
  assert.equal(awaitedLine(t.services, 'ag_tom', t.chat.id, 0)?.id, named.id, 'the named line is Tom\'s own: its writer waits on him');
  assert.deepEqual(notesOf(groups[0]!).map((note) => note.text), [GROUP_NOTE]);
  assert.doesNotMatch(GROUP_NOTE, /newest line|closing words/, 'no claim about the newest line or the whole turn (CEO 19.12.2026: nothing posts closing words)');
});

test('a quiet answer of one of us withdraws the nudge too and wakes no one; a status or streaming line does not', () => {
  const t = team();
  const question = t.post(HUMAN_ID, 'Who has the report?');
  t.chats.status(t.chat.id, { type: 'note', text: 'Progress' });
  t.delivery.onMessage({ ...question, authorKind: 'agent', authorId: 'ag_tom', state: 'streaming' });
  assert.equal(t.nudges().length, 1, 'no one has answered yet');
  const woken = t.dueRows();
  t.post('ag_tom', 'I do', { silent: true });
  assert.deepEqual(t.nudges(), [], 'the lead is not asked about an answered question');
  assert.deepEqual(t.dueRows(), woken, 'a quiet line wakes no one');
});
