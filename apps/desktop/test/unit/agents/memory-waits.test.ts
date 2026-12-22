// Needless waits of parts (2.1.119): the readings with which the turn gate (agents/dispatch-memory.ts) held turns on a 12 GB PC
// on 22.12.2026, taken from its log. None of them was near the end of its memory: commit, what Windows really refuses when it
// is used up, stood at 3.8 GiB free or more each time. Beside them the cases in which the gate must go on holding.
// Owns: these assertions only.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { flush } from '../dispatcher/fakes.ts';
import { CRITICAL_BYTES, CRITICAL_RAM_BESIDE_COMMIT, TurnMemoryGate, type WaitNote } from '../../../src/runtime/agents/dispatch-memory.ts';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
const BUDGET = 6006; // half of the PC's RAM

/** MiB, as the log gives them; `starts`: turns that began within the last seconds; `used`: what all of Autark held. */
interface Readings { free: number; commit?: number; starts?: number; used?: number }

/** The moment of the readings; before it the PC has memory to spare. */
const HELD_AT = 1_060_000;

/** A gate with one long turn at work; the other turns of the last seconds run in another company of the same PC. */
async function gateAt(now: Readings) {
  const state = { at: HELD_AT - 60_000 };
  let check: (() => void) | undefined;
  const started: string[] = [];
  const notes: WaitNote[] = [];
  let quiet = true;
  const gate = new TurnMemoryGate({
    free: () => (quiet ? 8 * GIB : now.free * MIB), commit: () => (now.commit === undefined ? undefined : quiet ? 16 * GIB : now.commit * MIB),
    now: () => state.at, waitingForSplit: () => false,
    schedule: (next) => { check = next; return () => { check = undefined; }; },
    pc: {
      look: () => ({ turns: quiet ? [] : Array.from({ length: now.starts ?? 0 }, () => 1000 + state.at - HELD_AT),
        ...(now.used !== undefined && !quiet ? { use: { bytes: now.used * MIB, ageMs: 0, budget: BUDGET * MIB } } : {}) }),
      tell: () => {}, askRelief: () => {},
    },
  });
  const run = (runId: string, part = false) => void gate.acquire({ runId, ...(part ? { split: { splitId: runId, parentRunId: 'gone' } } : {}), signal: new AbortController().signal }, (note) => notes.push(note))
    .then((release) => { if (release) started.push(runId); });
  run('long');
  await flush();
  started.length = 0;
  quiet = false;
  state.at = HELD_AT;
  return {
    started, notes, run,
    parts: async (count: number) => { for (let n = 1; n <= count; n++) run(`p${n}`, true); await flush(); },
    later: async (ms: number) => { state.at += ms; check?.(); await flush(); },
  };
}

const HELD: ReadonlyArray<{ at: string; why: string; parts: number; readings: Readings }> = [
  { at: '05:28:22', why: 'budget', parts: 2, readings: { free: 2687, commit: 10_975, used: 5654 } },
  { at: '06:21:29', why: 'budget', parts: 1, readings: { free: 3182, commit: 9709, starts: 5, used: 3706 } },
  { at: '08:52:30', why: 'budget', parts: 1, readings: { free: 2770, commit: 9992, starts: 4, used: 4000 } },
  { at: '10:18:16', why: 'ram', parts: 10, readings: { free: 2596, commit: 12_910, starts: 4 } },
  { at: '10:20:54', why: 'ram', parts: 1, readings: { free: 964, commit: 7860, starts: 1 } },
  { at: '10:34:20', why: 'ram', parts: 1, readings: { free: 640, commit: 3855 } },
];

for (const { at, why, parts, readings } of HELD) {
  test(`22.12.2026, ${at}: ${parts} part(s) held for "${why}" with ${readings.free} MiB of RAM and ${readings.commit} MiB of commit free start at once`, async () => {
    const f = await gateAt(readings);
    await f.parts(parts);
    assert.deepEqual([f.started.length, f.notes.map((note) => note.short)], [parts, []]);
  });
}

test('little RAM and enough commit: the parts start a few at a time, seconds apart, and none waits for memory to come back', async () => {
  const f = await gateAt({ free: 680, commit: 8771 }); // 05:43:07: three parts and a turn held
  await f.parts(3);
  assert.equal(f.started.length, 2, 'the third waits until the reading shows the first two');
  await f.later(6000);
  assert.equal(f.started.length, 3);
});

test('the PC keeps its protection: Windows\' commit below 1 GiB holds a further turn whatever RAM is free', async () => {
  const f = await gateAt({ free: 6000, commit: CRITICAL_BYTES / MIB - 1 });
  await f.parts(1);
  assert.deepEqual([f.started, f.notes.map((note) => [note.short, note.targetMiB])], [[], [['commit', 1024]]]);
});

test('… and so does RAM below 512 MiB beside enough commit; without a commit reading (Linux, macOS) the mark stays 1 GiB', async () => {
  assert.equal(CRITICAL_RAM_BESIDE_COMMIT, 512 * MIB);
  const windows = await gateAt({ free: 511, commit: 9000 });
  await windows.parts(1);
  assert.deepEqual([windows.started, windows.notes.map((note) => [note.short, note.targetMiB])], [[], [['ram', 512]]]);
  const linux = await gateAt({ free: 1023 });
  await linux.parts(1);
  assert.deepEqual([linux.started, linux.notes.map((note) => [note.short, note.targetMiB])], [[], [['ram', 1024]]]);
});

test('a hundred parts at once: only as many start as really fit, each counted with what it takes', async () => {
  const f = await gateAt({ free: 9000, commit: 4096 });
  await f.parts(100);
  assert.equal(f.started.length, 13, '3 GiB above the mark, 240 MiB for each');
  assert.deepEqual([f.notes.at(-1)?.short, f.notes.at(-1)?.reservedMiB], ['commit', 13 * 240]);
  const ram = await gateAt({ free: 2048, commit: 16_000 });
  await ram.parts(100);
  assert.equal(ram.started.length, 11, '1.5 GiB above the mark, 150 MiB for each');
});

test('after a restart: a start counts until its engine is up, so the next parts wait until the first ones show; one that never comes counts half a minute', async () => {
  const state = { at: 1_000_000 };
  let check: (() => void) | undefined;
  const started: string[] = [];
  const gate = new TurnMemoryGate({
    free: () => 3 * GIB, commit: () => 4 * GIB, now: () => state.at, waitingForSplit: () => false,
    schedule: (next) => { check = next; return () => { check = undefined; }; },
  });
  for (let n = 1; n <= 27; n++) void gate.acquire({ runId: `p${n}`, engineLater: true, split: { splitId: `p${n}`, parentRunId: 'gone' }, signal: new AbortController().signal }, () => {}).then(() => started.push(`p${n}`));
  const later = async (ms: number) => { state.at += ms; check?.(); await flush(); return started.length; };
  assert.equal(await later(0), 13, '3 GiB of commit above the mark, 240 MiB for each');
  assert.equal(await later(12_000), 13, 'the engines are still to come');
  for (const runId of started.slice(0, 12)) gate.engineStarts(runId);
  assert.equal(await later(4000), 13, 'they do not show in the readings yet');
  assert.equal(await later(1000), 25, 'twelve show, the thirteenth still counts');
  for (const runId of started.slice(13)) gate.engineStarts(runId);
  assert.equal(await later(5000), 27);
});

test('over its budget Autark leaves the last stretch to the person\'s programs: a part waits, an own turn starts', async () => {
  for (const [readings, low] of [[{ free: 4000, commit: 2000 }, true], [{ free: 1000, commit: 9000 }, true], [{ free: 1100, commit: 2100 }, false], [{ free: 2000 }, true], [{ free: 2100 }, false]] as const) {
    const f = await gateAt({ ...readings, used: 7000 });
    await f.parts(1);
    assert.deepEqual([f.started, f.notes.map((note) => note.short)], low ? [[], ['budget']] : [['p1'], []], JSON.stringify(readings));
    f.run('own');
    await flush();
    assert.ok(f.started.includes('own'), JSON.stringify(readings));
  }
});
