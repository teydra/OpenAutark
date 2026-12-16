// A task's fields through every door that sets them (tasks/fields.ts, 16.12.2026): the agent's tools (tasks.add,
// tasks.update – through the registry's coerce + validate, then run), the owner's RPC and a person's RPC drive the same
// matrix and store the same task, or all refuse it. The doors keep their own words (a time in words on the tool, an epoch
// on the RPC) and who may change what: an agent never reopens finished work, an "Only me" to-do or another's task is
// refused, a stale revision is refused – and a refused change leaves the task as it was.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { PlanItem } from '../../../src/shared/model/task-plan.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { coerce, validate } from '../../../src/runtime/tools/validate.ts';
import { onlyMeLine } from '../../../src/runtime/tasks/service.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { Task } from '../../../src/shared/model/tasks.ts';
import { peopleRig } from '../people/rig.ts';

const HOUR = 3_600_000;
const PRIORITY_WORDS = ['normal', 'high', 'urgent'];

/** One rig: services, the owner's and a person's client, an agent's tool context, and a step and a quest per door. */
async function setup() {
  const r = peopleRig();
  const anna = await r.join('Anna Berg');
  const chat = r.chats.create({ agentIds: ['ag_research'], createdBy: HUMAN_ID });
  const ctx: ToolContext = {
    agent: r.org.get('ag_research')!, runId: 'run_1', conversationId: chat.id, mode: 'general',
    services: r.services as RuntimeServices, signal: new AbortController().signal, status: () => {},
  };
  return { r, anna, ctx, cleanup: () => r.cleanup() };
}
type Setup = Awaited<ReturnType<typeof setup>>;
type Outcome = { refused: string; code?: string } | { id: string };

async function tool(s: Setup, name: string, args: Record<string, unknown>): Promise<Outcome> {
  const command = taskTools.find((entry) => entry.name === name)!;
  const given = coerce(args, command.inputSchema); // as the registry calls it (tools/registry.ts)
  const errors = validate(given, command.inputSchema);
  if (errors.length) return { refused: errors.join('\n') };
  try {
    const out = await command.run(given as never, s.ctx);
    const text = String((out.content[0] as { text?: string }).text);
    return out.isError ? { refused: text } : { id: (JSON.parse(text) as { taskId: string }).taskId };
  } catch (error) { return { refused: (error as Error).message }; }
}

async function rpc(client: Setup['r']['owner'], method: string, params: unknown): Promise<Outcome> {
  const response = await client.request(method, params);
  return response.error ? { refused: response.error.message, code: response.error.code } : { id: (response.result as Task).id };
}

/** The work each door's caller may change: the agent's own, the owner's, Anna's own. */
function own(s: Setup, door: Door, fields: Partial<Task> & { title: string }): Task {
  const who = door.name === 'tool' ? { assigneeKind: 'agent' as const, assigneeId: 'ag_research', createdBy: HUMAN_ID }
    : door.name === 'person' ? { assigneeKind: 'human' as const, assigneeId: s.anna.person.id, createdBy: s.anna.person.id }
      : { assigneeKind: 'human' as const, createdBy: HUMAN_ID };
  return s.r.tasks.create({ ...fields, ...who } as never);
}

/** A row's fields in their one form: priority an index, plan points, `DEP`/`QUEST` for the door's own step and quest. */
type Fields = { title?: string; notes?: string; doneWhen?: string; at?: [words: string, epoch: (now: number) => number];
  minutes?: number; priority?: number; plan?: PlanItem[]; dependsOn?: string[]; parentId?: string };
type Refs = { DEP: string; QUEST: string };
const ref = (refs: Refs, name: string) => refs[name as keyof Refs] ?? name;

type Door = { name: 'tool' | 'owner' | 'person'; keys: Array<keyof Fields>;
  create(s: Setup, f: Fields, refs: Refs): Promise<Outcome>; update(s: Setup, id: string, f: Fields, refs: Refs): Promise<Outcome> };

function rpcFields(f: Fields, refs: Refs, now: number) {
  const { at, plan, dependsOn, parentId, ...rest } = f;
  return { ...rest, ...(at ? { at: at[1](now) } : {}), ...(plan ? { plan: plan.map(({ text, done }) => (done ? `✓ ${text}` : text)) } : {}), // writePlan would cut the 21st
    ...(dependsOn ? { dependsOn: dependsOn.map((name) => ref(refs, name)) } : {}), ...(parentId ? { parentId: ref(refs, parentId) } : {}) };
}
function toolFields(f: Fields, refs: Refs) {
  const { at, priority, dependsOn, parentId, ...rest } = f;
  return { ...rest, ...(at ? { at: at[0] } : {}), ...(priority !== undefined ? { priority: PRIORITY_WORDS[priority] } : {}),
    ...(dependsOn ? { after: dependsOn.map((name) => ref(refs, name)) } : {}), ...(parentId ? { quest: ref(refs, parentId) } : {}) };
}

const DOORS: Door[] = [
  { name: 'tool', keys: ['title', 'notes', 'doneWhen', 'at', 'minutes', 'priority', 'plan', 'dependsOn', 'parentId'],
    create: (s, f, refs) => tool(s, 'tasks.add', toolFields(f, refs)),
    update: (s, id, f, refs) => tool(s, 'tasks.update', { id, ...toolFields(f, refs) }) },
  { name: 'owner', keys: ['title', 'notes', 'doneWhen', 'at', 'minutes', 'priority', 'plan', 'dependsOn', 'parentId'],
    create: (s, f, refs) => rpc(s.r.owner, 'tasks.create', rpcFields(f, refs, s.r.clock.now())),
    update: (s, id, f, refs) => rpc(s.r.owner, 'tasks.update', { id, patch: rpcFields(f, refs, s.r.clock.now()) }) },
  { name: 'person', keys: ['title', 'notes', 'doneWhen', 'at', 'minutes', 'priority', 'plan', 'parentId'], // no dependsOn at a person's door
    create: (s, f, refs) => rpc(s.anna.client, 'tasks.create', rpcFields(f, refs, s.r.clock.now())),
    update: (s, id, f, refs) => rpc(s.anna.client, 'tasks.update', { id, patch: rpcFields(f, refs, s.r.clock.now()) }) },
];

/** What a door stored, in the row's form. */
function stored(s: Setup, id: string, refs: Refs) {
  const task = s.r.tasks.get(id)!;
  const name = (value: string) => (value === refs.DEP ? 'DEP' : value === refs.QUEST ? 'QUEST' : value);
  return { title: task.title, notes: task.notes, doneWhen: task.doneWhen ?? null, at: task.at ?? null, minutes: task.minutes ?? null,
    priority: task.priority, plan: task.ledger.plan ?? [], dependsOn: (task.dependsOn ?? []).map(name), parentId: task.parentId ? name(task.parentId) : null };
}

const NOW = Date.parse('2026-10-17T09:00:00Z'); // the harness clock
const NONE = { notes: '', doneWhen: null, at: null, minutes: null, priority: 0, plan: [], dependsOn: [], parentId: null };
const MANY = Array.from({ length: 21 }, (_, i) => `tsk_${String(i).padStart(12, '0')}`);
type Row = { name: string; fields: Fields; expect: 'refused' | Omit<ReturnType<typeof stored>, 'priority'> & { priority: number } };

const CREATES: Row[] = [
  { name: 'all fields', fields: { title: 'Write the launch post', notes: 'Draft first', doneWhen: 'The post is out', minutes: 45, priority: 2,
    plan: [{ text: 'Outline', done: true }, { text: 'Draft', done: false }], dependsOn: ['DEP'], parentId: 'QUEST' },
  expect: { ...NONE, title: 'Write the launch post', notes: 'Draft first', doneWhen: 'The post is out', minutes: 45, priority: 2,
    plan: ['✓ Outline', 'Draft'], dependsOn: ['DEP'], parentId: 'QUEST' } },
  { name: '"tomorrow 9:00"', fields: { title: 'Call the printer', at: ['tomorrow 9:00', () => Date.parse('2026-10-18T09:00:00Z')] },
    expect: { ...NONE, title: 'Call the printer', at: Date.parse('2026-10-18T09:00:00Z') } },
  { name: '"+3h"', fields: { title: 'Call the printer', at: ['+3h', (now) => now + 3 * HOUR] }, expect: { ...NONE, title: 'Call the printer', at: NOW + 3 * HOUR } },
  { name: '"in 2d"', fields: { title: 'Call the printer', at: ['in 2d', (now) => now + 48 * HOUR] }, expect: { ...NONE, title: 'Call the printer', at: NOW + 48 * HOUR } },
  { name: 'into a quest', fields: { title: 'Call the printer', parentId: 'QUEST' }, expect: { ...NONE, title: 'Call the printer', parentId: 'QUEST' } },
  { name: 'a title trimmed, a blank outcome none', fields: { title: '  Call the printer ', doneWhen: '   ' }, expect: { ...NONE, title: 'Call the printer' } },
  { name: 'an empty title', fields: { title: '' }, expect: 'refused' },
  { name: 'a blank title', fields: { title: '   ' }, expect: 'refused' },
  { name: 'a title of two lines', fields: { title: 'Call\nthe printer' }, expect: 'refused' },
  { name: '21 steps before it', fields: { title: 'Call the printer', dependsOn: MANY }, expect: 'refused' },
  { name: 'a minute too long', fields: { title: 'Call the printer', minutes: 24 * 60 + 1 }, expect: 'refused' },
];

const BASE = { title: 'Base', notes: 'Old notes', doneWhen: 'Old outcome', minutes: 20 };
const BEFORE = { ...NONE, ...BASE };
const UPDATES: Row[] = [
  { name: 'every field', fields: { title: 'Renamed', notes: 'New notes', doneWhen: 'New outcome', minutes: 30, priority: 1,
    plan: [{ text: 'Check', done: false }], dependsOn: ['DEP'], parentId: 'QUEST', at: ['in 2d', (now) => now + 48 * HOUR] },
  expect: { ...BEFORE, title: 'Renamed', notes: 'New notes', doneWhen: 'New outcome', minutes: 30, priority: 1, plan: ['Check'],
    dependsOn: ['DEP'], parentId: 'QUEST', at: NOW + 48 * HOUR } },
  { name: '"tomorrow 9:00"', fields: { at: ['tomorrow 9:00', () => Date.parse('2026-10-18T09:00:00Z')] }, expect: { ...BEFORE, at: Date.parse('2026-10-18T09:00:00Z') } },
  { name: 'a blank outcome clears it, empty notes clear them', fields: { doneWhen: '  ', notes: '' }, expect: { ...BEFORE, doneWhen: null, notes: '' } },
  { name: 'a title trimmed', fields: { title: ' Renamed  ' }, expect: { ...BEFORE, title: 'Renamed' } },
  { name: 'into a quest, plan points', fields: { parentId: 'QUEST', plan: [{ text: 'Check', done: true }] }, expect: { ...BEFORE, parentId: 'QUEST', plan: ['✓ Check'] } },
  { name: 'a blank title', fields: { title: '   ' }, expect: 'refused' },
  { name: 'a title of two lines', fields: { title: 'Re\nnamed' }, expect: 'refused' },
  { name: '21 steps before it', fields: { dependsOn: MANY }, expect: 'refused' },
  { name: '21 plan points', fields: { plan: Array.from({ length: 21 }, (_, i) => ({ text: `Point ${i}`, done: false })) }, expect: 'refused' },
];

/** The door's own step and quest, made as its caller's. */
function refsFor(s: Setup, door: Door): Refs {
  return { DEP: own(s, door, { title: 'Earlier step' }).id, QUEST: own(s, door, { title: 'Launch', kind: 'quest' }).id };
}

/** How many rows each door ran: a person's door takes no dependsOn, every other row runs at all three. */
const RAN = { create: { tool: 11, owner: 11, person: 9 }, update: { tool: 9, owner: 9, person: 7 } };

for (const [kind, rows] of [['create', CREATES], ['update', UPDATES]] as const) {
  test(`${kind}: the same fields through the agent's tool, the owner's RPC and a person's RPC store the same task or are refused by all`, async () => {
    const ran = { tool: 0, owner: 0, person: 0 };
    const wrong: string[] = []; // every row and door that differs, so a failure shows the whole picture
    for (const row of rows) {
      for (const door of DOORS.filter((entry) => Object.keys(row.fields).every((key) => entry.keys.includes(key as keyof Fields)))) {
        ran[door.name] += 1;
        const s = await setup();
        try {
          const refs = refsFor(s, door);
          const base = kind === 'update' ? own(s, door, BASE) : undefined;
          const out = base ? await door.update(s, base.id, row.fields, refs) : await door.create(s, row.fields, refs);
          const got = 'refused' in out ? (base && !isDeepStrictEqual(stored(s, base.id, refs), BEFORE) ? 'refused, yet changed' : 'refused')
            : stored(s, out.id, refs);
          if (!isDeepStrictEqual(got, row.expect)) wrong.push(`${row.name} via ${door.name}: ${JSON.stringify(got)}${'refused' in out ? ` (${out.refused})` : ''}`);
        } finally { s.cleanup(); }
      }
    }
    assert.deepEqual(wrong, []);
    assert.deepEqual(ran, RAN[kind]);
  });
}

test('the caller decides: an agent never reopens finished work, the owner does; an "Only me" to-do and another\'s task are refused', async () => {
  const s = await setup();
  try {
    const done = own(s, DOORS[0], { title: 'Ship it' });
    s.r.tasks.finish(done.id, { status: 'done', summary: 'Shipped' }, 'ag_research');
    assert.ok('refused' in await tool(s, 'tasks.update', { id: done.id, status: 'open' }));
    assert.equal(s.r.tasks.get(done.id)!.status, 'done', 'an agent does not reopen it');
    assert.ok('id' in await rpc(s.r.owner, 'tasks.update', { id: done.id, patch: { status: 'open' } }));
    assert.equal(s.r.tasks.get(done.id)!.status, 'open', 'the owner does');

    const onlyMe = s.r.tasks.create({ title: 'Call the doctor', assigneeKind: 'human', createdBy: HUMAN_ID, private: true });
    assert.deepEqual(await tool(s, 'tasks.update', { id: onlyMe.id, status: 'done', result: 'Called' }), { refused: onlyMeLine() });
    assert.equal(s.r.tasks.get(onlyMe.id)!.status, 'open');

    const owners = own(s, DOORS[1], { title: 'Owner work' });
    s.r.chats.setMembers(threadOf(s.r.services, owners.id).id, { add: [s.anna.person.id] }, HUMAN_ID); // Anna reads it in its room; it is not hers
    const refused = await rpc(s.anna.client, 'tasks.update', { id: owners.id, patch: { title: 'Mine now' } });
    assert.deepEqual(refused, { refused: 'Only your own tasks can be changed.', code: 'forbidden' });
    assert.equal(s.r.tasks.get(owners.id)!.title, 'Owner work');
  } finally { s.cleanup(); }
});

test('a stale revision is refused at both RPC doors and changes nothing', async () => {
  for (const door of DOORS.slice(1)) {
    const s = await setup();
    try {
      const task = own(s, door, { title: 'Draft' });
      const client = door.name === 'owner' ? s.r.owner : s.anna.client;
      assert.ok('id' in await rpc(client, 'tasks.update', { id: task.id, rev: task.rev, patch: { title: 'Second draft' } }), door.name);
      const stale = await rpc(client, 'tasks.update', { id: task.id, rev: task.rev, patch: { title: 'Lost edit' } });
      assert.equal('code' in stale && stale.code, 'conflict', `${door.name}: ${JSON.stringify(stale)}`);
      assert.equal(s.r.tasks.get(task.id)!.title, 'Second draft', door.name);
    } finally { s.cleanup(); }
  }
});
