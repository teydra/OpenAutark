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
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { flush } from '../dispatcher/fakes.ts';
import { BUDGET_MAX_MS, CRITICAL_BYTES, LONG_WAIT_MS, OTHERS_MAX_MS, PARKED_RELIEF_MS, RELIEF_MS, TurnMemoryGate, type WaitNote } from '../../../src/runtime/agents/dispatch-memory.ts';
import { QUEUE_WORDS, longWaitLine } from '../../../src/runtime/agents/wait-words.ts';
import { BEAT_MS, MEASURE_MS, PcMemory, STALE_MS, budgetOf } from '../../../src/runtime/system/pc-memory.ts';
import { LIST_TIMEOUT_MS, type HeavyCommand, type PcUsage } from '../../../src/runtime/system/pc-usage.ts';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
const TOTAL = 12 * GIB; // teydra-server: the automatic budget is 6 GiB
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

test('a start of another company counts until the reading shows it', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  const b = f.company('company-2');
  f.state.free = CRITICAL_BYTES + 100 * MIB; // room for one more engine, not for two
  await a.run('a1');
  void b.run('b1'); // reads the same free memory as a1 did, part of it already promised
  await flush();
  assert.deepEqual(b.started, []);
  await f.pass(6000);
  assert.deepEqual(b.started, ['b1'], 'the reading now holds it');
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

test('the companies the minute held start one after the other, a minute apart, not all at once', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  const others = ['company-2', 'company-3', 'company-4', 'company-6'].map((id) => f.company(id));
  f.state.free = 600 * MIB;
  await a.run('long');
  for (const one of others) void one.run(one.id);
  const started = () => others.filter((one) => one.started.length).length;
  const seen: number[] = [];
  for (let minute = 1; minute <= 5; minute++) { await f.pass(OTHERS_MAX_MS); seen.push(started()); }
  assert.deepEqual(seen, [1, 2, 3, 4, 4], 'one more each minute while memory stays critical');
});

test('starts elsewhere never hold a company longer than five minutes', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  const b = f.company('company-2');
  f.state.free = 600 * MIB;
  await a.run('long');
  void b.run('b1');
  for (let at = 0; at < LONG_WAIT_MS - BEAT_MS; at += BEAT_MS) {
    a.memory.tell(new Map([[`short-${at}`, 0]])); // the other company starts something all the time
    await f.pass(BEAT_MS);
  }
  assert.deepEqual(b.started, []);
  a.memory.tell(new Map([['short-last', 0]]));
  await f.pass(BEAT_MS);
  assert.deepEqual(b.started, ['b1']);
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

test('a company at work for hours keeps its entry fresh', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  const b = f.company('company-2');
  await a.run('long');
  await f.pass(STALE_MS * 3);
  f.state.free = 600 * MIB;
  void b.run('b1');
  await flush();
  assert.deepEqual(b.started, []);
});

test('without a folder for all companies (headless, a test profile) the gate works as it did alone', async (t) => {
  const f = pc(t, { folder: false });
  const a = f.company('first');
  f.state.free = 600 * MIB;
  await a.run('a1');
  void a.run('a2');
  await f.pass(BEAT_MS);
  assert.deepEqual(a.started, ['a1']);
  assert.deepEqual(readdirSync(f.dir), []);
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

test('the budget is one for the PC: what the others hold counts, and starts since the measurement too', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  const b = f.company('company-2');
  await a.run('a1');
  f.state.usage = { bytes: 6 * GIB - 200 * MIB, heavy: [] }; // one engine more, not two
  f.state.free = LOW;
  await f.pass(BEAT_MS);
  await b.run('b1');
  void b.run('b-part-1', { parent: 'b1' });
  await flush();
  assert.deepEqual(b.started, ['b1'], 'b1 took the room company first measured');
  assert.equal(f.state.measured, 1, 'one measurement serves every company');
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

test('with nothing else at work a part starts whatever the budget says', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  const release = await a.run('parent');
  f.state.usage = { bytes: 8 * GIB, heavy: [] };
  f.state.free = LOW;
  await f.pass(BEAT_MS);
  void a.run('part', { parent: 'parent' });
  await flush();
  release!();
  await flush();
  assert.deepEqual(a.started, ['parent', 'part']);
});

test('nothing is measured while nobody works or while the whole PC uses less than the budget', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  await f.pass(3 * MEASURE_MS);
  assert.equal(f.state.measured, 0, 'a quiet PC');
  await a.run('a1');
  f.state.inUse = 5 * GIB;
  await f.pass(3 * MEASURE_MS);
  assert.equal(f.state.measured, 0, 'Autark cannot hold more than the PC does');
  f.state.inUse = 9 * GIB;
  f.state.usage = { bytes: 4 * GIB, heavy: [] };
  await f.pass(3 * MEASURE_MS);
  assert.equal(f.state.measured, 3, 'else once a minute');
});

test('what may be a heavy command goes to the company it runs below, once per measurement; the others hear that they have none', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  const b = f.company('company-2');
  await a.run('a1');
  const command: HeavyCommand = { runtime: b.pid, root: 776, pid: 777, created: 5, name: 'node', bytes: 4 * GIB };
  f.state.usage = { bytes: 5 * GIB, heavy: [command, { ...command, pid: 778, bytes: 1.4 * GIB }] };
  await f.pass(2 * BEAT_MS);
  assert.deepEqual([a.heavy, b.heavy], [[[]], [[command]]], 'less than a quarter of the budget is not worth a word');
  await f.pass(2 * BEAT_MS);
  assert.equal(b.heavy.length, 1);
});

test('while memory is critical the PC is measured at every beat, and who measured looks at it at once', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  f.state.usage = { bytes: 7 * GIB, heavy: [{ runtime: a.pid, root: 776, pid: 777, created: 5, name: 'pwsh', bytes: 2.5 * GIB }] };
  await a.run('a1');
  await f.pass(6 * BEAT_MS);
  const calm = f.state.measured;
  assert.ok(calm <= 3, 'every half a minute over the budget');
  f.state.critical = true;
  const heard = a.heavy.length;
  await f.pass(BEAT_MS);
  assert.deepEqual([f.state.measured - calm, a.heavy.length - heard, a.heavy.at(-1)?.[0]?.pid], [1, 1, 777]);
  await f.pass(3 * BEAT_MS);
  assert.equal(f.state.measured - calm, 4);
});

test('one company lists the processes at a time; one that hangs or dies holds the others only until its listing is given up', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  const b = f.company('company-2');
  await a.run('a1');
  await b.run('b1');
  let done!: () => void;
  f.state.listing = new Promise((resolve) => { done = resolve; });
  f.state.usage = { bytes: 7 * GIB, heavy: [] };
  await f.pass(2 * BEAT_MS);
  assert.equal(f.state.measured, 1, 'before: each company listed, and the second one\'s result came seconds after the first');
  assert.equal(await b.memory.alone(async () => 'listed'), undefined, 'nor for the guard');
  done();
  await f.pass(BEAT_MS);
  assert.equal(f.state.measured, 1, 'its result serves both');
  assert.equal(await b.memory.alone(async () => 'listed'), 'listed');

  f.state.listing = new Promise(() => {}); // the next one never comes back
  await f.pass(2 * MEASURE_MS);
  assert.ok(f.state.measured >= 3, `the other company took over: ${f.state.measured}`);
  assert.ok(LIST_TIMEOUT_MS < MEASURE_MS);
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

test('parked parts ask for relief once when the parking begins, then every few minutes', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  await a.run('parent');
  f.state.usage = { bytes: 8 * GIB, heavy: [] };
  f.state.free = LOW;
  await f.pass(BEAT_MS);
  void a.run('part', { parent: 'parent' });
  await flush();
  assert.equal(a.relieved(), 1);
  await f.pass(PARKED_RELIEF_MS - BEAT_MS);
  assert.equal(a.relieved(), 1, 'before: every minute, and every company closed its idle engines each time');
  await f.pass(BEAT_MS);
  assert.equal(a.relieved(), 2);
});

test('a part the budget holds hears that reason, also while another turn waits for free memory', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  await a.run('parent');
  f.state.usage = { bytes: 8 * GIB, heavy: [] };
  f.state.free = LOW;
  await f.pass(BEAT_MS);
  void a.run('part', { parent: 'parent' });
  await f.pass(LONG_WAIT_MS - 1);
  f.state.free = 300 * MIB;
  void a.run('own');
  void a.run('own-2');
  f.state.free = CRITICAL_BYTES + 100 * MIB; // room for one more engine, not for two: one starts, the other waits for memory
  await f.pass(1);
  assert.deepEqual(a.started, ['parent', 'own']);
  assert.deepEqual(a.notes.map((note) => [note.short, note.waitedMs]), [['budget', undefined], ['ram', undefined], ['ram', undefined], ['budget', LONG_WAIT_MS]]);
});

test('the gate reads the ledger once for each look at its queue', async () => {
  let looks = 0;
  const gate = new TurnMemoryGate({
    free: () => LOW, now: () => 1_000_000, waitingForSplit: () => false, schedule: () => () => {},
    pc: { look: () => { looks += 1; return { turns: [60_000], use: { bytes: 8 * GIB, ageMs: 0, budget: 6 * GIB } }; }, tell: () => {}, askRelief: () => {} },
  });
  const signal = new AbortController().signal;
  await gate.acquire({ runId: 'parent', signal }, () => {});
  assert.equal(looks, 1);
  void gate.acquire({ runId: 'part', split: { splitId: 's', parentRunId: 'parent' }, signal }, () => {});
  assert.equal(looks, 2, 'before: three reads of every company\'s file');
});

test('an entry that could not be written is written at the next beat', async (t) => {
  const f = pc(t);
  const file = path.join(f.dir, 'first.json');
  mkdirSync(file); // the write fails
  const a = f.company('first');
  await a.run('a1');
  rmdirSync(file);
  await f.pass(BEAT_MS);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).turns.length, 1, 'before: up to a minute later');
});

test('the budget is automatic: half of the RAM, 3 GB at least', () => {
  assert.equal(budgetOf(12 * GIB), 6 * GIB);
  assert.equal(budgetOf(4 * GIB), 3 * GIB, 'less would only ever hold parts back');
  assert.equal(budgetOf(64 * GIB), 32 * GIB);
});

test('19.12.2026: the number an older version still writes into its entry changes nothing, the rest of the entry counts', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  const old = f.company('company-2');
  await old.run('b1');
  writeFileSync(old.file, JSON.stringify({ ...JSON.parse(readFileSync(old.file, 'utf8')), gb: 40 }));
  f.state.usage = { bytes: 7 * GIB, heavy: [] }; // over the automatic 6 GiB, far below 40
  f.state.free = LOW;
  await a.run('parent');
  await f.pass(BEAT_MS);
  assert.equal(a.memory.look().turns.length, 1, 'its turn is seen');
  assert.equal(a.memory.look().use?.budget, 6 * GIB);
  void a.run('part', { parent: 'parent' });
  await flush();
  assert.deepEqual(a.started, ['parent'], 'the automatic limit holds the part back');
});

test('the ledger holds numbers only, and a wait for the budget has its own words', async (t) => {
  const f = pc(t);
  const a = f.company('first');
  await a.run('run_secret');
  assert.ok(!readFileSync(a.file, 'utf8').includes('run_secret'));
  assert.match(QUEUE_WORDS.budget.line, /^Waiting/);
  assert.match(longWaitLine({ freeMiB: 5000, reservedMiB: 0, targetMiB: 1024, short: 'budget', waitedMs: 300_000 }), /^Waiting 5 min .*It starts by itself\.$/);
});
