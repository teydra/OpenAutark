// Who hears an event, with the real chats behind the event server (rpc/server.ts forward): an ordinary chat's lines and work
// reach everyone who follows them; a restricted meeting's reach the invited alone – also when the server knows a run only
// from its announcement, or reads it from the journal because it began earlier.
// Owns: these assertions. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { peopleRig, settle } from '../people/rig.ts';
import { TestClient } from './s1-helpers.ts';
import { RunRepo } from '../../../src/runtime/store/runs.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { Person } from '../../../src/shared/model/people.ts';

/** The first CEO, the employees Anna and Ben, Carla a later CEO, an agent that is invited and one that never is; `lookups` counts the runs read. */
async function setup() {
  const r = peopleRig();
  const services = r.services as RuntimeServices;
  const anna = await r.join('Anna Berg');
  const ben = await r.join('Ben Vogt');
  const carla = await r.join('Carla Roos');
  await r.owner.call('people.save', { id: carla.person.id, managerId: 'human' });
  await r.owner.call<Person>('people.save', { id: carla.person.id, role: 'ceo' });
  const ceo = new TestClient(r.server, { ...(r.service.authenticate(carla.token) as Extract<ClientScope, { kind: 'person' }>), secure: true });
  const agent = (agentId: string) => new TestClient(r.server, { kind: 'owner', agentId });
  const clients = { first: r.owner, carla: ceo, anna: anna.client, ben: ben.client, member: agent('ag_research'), outsider: agent('ag_manager') };
  const follow = async (id: string) => {
    for (const client of Object.values(clients)) await client.call('events.subscribe', { topics: [`chat:${id}`, 'runs:ag_research'] });
  };
  const hears = (event: 'message.created' | 'run.item', text: string) =>
    Object.entries(clients).filter(([, client]) => JSON.stringify(client.events(event)).includes(text)).map(([who]) => who);
  const step = async (runId: string, text: string) => {
    services.runs.item(runId, { kind: 'note', data: { text, commentary: true } });
    await settle();
    return hears('run.item', text);
  };
  let lookups = 0;
  const read = services.runs.get.bind(services.runs);
  services.runs.get = (id: string) => { lookups++; return read(id); };
  return { r, services, anna, ceo, follow, hears, step, lookups: () => lookups };
}

test('an ordinary chat: its lines reach everyone in it, and its work everyone who follows the agent', async () => {
  const f = await setup();
  const { id } = await f.r.owner.call<ConversationSummary>('chats.create', { title: 'Garden', agentIds: ['ag_research', 'ag_manager'], people: [f.anna.person.id] });
  await f.follow(id);
  await f.r.owner.call('messages.send', { conversationId: id, body: 'water the roses' });
  await settle();
  const heard = f.hears('message.created', 'water the roses');
  for (const who of ['first', 'anna', 'member', 'outsider']) assert.ok(heard.includes(who), `${who} hears the line`);
  assert.ok(!heard.includes('ben'), 'an employee outside does not');
  f.services.runs.start({ id: 'run_open', agentId: 'ag_research', trigger: 'message', conversationId: id });
  assert.deepEqual(await f.step('run_open', 'step in the open'), ['first', 'member', 'outsider']);
});

test('a restricted meeting: its lines and work reach the invited alone', async () => {
  const f = await setup();
  const { id } = await f.ceo.call<ConversationSummary>('chats.create', { title: 'Board', access: 'restricted', agentIds: ['ag_research'], people: [f.anna.person.id] });
  await f.follow(id);
  await f.ceo.call('messages.send', { conversationId: id, body: 'the harbour plan' });
  await settle();
  assert.deepEqual(f.hears('message.created', 'the harbour plan'), ['carla', 'anna', 'member']);

  const before = f.lookups();
  f.services.runs.start({ id: 'run_told', agentId: 'ag_research', trigger: 'message', conversationId: id });
  for (const text of ['first told step', 'second told step']) assert.deepEqual(await f.step('run_told', text), ['member'], text);
  assert.equal(f.lookups(), before, 'the announcement says where the run belongs');

  new RunRepo(f.services.db).create({ id: 'run_earlier', agentId: 'ag_research', trigger: 'message', conversationId: id, status: 'running', startedAt: f.r.clock.now() });
  for (const text of ['first earlier step', 'second earlier step']) assert.deepEqual(await f.step('run_earlier', text), ['member'], text);
  assert.equal(f.lookups(), before + 1, 'an unannounced run is read once');

  f.services.runs.start({ id: 'run_free', agentId: 'ag_research', trigger: 'event' });
  assert.deepEqual(await f.step('run_free', 'step outside any chat'), ['first', 'member', 'outsider'], "the same connections hear the agent's other work");
});
