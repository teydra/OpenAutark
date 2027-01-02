// Einfach-Runde 2, point 24 (30.11.2026): a tool call from a linked PC (devices/tools.ts runRemoteTool) and one from
// another company on this PC (builtin/companies.ts runCompanyTool) go through the registry's one pipeline
// (registry.callAsGuest, tools/guest.ts) like a call of this runtime's own agent: the same call through every door has
// its arguments coerced, an idempotency key (a resend gets its result, the tool runs once) and a journal entry – a
// guest's in one guest run here per caller run, written 'done' and never 'running', with the guest as its origin. Walk-
// through of the proposal: an agent on the notebook runs shell.exec on this PC – before, no journal, no idempotency,
// no coercion here. A refusal before the tool runs is journaled and thrown, so the caller knows nothing ran.
// 5.1.22 (24.12.2026): what an agent of a linked PC runs here ends with all agent work here, at the person's "Stop all" as at a
// removal, and its agent reads why. No command is left running here by a guest: its call runs to its end, its sender keeps
// the time (waits/late.ts).
// Owns: these assertions only. Never: a real linked PC, another company's runtime or a real shell.

import { EventEmitter } from 'node:events';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setup, tool } from './helpers.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { guestRunId } from '../../../src/runtime/tools/guest.ts';
import { runRemoteTool } from '../../../src/runtime/devices/tools.ts';
import { runCompanyTool } from '../../../src/runtime/tools/builtin/companies.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { RunRepo } from '../../../src/runtime/store/runs.ts';
import { bindWorkStop, endWork, WorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { CALL_SECONDS } from '../../../src/runtime/waits/late.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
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

/** The rig with the person's stop of all agent work, and a shell.exec that runs until its signal ends it (`throws`: it fails then). */
function stopRig() {
  const { h, services, registry, journal } = rig();
  Object.assign(services.dispatcher, { setHalted() {}, haltAll: () => ({ runIds: [] }) });
  const stop = new WorkStop({ services: () => services });
  bindWorkStop(services, stop);
  const began: string[] = [];
  registry.register(tool('files.long', 'write_local', {
    remote: true,
    inputSchema: { type: 'object', properties: { command: { type: 'string' }, throws: { type: 'boolean' } }, additionalProperties: false },
    run: (args, ctx: ToolContext) => new Promise<ToolOutput>((resolve, reject) => {
      began.push(String(args.command));
      if (args.command === 'quick') return resolve({ content: [{ type: 'text', text: 'done' }] });
      ctx.signal.addEventListener('abort', () => (args.throws ? reject(new Error('cut')) : resolve({ content: [{ type: 'text', text: 'half of it' }] })), { once: true });
    }),
  }));
  let calls = 0;
  const call = (args: Record<string, unknown>, name = 'files.long') => ({ name, args, agentId: 'ag_far', agentName: 'Lena', runId: 'run_far', callId: `s${++calls}`, mode: 'general', from: 'Side Shop' });
  const states: boolean[] = [];
  h.bus.on('work.state', (state) => states.push(state.working === true));
  return { h, services, registry, journal, stop, began, call, states };
}
const turnOver = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

test('5.1.22: the person\'s "Stop all" ends what a linked PC runs here, and its agent reads why', async () => {
  const { services, stop, call, states } = stopRig();
  const kept = runRemoteTool(services, call({ command: 'build' }), 'dev_note', signal());
  const failed = runRemoteTool(services, call({ command: 'test', throws: true }), 'dev_note', signal());
  await turnOver();
  assert.equal(stop.working, true, 'it counts as agent work here, so the shortcut is there to stop it');
  stop.stop();
  assert.equal(textOf(await kept), 'On Desk, the person had stopped all agent work while this ran, so it may have ended early.\nhalf of it');
  await assert.rejects(failed, (error: Error & { code?: string }) => error.code === 'cancelled' && error.message === 'On Desk, the person had stopped all agent work while this ran, so it may have ended early.');
  assert.equal(stop.working, false);
  assert.equal(states[0], true);
  assert.equal(states.at(-1), false);
});

test('5.1.22: while all is stopped a linked PC\'s call runs nothing and says so; after the Resume it runs', async () => {
  const { services, stop, began, call, journal } = stopRig();
  stop.stop();
  await assert.rejects(runRemoteTool(services, call({ command: 'quick' }), 'dev_note', signal()),
    (error: Error & { code?: string }) => error.code === 'forbidden' && error.message === 'Nothing ran here: the person had stopped all agent work.');
  assert.deepEqual(began, []);
  assert.deepEqual(journal(guestRunId({ runId: 'run_far' }, { kind: 'pc', id: 'dev_note' })).map((item) => item.kind), ['tool_call', 'tool_result'], 'the refusal is journaled');
  stop.resume();
  assert.equal(textOf(await runRemoteTool(services, call({ command: 'quick' }), 'dev_note', signal())), 'done');
});

test('5.1.22: a call that was done before the stop and is sent again gets its whole result, without a word of a stop', async () => {
  const { services, stop, began, call } = stopRig();
  const once = call({ command: 'quick' });
  assert.equal(textOf(await runRemoteTool(services, once, 'dev_note', signal())), 'done');
  stop.stop();
  assert.equal(textOf(await runRemoteTool(services, once, 'dev_note', signal())), 'done');
  assert.deepEqual(began, ['quick'], 'it ran once');
});

test('5.1.22: a removal of this PC ends it with that reason, its own caller\'s Stop adds none, and another company\'s call is not in it', async () => {
  const { services, stop, call } = stopRig();
  const removed = runRemoteTool(services, call({ command: 'build' }), 'dev_note', signal());
  await turnOver();
  endWork(services, 'This device was removed from the company.');
  assert.match(textOf(await removed), /^On Desk, this device was removed from the company while this ran, so it may have ended early\.\nhalf of it$/);

  const caller = new AbortController();
  const own = runRemoteTool(services, call({ command: 'build' }), 'dev_note', caller.signal);
  await turnOver();
  caller.abort();
  assert.equal(textOf(await own), 'half of it');
  await assert.rejects(runRemoteTool(services, call({ command: 'quick' }), 'dev_note', caller.signal), /Nothing ran here: the call was stopped before\./);

  const other = new AbortController();
  let over = false;
  const company = runCompanyTool(services, call({ command: 'build' }), other.signal).finally(() => { over = true; });
  await turnOver();
  stop.stop();
  await turnOver();
  assert.equal(over, false, 'that company has its own stop');
  other.abort();
  await company;
});

/** shell.exec as `shell.long`, over processes that run until they are ended. */
function longShell(registry: Registry) {
  const signals: AbortSignal[] = [];
  const shell = fileTools({ shell: (_command, options) => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: null, kill: () => true });
    options.signal?.addEventListener('abort', () => child.emit('close', null), { once: true });
    signals.push(options.signal!);
    return child as never;
  } }).find((item) => item.name === 'shell.exec')!;
  registry.register({ ...shell, name: 'shell.long' });
  return signals;
}
/** Whether a call has its answer. */
function answered(call: Promise<unknown>) {
  const state = { over: false };
  call.then(() => { state.over = true; }, () => { state.over = true; });
  return state;
}

test('5.1.22: a command a linked PC\'s call runs here stays in that call, however long, and ends at "Stop all"', async (t: TestContext) => {
  const { services, registry, stop, call } = stopRig();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const signals = longShell(registry);
  const answer = runRemoteTool(services, call({ command: 'npm test' }, 'shell.long'), 'dev_note', signal());
  const state = answered(answer);
  await turnOver();
  t.mock.timers.tick(CALL_SECONDS * 2000);
  await turnOver();
  assert.equal(state.over, false, 'the PC that sent it keeps the time');
  assert.deepEqual([signals.length, signals[0].aborted], [1, false]);
  stop.stop();
  assert.equal(signals[0].aborted, true);
  assert.match(textOf(await answer), /^On Desk, the person had stopped all agent work while this ran, so it may have ended early\./);
});

test('1.1.114: what an agent of another company ran here never counts as the work of the agent here with its id', async () => {
  const { h, services, runs } = rig();
  await runCompanyTool(services, { name: 'shell.exec', args: ARGS, agentId: 'ag_tom', agentName: 'Jonas', runId: 'run_b', callId: 'k1', from: 'Side Shop' }, signal());
  const guestRun = runs.get(guestRunId({ runId: 'run_b' }, { kind: 'company', id: 'Side Shop' }))!;
  assert.equal(guestRun.agentId, 'company:Side Shop:ag_tom');
  // One written before the fix, under the bare id.
  runs.guestRun({ id: 'run_g_old', agentId: 'ag_tom', trigger: 'event', origin: { source: 'company:Side Shop', label: 'Jonas in Side Shop' }, summary: 'Tool calls' });
  const repo = new RunRepo(h.db);
  assert.equal(repo.get('run_g_old')?.agentId, 'ag_tom');
  assert.deepEqual(repo.listByAgent('ag_tom', 10).map((run) => run.id), ['run_own']);
});

test('1.1.114: a command another company\'s call runs here stays in that call, also with background, and no agent of the same id reaches across', async (t: TestContext) => {
  const { h, services, registry, stop, call } = stopRig();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const signals = longShell(registry);
  const connection = new AbortController();
  const company = runCompanyTool(services, call({ command: 'npm test', background: true }, 'shell.long'), connection.signal);
  const state = answered(company);
  await turnOver();
  t.mock.timers.tick(CALL_SECONDS * 2000);
  await turnOver();
  assert.equal(state.over, false, 'the company that sent it keeps the time');
  assert.deepEqual([signals.length, signals[0].aborted], [1, false]);

  // A command of the agent here, left running.
  const started = registry.call('shell.long', { command: 'npm start', background: true }, { agent: h.org.require('ag_tom'), runId: 'run_own', mode: 'general', signal: signal(), status: () => {} }, 'own1');
  await turnOver();
  t.mock.timers.tick(2000);
  await turnOver();
  const id = /as (bg_\w+)/.exec(textOf(await started))![1];
  // An agent of another company with the same id.
  for (const [args, said] of [[{ stop: id }, `Nothing of mine runs as ${id} now.`], [{ wait: id }, `Nothing of mine runs here as ${id}`]] as const) {
    const other = await runCompanyTool(services, { ...call(args, 'shell.long'), agentId: 'ag_tom' }, signal());
    assert.ok(textOf(other).startsWith(said), textOf(other));
  }
  assert.deepEqual(signals.map((one) => one.aborted), [false, false]);

  stop.stop();
  assert.deepEqual(signals.map((one) => one.aborted), [false, true], 'what runs here for this company ends; that company has its own stop');
  connection.abort(); // that company stops its call
  assert.equal(signals[0].aborted, true);
  await company;
});
