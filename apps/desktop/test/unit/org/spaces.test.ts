// Spaces (P05: company / personal brand / private life): created on demand when the first agent
// of an area is hired, never for the seed Manager, never revived after archiving; the space
// tools for managers (rename keeps the kind), where agents.create places a hire (second company,
// private spaces only from inside), no space for the app customization Builder, and agents whose
// space was archived.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { Org } from '../../../src/runtime/org/service.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { agentTools } from '../../../src/runtime/tools/builtin/agents.ts';
import { agentOrgTools } from '../../../src/runtime/tools/builtin/agents-org.ts';
import { spaceTools } from '../../../src/runtime/tools/builtin/spaces.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { ownersOwnAgent } from '../../../src/runtime/people/access.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import type { Agent, Space } from '../../../src/shared/model/org.ts';
import { clock, memoryDb, recordingBus, RESOURCES, tempDir } from '../store/helpers.ts';
import { OWNER, PHONE, rpcFixture, TestClient } from '../rpc/s1-helpers.ts';

function setup(templatesDir = path.join(RESOURCES, 'agents')) {
  const recorder = recordingBus();
  const time = clock();
  const db = memoryDb();
  const settings = new SettingsStore({ db, bus: recorder.bus, clock: time, env: { locale: 'en-US', timezone: 'UTC' } });
  const org = new Org({ db, bus: recorder.bus, clock: time, templatesDir, companyName: () => settings.get().profile.company });
  const services = { org, settings, clock: time, dispatcher: { activity: () => [] } } as unknown as RuntimeServices;
  return { org, settings, services, ...recorder };
}

const code = (expected: string) => (error: unknown) => error instanceof WorkforceError && error.code === expected;
const tool = (name: string) => [...agentTools, ...agentOrgTools, ...spaceTools].find((entry) => entry.name === name)!;
const MODE = { key: 'general', name: 'General', description: '', skills: [], tools: ['*'], category: 'chat', instructions: '' } as ModeInfo;

function ctxFor(services: RuntimeServices, agent: Agent): ToolContext {
  return { agent, runId: 'run_test', mode: agent.mode, services, signal: new AbortController().signal, status: () => undefined };
}

async function call(services: RuntimeServices, agent: Agent, name: string, args: Record<string, unknown>): Promise<ToolOutput> {
  return tool(name).run(args, ctxFor(services, agent));
}

test('hiring the secretary creates exactly one Private space, reused by later private hires', () => {
  const { org, of } = setup();
  org.ensureSeed();
  const secretary = org.create({ template: 'secretary', createdBy: 'human' });
  const spaces = org.spaces();
  assert.equal(spaces.length, 1);
  assert.deepEqual([spaces[0].name, spaces[0].kind], ['Private', 'private']);
  assert.equal(secretary.spaceId, spaces[0].id);
  const second = org.create({ template: 'secretary', createdBy: 'human' });
  assert.equal(second.spaceId, spaces[0].id);
  assert.equal(org.spaces().length, 1);
  assert.deepEqual(of('space.upserted').map((space) => (space as { name: string }).name), ['Private']);
});

test('archiving a space keeps its agents; the next hire of that kind gets a new space, the old stays archived', () => {
  const { org } = setup();
  const secretary = org.create({ template: 'secretary', createdBy: 'human' });
  const old = secretary.spaceId!;
  org.archiveSpace(old);
  assert.equal(org.get(secretary.id)?.archivedAt, undefined, 'agents are never archived with their space');
  assert.equal(org.get(secretary.id)?.spaceId, old);
  const next = org.create({ template: 'secretary', createdBy: 'human' });
  assert.notEqual(next.spaceId, old);
  assert.deepEqual(org.spaces().map((space) => [space.name, space.kind]), [['Private', 'private']]);
  assert.ok(org.saveSpace({ id: old, name: 'Old private' }).archivedAt, 'renaming does not revive');
});

test('agents.create: a template area wins over the manager\'s space; without one the hire joins it', async () => {
  const { org, services } = setup();
  const manager = org.ensureSeed()!;
  const company = org.saveSpace({ name: 'Teydra', kind: 'company' });
  const lead = org.update(manager.id, { spaceId: company.id });

  const hired = await call(services, lead, 'agents.create', { template: 'secretary' });
  assert.equal(hired.isError, undefined);
  const secretary = org.get((hired.structured as { agentId: string }).agentId)!;
  const privateSpace = org.spaces().find((space) => space.kind === 'private')!;
  assert.equal(secretary.spaceId, privateSpace.id, 'a secretary hired by a company manager lands in Private');
  assert.equal(secretary.managerId, undefined, 'the secretary reports to the person, not to the hiring manager (O3)');
  assert.equal((hired.structured as { space: string }).space, 'Private');

  const helper = await call(services, lead, 'agents.create', { role: 'Assistant' });
  assert.equal(org.get((helper.structured as { agentId: string }).agentId)?.spaceId, company.id, 'no template area: the manager\'s space');

  const listed = (await call(services, lead, 'agents.list', {})).structured as Array<{ id: string; spaceId?: string; space?: string }>;
  assert.deepEqual(listed.find((entry) => entry.id === secretary.id), { ...listed.find((entry) => entry.id === secretary.id), spaceId: privateSpace.id, space: 'Private' });
  assert.equal(listed.find((entry) => entry.id === manager.id)?.space, 'Teydra');
});

test('spaces.save renames only: a kind change is refused, the approval names the space, archived spaces stay as they are', async () => {
  const { org, services } = setup();
  const manager = org.ensureSeed()!;
  const secretary = org.create({ template: 'secretary', createdBy: 'human' });
  const privateId = secretary.spaceId!;
  const describe = (args: Record<string, unknown>) => tool('spaces.save').describe!(args, ctxFor(services, manager)).summary;
  assert.equal(describe({ id: privateId, name: 'Home' }), 'Rename space "Private" to "Home"');
  assert.equal(describe({ name: 'Podcast', kind: 'custom' }), 'Create custom space "Podcast"');

  const turned = await call(services, manager, 'spaces.save', { id: privateId, name: 'Private', kind: 'company' });
  assert.equal(turned.isError, true, 'a "rename" never turns the private space into a company space');
  assert.equal(org.spaces().find((space) => space.id === privateId)?.kind, 'private');
  const ops = org.create({ template: 'operations', createdBy: 'human' });
  assert.notEqual(ops.spaceId, privateId, 'company hires never land in the private space');
  assert.equal((await call(services, manager, 'spaces.save', { id: privateId, name: 'Home', kind: 'private' })).isError, undefined, 'same kind is a plain rename');

  org.archiveSpace(ops.spaceId!);
  assert.equal((await call(services, manager, 'spaces.save', { id: ops.spaceId, name: 'Back' })).isError, true);
});

test('an agent whose space was archived keeps its id; no space is created or revived; a new hire into it is refused', () => {
  const { org } = setup();
  const secretary = org.create({ template: 'secretary', createdBy: 'human' });
  const old = secretary.spaceId!;
  org.archiveSpace(old);
  assert.equal(org.get(secretary.id)?.spaceId, old);
  assert.deepEqual(org.spaces(), [], 'no space is created or revived');
  assert.throws(() => org.create({ role: 'X', spaceId: old, createdBy: 'human' }), code('conflict'), 'a pick of the archived space is refused');
});

test('spaces.archive is the person\'s own step; the list keeps the archived on request; a closed private space keeps its agents private', async (t) => {
  const f = rpcFixture();
  t.after(() => f.cleanup());
  const org = new Org({ db: f.db, bus: f.bus, clock: f.clock, templatesDir: path.join(RESOURCES, 'agents'), companyName: () => 'Company' });
  f.services.org = org;
  const manager = org.ensureSeed()!;
  const home = org.saveSpace({ name: 'Home', kind: 'private' });
  const helper = org.create({ role: 'Helper', spaceId: home.id, managerId: manager.id, createdBy: 'human' });
  assert.equal(ownersOwnAgent(org, 'per_ceo', helper), true, 'private: the owner\'s own');

  // Not an agent, and not the PC's launch token either: the person in the window or on their phone.
  const agentScope = { kind: 'agent', agentId: manager.id, runId: 'run_x' } as ClientScope;
  for (const scope of [agentScope, { kind: 'owner' } as ClientScope]) {
    await assert.rejects(new TestClient(f.server, scope).call('spaces.archive', { id: home.id }));
  }
  assert.equal(org.spaces().length, 1, 'still open');
  await new TestClient(f.server, PHONE).call('spaces.archive', { id: home.id });

  const owner = new TestClient(f.server, OWNER);
  assert.deepEqual(await owner.call('spaces.list'), []);
  const all = await owner.call<Space[]>('spaces.list', { includeArchived: true });
  assert.deepEqual(all.map((space) => [space.id, space.archivedAt !== undefined]), [[home.id, true]]);
  assert.equal(ownersOwnAgent(org, 'per_ceo', org.get(helper.id)!), true, 'closing the space does not open its agents');

  await owner.call('agents.update', { id: helper.id, patch: { spaceId: null } });
  assert.equal(org.get(helper.id)!.spaceId, undefined, 'the agent page takes it out of a space');
});
