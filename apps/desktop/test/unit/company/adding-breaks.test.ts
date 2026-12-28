// A PC that goes off while it joins a company (remote/grant.ts): it is in the company or it is not, never something between.
// Real numbers on real databases. The answer that lets the PC in is caught once and applied to a copy of its database for each
// place the power can go: before every single write.
// Owns: these assertions and retrying an old grant. Never: real network calls or live company folders.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claimStop, FOLLOW_FILE, followMarkAt, loadingOf, unfinishedJoin } from '../../../src/host/company-loading.ts';
import { deliverable, dropParcelsOf, parcelsFor, readParcels, writeParcel, type Parting } from '../../../src/runtime/company/parcels.ts';
import { finishGrant, type GrantDeps } from '../../../src/runtime/remote/grant.ts';
import { deviceEntryOf, settleRows, userEntryOf } from '../../../src/runtime/company/rows.ts';
import { joinedCompany, resumeFirstRun } from '../../../src/runtime/devices/connect.ts';
import { LOCAL_PROFILE_FILE } from '../../../src/shared/model/companies.ts';
import { homePc } from '../host/home-fixture.ts';
import { readHome } from '../../../src/host/user-home.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { joinCompany } from '../../../src/runtime/company/joined.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { removedHere, setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import type { JoinerInfo } from '../../../src/runtime/devices/pair-proof.ts';
import { followCompany, followHere, takeFollow, type FollowDeps, type PcGrant } from '../../../src/runtime/remote/profile-pc.ts';
import { retryOf } from '../../../src/runtime/remote/load-rows.ts';
import { defaultSettings, systemEnvironment } from '../../../src/runtime/settings/defaults.ts';
import { pcOf } from '../../../src/runtime/settings/read.ts';
import { settingsText } from '../../../src/runtime/settings/schema-text.ts';
import { fakeHost, recordingBus, silentLog } from '../devices/fakes.ts';
import { acceptOn, World, settle, stopAll, type On, type Dev } from './rig.ts';
import { until } from './stage.ts';

const [ALPHA, BETA, GAMMA] = ['http://10.0.0.1:47812', 'http://10.0.0.2:47812', 'http://10.0.0.3:47812'];
const TERMS = { version: 3, at: 1_700_000_000_000 };
const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-breaks-'));
const files: Array<{ db: Db; dir: string }> = [];
after(() => { for (const { db } of files) try { db.close(); } catch { /* closed already */ } rmSync(tmp, { recursive: true, force: true }); });

/** An answer that lets a PC in, as it comes out of the channel. */
interface Answer { grant: unknown; holder: JoinerInfo; name?: string }
type Inner = { joined(grant: unknown, holder: JoinerInfo, name?: string): Promise<void>; self(): JoinerInfo };
const inner = (dev: Dev): Inner => dev.remote as unknown as Inner;
const apply = (dev: Dev, answer: Answer): Promise<void> => { const { grant, holder, name } = structuredClone(answer); return inner(dev).joined(grant, holder, name); };

/** Alpha's company, which a third PC was in and was taken out of, and Beta, which is about to join it. */
async function company() {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', ALPHA, { terms: { of: () => TERMS, take: () => undefined }, timezone: () => 'Europe/Vienna' });
  a.company.ids();
  await until('Alpha has its Company ID', () => Boolean(a.company.ids().companyId && a.company.ids().myId));
  const enter = async (dev: Dev, code: string, name?: string): Promise<void> => {
    await world.ask(dev, code, name);
    await until('the request is there', () => a.remote.state().incoming.length > 0);
    await acceptOn(a, a.remote.state().incoming[0]!.id);
    await until('it was accepted', () => dev.remote.state().outgoing?.status === 'accepted');
  };
  const c = await world.add('Gamma', GAMMA, { setUp: false });
  await enter(c, a.company.ids().companyId!, 'Cam');
  a.company.remove(c.company.selfKey);
  const b = await world.add('Beta', BETA, { setUp: false });
  b.mesh.linked = () => undefined;
  return { world, a, b, c, enter };
}
type Place = Awaited<ReturnType<typeof company>>;

/** The answer to what Beta does in `way`, kept from being applied. */
async function caught(place: Place, way: (place: Place) => Promise<PcGrant | void>): Promise<Answer> {
  let answer: Answer | undefined;
  const dev = place.b;
  inner(dev).joined = async (grant, holder, name) => { answer = structuredClone({ grant, holder, ...(name ? { name } : {}) }); };
  const direct = await way(place);
  delete (dev.remote as unknown as Partial<Inner>).joined;
  return answer ?? structuredClone(direct as PcGrant);
}

/** How a PC gets into a company; also used again on one it was in before. */
const WAYS: Record<string, (place: Place) => Promise<PcGrant | void>> = {
  'with My ID': ({ a, b, enter }) => enter(b, a.company.ids().myId!),
  'with the Company ID': ({ a, b, enter }) => enter(b, a.company.ids().companyId!, 'Bea'),
  'with a tap on another PC\'s company': ({ a, b }) => a.remote.linkPc({ pc: inner(b).self(), person: 'Alpha\'s owner' }),
};
let copies = 0;
/** Beta's folder as it is on the disk now. */
const saved = (db: Db): string => { const file = path.join(tmp, `base-${copies++}.db`); db.raw.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`); return file; };
/** A copy of it; the one before is done with then, so the disk holds one at a time. */
const copyOf = (base: string): Db => {
  for (const old of files.splice(0)) { old.db.close(); rmSync(old.dir, { recursive: true, force: true }); }
  const dir = mkdtempSync(path.join(tmp, 'beta-'));
  copyFileSync(base, path.join(dir, 'beta.db'));
  const db = new Db(path.join(dir, 'beta.db'));
  files.push({ db, dir });
  return db;
};

/** The PC goes off before write `n`: that one and every later one does not happen. */
function goesOff(db: Db, n: number): { off(): boolean; on(): void } {
  const run = db.run.bind(db);
  let writes = 0;
  db.run = (sql, params) => {
    if (/^\s*(insert|update|delete|replace|with)\b/i.test(sql) && writes++ >= n) throw new Error('the PC is off');
    return run(sql, params);
  };
  return { off: () => writes > n, on: () => { db.run = run; } };
}

const keyIn = (db: Db): string | undefined => { const row = db.get<{ value: string }>("SELECT value FROM kv WHERE ns = 'company' AND key = 'key'"); return row && (JSON.parse(row.value) as { pub: string }).pub; };

for (const [way, enter] of Object.entries(WAYS)) {
  test(`a PC that goes off while it joins a company ${way} is in it or not, wherever that was`, async () => {
    const place = await company();
    const answer = await caught(place, enter);
    const { a, b, world } = place;
    const theirs = a.company.keys.pub()!;
    for (const again of [false, true]) {
      if (again) {
        await apply(b, answer);
        setRemovedHere(b.db, { key: b.company.selfKey, at: b.clock.now(), by: a.company.selfKey }, b.clock.now());
      }
      const base = saved(b.db);
      for (let n = 0; ; n++) {
        const db = copyOf(base);
        const dev = await world.add('Beta', BETA, { db, setUp: false });
        dev.mesh.linked = () => undefined;
        const power = goesOff(db, n);
        try { await apply(dev, answer); } catch (error) { if (!power.off()) throw error; }
        power.on();
        const inList = Boolean(dev.numbers.deviceByKey(a.company.selfKey));
        assert.equal(keyIn(db) === theirs, inList, `off before write ${n}: the key and place must agree`);
        assert.equal(dev.company.keys.pub() === theirs, inList, 'the key in memory agrees too');
        if (again) assert.ok(inList);
        const committed = inList && !removedHere(db);
        if (!power.off()) { assert.ok(committed); break; }
        if (!committed) continue;
        await dev.remote.finishJoin();
        assert.ok(dev.rejoins.includes(theirs), 'the old goodbye was withdrawn before the first link');
        assert.equal(dev.company.state.removals().some((row) => row.key === place.c.company.selfKey), true);
        assert.equal(new KvRepo(db).get('company', 'joining'), undefined);
      }
    }
  });
}

test('an accepted join that rolls back restores the home; a retry leaves it before committing', async (t) => {
  const place = await company();
  const answer = await caught(place, WAYS['with the Company ID']!);
  const p = homePc(t);
  p.home(1, undefined, 'connect');
  copyFileSync(saved(place.b.db), path.join(p.first, 'workforce.db'));
  const { db } = p.boot(1);
  const dev = await place.world.add('Beta', BETA, { db, setUp: false });
  dev.mesh.linked = () => undefined;
  assert.equal(readHome(p.first)?.begin, 'connect');
  const run = db.run.bind(db);
  db.run = (sql, params) => {
    if (Array.isArray(params) && params[1] === 'joining') {
      assert.ok(!readHome(p.first));
      throw new Error('disk full');
    }
    return run(sql, params);
  };
  await assert.rejects(apply(dev, answer), /disk full/);
  db.run = run;
  assert.equal(readHome(p.first)?.begin, 'connect');
  await apply(dev, answer);
  assert.ok(!readHome(p.first));
  assert.ok(keyIn(db));
});

test('the previous key survives a rollback; numbers announce only after the new key is held; a PC from before joins without taking a key', async () => {
  const place = await company(), { a, b } = place;
  const answer = await caught(place, WAYS['with My ID']!);
  await b.company.keys.makeInitial();
  const old = b.company.keys.pub();
  assert.ok(old && old !== a.company.keys.pub());
  const run = b.db.run.bind(b.db);
  b.db.run = (sql, params) => {
    if (Array.isArray(params) && params[1] === 'joining') throw new Error('disk full');
    return run(sql, params);
  };
  await assert.rejects(apply(b, answer), /disk full/);
  b.db.run = run;
  assert.ok(keyIn(b.db) === old && b.company.keys.pub() === old);
  const seen: boolean[] = [];
  b.numbers = createNumbers({ db: b.db, clock: b.clock, bus: { emit: (name) => {
    if (name === 'numbers.changed') seen.push(b.company.keys.pub() === a.company.keys.pub() && keyIn(b.db) === a.company.keys.pub());
  } } });
  await apply(b, answer);
  assert.ok(seen.length && seen.every(Boolean));
  const me = b.numbers.self()!;
  joinCompany(b.db, b.numbers, { users: b.numbers.users(), devices: b.numbers.devices({ withRemoved: true }) }, me);
  assert.ok(b.company.keys.pub() === a.company.keys.pub() && b.numbers.deviceByKey(a.company.selfKey));
  assert.deepEqual(b.numbers.self(), me);
});

test('the same answer and its last steps can run twice, a throwing listener skips nothing, a newer removal stays', async () => {
  const place = await company(), { a, b, world } = place;
  const answer = await caught(place, WAYS['with My ID']!);
  let named = 0, terms = 0;
  const dev = await world.add('Beta', BETA, {
    db: b.db, setUp: false, joinedCompany: (title) => { if (title === 'Alpha Co') named++; },
    terms: { of: () => undefined, take: () => { terms++; throw new Error('listener failed'); } },
  });
  dev.mesh.linked = () => undefined;
  const kv = new KvRepo(dev.db);
  const run = dev.db.run.bind(dev.db);
  dev.db.run = (sql, params) => {
    if (sql.startsWith('DELETE') && Array.isArray(params) && params[1] === 'joining') throw new Error('off before deleting the row');
    return run(sql, params);
  };
  await assert.rejects(apply(dev, answer), /off before deleting/);
  dev.db.run = run;
  const rest = kv.get('company', 'joining');
  const key = (answer.grant as { company: { key: { pkcs8: string } } }).company.key;
  assert.ok(key.pkcs8 && rest && !JSON.stringify(rest).includes(key.pkcs8) && !JSON.stringify(rest).includes('pkcs8'));
  const addresses = dev.repo.get(a.identity.deviceId)?.addresses;
  const before = dev.company.state.removals().length;
  assert.ok(before > 0);
  const at = b.clock.now() + 100;
  setRemovedHere(dev.db, { key: b.company.selfKey, at, by: a.company.selfKey }, at);
  await dev.remote.finishJoin();
  assert.equal(removedHere(dev.db)?.at, at);
  assert.equal(kv.get('company', 'joining'), undefined);
  assert.deepEqual([terms, named, dev.rejoins.length], [2, 2, 2]);
  assert.deepEqual(dev.repo.get(a.identity.deviceId)?.addresses, addresses);
  assert.equal(dev.company.state.removals().length, before);
  await apply(dev, answer);
  assert.equal(removedHere(dev.db), undefined);
  assert.equal(kv.get('company', 'joining'), undefined);
  assert.deepEqual([terms, named, dev.rejoins.length], [3, 3, 3]);
});

for (const cut of ['profile', 'onboarding', 'removed']) {
  test(`restart after a settings error during a join: ${cut}, setup only`, async () => {
    const place = await company(), { a, b, world } = place;
    const answer = await caught(place, WAYS['with My ID']!);
    let writes = 0, terms = 0, named = 0, busy = true;
    const value = { profile: { company: '' }, onboarding: { step: 'tour' } };
    const settings = {
      get: () => value,
      update: (patch: Partial<typeof value>) => {
        if (busy && (cut === 'onboarding' ? patch.onboarding : patch.profile)) throw new Error('settings busy');
        writes++;
        if (patch.profile) Object.assign(value.profile, patch.profile);
        if (patch.onboarding) Object.assign(value.onboarding, patch.onboarding);
      },
    } as never;
    const dev = await world.add('Beta', BETA, {
      db: b.db, setUp: false, terms: { of: () => undefined, take: () => { terms++; } },
      joinedCompany: (...args) => { named++; joinedCompany({ db: b.db, settings }, ...args); },
    });
    dev.mesh.linked = () => undefined;
    await apply(dev, answer);
    assert.equal(value.onboarding.step, 'tour');
    const kv = new KvRepo(dev.db);
    assert.equal(kv.has('company', 'joining'), false);
    assert.deepEqual(Object.keys(kv.get<object>('company', 'join-setup')!).sort(), ['company', 'title', 'zone']);
    const dir = mkdtempSync(path.join(tmp, 'settings-'));
    const key = a.company.keys.pub()!, operation = randomBytes(16).toString('hex');
    writeFileSync(path.join(dir, FOLLOW_FILE), JSON.stringify({ key, from: 'first', operation, holder: answer.holder.id }));
    writeFileSync(path.join(dir, LOCAL_PROFILE_FILE), JSON.stringify({ start: 'join' }));
    kv.set('company', 'loading', operation, 1);
    kv.set('sync.pos', answer.holder.id, { first: false, retry: [] }, 1);
    const file = path.join(dir, 'workforce.db');
    copyFileSync(saved(dev.db), file);
    const db = new Db(file);
    try {
      assert.equal(loadingOf(dir), 'filling', 'the last page cannot retire outstanding setup');
      assert.equal(claimStop(dir, key, operation, () => assert.fail('pull complete')), undefined);
      const pending = new KvRepo(db);
      resumeFirstRun({ db, settings }, dir);
      assert.ok(pending.has('company', 'join-setup'), 'still busy');
      if (cut === 'removed') setRemovedHere(db, { key: b.company.selfKey, by: a.company.selfKey, at: 1 }, 1);
      busy = false;
      const deps = { ...(dev.remote as unknown as { grantDeps(): GrantDeps }).grantDeps(), db };
      for (let i = 0; i < 2; i++) {
        resumeFirstRun({ db, settings }, dir);
        await finishGrant(deps);
      }
      assert.equal(pending.has('company', 'join-setup'), false);
      assert.equal(loadingOf(dir), undefined);
      assert.deepEqual([terms, named, dev.rejoins.length], [1, 1, 1]);
      if (cut === 'removed') {
        assert.ok(removedHere(db));
        assert.equal(writes, 0);
      } else {
        assert.equal(writes, 2, 'one saved profile, one completed first run');
        assert.equal(value.profile.company, 'Alpha Co');
        assert.equal(value.onboarding.step, 'done');
        assert.equal(pending.get('company.state', 'setUp'), true);
      }
    } finally { db.close(); }
  });
}

for (const cut of ['title', 'zone', 'edited']) {
  test(`an already set up PC retries only the missing join settings: ${cut}`, async () => {
    const place = await company(), { b, world } = place;
    const answer = await caught(place, WAYS['with the Company ID']!);
    const system = systemEnvironment().timezone;
    const zone = system === 'Europe/Vienna' ? 'Asia/Tokyo' : 'Europe/Vienna';
    (answer.grant as { timezone: string }).timezone = zone;
    const kv = new KvRepo(b.db);
    kv.set('company.state', 'setUp', true, 1);
    let busy = true;
    const profile = { company: cut === 'title' ? '' : 'My title', name: '', timezone: system };
    const settings = {
      get: () => ({ profile, onboarding: { step: 'done' } }),
      update: (patch: { profile?: Partial<typeof profile> }) => {
        assert.ok(patch.profile, 'onboarding already done');
        if (busy && !patch.profile.name) throw new Error('busy');
        Object.assign(profile, patch.profile);
      },
    } as never;
    const dev = await world.add('Beta', BETA, { db: b.db, setUp: true,
      joinedCompany: (...args) => joinedCompany({ db: b.db, settings }, ...args),
    });
    dev.mesh.linked = () => undefined;
    await apply(dev, answer);
    assert.ok(kv.has('company', 'join-setup'));
    assert.equal(profile.name, 'Bea');
    assert.equal(profile.timezone, system);
    busy = false;
    if (cut === 'edited') Object.assign(profile, { name: 'Kim', company: 'Edited', timezone: 'Pacific/Auckland' });
    const dir = mkdtempSync(path.join(tmp, 'setup-'));
    resumeFirstRun({ db: b.db, settings }, dir);
    assert.equal(kv.has('company', 'join-setup'), false);
    assert.deepEqual(profile, cut === 'edited' ? { name: 'Kim', company: 'Edited', timezone: 'Pacific/Auckland' }
      : { name: 'Bea', company: cut === 'title' ? 'Alpha Co' : 'My title', timezone: zone });
  });
}

/** A sibling starts first. Its courier and a phone see the same leaves, even between setup and withdrawal. */
async function oldLeave({ a, b, world }: Place, dir: string) {
  const companies = { first: dir, dir: path.join(dir, 'companies') };
  const out = path.join(companies.dir, '.leaving');
  mkdirSync(out, { recursive: true });
  const now = a.clock.now();
  const phone = b.company.selfKey;
  const other = await world.add('Delta', 'http://10.0.0.4:47812');
  await other.company.keys.makeInitial();
  const put = (sender: Dev, leave: Parting) => {
    const me = sender.numbers.self()!;
    return writeParcel(out, { leave, relay: '', rows: [], to: [{ key: phone, kind: 'phone' }], made: now, told: [] },
      (key) => sender.company.certFor(me.device, me.user, key));
  };
  const legacy = put(a, a.company.leaves.make(a.numbers, a.numbers.self()!.user));
  const goodbye = put(a, a.company.gones.make(a.identity.deviceId));
  const unrelated = put(other, other.company.leaves.make(other.numbers, other.numbers.self()!.user));
  const check = () => {
    assert.equal(deliverable(out, legacy, companies), false);
    assert.ok(deliverable(out, goodbye, companies) && deliverable(out, unrelated, companies));
    const left = parcelsFor(out, phone, now, companies);
    assert.ok(left.length === 1 && left[0]!.company === unrelated.cert.company);
  };
  check();
  return async (db: Db) => {
    check();
    const deps = { ...(b.remote as unknown as { grantDeps(): GrantDeps }).grantDeps(), db };
    await finishGrant({ ...deps, rejoined: () => { throw new Error('busy'); } });
    check();
    assert.equal(readParcels(out, now).length, 3);
    await finishGrant({ ...deps, rejoined: (key) => dropParcelsOf(out, key) });
    assert.equal(readParcels(out, now).length, 2);
    check();
  };
}

/** Both local runtimes, including the round trip of the ticket, using the old folder on disk. */
async function retrySaved(dir: string, key: string, dev: Dev, repeat: PcGrant, whileWaiting: () => Promise<void>): Promise<string> {
  const root = path.dirname(dir);
  const first = path.join(root, 'first');
  mkdirSync(first);
  writeFileSync(path.join(first, LOCAL_PROFILE_FILE), JSON.stringify({ id: 'legacy', storeId: 'legacy' }));
  const companies = { first, dir: root };
  const app = { companies, dataDir: first };
  const calls: string[] = [];
  const call: NonNullable<FollowDeps['call']> = async (target, method, params) => {
    const { ticket, folder, device } = params as { ticket: string; folder: string; device?: unknown };
    if (method === 'profiles.takeFollow' && target === first) return takeFollow(ticket, folder, device);
    if (method !== 'profiles.followPc' || target !== dir) assert.fail('wrong folder');
    return dev.remote.followed((self) => followHere({ companies, dataDir: dir }, ticket, folder, self, call), dir);
  };
  const deps: FollowDeps = {
    app, db: dev.db, call, runs: () => true, ownKey: () => undefined, open: async () => assert.fail('new folder'),
    log: { info() {}, warn() {} },
    mesh: async (peer, method, params) => {
      calls.push(method);
      assert.ok((params as { device: JoinerInfo }).device.pub === dev.company.selfKey);
      if (peer === 'old') throw new Error('unknown method');
      if (peer === 'stale') {
        const wrong = structuredClone(repeat);
        (wrong.grant as { me: { user: number } }).me.user++;
        return wrong;
      }
      await whileWaiting();
      return repeat;
    },
  };
  for (const peer of ['old', 'stale']) {
    assert.ok(retryOf(app, key).awaitingPlace);
    await assert.rejects(followCompany(deps, peer, key), { code: 'unavailable' });
    assert.equal(loadingOf(dir), 'asking');
    assert.ok(unfinishedJoin(dir)?.device === dev.company.selfKey);
    assert.equal(followMarkAt(dir)?.holder, undefined);
  }
  assert.equal(await followCompany(deps, 'current', key), 'company-2');
  assert.deepEqual(calls, Array(3).fill('account.repeatPc'));
  return followMarkAt(dir)!.operation!;
}

for (const cut of ['key', 'lists', 'first address', 'last address', 'row', 'setup']) {
  test(`restart an old tap stopped after ${cut}, before first run`, async () => {
    const place = await company(), { a, b, world } = place;
    const addresses = cut.endsWith('address');
    const delta = addresses ? await world.add('Delta', 'http://10.0.0.4:47812', { setUp: false }) : undefined;
    if (delta) await a.remote.linkPc({ pc: inner(delta).self(), person: "Alpha's owner" });
    const answer = await a.remote.linkPc({ pc: inner(b).self(), person: "Alpha's owner" });
    const data = answer.grant as {
      company: { key: { pub: string } }; users: Array<Parameters<typeof userEntryOf>[0]>;
      devices: Array<Parameters<typeof deviceEntryOf>[0]>; me: { user: number; device: number };
      row: Parameters<typeof b.company.state.keepRow>[0];
    };
    assert.ok(await b.company.keys.take(data.company.key, true));
    if (cut !== 'key') joinCompany(b.db, b.numbers, {
      users: data.users.map(userEntryOf), devices: data.devices.map(deviceEntryOf),
    }, data.me);
    if (delta) {
      const routes = [delta, a].slice(0, cut === 'first address' ? 1 : 2);
      settleRows(b.db, b.numbers, routes.map((pc) => ({ key: pc.company.selfKey, addresses: inner(pc).self().addresses })), {
        warn() { assert.fail('an address was not stored'); },
      });
      for (const pc of routes) assert.ok(b.repo.get(pc.identity.deviceId)?.addresses.length);
    }
    const signed = cut === 'row' || cut === 'setup';
    if (signed) b.company.state.keepRow(data.row);
    if (cut === 'setup') new KvRepo(b.db).set('company.state', 'setUp', true, 1);
    const dir = path.join(mkdtempSync(path.join(tmp, 'old-')), 'company-2');
    mkdirSync(dir);
    const file = path.join(dir, 'workforce.db');
    copyFileSync(saved(b.db), file);
    const old = { key: data.company.key.pub, from: 'first' };
    writeFileSync(path.join(dir, FOLLOW_FILE), JSON.stringify(old));
    writeFileSync(path.join(dir, LOCAL_PROFILE_FILE), JSON.stringify({ id: 'legacy', storeId: 'legacy', start: 'join' }));
    const defaults = defaultSettings();
    if (cut === 'setup') defaults.onboarding.step = 'done';
    writeFileSync(path.join(dir, 'settings.json'), settingsText(defaults, pcOf(defaults)));
    assert.equal(loadingOf(dir), signed ? 'filling' : 'asking');
    if (cut === 'setup') assert.equal(unfinishedJoin(dir), undefined);
    else assert.ok(unfinishedJoin(dir)?.device === b.company.selfKey);
    const withdraw = signed ? await oldLeave(place, dir) : undefined;
    const db = new Db(file);
    try {
      const kv = new KvRepo(db);
      if (cut === 'row') {
        kv.set('sync.pos', answer.holder.id, { first: false, retry: [] }, 1);
        assert.equal(loadingOf(dir), 'filling', 'even with a completed pull, setup is still due');
      }
      let step = cut === 'setup' ? 'done' : 'tour';
      const settings = { get: () => ({ onboarding: { step } }), update: (value: { onboarding: { step: string } }) => { step = value.onboarding.step; } } as never;
      resumeFirstRun({ db, settings }, dir);
      if (cut === 'setup') {
        await withdraw!(db);
        resumeFirstRun({ db, settings }, dir);
        assert.equal(kv.has('company', 'withdrawing'), false, 'a later leave must not be withdrawn');
        return;
      }
      if (cut === 'row') {
        assert.equal(step, 'done');
        assert.equal(kv.get('company.state', 'setUp'), true);
        assert.equal(loadingOf(dir), undefined);
        await withdraw!(db);
        return;
      }
      assert.equal(step, 'tour');
      kv.set('company.state', 'setUp', true, 1);
      assert.equal(unfinishedJoin(dir), undefined, 'an established folder cannot be reused');
      kv.delete('company.state', 'setUp');
      const on: On = {
        s: { db, host: { ...fakeHost(), app: { dataDir: dir } }, clock: b.clock, log: silentLog, bus: recordingBus().bus } as unknown as On['s'],
        removePhone() {}, remote: () => ({} as ReturnType<On['remote']>),
      };
      if (cut === 'first address') writeFileSync(path.join(dir, 'settings.json'), '{');
      const dev = await world.add('Beta', BETA, { db, setUp: false, ...(addresses ? { on } : {}) });
      dev.mesh.linked = () => undefined;
      if (cut === 'first address') {
        dev.mesh.start();
        await settle();
        await assert.rejects(a.mesh.connect(dev.identity.deviceId));
        writeFileSync(path.join(dir, 'settings.json'), settingsText(defaults, pcOf(defaults)));
        assert.ok(unfinishedJoin(dir)?.place);
      }
      const operation = randomBytes(16).toString('hex');
      const mark = { ...old, operation, device: b.company.selfKey, recover: true, holder: answer.holder.id };
      writeFileSync(path.join(dir, FOLLOW_FILE), JSON.stringify({ ...mark, device: a.company.selfKey }));
      await assert.rejects(dev.remote.followed(async () => answer, dir), /already/);
      writeFileSync(path.join(dir, FOLLOW_FILE), JSON.stringify(mark));
      await assert.rejects(dev.remote.followed(async () => ({ ...answer, grant: { company: { key: { pub: 'different' } } } }), dir), /no longer/);
      const repeat = await a.remote.linkPc({ pc: inner(dev).self(), person: "Alpha's owner", repeat: true });
      assert.deepEqual((repeat.grant as typeof data).me, data.me);
      if (addresses) {
        const wrong = structuredClone(repeat);
        (wrong.grant as typeof data).me.device++;
        await assert.rejects(dev.remote.followed(async () => wrong, dir), /no longer/);
        assert.ok(unfinishedJoin(dir)?.place);
      }
      if (addresses) {
        writeFileSync(path.join(dir, FOLLOW_FILE), JSON.stringify(old));
        const resumed = await retrySaved(dir, old.key, dev, repeat, async () => {
          // The old folder has real routes. Neither startup nor a reverse dial can preempt this repeat.
          dev.mesh.start();
          await settle();
          await assert.rejects(a.mesh.connect(dev.identity.deviceId));
          for (const other of [a, delta!]) {
            assert.equal(dev.mesh.online(other.identity.deviceId), false);
            assert.equal(dev.repo.get(other.identity.deviceId)?.lastSeenAt, undefined);
          }
          assert.ok(unfinishedJoin(dir)?.place);
        });
        assert.ok(resumed);
        assert.equal(kv.get('company', 'loading'), resumed);
      } else {
        await dev.remote.followed(async () => repeat, dir);
        assert.equal(kv.get('company', 'loading'), operation);
      }
      assert.ok(dev.company.state.rows().some((row) => row.device.key === dev.company.selfKey));
      assert.ok(dev.repo.get(answer.holder.id)?.addresses.includes(ALPHA));
      assert.equal(loadingOf(dir), 'filling');
      await assert.rejects(dev.remote.followed(async () => answer, dir), /already/);
      if (addresses) {
        if (cut === 'first address') await a.mesh.connect(dev.identity.deviceId);
        else await dev.mesh.connect(a.identity.deviceId);
        await settle();
        assert.ok(dev.mesh.online(a.identity.deviceId));
        dev.mesh.close();
        await settle();
      }
    } finally { stopAll(); db.close(); } // as the app ends: first the company, then its database
  });
}
