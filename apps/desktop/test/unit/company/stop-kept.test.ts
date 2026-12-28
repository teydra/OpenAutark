// Stopping an add that is already filling. This PC has joined by then, so the company's other PCs have to hear that it went,
// and only the company itself can tell them. The stop and whom it still has to tell are on disk in one step, before anyone
// hears it: an app that ends at any point in between loses neither, and the folder goes only when nothing in it is still
// needed (host/stop-mark.ts). Real companies at a real meeting server (stage.ts), real folders, the real claim and sweep.
// Owns: these checks. Never: real companies, real windows or the real bin.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { claimStop, commitStop, followMarkAt, loadingOf } from '../../../src/host/company-loading.ts';
import { companyOwnership } from '../../../src/host/company-ownership.ts';
import { handOver, LEAVING_DIR, STOPPING, type Owed } from '../../../src/host/stop-mark.ts';
import { removeCompany, returnedCompanies, sweepRemoved, type RemoveDeps, type SweepDeps } from '../../../src/main/company-remove.ts';
import { LOCAL_PROFILE_FILE, REMOVED_FILE, RUNTIME_FILE } from '../../../src/shared/model/companies.ts';
import { setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { writeFollowMark } from '../../../src/runtime/remote/follow-folders.ts';
import { FOLLOW_FILE } from '../../../src/runtime/remote/profile-pc.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { memoryDb } from '../devices/fakes.ts';
import { settle, type Dev } from './rig.ts';
import { off, parcels, Stage, targets, until, type Pc } from './stage.ts';

const ID = 'company-2';
const KEY = 'shop';
type Mark = { at: number; stop?: string; owed?: Owed; waits?: true };

const live = (on: Dev, of: Dev): boolean => on.numbers.devices().some((device) => device.key === of.company.selfKey);
const stops = (dir: string): string[] => readdirSync(dir).filter((name) => name.startsWith(STOPPING));
const markIn = (dir: string): Mark => JSON.parse(readFileSync(path.join(dir, REMOVED_FILE), 'utf8')) as Mark;
const decided = (dir: string): boolean => existsSync(path.join(dir, REMOVED_FILE));

/** Alpha has the company, and Gamma is being added to it: Gamma's folder fills. `claim`: somebody presses Stop there. */
async function filling(t: TestContext) {
  const stage = await Stage.open(t, true);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const c = await stage.add('Gamma', 'http://10.0.0.3:47812', a);
  await settle(30);
  assert.ok(live(a, c), 'Gamma has joined');
  const pc = stage.pc(c, ID);
  const dir = pc.app.dataDir;
  const operation = randomBytes(16).toString('hex');
  const file = path.join(dir, 'workforce.db');
  const from = memoryDb();
  try { from.raw.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`); } finally { from.close(); }
  const db = new Db(file);
  try {
    const kv = new KvRepo(db);
    kv.set('company', 'key', { pub: KEY }, 1);
    kv.set('company', 'loading', operation, 1);
  } finally { db.close(); }
  writeFileSync(path.join(dir, LOCAL_PROFILE_FILE), JSON.stringify({ id: 'person', storeId: 'person', start: 'join' }));
  writeFollowMark(dir, { key: KEY, from: 'first', holder: 'holder', operation });
  assert.equal(loadingOf(dir), 'filling');
  const offers: Array<Mark | undefined> = []; // what was on disk each time a goodbye went out
  const offer = c.company.offerGone.bind(c.company);
  c.company.offerGone = (...args) => { offers.push(decided(dir) ? markIn(dir) : undefined); return offer(...args); };
  const claim = () => {
    const made = claimStop(dir, KEY, operation, (mark) => writeFollowMark(dir, mark));
    assert.ok(made && made !== 'paused');
    return made;
  };
  return { stage, a, c, pc, dir, offers, claim };
}

/** The app that pressed Stop, or the company's own, ended: its claim has no live process any more. */
function ended(dir: string): void {
  const { pid } = spawnSync(process.execPath, ['--version']);
  const mark = JSON.parse(readFileSync(path.join(dir, FOLLOW_FILE), 'utf8')) as { stop: { pid: number } };
  writeFileSync(path.join(dir, FOLLOW_FILE), JSON.stringify({ ...mark, stop: { ...mark.stop, pid } }));
  assert.equal(followMarkAt(dir)?.stop, undefined);
}

/** The sweep of any Autark on this PC, with a folder as its bin. */
function sweeping(pc: Pc) {
  const bin = path.join(path.dirname(pc.app.companies.dir), 'bin');
  mkdirSync(bin, { recursive: true });
  const notices: string[] = [];
  const deps: SweepDeps = {
    companies: pc.app.companies, now: Date.now, waitMs: 150, pollMs: 10, graceMs: 0,
    trash: async (folder) => { renameSync(folder, path.join(bin, `${path.basename(folder)}-${readdirSync(bin).length}`)); },
    unregister: async () => undefined, notify: (title, body) => { notices.push(`${title}: ${body}`); }, log: () => undefined,
  };
  return { sweep: () => sweepRemoved(deps), notices, binned: () => readdirSync(bin).map((name) => path.join(bin, name)) };
}

/** Whether any file in that folder still holds `text`. */
const holds = (dir: string, text: string): boolean => readdirSync(dir, { recursive: true, encoding: 'utf8' })
  .map((name) => path.join(dir, name)).some((file) => statSync(file).isFile() && readFileSync(file).includes(text));
const keyOf = (mark: Mark): string => {
  const key = (mark.owed?.parcel as { key?: { pkcs8?: string } } | undefined)?.key?.pkcs8;
  assert.ok(key, 'the goodbye is ready to send');
  return key;
};

/** Gamma's folder is gone; the first PC that comes back hears it from whatever Autark still runs there. */
async function delivered(stage: Stage, a: Dev, c: Dev, pc: Pc): Promise<void> {
  assert.deepEqual(targets(pc), [a.company.selfKey]);
  assert.equal(live(a, c), true, 'nobody told Alpha yet');
  const alpha = stage.pc(a);
  stage.courier(pc);
  alpha.online();
  await until('Alpha takes Gamma off its list', () => !live(a, c));
  await until('nothing is left to tell', () => !parcels(pc).length);
}

test('a PC of the company is online: the stop and what it owes are on disk before that PC hears it, and nothing is left to tell', async (t) => {
  const { a, c, pc, dir, offers, claim } = await filling(t);
  const { nonce } = claim();
  await pc.leaving.alone(nonce);
  assert.equal(offers.length, 1);
  const [then] = offers;
  assert.ok(then, 'decided before the goodbye went out');
  assert.equal(then.stop, nonce);
  const key = keyOf(then);
  await until('Alpha takes Gamma off its list', () => !live(a, c));
  assert.deepEqual([markIn(dir).owed, markIn(dir).at], [undefined, then.at], 'it was heard; the mark stays the same mark');
  const s = sweeping(pc);
  assert.deepEqual(await s.sweep(), [{ id: ID, removed: true }]);
  assert.deepEqual(parcels(pc), []);
  const [folder] = s.binned();
  assert.equal(holds(folder!, key), false, 'no key goes into the bin');
  assert.deepEqual(stops(folder!), []);
});

test('nobody is online: the goodbye is written down beside the companies before the folder goes, and the first PC that comes back hears it', async (t) => {
  const { stage, a, c, pc, dir, claim } = await filling(t);
  off(a, c);
  const { nonce } = claim();
  await pc.leaving.alone(nonce);
  c.off = true;
  const mark = markIn(dir), key = keyOf(mark);
  assert.equal(mark.stop, nonce);
  assert.doesNotMatch(JSON.stringify(mark.owed), /Teydra|Gamma/, 'no name in it');
  assert.deepEqual(parcels(pc), [], 'so far it stands in the mark');
  const s = sweeping(pc);
  assert.deepEqual(await s.sweep(), [{ id: ID, removed: true }]);
  const [folder] = s.binned();
  assert.equal(holds(folder!, key), false, 'no key goes into the bin');
  assert.deepEqual([markIn(folder!).at, markIn(folder!).stop], [mark.at, nonce], 'put back, it is known by this mark');
  await delivered(stage, a, c, pc);
});

test('a sibling reading the company delays the Stop goodbye but the same sweep still hands it over', async (t) => {
  const { a, c, pc, dir, claim } = await filling(t);
  off(a, c);
  await pc.leaving.alone(claim().nonce);
  assert.ok(markIn(dir).owed);
  const s = sweeping(pc);
  const reader = companyOwnership(dir, 'shared');
  const swept = s.sweep();
  try {
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.deepEqual(s.binned(), []);
    assert.deepEqual(parcels(pc), []);
  } finally { reader.close(); }
  assert.deepEqual(await swept, [{ id: ID, removed: true }]);
  assert.deepEqual(targets(pc), [a.company.selfKey]);
  assert.equal(s.binned().length, 1);
});

test('the app ends right after the stop was decided: the next start finishes it once, and the goodbye still arrives', async (t) => {
  const { stage, a, c, pc, dir, claim } = await filling(t);
  c.company.offerGone = () => new Promise<boolean>(() => undefined); // it ends while it tells Alpha
  void pc.leaving.alone(claim().nonce);
  await until('the stop is decided', () => decided(dir));
  ended(dir);
  off(a, c);
  assert.equal(loadingOf(dir), 'busy', 'no app takes it for a company again');
  returnedCompanies(pc.app.companies); // what a start does before it picks a company
  assert.ok(decided(dir), 'it was never in the bin, so nobody put it back');
  const before = readFileSync(path.join(dir, REMOVED_FILE));
  handOver(dir, path.join(pc.app.companies.dir, LEAVING_DIR));
  writeFileSync(path.join(dir, REMOVED_FILE), before); // that start ended as well, between the two writes
  const s = sweeping(pc);
  assert.deepEqual(await s.sweep(), [{ id: ID, removed: true }]);
  assert.deepEqual(await s.sweep(), []);
  assert.equal(s.binned().length, 1);
  assert.equal(parcels(pc).length, 1, 'written twice, it is one goodbye');
  await delivered(stage, a, c, pc);
});

test('the app ends before the stop was decided: the add is still there, nobody heard anything, and Stop works again', async (t) => {
  const { a, c, pc, dir, offers, claim } = await filling(t);
  const first = claim();
  assert.equal(commitStop(dir, first.nonce), false, 'the company has not said whom it has to tell');
  ended(dir);
  assert.equal(loadingOf(dir), 'filling');
  assert.deepEqual(await sweeping(pc).sweep(), []);
  const second = claim();
  assert.deepEqual(stops(dir), [STOPPING + second.nonce], 'the one of the ended app is gone');
  await assert.rejects(pc.leaving.alone(first.nonce), /no longer/);
  assert.deepEqual([decided(dir), offers, live(a, c)], [false, [], true]);
  await pc.leaving.alone(second.nonce);
  assert.equal(markIn(dir).stop, second.nonce);
  await until('Alpha takes Gamma off its list', () => !live(a, c));
});

test('a Stop that was given up: the company\'s late answer decides nothing and tells nobody', async (t) => {
  const { a, c, pc, dir, offers, claim } = await filling(t);
  const { nonce, release } = claim();
  release();
  await assert.rejects(pc.leaving.alone(nonce), /no longer/);
  await settle(20);
  assert.deepEqual([decided(dir), stops(dir), offers, live(a, c)], [false, [], [], true]);
  assert.equal(loadingOf(dir), 'filling', 'the add goes on');
});

test('the goodbye cannot be written down: the folder stays with it, and a later sweep finishes', async (t) => {
  const { stage, a, c, pc, dir, claim } = await filling(t);
  off(a, c);
  await pc.leaving.alone(claim().nonce);
  c.off = true;
  const key = keyOf(markIn(dir));
  const blocked = path.join(pc.app.companies.dir, LEAVING_DIR);
  writeFileSync(blocked, 'a file where the folder belongs');
  const s = sweeping(pc);
  assert.deepEqual(await s.sweep(), [{ id: ID, removed: false }]);
  assert.deepEqual(s.binned(), []);
  assert.equal(keyOf(markIn(dir)), key, 'what it owes is still there');
  assert.equal(s.notices.length, 1);
  assert.match(s.notices[0]!, /could not be told/);
  rmSync(blocked);
  assert.deepEqual(await s.sweep(), [{ id: ID, removed: true }]);
  await delivered(stage, a, c, pc);
});

test('this PC was removed from the company meanwhile: the others know, so Stop goes on and tells nobody', async (t) => {
  const { a, c, pc, dir, offers, claim } = await filling(t);
  const { nonce } = claim();
  let byes = 0;
  c.mesh.bye = async () => { byes++; };
  setRemovedHere(c.db, { key: c.company.selfKey, at: 1, by: a.company.selfKey }, 1);
  await pc.leaving.alone(nonce);
  assert.deepEqual([markIn(dir).stop, markIn(dir).owed, offers, byes], [nonce, undefined, [], 0]);
  assert.deepEqual(await sweeping(pc).sweep(), [{ id: ID, removed: true }]);
  assert.deepEqual(parcels(pc), []);
});

test('a company without a meeting server: Stop works with every PC off, as an ordinary removal does; there is no way to tell them later', async (t) => {
  const { stage, a, c, pc, dir, claim } = await filling(t);
  stage.relay = { ...stage.relay, url: '' };
  off(a, c);
  const { nonce } = claim();
  await pc.leaving.alone(nonce);
  assert.deepEqual([markIn(dir).stop, markIn(dir).owed], [nonce, undefined]);
  assert.deepEqual(await sweeping(pc).sweep(), [{ id: ID, removed: true }]);
  assert.deepEqual(parcels(pc), []);
});

test('pressed in another company\'s window: the company that fills is asked with the claim, decides by itself, and its folder goes once', async (t) => {
  const { a, c, pc, dir, claim } = await filling(t);
  const { nonce, release } = claim();
  const steps: unknown[] = [];
  const deps: RemoveDeps = {
    companies: pc.app.companies, current: null, now: Date.now, visible: () => true,
    spawn: () => assert.fail('no other window'), quit: () => assert.fail('this one stays'), sweep: () => { steps.push('sweep'); },
    call: async (at, id, stop) => {
      steps.push([path.basename(at), id, stop]);
      await pc.leaving.alone(stop);
      return true;
    },
  };
  await assert.rejects(removeCompany({ id: ID, stop: nonce }, deps), /busy/, 'it does not run, so it cannot say its goodbye');
  assert.deepEqual([steps, decided(dir)], [[], false]);
  writeFileSync(path.join(dir, RUNTIME_FILE), JSON.stringify({ port: 1, token: 'test', pid: process.pid }));
  assert.deepEqual(await removeCompany({ id: ID, stop: nonce }, deps), { ok: true });
  release(); // what the one that pressed Stop does at the end, in any case
  assert.deepEqual(steps, [[ID, ID, nonce], 'sweep']);
  assert.equal(markIn(dir).stop, nonce, 'letting go of the claim takes nothing back');
  assert.equal(loadingOf(dir), 'busy');
  await until('Alpha takes Gamma off its list', () => !live(a, c));
  rmSync(path.join(dir, RUNTIME_FILE));
  assert.deepEqual(await sweeping(pc).sweep(), [{ id: ID, removed: true }]);
});
