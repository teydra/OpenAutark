// The memory guard of 08.12.2026 (agents/dispatch-memory.ts, agents/memory-relief.ts, system/memory-reading.ts, the Memory
// line of root/status.ts) – after 07.12.2026 on teydra-server: turns waited 53 agent-hours (up to 90 min each) and the app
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
import { CRITICAL_BYTES, LONG_WAIT_MS, RELIEF_MS, TurnMemoryGate, systemTurnMemory, type MemoryDeps, type WaitNote } from '../../../src/runtime/agents/dispatch-memory.ts';
import { longWaitLine } from '../../../src/runtime/agents/wait-words.ts';
import { relieveMemory } from '../../../src/runtime/agents/memory-relief.ts';
import { criticalMemory } from '../../../src/runtime/agents/runaway.ts';
import { HeavyApps, MemoryReadings, biggest, commitOf, parsePs, parsePsiFull, parseTasklist, type HeavyApp } from '../../../src/runtime/system/memory-reading.ts';
import { statusLines } from '../../../src/runtime/root/status.ts';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
const CHROME: HeavyApp = { name: 'chrome', bytes: 2.4 * GIB };
const CHATGPT: HeavyApp = { name: 'ChatGPT', bytes: 1.0 * GIB };
const TOTAL = 12 * 1024 * MIB; // teydra-server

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

test('Windows: turns are held only below 1 GiB of commit still available (not at 90 % used), and each recent start is debited 420 MiB', async () => {
  // teydra-server, 08.12.2026 14:54: commit limit 28 396 MB; 1 GiB of headroom let turns start up to 96 % (peak 96.7 %)
  const limit = 28_396 * MIB;
  let available = 900 * MIB; // 96.8 % used: critical
  let now = 0;
  let check: (() => void) | undefined;
  const readings = new MemoryReadings({
    platform: 'win32', now: () => now, freemem: () => 64 * GIB, // RAM is not what holds here
    info: async () => ({ totalKb: TOTAL / 1024, freeKb: 8 * MIB, swapTotalKb: limit / 1024, swapFreeKb: available / 1024 }),
  });
  const gate = new TurnMemoryGate({
    ...systemTurnMemory(() => false, { readings }), // the app's own wiring: the limit comes from the reading
    now: () => now,
    schedule: (next) => { check = next; return () => { if (check === next) check = undefined; }; },
  });
  const started: string[] = [];
  const run = (runId: string) => gate.acquire({ runId, signal: new AbortController().signal }, () => {}).then((release) => {
    if (release) started.push(runId);
    return release;
  });
  const later = async () => { now += 6000; readings.commit(); await flush(); check?.(); await flush(); };
  readings.commit();
  await flush();

  const first = await run('first'); // one turn always runs
  const second = run('second');
  await flush();
  assert.deepEqual(started, ['first'], 'less than 1 GiB of commit is left');
  assert.equal(gate.state()?.short, 'commit');

  available = CRITICAL_BYTES + 200 * MIB; // 2.6 GB were held before 17.12.2026 (10 % of the limit); now 1.2 GB start a turn
  await later(); // 'first' is in the reading by now: 'second' fits
  const third = run('third'); // 'second' just started: the 200 MiB to spare are its own
  await flush();
  assert.deepEqual(started, ['first', 'second']);
  await later();
  assert.deepEqual(started, ['first', 'second', 'third']);
  (await second)!(); (await third)!(); first!();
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
  f.state.free = 4 * 1024 * MIB; // the idle engine processes and hidden pages went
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

test('a failing relief changes nothing: the turn still waits and starts when memory is back', async () => {
  const f = gateWith({ relieve: () => Promise.reject(new Error('main is gone')) });
  f.state.free = 0;
  const first = await f.run('first');
  const held = f.run('held');
  await flush();
  f.state.free = 4 * 1024 * MIB;
  f.tick();
  (await held)!();
  first!();
  assert.deepEqual(f.started, ['first', 'held']);
});

test('a long wait says so: its live line at each 5-minute step, a bare longWait once, the state with the biggest apps for STATUS.md', async () => {
  let told = 0;
  const f = gateWith({ longWait: () => { told++; }, apps: () => [CHROME, CHATGPT] });
  f.state.free = 0;
  const first = await f.run('first');
  const a = f.run('a');
  const b = f.run('b');
  await flush();
  assert.deepEqual(f.reports.map((r) => r.runId), ['a', 'b'], 'the first report of each wait');
  assert.ok(f.reports.every((r) => r.short === 'ram'), 'the note says which limit holds the turn');
  for (let i = 0; i < LONG_WAIT_MS / 3000; i++) f.tick();
  const long = f.reports.filter((r) => r.waitedMs !== undefined);
  assert.deepEqual(long.map((r) => r.runId), ['a', 'b']);
  assert.equal(long[0]?.line, 'Waiting 5 min for free memory – the PC where it works is full (0.0 GB free). It starts by itself. Closing chrome (2.4 GB) or ChatGPT (1.0 GB) would help.',
    'no relief freed anything: the line claims none');
  assert.equal(told, 1, 'one warn for the wait, not one per turn');
  const state = f.gate.state()!;
  assert.equal(state.waiting, 2);
  assert.equal(state.short, 'ram');
  assert.deepEqual(state.apps, [CHROME, CHATGPT]);
  for (let i = 0; i < LONG_WAIT_MS / 3000; i++) f.tick();
  assert.equal(f.reports.filter((r) => r.waitedMs !== undefined).length, 4, 'and again at 10 min');
  assert.equal(told, 1);
  f.state.free = 8 * 1024 * MIB;
  f.tick();
  (await a)!(); (await b)!(); first!();
  assert.equal(f.gate.state(), undefined, 'no wait, no state');
});

test('the long line names what Autark\'s relief really closed, and the limit that holds the turn', async () => {
  const f = gateWith({ relieve: async () => '2 idle engine processes' });
  f.state.commit = 300 * MIB; // RAM free, commit used up (07.12.2026)
  const first = await f.run('first');
  const held = f.run('held');
  await flush();
  assert.equal(f.reports[0]?.short, 'commit');
  for (let i = 0; i < LONG_WAIT_MS / 3000; i++) f.tick();
  assert.equal(f.reports.at(-1)?.line, 'Waiting 5 min for free memory – the PC where it works is full (0.3 GB free). Autark closed 2 idle engine processes. It starts by itself.',
    'the GB of the commit that holds it, not the 8 GB of free RAM');
  assert.equal(f.gate.state()?.relieved, '2 idle engine processes');
  f.state.commit = 6 * 1024 * MIB;
  f.tick();
  (await held)!(); first!();
  assert.equal(longWaitLine({ freeMiB: 900, reservedMiB: 0, targetMiB: 1802, pressured: true, short: 'pressure', waitedMs: 12 * 60_000 }),
    'Waiting 12 min for free memory – the PC where it works is full. It starts by itself.');
});

test('STATUS.md: a Memory line names the wait, its limit, what Autark freed and the biggest apps', () => {
  const lines = statusLines({ problems: [], memory: { waiting: 3, waitedMs: 12 * 60_000, freeMiB: 1229, commitFreeMiB: 250, commitUsedPct: 98.9, short: 'commit', relieved: '2 idle engine processes, 3 hidden browser pages', apps: [CHROME] } });
  assert.deepEqual(lines, [{ word: 'waits', part: 'Memory', reason: "3 turns wait for free memory, the oldest 12 min (Windows' commit limit is nearly used up, 1.2 GB RAM free, commit 99 % used) – each starts by itself when memory frees; Autark already closed 2 idle engine processes, 3 hidden browser pages; biggest other apps: chrome (2.4 GB) – computer.memory shows which stand unused" }]);
});

test('relief: idle engine processes and hidden browser pages, each on its own, in one log line', async () => {
  const logged: unknown[] = [];
  const s = {
    engines: { all: () => [{ releaseIdle: async () => 2 }, {}, { releaseIdle: async () => { throw new Error('broken'); } }] },
    host: { memory: { info: async () => ({ totalKb: 1, freeKb: 1 }), relieve: async () => ({ tabs: 3 }) } },
    log: { info: (_m: string, data: unknown) => logged.push(data), debug() {}, warn() {}, error() {} },
  } as unknown as Parameters<typeof relieveMemory>[0];
  assert.equal(await relieveMemory(s), '2 idle engine processes, 3 hidden browser pages');
  assert.deepEqual(logged, [{ processes: 2, tabs: 3 }]);
  const none = { ...s, engines: { all: () => [] }, host: {} } as unknown as Parameters<typeof relieveMemory>[0];
  assert.equal(await relieveMemory(none), undefined);
  assert.equal(logged.length, 1, 'a pass that freed nothing writes no line');
});

test('readings: Windows commit from main\'s reading (cached, refreshed in the background), PSI and macOS levels', async () => {
  let now = 0;
  let asked = 0;
  const readings = new MemoryReadings({ platform: 'win32', now: () => now, info: async () => { asked++; return { totalKb: 12_300_000, freeKb: 1_500_000, swapTotalKb: 22_700_000, swapFreeKb: 250_000 }; } });
  assert.equal(readings.commit(), undefined, 'unknown until the first reading came back – never a wait on a process');
  await flush();
  assert.equal(readings.commit(), 250_000 * 1024);
  assert.equal(asked, 1, 'cached for three seconds');
  assert.ok(Math.abs(readings.commitUsed()! - (1 - 250_000 / 22_700_000)) < 1e-9);
  now += 3000;
  readings.commit();
  await flush();
  assert.equal(asked, 2);
  assert.deepEqual(commitOf({ totalKb: 1, freeKb: 1 }), undefined, 'a reading without page-file numbers counts nothing');

  const psi = 'some avg10=40.00 avg60=20.00 avg300=5.00 total=1\nfull avg10=12.50 avg60=3.00 avg300=1.00 total=1\n';
  assert.equal(parsePsiFull(psi), 12.5);
  assert.equal(parsePsiFull('nothing'), undefined);
  assert.equal(new MemoryReadings({ platform: 'linux', now: () => 0, psi: () => psi }).pressured(), true);
  assert.equal(new MemoryReadings({ platform: 'linux', now: () => 0, psi: () => psi.replace('12.50', '0.40') }).pressured(), false);
  assert.equal(new MemoryReadings({ platform: 'linux', now: () => 0, psi: () => undefined }).pressured(), false, 'a kernel without PSI holds nothing');
  assert.equal(new MemoryReadings({ platform: 'darwin', now: () => 0, macLevel: () => 4 }).pressured(), true);
  assert.equal(new MemoryReadings({ platform: 'darwin', now: () => 0, macLevel: () => 2 }).pressured(), false);
  assert.equal(new MemoryReadings({ platform: 'win32', now: () => 0 }).commit(), undefined, 'headless Windows: no commit reading, RAM only');
});

test('what the whole PC uses: Windows\' commit once it is known, RAM elsewhere; commit alone decides there whether it is critical', async () => {
  const windows = new MemoryReadings({ platform: 'win32', now: () => 0, freemem: () => 100 * MIB, info: async () => ({ totalKb: 12_300_000, freeKb: 100_000, swapTotalKb: 22_700_000, swapFreeKb: 2_700_000 }) });
  assert.equal(windows.inUse(), undefined, 'not read yet');
  await flush();
  assert.equal(windows.inUse(), 20_000_000 * 1024);
  assert.equal(criticalMemory(windows), false, 'little RAM but commit left: Windows pages, nothing has to end');
  const linux = new MemoryReadings({ platform: 'linux', now: () => 0, freemem: () => 3 * GIB, totalmem: () => 8 * GIB, psi: () => undefined });
  assert.equal(linux.inUse(), 8 * GIB - linux.available());
  const state = { commit: undefined as number | undefined, free: 4 * GIB, pressured: false };
  const critical = () => criticalMemory({ commit: () => state.commit, available: () => state.free, pressured: () => state.pressured });
  assert.equal(critical(), false);
  state.pressured = true;
  assert.equal(critical(), true);
  Object.assign(state, { pressured: false, free: CRITICAL_BYTES - 1 });
  assert.equal(critical(), true);
  Object.assign(state, { commit: CRITICAL_BYTES - 1, free: 4 * GIB });
  assert.equal(critical(), true);
});

test('the biggest other apps: tasklist in German and English, ps; Autark\'s own and the system\'s left out', async () => {
  const german = '"chrome.exe","1","Console","1","1.250.000 K"\r\n"chrome.exe","2","Console","1","1.200.000 K"\r\n"ChatGPT.exe","3","Console","1","980.000 K"\r\n"Autark.exe","4","Console","1","900.000 K"\r\n"claude.exe","5","Console","1","450.000 K"\r\n"notepad.exe","6","Console","1","12.000 K"';
  const apps = biggest(parseTasklist(german));
  assert.deepEqual(apps.map((app) => app.name), ['chrome', 'ChatGPT']);
  assert.equal(apps[0]?.bytes, 2_450_000 * 1024);
  assert.deepEqual(biggest(parseTasklist('"chrome.exe","1","Console","1","1,250,000 K"')).map((app) => app.bytes), [1_250_000 * 1024]);
  assert.deepEqual(biggest(parsePs(' 900000 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome\n 400000 /usr/bin/claude\n')).map((app) => app.name), ['Google Chrome']);
  let reads = 0;
  let now = 0;
  const heavy = new HeavyApps(async () => { reads++; return [CHROME]; }, () => now, 60_000);
  assert.equal(heavy.list(), undefined);
  await flush();
  assert.deepEqual(heavy.list(), [CHROME]);
  now += 30_000;
  heavy.list();
  assert.equal(reads, 1, 'read at most once a minute');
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
