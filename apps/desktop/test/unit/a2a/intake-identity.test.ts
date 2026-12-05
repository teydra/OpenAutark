// A2A delta review (Felix, NO-GO a5c0fd07, 05.12.2026). Wait: a marked line ("Absender: …") on a wait for this request's own
// part is the team's wait – status and stream stay working; only an outside wait asks the sender; a wait on the key's member
// (the old branch) asks nobody. Identity: who the intake agent is rides on its synced record (template 'a2a-intake'), so a PC
// without the kv entry (a linked PC it moved to, a lost kv) fences it too; a lookup that fails counts as "it is". Routing: a
// call of it goes to no other company (the `company` argument, tools.call's own) and no other PC, judged on the resolved
// place. supersedes: the note knowledge.open lands on after a correction chain is checked against memory/a2a/ again.
// Owns: these assertions only. Never: runs a real engine, model, sync or second runtime. All names, tasks and texts are invented.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolDef, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { A2aEvent } from '../../../src/runtime/a2a/protocol.ts';
import * as intake from '../../../src/runtime/a2a/intake.ts';
import { A2aCore } from '../../../src/runtime/a2a/core.ts';
import { intakeLimit } from '../../../src/runtime/security/tool-gate.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { findTools } from '../../../src/runtime/tools/builtin/find.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { agent, harness, tick } from '../chat/harness.ts';
import { setup as toolSetup, tool } from '../tools/helpers.ts';

const INTAKE = 'ag_intake';
const MARK = 'a2a-intake'; // intake.ts INTAKE_MARK, spelled out so this file runs on a head without it
const P = { keyId: 'key_a', memberId: 'ext:api:key_a:KeyA', label: 'KeyA', skills: ['ask'] as const };
const textOf = (output: ToolOutput) => output.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const refused = (value: string | undefined, label: string) => assert.match(value ?? '', /^Refused: the A2A intake agent/, label);

// ------------------------------------------------------------------------------------------------ wait: status and stream

function server() {
  const h = harness();
  for (const [id, name] of [[INTAKE, 'A2A-Annahme'], ['ag_mara', 'Mara']]) h.org.add(agent(id, name));
  h.db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)', ['a2a', 'intake', INTAKE, 1]);
  const core = new A2aCore({
    services: () => h.services as never,
    config: () => ({ name: 'Probe', description: '', version: '1', skills: [{ id: 'ask', name: 'Ask', description: '', tags: [], agent: 'ag_mara' }] }),
    blockMs: 20, streamMs: 10_000,
  });
  return { ...h, core };
}

const statesOf = (events: A2aEvent[]) => events.flatMap((event) => ('statusUpdate' in event && event.statusUpdate ? [event.statusUpdate.status] : []));

test('W-status: a marked line on a wait for its own part stays working – GetTask and the open stream; only an outside wait asks the sender', async () => {
  const h = server();
  const events: A2aEvent[] = [];
  const stop = new AbortController();
  let ended = false;
  const streaming = h.core.stream(P, 'SendStreamingMessage', { message: { messageId: 'm1', role: 'ROLE_USER', parts: [{ text: 'Wie lange habt ihr offen?' }] } }, (event) => events.push(event), stop.signal).then(() => { ended = true; });
  await tick();
  const first = events[0] as { task?: { id: string } };
  assert.ok(first.task, 'the stream opens with the task');
  const taskId = first.task.id;
  const part = h.tasks.create({ title: 'A2A request from KeyA: ask (hand-over)', assigneeKind: 'agent', assigneeId: 'ag_mara', createdBy: INTAKE, parentId: taskId });

  // The line the gate allows ("Absender: warte noch auf <part>") is read as a wait on the part (on 'task').
  h.tasks.update(taskId, { status: 'waiting', waitingOn: { on: 'task', ids: [part.id], why: `Absender: warte noch auf ${part.id}` } }, INTAKE);
  await tick();
  assert.equal(h.tasks.get(taskId)?.waitingOn?.on, 'task');
  const got = await h.core.call(P, 'GetTask', { id: taskId }) as { status: { state: string; message?: unknown } };
  assert.equal(got.status.state, 'TASK_STATE_WORKING', 'GetTask: the team waits on its own part');
  assert.equal(got.status.message, undefined, 'no words of the wait go to the sender');
  assert.ok(!statesOf(events).some((status) => status.state !== 'TASK_STATE_WORKING' && status.state !== 'TASK_STATE_SUBMITTED'), `stream: ${JSON.stringify(statesOf(events).map((s) => s.state))}`);
  assert.equal(ended, false, 'the stream stays open');

  // The old branch: a wait on the key's member (only a colleague or the person could set it) asks nobody.
  h.tasks.update(taskId, { status: 'waiting', waitingOn: { on: 'who', who: P.memberId, why: 'Interne Rückfrage an den Absender' } }, 'system');
  await tick();
  const member = await h.core.call(P, 'GetTask', { id: taskId }) as { status: { state: string } };
  assert.equal(member.status.state, 'TASK_STATE_WORKING', 'a wait on the key\'s member is the team\'s');
  assert.equal(ended, false, 'the stream stays open');

  // A real question to the sender: an outside wait with the marker – input-required, its question, the stream ends.
  h.tasks.update(taskId, { status: 'waiting', waitingOn: { on: 'outside', why: 'Absender: Welches Jahr?' } }, INTAKE);
  await streaming;
  const last = statesOf(events).at(-1);
  assert.equal(last?.state, 'TASK_STATE_INPUT_REQUIRED');
  assert.equal(last?.message?.parts[0]?.text, 'Welches Jahr?');
  stop.abort();
});

// ------------------------------------------------------------------------------------------------ identity on another PC

/** A linked PC the intake agent's record came to by sync: the row with its mark, the request – and no kv entry here. */
function linkedPc(options: { mark?: boolean; kv?: boolean } = {}) {
  const h = toolSetup();
  h.org.add(agent(INTAKE, 'A2A-Annahme', options.mark === false ? {} : { template: MARK }));
  if (options.kv) h.db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)', ['a2a', 'intake', INTAKE, 1]);
  const request = h.tasks.create({ title: 'A2A request from KeyA: ask', assigneeKind: 'agent', assigneeId: INTAKE, createdBy: 'system' });
  const s = h.services as RuntimeServices;
  const ctx = { services: s, agent: h.org.require(INTAKE), taskId: request.id, runId: 'run_x', mode: 'general', signal: new AbortController().signal, status: () => {} } as unknown as ToolContext;
  return { ...h, s, request, ctx };
}

test('ID: on a PC without the kv entry the synced mark fences it – gate, engine fence and the turn\'s end', () => {
  const h = linkedPc();
  assert.equal(h.db.get('SELECT 1 FROM kv WHERE ns = ? AND key = ?', ['a2a', 'intake']), undefined, 'no kv entry on this PC');
  for (const name of ['shell.exec', 'files.read', 'secrets.list', 'web.fetch', 'chat.direct', 'agents.update']) {
    refused(intakeLimit(tool(name, 'read'), {}, { summary: name } as never, h.ctx), name);
  }
  refused(intakeLimit(tool('tasks.update', 'write_local'), { id: h.request.id, status: 'waiting', waiting: 'Mara: los' }, { summary: 'Update' } as never, h.ctx), 'a wait on a colleague');
  assert.deepEqual(intake.fencedInput(h.s, INTAKE, { ownTools: true, fence: true } as never), { fenced: true }, 'its turn starts without the engine\'s own tools');
  assert.throws(() => intake.fencedInput(h.s, INTAKE, { ownTools: true } as never), /only on an engine whose own tools can be switched off/);
  assert.equal(intake.isIntakeAgent(h.s, 'ag_tom'), false, 'a colleague is no intake agent');
});

test('ID: a lookup that fails counts as the intake agent – its record or the kv cannot be read', () => {
  const h = linkedPc({ mark: false });
  const broken = (what: 'org' | 'kv') => ({
    ...h.ctx,
    services: {
      ...h.s,
      db: what === 'kv' ? { get: () => { throw new Error('SQLITE_IOERR'); }, all: () => [], run: () => ({ changes: 0 }) } : h.s.db,
      org: what === 'org' ? { get: () => { throw new Error('SQLITE_BUSY'); } } : h.s.org,
      paths: h.s.paths,
    },
  }) as unknown as ToolContext;
  for (const what of ['org', 'kv'] as const) {
    const ctx = broken(what);
    assert.equal(intake.isIntakeAgent(ctx.services, INTAKE), true, `${what}: unclear is "yes"`);
    refused(intakeLimit(tool('shell.exec', 'read'), { command: 'whoami' }, { summary: 'shell' } as never, ctx), `${what}: shell.exec`);
  }
});

test('ID: ensureIntake takes the marked agent the sync brought instead of making a second one, and marks one it makes', () => {
  const h = harness();
  const repo = new AgentRepo(h.db);
  const made: string[] = [];
  const org = {
    get: (id: string) => repo.get(id),
    create: (input: { name: string }) => { const row = agent(`ag_made${made.length + 1}`, input.name, { createdAt: h.clock.now() }); repo.save(row); made.push(row.id); return repo.get(row.id)!; },
  };
  const s = { db: h.db, org, clock: h.clock, bus: h.bus } as unknown as RuntimeServices;

  repo.save(agent('ag_synced', 'A2A-Annahme', { template: MARK, createdAt: 1 }));
  assert.equal(intake.ensureIntake(s), 'ag_synced', 'the synced, marked agent');
  assert.deepEqual(made, [], 'no second intake agent');
  assert.equal(intake.intakeAgentId(s), 'ag_synced', 'this PC\'s kv names it now');

  h.db.run('UPDATE agents SET archived_at = 5 WHERE id = ?', ['ag_synced']);
  h.db.run('DELETE FROM kv WHERE ns = ? AND key = ?', ['a2a', 'intake']);
  const fresh = intake.ensureIntake(s);
  assert.deepEqual(made, [fresh], 'made one');
  assert.equal(repo.get(fresh)?.template, MARK, 'the new agent carries the mark in its synced row');
  h.db.run('DELETE FROM kv WHERE ns = ? AND key = ?', ['a2a', 'intake']);
  assert.equal(intake.isIntakeAgent(s, fresh), true, 'recognised without the kv');
});

// ------------------------------------------------------------------------------------------------ routing: company and PC

const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-a2a-identity-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

function routed(options: { kv?: boolean } = {}) {
  const h = linkedPc(options);
  const first = path.join(tmp, 'Autark');
  const dir = path.join(tmp, 'Autark Companies');
  mkdirSync(first, { recursive: true });
  writeFileSync(path.join(first, 'settings.json'), '{ "profile": { "company": "Probe Lab" } }');
  mkdirSync(path.join(dir, 'company-2'), { recursive: true });
  writeFileSync(path.join(dir, 'company-2', 'settings.json'), '{ "profile": { "company": "Side Shop" } }');
  h.s.host = { app: { dataDir: first, companies: { first, dir } } } as unknown as RuntimeServices['host'];
  h.s.devices = {
    self: () => ({ id: 'dev_self' }),
    list: () => [{ id: 'dev_self', n: 1, name: 'this-pc', kind: 'pc', status: 'online', self: true }, { id: 'dev_other', n: 2, name: 'office-pc', kind: 'pc', status: 'online', self: false }],
    online: () => true,
  } as unknown as RuntimeServices['devices'];
  const registry = new Registry({ services: () => h.s });
  h.s.tools = registry;
  const ran: unknown[] = [];
  const list: Partial<ToolDef> = { inputSchema: { type: 'object', properties: { id: { type: 'string' } }, additionalProperties: false }, run: async (args) => { ran.push(args); return { content: [{ type: 'text', text: 'listed' }] }; } };
  registry.register(tool('tasks.list', 'read', list));
  registry.register(tool('knowledge.find', 'read', { ...list, remote: true }));
  const base = { agent: h.org.require(INTAKE), runId: 'run_x', taskId: h.request.id, mode: 'general', signal: new AbortController().signal, status: () => {} } as unknown as Omit<ToolContext, 'services'>;
  return { ...h, registry, ran, base };
}

test('Route: a call of the intake agent with company – in its arguments or tools.call\'s own – is refused on the resolved company', async () => {
  for (const kv of [true, false]) {
    const h = routed({ kv });
    const inArgs = await h.registry.call('tasks.list', { id: h.request.id, company: 'Side Shop' }, h.base, `c_args_${kv}`);
    assert.ok(inArgs.isError);
    assert.match(textOf(inArgs), /^Refused: the A2A intake agent.*no other PCs or companies/s, `in its arguments (kv ${kv})`);
    const named = await h.registry.call('tasks.list', { id: h.request.id }, h.base, `c_named_${kv}`, 'side shop');
    assert.match(textOf(named), /^Refused: the A2A intake agent.*no other PCs or companies/s, `tools.call's company (kv ${kv})`);
    assert.deepEqual(h.ran, [], 'nothing ran here');
    const here = await h.registry.call('tasks.list', { id: h.request.id, company: 'this' }, h.base, `c_here_${kv}`);
    assert.equal(textOf(here), 'listed', 'this company: its own call runs');
  }
});

test('Route: a call aimed at a linked PC is refused on a PC without the kv entry too (the mark)', async () => {
  const h = routed({ kv: false });
  const out = await h.registry.call('knowledge.find', { id: 'x', device: 2 }, h.base, 'c_pc');
  assert.match(textOf(out), /^Refused: the A2A intake agent.*no other PCs/s);
  assert.deepEqual(h.ran, []);
});

// ------------------------------------------------------------------------------------------------ knowledge.open: supersedes

function chain() {
  const h = linkedPc({ kv: true });
  const item = (id: string, extra: Record<string, unknown> = {}) => ({ id, scope: 'global', kind: 'note', title: id, body: `body of ${id}`, tags: [], source: { kind: 'agent', trusted: false }, confidence: 0.7, pinned: false, recordedAt: 1, ...extra });
  const items = new Map<string, ReturnType<typeof item>>([
    ['a2a:hours.md', item('a2a:hours.md', { body: 'Mo–Fr 9–17 Uhr' })],
    // memory/a2a/moved.md is gone; its old version (expired) is what get() gives for its id, and a row supersedes that version
    ['a2a:moved.md', item('kn_old', { expiredAt: 2, supersedes: 'a2a:moved.md' })],
    ['kn_inner', item('kn_inner', { scope: 'person', title: 'Interne Konditionen', body: 'Rabatt 40 % für Kunde X (erfunden)', recordedAt: 3, supersedes: 'kn_old' })],
  ]);
  h.db.run(`INSERT INTO knowledge (id, scope, kind, title, body, source, recorded_at, expired_at, supersedes, created_by) VALUES (?, 'global', 'note', 'old', 'old', '{}', 1, 2, ?, 'human')`, ['kn_old', 'a2a:moved.md']);
  h.db.run(`INSERT INTO knowledge (id, scope, kind, title, body, source, recorded_at, supersedes, created_by) VALUES (?, 'person', 'reference', 'Interne Konditionen', 'x', '{}', 3, ?, 'human')`, ['kn_inner', 'kn_old']);
  h.s.knowledge = { get: (id: string) => items.get(id) } as unknown as RuntimeServices['knowledge'];
  h.s.modes = { get: () => undefined } as unknown as RuntimeServices['modes'];
  const open = findTools.find((one) => one.name === 'knowledge.open')!;
  const run = (id: string) => (open as unknown as { run: (a: unknown, c: unknown) => Promise<ToolOutput> }).run({ id }, h.ctx);
  return { ...h, run };
}

test('supersedes: a released id whose chain leads out of memory/a2a/ is refused; a released note opens', async () => {
  const h = chain();
  assert.equal(intakeLimit(tool('knowledge.open', 'read'), { id: 'note:a2a:moved.md' }, { summary: 'Open' } as never, h.ctx), undefined, 'the gate passes the id asked for');
  const led = await h.run('note:a2a:moved.md');
  assert.ok(led.isError, textOf(led));
  assert.doesNotMatch(textOf(led), /Rabatt|Konditionen/, 'nothing of the note it led to');
  assert.match(textOf(led), /^Refused: the A2A intake agent.*memory\/a2a/s);
  const ok = await h.run('note:a2a:hours.md');
  assert.match(textOf(ok), /Mo–Fr 9–17 Uhr/);
});

test('supersedes: the landing check takes files of memory/a2a/ only – no row, no other folder, no traversal', () => {
  const check = (intake as { releasedNoteOpened?: (id: string) => boolean }).releasedNoteOpened;
  assert.equal(typeof check, 'function', 'the opened note is checked');
  for (const id of ['note:a2a:hours.md', 'note:a2a:faq:preise.md', 'note:a2a/hours.md']) assert.equal(check!(id), true, id);
  for (const id of ['note:kn_inner', 'note:pinned:x.md', 'note:company:a2a:x.md', 'note:a2a:..:pinned:x.md', 'note:a2a:x\\..\\..\\pinned.md', 'note:a2a', 'note:a2a:', 'note:a2a:notes', 'ref:a2a:x.md', 'skill:a2a:x.md', 'note:A2A:x.md']) {
    assert.equal(check!(id), false, id);
  }
});
