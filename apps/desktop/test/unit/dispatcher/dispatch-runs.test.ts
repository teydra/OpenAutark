// Tests for the parts split out of the dispatcher (23.10. code size hygiene): the running turns
// (agents/dispatch-runs.ts – the executor runs a microtask after start, the wakes are settled done
// or released, the freed slot is handed on (keeping awake follows the activity event: day/keep-awake.ts), a crashed turn
// closes its run, live notes and activity rows, hooks of another run change nothing), the abort
// kinds (the first kind decides, a Stop after an urgent cut makes it a stop, a shutdown keeps the
// wakes, an urgent abort leaves a deferred boundary action). The slot FIFO (dispatch-slots.ts) is gone since 07.11.2026.
// The dispatcher's own behaviour stays covered by dispatcher.test.ts and its siblings.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abortTurn, runEntry, RunningTurns, type RunEntry } from '../../../src/runtime/agents/dispatch-runs.ts';
import { groupWakes } from '../../../src/runtime/agents/dispatch-groups.ts';
import type { LiveStatus } from '../../../src/runtime/agents/dispatch-live.ts';
import type { TurnOutcome, TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import type { RuntimeServices, Wake } from '../../../src/runtime/contracts.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { SplitTurn } from '../../../src/shared/model/splits.ts';

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function wake(id: string, patch: Partial<Wake> = {}): Wake {
  return { id, agentId: 'ag_tom', reason: 'message', dueAt: 10, createdAt: 10, attempts: 0, ...patch };
}

function rig(execute: (request: TurnRequest) => Promise<TurnOutcome>) {
  const events: string[] = [];
  const finished: Array<{ runId: string; status: string }> = [];
  const services = {
    clock: { now: () => 1_000 },
    tasks: { get: (id: string) => ({ id, conversationId: 'cv_task', priority: 0 }) },
    log: { info() {}, warn() {}, error() {}, debug() {} },
    wakes: { done: (ids: string[]) => events.push(`done:${ids.join(',')}`), release: (ids: string[]) => events.push(`release:${ids.join(',')}`) },
    runs: { get: () => ({ status: 'running' }), finish: (runId: string, patch: { status: string }) => finished.push({ runId, status: patch.status }) },
  } as unknown as RuntimeServices;
  let turns!: RunningTurns;
  const live = {
    emit: () => events.push(`emit:${turns.activity().map((row) => `${row.agentId}${row.note ? `:${row.note}` : ''}`).join(',')}`), // the running runs as announced
  } as unknown as LiveStatus;
  const ended: string[] = [];
  turns = new RunningTurns({ services: () => services, executor: { execute } }, live, (agentId) => {
    ended.push(agentId);
    events.push(`ended:${agentId}:running=${turns.has(agentId)}`);
  });
  return { services, events, finished, ended, turns };
}

const tom = { id: 'ag_tom' } as Agent;

test('an optional evidence read error still launches the turn and preserves its retry', async () => {
  const requests: TurnRequest[] = [];
  const r = rig(async request => {
    requests.push(request);
    return { runId: request.runId, status: 'failed', wait: { note: 'Try again' } };
  });
  r.services.wakes.takeRunInitiator = () => { throw new Error('evidence unavailable'); };
  r.turns.start(r.services, tom, groupWakes([wake('wk_1', { conversationId: 'cv_a' })])[0]!);
  const entry = r.turns.get(tom.id)!;
  await entry.finished;
  assert.equal(requests.length, 1);
  assert.equal(requests[0].initiator, undefined);
  assert.equal(entry.outcome?.status, 'failed');
  assert.deepEqual(r.events.filter(event => /^(done|release):/.test(event)), ['release:wk_1']);
  assert.equal(r.turns.size, 0);
});

test('a turn runs a microtask after start, settles its wakes and hands the slot on', async () => {
  let release!: (outcome: TurnOutcome) => void;
  const requests: TurnRequest[] = [];
  const r = rig((request) => { requests.push(request); return new Promise((resolve) => { release = resolve; }); });
  const [group] = groupWakes([wake('wk_1', { taskId: 'tk_1', note: 'from the schedule' }), wake('wk_2', { taskId: 'tk_1' })]);
  r.turns.start(r.services, tom, group!);
  assert.equal(requests.length, 0, 'never inside the caller');
  const entry = r.turns.get('ag_tom')!;
  assert.equal(entry.conversationId, 'tk_1', 'the task\'s room when the wakes named only the task (rebuild tasks P2: its id)');
  assert.deepEqual(entry.wakeIds, ['wk_1', 'wk_2']);
  assert.equal(r.turns.byRunId(entry.runId), entry);
  assert.equal(r.turns.size, 1);
  await flush();
  assert.equal(requests.length, 1);
  const request = requests[0]!;
  assert.equal(request.conversationId, undefined, 'the request keeps the group\'s chat');
  assert.equal(request.taskId, 'tk_1');
  assert.deepEqual(request.notes, [{ text: 'from the schedule', at: 10, reason: 'message' }]);
  assert.equal(request.signal, entry.controller.signal);
  request.onStatus?.('  running\n tests ');
  assert.equal(r.turns.activity()[0]!.note, 'running tests');
  release({ runId: entry.runId, status: 'done' });
  await entry.finished;
  assert.deepEqual(r.events, [
    'emit:ag_tom', 'emit:ag_tom:running tests',
    'done:wk_1,wk_2', 'emit:', 'ended:ag_tom:running=false',
  ]);
  assert.equal(r.turns.size, 0);
});

test('released wakes after an urgent cut; a crashed turn closes its run as failed', async () => {
  const r = rig((request) => new Promise((resolve) => request.signal.addEventListener('abort', () => resolve({ runId: request.runId, status: 'interrupted' }))));
  r.turns.start(r.services, tom, groupWakes([wake('wk_1', { conversationId: 'cv_a' })])[0]!);
  await flush();
  const entry = r.turns.get('ag_tom')!;
  abortTurn(entry, 'Interrupted by an important message.', 'urgent');
  await entry.finished;
  assert.ok(r.events.includes('release:wk_1'));
  assert.deepEqual(r.ended, ['ag_tom']);

  const crash = rig(async () => { throw new Error('boom'); });
  crash.turns.start(crash.services, tom, groupWakes([wake('wk_9', { conversationId: 'cv_a' })])[0]!);
  const run = crash.turns.get('ag_tom')!;
  await run.finished;
  assert.deepEqual(crash.finished, [{ runId: run.runId, status: 'failed' }]);
  assert.ok(crash.events.includes('done:wk_9'), 'a crashed turn is not re-run');
});

function entryFor(): RunEntry {
  const r = rig(() => new Promise(() => {}));
  r.turns.start(r.services, tom, groupWakes([wake('wk_1', { conversationId: 'cv_a' })])[0]!);
  return r.turns.get('ag_tom')!;
}

// The invariant: a run ends exactly once with exactly one settlement, whatever mix of stop, failure, retry and mail.
function settleRig(execute: (request: TurnRequest) => Promise<TurnOutcome>, opts: { usable?: boolean; mailAttempted?: boolean } = {}) {
  const settled: string[] = [];
  const parent: string[] = [];
  const runs = new Map<string, string>();
  const services = {
    clock: { now: () => 1_000 },
    tasks: { get: () => undefined },
    log: { info() {}, warn() {}, error() {}, debug() {} },
    wakes: {
      done: (ids: string[]) => settled.push(`done:${ids.join(',')}`),
      release: (ids: string[], due?: number) => settled.push(`release:${ids.join(',')}${due === undefined ? '' : `@${due}`}`),
    },
    runs: {
      get: (id: string) => ({ status: runs.get(id) ?? 'running' }),
      finish: (id: string, patch: { status: string }) => runs.set(id, patch.status),
      item() {}, items: () => opts.mailAttempted ? [{ kind: 'note', data: { mailReplyAttempted: true } }] : [],
    },
    splits: { afterParentTurn: (_: string, status: string) => parent.push(status), onSplitRunEnd() {} },
    chats: { postAgentMessage: () => settled.push('bubble:failed') },
    ownership: { afterTurn: () => settled.push('afterTurn') },
  } as unknown as RuntimeServices;
  const closing = async (request: TurnRequest) => { // the executor closes its own run as it ended
    const outcome = await execute(request);
    if (!runs.has(request.runId)) runs.set(request.runId, outcome.status);
    return outcome;
  };
  const turns = new RunningTurns({ services: () => services, executor: { execute: closing }, releaseMs: 50 }, { emit() {} } as unknown as LiveStatus, () => {},
    () => opts.usable !== false);
  return { services, settled, parent, runs, turns };
}

const MAIL = { source: 'mail', mailScope: { account: 'acc_1' } } as unknown as Wake['origin'];
const untilAbort = (request: TurnRequest, outcome: Omit<TurnOutcome, 'runId'>) =>
  new Promise<TurnOutcome>(resolve => request.signal.addEventListener('abort', () => resolve({ runId: request.runId, ...outcome })));

for (const c of [
  { name: 'late success after an urgent cut', stop: 'urgent', outcome: { status: 'done' }, want: 'done:wk_1' },
  { name: 'late success after a shutdown', stop: 'shutdown', outcome: { status: 'done' }, want: 'done:wk_1' },
  { name: 'a self-healing failure after the person\'s Stop', stop: 'human', outcome: { status: 'failed', wait: { note: 'limit' } }, want: 'done:wk_1' },
  { name: 'a shutdown cut', stop: 'shutdown', outcome: { status: 'interrupted' }, want: 'release:wk_1' },
  { name: 'a self-healing failure with an account', outcome: { status: 'failed', wait: { note: 'limit' } }, attempts: 3, want: 'release:wk_1@241000' },
  { name: 'a self-healing failure without any account', outcome: { status: 'failed', wait: { note: 'limit' } }, usable: false, want: 'release:wk_1@1000' },
  { name: 'a clean failure on its first attempt', outcome: { status: 'failed' }, attempts: 1, want: 'release:wk_1@61000' },
  { name: 'a clean failure on its last attempt', outcome: { status: 'failed' }, attempts: 2, want: 'done:wk_1' },
  { name: 'a mail run that failed before replying', outcome: { status: 'failed' }, attempts: 1, mail: true, want: 'release:wk_1@61000' },
  { name: 'a mail run that failed after its reply was attempted', outcome: { status: 'failed' }, attempts: 1, mail: true, mailAttempted: true, want: 'done:wk_1' },
  { name: 'a mail run cut by a shutdown after its reply was attempted', stop: 'shutdown', outcome: { status: 'interrupted' }, mail: true, mailAttempted: true, want: 'done:wk_1' },
] as const) test(`one settlement: ${c.name}`, async () => {
  const stop = 'stop' in c ? c.stop : undefined;
  const r = settleRig(request => stop ? untilAbort(request, c.outcome) : Promise.resolve({ runId: request.runId, ...c.outcome }),
    { usable: 'usable' in c ? c.usable : true, mailAttempted: 'mailAttempted' in c && c.mailAttempted });
  const origin = 'mail' in c ? MAIL : undefined;
  r.turns.start(r.services, tom, groupWakes([wake('wk_1', { conversationId: 'cv_a', attempts: 'attempts' in c ? c.attempts : 1, ...(origin ? { origin } : {}) })])[0]!);
  const entry = r.turns.get('ag_tom')!;
  await flush();
  if (stop) abortTurn(entry, 'cut', stop);
  await entry.finished;
  assert.deepEqual(r.settled.filter(line => /^(done|release):/.test(line)), [c.want]);
});

test('a person\'s Stop holds when the stopped turn then crashes: its parts are stopped, nothing wakes it', async () => {
  const r = settleRig(request => new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(new Error('engine blew up on abort')))));
  r.turns.start(r.services, tom, groupWakes([wake('wk_1', { conversationId: 'cv_a', attempts: 1 })])[0]!);
  const entry = r.turns.get('ag_tom')!;
  await flush();
  abortTurn(entry, 'The turn was stopped.', 'human');
  await entry.finished;
  assert.deepEqual(r.parent, ['stopped'], 'never "failed": a failed parent wakes the stopped agent with its unread parts');
  assert.deepEqual(r.settled, ['done:wk_1']);
});

test('a released turn is settled once at its release; its late crash changes nothing', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let fail!: (error: Error) => void;
  const r = settleRig(() => new Promise((_, reject) => { fail = reject; }));
  r.turns.start(r.services, tom, groupWakes([wake('wk_1', { conversationId: 'cv_a', taskId: 'tk_1', attempts: 1 })])[0]!);
  const entry = r.turns.get('ag_tom')!;
  await flush();
  abortTurn(entry, 'The turn was stopped.', 'human');
  t.mock.timers.tick(50);
  assert.equal(r.turns.size, 0, 'the lane is free');
  assert.equal(r.runs.get(entry.runId), 'interrupted');
  const atRelease = [...r.settled];
  fail(new Error('late crash'));
  await entry.finished;
  assert.deepEqual(r.parent, ['stopped'], 'its parts heard the Stop once');
  assert.deepEqual(r.settled, atRelease);
  assert.deepEqual(r.settled.filter(line => /^(done|release):/.test(line)), ['done:wk_1']);
  assert.equal(r.runs.get(entry.runId), 'interrupted');
});

test('a late success after the release changes nothing: the cut turn\'s wakes went back once, its closed run stays closed', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let succeed!: (outcome: TurnOutcome) => void;
  const r = settleRig(() => new Promise(resolve => { succeed = resolve; }));
  r.turns.start(r.services, tom, groupWakes([wake('wk_1', { conversationId: 'cv_a', attempts: 1 })])[0]!);
  const entry = r.turns.get('ag_tom')!;
  await flush();
  abortTurn(entry, 'Interrupted by urgent work.', 'urgent');
  t.mock.timers.tick(50);
  assert.equal(r.turns.size, 0, 'released: the lane is free');
  succeed({ runId: entry.runId, status: 'done' });
  await entry.finished;
  assert.deepEqual(r.settled.filter(line => /^(done|release):/.test(line)), ['release:wk_1']);
  assert.equal(r.runs.get(entry.runId), 'interrupted');
});

const SPLIT = { splitId: 'sp_1', groupId: 'sg_1', idx: 1, of: 2, title: 'Part one', parentRunId: 'run_parent', parentThread: 'cv_a', context: 'brief', firstTurn: true } as SplitTurn;

test('a split lane settles no wakes however it ends – done, a self-healing failure, Stop, crash: its parent turn owns them', async () => {
  for (const end of ['done', 'wait', 'stop', 'crash'] as const) {
    const r = settleRig(request => end === 'crash' ? Promise.reject(new Error('boom'))
      : end === 'stop' ? untilAbort(request, { status: 'interrupted' })
      : Promise.resolve({ runId: request.runId, status: end === 'done' ? 'done' : 'failed', ...(end === 'wait' ? { wait: { note: 'limit' } } : {}) }));
    const entry = runEntry({ runId: `run_${end}`, agentId: tom.id, lane: `${tom.id}#sp_1`, reason: 'split', split: SPLIT, wakeIds: [], attempts: 1, startedAt: 1_000 });
    r.turns.launch(r.services, entry, { runId: entry.runId, agentId: tom.id, reason: 'split', split: SPLIT, notes: [] });
    await flush();
    if (end === 'stop') abortTurn(entry, 'The turn was stopped.', 'human');
    await entry.finished;
    assert.deepEqual(r.settled.filter(line => /^(done|release):/.test(line)), [], end);
    assert.equal(r.turns.size, 0, `${end}: the lane is free`);
  }
});

test('abort kinds: the first decides, a Stop after an urgent cut is a stop, shutdown does not undo Stop', () => {
  const urgent = entryFor();
  urgent.boundary.tool('call_1', true);
  assert.equal(urgent.boundary.at(() => {}), false);
  abortTurn(urgent, 'Interrupted by urgent work.', 'urgent');
  assert.equal(urgent.control.stopKind, 'urgent');
  assert.equal(urgent.boundary.deferred, true, 'an urgent abort leaves the boundary action');
  const reason = urgent.controller.signal.reason as { code: string; details?: { stopKind?: string } };
  assert.equal(reason.code, 'cancelled');
  assert.equal(reason.details?.stopKind, 'urgent');
  abortTurn(urgent, 'The turn was stopped.', 'human');
  assert.equal(urgent.control.stopKind, 'human');
  assert.equal(urgent.boundary.deferred, false);

  const human = entryFor();
  abortTurn(human, 'The turn was stopped.', 'human');
  abortTurn(human, 'Interrupted by urgent work.', 'urgent');
  assert.equal(human.control.stopKind, 'human');
  abortTurn(human, 'The runtime is shutting down.', 'shutdown');
  assert.equal(human.control.stopKind, 'human', 'the first kind decides');
});
