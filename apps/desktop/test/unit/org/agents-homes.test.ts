// A new agent (agents.create tool and RPC) is stored without homes and is at home on all of the person's own PCs
// (devices/sync/home.ts homesOf).
// Umzug part 2, 21.11.2026 – Agent.homes (migration 113): the PCs an agent is at home on. Absent by default (column
// '[]' = all own PCs); an edit stores the list of PC ids, each once, and [] clears it (org/patch.ts, store/agents.ts). agents.update
// {homes} takes the numbers of the person's own PCs (identity-sync P4), stores their ids with the PC the agent runs on, answers with the
// names, and says which name is none of those PCs; a move leaves the list as it is.
// Owns: these assertions only. Never: the network, real timers or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Org } from '../../../src/runtime/org/service.ts';
import { agentTools } from '../../../src/runtime/tools/builtin/agents.ts';
import { agentOrgTools } from '../../../src/runtime/tools/builtin/agents-org.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register as registerOrg } from '../../../src/runtime/rpc/handlers/org.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { clock, memoryDb, recordingBus, RESOURCES } from '../store/helpers.ts';
import { link, makePc, Net, record } from '../devices/sync-net.ts';
import { homesOf, liveHomes } from '../../../src/runtime/devices/sync/home.ts';

/** This PC "Tower" with the linked own PC "Notebook", an employee's PC "Guest" and the real org. */
function rig() {
  const net = new Net();
  const tower = makePc(net, 'dev_t');
  const notebook = makePc(net, 'dev_n');
  const guest = makePc(net, 'dev_g');
  link(tower, notebook);
  link(tower, guest, 'person_g');
  tower.repo.upsert(record('dev_t', { self: true, name: 'Tower' }));
  tower.repo.upsert({ ...tower.repo.get('dev_n')!, name: 'Notebook' });
  tower.repo.upsert({ ...tower.repo.get('dev_g')!, name: 'Guest' });
  const org = new Org({ db: tower.h.db, bus: tower.h.bus, clock: tower.h.clock, templatesDir: path.join(RESOURCES, 'agents') });
  tower.h.services.org = org;
  const manager = org.ensureSeed()!;
  const update = agentTools.find((tool) => tool.name === 'agents.update')!;
  const ctx = () => ({ agent: org.get(manager.id)!, services: tower.h.services, runId: 'run_h', mode: 'manager', signal: new AbortController().signal, status: () => {} }) as unknown as ToolContext;
  return { org, manager, update, ctx };
}

test('agents.update {homes}: the numbers of my own PCs become their ids, with the PC I run on; the answer names them; [] clears', async () => {
  const { org, manager, update, ctx } = rig();
  assert.equal(update.describe!({ homes: [2] } as never, ctx()).summary, `Update agent ${manager.name}: at home on Notebook`);
  assert.equal(update.describe!({ homes: [] } as never, ctx()).summary, `Update agent ${manager.name}: at home on all of my PCs`);

  const out = await update.run({ homes: [2] } as never, ctx());
  assert.equal(out.isError, undefined);
  assert.deepEqual((out.structured as { homes?: string[] }).homes, ['Tower', 'Notebook']);
  assert.deepEqual(org.get(manager.id)?.homes, ['dev_t', 'dev_n'], 'ids, the PC I run on counted in');

  await update.run({ homes: [1, 2, 1] } as never, ctx());
  assert.deepEqual(org.get(manager.id)?.homes, ['dev_t', 'dev_n'], 'each PC once, by its number (identity-sync P4)');

  const cleared = await update.run({ homes: [] } as never, ctx());
  assert.deepEqual((cleared.structured as { homes?: string[] }).homes, ['Tower', 'Notebook'], 'no list: all of my own PCs');
  assert.equal(org.get(manager.id)?.homes, undefined);
});

test('agents.update {homes}: a PC of no CEO of the company, or no PC at all, changes nothing and says so', async () => {
  const { org, manager, update, ctx } = rig();
  const guest = await update.run({ homes: [2, 3] } as never, ctx());
  assert.equal(guest.isError, true);
  assert.equal((guest.content[0] as { text: string }).text, 'I am at home on the PCs of the company\'s CEOs; Guest is not one of them.');
  const unknown = await update.run({ homes: [9] } as never, ctx());
  assert.equal(unknown.isError, true);
  assert.match((unknown.content[0] as { text: string }).text, /^No device has the number 9\./);
  assert.equal(org.get(manager.id)?.homes, undefined);
});

test('agents.update {device, homes} in one call: at home on the PC I move to and the ones I name; a later move keeps the list', async () => {
  const { org, manager, update, ctx } = rig();
  await update.run({ agent: manager.id, device: 2, homes: [1] } as never, { ...ctx(), agent: { ...ctx().agent, id: 'ag_other' } } as ToolContext);
  assert.equal(org.get(manager.id)?.deviceId, 'dev_n');
  assert.deepEqual(org.get(manager.id)?.homes, ['dev_n', 'dev_t']);
  org.update(manager.id, { deviceId: undefined });
  assert.deepEqual(org.get(manager.id)?.homes, ['dev_n', 'dev_t'], 'the set of homes stays the same');
});

// 08.12.2026: no stored copy of the PCs linked on the day of the hire (0.3.20 wrote one, and a PC linked later was missing
// from it) – hired by an agent or by the person in the app, the row names none; the employee's PC "Guest" is no own PC.
test('agents.create: a hire – here, onto the other PC, a team – is stored without homes and is at home on the own PCs', async () => {
  const { org, ctx } = rig();
  const create = agentOrgTools.find((tool) => tool.name === 'agents.create')!;
  const out = await create.run({ name: 'Mara', role: 'Research' } as never, ctx());
  assert.equal(out.isError, undefined, JSON.stringify(out.content));
  const mara = org.get((out.structured as { agentId: string }).agentId)!;
  assert.equal(mara.homes, undefined);
  assert.deepEqual(homesOf(ctx().services.db, mara), ['dev_t', 'dev_n'], 'this PC first, then the own PC – Guest is no own PC');
  assert.equal(mara.deviceId, undefined, 'it still runs here (no deviceId)');

  const moved = await create.run({ name: 'Nico', role: 'Research', device: 2 } as never, ctx());
  assert.equal(moved.isError, undefined, JSON.stringify(moved.content));
  const nico = org.get((moved.structured as { agentId: string }).agentId)!;
  assert.equal(nico.deviceId, 'dev_n');
  assert.equal(nico.homes, undefined);

  const team = await create.run({ agents: [{ name: 'Olga', role: 'Writer' }, { name: 'Paul', role: 'Editor' }] } as never, ctx());
  assert.equal(team.isError, undefined, JSON.stringify(team.content));
  for (const name of ['Olga', 'Paul']) assert.equal(org.list().find((agent) => agent.name === name)?.homes, undefined, `${name} of a team hire too`);
});

test('review L3: a PC that was removed is not named any more, and goes from the list at the next move', async () => {
  const { org, manager, update, ctx } = rig();
  const services = ctx().services;
  org.update(manager.id, { homes: ['dev_t', 'dev_n', 'dev_g'] }); // dev_g: linked here, not one of the person's own PCs
  const out = await update.run({ role: 'Lead' } as never, ctx());
  assert.equal((out.structured as { homes?: string[] }).homes, undefined, 'only an answer to homes names them');
  assert.deepEqual(liveHomes(services.db, org.get(manager.id)!.homes!), ['dev_t', 'dev_n']);
  assert.deepEqual(liveHomes(services.db, ['dev_t', 'dev_unknown']), ['dev_t', 'dev_unknown'], 'a PC this one never linked stays: another of my PCs knows it');
});
