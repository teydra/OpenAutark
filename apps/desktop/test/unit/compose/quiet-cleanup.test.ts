// 24.12.2026: the round in which Autark takes its own leftovers off the disk (compose/quiet-cleanup.ts): after a turn's end, at
// most once an hour, 20 s in all, going on next time where it stopped; a step that throws stops no other, a call or a turn that
// waits for memory comes first, and a closing app begins nothing. And that data-lifecycle.ts starts and stops it.
// Owns: these assertions only. Never: a real folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDataLifecycle } from '../../../src/runtime/compose/data-lifecycle.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { EVERY_MS, QuietCleanup, SWEEP_MS, type CleanupStep } from '../../../src/runtime/compose/quiet-cleanup.ts';

const HOUR = 60 * 60 * 1000;

function world(steps: (w: { ran: string[]; clock: { at: number } }) => CleanupStep[], monotonic: () => number = () => performance.now()) {
  const clock = { at: 1_000_000, now: () => clock.at };
  const ran: string[] = [];
  const logged: string[] = [];
  const handlers = new Set<(run: any) => void>();
  const bus = { on: (_: string, handler: (run: any) => void) => { handlers.add(handler); return () => { handlers.delete(handler); }; } } as any;
  const line = (level: string) => (message: string, data?: any) => { logged.push(`${level} ${message} ${JSON.stringify(data)}`); };
  const state = { busy: false };
  const cleanup = new QuietCleanup({ monotonic, clock: clock as any, bus, log: { info: line('info'), warn: line('warn') } as any, busy: () => state.busy, steps: steps({ ran, clock }) });
  cleanup.start();
  const ended = async (run: Record<string, unknown> = { status: 'done', endedAt: 1 }) => { for (const handler of handlers) handler(run); await cleanup.settled(); };
  return { clock, ran, logged, handlers, state, cleanup, ended };
}
const step = (ran: string[], name: string, run: CleanupStep['run'] = () => 0): CleanupStep => ({ name, run: (until, going) => { ran.push(name); return run(until, going); } });

test('after a turn ended, one step after the other, at most once an hour', async () => {
  const w = world(({ ran }) => [step(ran, 'a', async () => { await new Promise((done) => setImmediate(done)); ran.push('a done'); return 2; }), step(ran, 'b')]);
  await w.ended({ status: 'running' });
  await w.ended({ status: 'queued', endedAt: 1 });
  assert.deepEqual(w.ran, [], 'a turn that only began');
  await w.ended();
  assert.deepEqual(w.ran, ['a', 'a done', 'b']);
  assert.deepEqual(w.logged, ['info quiet cleanup {"step":"a","removed":2}'], 'a step that found nothing says nothing');
  w.clock.at += HOUR - 1;
  await w.ended();
  assert.equal(w.ran.length, 3);
  w.clock.at += 1;
  await w.ended();
  assert.equal(w.ran.length, 6);
  assert.equal(EVERY_MS, HOUR);
});

test('20 s in all: every step gets the same end, and the next hour begins with the one after it, so a big leftover holds up no other', async () => {
  const ends: number[] = [];
  let slow = true;
  const w = world(({ ran, clock }) => [
    step(ran, 'a', (until) => { ends.push(until); return 0; }),
    step(ran, 'b', (until) => { ends.push(until); if (slow) clock.at += SWEEP_MS; return 1; }),
    step(ran, 'c', (until) => { ends.push(until); return 0; }),
  ]);
  const began = w.clock.at;
  await w.ended();
  assert.deepEqual(w.ran, ['a', 'b']);
  assert.deepEqual(ends, [began + SWEEP_MS, began + SWEEP_MS]);
  slow = false;
  w.clock.at += HOUR;
  await w.ended();
  assert.deepEqual(w.ran.slice(2), ['c', 'a', 'b']);
  w.clock.at += HOUR;
  await w.ended();
  assert.deepEqual(w.ran.slice(5), ['c', 'a', 'b'], 'all came round, so the order goes on from there');
});

test('setting the clock back during a step cannot extend its 20 seconds or let the next step start', async () => {
  let elapsed = 123;
  const seen: boolean[] = [];
  const w = world(({ ran, clock }) => [
    step(ran, 'a', (_, going) => {
      clock.at -= HOUR;
      elapsed += SWEEP_MS - 1;
      seen.push(going!());
      elapsed += 1;
      seen.push(going!());
      return 0;
    }),
    step(ran, 'b'),
  ], () => elapsed);
  await w.ended();
  assert.deepEqual(seen, [true, false]);
  assert.deepEqual(w.ran, ['a']);
});

test('a step that throws is said once and stops no other, at once or later', async () => {
  const w = world(({ ran }) => [
    step(ran, 'a', () => { throw new Error('locked'); }),
    step(ran, 'b', async () => { throw new Error('gone'); }),
    step(ran, 'c', () => 1),
  ]);
  await w.ended();
  w.clock.at += HOUR;
  await w.ended();
  assert.deepEqual(w.ran, ['a', 'b', 'c', 'a', 'b', 'c']);
  assert.equal(w.logged.filter((line) => line.startsWith('warn')).length, 2, 'once each, not every hour');
  assert.match(w.logged[0], /"step":"a","error":"Error: locked"/);
});

test('a call, or a turn that waits for memory, comes first: the round waits without using up its hour, and one under way ends', async () => {
  const seen: boolean[] = [];
  const w = world(({ ran }) => [step(ran, 'a', (_, going) => { seen.push(going!()); w.state.busy = true; seen.push(going!()); return 0; }), step(ran, 'b')]);
  w.state.busy = true;
  await w.ended();
  assert.deepEqual(w.ran, []);
  w.state.busy = false;
  await w.ended(); // the next turn's end, the same hour
  assert.deepEqual(w.ran, ['a'], 'somebody joined a call meanwhile');
  assert.deepEqual(seen, [true, false]);
  w.state.busy = false;
  w.clock.at += HOUR;
  await w.ended();
  assert.equal(w.ran[1], 'b', 'it goes on with the next one');
});

test('when the app closes nothing new begins, and what ends with an error then is not one', async () => {
  let release = () => {};
  let afterStop: boolean | undefined;
  const w = world(({ ran }) => [step(ran, 'a', async (_, going) => { await new Promise<void>((done) => { release = done; }); afterStop = going!(); throw new Error('database is not open'); }), step(ran, 'b')]);
  const [handler] = w.handlers;
  const round = w.ended();
  await new Promise((done) => setImmediate(done));
  w.cleanup.stop();
  release();
  await round;
  assert.equal(afterStop, false);
  handler({ status: 'done', endedAt: 1 }); // one that was already on its way
  await w.cleanup.settled();
  assert.deepEqual(w.ran, ['a']);
  assert.deepEqual(w.logged, []);
  assert.equal(w.handlers.size, 0);
});

test('a clock set back does not hold it off until the old hour comes round again', async () => {
  const w = world(({ ran }) => [step(ran, 'a')]);
  await w.ended();
  w.clock.at -= 30 * 24 * HOUR;
  await w.ended();
  assert.equal(w.ran.length, 2);
});

test('wired: data lifecycle checks for a memory wait after a turn, not at startup or after stop', async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-quiet-cleanup-'));
  const db = new Db(path.join(root, 'workforce.db'));
  let handle: ReturnType<typeof createDataLifecycle> | undefined;
  t.after(() => { handle?.stop(); db.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  migrate(db);
  const clock = { at: Date.now(), now: () => clock.at };
  const handlers = new Map<string, Set<(event: any) => void>>();
  const bus = { on: (event: string, handler: (event: any) => void) => { const all = handlers.get(event) ?? new Set(); handlers.set(event, all.add(handler)); return () => { all.delete(handler); }; }, emit: () => {} };
  const ended = () => { for (const handler of [...handlers.get('run.upserted') ?? []]) handler({ id: 'run_1', status: 'done', endedAt: 1 }); };
  let checks = 0;
  handle = createDataLifecycle({
    db, clock, bus, settings: { get: () => ({}) },
    paths: { data: root, temp: path.join(root, 'tmp'), workspace: path.join(root, 'workspace'), accounts: path.join(root, 'accounts') },
    memoryWaits: () => { checks += 1; return 1; },
  } as any);
  assert.equal(checks, 0);
  ended();
  await handle.settled();
  assert.equal(checks, 1);
  handle.stop();
  clock.at += 2 * EVERY_MS;
  ended();
  await handle.settled();
  assert.equal(checks, 1);
});
