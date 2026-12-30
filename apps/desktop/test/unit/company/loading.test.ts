// A company added from another PC has a folder before it has a window. The same saved facts decide at a plain
// start, in another company's menu and in the folder itself, also when a restart left a mark in a finished company.
// Owns: these checks. Never: real companies, real windows or a real removal.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { companyArgs, openCompany, startingCompany, toOpen } from '../../../src/main/companies.ts';
import { removeCompany } from '../../../src/main/company-remove.ts';
import { prepareStop } from '../../../src/host/stop-mark.ts';
import { LOCAL_PROFILE_FILE, REMOVED_FILE, RUNTIME_FILE } from '../../../src/shared/model/companies.ts';
import { staysHome } from '../../../src/shared/model/my-id.ts';
import { CompanyKeys } from '../../../src/runtime/company/keys.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { loadRows, stopLoad } from '../../../src/runtime/remote/load-rows.ts';
import { afterLoading, loadingOf, pulledForLoad } from '../../../src/runtime/remote/loading.ts';
import { FOLLOW_FILE, claimByHand, siblings, tidyFollows } from '../../../src/runtime/remote/profile-pc.ts';
import { ManualClock, fakeHost, memoryDb, silentLog } from '../devices/fakes.ts';
import { FIRST, twoPcs } from './account-rig.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-loading-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const mark = (dir: string, key = 'shop', holder?: string) =>
  writeFileSync(path.join(dir, FOLLOW_FILE), JSON.stringify({ key, from: FIRST, ...(holder ? { holder } : {}) }));
const reserve = (dir: string, key: string, operation = 'a'.repeat(32), asked = true) => {
  const file = path.join(dir, LOCAL_PROFILE_FILE);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), start: 'join' }));
  writeFileSync(path.join(dir, FOLLOW_FILE), JSON.stringify({ key, from: FIRST, ...(asked ? { holder: 'holder' } : {}), operation }));
};
const marked = (dir: string) => existsSync(path.join(dir, FOLLOW_FILE));

/** A small, real folder. Check the same database from another process's point of view too. */
function database(dir: string): Db {
  const file = path.join(dir, 'workforce.db');
  const from = memoryDb();
  try { from.raw.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`); } finally { from.close(); }
  return new Db(file);
}

test('an unanswered folder cannot make a key or take one from a link; a finished folder with an old mark opens as before', async () => {
  const dir = mkdtempSync(path.join(tmp, 'old-'));
  mark(dir);
  assert.equal(loadingOf(dir), 'asking');
  assert.throws(() => claimByHand({ dataDir: dir }), /using this company's folder/);
  const db = database(dir);
  const other = memoryDb();
  try {
    const deps = { clock: new ManualClock(), log: silentLog, host: fakeHost() };
    const grant = await new CompanyKeys({ db: other, ...deps }).make();
    const keys = new CompanyKeys({ db, ...deps, reserved: () => !!loadingOf(dir) });
    assert.equal(await keys.makeInitial(), false);
    await assert.rejects(keys.make(), /waiting/);
    assert.equal(await keys.take(grant), false);
    assert.equal(keys.hasStoredRow(), false);
    const kv = new KvRepo(db);
    kv.set('company', 'key', { pub: 'shop' }, 1);
    assert.equal(loadingOf(dir), 'filling');
    kv.set('sync.pos', 'old-peer', { first: false, retry: [] }, 1);
    assert.equal(loadingOf(dir), undefined);
    assert.equal(marked(dir), false, 'a completed pull from before this version');
    claimByHand({ dataDir: dir });
    mark(dir, 'different');
    assert.equal(loadingOf(dir), undefined);
    assert.equal(marked(dir), false);
  } finally { db.close(); other.close(); }
});

test('a restart with the last rows acknowledged but files still held keeps loading until replay', () => {
  const dir = mkdtempSync(path.join(tmp, 'held-'));
  mark(dir, 'shop', 'holder');
  const db = database(dir);
  const kv = new KvRepo(db);
  kv.set('company', 'key', { pub: 'shop' }, 1);
  kv.set('sync.pos', 'holder', { first: false, partial: true, scan: [0, 1], retry: [] }, 1);
  db.close();
  assert.equal(loadingOf(dir), 'filling');
  const again = new Db(path.join(dir, 'workforce.db'));
  const saved = new KvRepo(again);
  try {
    const s = { db: again, log: silentLog, clock: new ManualClock() };
    saved.set('sync.pos', 'holder', { first: false, partial: true, retry: ['bad row'] }, 2);
    for (let i = 0; i < 3; i++) pulledForLoad(s, dir, 'holder');
    assert.equal(saved.get('company', 'loading-rounds'), undefined);
    assert.equal(loadingOf(dir), 'filling');
    saved.set('sync.pos', 'holder', { first: false, retry: [] }, 3);
    assert.equal(loadingOf(dir), undefined);
  } finally { again.close(); }
});

test('the first full pull releases work once, only from the holder or a CEO; three full rounds let one broken row through', () => {
  const dir = mkdtempSync(path.join(tmp, 'pull-'));
  mark(dir, 'shop', 'holder');
  const db = database(dir);
  const kv = new KvRepo(db);
  const warnings: string[] = [];
  const s = { db, clock: new ManualClock(), log: { ...silentLog, warn: (line: string) => { warnings.push(line); } }, host: { app: { dataDir: dir } } as never };
  let pulled = (_peer: string) => {};
  let starts = 0;
  const wait = afterLoading(s, { onPulled: (fn) => { pulled = fn; return () => {}; } });
  try {
    wait.run(() => { starts++; });
    kv.set('company', 'key', { pub: 'shop' }, 1);
    kv.set('sync.pos', 'holder', { first: true, retry: [] }, 1);
    kv.set('sync.pos', 'stranger', { first: false, retry: [] }, 1);
    pulled('stranger');
    pulled('holder');
    assert.equal(loadingOf(dir), 'filling');
    assert.equal(starts, 0);
    kv.set('sync.pos', 'holder', { first: false, retry: ['bad row'] }, 2);
    pulled('holder');
    pulledForLoad(s, dir, 'holder');
    assert.equal(loadingOf(dir), 'filling');
    assert.equal(starts, 0);
    pulled('holder');
    pulled('holder');
    assert.equal(starts, 1);
    assert.equal(warnings.length, 1);
    assert.equal(loadingOf(dir), undefined);
    mark(dir, 'shop', 'holder');
    kv.set('sync.pos', 'holder', { first: false, retry: [] }, 3);
    assert.equal(loadingOf(dir), undefined, 'power lost after saving the last page');
  } finally { wait.stop(); db.close(); }
});

test('a filling company is not a holder or a second tap; it starts in the background, and a late Stop never deletes it', async () => {
  const { two, a2Dir, b, c } = await twoPcs('loading');
  const app = two.app(a2Dir);
  const dir = two.later('Joining');
  const id = path.basename(dir);
  const db = database(dir);
  const kv = new KvRepo(db);
  try {
    reserve(dir, b, undefined, false);
    const operation = loadRows(app, [])[0]!.load!.operation!;
    assert.ok(operation);
    const removed: boolean[] = [];
    const remove = async (self: boolean) => { removed.push(self); };
    assert.deepEqual(loadRows(app, [])[0]?.load, { id, stage: 'asking', operation });
    await assert.rejects(stopLoad(app, id, c, operation, async () => {}, remove), /no longer/);
    await stopLoad(app, id, b, operation, async () => assert.fail('an empty folder needs no goodbye'), remove);
    assert.deepEqual(removed, [false]);
    reserve(dir, b);
    kv.set('company', 'key', { pub: b }, 1);
    kv.set('company', 'loading', 'a'.repeat(32), 1);
    assert.equal(listCompanies(app).find((row) => row.id === id)?.loading, 'filling');
    assert.equal(siblings(app)?.others.some((entry) => entry.id === id), false);
    assert.throws(() => claimByHand(two.app(dir)), /being added/);
    const opened: unknown[] = [];
    await tidyFollows({ app, log: silentLog, runs: () => false, open: async (args) => { opened.push(args); } });
    assert.deepEqual(opened, [{ id, background: true }]);
    assert.deepEqual(loadRows(app, [])[0]?.load, { id, stage: 'filling', operation });
    let woke = false;
    await stopLoad(app, id, b, operation, async (folder) => { woke = folder === dir; }, remove);
    assert.ok(woke);
    await assert.rejects(stopLoad(app, id, b, operation, async () => {
      kv.set('sync.pos', 'holder', { first: false, retry: [] }, 2);
    }, remove), /no longer/);
    assert.deepEqual(removed, [false, false], 'nothing removed when the last page came while waking');
    assert.equal(siblings(app)?.others.some((entry) => entry.id === id), true);
    assert.deepEqual(loadRows(app, []), []);
  } finally { db.close(); }
});

test('a recovered tap offers Stop only for its committed load, even before the first pull', async () => {
  const { two, a2Dir, b, c } = await twoPcs('recovered-stop');
  const app = two.app(a2Dir), dir = two.later('Joining'), id = path.basename(dir);
  const db = database(dir), kv = new KvRepo(db);
  const operation = 'a'.repeat(32);
  try {
    reserve(dir, b, operation);
    writeFileSync(path.join(dir, FOLLOW_FILE), JSON.stringify({ key: b, from: FIRST, holder: 'holder', recover: true, operation }));
    const shown = () => loadRows(app, [])[0]?.load;
    assert.equal(shown()?.operation, undefined);
    kv.set('company', 'key', { pub: b }, 1);
    assert.equal(shown()?.stage, 'filling');
    assert.equal(shown()?.operation, undefined, 'the key alone predates this retry');
    kv.set('company', 'loading', 'b'.repeat(32), 1);
    assert.equal(shown()?.operation, undefined);
    kv.set('company', 'key', { pub: c }, 1);
    kv.set('company', 'loading', operation, 1);
    assert.equal(shown()?.operation, undefined);
    kv.set('company', 'key', { pub: b }, 1);
    const token = shown()?.operation;
    assert.ok(token);
    const stopped: boolean[] = [];
    await stopLoad(app, id, b, token, async (folder) => { assert.equal(folder, dir); }, async (self) => { stopped.push(self); });
    assert.deepEqual(stopped, [false]);
    kv.set('sync.pos', 'holder', { first: false, retry: [] }, 1);
    assert.equal(shown(), undefined);
  } finally { db.close(); }
});

test('a company that still loads goes on after a restart, also when another program has its old process number', async (t) => {
  const { two, a2Dir, b } = await twoPcs('loading-number');
  const app = two.app(a2Dir);
  const dir = two.later('Joining');
  const db = database(dir);
  const server = createServer((socket) => { socket.on('error', () => {}); });
  t.after(() => server.close());
  try {
    reserve(dir, b);
    const kv = new KvRepo(db);
    kv.set('company', 'key', { pub: b }, 1);
    kv.set('company', 'loading', 'a'.repeat(32), 1);
    const opened: unknown[] = [];
    const look = () => tidyFollows({ app, log: silentLog, open: async (args) => { opened.push(args); } }); // it finds out by itself what runs
    const says = (port: number) => writeFileSync(path.join(dir, RUNTIME_FILE), JSON.stringify({ port, pid: process.pid, token: 'test' }));
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    says((server.address() as AddressInfo).port);
    assert.equal(await look(), true);
    assert.deepEqual(opened, [], 'it runs');
    says(1); // the process lives, and nothing listens there
    assert.equal(await look(), true);
    assert.deepEqual(opened, [{ id: path.basename(dir), background: true }]);
  } finally { db.close(); }
});

for (const ready of [true, false]) {
  test(ready ? 'a plain start and removal prefer a ready company to a running one still loading' : 'with only a loading company left, removal and plain start still give a window', async () => {
    const dir = mkdtempSync(path.join(tmp, 'open-'));
    const first = path.join(dir, 'first');
    const companies = { first, dir };
    mkdirSync(first);
    const pending = path.join(dir, 'company-2');
    mkdirSync(pending);
    mark(pending);
    writeFileSync(path.join(pending, RUNTIME_FILE), JSON.stringify({ port: 1, pid: process.pid, token: 'test' }));
    if (ready) {
      const done = path.join(dir, 'company-3');
      mkdirSync(done);
      writeFileSync(path.join(done, 'settings.json'), '{}');
    }
    const next = ready || staysHome() ? 'company-3' : 'company-2'; // not ready: the new home of whoever took their last company off
    assert.equal(toOpen(companies, ['company-2', null]), null, 'the first company is a real choice');
    assert.equal(startingCompany(null, companies), null);
    const spawns: string[][] = [];
    const spawn = (args: string[]) => { spawns.push(args); };
    const open = { dir, current: null, spawn, show: () => assert.fail('no window') };
    assert.throws(() => openCompany({ id: 'company-2' }, open), /loading/);
    openCompany({ id: 'company-2', background: true }, open);
    assert.equal(spawns.length, 1);
    spawns.length = 0;
    await removeCompany({ id: null }, {
      companies, current: null, now: Date.now, visible: () => true, spawn, call: async () => true, quit() {}, sweep() {},
    });
    assert.ok(existsSync(path.join(first, REMOVED_FILE)));
    assert.deepEqual(spawns, [companyArgs(next)], 'the new window is visible');
    assert.equal(startingCompany(null, companies), next);
    assert.equal(startingCompany(null, companies, true), undefined, 'an automatic wake does not open a window instead');
  });
}

for (const link of ['ceo', 'employee', 'colleague', 'revoked', 'pairing']) {
  test(`restart after the last page from a non-holder ${link} PC, no new callback`, () => {
    const dir = mkdtempSync(path.join(tmp, 'page-'));
    mark(dir, 'shop', 'holder');
    const before = database(dir);
    try {
      const kv = new KvRepo(before);
      kv.set('company', 'key', { pub: 'shop' }, 1);
      before.run(`INSERT INTO devices (id, name, kind, role, fingerprint, status, self, allow)
        VALUES ('other', 'Other PC', 'pc', 'peer', 'other', ?, 0, ?)`,
      [link === 'revoked' || link === 'pairing' ? link : 'offline', JSON.stringify({ joinedAs: link })]);
      kv.set('sync.pos', 'other', { first: false, retry: [] }, 1);
    } finally { before.close(); }
    const db = new Db(path.join(dir, 'workforce.db'));
    try {
      const wait = afterLoading({ db, clock: new ManualClock(), log: silentLog, host: { app: { dataDir: dir } } as never }, undefined);
      try {
        let started = false;
        wait.run(() => { started = true; });
        assert.equal(started, link === 'ceo');
        assert.equal(marked(dir), !started);
      } finally { wait.stop(); }
    } finally { db.close(); }
  });
}

for (const self of [true, false]) {
  test(`Stop claims one unfinished operation before goodbye and releases on failure (self: ${self})`, async () => {
    const { two, a2Dir, b } = await twoPcs('stop-' + self);
    const dir = two.later('Existing name'), id = path.basename(dir);
    const app = two.app(self ? dir : a2Dir);
    const db = database(dir);
    try {
      const kv = new KvRepo(db);
      db.run("INSERT INTO devices (id, name, kind, role, fingerprint, status, self) VALUES ('holder', 'Existing link', 'pc', 'home', 'other', 'offline', 0)");
      kv.set('company', 'key', { pub: b }, 1);
      kv.set('company.state', 'setUp', true, 1);
      const file = path.join(dir, 'settings.json');
      const before = readFileSync(file, 'utf8');
      reserve(dir, b);
      const shown = () => loadRows(app, [])[0]!.load!.operation!;
      const stale = shown();
      const no = async () => { assert.fail('must not say goodbye'); };
      const wake = async () => {};
      // A stale mark alone on an established folder cannot turn Stop into Delete.
      await assert.rejects(stopLoad(app, id, b, stale, wake, no), /no longer/);
      const other = 'b'.repeat(32);
      reserve(dir, b, other);
      kv.set('company', 'loading', other, 1);
      await assert.rejects(stopLoad(app, id, b, stale, wake, no), /no longer/);
      const operation = shown();
      const restart = '../../../src/runtime/remote/load-rows.ts?restart';
      const next = await import(restart) as typeof import('../../../src/runtime/remote/load-rows.ts');
      await assert.rejects(next.stopLoad(app, id, b, operation, wake, no), /no longer/);
      let claim = '', claimedMark = '';
      await assert.rejects(stopLoad(app, id, b, operation, wake, async (current, stop) => {
        claim = stop;
        claimedMark = readFileSync(path.join(dir, FOLLOW_FILE), 'utf8');
        assert.equal(current, self);
        await Promise.resolve();
        kv.set('sync.pos', 'holder', { first: false, retry: [] }, 2);
        pulledForLoad({ db, clock: new ManualClock(), log: silentLog }, dir, 'holder');
        assert.equal(loadingOf(dir), 'busy', 'work cannot start during goodbye');
        throw new Error('removal failed');
      }), /removal failed/);
      assert.ok(claim);
      assert.equal(loadingOf(dir), undefined, 'the completed pull is visible on rollback');
      await assert.rejects(stopLoad(app, id, b, operation, wake, no), /no longer/);
      const remove = (stop: string) => removeCompany({ id, stop }, {
        companies: two.companies, current: self ? id : null, now: Date.now, visible: () => true,
        spawn: () => assert.fail(), call: async () => assert.fail(), quit: () => assert.fail(), sweep: () => assert.fail(),
      });
      await assert.rejects(remove(claim), /no longer/);
      // A host queued before the timeout might have read the live claim. Its prepared removal is gone.
      writeFileSync(path.join(dir, FOLLOW_FILE), claimedMark);
      await assert.rejects(remove(claim), /no longer/);
      reserve(dir, b);
      await assert.rejects(remove(claim), /no longer/);
      assert.ok(!existsSync(path.join(dir, REMOVED_FILE)));
      assert.equal(readFileSync(file, 'utf8'), before);
      assert.equal(db.get<{ name: string }>("SELECT name FROM devices WHERE id = 'holder'")?.name, 'Existing link');
      if (!self) {
        kv.delete('sync.pos', 'holder');
        kv.set('company', 'loading', 'a'.repeat(32), 3);
        await stopLoad(app, id, b, shown(), wake, async (_self, stop) => {
          const go = () => removeCompany({ id, stop }, {
            companies: two.companies, current: null, now: Date.now, visible: () => true,
            spawn: () => assert.fail(), call: async () => assert.fail('it does not run'), quit: () => assert.fail(), sweep: () => {},
          });
          await assert.rejects(go(), /busy/, 'it had joined: the company says first whom it still has to tell');
          assert.ok(!existsSync(path.join(dir, REMOVED_FILE)));
          assert.ok(prepareStop(dir, stop));
          await go();
        });
        assert.ok(existsSync(path.join(dir, REMOVED_FILE)));
        assert.equal(loadingOf(dir), 'busy');
      }
    } finally { db.close(); }
  });
}
