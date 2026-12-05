// A2A Felix #412 (05.12.2026): a foreign agent's request given to an ordinary colleague – by hand, or by the runtime to the
// successor of an archived intake agent – fences that colleague while the request is unfinished and frees its normal work once
// the request is done or dropped; the agent the request was made for (an old record without the mark, on a PC whose kv does
// not name it) or one that cannot be told apart from it stays fenced after the end. Whether a turn is fenced is decided once,
// at its start, and holds to its end: a request finished, given away or given to the agent while the turn runs changes nothing
// in that turn but a stricter answer. Real TaskService, Org (archive with successor), TurnExecutor with a scripted engine.
// Owns: these assertions only. Never: a real engine, model, sync or second runtime. All names, keys and texts are invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import type { RouteRequest, RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { EngineTurnInput } from '../../../src/runtime/engines/types.ts';
import * as intake from '../../../src/runtime/a2a/intake.ts';
import { intakeLimit } from '../../../src/runtime/security/tool-gate.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { agent } from '../chat/harness.ts';
import { setup as toolSetup, tool } from '../tools/helpers.ts';
import { setup as turnSetup } from '../agents/fixture.ts';
import { makePc, Net } from '../devices/sync-net.ts';

const INTAKE = 'ag_intake';
const MARK = 'a2a-intake';
const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
const refused = (value: string | undefined, label: string) => assert.match(value ?? '', /^Refused: the A2A intake agent/, label);
const free = (value: string | undefined, label: string) => assert.equal(value, undefined, label);

type Tasks = { create: (input: never) => { id: string }; give: (id: string, to: string, by: string) => Promise<unknown>; finish: (id: string, input: never, by: string) => unknown; undo: (id: string, by: string) => unknown };
/** A foreign agent's request as core.ts make() writes it: top-level, by the system, origin a2a:<key>, straight to its owner. */
const requestFor = (tasks: Tasks, owner: string) => tasks.create({ title: 'A2A request from KeyA: ask', createdBy: SYSTEM_ID, origin: { source: 'a2a:key_a', label: 'A2A agent KeyA' }, assigneeKind: 'agent', assigneeId: owner } as never);
const finish = (tasks: Tasks, id: string, by: string, status: 'done' | 'dropped' = 'done') => tasks.finish(id, { status, summary: 'Wir haben werktags von 9 bis 17 Uhr offen.' } as never, by);
const ctxOf = (s: RuntimeServices, agentId: string, taskId: string | undefined, runId: string) =>
  ({ services: s, agent: { id: agentId, name: agentId }, taskId, runId, mode: 'general', signal: new AbortController().signal, status: () => {} }) as unknown as ToolContext;
const shell = (ctx: ToolContext) => intakeLimit(tool('shell.exec', 'read'), { command: 'whoami' }, { summary: 'shell' } as never, ctx);

/** One PC: the intake agent (marked, or an old record without the mark and without this PC's kv entry) and two colleagues. */
function office(options: { old?: boolean } = {}) {
  const h = toolSetup();
  h.org.add(agent(INTAKE, 'A2A-Annahme', options.old ? {} : { template: MARK }));
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_mara', 'Mara'));
  const s = h.services as RuntimeServices;
  return { ...h, s, tasks: h.tasks as unknown as Tasks };
}

// ------------------------------------------------------------------------------------------------ who stays fenced

test('#412 manual hand-over: the colleague the person gives a request to is fenced while it is open and free once it is done', async () => {
  const h = office();
  const ask = requestFor(h.tasks, INTAKE);
  await h.tasks.give(ask.id, 'ag_tom', HUMAN_ID);
  assert.equal(intake.isIntakeAgent(h.s, 'ag_tom'), true, 'open request: Tom is fenced');
  refused(shell(ctxOf(h.s, 'ag_tom', ask.id, 'run_open')), 'open request: shell.exec');
  finish(h.tasks, ask.id, 'ag_tom');
  assert.equal(intake.isIntakeAgent(h.s, 'ag_tom'), false, 'done: Tom is an ordinary colleague again');
  free(shell(ctxOf(h.s, 'ag_tom', undefined, 'run_after')), 'done: his normal work runs unfenced');
  assert.deepEqual(intake.fencedInput(h.s, 'ag_tom', { ownTools: true } as never, 'run_after'), {}, 'done: his engine keeps its own tools');
  assert.equal(intake.isIntakeAgent(h.s, INTAKE), true, 'the marked intake agent stays fenced');

  const second = requestFor(h.tasks, INTAKE);
  await h.tasks.give(second.id, 'ag_tom', HUMAN_ID);
  finish(h.tasks, second.id, 'ag_tom', 'dropped');
  assert.equal(intake.isIntakeAgent(h.s, 'ag_tom'), false, 'dropped counts as finished too');
});

test('#412 archive successor: the successor gets the open request – fenced while it is open, free once it is done; the mark is not handed on', async () => {
  const net = new Net();
  const pc = makePc(net, 'dev_a');
  const org = new Org({ db: pc.h.db, bus: pc.h.bus, clock: pc.h.clock, templatesDir: path.join(RESOURCES, 'agents') });
  (pc.h.services as { org: unknown }).org = org;
  const s = pc.h.services as RuntimeServices;
  const tasks = pc.h.tasks as unknown as Tasks;
  for (const old of [false, true]) {
    const id = old ? org.create({ name: 'A2A-Annahme', role: 'Annahme für Aufträge fremder Agenten (A2A)', createdBy: HUMAN_ID }).id : intake.ensureIntake(s);
    const successor = org.create({ name: old ? 'Pia' : 'Mara', role: 'Fachfrage', createdBy: HUMAN_ID }).id;
    const ask = requestFor(tasks, id);
    const answered = requestFor(tasks, id);
    finish(tasks, answered.id, id);
    org.archive(id, { successorId: successor });
    const moved = pc.h.tasks.get(ask.id);
    assert.equal(moved?.assigneeId, successor, `${old ? 'old record' : 'marked'}: the open request went to the successor`);
    assert.equal(moved?.assignedBy, SYSTEM_ID, 'given by the runtime');
    assert.equal(pc.h.tasks.get(answered.id)?.assigneeId, id, 'the finished one stays with the archived agent');
    assert.equal(pc.h.db.get<{ template: string | null }>('SELECT template FROM agents WHERE id = ?', [successor])?.template ?? null, null, 'the successor carries no mark');
    assert.equal(intake.isIntakeAgent(s, successor), true, 'open request: the successor is fenced');
    finish(tasks, ask.id, successor);
    assert.equal(intake.isIntakeAgent(s, successor), false, 'done: the successor is free');
    free(shell(ctxOf(s, successor, undefined, 'run_successor')), 'done: shell.exec is the gate\'s ordinary business again');
    // The start's reconcile (real rows): the old record, which still holds a request never given, is named unclear; the successor is not.
    const { unclear } = intake.reconcileIntake(s);
    assert.equal(unclear.includes(successor), false, 'the successor is not named at the start');
    assert.equal(unclear.includes(id), old, old ? 'the old record stays unclear (fenced)' : 'the marked one needs no naming');
    assert.equal(intake.isIntakeAgent(s, id), true, 'the archived intake agent itself stays fenced');
  }
});

test('#412 the original intake agent stays fenced after its request ends – an old record without the mark, on a PC whose kv does not name it', async () => {
  const h = office({ old: true });
  assert.equal(h.db.get('SELECT 1 FROM kv WHERE ns = ? AND key = ?', ['a2a', 'intake']), undefined, 'no kv entry on this PC');
  const ask = requestFor(h.tasks, INTAKE);
  finish(h.tasks, ask.id, INTAKE);
  assert.equal(intake.isIntakeAgent(h.s, INTAKE), true, 'a request never given: it was made for this agent');
  refused(shell(ctxOf(h.s, INTAKE, undefined, 'run_old')), 'shell.exec');
  assert.deepEqual(intake.fencedInput(h.s, INTAKE, { ownTools: true, fence: true } as never, 'run_old'), { fenced: true });
});

test('#412 an owner that cannot be told apart from the original stays fenced: a request it got back by an undo', async () => {
  const h = office({ old: true });
  const ask = requestFor(h.tasks, INTAKE);
  await h.tasks.give(ask.id, 'ag_tom', HUMAN_ID);
  h.tasks.undo(ask.id, HUMAN_ID);
  const back = h.s.tasks.get(ask.id);
  assert.equal(back?.assigneeId, INTAKE, 'the undo gave it back');
  assert.equal(back?.assignedBy, HUMAN_ID, 'and left the giver standing – the giver alone cannot tell');
  finish(h.tasks, ask.id, INTAKE);
  assert.equal(intake.isIntakeAgent(h.s, INTAKE), true, 'its change log shows it held the request before the give');
  assert.equal(intake.isIntakeAgent(h.s, 'ag_tom'), false, 'Tom holds no request');
});

test('#412 a request row that cannot be read fences, as before', async () => {
  const h = office();
  const ask = requestFor(h.tasks, INTAKE);
  await h.tasks.give(ask.id, 'ag_tom', HUMAN_ID);
  finish(h.tasks, ask.id, 'ag_tom');
  h.db.run('UPDATE tasks SET ledger = ? WHERE id = ?', ['{not json', ask.id]);
  assert.equal(intake.isIntakeAgent(h.s, 'ag_tom'), true, 'an unreadable change log is "unclear"');
});

// ------------------------------------------------------------------------------------------------ the turn keeps its answer

/** A turn of Tom through the real executor: the script runs inside the engine call, the router records what it was asked. */
function turns() {
  const h = turnSetup({ fence: true });
  h.org.add(agent(INTAKE, 'A2A-Annahme', { template: MARK }));
  h.org.add(agent('ag_mara', 'Mara'));
  const s = h.services as RuntimeServices;
  const routed: RouteRequest[] = [];
  Object.assign(h.services, { router: { route: async (request: RouteRequest) => { routed.push(request); return h.route; } } });
  const tasks = h.tasks as unknown as Tasks;
  const inputs: EngineTurnInput[] = [];
  const block = () => `<chat to="${h.chat.id}">Erledigt, die Antwort steht im Ergebnis.</chat>`;
  const run = (runId: string, during: (input: EngineTurnInput) => Promise<void> | void = () => undefined, text = block()) => {
    h.state.script = async (input) => { inputs.push(input); await during(input); return { text, stop: 'done' }; };
    return new TurnExecutor(() => h.services).execute(h.request({ runId }));
  };
  const tomSaid = () => h.chats.messages(h.chat.id, { limit: 50 }).filter((line) => line.authorId === h.tom.id && line.kind === 'text').length;
  return { ...h, s, tasks, routed, inputs, run, tomSaid };
}

test('#412 mid-turn: a turn that began fenced stays fenced after its request is finished in it – engine, gate, router, outbox – and the next turn is free', async () => {
  const h = turns();
  const ask = requestFor(h.tasks, INTAKE);
  await h.tasks.give(ask.id, h.tom.id, HUMAN_ID);
  const seen: Array<string | undefined> = [];
  await h.run('run_a2a', (input) => {
    finish(h.tasks, ask.id, h.tom.id);
    assert.equal(intake.isIntakeAgent(h.s, h.tom.id), false, 'the request is done: Tom as such is free');
    seen.push(shell(ctxOf(h.s, h.tom.id, undefined, input.runId)));
    assert.equal(intake.turnFenced(h.s, h.tom.id, input.runId), true, 'this turn keeps its fence');
  });
  assert.equal(h.inputs[0].fenced, true, 'the engine started without its own tools');
  assert.equal(h.routed[0].fenced, true, 'the router was told (a failover keeps to fenceable engines)');
  refused(seen[0], 'a gated call after the request ended, in the same turn');
  assert.equal(h.tomSaid(), 0, 'the fenced turn\'s <chat> block to the person\'s chat was not posted');
  assert.equal(intake.turnFenced(h.s, h.tom.id, 'run_a2a'), false, 'the run ended: its answer went');

  await h.run('run_next');
  assert.equal(h.inputs[1].fenced, undefined, 'the next turn starts with the engine\'s own tools');
  assert.equal(h.routed[1].fenced, undefined);
  assert.ok(h.tomSaid() >= 1, 'and its <chat> block posts as usual');
});

test('#412 mid-turn: a fenced turn whose request is given away in it stays fenced to its end', async () => {
  const h = turns();
  const ask = requestFor(h.tasks, INTAKE);
  await h.tasks.give(ask.id, h.tom.id, HUMAN_ID);
  const seen: Array<string | undefined> = [];
  await h.run('run_moved', async (input) => {
    await h.tasks.give(ask.id, 'ag_mara', HUMAN_ID);
    assert.equal(intake.isIntakeAgent(h.s, h.tom.id), false, 'Tom holds no request any more');
    seen.push(shell(ctxOf(h.s, h.tom.id, undefined, input.runId)));
    seen.push(intakeLimit(tool('tasks.list', 'read'), { who: 'all' }, { summary: 'list' } as never, ctxOf(h.s, h.tom.id, undefined, input.runId)));
  });
  assert.equal(h.inputs[0].fenced, true);
  refused(seen[0], 'shell.exec after the request moved on');
  refused(seen[1], 'tasks.list of everyone after the request moved on');
  assert.equal(intake.isIntakeAgent(h.s, 'ag_mara'), true, 'Mara holds it open now');
});

test('#412 mid-turn: a request given to a colleague whose turn began open fences the rest of that turn – every call – and the next turn begins fenced', async () => {
  const h = turns();
  const ask = requestFor(h.tasks, INTAKE);
  const seen: Array<string | undefined> = [];
  await h.run('run_normal', async (input) => {
    seen.push(shell(ctxOf(h.s, h.tom.id, undefined, input.runId)));
    await h.tasks.give(ask.id, h.tom.id, HUMAN_ID);
    seen.push(shell(ctxOf(h.s, h.tom.id, undefined, input.runId)));
    seen.push(intakeLimit(tool('tasks.list', 'read'), { id: ask.id }, { summary: 'list' } as never, ctxOf(h.s, h.tom.id, ask.id, input.runId)));
    assert.equal(intake.turnBeganOpen(h.tom.id, input.runId), true);
  });
  assert.equal(h.inputs[0].fenced, undefined, 'it began with the engine\'s own tools');
  free(seen[0], 'before the give: his ordinary work');
  refused(seen[1], 'after the give: shell.exec');
  assert.match(seen[2] ?? '', /became mine while this turn ran with tools of its own/, 'even reading the request waits for the next turn');
  assert.equal(h.tomSaid(), 0, 'its <chat> block after the give is not posted either');

  await h.run('run_request');
  assert.equal(h.inputs[1].fenced, true, 'the next turn begins fenced while the request is open');
  assert.equal(intake.turnBeganOpen(h.tom.id, 'run_request'), false);
});
