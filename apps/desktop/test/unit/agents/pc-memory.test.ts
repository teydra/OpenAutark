// Autark limits its own memory on the whole PC (18.12.2026, Stanislaus: "Die App muss ihre eigenen Claude Codes oder sich selbst
// begrenzen, dass sie nicht unlimitiert Arbeitsspeicher frisst") – system/pc-memory.ts and what the gate makes of it
// (agents/dispatch-memory.ts). Several gates on one folder stand for the several companies of one PC:
// - critical memory: one start per PC, not one per company; another company's recent start counts; nobody stays stuck;
// - relief asked by one company reaches the others, quiet ones too;
// - over the budget and low on memory only further parts wait – a person's turn, an agent's own turn and an awaited part start –
//   and not for ever; with memory to spare no part waits;
// - a person's turn never waits for memory; the processes are listed by one company at a time;
// - a broken, missing or dead company's file holds nobody.
// Owns: these assertions only.

import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { flush } from '../dispatcher/fakes.ts';
import { BUDGET_MAX_MS, OTHERS_MAX_MS, RELIEF_MS, TurnMemoryGate, type WaitNote } from '../../../src/runtime/agents/dispatch-memory.ts';
import { BEAT_MS, MEASURE_MS, PcMemory, STALE_MS } from '../../../src/runtime/system/pc-memory.ts';
import { type HeavyCommand, type PcUsage } from '../../../src/runtime/system/pc-usage.ts';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
const TOTAL = 12 * GIB; // studio-server: the automatic budget is 6 GiB
const LOW = 1.5 * GIB; // low, not critical: from here on the budget counts

interface Turn { person?: boolean; parent?: string }

/** One PC: shared free memory, clock and folder; each company has its gate, its ledger file and its own pid. */
function pc(t: TestContext, options: { folder?: boolean } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'pc-memory-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = { now: 1_000_000, free: 8 * GIB, inUse: undefined as number | undefined, critical: false, dead: new Set<number>(), usage: undefined as PcUsage | undefined, listing: undefined as Promise<void> | undefined, measured: 0, awaited: new Set<string>() };
  const checks = new Set<() => void>();
  let pids = 100;
  const company = (id: string) => {
    const pid = ++pids;
    const started: string[] = [];
    const notes: WaitNote[] = [];
    const heavy: HeavyCommand[][] = [];
    let relieved = 0;
    const memory = new PcMemory({
      ...(options.folder === false ? {} : { dir }), id, pid, now: () => state.now, alive: (other) => !state.dead.has(other), total: TOTAL,
      relieve: async () => { relieved += 1; }, inUse: () => state.inUse, critical: () => state.critical,
      measure: async () => { state.measured += 1; await state.listing; return state.usage; }, onHeavy: (found) => heavy.push(found),
    });
    const gate = new TurnMemoryGate({
      free: () => state.free, now: () => state.now, waitingForSplit: (splitId) => state.awaited.has(splitId), pc: memory, relieve: async () => { relieved += 1; return undefined; },
      schedule: (check) => { checks.add(check); return () => { checks.delete(check); }; },
    });
    memory.open();
    return {
      id, pid, gate, memory, started, notes, heavy, file: path.join(dir, `${id}.json`),
      relieved: () => relieved,
      run: (runId: string, turn: Turn = {}) => gate.acquire({ runId, person: turn.person, ...(turn.parent ? { split: { splitId: runId, parentRunId: turn.parent } } : {}), signal: new AbortController().signal }, (note) => notes.push(note))
        .then((release) => { if (release) started.push(runId); return release; }),
    };
  };
  const all: Array<ReturnType<typeof company>> = [];
  return {
    dir, state,
    company: (id: string) => { const made = company(id); all.push(made); return made; },
    /** Time passes: every company's beat, then every gate's re-check. */
    async pass(ms: number) {
      for (let left = ms; left > 0; left -= BEAT_MS) {
        state.now += Math.min(left, BEAT_MS);
        for (const one of all) if (!state.dead.has(one.pid)) one.memory.beat();
        await flush();
        for (const check of [...checks]) check();
        await flush();
      }
    },
  };
}

test('critical memory: the whole PC starts one turn, not one per company, and the next follows when it ends', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  const b = f.company('company-2');
  f.state.free = 600 * MIB;
  const release = await a.run('a1');
  const held = b.run('b1');
  await flush();
  assert.deepEqual([a.started, b.started], [['a1'], []], 'before: the gate of company-2 saw no turn of its own and started one more');
  assert.equal(b.notes[0]?.short, 'ram');
  release!();
  await f.pass(3000);
  assert.deepEqual(b.started, ['b1'], 'the only turn of the PC ended: the next one starts within one re-check');
  (await held)!();
});

test('a company without a turn of its own is held by the others at most a minute', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  const b = f.company('company-2');
  f.state.free = 600 * MIB;
  await a.run('long');
  void b.run('b1');
  void b.run('b2');
  await f.pass(OTHERS_MAX_MS - BEAT_MS);
  assert.deepEqual(b.started, []);
  await f.pass(BEAT_MS);
  assert.deepEqual(b.started, ['b1'], 'one turn per company always runs in the end; the second one waits for memory');
});
test('a company that died, stopped writing or left a broken file holds nobody', async (t) => {
  const f = pc(t);
  const dead = f.company('first');
  const b = f.company('company-2');
  f.state.free = 600 * MIB;
  await dead.run('x');
  f.state.dead.add(dead.pid);
  await b.run('b1');
  assert.deepEqual(b.started, ['b1'], 'its process is gone');

  const c = f.company('company-3');
  writeFileSync(b.file, '{"pid": 102, "turns": "no');
  await c.run('c1');
  assert.deepEqual(c.started, ['c1'], 'a file nobody can read counts as no turn');

  const d = f.company('company-4');
  f.state.dead.add(c.pid); // no beat any more …
  f.state.now += STALE_MS + 1;
  f.state.dead.delete(c.pid); // … while its pid lives on in another program
  await d.run('d1');
  assert.deepEqual(d.started, ['d1'], 'an entry without a heartbeat is old');
});

test('relief asked by one company makes every company let go, a quiet one too, once', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  const quiet = f.company('company-2');
  await f.pass(BEAT_MS);
  f.state.free = 600 * MIB;
  await a.run('a1');
  assert.equal(a.relieved(), 1);
  await f.pass(BEAT_MS);
  assert.equal(quiet.relieved(), 1, 'its idle engines and hidden pages go too');
  await f.pass(RELIEF_MS - 2 * BEAT_MS);
  assert.equal(quiet.relieved(), 1, 'one request, one relief');
  assert.equal(a.relieved(), 1, 'the company that asked does not answer itself');
});

test('over the budget further parts wait; a person, an agent and an awaited part start; the part follows when there is room', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  await a.run('parent');
  f.state.usage = { bytes: 6.5 * GIB, heavy: [] };
  await f.pass(BEAT_MS);
  await a.run('early', { parent: 'parent' });
  assert.deepEqual(a.started.splice(1), ['early'], 'memory to spare: over the budget or not, it starts');
  f.state.free = LOW;
  await f.pass(BEAT_MS);
  void a.run('part', { parent: 'parent' });
  await flush();
  assert.deepEqual(a.started, ['parent'], 'before: parts went on starting until memory was critical');
  assert.equal(a.notes.at(-1)?.short, 'budget');
  f.state.awaited.add('awaited');
  await a.run('person', { person: true });
  await a.run('own');
  await a.run('awaited', { parent: 'parent' });
  assert.deepEqual(a.started, ['parent', 'person', 'own', 'awaited'], 'a waiting part is in nobody\'s way');
  f.state.usage = { bytes: 3 * GIB, heavy: [] };
  await f.pass(MEASURE_MS);
  assert.deepEqual(a.started.at(-1), 'part');
});

test('a part waits for the budget ten minutes at most, then one a minute starts', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  await a.run('parent');
  f.state.usage = { bytes: 8 * GIB, heavy: [] };
  f.state.free = LOW;
  await f.pass(BEAT_MS);
  void a.run('p1', { parent: 'parent' });
  void a.run('p2', { parent: 'parent' });
  await f.pass(BUDGET_MAX_MS - BEAT_MS);
  assert.deepEqual(a.started, ['parent']);
  await f.pass(BEAT_MS);
  assert.deepEqual(a.started, ['parent', 'p1']);
  await f.pass(RELIEF_MS);
  assert.deepEqual(a.started, ['parent', 'p1', 'p2']);
});

test('critical memory: a person\'s turn starts at once, other turns wait, and relief is asked for beside it', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  const b = f.company('company-2');
  f.state.free = 300 * MIB;
  await a.run('a1');
  void a.run('own');
  await flush();
  assert.deepEqual(a.started, ['a1']);
  await Promise.race([a.run('person', { person: true }), flush()]);
  await Promise.race([b.run('person-b', { person: true }), flush()]);
  assert.deepEqual([a.started, b.started], [['a1', 'person'], ['person-b']], 'before: it waited behind the running turn, in the other company up to five minutes');
  assert.deepEqual([a.relieved(), b.relieved()], [1, 1]);
});
