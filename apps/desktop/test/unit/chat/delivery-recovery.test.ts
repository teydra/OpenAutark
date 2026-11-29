// Tests for delivery crash safety (C3, F-44): WakeQueue.cancelKey (src/runtime/wakes/queue.ts) and the startup sweep that delivers unanswered human/external messages once more
// (src/runtime/chat/delivery-recovery.ts) – but not a message whose turn the person stopped.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { RECOVER_WINDOW_MS } from '../../../src/runtime/chat/delivery-recovery.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { agent, harness } from './harness.ts';

const T0 = Date.UTC(2026, 9, 17, 9, 0, 0);

test('cancelKey withdraws only the unclaimed row under its key and reports a change', () => {
  const h = harness();
  const changes: string[] = [];
  h.wakes.onChange((change) => changes.push(change.agentId));
  h.wakes.wake({ agentId: 'ag_tom', reason: 'message', conversationId: 'ch_1', coalesceKey: 'pick:ch_1', dueAt: T0 + 5000 });
  h.wakes.wake({ agentId: 'ag_tom', reason: 'message', conversationId: 'ch_1', coalesceKey: 'chat:ch_1' });
  h.wakes.wake({ agentId: 'ag_mara', reason: 'message', conversationId: 'ch_1', coalesceKey: 'pick:ch_1' });
  changes.length = 0;
  assert.equal(h.wakes.cancelKey('ag_tom', 'pick:ch_1'), true);
  assert.deepEqual(changes, ['ag_tom']);
  assert.deepEqual(h.wakeRows().map((row) => [row.agent_id, row.due_at]), [['ag_mara', T0], ['ag_tom', T0]]);
  assert.equal(h.wakes.cancelKey('ag_tom', 'pick:ch_1'), false, 'nothing left under that key');
  h.wakes.claim('ag_mara');
  assert.equal(h.wakes.cancelKey('ag_mara', 'pick:ch_1'), false, 'a claimed wake keeps running');
  assert.equal(h.wakes.list('ag_mara').length, 1);
});

test('sweep: a human message whose wake was lost gets exactly one new wake, without a second notification', () => {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Please send the report' });
  h.db.run('DELETE FROM wakes'); // the crash took the wake
  assert.equal(h.delivery.recover(), 1);
  assert.deepEqual(h.wakeRows().map((row) => [row.agent_id, row.conversation_id, row.reason]), [['ag_tom', chat.id, 'message']]);
  assert.equal(h.delivery.recover(), 0, 'a second sweep adds nothing');
  assert.equal(h.wakeRows().length, 1);

  const external = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  h.chats.send({ conversationId: external.id, authorId: 'ext:tg:42:Ana (Telegram)', authorKind: 'external', body: 'Hello?' });
  const notified = h.notified.length;
  h.db.run('DELETE FROM wakes');
  assert.equal(h.delivery.recover(), 2, 'both chats lost their wake');
  assert.equal(h.notified.length, notified, 'the person is not notified again');
});

test('sweep: nothing for chats an agent has seen or answered, that still have a wake or are too old; an archived chat counts (C2)', () => {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = () => h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  const say = (id: string, body: string) => h.chats.send({ conversationId: id, authorId: HUMAN_ID, body });

  const seen = chat();
  h.chats.markRead(seen.id, 'ag_tom', say(seen.id, 'seen').seq); // the agent's cursor passed it
  const answered = chat();
  say(answered.id, 'question');
  h.chats.send({ conversationId: answered.id, authorId: 'ag_tom', body: 'answer' });
  const archived = chat();
  say(archived.id, 'archived');
  h.chats.archive(archived.id);
  const quiet = chat();
  say(quiet.id, 'real');
  h.chats.send({ conversationId: quiet.id, authorId: 'ag_tom', body: 'thinking', silent: true });
  h.db.run('DELETE FROM wakes');
  const waiting = chat();
  say(waiting.id, 'has a wake');
  assert.equal(h.delivery.recover(), 2, 'the archived chat and the one whose newest visible message (under a silent line) is the person\'s');
  assert.deepEqual(h.wakeRows().map((row) => row.conversation_id).sort(), [archived.id, quiet.id, waiting.id].sort());

  h.db.run('DELETE FROM wakes');
  h.clock.advance(RECOVER_WINDOW_MS + 1);
  assert.equal(h.delivery.recover(), 0, 'older messages are not delivered again');
});

test('sweep: an un-addressed group message wakes the top agents again', () => {
  const h = harness();
  for (const [id, name] of [['ag_tom', 'Tom'], ['ag_mara', 'Mara']]) h.org.add(agent(id, name));
  h.org.agents.get('ag_mara')!.managerId = 'ag_tom';
  const chat = h.chats.create({ agentIds: ['ag_tom', 'ag_mara'], createdBy: HUMAN_ID, lead: 'ag_tom' });
  h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Who can help?' });
  h.db.run('DELETE FROM wakes'); // the crash took the wake
  assert.equal(h.delivery.recover(), 1);
  assert.deepEqual(h.wakeRows().map((row) => [row.agent_id, row.due_at]), [['ag_tom', T0]]);
});

test('sweep: a turn the person stopped before any text counts as answered; a later message does not', () => {
  const h = harness();
  const runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  h.services.runs = runs;
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  const say = (body: string) => h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body });
  say('Please send the report');
  const other = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  h.chats.send({ conversationId: other.id, authorId: HUMAN_ID, body: 'Lost one' });
  h.db.run('DELETE FROM wakes WHERE conversation_id = ?', [other.id]); // the crash took this wake

  // The turn starts, the person presses Stop before any text: the
  // cursor stays, the run ends 'interrupted' and its wake is done (agents/turn-finish.ts, dispatcher).
  h.clock.advance(1000);
  const claimed = h.wakes.claim('ag_tom');
  assert.equal(claimed.length, 1);
  runs.start({ id: 'run_stopped', agentId: 'ag_tom', conversationId: chat.id, trigger: 'message' });
  runs.finish('run_stopped', { status: 'interrupted', endedAt: h.clock.now() });
  h.wakes.done(claimed.map((wake) => wake.id));
  assert.equal(h.wakeRows().length, 0);

  assert.equal(h.delivery.recover(), 1, 'only the other chat, whose message no turn took up');
  assert.deepEqual(h.wakeRows().map((row) => row.conversation_id), [other.id]);

  // A message after the stopped turn is new again: the run started before it.
  h.db.run('DELETE FROM wakes');
  h.clock.advance(1000);
  say('Are you there?');
  h.db.run('DELETE FROM wakes');
  assert.equal(h.delivery.recover(), 2);
  assert.deepEqual(h.wakeRows().map((row) => row.conversation_id).sort(), [chat.id, other.id].sort());
});
