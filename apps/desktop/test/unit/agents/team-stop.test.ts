// 29.12.2026 (3.1.65): the one Stop of a chat. It ends the work of the chat's agents and of everyone under them, in other chats and
// on other linked PCs too, one that is off once it is back; nothing starts again by itself, and a person's line lets them go on.
// Owns: these two checks with the real org, dispatcher, wake queue and sync. Never: a real engine, or the button (test/ui/work-view-window.test.mjs).

import assert from 'node:assert/strict';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { stoppedNow, type Agent } from '../../../src/shared/model/org.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import { goOn } from '../../../src/runtime/agents/team-rest.ts';
import { stopTeams } from '../../../src/runtime/agents/team-stop.ts';
import type { RunJournal, RuntimeServices, SettingsService } from '../../../src/runtime/contracts.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { withCaller } from '../../../src/runtime/rpc/caller.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { agent, type harness } from '../chat/harness.ts';
import { link, makePc, Net, settle } from '../devices/sync-net.ts';
import { FakeExecutor, flush, setup } from '../dispatcher/fakes.ts';
import { RESOURCES } from '../store/helpers.ts';

const orgOf = (h: Pick<ReturnType<typeof harness>, 'db' | 'bus' | 'clock'>) => new Org({ db: h.db, bus: h.bus, clock: h.clock, templatesDir: path.join(RESOURCES, 'agents') });

/** Mia leads Tom, Tom leads Eva; Zoe is under nobody. Eva works on `far`, everyone else on `here`. */
function company(pcId: string, here: string, far?: string): Agent[] {
  const on = (home: string | undefined) => (home === undefined || home === pcId ? {} : { deviceId: home });
  return [
    agent('ag_mia', 'Mia', on(here)), agent('ag_tom', 'Tom', { managerId: 'ag_mia', ...on(here) }),
    agent('ag_eva', 'Eva', { managerId: 'ag_tom', ...on(far ?? here) }), agent('ag_zoe', 'Zoe', on(here)),
  ];
}

/** A linked PC with the real org and a dispatcher of its own. */
function workingPc(t: TestContext, net: Net, id: string) {
  const pc = makePc(net, id);
  const h = pc.h;
  const repo = new AgentRepo(h.db);
  for (const row of company(id, 'dev_a', 'dev_b')) repo.save(row);
  h.services.org = orgOf(h);
  h.services.runs = { item: () => ({}), get: () => undefined, finish: (runId: string) => ({ id: runId }) } as unknown as RunJournal;
  h.services.settings = { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' } }) } as unknown as SettingsService;
  Object.assign(h.services.host, { keepAwake: () => () => {} });
  const executor = new FakeExecutor();
  const dispatcher = new DispatcherImpl({ services: () => h.services as RuntimeServices, executor });
  h.services.dispatcher = dispatcher;
  dispatcher.start();
  t.after(() => dispatcher.stop());
  return Object.assign(pc, { dispatcher, works: () => dispatcher.activity().map((run) => run.agentId).sort() });
}

type Sender = Pick<ReturnType<typeof harness>, 'chats'>;
/** A person's line to one agent, in a chat of its own. */
const ask = (h: Sender, agentId: string) => {
  const chat = h.chats.create({ agentIds: [agentId], createdBy: HUMAN_ID });
  h.chats.send({ conversationId: chat.id, body: 'Please go through the invoices.', authorId: HUMAN_ID });
  return chat;
};

test('one Stop reaches everyone under the chat\'s agent, in other chats and on another PC; one that is off is named and stops once it is back', async (t) => {
  const net = new Net();
  const a = workingPc(t, net, 'dev_a');
  const b = workingPc(t, net, 'dev_b');
  link(a, b);
  await settle();
  const chat = ask(a.h, 'ag_mia');
  ask(a.h, 'ag_tom');
  ask(a.h, 'ag_zoe');
  ask(b.h, 'ag_eva');
  await settle();
  await flush();
  assert.deepEqual([a.works(), b.works()], [['ag_mia', 'ag_tom', 'ag_zoe'], ['ag_eva']]);

  assert.deepEqual(await stopTeams(a.h.services, chat.id, HUMAN_ID), []);
  await settle();
  await flush();
  assert.deepEqual([a.works(), b.works()], [['ag_zoe'], []], 'only who is not under Mia works on');

  a.h.clock.advance(1000);
  b.h.clock.advance(1000);
  ask(b.h, 'ag_eva');
  await settle();
  await flush();
  assert.deepEqual(b.works(), ['ag_eva'], 'a person asked her again');

  net.part(a, b);
  a.repo.patch('dev_b', { status: 'offline' });
  a.h.clock.advance(1000);
  assert.deepEqual(await stopTeams(a.h.services, chat.id, HUMAN_ID), ['dev_b']);
  await settle();
  assert.deepEqual(b.works(), ['ag_eva'], 'nothing reaches a PC that is off');
  net.together(a, b);
  await b.sync.catchUp('dev_a');
  await flush();
  assert.deepEqual(b.works(), [], 'she stops the moment it is back');

  ask(b.h, 'ag_eva');
  await settle();
  await flush();
  assert.deepEqual(b.works(), ['ag_eva']);
  net.part(a, b);
  a.h.clock.advance(5000);
  await stopTeams(a.h.services, chat.id, HUMAN_ID);
  a.h.clock.advance(1000);
  a.h.chats.send({ conversationId: chat.id, body: 'Now the letters, please.', authorId: HUMAN_ID });
  net.together(a, b);
  await b.sync.catchUp('dev_a');
  await flush();
  assert.equal(stoppedNow(b.h.services.org!.get('ag_eva')!), false, 'the person let the team go on meanwhile');
  assert.deepEqual(b.works(), [], 'the work from before the Stop ends all the same');
});

test('after Stop nothing starts again by itself: no waiting wake, no agent\'s line, no answer from below; a person\'s line lets that agent and its team go on', async (t) => {
  const h = setup();
  t.after(() => h.dispatcher.stop());
  const repo = new AgentRepo(h.db);
  for (const row of company('dev_a', 'dev_a')) repo.save(row);
  const org = orgOf(h);
  Object.assign(h.services, { org });
  h.dispatcher.start();
  const stopped = () => org.list().filter(stoppedNow).map((row) => row.id).sort();
  const chat = ask(h, 'ag_mia');
  const toms = ask(h, 'ag_tom');
  await flush();
  assert.deepEqual([h.working('ag_mia'), h.working('ag_tom')], [true, true]);
  h.wakes.wake({ agentId: 'ag_mia', reason: 'manual', note: 'the next open to-do' });
  const turns = h.executor.calls.length;

  await stopTeams(h.services, chat.id, HUMAN_ID);
  await flush();
  assert.deepEqual(stopped(), ['ag_eva', 'ag_mia', 'ag_tom']);
  h.clock.advance(1000);
  h.wakes.wake({ agentId: 'ag_mia', reason: 'child', note: 'a part is done' });
  h.chats.send({ conversationId: h.chats.create({ agentIds: ['ag_zoe', 'ag_tom'], createdBy: 'ag_zoe' }).id, body: '@Tom, are the invoices done?', authorId: 'ag_zoe' });
  for (let i = 0; i < 5; i++) { h.clock.advance(60_000); await flush(); }
  assert.equal(h.executor.calls.length, turns, 'no turn began');

  h.chats.send({ conversationId: toms.id, body: 'Go on, please.', authorId: HUMAN_ID });
  await flush();
  assert.deepEqual([h.working('ag_mia'), h.working('ag_tom')], [false, true], 'the person asked Tom, not Mia');
  assert.deepEqual(stopped(), ['ag_mia'], 'with him everyone under him');
  h.chats.send({ conversationId: chat.id, body: 'You too.', authorId: HUMAN_ID });
  await flush();
  assert.equal(h.working('ag_mia'), true);
  assert.deepEqual(stopped(), []);

  const said = h.clock.now();
  h.clock.advance(1000);
  await stopTeams(h.services, chat.id, HUMAN_ID);
  const all = ['ag_eva', 'ag_mia', 'ag_tom'];
  goOn(h.services, ['ag_mia'], said);
  assert.deepEqual(stopped(), all, 'words from before the Stop that arrive late');
  withCaller({ scope: { kind: 'agent', agentId: 'ag_zoe' } as never }, () => goOn(h.services, ['ag_mia']));
  assert.deepEqual(stopped(), all, 'an agent\'s own command line');
  goOn(h.services, ['ag_mia']);
  assert.deepEqual(stopped(), []);
});
