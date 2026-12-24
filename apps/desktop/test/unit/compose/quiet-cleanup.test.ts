// 24.12.2026: the round in which Autark takes its own leftovers off the disk (compose/quiet-cleanup.ts): after a turn's end, at
// most once an hour, 20 s in all, going on next time where it stopped; a step that throws stops no other, a call or a turn that
// waits for memory comes first, and a closing app begins nothing. And that data-lifecycle.ts starts and stops it.
// Owns: these assertions only. Never: a real folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { createDataLifecycle } from '../../../src/runtime/compose/data-lifecycle.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { BINNED_FILE } from '../../../src/shared/model/companies.ts';
import { row } from '../accounts/harness.ts';
import { EVERY_MS, QuietCleanup, SWEEP_MS, type CleanupStep } from '../../../src/runtime/compose/quiet-cleanup.ts';

const HOUR = 60 * 60 * 1000;

function world(steps: (w: { ran: string[]; clock: { at: number } }) => CleanupStep[]) {
  const clock = { at: 1_000_000, now: () => clock.at };
  const ran: string[] = [];
  const logged: string[] = [];
  const handlers = new Set<(run: any) => void>();
  const bus = { on: (_: string, handler: (run: any) => void) => { handlers.add(handler); return () => { handlers.delete(handler); }; } } as any;
  const line = (level: string) => (message: string, data?: any) => { logged.push(`${level} ${message} ${JSON.stringify(data)}`); };
  const state = { busy: false };
  const cleanup = new QuietCleanup({ clock: clock as any, bus, log: { info: line('info'), warn: line('warn') } as any, busy: () => state.busy, steps: steps({ ran, clock }) });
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
  const w = world(({ ran }) => [step(ran, 'a', async (_, going) => { await new Promise<void>((done) => { release = done; }); assert.equal(going!(), false); throw new Error('database is not open'); }), step(ran, 'b')]);
  const [handler] = w.handlers;
  const round = w.ended();
  await new Promise((done) => setImmediate(done));
  w.cleanup.stop();
  release();
  await round;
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

test('wired (compose/data-lifecycle.ts): every step runs after a turn; a found login and another person\'s stay; after stop nothing goes', async (t) => {
  const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'wf-quiet-cleanup-')));
  const DAY = 24 * HOUR;
  const now = Date.now() + 30 * DAY; // nobody can set when a file was made, and a folder says when something was put in it: the clock is ahead
  const clock = { at: now, now: () => clock.at };
  const companies = { first: path.join(root, 'Autark'), dir: path.join(root, 'Autark Companies') };
  const app = { dataDir: path.join(companies.dir, 'company-3'), companies };
  const other = { dataDir: path.join(companies.dir, 'company-5'), companies };
  const home = (id: string) => path.join(companies.dir, 'logins', 'claude', id);
  const write = (file: string, text: string, days = 30) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); const at = new Date(now - days * DAY); utimesSync(file, at, at); return file; };
  const dbs = [[app, 'Isa', ['acc_own', 'acc_found', 'acc_both']], [other, 'Ben', ['acc_ben', 'acc_both']]].map(([company, name, ids]: any) => {
    write(path.join(company.dataDir, 'settings.json'), JSON.stringify({ profile: { name } }));
    write(path.join(company.dataDir, '.local-profile.json'), '{"id":"legacy"}');
    const db = new Db(path.join(company.dataDir, 'workforce.db'));
    migrate(db);
    const repo = new AccountRepo(db);
    for (const { id } of repo.list()) repo.remove(id);
    for (const id of ids) {
      write(path.join(home(id), '.credentials.json'), '{"claudeAiOauth":{"accessToken":"a","refreshToken":"r","expiresAt":1793900000000}}');
      write(path.join(home(id), '.autark-login.json'), JSON.stringify({ email: `${id}@example.com` }));
      repo.save(row(id, { provider: 'claude', auth: 'cli', home: home(id) }));
    }
    return db;
  });
  const logins = [app, other].map((company) => profileLogins(company as any)!); // as at each company's start; older than that record, so never sure: as on every PC with a removed company
  write(path.join(companies.dir, BINNED_FILE), JSON.stringify([{ folder: 'company-2', at: now - 20 * DAY, gone: now - 20 * DAY }]));
  const cwd = path.join(companies.dir, 'company-2', 'workspace');
  const log = (id: string) => write(path.join(home(id), 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), 'a.jsonl'), `${JSON.stringify({ type: 'user', cwd })}\n`);
  const tmp = (name: string) => write(path.join(app.dataDir, 'tmp', name, 'a.bin'), 'x');
  const copy = (id: string, days: number) => {
    const file = path.join(app.dataDir, 'backups', 'pre-upgrade', id);
    write(`${file}.json`, JSON.stringify({ id, appVersion: id.split('-s')[0], schema: Number(id.split('-s')[1]), bytes: 1, createdAt: now - days * DAY, migratedAt: now - days * DAY }));
    return write(`${file}.db`, id);
  };
  const goes = [tmp('models'), copy('0.5.0-s153', 40), log('acc_own')];
  const stays = [copy('0.6.0-s154', 8), log('acc_found'), log('acc_both'), log('acc_ben')];
  const handlers = new Map<string, Set<(event: any) => void>>();
  const bus = { on: (event: string, handler: (event: any) => void) => { const all = handlers.get(event) ?? new Set(); handlers.set(event, all.add(handler)); return () => { all.delete(handler); }; }, emit: () => {} };
  const ended = () => { for (const handler of [...handlers.get('run.upserted') ?? []]) handler({ id: 'run_1', status: 'done', endedAt: 1 }); };
  const accounts = [...new AccountRepo(dbs[0]).list().map((one) => ({ ...one, detected: one.id === 'acc_found' })), ...new AccountRepo(dbs[1]).list().filter((one) => one.id === 'acc_ben')];
  const warned: unknown[] = [];
  const handle = createDataLifecycle({
    db: dbs[0], clock, bus, log: { debug: () => {}, info: () => {}, warn: (...line: unknown[]) => { warned.push(line); }, error: (...line: unknown[]) => { warned.push(line); } }, settings: { get: () => ({}) },
    paths: { data: app.dataDir, temp: path.join(app.dataDir, 'tmp'), workspace: path.join(app.dataDir, 'workspace'), accounts: logins[0] },
    host: { app }, accounts: { list: () => accounts }, engines: { get: () => undefined },
  } as any);
  t.after(() => { handle.stop(); for (const db of dbs) db.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const left = () => goes.map((file) => existsSync(file));
  assert.deepEqual(left(), [true, true, true], 'nothing at the start');
  ended();
  await handle.settled();
  assert.deepEqual([left(), stays.map((file) => existsSync(file)), warned], [[false, false, false], [true, true, true, true], []]);
  const again = tmp('again');
  handle.stop();
  clock.at += 2 * EVERY_MS;
  ended();
  await handle.settled();
  assert.ok(existsSync(again));
});
