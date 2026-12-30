// 22.12.2026 (2.1.118): "All my devices" also reaches the devices that were off. Real companies (rig.ts) and the real meeting
// server (services/remote-relay on loopback): the company that was left is gone from the PC where it was asked, and any
// Autark on that PC tells the others from the parcel it wrote (runtime/company/parcels.ts, devices/rendezvous/courier.ts).
// One test per case: a PC that comes back after weeks, also one that never heard of the PC that signed; a phone, and a
// stranger in its place; another person's PC, which keeps its copy; a device joined again on purpose; the company put back
// from the recycle bin or joined here again before anybody was told; a changed leave; two Autarks on one PC.

import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { acceptSecure, connectSecure, type SocketLike } from '../../../src/runtime/devices/channel.ts';
import { Courier } from '../../../src/runtime/devices/rendezvous/courier.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { finishGrant, type GrantDeps } from '../../../src/runtime/remote/grant.ts';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import { sweepRemoved } from '../../../src/main/company-remove.ts';
import { REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import { PARCEL_MS, dropParcelsOf, parcelName, writeParcel, parcelsDir, parcelsFor, phoneHeard, type Parcel } from '../../../src/runtime/company/parcels.ts';
import type { Leave } from '../../../src/shared/company/index.ts';
import { silentLog } from '../devices/fakes.ts';
import { pair as rtcPair } from '../rendezvous/local-rtc.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import type { FakeNumbers } from './fake-numbers.ts';
import { settle, type Dev } from './rig.ts';
import { Stage, off, parcels, targets, until } from './stage.ts';

const WEEKS = 21 * 24 * 60 * 60_000;

test('a PC that was off for weeks: nobody else of the company runs, and it deletes the company when it comes back – once', async (t) => {
  const stage = await Stage.open(t);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  const [pa, pb] = [stage.pc(a), stage.pc(b)];
  off(b, a);

  await pa.leaving.leaveAll();
  assert.equal(pa.removed, 1, 'Alpha goes at once');
  assert.deepEqual(targets(pa), [b.company.selfKey]);
  const [parcel] = parcels(pa);
  assert.doesNotMatch(JSON.stringify(parcel), /Teydra/, 'the company\'s name is not in it');
  assert.notEqual(parcel.key.pub, a.company.selfKey, 'nor this PC\'s own key');

  a.clock.advance(WEEKS); b.clock.advance(WEEKS);
  const courier = stage.courier(pa);
  await until('the courier is at the meeting server', () => stage.relay.stats().devices === 1);
  pb.online();
  await until('Beta deletes the company', () => pb.removed === 1);
  await until('the parcel is done', () => !parcels(pa).length);
  await until('the courier hangs up', () => stage.relay.stats().connections === 0);
  courier.look();
  await settle(30);
  assert.equal(pb.removed, 1);
  assert.deepEqual(targets(pb), [], 'Beta knows Alpha has it and looks for nobody');

  // Beta puts it back from the recycle bin: the leave stays done
  b.off = false;
  pb.leaving.resume();
  await settle(20);
  assert.equal(pb.removed, 1, 'it does not go again');
});

test('a PC that never heard of the PC that signed: the row its signer got when it joined makes it known; without one nothing goes', async (t) => {
  const stage = await Stage.open(t);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  const [, pb] = [stage.pc(a), stage.pc(b)];
  off(b, a);
  const c = await stage.add('Gamma', 'http://10.0.0.3:47812', a); // joined while Beta is off
  const pc = stage.pc(c);
  assert.equal(b.numbers.deviceByKey(c.company.selfKey), undefined);
  a.off = true;

  await pc.leaving.leaveAll();
  const [parcel] = parcels(pc);
  assert.ok(parcel.rows.length, 'Alpha\'s row about Gamma goes with the leave');
  assert.equal(await b.company.takeCarried(parcel.leave), false, 'a leave of an unknown signer is not taken');
  assert.equal(await b.company.takeCarried(parcel.leave, [{ ...parcel.rows[0], by: c.company.selfKey }]), false, 'nor with a row that does not hold');
  assert.equal(pb.removed, 0);
  stage.courier(pc);
  pb.online();
  await until('Beta deletes the company', () => pb.removed === 1);
});

test('a phone hears it from the PC that carries it, answers and is told no more; another device of the company in its place gets nothing', async (t) => {
  const stage = await Stage.open(t, true); // a phone's person stands in the real numbers only
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const pa = stage.pc(a);
  const [phone, other] = [await stage.world.add('Phone', 'http://10.0.0.8:47812', { setUp: false }), await stage.world.add('Other', 'http://10.0.0.9:47812', { setUp: false })]; // for their keys
  const row = (dev: Dev, id: string, user: number) => a.repo.upsert({ id, name: dev.name, kind: 'phone', role: 'client', fingerprint: dev.identity.fingerprint, publicKey: dev.company.selfKey, addresses: [], caps: {}, status: 'offline', self: false, pairedAt: a.clock.now() - 1_000, user });
  a.db.run('INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES (?, ?, \'invited\', \'{}\', 1, 1)', ['per_member', 'Member']);
  giveUser(a.db, 'per_member', 'human', 1);
  row(phone, 'dev_phone0000000001', a.numbers.self()!.user);
  row(other, 'dev_phone0000000002', a.numbers.userOf('per_member')!.n);
  const cert = (dev: Dev) => { const device = a.numbers.deviceByKey(dev.company.selfKey)!; return a.company.certFor(device.n, device.user, dev.company.selfKey); };
  const certs = new Map([phone, other].map((dev) => [dev, cert(dev)]));

  await pa.leaving.leaveAll();
  assert.deepEqual(targets(pa), [phone.company.selfKey], 'the member\'s phone is not the owner\'s to clear');
  stage.courier(pa);

  /** A phone app at the meeting server: it dials the PC it finds there and hears what it says. */
  const dials = async (dev: Dev, answer: boolean): Promise<unknown[]> => {
    const heard: unknown[] = [];
    const client = new RelayClient({ identity: dev.identity, log: silentLog, events: { changed: () => undefined, presence: () => undefined, incoming: () => undefined, pair: async () => ({}) } });
    try {
      client.setPeers([], false, undefined, { cert: certs.get(dev)!, users: [], removed: [] });
      client.configure(stage.relay.url);
      await until('the phone finds the PC', () => client.state().online.length > 0);
      const [fp] = client.state().online;
      const channel = await connectSecure(await client.open(fp) as SocketLike, dev.identity, fp).catch(() => undefined);
      if (!channel) return ['refused'];
      const over = new Promise((resolve) => channel.onClose(resolve));
      channel.onMessage((value) => { heard.push(value); if (answer) void channel.send({ t: 'leftHeard' }); else channel.close(); });
      await over;
      return heard;
    } finally { client.stop(); await settle(); }
  };
  assert.deepEqual(await dials(other, true), ['refused'], 'only the phone the leave names');
  const [frame] = await dials(phone, false) as Array<{ t: string; left: Leave }>;
  assert.equal(frame.t, 'left');
  assert.ok(frame.left.keys.includes(phone.company.selfKey) && frame.left.by === a.company.selfKey, 'the signed leave itself');
  assert.deepEqual(targets(pa), [phone.company.selfKey], 'one that did not say it heard it is told again');
  await dials(phone, true);
  await until('the parcel is done', () => !parcels(pa).length);
});

test('a phone whose companies share one device key: another company of the PC names the leave to it, and its word there counts', async (t) => {
  const stage = await Stage.open(t);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const pa = stage.pc(a);
  const [phone, other] = [await stage.world.add('Phone', 'http://10.0.0.8:47812', { setUp: false }), await stage.world.add('Other', 'http://10.0.0.9:47812', { setUp: false })]; // for their keys
  a.repo.upsert({ id: 'dev_phone0000000001', name: 'Phone', kind: 'phone', role: 'client', fingerprint: phone.identity.fingerprint, publicKey: phone.company.selfKey, addresses: [], caps: {}, status: 'offline', self: false, pairedAt: a.clock.now() - 1_000 });
  await pa.leaving.leaveAll();
  const now = a.clock.now();
  const [named] = parcelsFor(pa.dir, phone.company.selfKey, now);
  assert.deepEqual(named, { ...parcels(pa)[0].leave, company: a.company.keys.pub()! });
  assert.deepEqual(parcelsFor(pa.dir, other.company.selfKey, now), [], 'no other phone hears of it');
  phoneHeard(pa.dir, other.company.selfKey, named, now);
  phoneHeard(pa.dir, phone.company.selfKey, { ...named, at: named.at + 1 }, now);
  phoneHeard(pa.dir, phone.company.selfKey, {}, now);
  assert.deepEqual(targets(pa), [phone.company.selfKey], 'another phone\'s word, or about another leave, changes nothing');
  phoneHeard(pa.dir, phone.company.selfKey, named, now);
  assert.deepEqual(parcels(pa), [], 'told: the parcel is done');
});

test('another person\'s PC hears it, keeps the company and passes the leave on; one of them is enough, and a member who left loses their access', async (t) => {
  const stage = await Stage.open(t);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  const c = await stage.add('Charlie', 'http://10.0.0.3:47812', a, a.company.ids().companyId!, 'Cid');
  const [pa, pb, pc] = [stage.pc(a), stage.pc(b), stage.pc(c)];
  const cid = c.numbers.user(c.numbers.self()!.user)!.ref;
  off(a, c); off(b, c);

  await pc.leaving.leaveAll();
  assert.equal(pc.removed, 1);
  assert.equal(parcels(pc)[0].to.filter((target) => target.any).length, 2, 'both PCs of the owner may take it');
  stage.courier(pc);
  pa.online();
  await until('one of them is enough', () => !parcels(pc).length);
  await until('Alpha acts on it, once the courier hung up', () => pa.revoked.length > 0);
  await settle(20);
  assert.deepEqual(pa.revoked, [cid], 'the member\'s access ends');
  assert.deepEqual([pa.removed, pb.removed], [0, 0], 'the owner keeps the company');
  assert.equal(a.company.leaves.open().length, 1, 'and Alpha passes it on at its links');
});

test('a PC given to another person while it was off: the old owner\'s leave is carried to it as theirs, and it keeps the company', async (t) => {
  const stage = await Stage.open(t);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  const [pa, pb] = [stage.pc(a), stage.pc(b)];
  off(b, a);
  const numbers = a.numbers as FakeNumbers;
  numbers.give(b.company.selfKey, numbers.addUser('per_cid', 'Cid').n);

  await pa.leaving.leaveAll();
  assert.deepEqual(parcels(pa)[0].to.map((target) => [target.key, target.any]), [[b.company.selfKey, true]], 'told as another person\'s');
  stage.courier(pa);
  pb.online(); // its own list still says that it is the owner's
  await until('Beta has the leave', () => !parcels(pa).length);
  await until('the courier hangs up', () => stage.relay.stats().connections <= 1);
  await settle(20);
  assert.equal(b.company.leaves.open().length, 1, 'kept');
  assert.equal(pb.removed, 0, 'no CEO\'s PC has said yet whose Beta is, so the company stays');
  assert.deepEqual(pb.asked, [], 'and Alpha, which left, is not there to be asked');
});

test('let in again on purpose: the leave that is still passed on or carried means the devices from before, not the new one', async (t) => {
  const stage = await Stage.open(t, true);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  const [pa, pb] = [stage.pc(a), stage.pc(b)];
  a.clock.advance(60_000); b.clock.advance(60_000);
  const mine = a.company.leaves.make(a.numbers, a.numbers.self()!.user);
  a.clock.advance(60_000);
  const c = await stage.add('Gamma', 'http://10.0.0.3:47812', a); // the owner's, by My ID, a minute after that leave
  const pc = stage.pc(c);
  assert.equal(c.numbers.user(c.numbers.self()!.user)!.ref, mine.user, 'the same person');
  assert.equal(await c.company.takeCarried(mine), true, 'Gamma hears the old leave,');
  await settle(20);
  assert.equal(pc.removed, 0, 'which does not name it');
  assert.equal(await b.company.takeCarried(mine), true);
  await until('Beta, there before, goes', () => pb.removed === 1);
  await until('and so does Alpha, which Beta told', () => pa.removed === 1);
  assert.equal(pc.removed, 0);
});

test('a member who left and joins again is not left out a second time', async (t) => {
  const stage = await Stage.open(t);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const c = await stage.add('Charlie', 'http://10.0.0.3:47812', a, a.company.ids().companyId!, 'Cid');
  const [pa, pc] = [stage.pc(a), stage.pc(c)];
  await pc.leaving.leaveAll();
  await settle(20);
  assert.equal(pc.removed, 1);
  assert.equal(pa.revoked.length, 1, 'their access ended once');
  const [leave] = a.company.leaves.open();
  a.clock.advance(60_000);
  const again = await stage.add('Charlie', 'http://10.0.0.4:47812', a, a.company.ids().companyId!, 'Cid');
  const pn = stage.pc(again);
  await a.company.linkUp(again.identity.deviceId); // Alpha passes on what it keeps
  pn.leaving.resume();
  assert.equal(await a.company.takeCarried(leave), true, 'heard once more');
  await settle(20);
  assert.equal(pn.removed, 0, 'the new PC keeps the company');
  assert.equal(pa.revoked.length, 1);
});

test('taken back: the company put back from the recycle bin, or joined here again, tells nobody any more', async (t) => {
  const stage = await Stage.open(t);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  const [pa, pb] = [stage.pc(a), stage.pc(b)];
  off(b, a);
  await pa.leaving.leaveAll();
  assert.equal(parcels(pa).length, 1);
  a.off = false;
  stage.pc(a); // its next start after it was put back
  assert.equal(parcels(pa).length, 0, 'put back');

  const other = await Stage.open(t);
  const c = await other.add('Gamma', 'http://10.0.0.1:47812');
  const d = await other.add('Delta', 'http://10.0.0.2:47812', c);
  const [px, pd] = [other.pc(c), other.pc(d)];
  off(d, c);
  await px.leaving.leaveAll();
  const courier = other.courier(px);
  await until('the courier is at the meeting server', () => other.relay.stats().devices === 1);
  courier.withdrawOf('another company');
  assert.equal(parcels(px).length, 1);
  courier.withdrawOf(c.company.keys.pub()!); // devices/connect.ts rejoined
  assert.equal(parcels(px).length, 0, 'joined here again');
  await until('the courier hangs up', () => other.relay.stats().connections === 0);
  pd.online();
  await settle(40);
  assert.equal(pd.removed + pb.removed, 0);
});

test('a parcel somebody changed does nothing, one that cannot be read stays where it is, and after a year nobody is looked for', async (t) => {
  const stage = await Stage.open(t);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  const c = await stage.add('Charlie', 'http://10.0.0.3:47812', a, a.company.ids().companyId!, 'Cid');
  const [pa, pb, pc] = [stage.pc(a), stage.pc(b), stage.pc(c)];
  off(b, a, c);
  await pa.leaving.leaveAll();
  await settle(20);
  const [name] = readdirSync(pa.dir).filter((entry) => entry.endsWith('.json'));
  const parcel = parcels(pa)[0];
  const cid = c.numbers.user(c.numbers.self()!.user)!.ref;
  assert.equal(await b.company.takeCarried({ ...parcel.leave, at: parcel.leave.at + 1 }), false, 'its time changed');
  assert.equal(await c.company.takeCarried({ ...parcel.leave, user: cid, keys: [c.company.selfKey] }), false, 'the owner\'s leave made one of Charlie');
  assert.equal(await c.company.takeCarried(null), false);
  assert.equal(pb.removed + pc.removed, 0);

  writeFileSync(path.join(pa.dir, `${'0'.repeat(24)}.json`), '{"v":2,"later":true}');
  const late = stage.courier(pa, () => parcel.made + PARCEL_MS + 1);
  await settle();
  assert.equal(existsSync(path.join(pa.dir, name)), false, 'over after a year');
  assert.ok(existsSync(path.join(pa.dir, `${'0'.repeat(24)}.json`)), 'a newer Autark\'s file is not this one\'s to delete');
  assert.equal(stage.relay.stats().connections, 0);
  late.stop();
});

test('two Autarks on one PC: one carries; when it ends the other goes on', async (t) => {
  const stage = await Stage.open(t);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  const [pa, pb] = [stage.pc(a), stage.pc(b)];
  off(b, a);
  await pa.leaving.leaveAll();
  const [one, two] = [stage.courier(pa), stage.courier(pa)];
  await until('one is at the meeting server', () => stage.relay.stats().devices === 1);
  await settle(30);
  assert.equal(stage.relay.stats().connections, 1, 'the second does not connect: they would end each other');
  one.stop();
  await until('it hangs up', () => stage.relay.stats().connections === 0);
  two.look();
  pb.online();
  await until('the second told Beta', () => pb.removed === 1);
});

for (const later of ['local removal', 'another all-device leave']) {
  test(`a failed rejoin withdrawal survives the bin after ${later}`, async (t) => {
    const stage = await Stage.open(t);
    const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
    const phone = await stage.world.add('Phone', 'http://10.0.0.8:47812', { setUp: false });
    const key = phone.company.selfKey;
    a.repo.upsert({ id: 'dev_phone0000000001', name: 'Phone', kind: 'phone', role: 'client', fingerprint: phone.identity.fingerprint,
      publicKey: key, addresses: [], caps: {}, status: 'offline', self: false, pairedAt: a.clock.now() - 1_000 });
    const pc = stage.pc(a, 'company-2');
    const { dir, app: { dataDir, companies } } = pc;
    const me = a.numbers.self()!;
    const leave = a.company.leaves.make(a.numbers, me.user);
    const old = writeParcel(dir, { leave, relay: '', rows: [], to: [{ key, kind: 'phone' }], made: a.clock.now(), told: [] },
      (pub) => a.company.certFor(me.device, me.user, pub));
    const file = path.join(dir, parcelName(leave));
    const obstacle = file + '.withdrawn';
    mkdirSync(obstacle);
    const kv = new KvRepo(a.db);
    const company = old.cert.company;
    kv.set('company', 'joining', { title: '', rows: [], removed: [], company }, 1);
    const deps = (a.remote as unknown as { grantDeps(): GrantDeps }).grantDeps();
    await finishGrant({ ...deps, rejoined: (pub) => dropParcelsOf(dir, pub) });
    assert.ok(kv.get<string[]>('company', 'withdrawing')?.includes(company));
    const newer = later === 'another all-device leave';
    a.clock.advance(1_000);
    if (newer) await pc.leaving.leaveAll();
    const db = path.join(dataDir, 'workforce.db');
    a.db.raw.exec(`VACUUM INTO '${db.replaceAll("'", "''")}'`);
    writeFileSync(path.join(dataDir, REMOVED_FILE), JSON.stringify({ at: Date.now() }));
    const sweep = () => sweepRemoved({
      companies, now: Date.now, waitMs: 0, graceMs: 0,
      unregister: async () => undefined, notify() {}, log() {},
      trash: async (folder) => { renameSync(folder, path.join(companies.dir, 'bin')); },
    });
    const left = () => parcelsFor(dir, key, a.clock.now(), companies).map((parting) => parting.at);
    const wanted = newer ? [a.clock.now()] : [];
    assert.deepEqual(await sweep(), [{ id: 'company-2', removed: false }], 'the only record of a withdrawal cannot go');
    assert.ok(existsSync(db));
    rmSync(obstacle, { recursive: true });
    assert.deepEqual(left(), wanted, 'the database fences only the previous leave');
    assert.deepEqual(await sweep(), [{ id: 'company-2', removed: true }]);
    assert.ok(!existsSync(db) && !existsSync(file));
    writeFileSync(file, JSON.stringify(old)); // an acknowledgement rewrote the copy it read before the sweep
    assert.deepEqual(left(), wanted, 'the phone never receives the withdrawn leave after the bin');
  });
}

test('a sibling courier waiting on a direct route and a phone see a committed rejoin before replay, even when withdrawal fails', async (t) => {
  const stage = await Stage.open(t);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  const phone = await stage.world.add('Phone', 'http://10.0.0.8:47812', { setUp: false });
  a.repo.upsert({ id: 'dev_phone0000000001', name: 'Phone', kind: 'phone', role: 'client', fingerprint: phone.identity.fingerprint,
    publicKey: phone.company.selfKey, addresses: [], caps: {}, status: 'offline', self: false, pairedAt: a.clock.now() - 1_000 });
  const pa = stage.pc(a);
  off(b, a);
  await pa.leaving.leaveAll();
  const { dir, app: { companies } } = pa;
  // Another tap stopped after making its database but before migrating it. Neither the phone
  // nor the courier can wait for that unrelated tap to be tried again.
  for (const id of ['company-3', 'company-4']) {
    const empty = path.join(companies.dir, id);
    mkdirSync(empty);
    using db = new DatabaseSync(path.join(empty, 'workforce.db'));
    if (id === 'company-4') db.exec('CREATE TABLE meta (version INTEGER)');
  }
  const folder = path.join(companies.dir, 'company-2');
  mkdirSync(folder);
  const file = path.join(folder, 'workforce.db');
  a.db.raw.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
  const db = new Db(file);
  const now = () => a.clock.now();
  const courier = new Courier({ dir, companies, log: silentLog, now });
  const joining = new Courier({ dir, companies, log: silentLog, now });
  try {
    const kv = new KvRepo(db);
    const company = a.company.keys.pub()!;
    const left = () => parcelsFor(dir, phone.company.selfKey, now(), companies);
    const rest = { title: '', rows: [], removed: [] };
    kv.set('company', 'joining', { ...rest, company: 'another' }, 1);
    assert.equal(left().length, 1, 'another load must not block this delivery');
    courier.start();
    type Trip = { relay: Pick<RelayClient, 'open'>; tell(fp: string): Promise<void> };
    const [trip] = (courier as unknown as { trips: Map<string, Trip> }).trips.values();
    assert.ok(trip);
    const [socket, peer, wire] = rtcPair();
    const trusted = t.mock.method(socket, 'trusted');
    const [parcel] = parcels(pa);
    peer.route(() => {
      // The direct router consumes the courier preamble before the pinned-key handshake.
      void acceptSecure(peer, b.identity, (pub, id) => Buffer.from(pub).toString('base64url') === parcel.key.pub ? id : undefined)
        .catch(() => peer.close());
      return false;
    });
    peer.onMessage((_data, isText) => { if (!isText) peer.close(); }); // fail fast if a leave is replayed
    const opened = Promise.withResolvers<typeof socket>();
    const dial = t.mock.method(trip.relay, 'open', () => opened.promise);
    const delivery = trip.tell(b.identity.fingerprint);
    assert.equal(dial.mock.callCount(), 1);
    kv.set('company', 'joining', { ...rest, company }, 2); // the other runtime's commit, before finishGrant
    opened.resolve(socket);
    await delivery;
    assert.equal(wire.sent[0], '{"t":"courier"}');
    assert.equal(trusted.mock.callCount(), 1, 'the direct handshake completed');
    assert.ok(wire.sent.every((frame) => typeof frame === 'string'), 'no encrypted leave was sent');
    assert.deepEqual(left(), []);
    const obstacle = path.join(dir, readdirSync(dir).find((name) => name.endsWith('.json'))! + '.withdrawn');
    mkdirSync(obstacle);
    let named = 0;
    const deps = { ...(a.remote as unknown as { grantDeps(): GrantDeps }).grantDeps(), db,
      named: () => { named++; }, rejoined: (key: string) => joining.withdrawOf(key) };
    await finishGrant(deps);
    rmSync(obstacle, { recursive: true });
    assert.equal(parcels(pa).length, 1);
    assert.equal(kv.get('company', 'joining'), undefined);
    assert.ok(kv.get<string[]>('company', 'withdrawing')?.includes(company));
    assert.deepEqual(left(), [], 'still suppressed when the file is available again');
    await finishGrant(deps);
    assert.equal(parcels(pa).length, 0);
    assert.equal(kv.get('company', 'withdrawing'), undefined);
    assert.equal(named, 1, 'a withdrawal retry must not rename the company');
  } finally { joining.stop(); courier.stop(); db.close(); }
});
