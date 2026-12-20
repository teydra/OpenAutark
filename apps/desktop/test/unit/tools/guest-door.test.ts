// Einfach-Runde 2, point 24 (30.11.2026): a tool call from a linked PC (devices/tools.ts runRemoteTool) and one from
// another company on this PC (builtin/companies.ts runCompanyTool) go through the registry's one pipeline
// (registry.callAsGuest, tools/guest.ts) like a call of this runtime's own agent: the same call through every door has
// its arguments coerced, an idempotency key (a resend gets its result, the tool runs once) and a journal entry – a
// guest's in one guest run here per caller run, written 'done' and never 'running', with the guest as its origin. Walk-
// through of the proposal: an agent on the notebook runs shell.exec on this PC – before, no journal, no idempotency,
// no coercion here. A refusal before the tool runs is journaled and thrown, so the caller knows nothing ran.
// Owns: these assertions only. Never: a real linked PC, another company's runtime or a real shell.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, tool } from './helpers.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { guestRunId } from '../../../src/runtime/tools/guest.ts';
import { runRemoteTool } from '../../../src/runtime/devices/tools.ts';
import { runCompanyTool } from '../../../src/runtime/tools/builtin/companies.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import type { Run } from '../../../src/shared/model/runs.ts';

const GENERAL = { key: 'general', name: 'General', description: '', skills: [], tools: ['*'], category: 'chat', instructions: '' } as unknown as ModeInfo;
const textOf = (output: ToolOutput) => output.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

function rig() {
  const h = setup();
  const services = h.services as RuntimeServices;
  const runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  services.runs = runs as unknown as RuntimeServices['runs'];
  services.modes = { get: () => GENERAL } as unknown as RuntimeServices['modes'];
  services.devices = { self: () => ({ id: 'dev_desk', name: 'Desk' }), list: () => [{ id: 'dev_desk', name: 'Desk', kind: 'pc', status: 'online', self: true, n: 1 }, { id: 'dev_note', name: 'Notebook', kind: 'pc', status: 'online', self: false, n: 2 }] } as unknown as RuntimeServices['devices'];
  const registry = new Registry({ services: () => services });
  services.tools = registry;
  const ran: Array<{ args: Record<string, unknown>; agent: string; runId: string; fromPc?: string }> = [];
  registry.register(tool('shell.exec', 'write_local', {
    remote: true,
    inputSchema: { type: 'object', properties: { command: { type: 'string', minLength: 1 }, timeoutSeconds: { type: 'integer', minimum: 1 } }, required: ['command'], additionalProperties: false },
    describe: (args) => ({ summary: `Run ${String(args.command)}`, reversible: false, external: true }),
    run: async (args, ctx: ToolContext) => { ran.push({ args, agent: ctx.agent.name, runId: ctx.runId, fromPc: ctx.fromPc }); return { content: [{ type: 'text', text: `ran ${String(args.command)} #${ran.length}` }], structured: { exit: 0 } }; },
  }));
  runs.start({ id: 'run_own', agentId: 'ag_tom', conversationId: h.chat.id, trigger: 'message' });
  const upserts: Run[] = [];
  h.bus.on('run.upserted', (run: Run) => upserts.push(run));
  const journal = (runId: string) => runs.items(runId).map((item) => ({ kind: item.kind, name: item.name, idemKey: item.idemKey, args: (item.data as { args?: string }).args }));
  return { h, services, registry, runs, ran, upserts, journal };
}

const signal = () => new AbortController().signal;
const ARGS = { command: 'npm test', timeoutSeconds: '30' }; // "30" where an integer fits: coerced at every door

test('the same call through every door: coerced arguments, an idempotency key and a journal entry', async () => {
  const { h, registry, runs, ran, upserts, journal } = rig();

  // This runtime's own agent.
  const own = await registry.call('shell.exec', ARGS, { agent: h.org.require('ag_tom'), runId: 'run_own', mode: 'general', signal: signal(), status: () => {} }, 'c1');
  assert.equal(textOf(own), 'ran npm test #1');
  assert.deepEqual(journal('run_own').map((item) => [item.kind, item.idemKey]), [['tool_call', 'run_own:c1'], ['tool_result', 'run_own:c1:result']]);

  // An agent on the notebook runs shell.exec here (the proposal's walk-through).
  const fromPc = { name: 'shell.exec', args: ARGS, agentId: 'ag_far', agentName: 'Lena', runId: 'run_far', callId: 'c1', mode: 'general' };
  const pc = await runRemoteTool(h.services as RuntimeServices, fromPc, 'dev_note', signal());
  assert.equal(textOf(pc), 'ran npm test #2');
  const pcRun = guestRunId({ runId: 'run_far' }, { kind: 'pc', id: 'dev_note' });
  assert.deepEqual(journal(pcRun).map((item) => [item.kind, item.name, item.idemKey]), [['tool_call', 'shell.exec', `${pcRun}:c1`], ['tool_result', 'shell.exec', `${pcRun}:c1:result`]], 'journaled here, in the guest run');
  assert.deepEqual(JSON.parse(String(journal(pcRun)[0].args)), { command: 'npm test', timeoutSeconds: 30 });
  const again = await runRemoteTool(h.services as RuntimeServices, fromPc, 'dev_note', signal());
  assert.equal(textOf(again), 'ran npm test #2', 'a resend of the same call gets its result');

  // An agent of another company on this PC.
  const fromCompany = { name: 'shell.exec', args: ARGS, agentId: 'ag_other', agentName: 'Jonas', runId: 'run_b', callId: 'k1', from: 'Side Shop' };
  const company = await runCompanyTool(h.services as RuntimeServices, fromCompany, signal());
  assert.equal(textOf(company), 'ran npm test #3');
  assert.equal(company.structured, undefined, 'another company gets the text parts, not the structured one');
  assert.equal((await runCompanyTool(h.services as RuntimeServices, fromCompany, signal())).isError, undefined);
  const companyRun = guestRunId({ runId: 'run_b' }, { kind: 'company', id: 'Side Shop' });
  assert.deepEqual(journal(companyRun).map((item) => item.idemKey), [`${companyRun}:k1`, `${companyRun}:k1:result`]);

  assert.equal(ran.length, 3, 'one run per call, a resend runs nothing');
  for (const entry of ran) assert.deepEqual(entry.args, { command: 'npm test', timeoutSeconds: 30 }, 'coerced at every door');
  assert.deepEqual(ran.map((entry) => [entry.agent, entry.fromPc]), [['Tom', undefined], ['Lena (Notebook)', 'Notebook'], ['Jonas (Side Shop)', undefined]]);
  assert.deepEqual([ran[1].runId, ran[2].runId], [pcRun, companyRun], 'the tool runs in the guest run');

  const pcGuest = runs.get(pcRun)!;
  assert.deepEqual([pcGuest.status, pcGuest.agentId, pcGuest.origin], ['done', 'ag_far', { source: 'pc:dev_note', label: 'Lena on Notebook' }]);
  assert.match(pcGuest.summary ?? '', /run_far/, 'the caller\'s run is named');
  assert.ok(!upserts.some((run) => run.id === pcRun && run.status === 'running'), 'a guest run is never running here (no busy agent)');
  const call = runs.items(pcRun)[0];
  assert.equal(call.effectStatus, 'confirmed', 'an external effect is settled in the journal here too');
});

test('a guest call without a call id (an older caller) is journaled all the same and never matches another', async () => {
  const { h, ran, journal } = rig();
  const old = { name: 'shell.exec', args: { command: 'dir' }, agentId: 'ag_far', runId: 'run_old' };
  await runRemoteTool(h.services as RuntimeServices, old, 'dev_note', signal());
  await runRemoteTool(h.services as RuntimeServices, old, 'dev_note', signal());
  assert.equal(ran.length, 2);
  const items = journal(guestRunId({ runId: 'run_old' }, { kind: 'pc', id: 'dev_note' }));
  assert.equal(items.filter((item) => item.kind === 'tool_call').length, 2);
  assert.equal(new Set(items.map((item) => item.idemKey)).size, 4);
});

test('a guest refusal before the tool runs is journaled and thrown: nothing ran', async () => {
  const { h, ran, journal } = rig();
  const services = h.services as RuntimeServices;
  await assert.rejects(runRemoteTool(services, { name: 'shell.exec', args: {}, agentId: 'ag_far', runId: 'run_bad', callId: 'b1' }, 'dev_note', signal()),
    (error: Error & { code?: string }) => error.code === 'bad_request' && /^Invalid arguments for shell\.exec/.test(error.message));
  const bad = journal(guestRunId({ runId: 'run_bad' }, { kind: 'pc', id: 'dev_note' }));
  assert.deepEqual(bad.map((item) => item.kind), ['tool_call', 'tool_result'], 'the refusal is journaled');
  await assert.rejects(runRemoteTool(services, { name: 'no.such', args: {}, agentId: 'ag_far', runId: 'run_bad', callId: 'b2' }, 'dev_note', signal()), /no\.such does not run on another PC/);
  await assert.rejects(runCompanyTool(services, { name: 'shell.exec', args: { command: 'x', device: 2 }, agentId: 'ag_x', runId: 'run_x', from: 'Side Shop' }, signal()), /runs on this PC, so it takes no other device/);
  const here = await runCompanyTool(services, { name: 'shell.exec', args: { command: 'x', device: 1 }, agentId: 'ag_x', runId: 'run_x', from: 'Side Shop' }, signal());
  assert.equal(textOf(here), 'ran x #1', 'this PC by its number (identity-sync P4) is no other one');
  assert.equal(ran.length, 1);
});

test('a refused guest tools.call journals the keys its target declares, also under an old name and its old fields', async () => {
  const { h, registry, journal } = rig();
  registry.register(tool('files.peek', 'read', { replaces: { 'files.glance': (args) => args }, oldFields: { file: 'path' }, inputSchema: { type: 'object', properties: { path: { type: 'string' } }, additionalProperties: false } }));
  const call = { name: 'tools.call', args: { name: 'files.glance', args: { file: 'C:/notes.txt', stray: 'x' } }, agentId: 'ag_far', runId: 'run_wrap', callId: 'w1' };
  await assert.rejects(runRemoteTool(h.services as RuntimeServices, call, 'dev_note', signal()), /tools\.call does not run on another PC/);
  const items = journal(guestRunId({ runId: 'run_wrap' }, { kind: 'pc', id: 'dev_note' }));
  assert.deepEqual(JSON.parse(String(items[0].args)), { path: 'C:/notes.txt' }, 'today\'s field, nothing the schema does not know');
});