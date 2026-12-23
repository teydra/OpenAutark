import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { agent } from '../chat/harness.ts';
import { flush, setup } from '../dispatcher/fakes.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import type { SplitService } from '../../../src/runtime/contracts.ts';
import { CRITICAL_BYTES, TurnMemoryGate } from '../../../src/runtime/agents/dispatch-memory.ts';
import { MemoryReadings, parseVmStat } from '../../../src/runtime/system/memory-reading.ts';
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

test('enough RAM starts turns immediately, with a debit for recent starts', async () => {
  const f = fixture(CRITICAL_BYTES + 150 * MIB);
  const a = await f.run('a');
  const b = await f.run('b');
  const c = f.run('c');
  assert.deepEqual(f.started, ['a', 'b']);
  assert.deepEqual(f.reports, ['c']);
  f.tick(6000); // OS has had time to account for the two starts.
  (await c)!();
  a!();
  b!();
  assert.equal(f.scheduled(), false);
});

test('low memory holds extra turns without a timeout, then drains in order when RAM returns', async () => {
  const f = fixture(10 * MIB);
  const a = await f.run('a');
  const b = f.run('b');
  const c = f.run('c');
  f.tick(60_000);
  await Promise.resolve();
  assert.deepEqual(f.started, ['a']);
  assert.deepEqual(f.reports, ['b', 'c']);
  f.makeFree(4 * GIB);
  f.tick();
  const [endB, endC] = await Promise.all([b, c]);
  assert.deepEqual(f.started, ['a', 'b', 'c']);
  assert.equal(f.scheduled(), false);
  a!();
  endB!();
  endC!();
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

test('queued cancellation takes no permit and clears the recheck', async () => {
  const f = fixture(0);
  const end = await f.run('active');
  const stop = new AbortController();
  const pending = f.run('pending', undefined, stop.signal);
  assert.equal(f.scheduled(), true);
  stop.abort();
  assert.equal(await pending, undefined);
  assert.equal(f.scheduled(), false);
  end!();
  assert.deepEqual(f.started, ['active']);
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

// A Mac with 8 GB and nothing running: only 237 MiB are never-used pages, the rest is cache (the GitHub macOS runner, 26.11.2026).
const VM_STAT = [
  'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
  'Pages free:                               15168.',
  'Pages active:                            112340.',
  'Pages inactive:                          101500.',
  'Pages speculative:                         3000.',
  'Pages throttled:                              0.',
  'Pages wired down:                         70000.',
].join('\n');

test('macOS: free, inactive and speculative pages count as available memory, not only the free ones', () => {
  const available = parseVmStat(VM_STAT);
  assert.equal(available, (15168 + 101500 + 3000) * 16384);
  assert.ok(available! >= CRITICAL_BYTES, 'a Mac with ~1.8 GiB reclaimable memory starts its turn at once');
  assert.ok(15168 * 16384 < CRITICAL_BYTES, 'the free pages alone were below the threshold');
});

test('vm_stat output in another format is not trusted', () => {
  assert.equal(parseVmStat(''), undefined);
  assert.equal(parseVmStat('Pages free: lots'), undefined);
});

test('the default memory reading is a positive number on this host', () => {
  assert.ok(new MemoryReadings({ platform: process.platform, now: () => performance.now() }).available() > 0);
});

test('the vm_stat reading is shared for three seconds, then taken again; a broken one falls back to freemem', () => {
  let now = 10_000;
  let reads = 0;
  const mac = new MemoryReadings({ platform: 'darwin', now: () => now, vmStat: () => { reads++; return VM_STAT; }, freemem: () => 1 });
  const bytes = (15168 + 101500 + 3000) * 16384;
  assert.equal(mac.available(), bytes);
  now = 11_000; assert.equal(mac.available(), bytes);
  now = 12_999; assert.equal(mac.available(), bytes);
  assert.equal(reads, 1);
  now = 13_000; mac.available();
  assert.equal(reads, 2);
  assert.equal(new MemoryReadings({ platform: 'darwin', now: () => 0, vmStat: () => undefined, freemem: () => 7 }).available(), 7);
  assert.equal(new MemoryReadings({ platform: 'linux', now: () => 0, vmStat: () => VM_STAT, freemem: () => 9 }).available(), 9, 'vm_stat is read on macOS only');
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

test('on a phone what really runs counts: one busy turn holds the next until its programs are gone', async () => {
  const f = phoneGate();
  f.count(23);
  await f.admit('a'); f.program('a'); await f.settle();
  assert.deepEqual(f.placed, ['a'], 'one turn always runs');
  await f.admit('b'); f.program('b'); f.tick(); await f.settle();
  assert.deepEqual(f.placed, ['a']);
  f.count(8); f.tick(); await f.settle();
  assert.deepEqual(f.placed, ['a', 'b']);
});

test('on a phone parts their parent waits for go one at a time when all places are taken, so none holds the other for ever', async () => {
  const f = phoneGate((id) => id === 's1' || id === 's2');
  for (const id of ['a', 'b', 'c']) { await f.admit(id); f.program(id); }
  await f.settle();
  const first = await f.admit('s-one', { split: { splitId: 's1', parentRunId: 'a' } }); f.program('s-one');
  await f.admit('s-two', { split: { splitId: 's2', parentRunId: 'b' } }); f.program('s-two');
  await f.admit('s-free', { split: { splitId: 's3', parentRunId: 'c' } }); f.program('s-free');
  await f.settle();
  assert.deepEqual(f.placed.slice(3), ['s-one']);
  first(); await f.settle();
  assert.deepEqual(f.placed.slice(3), ['s-one', 's-two']);
});

test('a stopped turn leaves the phone\'s line at once', async () => {
  const f = phoneGate();
  for (const id of ['a', 'b', 'c']) { await f.admit(id); f.program(id); }
  const stop = new AbortController();
  await f.admit('d', { signal: stop.signal }); f.program('d'); await f.settle();
  assert.equal(f.placed.includes('d'), false);
  stop.abort(); await f.settle();
  assert.equal(f.placed.includes('d'), true, 'it goes on, to end');
  assert.equal(f.gate.state(), undefined);
});
