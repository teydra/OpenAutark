// Audit 20.12.2026: a person's pause line pauses the agents it reaches and their team before any queued wake or retry
// runs – their waiting wakes go, a running turn stops; an ordinary line with a pause word in it is no pause. "Stop" is no such
// word (Stanislaus, 23.12.2026: saying "stop" triggers nothing by itself): that line reaches the agent like any other.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Agent } from '../../../src/shared/model/org.ts';
import { isPauseLine } from '../../../src/runtime/chat/line-pause.ts';
import { agent } from './harness.ts';
import { flush, openWakes, setup } from '../dispatcher/fakes.ts';

/** Clara leads Max; Ida is not under her. A chat of the person with Clara; the dispatcher runs. */
function team() {
  const h = setup();
  h.org.add(agent('ag_clara', 'Clara'));
  h.org.add(agent('ag_max', 'Max', { managerId: 'ag_clara' }));
  h.org.add(agent('ag_ida', 'Ida')); // not under Clara: goes on
  Object.assign(h.org, { update(id: string, patch: Partial<Agent>) { const saved = Object.assign(h.org.require(id), patch); h.bus.emit('agent.upserted', saved); return saved; } });
  const chat = h.chats.create({ agentIds: ['ag_clara'], createdBy: 'human' });
  h.dispatcher.start();
  return { h, chat };
}

test('isPauseLine: only pause and whom it is for', () => {
  for (const line of ['Pause', 'Pausier dein Team', 'pause everyone', 'Pause all work now', 'Bitte alle pausieren']) assert.ok(isPauseLine(line), line);
  for (const line of ['Pause the build', 'Kannst du pausieren?', 'Der Pause-Button ist kaputt', 'pause the video', '', 'Team']) assert.ok(!isPauseLine(line), line);
});

test('6A3 isPauseLine: the ways dictation spells it pause too; a pause word inside an ordinary line still does not', () => {
  for (const line of ['Pauseier mal dein Team', 'pausier mal', 'Pause mal', 'pausir alle', 'Pausiehren']) assert.ok(isPauseLine(line), line);
  for (const line of ['Pauseier mal das Video', 'Pauschale prüfen', 'Pausenbrot']) assert.ok(!isPauseLine(line), line);
});

test('isPauseLine: "stop" in any form is an ordinary line', () => {
  for (const line of ['Stopp', 'Stopp, stopp', 'Stop!', 'Stopt bitte', 'Stop all work now', 'Bitte alle stoppen', 'Alles anhalten', 'Halt', 'Stop the build', 'Der Stopp-Button ist kaputt']) assert.ok(!isPauseLine(line), line);
});

test('a typed "Stopp, stopp" pauses nobody and cuts no turn: Clara gets it as a line and decides, Max works on', async () => {
  const { h, chat } = team();
  h.wakes.wake({ agentId: 'ag_max', reason: 'task', note: 'work' });
  h.chats.send({ conversationId: chat.id, body: 'Bau das Release', authorId: 'human' });
  await flush();
  const turns = h.executor.calls.map((call) => call.request.agentId).sort();
  assert.deepEqual(turns, ['ag_clara', 'ag_max'], 'both work');
  h.wakes.wake({ agentId: 'ag_max', reason: 'task', note: 'later', dueAt: h.clock.now() + 60_000, coalesceKey: 'later' });

  const line = h.chats.send({ conversationId: chat.id, body: 'Stopp, stopp', authorId: 'human' });
  await flush();

  for (const id of ['ag_clara', 'ag_max']) {
    assert.notEqual(h.org.require(id).status, 'paused', id);
    assert.equal(h.working(id), true, `${id} works on`);
  }
  assert.ok(h.executor.calls.every((call) => !call.done && !call.request.signal.aborted), 'no turn was cut');
  assert.ok(openWakes(h.db).some((wake) => wake.agent_id === 'ag_max' && wake.claimed_at === null), 'Max\'s later wake stands');
  assert.ok(!h.chats.messages(chat.id, { limit: 10 }).some((message) => /Paused/.test(message.body)));

  h.executor.calls.find((call) => call.request.agentId === 'ag_clara')!.finish();
  await flush();
  const next = h.executor.last();
  assert.deepEqual([next.request.agentId, next.request.conversationId], ['ag_clara', chat.id], 'the line is Clara\'s next one, as any line typed while she works');
  assert.equal(h.chats.message(line.id)?.body, 'Stopp, stopp');
  await h.dispatcher.stop();
});

test('"Pausier dein Team": the lead and its report pause at once, their queued wakes and running turn end', async () => {
  const { h, chat } = team();
  h.wakes.wake({ agentId: 'ag_max', reason: 'task', note: 'work' });
  await flush();
  assert.equal(h.working('ag_max'), true, 'Max works');
  h.wakes.wake({ agentId: 'ag_max', reason: 'task', note: 'retry after the usage limit', dueAt: h.clock.now() + 60_000, coalesceKey: 'retry' });
  h.wakes.wake({ agentId: 'ag_ida', reason: 'task', note: 'hers', dueAt: h.clock.now() + 60_000 });

  h.chats.send({ conversationId: chat.id, body: 'Pausier dein Team', authorId: 'human' });
  await flush();

  assert.equal(h.org.require('ag_clara').status, 'paused');
  assert.equal(h.org.require('ag_max').status, 'paused');
  assert.notEqual(h.org.require('ag_ida').status, 'paused');
  assert.equal(h.working('ag_max'), false, 'Max\'s turn stopped');
  assert.deepEqual(openWakes(h.db).filter((wake) => wake.claimed_at === null).map((wake) => wake.agent_id), ['ag_ida'], 'only Ida\'s wake is left');
  assert.equal(h.executor.calls.filter((call) => call.request.agentId === 'ag_clara').length, 0, 'no turn needed to read the line');
  await h.dispatcher.stop();
});
