// 2.1.204 (23.12.2026): a command that shows no sign of work is noticed once per quiet phase, a working one never, and without
// a list of processes, or after the PC slept, nobody judges (agents/quiet-commands.ts).
// Owns: these assertions only. Never: lists real processes.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { QuietCommands, type Silence } from '../../../src/runtime/agents/quiet-commands.ts';
import type { UsageRow } from '../../../src/runtime/system/pc-usage.ts';

const MIN = 60_000;
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

/** A PC with one command: the broker 10, its shell 11 and the program 12. */
function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const row = (pid: number, parent: number, more: Partial<UsageRow> = {}): UsageRow => ({ pid, parent, name: `p${pid}`, bytes: 1, created: pid, cpuMs: 0, ioBytes: 0, ...more });
  const pc = { rows: [row(1, 0), row(10, 1), row(11, 10), row(12, 11), row(99, 1)] as UsageRow[] | undefined, lists: 0 };
  const quiet = new QuietCommands({ now: () => Date.now(), list: async () => { pc.lists++; return pc.rows && { at: Date.now(), rows: pc.rows.map((one) => ({ ...one })) }; } });
  const heard: Array<Silence | 'again'> = [];
  const watch = (pid = 10) => quiet.watch(pid, { quiet: (silence) => heard.push(silence), again: () => heard.push('again') });
  /** Minute by minute; `each` is what the PC does within one. */
  const minutes = async (n: number, each: () => void = () => {}) => { for (let i = 0; i < n; i++) { each(); t.mock.timers.tick(MIN); await flush(); } };
  const program = (pid = 12) => pc.rows!.find((one) => one.pid === pid)!;
  return { pc, row, heard, watch, minutes, program };
}

test('a silent command is reported once, 6 to 7 min after its last output, with what was looked at; a server left alone stays unmentioned', async (t) => {
  const f = fixture(t);
  const watched = f.watch();
  await f.minutes(5);
  assert.deepEqual(f.heard, [], 'five minutes are not over since the first look');
  await f.minutes(2);
  assert.deepEqual(f.heard, [{ ms: 5 * MIN, processes: 3, data: true }]);
  const lists = f.pc.lists;
  await f.minutes(120);
  assert.equal(f.heard.length, 1, 'once');
  assert.ok(f.pc.lists - lists <= 25, `one already reported is looked at every five minutes only: ${f.pc.lists - lists} lists in two hours`);
  watched.end();
});

for (const [name, work] of [
  ['computes', (f: ReturnType<typeof fixture>) => { f.program().cpuMs! += 60; }],
  ['moves data', (f: ReturnType<typeof fixture>) => { f.program().ioBytes! += 2_000; }],
  ['starts a process', (f: ReturnType<typeof fixture>) => { const old = f.pc.rows!.at(-1)!; f.pc.rows = [...f.pc.rows!.slice(0, 5), f.row(old.pid < 100 ? 100 : old.pid + 1, 12)]; }],
] as const) {
  test(`a silent command that ${name} is at work`, async (t) => {
    const f = fixture(t);
    f.watch();
    await f.minutes(60, () => work(f));
    assert.deepEqual(f.heard, []);
  });
}

test('nearly nothing is no sign of work, and neither is what another program does', async (t) => {
  const f = fixture(t);
  f.watch();
  await f.minutes(7, () => { f.program().cpuMs! += 15; f.program().ioBytes! += 100; f.program(99).cpuMs! += 30_000; f.program(99).ioBytes! += 1e9; });
  assert.equal(f.heard.length, 1);
});

test('output is a sign of work, and while it flows nobody lists', async (t) => {
  const f = fixture(t);
  const watched = f.watch();
  for (let i = 0; i < 60; i++) { t.mock.timers.tick(MIN / 2); watched.output(); t.mock.timers.tick(MIN / 2); await flush(); }
  assert.deepEqual([f.heard, f.pc.lists], [[], 0]);
});

test('it works again and falls silent again: reported again, after twice the silence', async (t) => {
  const f = fixture(t);
  const watched = f.watch();
  await f.minutes(7);
  watched.output();
  assert.deepEqual(f.heard.slice(1), ['again'], 'at once with output');
  await f.minutes(9);
  assert.equal(f.heard.length, 2);
  await f.minutes(2);
  assert.equal(f.heard.length, 3, 'the second quiet phase');
  await f.minutes(6, () => { f.program().cpuMs! += 500; });
  assert.equal(f.heard[3], 'again', 'and with processor time, seen at the next look');
});

test('a server somebody uses every 20 min does not wake its agent all day', async (t) => {
  const f = fixture(t);
  f.watch();
  let minute = 0;
  await f.minutes(24 * 60, () => { if (minute++ % 20 === 0) f.program().cpuMs! += 500; });
  const reports = f.heard.filter((one) => one !== 'again').length;
  assert.ok(reports >= 1 && reports <= 3, `${reports} reports in 24 hours`);
  assert.ok(f.pc.lists <= 24 * 60 / 3, `${f.pc.lists} lists in 24 hours`);
});

test('without a list nobody judges; a list that comes back counts from what it shows', async (t) => {
  const f = fixture(t);
  const { rows } = f.pc;
  f.pc.rows = undefined;
  f.watch();
  await f.minutes(30);
  assert.deepEqual(f.heard, []);
  f.pc.rows = rows!.filter((one) => one.pid < 10 || one.pid > 12);
  await f.minutes(30);
  assert.deepEqual(f.heard, [], 'nor when its processes are not in the list');
  f.pc.rows = rows;
  await f.minutes(5);
  assert.deepEqual(f.heard, []);
  await f.minutes(1);
  assert.equal(f.heard.length, 1);
});

test('after the PC slept the quiet time begins again', async (t) => {
  const f = fixture(t);
  f.watch();
  await f.minutes(5);
  t.mock.timers.setTime(Date.now() + 8 * 3600_000); await flush();
  await f.minutes(4);
  assert.deepEqual(f.heard, []);
  await f.minutes(3);
  assert.equal(f.heard.length, 1);
  assert.ok((f.heard[0] as Silence).ms < 8 * MIN, 'the sleep is no silence');
});

test('several commands share one list a minute; an ended one is looked at no more', async (t) => {
  const f = fixture(t);
  f.pc.rows!.push(f.row(20, 1), f.row(30, 1));
  const all = [f.watch(), f.watch(20), f.watch(30)];
  await f.minutes(5);
  assert.ok(f.pc.lists <= 5, `${f.pc.lists} lists in five minutes`);
  for (const one of all) one.end();
  const { lists } = f.pc;
  await f.minutes(30);
  assert.deepEqual([f.pc.lists, f.heard], [lists, []]);
});

test('whether it works, asked when its time limit runs out: yes, no, or not to be told', async (t) => {
  const f = fixture(t);
  const watched = f.watch();
  await f.minutes(3);
  assert.equal(await watched.works(), true, 'its last five minutes are not over');
  await f.minutes(8);
  assert.equal(await watched.works(), false);
  f.program().cpuMs! += 9_000;
  t.mock.timers.tick(2 * MIN); // the next look at a reported one is not due yet
  assert.equal(await watched.works(), true, 'it takes a fresh look');
  await f.minutes(7);
  f.pc.rows = undefined;
  await f.minutes(6);
  assert.equal(await watched.works(), undefined, 'no list: this PC cannot tell');
});
