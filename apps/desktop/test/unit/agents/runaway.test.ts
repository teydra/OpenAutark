// A command that takes the PC down (18.12.2026, agents/runaway.ts): its turn hears it first; it is ended 30 s to 2 min after that
// warning when it is still that big, memory still critical and a fresh list of processes still shows it below this runtime.
// Engines, turns, Apps' servers and other companies' processes are never ended.
// Owns: these assertions only.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { GRACE_MS, RunawayGuard, SPENT_BYTES, spentMemory, WARNING_MS } from '../../../src/runtime/agents/runaway.ts';
import { heavyFrom } from '../../../src/runtime/system/pc-memory.ts';
import { commandsOf, type HeavyCommand, type UsageRow } from '../../../src/runtime/system/pc-usage.ts';
import type { ShellOwner } from '../../../src/runtime/system/shell-job.ts';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
const BUDGET = 6 * GIB;
const RUNTIME = 11;
const row = (pid: number, parent: number, name: string, mib: number, created = pid): UsageRow => ({ pid, parent, name, bytes: mib * MIB, created });

/** This runtime 11: engine 50 (run_a), engine 51 (run_b); another company's runtime 12. */
const BASE: UsageRow[] = [row(10, 1, 'Autark.exe', 80), row(11, 10, 'Autark.exe', 150), row(12, 1, 'Autark.exe', 150), row(50, 11, 'claude.exe', 200), row(51, 11, 'claude.exe', 200)];
/** run_a's command: the shell 777 with the program that takes 4 GiB. */
const COMMAND: UsageRow[] = [row(777, 50, 'pwsh.exe', 60), row(778, 777, 'node.exe', 4036)];
/** An App's server as Windows starts it: `cmd /c npx …`, with a shell of npx's own in between. */
const APP: UsageRow[] = [row(60, 11, 'cmd.exe', 5), row(61, 60, 'node.exe', 60), row(62, 61, 'cmd.exe', 5), row(63, 62, 'node.exe', 5000)];

function guarded(processes: UsageRow[] = [...BASE, ...COMMAND]) {
  const state = { critical: true, spent: false, now: 1_000_000, processes: processes as UsageRow[] | undefined, shells: new Map<number, ShellOwner>(), atWork: [{ agentId: '1.1.1', runId: 'run_a' }, { agentId: '1.1.2', runId: 'run_b' }], ends: (count: number) => count, listed: () => {} };
  const told: Array<{ runId: string; text: string }> = [];
  const ended: number[][] = [];
  const guard = new RunawayGuard({
    now: () => state.now,
    runtime: RUNTIME,
    critical: () => state.critical,
    spent: () => state.spent,
    leases: () => [{ pid: 50, owner: 'claude:run_a', turn: true }, { pid: 51, owner: 'claude:run_b', turn: true }, { pid: 52, owner: 'codex:acc_1', turn: true }, { pid: 60, owner: 'app', turn: false }, { pid: 65, owner: 'app' }],
    shells: () => state.shells,
    runs: () => [...state.atWork, { agentId: '1.1.3', runId: 'run_waiting', queued: 'memory' }],
    tell: async (_agentId, runId, text) => { told.push({ runId, text }); },
    list: async () => { state.listed(); return state.processes; },
    end: async (found) => { ended.push(found.map((one) => one.pid)); for (const one of found) state.shells.delete(one.pid); return state.ends(found.length); }, // as shell-job.ts: an ended command is known no more
    warn: () => {},
  });
  const seen = commandsOf(processes, RUNTIME);
  return {
    state, told, ended, seen,
    /** `ms` later a measurement shows `found`. */
    async later(ms: number, found: HeavyCommand[] = seen) { state.now += ms; await guard.saw(found, BUDGET); },
  };
}

test('the turn that runs the command hears it first; still that big half a minute later, the command ends with all it started, the engine stays', async () => {
  const f = guarded();
  await f.later(0);
  assert.deepEqual([f.ended, f.told.map((line) => line.runId)], [[], ['run_a']]);
  assert.match(f.told[0]!.text, /node.* \(4\.0 GB\), process 777/);
  await f.later(GRACE_MS);
  assert.deepEqual([f.ended, f.told.map((line) => line.runId)], [[[777, 778]], ['run_a', 'run_a']]);
  assert.match(f.told[1]!.text, /^Autark ended a command/);
});

test('22.12.2026, 12:19: a pwsh that read a 180 MB file as text held 2.5 GB while Windows ran out of commit – below half the budget, and it ends all the same', async () => {
  const f = guarded([...BASE, row(777, 50, 'pwsh.exe', 2560)]);
  await f.later(0);
  assert.match(f.told[0]!.text, /holds a lot of it: pwsh.* \(2\.5 GB\), process 777/);
  await f.later(GRACE_MS);
  assert.deepEqual(f.ended, [[777]]);
  const build = guarded([...BASE, row(777, 50, 'pwsh.exe', 60), row(778, 777, 'node.exe', 1300)]);
  await build.later(0);
  await build.later(GRACE_MS);
  assert.deepEqual([build.told, build.ended], [[], []], 'a type check of 1.3 GB goes on');
});

test('Windows\' commit is nearly gone: the command ends at the first measurement, and its turn hears it then; a fresh list still decides', async () => {
  const f = guarded([...BASE, row(777, 50, 'pwsh.exe', 2560), row(790, 51, 'pwsh.exe', 1600)]);
  f.state.spent = true;
  f.state.processes = BASE; // it ended by itself meanwhile
  await f.later(0);
  assert.deepEqual([f.ended, f.told], [[], []]);
  f.state.processes = [...BASE, row(777, 50, 'pwsh.exe', 2560), row(790, 51, 'pwsh.exe', 1600)];
  await f.later(10_000);
  assert.deepEqual(f.ended, [[777]], 'the biggest first');
  assert.deepEqual(f.told.map((line) => [line.runId, /^Autark ended a command/.test(line.text)]), [['run_a', true]]);
  const warned = guarded();
  await warned.later(0);
  warned.state.spent = true;
  await warned.later(5000);
  assert.deepEqual(warned.ended, [[777, 778]], 'a grace that runs ends too');
  assert.deepEqual([spentMemory({ commit: () => SPENT_BYTES - 1 }), spentMemory({ commit: () => SPENT_BYTES }), spentMemory({ commit: () => undefined })], [true, false, false]);
});

test('the grace never shrinks: a measurement sooner than that, by this company or another, ends nothing and does not start it again', async () => {
  const f = guarded();
  await f.later(0);
  await f.later(1);
  await f.later(GRACE_MS - 2);
  assert.deepEqual([f.ended, f.told.length], [[], 1]);
  await f.later(1);
  assert.equal(f.ended.length, 1);
});

test('a warning expires: the same command in a later shortage is warned anew and gets its grace again', async () => {
  const f = guarded();
  await f.later(0);
  await f.later(WARNING_MS + 1);
  assert.deepEqual([f.ended, f.told.length], [[], 2], 'before: ended at once, ten minutes after a warning nobody remembers');
  await f.later(GRACE_MS - 1);
  assert.deepEqual(f.ended, []);
  await f.later(1);
  assert.equal(f.ended.length, 1);
});

test('only a fresh list ends something: not a pid that is gone, reused, elsewhere or smaller, and not when memory came back', async () => {
  const other = BASE.filter((one) => one.pid !== 50);
  const now: Record<string, UsageRow[]> = {
    'it ended': BASE,
    'its pid is another command now': [...BASE, row(777, 50, 'pwsh.exe', 60, 9000), row(778, 777, 'node.exe', 4036, 9001)],
    'its pid is another company\'s now': [...BASE, row(777, 12, 'pwsh.exe', 60), row(778, 777, 'node.exe', 4036)],
    'its pid is a program of the person now': [...BASE, row(777, 1, 'pwsh.exe', 60), row(778, 777, 'node.exe', 4036)],
    'its engine ended': [...other, ...COMMAND],
    'its engine\'s pid is a younger program': [...other, row(50, 11, 'claude.exe', 200, 5000), ...COMMAND],
    'it let go': [...BASE, row(777, 50, 'pwsh.exe', 60), row(778, 777, 'node.exe', 900)],
  };
  for (const [what, processes] of Object.entries(now)) {
    const f = guarded();
    await f.later(0);
    f.state.processes = processes;
    await f.later(GRACE_MS);
    assert.deepEqual([f.ended, f.told.length], [[], 1], what);
  }
  const f = guarded();
  await f.later(0);
  f.state.listed = () => { f.state.critical = false; };
  await f.later(GRACE_MS);
  assert.deepEqual(f.ended, [], 'memory came back while the list was read');
});

test('the processes cannot be listed now: nothing ends, and the next measurement tries again', async () => {
  const f = guarded();
  const { processes } = f.state;
  await f.later(0);
  f.state.processes = undefined;
  await f.later(GRACE_MS);
  assert.deepEqual(f.ended, []);
  f.state.processes = processes;
  await f.later(GRACE_MS);
  assert.deepEqual([f.ended.length, f.told.length], [1, 2]);
});

test('an App\'s server never ends, also behind cmd /c and npx, nor is anyone told to end it; nor does an engine itself', async () => {
  const f = guarded([...BASE, ...APP, row(65, 11, 'node.exe', 4500), row(66, 11, 'node.exe', 4500)]);
  assert.ok(f.seen.some((one) => one.pid === 62) && f.seen.some((one) => one.pid === 65), 'the list alone cannot tell them from a command');
  for (let at = 0; at < 4; at++) await f.later(GRACE_MS);
  const engine = guarded([...BASE.filter((one) => one.pid !== 50), row(50, 11, 'claude.exe', 5000)]);
  for (let at = 0; at < 4; at++) await engine.later(GRACE_MS);
  assert.deepEqual([f.ended, f.told, engine.ended, engine.told], [[], [], [], []]);
});

test('what the ledger says is never trusted: another company\'s process is not touched, a wrong entry ends nothing', async () => {
  const entry = (patch: Partial<HeavyCommand>): HeavyCommand[] => [{ runtime: RUNTIME, root: 50, pid: 63, created: 63, name: 'node.exe', bytes: 5000 * MIB, ...patch }];
  const f = guarded([...BASE, ...APP]);
  for (const wrong of [entry({}), entry({ runtime: 12, root: 12, pid: 12 }), entry({ root: 50, pid: 11, created: 11 }), entry({ pid: 1, created: 1 })]) {
    for (let at = 0; at < 4; at++) await f.later(GRACE_MS, wrong);
  }
  assert.deepEqual(f.ended, []);
});

test('nothing ends while memory is not critical, the command is no longer heavy or another one took its place', async () => {
  const f = guarded();
  const command = f.seen.find((one) => one.pid === 777)!;
  f.state.critical = false;
  await f.later(0);
  await f.later(GRACE_MS);
  assert.deepEqual(f.told, [], 'a big build on a PC with room is nobody\'s trouble');
  f.state.critical = true;
  await f.later(GRACE_MS);
  await f.later(GRACE_MS, [{ ...command, bytes: heavyFrom(BUDGET) - 1 }]); // it shrank
  await f.later(GRACE_MS);
  await f.later(GRACE_MS, [{ ...command, pid: 779, created: 779 }]);
  f.state.critical = false;
  await f.later(GRACE_MS); // memory came back: the warning is over
  f.state.critical = true;
  await f.later(GRACE_MS);
  await f.later(GRACE_MS, []); // a measurement without it: over too
  await f.later(GRACE_MS);
  assert.deepEqual(f.ended, [], 'none of them was found twice in a row while memory was critical');
  assert.equal(f.told.length, 5);
});

test('24.12.2026: a command of the shell tool is told to the turn that started it, before and after it ends, and to no other; it counts only while it runs', async () => {
  const f = guarded([...BASE, row(70, 11, 'pwsh.exe', 4096)]);
  f.state.shells.set(70, { agentId: '1.1.2', runId: 'run_b' });
  await f.later(0);
  assert.deepEqual(f.told.map((line) => line.runId), ['run_b'], 'before: every turn at work read that a command of its own took the memory');
  await f.later(GRACE_MS);
  assert.deepEqual([f.ended, f.told.map((line) => line.runId)], [[[70]], ['run_b', 'run_b']]);
  const over = guarded([...BASE, row(70, 11, 'pwsh.exe', 4096)]);
  over.state.shells.set(70, { agentId: '1.1.1', runId: 'run_a' });
  await over.later(0);
  over.state.shells.clear(); // the tool's command ended: what has the pid now is another child of the runtime
  await over.later(GRACE_MS);
  assert.deepEqual(over.ended, []);
});

test('a background command outlived its turn: what runs of the same agent hears it; nobody when nothing does, or when an agent of another PC started it, and it ends all the same', async () => {
  const cases: Array<[string, ShellOwner, string[]]> = [
    ['a later turn and a part of that agent', { agentId: '1.1.1', runId: 'run_over' }, ['run_a', 'run_part']],
    ['its agent has no turn now', { agentId: '1.1.9', runId: 'run_over' }, []],
    ['its agent waits for memory itself', { agentId: '1.1.3', runId: 'run_over' }, []],
    ['an agent of another PC', {}, []],
  ];
  for (const [what, owner, hears] of cases) {
    const f = guarded([...BASE, row(70, 11, 'pwsh.exe', 4096)]);
    f.state.atWork.push({ agentId: '1.1.1', runId: 'run_part' });
    f.state.shells.set(70, owner);
    await f.later(0);
    await f.later(GRACE_MS);
    assert.deepEqual([f.ended, f.told.map((line) => line.runId)], [[[70]], [...hears, ...hears]], what);
  }
});

test('an engine that carries several turns does not tell whose command it is: every turn at work hears it', async () => {
  const f = guarded([...BASE, row(52, 11, 'codex.exe', 200), row(790, 52, 'pwsh.exe', 4096)]);
  await f.later(0);
  assert.deepEqual(f.told.map((line) => line.runId), ['run_a', 'run_b']);
});

test('nothing could be ended: the turn is not told it was', async () => {
  const f = guarded();
  f.state.ends = () => 0;
  await f.later(0);
  await f.later(GRACE_MS);
  assert.deepEqual([f.ended.length, f.told.length], [1, 1]);
});
