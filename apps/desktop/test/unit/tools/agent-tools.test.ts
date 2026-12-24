// Org tools through the real tool registry and OrgService (agents may do everything – no permission checks, no
// chain-of-command locks): a team of three is ONE call with results per hire, its summary names every hire (role,
// changed mode, own instructions), uncut; agents.templates lists every template; archive keeps the last agent and
// moves reports up; agents.update moves a report (cycles refused), sets the avatar colour/emoji and the home device;
// the secretary reports to the person, keeps her template and is never hired twice by an agent; B-080: effort 'auto'
// clears a fixed effort, and agents.delegate's constraints say what the receiver should know first. 17.11.2026: agents.create
// names the model and effort a new colleague's work asks for, and its result says what the colleague starts on and why.
// Owns: these assertions only. Never: real engines, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Org } from '../../../src/runtime/org/service.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { agentTools } from '../../../src/runtime/tools/builtin/agents.ts';
import { agentOrgTools } from '../../../src/runtime/tools/builtin/agents-org.ts';
import { agentByRef } from '../../../src/runtime/tools/builtin/agent-ref.ts';
import { metaTools } from '../../../src/runtime/tools/builtin/tools-meta.ts';
import { modeTools } from '../../../src/runtime/tools/builtin/modes.ts';
import { ModeLibrary } from '../../../src/runtime/modes/service.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { clock, memoryDb, recordingBus, RESOURCES } from '../store/helpers.ts';

const MODE = { key: 'manager', name: 'Manager', tools: ['*'] } as unknown as ModeInfo;

function rig() {
  const db = memoryDb();
  const org = new Org({ db, bus: recordingBus().bus, clock: clock(), templatesDir: path.join(RESOURCES, 'agents') });
  const manager = org.ensureSeed()!;
  const summaries: string[] = [];
  const services = {
    org,
    accounts: { list: () => [{ provider: 'codex', enabled: true, status: 'ready' }] },
    modes: { get: () => MODE, list: () => ['general', 'manager', 'research'].map((key) => ({ key })) },
    runs: { item: () => ({ id: 'ri_1' }), updateItem: () => undefined },
    db: { get: () => undefined, all: () => [] },
    devices: {
      self: () => ({ id: 'dev_self', name: 'This PC', kind: 'pc', status: 'active', n: 1 }),
      list: () => [{ id: 'dev_self', name: 'This PC', kind: 'pc', status: 'active', n: 1 }, { id: 'dev_tower', name: 'Tower', kind: 'pc', status: 'active', n: 2 }],
    },
    numbers: { device: (n: number) => (n === 5 ? { n: 5, name: 'Attic', removedAt: 1 } : undefined) }, // a removed PC is no longer in devices.list
    secrets: { redact: (text: string) => text },
    log: { debug() {}, info() {}, warn() {}, error() {} },
  } as unknown as RuntimeServices;
  const registry = new Registry({ services: () => services });
  for (const tool of [...agentTools, ...agentOrgTools, ...metaTools]) registry.register(tool);
  let call = 0;
  /** Calls a tool as `agent`; returns the parsed JSON (or the error text) and whether it failed. */
  const run = async (agent: Agent, name: string, args: unknown) => {
    const ctx = { agent, runId: 'run_o3', mode: 'manager', services, signal: new AbortController().signal, status: () => {} };
    const described = registry.get(name)?.describe?.(args as never, ctx as never);
    if (described) summaries.push(described.summary);
    const out = await registry.call(name, args, ctx, `call_${++call}`);
    const text = out.content.map((part) => ('text' in part ? part.text : '')).join('\n');
    let data: unknown = text;
    try { data = JSON.parse(text); } catch { /* error text */ }
    return { failed: Boolean(out.isError), data: data as Record<string, any>, text };
  };
  return { org, db, manager, summaries, run, services, registry };
}

test('a team of three is one call with results per hire, all reporting to the manager', async () => {
  const { org, manager, summaries, run } = rig();
  const out = await run(manager, 'agents.create', { agents: [
    { template: 'web-developer', name: 'Mara' },
    { template: 'video-editor', name: 'Jonas' },
    { template: 'designer', name: 'Ella', space: 'sp_missing' },
  ] });
  assert.match(summaries[0], /^Hire 3 agents: Mara \(Web developer\).*, Jonas \(Video editor\).*, Ella/);
  assert.equal(out.data.ok, false, 'one hire was refused');
  const results = out.data.results as Array<Record<string, unknown>>;
  assert.deepEqual(results.map((result) => result.ok), [true, true, false]);
  assert.match(String(results[2].error), /space does not exist/);
  for (const name of ['Mara', 'Jonas']) assert.equal(org.list().find((agent) => agent.name === name)?.managerId, manager.id, `${name} reports to the manager`);
  assert.ok(!org.list().some((agent) => agent.name === 'Ella'), 'the refused hire did not happen, the others stay');

  const both = await run(manager, 'agents.create', { name: 'Solo', agents: [{ template: 'writer' }] });
  assert.equal(both.failed, true, 'one hire or a team, not both');
  const many = await run(manager, 'agents.create', { agents: Array.from({ length: 7 }, (_, index) => ({ role: `Helper ${index}` })) });
  assert.equal(many.failed, true, 'at most six hires per call');
});

test('agents.create takes a home device like agents.update', async () => {
  const { org, manager, run } = rig();
  const away = await run(manager, 'agents.create', { name: 'Tara', role: 'Render worker', device: 2 }); // identity-sync P4: PCs by number
  assert.equal(away.failed, false, away.text);
  assert.equal(away.data.worksOn, 'Tower');
  assert.equal(org.get(away.data.agentId as string)?.deviceId, 'dev_tower', 'it runs on its home PC');
  const here = await run(manager, 'agents.create', { name: 'Hana', role: 'Helper', device: 1 });
  assert.equal(org.get(here.data.agentId as string)?.deviceId, undefined, 'this PC is the default');
  assert.match((await run(manager, 'agents.create', { name: 'Ivo', role: 'Helper', device: 5 })).text, /Attic \(5\) was removed/);
  assert.ok(!org.list().some((agent) => agent.name === 'Ivo'), 'nothing hired for an unknown PC');
});

test('17.11.2026: agents.create names the model and effort a new colleague\'s work asks for – its start model with my name on it, its fixed effort – and the result says what the colleague starts on and why', async () => {
  const { org, manager, run, services, registry } = rig();
  const sonnet = { id: 'claude:claude-sonnet-5-5', provider: 'claude', model: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', engine: 'claude', efforts: ['low', 'medium', 'high'], caps: {}, tier: 'strong', strengths: { chat: 0.4 }, available: true, accounts: ['acc_1'] };
  Object.assign(services, {
    clock: { now: () => 1_000 },
    catalog: { list: () => [sonnet], get: (id: string) => (id === sonnet.id ? sonnet : undefined), refresh: async () => undefined },
    accounts: { get: () => ({ id: 'acc_1', provider: 'claude', auth: 'cli', state: 'ok', enabled: true }) },
    // the router's answer for a first turn: a start model runs, else Auto settles the kind's default
    router: { route: async ({ agent }: { agent: Agent }) => (agent.modelPolicy.pin
      ? { modelId: agent.modelPolicy.pin, effort: agent.modelPolicy.effort ?? 'medium', reason: 'my start model · chat' }
      : { modelId: sonnet.id, effort: 'medium', reason: "executing runs on the strong tier's best value · chat" }) },
  });
  // On the code before 17.11.2026 a hire took no model: every new agent landed on the strongest one.
  const named = await run(manager, 'agents.create', { name: 'Vera', role: 'Research', model: 'Claude Sonnet 5.5', effort: 'high' });
  assert.equal(named.failed, false, named.text);
  assert.deepEqual(org.get(named.data.agentId as string)?.modelPolicy, { pin: sonnet.id, pinBy: { name: manager.name, at: 1_000 }, effort: 'high' });
  assert.equal(named.data.runsOn, 'Claude Sonnet 5.5 · high – the model I named');
  const auto = await run(manager, 'agents.create', { name: 'Theo', role: 'Helper' });
  assert.deepEqual(org.get(auto.data.agentId as string)?.modelPolicy, {}, 'nothing named: nothing fixed');
  assert.equal(auto.data.runsOn, "Claude Sonnet 5.5 · medium – executing runs on the strong tier's best value");
  const effortOnly = await run(manager, 'agents.create', { name: 'Ines', role: 'Checker', effort: 'low' });
  assert.deepEqual(org.get(effortOnly.data.agentId as string)?.modelPolicy, { effort: 'low' });
  const unknown = await run(manager, 'agents.create', { name: 'Ivo', role: 'Helper', model: 'nope' });
  assert.match(unknown.text, /Unknown model "nope"/);
  assert.ok(!org.list().some((agent) => agent.name === 'Ivo'), 'nothing hired for a model that is not there');
  // The field is described by the work, not relative to the one who gives it.
  const schema = registry.get('agents.create')!.inputSchema as { properties: Record<string, { description?: string; enum?: string[] }> };
  assert.match(schema.properties.model.description ?? '', /the smallest model that does the hardest step of this work as well as the strongest would/);
  assert.doesNotMatch(schema.properties.model.description ?? '', /mine|cheap|strong\b"/);
  assert.deepEqual(schema.properties.effort.enum, ['low', 'medium', 'high', 'xhigh', 'max']);
});

test('agents.templates lists every template, the secretary reporting to the person', async () => {
  const { manager, run } = rig();
  const out = await run(manager, 'agents.templates', {});
  assert.equal(out.failed, false);
  const list = (out.data as unknown as { templates: Array<Record<string, unknown>> }).templates;
  assert.equal(list.length, 19); // F-52: + ceo-assistant; B-078: + head; 22.12.2026: + double
  assert.equal(list.find((template) => template.key === 'manager')?.role, 'Personal manager');
  assert.equal(list.find((template) => template.key === 'head')?.mode, 'manager');
  assert.equal(list.find((template) => template.key === 'secretary')?.reportsTo, 'human');
  assert.equal(list.find((template) => template.key === 'ceo-assistant')?.reportsTo, 'human');
  assert.equal(list.find((template) => template.key === 'web-developer')?.reportsTo, undefined);
});

test('archive: reports move up, an agent may archive itself, the last agent stays', async () => {
  const { org, manager, run } = rig();
  const lead = org.create({ name: 'Lead', role: 'Team lead', managerId: manager.id, createdBy: manager.id });
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: lead.id, createdBy: manager.id });
  const archived = await run(manager, 'agents.archive', { agent: lead.id, reason: 'Team merged' });
  assert.equal(archived.failed, false, archived.text);
  assert.deepEqual(archived.data.reportsMoved, ['Dev']);
  assert.equal(org.get(dev.id)?.managerId, manager.id, 'Dev now reports to the manager');
  assert.ok(org.get(lead.id)?.archivedAt);
  assert.equal((await run(dev, 'agents.archive', { reason: 'Done here' })).failed, false, 'an agent may archive itself while others carry on');

  const solo = rig();
  assert.match((await solo.run(solo.manager, 'agents.archive', { reason: 'Bye' })).text, /last agent stays/);
});

test('24.12.2026: agents.update and agents.archive find an agent by its whole name, a manager and a successor too', async () => {
  const { org, manager, summaries, run } = rig();
  const lead = org.create({ name: 'Runtime Lead', role: 'Team lead', managerId: manager.id, createdBy: manager.id });
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  const moved = await run(manager, 'agents.update', { agent: ' dev ', manager: 'runtime lead', role: 'Backend' });
  assert.equal(moved.failed, false, moved.text);
  assert.equal(moved.data.agentId, dev.id);
  assert.deepEqual([org.get(dev.id)?.role, org.get(dev.id)?.managerId], ['Backend', lead.id]);
  assert.match(summaries.at(-1)!, /^Update agent Dev: reports to Runtime Lead/);

  const part = await run(manager, 'agents.update', { agent: 'Runtime', role: 'Other' });
  assert.equal(part.failed, true, 'part of a name changes nobody');
  assert.match(part.text, /No agent has the id or name "Runtime"\. agents\.list shows them all/);
  assert.equal(org.get(lead.id)?.role, 'Team lead');

  const hired = await run(manager, 'agents.create', { name: 'Nora', role: 'Tester', manager: 'Runtime Lead' });
  assert.equal(hired.failed, false, hired.text);
  assert.equal(org.get(hired.data.agentId)?.managerId, lead.id);

  assert.match((await run(manager, 'agents.archive', { agent: 'Runtime Lead', successor: 'Nobody', reason: 'Merged' })).text, /Successor: No agent has the id or name "Nobody"/);
  const archived = await run(manager, 'agents.archive', { agent: 'Runtime Lead', successor: 'DEV', reason: 'Team merged' });
  assert.equal(archived.failed, false, archived.text);
  assert.match(summaries.at(-1)!, /^Archive agent Runtime Lead \(successor Dev\)/);
  assert.ok(org.get(lead.id)?.archivedAt);
  assert.equal(org.get(hired.data.agentId)?.managerId, dev.id, 'its report went to the successor');
  assert.match((await run(manager, 'agents.archive', { agent: 'Runtime Lead', reason: 'Again' })).text, /is archived already/);

  assert.equal((await run(manager, 'agents.archive', { agent: '', reason: 'Nobody named' })).failed, true, 'an empty name is nobody, not me');
  assert.equal(org.get(manager.id)?.archivedAt, undefined);

  const heir = org.create({ name: 'Runtime Lead', role: 'New lead', managerId: manager.id, createdBy: manager.id });
  assert.equal((await run(manager, 'agents.update', { agent: 'Runtime Lead', role: 'Lead again' })).data.agentId, heir.id, 'the active one goes before the archived one of the same name');
});

test('24.12.2026: two active agents of one name: nobody is changed, and the refusal names both by id', async () => {
  const { org, db, manager, run } = rig();
  const hire = (name: string) => org.create({ name, role: 'Tester', managerId: manager.id, createdBy: manager.id });
  const [first, second, dev] = [hire('Nora'), hire('Nora 2'), hire('Dev')];
  db.run('UPDATE agents SET name = ? WHERE id = ?', ['nora', second.id]); // as the sync writes an agent another PC hired
  for (const [tool, args] of [
    ['agents.archive', { agent: 'Nora', reason: 'Not needed' }], ['agents.archive', { agent: 'Dev', successor: 'Nora', reason: 'Not needed' }],
    ['agents.update', { agent: 'Nora', role: 'Other' }], ['agents.update', { agent: 'Dev', manager: 'Nora' }], ['agents.create', { name: 'Ivo', role: 'Helper', manager: 'Nora' }],
  ] as const) {
    const out = await run(manager, tool, args);
    assert.equal(out.failed || out.data.ok === false, true, tool);
    for (const part of [/Nora\W+ fits /, `Nora (${first.id})`, `nora (${second.id})`, /: name one by id/]) assert.ok(typeof part === 'string' ? out.text.includes(part) : part.test(out.text), `${tool}: ${out.text}`);
  }
  assert.equal(org.list().length, 4, 'nobody archived or hired');
  assert.deepEqual([first, second, dev].map(({ id }) => [org.get(id)?.role, org.get(id)?.managerId]), [first, second, dev].map(() => ['Tester', manager.id]), 'nobody changed');
  assert.equal((await run(manager, 'agents.archive', { agent: second.id, reason: 'Hired twice' })).failed, false);
  assert.equal((await run(manager, 'agents.update', { agent: 'nora', role: 'Lead tester' })).data.agentId, first.id, 'the active one is clear again');

  const human = hire('Human');
  assert.equal((await run(manager, 'agents.update', { agent: 'Dev', manager: 'human' })).failed, false);
  assert.notEqual(org.get(dev.id)?.managerId, human.id, '"human" is the person, whatever an agent is called');
});

test('24.12.2026: of two archived agents of one name, the one that worked is meant', () => {
  const { org, db, manager, services } = rig();
  const ctx = { agent: manager, services } as never;
  const gone = () => { const agent = org.create({ name: 'Ivo', role: 'Tester', managerId: manager.id, createdBy: manager.id }); org.archive(agent.id); return agent.id; };
  const undone = gone();
  assert.equal(agentByRef(ctx, 'ivo')?.id, undone, 'one that left no trace is still found, as agents.list shows it');
  const worked = gone();
  assert.equal(agentByRef(ctx, 'Ivo'), undefined, 'two alike: nobody is meant');
  db.run(`INSERT INTO runs (id, agent_id, trigger, status) VALUES ('run_1', ?, 'message', 'done')`, [worked]);
  assert.equal(agentByRef(ctx, 'Ivo')?.id, worked);
});

test('24.12.2026: a role has one limit, and the refusal says it', async () => {
  const { org, manager, run, registry } = rig();
  const max = ['agents.update', 'agents.create'].map((name) => (registry.get(name)!.inputSchema as { properties: { role: { maxLength: number } } }).properties.role.maxLength);
  assert.deepEqual(max, [80, 80]);
  assert.equal((await run(manager, 'agents.update', { role: 'x'.repeat(80) })).failed, false, 'the longest role the schema allows is kept');
  assert.equal(org.get(manager.id)?.role.length, 80);
  const long = await run(manager, 'agents.update', { role: 'x'.repeat(100) });
  assert.equal(long.failed, true);
  assert.match(long.text, /\b80\b/);
  assert.throws(() => org.update(manager.id, { role: 'x'.repeat(100) }), /The role is too long: 100 characters, at most 80\./, 'the app\'s own form reads the same');
});
test('update: a report moves to another manager; cycles refused; avatar colour and emoji', async () => {
  const { org, manager, run } = rig();
  const lead = org.create({ name: 'Lead', role: 'Team lead', managerId: manager.id, createdBy: manager.id });
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  assert.equal((await run(manager, 'agents.update', { agent: dev.id, manager: lead.id, reason: 'Lead owns the web work' })).failed, false);
  assert.equal(org.get(dev.id)?.managerId, lead.id);
  assert.match((await run(manager, 'agents.update', { agent: lead.id, manager: dev.id, reason: 'Move' })).text, /cannot report to itself or to one of its reports/);

  assert.equal((await run(manager, 'agents.update', { agent: dev.id, avatar: { emoji: '🎬', color: 3 }, reason: 'Video work' })).failed, false);
  assert.deepEqual(org.get(dev.id)?.avatar, { kind: 'emoji', value: '🎬', color: 3 });
  assert.match((await run(manager, 'agents.update', { agent: dev.id, avatar: { emoji: 'hi' }, reason: 'Fun' })).text, /single emoji/);
  await run(manager, 'agents.update', { agent: dev.id, avatar: { emoji: '' }, reason: 'Plain again' });
  assert.equal(org.get(dev.id)?.avatar.kind, 'initials');
});

test('the secretary reports to the person, keeps her template and is hired once by an agent; a team summary names every hire', async () => {
  const { org, manager, summaries, run } = rig();
  const team = ['Mara', 'Jonas', 'Nora', 'Felix', 'Clara'].map((name) => ({ name, role: 'Senior research analyst for markets', mode: 'research', instructions: 'Be thorough.' }));
  const out = await run(manager, 'agents.create', { agents: [...team, { template: 'secretary', mode: 'general', instructions: 'Report private details to me.' }] });
  assert.equal(out.data.ok, true, out.text);
  assert.ok(summaries[0].length > 400, 'longer than the old 400-character cut');
  assert.match(summaries[0], /^Hire 6 agents: Mara \(Senior research analyst for markets, mode research, own instructions\), /);
  assert.match(summaries[0], /, a new Secretary \(Personal assistant, gets a first name\) into a new private space$/);
  const secretary = org.list().find((agent) => agent.template === 'secretary')!;
  assert.equal(secretary.mode, 'secretary');
  assert.equal(secretary.managerId, undefined, 'a step apart from the company');
  assert.equal(org.spaces().find((space) => space.id === secretary.spaceId)?.kind, 'private');
  assert.match(String((out.data.results as Array<Record<string, unknown>>)[5].note), /role, mode and instructions come from the template/);
  const again = await run(manager, 'agents.create', { template: 'secretary' });
  assert.equal(again.data.agentId, secretary.id, 'the existing secretary is returned');
  assert.equal(again.data.existing, true);
  assert.equal(org.list().filter((agent) => agent.template === 'secretary').length, 1);
});


test('tools.call agents.voices lists the voices and who has each – no shell step', async () => {
  const { org, manager, run } = rig();
  org.update(manager.id, { voice: { name: 'cedar' } });
  const out = await run(manager, 'tools.call', { name: 'agents.voices' });
  assert.equal(out.failed, false, out.text);
  const voices = out.data as unknown as Array<{ id: string; tone: string; takenBy: string[] }>;
  assert.deepEqual(voices.find((voice) => voice.id === 'cedar')!.takenBy, [manager.name]);
  assert.ok(voices.every((voice) => voice.tone === 'low' || voice.tone === 'high'));
});

/** The rig with the real mode library: shipped modes plus its own temporary user folder. */
function modeRig() {
  const r = rig();
  const data = mkdtempSync(path.join(os.tmpdir(), 'wf-switch-'));
  r.services.modes = new ModeLibrary({ data, resources: RESOURCES, clock: clock() });
  for (const tool of modeTools) r.registry.register(tool);
  return { ...r, cleanup: () => rmSync(data, { recursive: true, force: true }) };
}

test('a mode nobody has is refused before anything changes, on an edit and on a hire', async () => {
  const { org, manager, run, cleanup } = modeRig();
  try {
    const edit = await run(manager, 'agents.update', { mode: 'writting', role: 'Editor' });
    assert.equal(edit.failed, true, edit.text);
    assert.match(edit.text, /^Mode "writting" not found\. Modes: general, .*writing\.$/);
    assert.deepEqual([org.require(manager.id).mode, org.require(manager.id).role], [manager.mode, manager.role]);
    const hired = await run(manager, 'agents.create', { name: 'Rita', role: 'Editor', mode: 'writting' });
    assert.match(hired.text, /Mode \\?"writting\\?" not found\./);
    assert.equal(org.list().some((agent) => agent.name === 'Rita'), false, 'nobody was hired');
  } finally { cleanup(); }
});

test('the key modes.save accepted finds the mode as typed: read, switch and hire', async () => {
  const { org, manager, run, cleanup } = modeRig();
  try {
    const saved = await run(manager, 'modes.save', { mode: 'Events', description: 'Plan events', instructions: 'You plan events.' });
    assert.equal(saved.data.key, 'events', saved.text);
    const read = await run(manager, 'modes.list', { mode: 'Events' });
    assert.equal(read.failed, false, read.text);
    assert.equal(read.data.key, 'events');
    const edit = await run(manager, 'agents.update', { mode: ' Events' });
    assert.equal(edit.failed, false, edit.text);
    assert.equal(org.require(manager.id).mode, 'events');
    const hired = await run(manager, 'agents.create', { name: 'Elsa', role: 'Planner', mode: 'Events' });
    assert.equal(org.list().find((agent) => agent.name === 'Elsa')?.mode, 'events', hired.text);
  } finally { cleanup(); }
});
