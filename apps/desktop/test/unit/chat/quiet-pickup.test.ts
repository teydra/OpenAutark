// Tests for the quiet pickup (src/runtime/chat/quiet-pickup.ts, B-050 K4): which quiet lines an agent
// picks up when it is done – a person's (the owner, a colleague, a bridged contact) above its cursor
// and younger than 14 days; never an agent's, a live-call line, a seen one or one
// of a chat it left – as one 'review' wake per chat under `quiet:<chat>` with the note, at most three
// chats per call (newest first), never twice for the same lines (a failed review turn keeps its cursor);
// in a group only by the agents a normal line would address (lead, reply mode 'all', the replied agent),
// never for a line that @mentions anyone. Round 3: a delayed pickup (an agent with nothing to do) merges a burst
// into one wake, the idle moment makes a waiting one due now, lines read meanwhile withdraw it; which arriving
// lines count (quietPickupLine). 13.11.2026: an agent's quiet line is nobody's to
// pick up (it is for the record).
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { MAX_QUIET_CHATS, QUIET_DELAY_MS, QUIET_NOTE, QUIET_WINDOW_MS, pickUpQuiet, quietPickupLine, quietWakeKey } from '../../../src/runtime/chat/quiet-pickup.ts';
import { agent, harness } from './harness.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_mara', 'Mara'));
  const chat = (agentIds = ['ag_tom']) => h.chats.create({ agentIds, createdBy: HUMAN_ID });
  const quiet = (conversationId: string, body: string, extra: Record<string, unknown> = {}) =>
    h.chats.send({ conversationId, authorId: HUMAN_ID, body, silent: true, ...extra });
  const pickUp = (agentId = 'ag_tom', delayMs = 0) => pickUpQuiet(h.services, agentId, delayMs);
  const marks = () => h.db.get<{ value: string }>(`SELECT value FROM kv WHERE ns = 'chat.quiet' AND key = 'ag_tom'`)?.value;
  return { ...h, chat, quiet, pickUp, marks };
}

test("a person's quiet line: one review wake for that chat when the agent is done, never twice for the same lines", () => {
  const h = setup();
  const a = h.chat();
  h.quiet(a.id, 'The client prefers blue');
  assert.deepEqual(h.wakeRows(), [], 'delivery wakes nobody');
  assert.deepEqual(h.pickUp(), [a.id]);
  assert.deepEqual(h.wakeRows().map((row) => [row.agent_id, row.reason, row.conversation_id, row.task_id, row.note]), [['ag_tom', 'review', a.id, null, QUIET_NOTE]]);
  assert.equal(h.wakes.cancelKey('ag_tom', quietWakeKey(a.id)), true, 'keyed quiet:<chat>');
  // The review turn failed: the cursor stays where it was.
  assert.deepEqual(h.pickUp(), [], 'not again for the same lines');
  h.clock.advance(1000);
  h.quiet(a.id, 'and the logo bigger');
  assert.deepEqual(h.pickUp(), [a.id], 'a newer quiet line is picked up');
  // The agent read everything (its turn ended well): the mark is dropped.
  h.db.run(`UPDATE members SET read_seq = 100 WHERE conversation_id = ? AND member_id = 'ag_tom'`, [a.id]);
  assert.deepEqual(h.pickUp(), []);
  assert.equal(h.marks(), undefined);
});

test('only quiet lines of people the agent has not seen: never an agent, a live-call line, an old line or a chat it left', () => {
  const h = setup();
  const group = h.chat(['ag_tom', 'ag_mara']);
  h.chats.send({ conversationId: group.id, authorId: 'ag_mara', body: 'Checked the cut', silent: true });
  h.quiet(group.id, 'Heard in the call', { meta: { call: { id: 'call_1', participant: 'device:pc', name: 'PC' } } });
  h.chats.send({ conversationId: group.id, authorId: HUMAN_ID, body: 'A normal line wakes by delivery' });
  assert.deepEqual(h.pickUp(), [], 'nothing to pick up');

  const seen = h.chat();
  const line = h.quiet(seen.id, 'Already read');
  h.db.run(`UPDATE members SET read_seq = ? WHERE conversation_id = ? AND member_id = 'ag_tom'`, [line.seq, seen.id]);
  const left = h.chat();
  h.quiet(left.id, 'Too late');
  h.db.run(`UPDATE members SET left_at = 1 WHERE conversation_id = ? AND member_id = 'ag_tom'`, [left.id]);
  assert.deepEqual(h.pickUp(), []);

  const old = h.chat();
  h.quiet(old.id, 'Long ago');
  h.clock.advance(QUIET_WINDOW_MS + 1);
  assert.deepEqual(h.pickUp(), [], 'older than the window');

  const lisa = 'per_lisa0000000';
  h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lisa Berg', 'active', 0, 0)`, [lisa]);
  const withLisa = h.chats.create({ agentIds: ['ag_tom'], people: [lisa], createdBy: HUMAN_ID });
  h.chats.send({ conversationId: withLisa.id, authorId: lisa, authorKind: 'human', body: 'FYI the budget moved', silent: true });
  h.clock.advance(1000);
  const bridged = h.chat();
  h.chats.send({ conversationId: bridged.id, authorId: 'ext:tg:42:Ana (Telegram)', authorKind: 'external', body: 'No rush', silent: true });
  assert.deepEqual(h.pickUp(), [bridged.id, withLisa.id], 'a colleague and an outside contact are people');
});

test('in a group only the agents a normal line would address pick it up: never for a line that mentions anyone, a reply only by its agent', () => {
  const h = setup();
  h.org.add(agent('ag_lin', 'Lin'));
  const lisa = 'per_lisa0000000';
  h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lisa Berg', 'active', 0, 0)`, [lisa]);
  const group = h.chats.create({ agentIds: ['ag_tom', 'ag_mara', 'ag_lin'], people: [lisa], createdBy: HUMAN_ID, lead: 'ag_tom' });
  h.chats.update(group.id, { settings: { replyModes: { ag_mara: 'mentions', ag_lin: 'all' } } }, HUMAN_ID);
  const all = () => ['ag_tom', 'ag_mara', 'ag_lin'].map((id) => h.pickUp(id).length);
  const read = () => h.db.run(`UPDATE members SET read_seq = (SELECT last_seq FROM conversations WHERE id = ?) WHERE conversation_id = ?`, [group.id, group.id]);
  h.quiet(group.id, 'For later: the client prefers blue');
  assert.deepEqual(all(), [1, 0, 1], "the lead and the 'all' agent; never a 'mentions' one");
  read();
  h.db.run('DELETE FROM wakes');
  h.quiet(group.id, '@Mara fyi for later');
  assert.deepEqual(h.wakeRows().map((row) => [row.agent_id, row.reason]), [['ag_mara', 'message']], 'the mentioned agent was woken at once');
  assert.deepEqual(all(), [0, 0, 0], 'so nobody picks it up – and nobody else for a line addressed to Mara');
  h.chats.send({ conversationId: group.id, authorId: lisa, authorKind: 'human', body: 'Note for you', mentions: [HUMAN_ID], silent: true });
  assert.deepEqual(all(), [0, 0, 0], "a colleague's line to the owner is not the agents' (K3)");
  read();
  const ask = h.chats.send({ conversationId: group.id, authorId: 'ag_mara', body: 'Which color?' });
  read();
  h.chats.send({ conversationId: group.id, authorId: HUMAN_ID, kind: 'answer', body: 'Blue', silent: true, replyTo: ask.id });
  assert.deepEqual(all(), [0, 1, 0], 'a reply to Mara\'s line is hers, whatever her reply mode');
});

test('a busy room does not cancel a waiting pickup: hundreds of quiet lines for another agent', () => {
  const h = setup();
  const group = h.chat(['ag_tom', 'ag_mara']);
  h.quiet(group.id, 'Review later');
  assert.deepEqual(h.pickUp('ag_tom', QUIET_DELAY_MS), [group.id]);
  h.clock.advance(1000);
  for (let i = 0; i < 500; i++) h.quiet(group.id, `@Mara only ${i}`);
  h.pickUp();
  assert.equal(h.wakes.hasKey('ag_tom', quietWakeKey(group.id)), true, 'Tom has not read his line: the pickup stays');
});
