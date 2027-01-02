// The memory guard of 08.12.2026 (agents/dispatch-memory.ts, agents/memory-relief.ts, system/memory-reading.ts, the Memory
// line of root/status.ts) – after 07.12.2026 on studio-server: turns waited 53 agent-hours (up to 90 min each) and the app
// died at 18:36 with Windows' commit charge used up while RAM looked free.
// - Windows commit below its headroom holds turns although RAM is free; Linux/macOS pressure holds them too;
// - Autark frees its own memory first: relief runs before a turn waits, at most once a minute, and the queue is checked the
//   moment it is done – the waiting turn starts by itself, without a timeout that could drop it;
// - a long wait says so in plain words (live line, longWait once, state with the biggest apps) and STATUS.md gets a Memory line;
// - the dispatcher end to end: high commit holds a turn, relief frees it, the turn runs.
// Owns: these assertions only.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { agent } from '../chat/harness.ts';
import { flush, setup } from '../dispatcher/fakes.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import { RELIEF_MS, TurnMemoryGate, type MemoryDeps, type WaitNote } from '../../../src/runtime/agents/dispatch-memory.ts';
import { longWaitLine } from '../../../src/runtime/agents/wait-words.ts';

const MIB = 1024 ** 2; // studio-server

function gateWith(patch: Partial<MemoryDeps> & { free?: number } = {}) {
  let now = 0;
  let check: (() => void) | undefined;
  const reports: Array<{ runId: string; line?: string } & WaitNote> = [];
  const started: string[] = [];
  const state = { free: patch.free ?? 8 * 1024 * MIB, commit: undefined as number | undefined, pressured: false };
  const gate = new TurnMemoryGate({
    free: () => state.free, now: () => now, waitingForSplit: () => false,
    commit: () => state.commit, pressured: () => state.pressured,
    schedule: (next) => { check = next; return () => { if (check === next) check = undefined; }; },
    ...patch,
  });
  return {
    gate, state, reports, started,
    run: (runId: string) => gate.acquire({ runId, signal: new AbortController().signal }, (note) => reports.push({ runId, ...note, ...(note.waitedMs !== undefined ? { line: longWaitLine(note) } : {}) })).then((release) => {
      if (release) started.push(runId);
      return release;
    }),
    tick: (ms = 3000) => { now += ms; check?.(); },
  };
}

test('Windows: commit below 1 GiB holds a turn although RAM is free, and the turn starts by itself when commit comes back', async () => {
  const f = gateWith();
  f.state.commit = 300 * MIB; // 07.12.2026 22:19–23:19: commit at 98.9 % of 22 GB
  const first = await f.run('first'); // one turn always runs
  const held = f.run('held');
  await flush();
  assert.deepEqual(f.started, ['first'], 'the second start would have pushed Windows over its commit limit');
  f.tick(60_000);
  assert.deepEqual(f.started, ['first'], 'no timeout starts it into a crash');
  f.state.commit = 6 * 1024 * MIB; // the page file grew or a program ended
  f.tick();
  (await held)!();
  assert.deepEqual(f.started, ['first', 'held']);
  first!();
});

test('Linux/macOS: the system\'s own pressure signal holds a turn too', async () => {
  const f = gateWith();
  f.state.pressured = true;
  const first = await f.run('first');
  const held = f.run('held');
  await flush();
  assert.deepEqual(f.started, ['first']);
  f.state.pressured = false;
  f.tick();
  (await held)!();
  first!();
});

test('Autark frees its own memory first: relief runs before a turn waits, once a minute, and the queue is checked the moment it is done', async () => {
  let reliefs = 0;
  let freed!: () => void;
  const f = gateWith({ relieve: () => { reliefs++; return new Promise<void>((resolve) => { freed = resolve; }); } });
  f.state.free = 100 * MIB;
  const first = await f.run('first');
  assert.equal(reliefs, 1, 'memory was short at the first start: Autark frees its own then, before anyone waits');
  const held = f.run('held');
  await flush();
  assert.equal(reliefs, 1, 'not again within the minute');
  assert.deepEqual(f.started, ['first']);
  f.state.free = 4 * 1024 * MIB; // the idle conversations and hidden pages went
  freed();
  (await held)!();
  assert.deepEqual(f.started, ['first', 'held'], 'started by the relief itself, without waiting for the next re-check');
  first!();
  f.state.free = 100 * MIB;
  const again = await f.run('again');
  const later = f.run('later');
  f.tick(RELIEF_MS);
  assert.equal(reliefs, 2, 'a minute later, still short: one more relief');
  freed();
  f.state.free = 4 * 1024 * MIB;
  f.tick();
  (await later)!();
  again!();
});

test('the dispatcher end to end: high commit holds a turn, Autark frees its own, the turn runs by itself', async () => {
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_ida', 'Ida'));
  let now = 0;
  let check: (() => void) | undefined;
  let commit = 5 * 1024 * MIB;
  const reliefs: number[] = [];
  const gate = new TurnMemoryGate({
    free: () => 6 * 1024 * MIB, now: () => now, waitingForSplit: () => false,
    commit: () => commit,
    relieve: async () => { reliefs.push(now); commit = 5 * 1024 * MIB; }, // idle Claude Code conversations and hidden pages went
    schedule: (next) => { check = next; return () => { if (check === next) check = undefined; }; },
  });
  const dispatcher = new DispatcherImpl({ services: () => h.services, executor: h.executor, memoryGate: gate });
  h.services.dispatcher = dispatcher;
  dispatcher.start();
  h.wakes.wake({ agentId: 'ag_tom', reason: 'manual' });
  await flush();
  assert.equal(h.executor.calls.length, 1, 'one turn always runs');
  commit = 200 * MIB; // and right after its start the PC is full again
  h.wakes.wake({ agentId: 'ag_ida', reason: 'manual' });
  await flush();
  assert.equal(reliefs.length, 1, 'Autark freed its own memory before Ida had to wait');
  assert.equal(h.executor.calls.length, 2, 'the relief freed enough: Ida\'s turn ran without waiting for a re-check');
  for (const call of h.executor.calls) call.finish();
  await flush();
  await dispatcher.stop();
  void check;
});
