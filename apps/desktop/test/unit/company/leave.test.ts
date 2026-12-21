// 21.12.2026 (owner: "nur auf diesem Gerät oder auf allen Geräten"): leaving a company on all my devices
// (runtime/company/leave.ts, leaving.ts). A live PC keeps the leave first; then the leaver's live PCs go at once, one that
// was off goes at its next link-up, a member's access ends on a CEO's PC – and nothing goes without an authenticated
// leave that names the device: not without a PC that keeps it, not for an older PC that does not, not for a plain goodbye,
// a forged or tampered leave, another person's leave, a device let in after it, or the owner left out by a CEO.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leaveText, type Leave } from '../../../src/shared/company/index.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { LEFT } from '../../../src/runtime/devices/away.ts';
import { LEAVE_METHOD, names, trusted } from '../../../src/runtime/company/index.ts';
import { Leaving } from '../../../src/runtime/company/leaving.ts';
import { silentLog } from '../devices/fakes.ts';
import type { FakeNumbers } from './fake-numbers.ts';
import { World, linkedIds, settle, type Dev } from './rig.ts';

interface Run { dev: Dev; leaving: Leaving; removed: number; told: string[]; revoked: string[]; notes: string[] }

/** The leave steps on a device, with the removal, the phones told and the access ended recorded (removed: the device is gone). */
function leavingOn(dev: Dev, only = false): Run {
  const run = { dev, removed: 0, told: [], revoked: [], notes: [] } as unknown as Run;
  run.leaving = new Leaving({
    company: dev.company, numbers: () => dev.numbers, db: dev.db, log: silentLog, name: () => 'Teydra',
    mesh: { online: (id) => dev.mesh.online(id), bye: (reason) => dev.mesh.bye(reason) },
    rows: () => dev.repo.list().filter((row) => !row.self).map((row) => ({ id: row.id, kind: row.kind, ...(row.publicKey ? { key: row.publicKey } : {}) })),
    tellPhones: (ids) => { run.told.push(...ids); },
    removeHere: async () => { run.removed++; if (only) return 'kept'; dev.off = true; return 'removed'; },
    revoke: (ref) => { run.revoked.push(ref); },
    notify: (note) => { run.notes.push(note.title); },
  });
  run.leaving.start(0);
  return run;
}

async function join(world: World, holder: Dev, dev: Dev, code: string, name?: string): Promise<void> {
  await world.ask(dev, code, name);
  const row = holder.remote.state().incoming.find((entry) => !entry.via) ?? holder.remote.state().incoming[0];
  await holder.remote.decide(row.id, true);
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
  const [la, lb, lc, ld] = [a, b, c, d].map((dev) => leavingOn(dev));
  off(d);

  await lb.leaving.commit(await lb.leaving.offerAll());
  await settle(40);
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

  await lc.leaving.commit(await lc.leaving.offerAll());
  await settle(40);
  assert.equal(lc.removed, 1, 'the member\'s PC goes');
  assert.equal(la.removed + lb.removed, 0, 'the owner\'s PCs stay');
  assert.ok(la.revoked.includes(cid) && lb.revoked.includes(cid), 'their access ends on the CEO\'s PCs');
  assert.equal(a.company.leaves.list()[0]?.user, cid);
});

test('nothing changes without a PC that keeps the leave: none online, an older PC that does not keep it, a plain goodbye', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await join(world, a, b, a.company.ids().myId!);
  await settle(20);
  const [la, lb] = [a, b].map((dev) => leavingOn(dev));

  off(b);
  await assert.rejects(la.leaving.offerAll(), /None of your other PCs in Teydra answered, so nothing changed/);
  assert.equal(la.removed, 0);
  assert.deepEqual(a.company.leaves.list(), [], 'no leave is kept where none was taken');

  await back(b, a);
  assert.ok(a.mesh.online(b.identity.deviceId), 'Beta is linked again');
  b.mesh.register(LEAVE_METHOD, async () => ({ ok: true }), ['ceo', 'employee', 'employer']); // an older PC: answers, keeps nothing
  await assert.rejects(la.leaving.offerAll(), /nothing changed/);
  assert.equal(la.removed + lb.removed, 0);
  assert.deepEqual(a.company.leaves.list(), []);

  await b.mesh.bye(LEFT); // today's "Delete from this device": its links drop it, nobody else goes
  await settle(20);
  assert.equal(la.removed, 0, 'a goodbye alone deletes nothing');
  assert.ok(!a.mesh.online(b.identity.deviceId), 'Alpha dropped Beta');
});

test('the company\'s last PC needs no confirm: its phones hear it and it goes; a kept leave is carried out at the next start', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const phone = await world.add('Phone', 'http://10.0.0.9:47812', { setUp: false }); // only for a key
  a.repo.upsert({ id: 'dev_phone', name: 'Pixel', kind: 'phone', role: 'client', fingerprint: 'fp', publicKey: phone.company.selfKey, addresses: [], caps: {}, status: 'online', self: false, pairedAt: a.clock.now() - 1_000 });
  const la = leavingOn(a);
  const leave = await la.leaving.offerAll();
  assert.ok(leave.keys.includes(phone.company.selfKey), 'the leave lists the owner\'s phone');
  await la.leaving.commit(leave);
  assert.equal(la.removed, 1);
  assert.deepEqual(la.told, ['dev_phone'], 'the live phone hears it');

  // the app ended before the removal: the kept leave goes at the next start
  const again = leavingOn(a);
  await settle();
  assert.equal(again.removed, 1, 'carried out at the next start');

  // the only company on a PC stays; the person hears it once, not at every start
  const only = leavingOn(a, true);
  await settle();
  const twice = leavingOn(a, true);
  await settle();
  assert.equal(only.removed, 1);
  assert.equal(twice.removed, 0, 'once told, a later start does not go again');
  assert.deepEqual([...only.notes, ...twice.notes], ['You left the company']);
  // another company added since: still nothing goes by itself – the person deletes it in the profile menu, as told
  const later = leavingOn(a);
  await settle();
  assert.equal(later.removed, 0, 'never removed without the person');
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
  assert.equal(c.company.leaves.namesKey(c.numbers, c.company.selfKey), false, 'and nothing Charlie keeps names Charlie');
});
