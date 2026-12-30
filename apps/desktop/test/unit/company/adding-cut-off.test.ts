// An add that Autark or the power ended in the middle of a write: a cut off mark, or a database that was made and not prepared.
// Such a folder never counts as a company and never blocks the next add; a company that is really there is never locked by it.
// Owns: these cuts. Never: real companies, real windows or a real removal.
import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openCompany, toOpen } from '../../../src/main/companies.ts';
import { commitStop, followMarkAt, loadingOf } from '../../../src/host/company-loading.ts';
import { LOCAL_PROFILE_FILE, REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { AccountOffers } from '../../../src/runtime/remote/company-offers.ts';
import { markedFor, writeFollowMark } from '../../../src/runtime/remote/follow-folders.ts';
import { freeLock, lockOf, takeLock } from '../../../src/runtime/remote/follow-lock.ts';
import { loadRows, stopLoad } from '../../../src/runtime/remote/load-rows.ts';
import { FOLLOW_FILE, claimByHand } from '../../../src/runtime/remote/profile-pc.ts';
import { memoryDb, silentLog } from '../devices/fakes.ts';
import { FIRST, hasMark, loopback, twoPcs, type Pc } from './account-rig.ts';
import { settle, stopAll } from './rig.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-cut-off-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const DB = 'workforce.db';
const OPERATION = 'a'.repeat(32);

/** A company folder on its own; `start`: what it was made for, undefined: it has no binding. */
function folder(start?: string): { root: string; dir: string } {
  const root = mkdtempSync(path.join(tmp, 'pc-'));
  const dir = path.join(root, 'company-2');
  mkdirSync(dir);
  if (start) writeFileSync(path.join(dir, LOCAL_PROFILE_FILE), JSON.stringify({ id: 'person', storeId: 'person', start }));
  return { root, dir };
}
const cutMark = (dir: string) => writeFileSync(path.join(dir, FOLLOW_FILE), '{"key":"shop","fr');
const marked = (dir: string) => existsSync(path.join(dir, FOLLOW_FILE));

/** A small, real database, as a company's own start leaves it. */
function database(dir: string): Db {
  const from = memoryDb();
  try { from.raw.exec(`VACUUM INTO '${path.join(dir, DB).replaceAll("'", "''")}'`); } finally { from.close(); }
  return new Db(path.join(dir, DB));
}

/** Opens that company as a tap in the menu does; how many windows came. */
function opens(root: string, id: string, background?: true): number {
  let count = 0;
  openCompany({ id, ...(background ? { background } : {}) }, { dir: root, current: null, spawn: () => { count++; }, show: () => assert.fail('another window') });
  return count;
}

/** An add that ended before any PC was asked: its folder, its mark and nothing else. */
async function unused(two: Pc, a2Dir: string, key: string): Promise<{ id: string; dir: string }> {
  const { deps } = two.offers(a2Dir) as unknown as { deps: { remove?: unknown } };
  const { remove } = deps;
  delete deps.remove;
  loopback.before = (method) => { if (method === 'profiles.followPc') throw new Error('Not started'); };
  try { await assert.rejects(two.offers(a2Dir).addHere(key), /could not be added now/); } finally { loopback.before = undefined; deps.remove = remove; }
  const id = two.ids()[1]!;
  return { id, dir: two.dir(id) };
}

/** `run` while one call of the file system fails as `instead` says. */
function failing(t: TestContext, name: 'renameSync' | 'writeFileSync', instead: (...args: never[]) => void, run: () => void): void {
  t.mock.method(fs, name, instead as never);
  syncBuiltinESMExports();
  try { run(); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
}
const failed = (code: string) => Object.assign(new Error(code), { code });

test('a mark is replaced whole or not at all: a write that fails leaves the old one and nothing beside it, and no removed folder comes back', (t) => {
  const { dir } = folder();
  const old = { key: 'shop', from: FIRST, operation: OPERATION };
  const next = { ...old, holder: 'holder' };
  writeFollowMark(dir, old);
  const stays = (why: string) => {
    assert.deepEqual(followMarkAt(dir), old, why);
    assert.deepEqual(readdirSync(dir), [FOLLOW_FILE], why);
  };
  for (const code of ['EPERM', 'ENOSPC']) { // held by another program for good, or refused
    failing(t, 'renameSync', () => { throw failed(code); }, () => assert.throws(() => writeFollowMark(dir, next), { code }));
    stays(code);
  }
  const write = fs.writeFileSync;
  failing(t, 'writeFileSync', (file: string, text: string, options: object) => { write(file, text.slice(0, 12), options); throw failed('ENOSPC'); },
    () => assert.throws(() => writeFollowMark(dir, next), { code: 'ENOSPC' }));
  stays('the disk was full in the middle of it');
  writeFollowMark(dir, next);
  assert.deepEqual(followMarkAt(dir), next);
  assert.deepEqual(readdirSync(dir), [FOLLOW_FILE]);
  rmSync(dir, { recursive: true });
  assert.throws(() => writeFollowMark(dir, next), { code: 'ENOENT' });
  assert.equal(existsSync(dir), false);
});

test('a folder with a cut off mark is no company and blocks nothing: the same company comes into a new one, and a person can use it by hand', async () => {
  const { two, a2Dir, b } = await twoPcs('cut-mark');
  const left = await unused(two, a2Dir, b);
  const file = path.join(left.dir, FOLLOW_FILE);
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, text.slice(0, text.length / 2));
  assert.equal(loadingOf(left.dir), 'asking');
  assert.throws(() => opens(two.companies.dir, left.id), /still loading/);
  assert.equal(toOpen(two.companies, [left.id, null]), null, 'a start takes the company that is ready');
  assert.deepEqual(loadRows(two.app(a2Dir), []), [], 'it names no company, so no tile can');
  assert.equal(await two.offers(a2Dir).tidyNow(), false, 'nothing to wait for');
  assert.ok(two.ids().includes(left.id));
  const { id } = await two.offers(a2Dir).addHere(b) as { id: string };
  assert.notEqual(id, left.id);
  assert.equal(two.key(id), b);
  assert.equal(two.key(left.id), undefined);
  assert.equal(marked(left.dir), true, 'the add left it alone');
  claimByHand(two.app(left.dir));
  assert.equal(marked(left.dir), false);
  assert.equal(opens(two.companies.dir, left.id), 1);
});

for (const [name, start, fill] of [
  ['no add made its folder', undefined, (_dir, kv) => kv.set('company', 'key', { pub: 'shop' }, 1)],
  ['its folder was made for a new company', 'new', (_dir, kv) => kv.set('company', 'key', { pub: 'shop' }, 1)],
  ['it was joined since', 'join', (_dir, kv) => kv.set('company', 'key', { pub: 'shop' }, 1)],
  ['it was set up by hand since', 'join', (_dir, kv) => kv.set('company.state', 'setUp', true, 1)],
  ['it was set up by hand in an older version', 'join', (dir) => writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ onboarding: { step: 'done' } }))],
  ['its binding was cut off too', 'join', (dir, kv) => { kv.set('company', 'key', { pub: 'shop' }, 1); writeFileSync(path.join(dir, LOCAL_PROFILE_FILE), '{"id":"per'); }],
] as Array<[string, string | undefined, (dir: string, kv: KvRepo) => void]>) {
  test(`a cut off mark locks nobody out of a company that is there: ${name}`, () => {
    const { root, dir } = folder(start);
    const db = database(dir);
    try { fill(dir, new KvRepo(db)); } finally { db.close(); }
    cutMark(dir);
    assert.equal(loadingOf(dir), undefined);
    assert.equal(marked(dir), start !== 'join', 'a mark of ours goes with the first look');
    assert.equal(opens(root, 'company-2'), 1);
    claimByHand({ dataDir: dir });
  });
}

test('a company that still fills behind a cut off mark waits for its first pull, then opens', () => {
  const { root, dir } = folder('join');
  const db = database(dir);
  try {
    const kv = new KvRepo(db);
    kv.set('company', 'key', { pub: 'shop' }, 1);
    kv.set('company', 'loading', OPERATION, 1);
    kv.set('sync.pos', 'holder', { first: true, retry: [] }, 1);
    cutMark(dir);
    assert.equal(loadingOf(dir), 'filling');
    assert.throws(() => opens(root, 'company-2'), /still loading/);
    assert.equal(opens(root, 'company-2', true), 1, 'it goes on without a window');
    assert.throws(() => claimByHand({ dataDir: dir }), /being added here right now/);
    assert.ok(marked(dir));
    kv.set('sync.pos', 'holder', { first: false, retry: [] }, 2);
    assert.equal(loadingOf(dir), undefined);
    assert.equal(marked(dir), false);
    assert.equal(opens(root, 'company-2'), 1);
  } finally { db.close(); }
});

/** Autark ended after making the database: before its first table, or before all the others. */
const CUTS: Array<[string, (db: Db) => void]> = [['has no table yet', () => {}], ['has only its first table', (db) => { migrate(db, { until: 0 }); }]];
for (const [name, make] of CUTS) {
  const cutDb = (dir: string) => { const db = new Db(path.join(dir, DB)); try { make(db); } finally { db.close(); } };

  test(`an add whose database ${name} goes on in the same folder with the next tap`, async () => {
    const { two, a2Dir, b } = await twoPcs(`cut-db-${CUTS.findIndex(([own]) => own === name)}`);
    const { id, dir } = await unused(two, a2Dir, b);
    cutDb(dir);
    const ready = path.basename(two.later('Ready'));
    assert.equal(loadingOf(dir), 'asking');
    assert.throws(() => opens(two.companies.dir, id), /still loading/);
    assert.equal(toOpen(two.companies, [id, ready]), ready, 'a start takes the company that is ready');
    assert.equal(markedFor(two.app(a2Dir), two.companies.dir, b), id, 'its own database says that it is empty');
    assert.deepEqual(await two.offers(a2Dir).addHere(b), { ok: true, id });
    assert.equal(two.key(id), b);
    assert.equal(hasMark(two, id), false);
  });

  test(`Stop takes an add whose database ${name} away, without a goodbye to anybody`, async () => {
    const { two, a2Dir, b } = await twoPcs(`cut-db-stop-${CUTS.findIndex(([own]) => own === name)}`);
    const { id, dir } = await unused(two, a2Dir, b);
    cutDb(dir);
    const app = two.app(a2Dir);
    const operation = loadRows(app, [])[0]?.load?.operation;
    assert.ok(operation, 'its tile can be stopped');
    assert.deepEqual(loadRows(app, [])[0]!.load, { id, stage: 'asking', operation });
    const mark = followMarkAt(dir);
    const stop = (remove: (claim: string) => void) =>
      stopLoad(app, id, b, operation, async () => assert.fail('no other PC knows it'), async (self, claim) => { assert.equal(self, false); remove(claim); });
    await assert.rejects(stop(() => { throw new Error('The app did not answer.'); }), /did not answer/);
    assert.deepEqual(followMarkAt(dir), mark, 'a Stop that failed changes nothing');
    await stop((claim) => assert.equal(commitStop(dir, claim), true));
    assert.ok(existsSync(path.join(dir, REMOVED_FILE)));
    assert.equal(two.ids().includes(id), false);
  });

  test(`the start prepares a database that ${name}, and the add still waits for its company`, () => {
    const { dir } = folder('join');
    writeFollowMark(dir, { key: 'shop', from: FIRST, operation: OPERATION });
    cutDb(dir);
    assert.equal(loadingOf(dir), 'asking');
    const db = new Db(path.join(dir, DB));
    try {
      migrate(db);
      new KvRepo(db).set('test', 'row', true, 1);
      assert.equal(loadingOf(dir), 'asking');
      assert.ok(marked(dir));
    } finally { db.close(); }
  });
}

test('the tidying asks for another look while a folder is busy, taken or still fills, and for none after', async () => {
  const { two, a2Dir, b } = await twoPcs('tidy-busy');
  const { dir } = await unused(two, a2Dir, b);
  const again = () => two.offers(a2Dir).tidyNow();
  assert.equal(await again(), false);

  const file = path.join(dir, FOLLOW_FILE);
  renameSync(file, file + '.kept');
  mkdirSync(file); // cannot be read, and is there
  assert.equal(await again(), true, 'the mark');
  rmSync(file, { recursive: true });
  renameSync(file + '.kept', file);
  assert.equal(await again(), false);

  const lock = lockOf(two.companies.dir, b);
  assert.ok(takeLock(lock));
  try { assert.equal(await again(), true, 'an add that runs'); } finally { freeLock(lock); }
  assert.equal(await again(), false);

  const other = new DatabaseSync(path.join(dir, DB));
  other.exec('CREATE TABLE meta (key TEXT); BEGIN EXCLUSIVE');
  try { assert.equal(await again(), true, 'the database'); } finally { other.close(); }
  assert.equal(await again(), false);
  assert.ok(marked(dir), 'a busy folder lost nothing');

  rmSync(path.join(dir, DB));
  const db = database(dir);
  try {
    const kv = new KvRepo(db);
    kv.set('company', 'key', { pub: b }, 1);
    assert.equal(await again(), true, 'still fills');
    kv.set('sync.pos', 'holder', { first: false, retry: [] }, 1);
    assert.equal(await again(), false);
    assert.equal(marked(dir), false);
  } finally { db.close(); }
});

test('the next look comes after twice the time, up to ten minutes, and ends when nothing is left to look at or the company stops', async (t) => {
  stopAll(); // the companies of the tests before: a call of theirs has a long timer too, and only the looks count here
  await settle();
  const due: Array<{ ms: number; run: () => void }> = [];
  const real = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', ((run: () => void, ms = 0) => {
    if (ms < 30_000) return real(run, ms);
    due.push({ ms, run });
    return { unref() {} };
  }) as never);
  const made = (look: () => Promise<boolean>) => {
    const offers = new AccountOffers({ log: silentLog, bus: { on: () => () => {} }, mesh: { register() {} }, here: () => ({}) } as never);
    offers.tidyNow = look;
    offers.start();
    return offers;
  };
  const next = async (): Promise<number> => {
    const { ms, run } = due.shift()!;
    assert.equal(due.length, 0, 'one at a time');
    run();
    await new Promise((resolve) => setImmediate(resolve));
    return ms;
  };

  const answers = [true, true, true, true, true, true, new Error('busy'), false];
  const offers = made(async () => { const answer = answers.shift()!; if (answer instanceof Error) throw answer; return answer; });
  const waits: number[] = [];
  while (due.length) waits.push(await next());
  assert.deepEqual(waits, [30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000, 600_000]);
  assert.equal(answers.length, 0);
  offers.stop();

  let answer = (_again: boolean) => {};
  const stopped = made(() => new Promise((resolve) => { answer = resolve; }));
  await next();
  stopped.stop();
  answer(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(due.length, 0, 'the look that was under way starts no other one');
});
