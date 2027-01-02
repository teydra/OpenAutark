import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { agent } from '../chat/harness.ts';
import { flush, setup } from '../dispatcher/fakes.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import type { SplitService } from '../../../src/runtime/contracts.ts';
import { CRITICAL_BYTES, TurnMemoryGate } from '../../../src/runtime/agents/dispatch-memory.ts';
import { SplitWaits } from '../../../src/runtime/splits/wait.ts';
import type { Split } from '../../../src/shared/model/splits.ts';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

function fixture(free: number, waitingForSplit = (_id: string) => false) {
  let now = 0;
  let check: (() => void) | undefined;
  const reports: string[] = [];
  const started: string[] = [];
  const gate = new TurnMemoryGate({
    free: () => free, now: () => now, waitingForSplit,
    schedule: (next) => {
      assert.equal(check, undefined, 'only one memory recheck is armed');
      check = next;
      return () => { check = undefined; };
    },
  });
  return {
    run: (runId: string, split?: { splitId: string; parentRunId: string }, signal = new AbortController().signal) =>
      gate.acquire({ runId, split, signal }, () => reports.push(runId)).then((release) => {
        if (release) started.push(runId);
        return release;
      }),
    tick: (ms = 3000) => { now += ms; check?.(); },
    makeFree: (bytes: number) => { free = bytes; },
    scheduled: () => Boolean(check),
    reports, started,
  };
}

test('17.12.2026: one threshold, 1 GiB – merely low memory holds nothing; below it turns wait and resume within one 3 s re-check', async () => {
  assert.equal(CRITICAL_BYTES, GIB);
  const f = fixture(2 * GIB); // the old target (15 % of RAM, at least 1.5 GiB) held here on most PCs
  const a = await f.run('a');
  const b = await f.run('b');
  assert.deepEqual(f.started, ['a', 'b'], 'low but not critical: both start at once');
  a!(); b!();
  f.makeFree(CRITICAL_BYTES - MIB); // critical
  const c = await f.run('c'); // one turn always runs
  const d = f.run('d');
  f.tick(60_000);
  await Promise.resolve();
  assert.deepEqual(f.started, ['a', 'b', 'c'], 'held below the threshold, with no timeout that starts it anyway');
  f.makeFree(CRITICAL_BYTES + 400 * MIB); // memory is back
  f.tick(); // the next re-check, 3 s later
  (await d)!();
  assert.deepEqual(f.started, ['a', 'b', 'c', 'd'], 'started at the first re-check after memory came back');
  c!();
});

test('one turn always makes progress, even if the rest of the PC never frees memory', async () => {
  const f = fixture(0);
  const a = await f.run('a');
  const b = f.run('b');
  const c = f.run('c');
  assert.deepEqual(f.started, ['a']);
  a!();
  const endB = await b;
  assert.deepEqual(f.started, ['a', 'b']);
  endB!();
  (await c)!();
  assert.deepEqual(f.started, ['a', 'b', 'c']);
});

test('a live split.wait gets its actual dependencies, one at a time, before unrelated waiters', async () => {
  const splitWaits = new SplitWaits(() => ({ status: 'running' }) as Split);
  const f = fixture(0, (id) => splitWaits.waiting(id));
  const parent = await f.run('parent');
  const other = f.run('other');
  const unrelated = f.run('unrelated', { splitId: 'side', parentRunId: 'parent' });
  const a = f.run('partA', { splitId: 'a', parentRunId: 'parent' });
  const b = f.run('partB', { splitId: 'b', parentRunId: 'parent' });
  assert.deepEqual(f.started, ['parent'], 'parts queued while the parent was not waiting yet');
  const signal = new AbortController().signal;
  const held = splitWaits.hold('parent', ['a', 'b'], signal);
  f.tick();
  const endA = await a;
  assert.deepEqual(f.started, ['parent', 'partA']);
  endA!();
  (await b)!();
  assert.deepEqual(f.started, ['parent', 'partA', 'partB']);
  splitWaits.end('parent', 'early');
  await held;
  parent!();
  (await other)!();
  (await unrelated)!();
});

test('the dispatcher delays main and split executors; stopping a waiting split starts no work', async () => {
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  const begun: string[] = [];
  const waits: AbortSignal[] = [];
  const ended: string[] = [];
  const release = Promise.withResolvers<() => void>();
  h.services.splits = {
    turnFor: () => ({ splitId: 'sp_1', groupId: 'sg_1', idx: 1, of: 1, title: 'Part', parentRunId: 'run_parent', parentThread: 'ch_x', context: 'brief', firstTurn: true }),
    inputFor: () => [],
    get: () => undefined,
    afterParentTurn: () => {},
    onSplitRunEnd: (_id, end) => { ended.push(end.status); },
  } as Partial<SplitService> as SplitService;
  const dispatcher = new DispatcherImpl({
    services: () => h.services, executor: h.executor,
    memoryGate: { acquire: ({ signal }, report) => {
      waits.push(signal);
      report({ freeMiB: 1, reservedMiB: 0, targetMiB: CRITICAL_BYTES / MIB });
      return release.promise;
    }, engineStarts: (runId) => { begun.push(runId); } },
  });
  h.services.dispatcher = dispatcher;
  dispatcher.start();
  h.wakes.wake({ agentId: 'ag_tom', reason: 'manual' });
  assert.equal(dispatcher.startSplit({ agentId: 'ag_tom', splitId: 'sp_1' }), 'started');
  await flush();
  assert.equal(waits.length, 2);
  assert.ok(dispatcher.activity().every((row) => row.note === 'Waiting for available memory'));
  assert.ok(dispatcher.activity().every((row) => row.queued === 'memory'), 'a turn at the gate says so (the call card and voice read it)');
  assert.equal(h.executor.calls.length, 0);
  assert.equal(dispatcher.stopSplit('sp_1', 'human'), true);
  assert.equal(waits.filter((signal) => signal.aborted).length, 1);
  release.resolve(() => {});
  await flush();
  assert.equal(h.executor.calls.length, 1);
  assert.equal(h.executor.calls[0]?.request.split, undefined);
  assert.equal(dispatcher.activity()[0]?.note, 'Starting turn');
  assert.equal(dispatcher.activity()[0]?.queued, undefined, 'it started');
  assert.deepEqual(ended, ['stopped']);
  const { request } = h.executor.calls[0]!;
  assert.deepEqual(begun, [], 'let in, its engine still to come');
  request.onRoute?.({ engine: 'claude', model: 'claude-opus-5-6', provider: 'claude-code' } as never);
  assert.deepEqual(begun, [request.runId], 'the gate hears when the engine starts');
  h.executor.calls[0]?.finish();
  await flush();
  await dispatcher.stop();
});

// 23.12.2026: a phone's places for programs (MemoryDeps.programs, system/phone-programs.ts) in the same queue.
function phoneGate(waitingForSplit = (_id: string) => false) {
  let now = 0;
  let count = 2;
  let check: (() => void) | undefined;
  const placed: string[] = [];
  const shorts: string[] = [];
  let reliefs = 0;
  const gate = new TurnMemoryGate({
    free: () => 8 * GIB, now: () => now, waitingForSplit, programs: () => count, relieve: async () => { reliefs += 1; },
    schedule: (next) => { check = next; return () => { check = undefined; }; },
  });
  const admit = async (runId: string, options: { person?: boolean; split?: { splitId: string; parentRunId: string }; signal?: AbortSignal } = {}) =>
    (await gate.acquire({ runId, person: options.person, split: options.split, signal: options.signal ?? new AbortController().signal }, () => assert.fail('memory is free')))!;
  const program = (runId: string) => { void gate.program(runId, (note) => shorts.push(`${runId} ${note.short}`)).then(() => placed.push(runId)); };
  const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  return { gate, admit, program, settle, placed, shorts, reliefs: () => reliefs, count: (n: number) => { count = n; }, tick: (ms = 3000) => { now += ms; check?.(); } };
}

test('on a phone the fourth turn with a program waits for a place, a person\'s before an earlier one; API turns never ask', async () => {
  const f = phoneGate();
  const releases = [];
  for (const id of ['a', 'b', 'c', 'd']) { releases.push(await f.admit(id)); f.program(id); }
  await f.admit('p', { person: true }); f.program('p');
  await f.admit('api');
  await f.settle();
  assert.deepEqual(f.placed, ['a', 'b', 'c'], 'admitted for memory, but only three programs side by side');
  assert.deepEqual([...new Set(f.shorts)], ['d programs', 'p programs']);
  f.tick(60 * 60_000); await f.settle();
  assert.equal(f.placed.length, 3, 'no time starts it anyway: going over ends every turn');
  assert.ok(f.reliefs() > 0, 'idle programs are asked to go');
  releases[0](); await f.settle();
  assert.deepEqual(f.placed, ['a', 'b', 'c', 'p']);
  releases[1](); await f.settle();
  assert.deepEqual(f.placed, ['a', 'b', 'c', 'p', 'd']);
});
