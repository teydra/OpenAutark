// "Not done yet" (src/runtime/wakes/not-done.ts) through the real dispatcher, wake queue and scheduler on fake timers: the
// check-in comes at its time when nothing else woke the agent, with a note that says so; another wake that comes first runs
// a turn, and a turn that ends done without saying it again ends the heartbeat – one that says it again keeps it; the
// person's Stop ends it; it lives in the wakes table, so it outlasts a restart.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { WakeQueueImpl } from '../../../src/runtime/wakes/queue.ts';
import { CHECK_IN_MS, checkIn, notDoneNote, sayNotDone } from '../../../src/runtime/wakes/not-done.ts';
import { noteLines } from '../../../src/runtime/agents/turn-prepare.ts';
import { ORIGINS } from '../../../src/shared/model/origin.ts';
import { flush, setup } from '../dispatcher/fakes.ts';

function world() {
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.dispatcher.start();
  const say = (reason: string, after = CHECK_IN_MS) => sayNotDone(h.services.wakes, { agentId: 'ag_tom', reason, dueAt: h.clock.now() + after, conversationId: chat.id });
  return { ...h, chat, say };
}

test('the check-in comes at its time when nothing woke the agent; its note says why; a turn that does not say it again ends it', async () => {
  const h = world();
  h.say('waiting for Lea\'s numbers');
  await flush();
  assert.equal(h.executor.calls.length, 0, 'nothing before the check-in');
  assert.equal(checkIn(h.services.wakes, 'ag_tom')?.reason, 'waiting for Lea\'s numbers');
  h.clock.advance(CHECK_IN_MS);
  h.timers.fire();
  await flush();
  const turn = h.executor.last().request;
  assert.equal(turn.origin?.source, 'not-done');
  assert.equal(turn.conversationId, h.chat.id);
  assert.deepEqual(turn.notes.map((note) => note.text), ['I said I was not done: waiting for Lea\'s numbers. Nothing woke me since – I check where things stand.']);
  h.clock.advance(1_000);
  h.executor.last().finish();
  await flush();
  assert.equal(checkIn(h.services.wakes, 'ag_tom'), undefined, 'it did not say it again: the heartbeat ended');
  assert.equal(h.services.wakes.pending('ag_tom'), 0);
});

test('another wake comes first: its turn keeps the heartbeat only when it says "not done" again', async () => {
  const h = world();
  h.say('Lea works on the numbers');
  h.clock.advance(1_000);
  h.chats.send({ conversationId: h.chat.id, body: 'How far are you?', authorId: 'human' });
  await flush();
  assert.equal(h.executor.calls.length, 1, 'the line runs at once – the check-in does not wait for it');
  h.clock.advance(1_000);
  h.say('still waiting for Lea', 2 * CHECK_IN_MS); // said again in this turn
  h.executor.last().finish();
  await flush();
  assert.equal(checkIn(h.services.wakes, 'ag_tom')?.reason, 'still waiting for Lea', 'said again: it stays, moved');
  assert.equal(checkIn(h.services.wakes, 'ag_tom')?.at, h.clock.now() + 2 * CHECK_IN_MS);

  h.clock.advance(1_000);
  h.chats.send({ conversationId: h.chat.id, body: 'Thanks!', authorId: 'human' });
  await flush();
  h.executor.last().finish();
  await flush();
  assert.equal(checkIn(h.services.wakes, 'ag_tom'), undefined, 'this turn ended without it: no more check-ins');
});

test('the person\'s Stop ends the heartbeat, also one said in the stopped turn', async () => {
  const h = world();
  h.chats.send({ conversationId: h.chat.id, body: 'Start the import', authorId: 'human' });
  await flush();
  h.clock.advance(1_000);
  h.say('the import runs');
  await h.dispatcher.interrupt('ag_tom', h.chat.id);
  await flush();
  assert.equal(checkIn(h.services.wakes, 'ag_tom'), undefined);
});

test('the check-in\'s note is labelled as mine, not as a schedule', () => {
  const at = Date.UTC(2026, 10, 29, 14, 30);
  const [line] = noteLines({ reason: 'schedule', notes: [{ text: notDoneNote('Lea works on it'), at, reason: 'schedule' }], origin: ORIGINS.notDone }, 'UTC');
  assert.equal(line, '[note · Sun 29 Nov 14:30 · my check-in] I said I was not done: Lea works on it. Nothing woke me since – I check where things stand.');
});

test('the check-in lives in the wakes table: a restart finds it, and a failed turn leaves it', async () => {
  const h = world();
  h.say('waiting for the bank', 10 * 60_000);
  const reopened = new WakeQueueImpl({ db: h.db, clock: h.clock });
  assert.equal(checkIn(reopened, 'ag_tom')?.reason, 'waiting for the bank', 'the row is on disk');
  h.clock.advance(1_000);
  h.chats.send({ conversationId: h.chat.id, body: 'ping', authorId: 'human' });
  await flush();
  h.executor.last().finish({ status: 'failed' });
  await flush();
  assert.ok(checkIn(h.services.wakes, 'ag_tom'), 'a turn that failed decided nothing: the check-in stays');
});
