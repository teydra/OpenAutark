import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { agent } from '../chat/harness.ts';
import { flush, setup } from '../dispatcher/fakes.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import type { SplitService } from '../../../src/runtime/contracts.ts';
import { EventEmitter } from 'node:events';
import { MAX_MEMORY_WAIT_MS, START_HEADROOM, TurnMemoryGate, availableMemory, cachedMac, forgetMacReading, parseVmStat, supervisorMemory } from '../../../src/runtime/agents/dispatch-memory.ts';
import { Supervisor, type ChildLike } from '../../../src/runtime/system/supervisor.ts';

/** `heavy` own processes run; each wait records its bound and, when an own process "ends" in it, how long it took. */
function fixture(free = START_HEADROOM, heavy = 0) {
  let now = 0;
  const waits: number[] = [];
  const reports: Array<[string, number, number]> = [];
  let during: (ms: number) => number | void = () => {};
  const gate = new TurnMemoryGate({
    free: () => free,
    now: () => now,
    ownHeavy: () => heavy,
    until: async (ms) => {
      waits.push(ms);
      const ended = during(ms); // an own process ended after `ended` ms (or the bound passed)
      now += typeof ended === 'number' ? ended : ms;
    },
  });
  const stop = new AbortController();
  return {
    run: () => gate.wait(stop.signal, (phase, note) => reports.push([phase, note.waitedMs, note.reservedMiB])),
    makeFree: (value: number) => { free = value; },
    setHeavy: (count: number) => { heavy = count; },
    onWait: (fn: (ms: number) => number | void) => { during = fn; },
    cancel: () => stop.abort(),
    waits, reports,
  };
}

test('enough free RAM starts immediately; a burst cannot spend the same headroom twice', async () => {
  const f = fixture();
  const first = f.run();
  assert.deepEqual(f.waits, []);
  await Promise.all([first, f.run()]);
  assert.deepEqual(f.reports, [['waiting', 0, 300]]);
  assert.deepEqual(f.waits, [5000], 'one wait until the start window closes, not five 1 s checks');
});

// The log example (30.11.2026): 633 MiB free, nothing of Autark's starting (reservedMiB 0) – the old gate slept 30 × 1 s.
test('low memory with nothing of Autark\'s own starting or running starts the turn at once', async () => {
  const f = fixture(633 * 1024 ** 2, 0);
  await f.run();
  assert.deepEqual(f.waits, []);
  assert.deepEqual(f.reports, [], 'no waiting line: waiting could not give memory back');
});

test('low memory while an own engine process runs waits for that process to end, then starts', async () => {
  const f = fixture(0, 1);
  f.onWait(() => { f.setHeavy(0); f.makeFree(START_HEADROOM); return 4200; }); // the CLI ended after 4.2 s
  await f.run();
  assert.deepEqual(f.waits, [MAX_MEMORY_WAIT_MS], 'one wait bounded by 30 s, woken by the end');
  assert.deepEqual(f.reports, [['waiting', 0, 0]]);
});

test('an own process ends but frees too little and nothing else of Autark\'s runs: the turn starts then', async () => {
  const f = fixture(0, 2);
  f.onWait(() => { f.setHeavy(0); return 1000; });
  await f.run();
  assert.deepEqual(f.waits, [MAX_MEMORY_WAIT_MS]);
  assert.deepEqual(f.reports, [['waiting', 0, 0]]);
});

test('logs persistent pressure once and lets the run start after at most 30 seconds', async () => {
  const f = fixture(0, 1);
  await f.run();
  assert.deepEqual(f.reports, [['waiting', 0, 0], ['timeout', MAX_MEMORY_WAIT_MS, 0]]);
  assert.deepEqual(f.waits, [MAX_MEMORY_WAIT_MS]);
});

test('an abort ends the wait without issuing a timeout or starting anything', async () => {
  const f = fixture(0, 1);
  f.onWait(() => { f.cancel(); return 1000; });
  await f.run();
  await f.run();
  assert.deepEqual(f.waits, [MAX_MEMORY_WAIT_MS]);
  assert.deepEqual(f.reports, [['waiting', 0, 0]]);
});

/** A child process that exits when told. */
function child(): ChildLike & { end(): void } {
  const events = new EventEmitter();
  const fake = {
    pid: 4242, stdin: null, stdout: null, stderr: null, exitCode: null as number | null,
    kill: () => true,
    on: (event: string, listener: (...args: unknown[]) => void) => { events.on(event, listener); return fake; },
    once: (event: string, listener: (...args: unknown[]) => void) => { events.once(event, listener); return fake; },
    end: () => { fake.exitCode = 0; events.emit('exit', 0, null); },
  };
  return fake as unknown as ChildLike & { end(): void };
}

test('the real supervisor wakes the gate when its heavy process ends (an event, not a poll)', async () => {
  const spawned: Array<ReturnType<typeof child>> = [];
  const supervisor = new Supervisor({ spawn: () => { const c = child(); spawned.push(c); return c; }, killTree: async () => {} });
  const deps = supervisorMemory(supervisor);
  supervisor.spawn({ command: 'claude', args: [], owner: 'claude:run_1' });
  supervisor.spawn({ command: 'helper', args: [], owner: 'computer', kind: 'light' });
  assert.equal(deps.ownHeavy(), 1, 'only heavy leases count');
  const began = performance.now();
  const woke = deps.until(MAX_MEMORY_WAIT_MS, new AbortController().signal);
  setTimeout(() => spawned[0]!.end(), 20);
  await woke;
  assert.ok(performance.now() - began < 5000, 'woken by the end, not by the 30 s bound');
  assert.equal(deps.ownHeavy(), 0);
  const stop = new AbortController();
  const aborted = deps.until(MAX_MEMORY_WAIT_MS, stop.signal);
  stop.abort();
  await aborted;
});

test('the dispatcher delays main and split executors; stopping a waiting split starts no work', async () => {
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  const waits: AbortSignal[] = [];
  const ended: string[] = [];
  const release = Promise.withResolvers<void>();
  h.services.splits = {
    turnFor: () => ({ splitId: 'sp_1', groupId: 'sg_1', idx: 1, of: 1, title: 'Part', parentRunId: 'run_parent', parentThread: 'ch_x', context: 'brief', firstTurn: true }),
    inputFor: () => [],
    get: () => undefined,
    afterParentTurn: () => {},
    onSplitRunEnd: (_id, end) => { ended.push(end.status); },
  } as Partial<SplitService> as SplitService;
  const dispatcher = new DispatcherImpl({
    services: () => h.services, executor: h.executor,
    memoryGate: { wait: (signal) => { waits.push(signal); return release.promise; } },
  });
  h.services.dispatcher = dispatcher;
  dispatcher.start();
  h.wakes.wake({ agentId: 'ag_tom', reason: 'manual' });
  assert.equal(dispatcher.startSplit({ agentId: 'ag_tom', splitId: 'sp_1' }), 'started');
  await flush();
  assert.equal(waits.length, 2);
  assert.equal(h.executor.calls.length, 0);
  assert.equal(dispatcher.stopSplit('sp_1', 'human'), true);
  assert.equal(waits.filter((signal) => signal.aborted).length, 1);
  release.resolve();
  await flush();
  assert.equal(h.executor.calls.length, 1);
  assert.equal(h.executor.calls[0]?.request.split, undefined);
  assert.deepEqual(ended, ['stopped']);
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
  assert.ok(available! >= START_HEADROOM, 'a Mac with ~1.8 GiB reclaimable memory starts its turn at once');
  assert.ok(15168 * 16384 < START_HEADROOM, 'the free pages alone were below the target');
});

test('vm_stat output in another format is not trusted', () => {
  assert.equal(parseVmStat(''), undefined);
  assert.equal(parseVmStat('Pages free: lots'), undefined);
});

test('the default memory reading is a positive number on this host', () => {
  assert.ok(availableMemory() > 0);
});

test('the vm_stat reading is shared for three seconds, then taken again', () => {
  forgetMacReading();
  let reads = 0;
  const read = () => { reads++; return reads * 1000; };
  assert.equal(cachedMac(10_000, read), 1000);
  assert.equal(cachedMac(11_000, read), 1000);
  assert.equal(cachedMac(12_999, read), 1000);
  assert.equal(cachedMac(13_000, read), 2000);
  assert.equal(reads, 2);
  forgetMacReading();
});
