// Audit 20.12.2026: a person's stop or pause line pauses the agents it reaches and their team before any queued wake or
// retry runs – their waiting wakes go, a running turn stops; an ordinary line with a stop word in it is no pause.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Agent } from '../../../src/shared/model/org.ts';
import { isPauseLine } from '../../../src/runtime/chat/line-pause.ts';
import { agent } from './harness.ts';
import { flush, openWakes, setup } from '../dispatcher/fakes.ts';

test('isPauseLine: only stop or pause and whom it is for', () => {
  for (const line of ['Stopp', 'Stop!', 'Pausier dein Team', 'pause everyone', 'Stop all work now', 'Bitte alle stoppen']) assert.ok(isPauseLine(line), line);
  for (const line of ['Stop the build', 'Kannst du stoppen?', 'Der Stopp-Button ist kaputt', 'pause the video', '', 'Team']) assert.ok(!isPauseLine(line), line);
});

test('6A3 isPauseLine: the ways dictation spells it pause too; a stop word inside an ordinary line still does not', () => {
  for (const line of ['Pauseier mal dein Team', 'pausier mal', 'Pause mal', 'pausir alle', 'Stopt bitte', 'Pausiehren']) assert.ok(isPauseLine(line), line);
  for (const line of ['Stop the build', 'Pauseier mal das Video', 'Pauschale prüfen', 'Stoppuhr', 'Pausenbrot', 'Stopfen']) assert.ok(!isPauseLine(line), line);
});

test('"Pausier dein Team": the lead and its report pause at once, their queued wakes and running turn end', async () => {
  const h = setup();
  h.org.add(agent('ag_clara', 'Clara'));
  h.org.add(agent('ag_max', 'Max', { managerId: 'ag_clara' }));
  h.org.add(agent('ag_ida', 'Ida')); // not under Clara: goes on
  Object.assign(h.org, { update(id: string, patch: Partial<Agent>) { const saved = Object.assign(h.org.require(id), patch); h.bus.emit('agent.upserted', saved); return saved; } });
  const chat = h.chats.create({ agentIds: ['ag_clara'], createdBy: 'human' });
  h.dispatcher.start();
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
