// 21.12.2026 (owner: "nur auf diesem Gerät oder auf allen Geräten"): leaving a company on all my devices
// (runtime/company/leave.ts, leaving.ts). It goes here at once, whoever is online (2.1.118); the leaver's live PCs go too, one
// that was off goes at its next link-up or when the leave is carried to it (leave-carried.test.ts), a member's access ends on
// a CEO's PC. Once: a company put back afterwards stays. And nothing goes without an authenticated leave that names the
// device: not for a plain goodbye, a forged or tampered leave, another person's leave, a device let in after it, or the
// owner left out by a CEO.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leaveText, type Leave } from '../../../src/shared/company/index.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { LEFT } from '../../../src/runtime/devices/away.ts';
import { LEAVE_METHOD, names, trusted } from '../../../src/runtime/company/index.ts';
import { Leaving } from '../../../src/runtime/company/leaving.ts';
import { setHolds } from '../../../src/runtime/company/rules.ts';
import { silentLog } from '../devices/fakes.ts';
import type { FakeNumbers } from './fake-numbers.ts';
import { acceptOn, World, linkedIds, settle, type Dev } from './rig.ts';

interface Run {
  dev: Dev; leaving: Leaving; removed: number; told: string[]; later: Dev[]; withdrawn: number; revoked: string[]; notes: string[];
  /** The keys of all it tells later, each with the kind it is told as. */
  parcel: string[][];
  /** The PCs whose lists it took, and what such an exchange does (a test's stand-in for devices/sync/lists.ts). */
  asked: string[]; lists(peer: Dev): void | boolean | Promise<void>;
}

/** The leave steps on a device, with the removal, the phones told, whom it tells later and the access ended recorded (removed: the device is gone). */
function leavingOn(dev: Dev, how: 'app' | 'headless' | 'phone' | 'fails' = 'app', world?: World): Run {
  const run = { dev, removed: 0, told: [], later: [], parcel: [], withdrawn: 0, revoked: [], notes: [], asked: [], lists: () => undefined } as unknown as Run;
  run.leaving = new Leaving({
    company: dev.company, numbers: () => dev.numbers, log: silentLog, name: () => 'Teydra', now: () => dev.clock.now(),
    parcels: {
      write: (_leave, to) => {
        run.later = to.map((target) => [...(world?.devs.values() ?? [])].find((other) => other.company.selfKey === target.key)!);
        run.parcel = to.map(({ key, kind }) => [key, kind]);
      },
      withdraw: () => { run.withdrawn++; },
      decide: () => assert.fail('no add is stopped here'), heard: () => assert.fail('no add is stopped here'), // stop-kept.test.ts
    },
    mesh: { online: (id) => dev.mesh.online(id), bye: (reason) => dev.mesh.bye(reason) },
    lists: async (id) => {
      const peer = [...(world?.devs.values() ?? [])].find((other) => other.identity.deviceId === id)!;
      run.asked.push(peer.name);
      return (await run.lists(peer)) ?? true;
    },
    rows: () => dev.repo.list().filter((row) => !row.self).map((row) => ({ id: row.id, kind: row.kind, ...(row.publicKey ? { key: row.publicKey } : {}) })),
    tellPhones: async (ids) => { run.told.push(...ids); return ids; },
    removeHere: async () => { run.removed++; if (how === 'fails') throw new Error('the folder is in use'); if (how === 'headless' || how === 'phone') return 'kept'; dev.off = true; return 'removed'; },
    inPhone: () => how === 'phone',
    givenAt: () => undefined, // leave-given.test.ts has the phones that were
    revoke: (ref) => { run.revoked.push(ref); },
    notify: (note) => { run.notes.push(note.title); },
  });
  run.leaving.start(0);
  return run;
}

async function join(world: World, holder: Dev, dev: Dev, code: string, name?: string): Promise<void> {
  await world.ask(dev, code, name);
  const row = holder.remote.state().incoming.find((entry) => !entry.via) ?? holder.remote.state().incoming[0];
  await acceptOn(holder, row.id);
  await settle(20);
  assert.equal(dev.remote.state().outgoing?.status, 'accepted', `${dev.name} joined`);
}

/** Off the network: its links end (as when the PC is shut down). */
function off(dev: Dev): void {
  dev.off = true;
  for (const id of linkedIds(dev)) dev.mesh.revoke(id);
}

/** Back on and dialling `to` again (whether it stays linked is the caller's to check: a device that hears its leave goes). */
async function back(dev: Dev, to: Dev): Promise<void> {
  dev.off = false;
  dev.repo.patch(to.identity.deviceId, { status: 'offline', revokedAt: undefined, addresses: [to.address] });
  dev.mesh.linked(to.identity.deviceId, 'joiner');
  await settle(30);
}

/** A leave `signer` signs by hand (the forged and edge cases). */
function signed(signer: Dev, body: Omit<Leave, 'sig' | 'by'>): Leave {
  const full = { ...body, by: signer.company.selfKey };
  return { ...full, sig: b64url(signer.identity.sign(Buffer.from(leaveText(full), 'utf8'))) };
}

const refOf = (dev: Dev): string => dev.numbers.user(dev.numbers.self()!.user)!.ref;

test('the owner leaves on all their devices: a live PC of theirs goes at once, one that was off at its next link-up; the member keeps the company', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await join(world, a, b, a.company.ids().myId!);
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await join(world, a, c, a.company.ids().companyId!, 'Cid');
  const d = await world.add('Delta', 'http://10.0.0.4:47812', { setUp: false });
  await join(world, a, d, a.company.ids().myId!);
  await settle(20);
  assert.ok(b.mesh.online(c.identity.deviceId) && b.mesh.online(a.identity.deviceId), 'Beta is linked with Alpha and Charlie');
  const [la, lb, lc, ld] = [a, b, c, d].map((dev) => leavingOn(dev, 'app', world));
  off(d);

  await lb.leaving.leaveAll();
  await settle(40);
  assert.deepEqual(lb.later, [d], 'only Delta, which is off, is told later: Alpha and Charlie have it');
  assert.deepEqual(la.later, [d], 'Alpha heard who has it already and looks for nobody else');
  assert.equal(c.company.leaves.list().length, 1, 'Charlie (another person) keeps the leave');
  assert.equal(lb.removed, 1, 'Beta, where it was asked, goes');
  assert.equal(la.removed, 1, 'Alpha, live, goes at once');
  assert.equal(lc.removed, 0, 'the member keeps the company');
  assert.deepEqual(lc.revoked, [], 'nobody leaves the owner out');
  assert.equal(ld.removed, 0, 'Delta is off');

  await back(d, c); // Delta hears it from Charlie, the stayer
  await settle(20);
  assert.equal(ld.removed, 1, 'Delta goes at its next link-up');
  assert.ok(!c.mesh.online(d.identity.deviceId), 'its goodbye dropped it on Charlie');
  assert.equal(lc.removed, 0);
});

/** Alpha and Delta are the owner's, Charlie is a member's; Beta is the owner's too and off – what the others say of it since is a test's to say. */
async function withBetaOff(): Promise<{ world: World; a: Dev; b: Dev; c: Dev; d: Dev; runs: Run[] }> {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await join(world, a, b, a.company.ids().myId!);
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await join(world, a, c, a.company.ids().companyId!, 'Cid');
  const d = await world.add('Delta', 'http://10.0.0.4:47812', { setUp: false });
  await join(world, a, d, a.company.ids().myId!);
  await settle(20);
  // Delta keeps the company after its leave ('fails'), so it can still say whose Beta is
  const runs = [leavingOn(a, 'app', world), leavingOn(b, 'app', world), leavingOn(c, 'app', world), leavingOn(d, 'fails', world)];
  off(b);
  return { world, a, b, c, d, runs };
}

test('a PC given to another person while it was off keeps the company when its old owner left: a CEO\'s PC says first whose it is', async () => {
  const { a, b, c, d, runs: [la, lb, lc, ld] } = await withBetaOff();
  const cid = a.numbers.userOf(refOf(c))!.n;
  for (const dev of [a, c, d]) (dev.numbers as FakeNumbers).give(b.company.selfKey, cid);
  await la.leaving.leaveAll();
  await settle(40);
  const [leave] = d.company.leaves.list();
  assert.deepEqual([la.removed, ld.removed, lc.removed, leave.keys.includes(b.company.selfKey)], [1, 1, 0, false], 'the leave does not list Beta, which is Cid\'s by now');
  assert.equal(names(b.numbers, leave, b.company.selfKey), true, 'Beta\'s own list, from before, still says the owner\'s');

  await back(b, c);
  await settle(20);
  assert.deepEqual([lb.asked, lb.removed], [[], 0], 'Charlie passes the leave on; a member\'s PC says nothing about whose a PC is');
  assert.deepEqual(b.company.leaves.open(), [leave], 'it is kept, and waits');
  lb.leaving.resume();
  await settle();
  assert.deepEqual([lb.asked, lb.removed], [[], 0], 'also at the next start');

  lb.lists = () => { (b.numbers as FakeNumbers).give(b.company.selfKey, cid); };
  await back(b, d);
  await settle(20);
  assert.deepEqual([lb.asked[0], lb.removed], ['Delta', 0], 'Delta, a CEO\'s, says that it is Cid\'s: the company stays');
  assert.ok(b.mesh.online(c.identity.deviceId), 'and so do its links');
  const asked = lb.asked.length;
  await b.company.takeLeave(leave, d.company.selfKey);
  lb.leaving.resume();
  await settle();
  assert.deepEqual([lb.asked.length, lb.removed], [asked, 0], 'answered once');
});

test('a PC of the leaver\'s that the leave does not list goes once a CEO\'s PC confirmed it, not while none could', async () => {
  const { a, b, d, runs: [, lb, , ld] } = await withBetaOff();
  const leave = signed(a, { user: refOf(a), keys: [a.company.selfKey, d.company.selfKey], at: a.clock.now() }); // Alpha had not heard of Beta
  assert.equal(await d.company.takeLeave(leave, a.company.selfKey), true);
  await settle(20);
  assert.equal(ld.removed, 1);

  lb.lists = () => { throw new Error('the link ended'); };
  await back(b, d);
  await settle(20);
  assert.ok(lb.asked.length > 0);
  assert.deepEqual([lb.removed, b.company.leaves.open()], [0, [leave]], 'nothing was learned: it waits');

  lb.lists = () => false; // by its own list Delta is no CEO's any more; Beta's list is from before
  const before = lb.asked.length;
  lb.leaving.resume();
  await settle();
  assert.deepEqual([lb.asked.length, lb.removed, b.company.leaves.open()], [before + 1, 0, [leave]], 'its word on whose a PC is does not count: it waits');

  let tell = (): void => undefined;
  lb.lists = () => new Promise<void>((resolve) => { tell = resolve; });
  let answered = false;
  const offer = b.company.takeLeave(leave, d.company.selfKey).then(() => { answered = true; });
  await settle();
  assert.deepEqual([answered, lb.removed], [false, 0], 'Delta, about to go, has its answer only after it was asked');
  tell();
  await offer;
  await settle(20);
  assert.deepEqual([answered, lb.removed], [true, 1], 'it is the owner\'s still: it goes');

  b.off = false; // put back from the recycle bin
  const restored = leavingOn(b, 'app');
  await b.company.takeLeave(leave, d.company.selfKey);
  await settle();
  assert.deepEqual([restored.asked, restored.removed], [[], 0], 'that leave is over here');
});

test('a member leaves: a CEO\'s PC keeps the leave and ends their access, the owner\'s other PC stays', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await join(world, a, b, a.company.ids().myId!);
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await join(world, a, c, a.company.ids().companyId!, 'Cid');
  await settle(20);
  const [la, lb, lc] = [a, b, c].map((dev) => leavingOn(dev));
  const cid = refOf(c);
  assert.notEqual(cid, refOf(a));

  await lc.leaving.leaveAll();
  await settle(40);
  assert.equal(lc.removed, 1, 'the member\'s PC goes');
  assert.equal(la.removed + lb.removed, 0, 'the owner\'s PCs stay');
  assert.ok(la.revoked.includes(cid) && lb.revoked.includes(cid), 'their access ends on the CEO\'s PCs');
  assert.equal(a.company.leaves.list()[0]?.user, cid);
});

test('it holds with nobody online: this PC goes at once and whoever is off is told later; an older PC too; a plain goodbye deletes nothing', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await join(world, a, b, a.company.ids().myId!);
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await join(world, a, c, a.company.ids().companyId!, 'Cid');
  await settle(20);
  const [la, lb, lc] = [a, b, c].map((dev) => leavingOn(dev, 'app', world));

  await b.mesh.bye(LEFT); // "Delete from this device": its links drop it, nobody else goes
  await settle(20);
  assert.equal(la.removed + lc.removed, 0, 'a goodbye alone deletes nothing');
  assert.ok(!a.mesh.online(b.identity.deviceId), 'Alpha dropped Beta');
  await back(b, a);
  a.repo.patch(b.identity.deviceId, { status: 'offline', revokedAt: undefined });
  await back(b, a);
  assert.ok(a.mesh.online(b.identity.deviceId), 'Beta is linked again');

  b.mesh.register(LEAVE_METHOD, async () => ({ ok: true }), ['ceo', 'employee', 'employer']); // an older PC: answers, keeps nothing
  b.mesh.register('company.state', async () => ({ ok: true }), ['ceo', 'employee', 'employer']);
  off(c);
  await la.leaving.leaveAll();
  assert.equal(la.removed, 1, 'Alpha, where it was asked, goes at once');
  assert.equal(lb.removed, 0);
  assert.deepEqual(la.later.map((dev) => dev.name).sort(), ['Beta', 'Charlie'], 'Beta, and one PC of the other people of the company, are told later');
});

test('once: a kept leave goes on after a crash or a removal that failed, but a company put back afterwards stays and sends it to nobody', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await join(world, a, b, a.company.ids().myId!);
  await settle(20);
  const phone = await world.add('Phone', 'http://10.0.0.9:47812', { setUp: false }); // only for a key
  a.repo.upsert({ id: 'dev_phone', name: 'Pixel', kind: 'phone', role: 'client', fingerprint: 'fp', publicKey: phone.company.selfKey, addresses: [], caps: {}, status: 'online', self: false, pairedAt: a.clock.now() - 1_000 });
  off(b);

  const fails = leavingOn(a, 'fails', world);
  await assert.rejects(fails.leaving.leaveAll(), /could not remove it yet; it does so at the next start/);
  const [leave] = a.company.leaves.list();
  assert.ok(leave.keys.includes(phone.company.selfKey), 'the leave lists the owner\'s phone');
  assert.deepEqual(fails.told, ['dev_phone'], 'the live phone hears it');
  assert.deepEqual(fails.later, [b], 'the phone that answered is not looked for');

  const next = leavingOn(a, 'app', world);
  await settle();
  assert.equal(next.removed, 1, 'the next start finishes it');

  a.off = false; // put back from the recycle bin: the person wants it here
  const restored = leavingOn(a, 'app', world);
  await settle();
  assert.equal(restored.removed, 0, 'it does not go again');
  assert.equal(restored.withdrawn, 1, 'and this PC tells nobody about that leave any more');
  assert.deepEqual(a.company.leaves.open(), [], 'nor does it pass it on');
  assert.equal(await a.company.takeCarried(leave), true, 'heard again from a device that still carries it,');
  await settle();
  assert.equal(restored.removed, 0, 'it changes nothing');

  await restored.leaving.leaveAll(); // a new wish later is a new leave
  assert.equal(restored.removed, 1);
});

test('a headless device keeps the data and the person hears it once', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const first = leavingOn(a, 'headless');
  await first.leaving.leaveAll();
  const again = leavingOn(a, 'headless');
  await settle();
  assert.deepEqual([first.removed, again.removed], [1, 0], 'once told, a later start does not go again');
  assert.deepEqual([...first.notes, ...again.notes], ['You left the company']);
  const later = leavingOn(a); // run by the app since: still nothing goes by itself
  await settle();
  assert.equal(later.removed, 0, 'never removed without the person');
});

test('a phone\'s wish from when no PC answered: the devices of that time go, one added since stays; a phone\'s wrong clock changes nothing', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await join(world, a, b, a.company.ids().myId!);
  await settle(20);
  const phone = await world.add('Phone', 'http://10.0.0.9:47812', { setUp: false });
  const pairedAt = a.clock.now();
  a.repo.upsert({ id: 'dev_phone', name: 'Pixel', kind: 'phone', role: 'client', fingerprint: 'fp', publicKey: phone.company.selfKey, addresses: [], caps: {}, status: 'online', self: false, pairedAt });
  const asked = pairedAt + 1_000;
  for (const dev of [a, b]) { // Beta joined after the person asked, and both lists say so
    dev.repo.patch(b.identity.deviceId, { pairedAt: asked + 60_000 });
    (dev.numbers as FakeNumbers).forget(b.company.selfKey);
  }
  a.clock.advance(21 * 24 * 60 * 60_000);
  const [la, lb] = [a, b].map((dev) => leavingOn(dev, 'app', world));
  const order: string[] = [];

  await la.leaving.forPhone(phone.company.selfKey, () => order.push(`answered, removed ${la.removed}`), asked);
  await settle(40);
  assert.deepEqual(order, ['answered, removed 0'], 'the phone hears it before this PC goes');
  assert.equal(la.removed, 1, 'Alpha, there when the person asked, goes');
  assert.equal(lb.removed, 0, 'Beta was added on purpose since');
  assert.deepEqual(la.told, [], 'the phone that asked has its answer');
  const [leave] = a.company.leaves.list();
  assert.equal(leave.at, asked);
  assert.ok(!leave.keys.includes(b.company.selfKey));

  // a clock that is years behind or ahead: never before the phone's own row, never in the future
  const world2 = new World();
  const c = await world2.add('Charlie', 'http://10.0.0.3:47812');
  await settle();
  for (const at of [5, c.clock.now() + 10 * 365 * 24 * 60 * 60_000]) {
    c.repo.upsert({ id: 'dev_phone', name: 'Pixel', kind: 'phone', role: 'client', fingerprint: 'fp', publicKey: phone.company.selfKey, addresses: [], caps: {}, status: 'online', self: false, pairedAt: c.clock.now() });
    const run = leavingOn(c, 'fails', world2);
    await run.leaving.forPhone(phone.company.selfKey, () => undefined, at).catch(() => undefined);
    assert.equal(run.removed, 1, 'it holds');
    assert.ok(c.company.leaves.list()[0].at <= c.clock.now() && c.company.leaves.list()[0].at > 5);
  }
});

test('a PC inside a phone takes no phone\'s wish: it would be deleted with whom it still has to tell', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Phone PC', 'http://10.0.0.2:47812', { setUp: false });
  await join(world, a, b, a.company.ids().myId!);
  const phone = await world.add('Pixel', 'http://10.0.0.3:47812', { setUp: false });
  for (const dev of [a, b]) dev.repo.upsert({ id: 'dev_phone', name: 'Pixel', kind: 'phone', role: 'client', fingerprint: 'fp', publicKey: phone.company.selfKey, addresses: [], caps: {}, status: 'online', self: false, pairedAt: dev.clock.now() });
  await settle(20);
  const [la, lb] = [leavingOn(a, 'app', world), leavingOn(b, 'phone', world)];

  const answers: string[] = [];
  await assert.rejects(lb.leaving.forPhone(phone.company.selfKey, () => answers.push('phone PC')), /Another PC has to take this/);
  assert.deepEqual([answers, b.company.leaves.list(), lb.removed, lb.later], [[], [], 0, []], 'nothing is kept and nothing went: the phone keeps its wish');

  off(b); // the phone app deleted it with the company
  await la.leaving.forPhone(phone.company.selfKey, () => answers.push('Alpha'));
  assert.deepEqual([answers, la.removed], [['Alpha'], 1], 'the next PC takes it');
  assert.deepEqual(la.later, [b], 'and goes on telling whoever is off');
});

test('false leaves are never taken: another person\'s, a tampered one, an outsider\'s, a removed signer\'s, the owner left out by a CEO', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await join(world, a, b, a.company.ids().myId!);
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await join(world, a, c, a.company.ids().companyId!, 'Cid');
  await settle(20);
  const la = leavingOn(a);
  const owner = refOf(a);
  const at = a.clock.now();
  const keys = [a.company.selfKey, b.company.selfKey];

  // a member's device leaves the owner out
  const byMember = signed(c, { user: owner, keys, at });
  assert.equal(trusted(a.numbers, byMember), false);
  assert.equal(await a.company.takeLeave(byMember, c.company.selfKey), false);
  // the owner's own leave, edited on the way (another key added)
  const real = signed(b, { user: owner, keys: [b.company.selfKey], at });
  assert.equal(await a.company.takeLeave({ ...real, keys }, b.company.selfKey), false, 'a tampered leave fails its signature');
  // a sound leave from a device not in my list
  assert.equal(await a.company.takeLeave(real, 'AAAA'), false, 'only a device of my list is heard');
  // the owner left out by a CEO's device: a second CEO, never taken
  (a.numbers as FakeNumbers).addUser('per_ceo2', 'Second CEO', 'ceo');
  assert.equal(trusted(a.numbers, signed(a, { user: 'per_ceo2', keys: [], at })), false, 'a CEO is never left out by another');
  // a signer removed well before its leave
  a.company.remove(b.company.selfKey);
  await settle(20);
  const removedAt = a.repo.list({ includeRevoked: true }).find((row) => row.publicKey === b.company.selfKey)!.revokedAt!;
  assert.equal(trusted(a.numbers, signed(b, { user: owner, keys, at: removedAt + 10 * 60_000 })), false, 'a removed device leaves nobody out');
  await settle(20);
  assert.equal(la.removed, 0, 'Alpha never went');
  assert.deepEqual(a.company.leaves.list(), []);
});

test('a leave names the devices it lists and the person\'s devices added before it, never one added later or another person\'s', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await join(world, a, b, a.company.ids().myId!);
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await join(world, a, c, a.company.ids().companyId!, 'Cid');
  await settle(20);
  const owner = refOf(a);
  const added = a.numbers.deviceByKey(b.company.selfKey)!.addedAt;
  const leave = (at: number) => signed(a, { user: owner, keys: [a.company.selfKey], at });
  assert.equal(names(a.numbers, leave(added), b.company.selfKey), true, 'added before the leave');
  assert.equal(names(a.numbers, leave(added - 1), b.company.selfKey), false, 'let in again after the leave');
  assert.equal(names(a.numbers, leave(added), a.company.selfKey), true, 'listed');
  assert.equal(names(a.numbers, leave(Date.now() + 60_000), c.company.selfKey), false, 'another person\'s device');
  assert.equal(names(a.numbers, leave(added), undefined), false, 'a device without a key');
  const listsCharlie = signed(a, { user: owner, keys: [a.company.selfKey, c.company.selfKey], at: added });
  assert.equal(names(a.numbers, listsCharlie, c.company.selfKey), false, 'another person\'s device, even where the leave lists its key');
  assert.equal(c.company.leaves.naming(c.numbers, c.company.selfKey), undefined, 'and nothing Charlie keeps names Charlie');
});

test('a device that is held here is in its person\'s leave and hears of it; one of somebody else\'s is not asked to pass it on', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await join(world, a, b, a.company.ids().myId!);
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await join(world, a, c, a.company.ids().companyId!, 'Cid');
  await settle(20);
  const la = leavingOn(a, 'app', world);
  off(b);
  off(c);
  await settle();
  const { user } = a.numbers.self()!;
  const [beta, charlie, phone] = [b.company.selfKey, c.company.selfKey, 'key_pixel'];
  a.numbers.put({ list: 'devices', entry: { n: 9, user, kind: 'phone', name: 'Pixel', ref: 'dev_pixel', key: phone, commOnly: false, addedAt: a.clock.now() } });
  setHolds(a.numbers, new Map([[beta, {}], [charlie, {}], [phone, { ref: 'dev_pixel' }]]));
  for (const key of [beta, charlie, phone]) assert.equal(a.numbers.held!(a.numbers.deviceByKey(key)!), true);
  assert.deepEqual(a.company.leaves.make(a.numbers, user).keys, [a.company.selfKey, beta, phone]);
  await la.leaving.leaveAll();
  assert.deepEqual([la.removed, la.parcel], [1, [[beta, 'pc'], [phone, 'phone']]], 'a phone is told as one: it finds its parcel only so');
});

test('a person who left keeps their access while a device of theirs added since is in the list, held here or not', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await join(world, a, c, a.company.ids().companyId!, 'Cid');
  await settle(20);
  const la = leavingOn(a);
  const cid = a.numbers.deviceByKey(c.company.selfKey)!;
  const leave = signed(c, { user: a.numbers.user(cid.user)!.ref, keys: [c.company.selfKey], at: cid.addedAt });
  const phone = { n: 9, user: cid.user, kind: 'phone' as const, name: 'Pixel', ref: 'dev_pixel', key: 'key_pixel', commOnly: false, addedAt: cid.addedAt + 1 };
  a.numbers.put({ list: 'devices', entry: phone });
  setHolds(a.numbers, new Map([[phone.key, { ref: phone.ref }]]));
  assert.ok(!a.numbers.devices().some((device) => device.key === phone.key), 'held');
  la.leaving.passOnFor(leave);
  assert.deepEqual(la.revoked, []);
  a.numbers.put({ list: 'devices', entry: { ...phone, removedAt: phone.addedAt + 1 } });
  la.leaving.passOnFor(leave);
  assert.deepEqual(la.revoked, [leave.user]);
});
