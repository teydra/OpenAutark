// A command that takes the PC down (18.12.2026, agents/runaway.ts): its turn hears it first; it is ended only when the next
// measurement finds the same command still that big and memory still critical. Engines and turns are never ended.
// Owns: these assertions only.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { RunawayGuard } from '../../../src/runtime/agents/runaway.ts';
import type { HeavyCommand } from '../../../src/runtime/system/pc-usage.ts';

const GIB = 1024 ** 3;
const BUDGET = 6 * GIB;
const heavy = (patch: Partial<HeavyCommand> = {}): HeavyCommand => ({ runtime: 1, engine: 50, pid: 777, name: 'node', bytes: 4 * GIB, ...patch });

function guarded() {
  const state = { critical: true };
  const told: Array<{ runId: string; text: string }> = [];
  const ended: number[] = [];
  const guard = new RunawayGuard({
    critical: () => state.critical,
    leases: () => [{ pid: 50, owner: 'claude:run_a' }, { pid: 51, owner: 'claude:run_b' }],
    runs: () => [{ agentId: '1.1.1', runId: 'run_a' }, { agentId: '1.1.2', runId: 'run_b' }, { agentId: '1.1.3', runId: 'run_waiting', queued: 'memory' }],
    tell: async (_agentId, runId, text) => { told.push({ runId, text }); },
    end: async (pid) => { ended.push(pid); },
    warn: () => {},
  });
  return { state, told, ended, saw: (command: HeavyCommand) => guard.saw(command, BUDGET) };
}

test('the turn that runs the command hears it first; still that big at the next measurement, it is ended and the turn told', async () => {
  const f = guarded();
  await f.saw(heavy());
  assert.deepEqual([f.ended, f.told.map((line) => line.runId)], [[], ['run_a']]);
  assert.match(f.told[0]!.text, /node \(4\.0 GB\), process 777/);
  await f.saw(heavy());
  assert.deepEqual([f.ended, f.told.map((line) => line.runId)], [[777], ['run_a', 'run_a']]);
  assert.match(f.told[1]!.text, /^Autark ended a command/);
});

test('nothing ends while memory is not critical, the command is smaller than half the budget or another one took its place', async () => {
  const f = guarded();
  f.state.critical = false;
  await f.saw(heavy());
  await f.saw(heavy());
  assert.deepEqual(f.told, [], 'a big build on a PC with room is nobody\'s trouble');
  f.state.critical = true;
  await f.saw(heavy());
  await f.saw(heavy({ bytes: BUDGET / 2 - 1 })); // it shrank
  await f.saw(heavy());
  await f.saw(heavy({ pid: 778 }));
  f.state.critical = false;
  await f.saw(heavy({ pid: 778 })); // memory came back: the count starts again
  f.state.critical = true;
  await f.saw(heavy({ pid: 778 }));
  assert.deepEqual(f.ended, [], 'none of them was found twice in a row while memory was critical');
  assert.equal(f.told.length, 4);
});

test('a command of the shell tool names no turn: every turn at work hears it, a waiting one does not', async () => {
  const f = guarded();
  await f.saw(heavy({ engine: undefined }));
  assert.deepEqual(f.told.map((line) => line.runId), ['run_a', 'run_b']);
});
