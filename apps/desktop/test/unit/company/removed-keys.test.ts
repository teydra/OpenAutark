// What the key of a device that was taken out can still say (company/leave.ts, state.ts, trust.ts, index.ts passedOn): nothing
// that takes effect after its removal. Beside each such case stands the honest one that has to go on working.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { leaveText, type Leave, type Removal, type SignedRow } from '../../../src/shared/company/index.ts';
import { SKEW_MS } from '../../../src/runtime/company/leave.ts';
import { liveDevice } from '../../../src/runtime/company/rules.ts';
import { admitByRow } from '../../../src/runtime/company/trust.ts';
import { LEFT } from '../../../src/runtime/devices/away.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { silentLog } from '../devices/fakes.ts';
import { World, settle, type Dev } from './rig.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const YEAR_2100 = Date.UTC(2100, 0, 1);

async function join(world: World, holder: Dev, dev: Dev, code: string, name?: string): Promise<void> {
  await world.ask(dev, code, name);
  const row = holder.remote.state().incoming.find((entry) => !entry.via) ?? holder.remote.state().incoming[0];
  await holder.remote.decide(row.id, true);
  for (let i = 0; i < 100 && dev.remote.state().outgoing?.status !== 'accepted'; i++) await settle(20); // a grant with many removals takes longer
  assert.equal(dev.remote.state().outgoing?.status, 'accepted', `${dev.name} joined`);
}

/** A company of one person: Alpha made it, the others joined there with My ID, one after the other. */
async function companyOf(...names: string[]): Promise<{ world: World; devs: Dev[] }> {
  const world = new World({ realNumbers: true });
  const devs: Dev[] = [];
  for (const [i, name] of ['Alpha', ...names].entries()) {
    const dev = await world.add(name, `http://10.0.0.${i + 1}:47812`, i ? { setUp: false } : {});
    await settle();
    if (i) await join(world, devs[0], dev, devs[0].company.ids().myId!);
    devs.push(dev);
  }
  await settle(20);
  // one list on all of them, as the sync makes it
  for (const dev of devs) for (const other of devs) if (dev !== other) dev.numbers.take({ users: other.numbers.users(), devices: other.numbers.devices() });
  for (const dev of devs) for (const other of devs) assert.ok(live(dev, other.company.selfKey), `${dev.name} lists ${other.name}`);
  return { world, devs };
}

const live = (on: Dev, key: string): boolean => liveDevice(on.numbers, key) !== undefined;
const later = (ms: number, ...devs: Dev[]): void => { for (const dev of devs) dev.clock.advance(ms); };
/** The signed word of `by` that the device with key `key` is out since `at`; nothing is applied or sent. */
const saysOut = (by: Dev, key: string, at: number): Removal => by.company.confirmed({ key, at, by: '', sig: '' });
const hears = (on: Dev, removal: Removal): Promise<boolean> => on.company.state.takeRemoval(on.numbers, removal);
/** What `from` tells `to` at a link-up about removals. */
const tells = (from: Dev, to: Dev) => to.company.state.receive(JSON.parse(JSON.stringify(from.company.state.message(undefined, (removal) => from.company.passedOn(removal)))), from.company.selfKey);
const newKey = (): string => generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x!;
const refOf = (dev: Dev): string => dev.numbers.user(dev.numbers.self()!.user)!.ref;

/** Whether `on` takes the device that shows `row` in its hello. */
function admits(on: Dev, row: SignedRow): Promise<boolean> {
  const deps = { db: on.db, numbers: on.numbers, log: silentLog, clock: on.clock }; // the clock: for when a row came, should admitByRow ask for it
  return admitByRow(deps, [row], row.device.key, row.device.ref, row.device.kind === 'phone' ? 'phone' : 'pc');
}

/** A device nobody listed yet, with the row about it that `by` signs for its own person. */
function brought(by: Dev, ref: string, options: { kind?: 'pc' | 'phone'; addedAt?: number } = {}): { key: string; show(on: Dev): Promise<boolean> } {
  const key = newKey();
  const kind = options.kind ?? 'pc';
  const me = by.numbers.user(by.numbers.self()!.user)!;
  const row: SignedRow = by.company.sign({
    device: { n: 40, user: me.n, kind, name: 'Fresh', key, ref, addedAt: options.addedAt ?? by.clock.now() },
    user: { n: me.n, kind: 'human', name: me.name, role: me.role === 'ceo' ? 'ceo' : 'member', ref: me.ref, addedAt: me.addedAt ?? 0 },
  });
  return { key, show: (on) => admits(on, row) };
}

function signedLeave(by: Dev, keys: string[], at: number): Leave {
  const body = { user: refOf(by), keys, at, by: by.company.selfKey };
  return { ...body, sig: b64url(by.identity.sign(Buffer.from(leaveText(body), 'utf8'))) };
}

// ------------------------------------------------------------------ 1 a leave signed by a device that was taken out

test('1 a leave signed by a device that was taken out is not taken, whatever time it carries', async () => {
  const { devs: [a, b, c] } = await companyOf('Beta', 'Gamma');
  later(HOUR, a, b, c);
  a.company.remove(b.company.selfKey);
  await settle(20);
  const removedAt = a.company.state.removals().find((one) => one.key === b.company.selfKey)!.at;
  assert.deepEqual([live(a, b.company.selfKey), live(c, b.company.selfKey)], [false, false], 'Beta is out on both');
  const keys = [a, c].map((dev) => dev.company.selfKey);
  const took: Record<string, boolean[]> = {};
  for (const [name, at] of [['a while before', removedAt - 30 * MINUTE], ['the same moment', removedAt], ['within the clock allowance', removedAt + SKEW_MS - 1]] as const) {
    const leave = signedLeave(b, keys, at);
    took[name] = [await a.company.takeCarried(leave), await c.company.takeLeave(leave, a.company.selfKey)]; // carried by nobody of the list; passed on by a listed PC
  }
  const told = [a, c].map((dev) => dev.company.leaves.mine(dev.numbers).length); // leaves that name this very PC: it lets the company go
  assert.deepEqual({ ...took, told }, { 'a while before': [false, false], 'the same moment': [false, false], 'within the clock allowance': [false, false], told: [0, 0] });
});

test('1 honest: a PC that said goodbye itself is still believed when its leave arrives after that', async () => {
  const { devs: [a, b, c] } = await companyOf('Beta', 'Gamma');
  later(HOUR, a, b, c);
  const leave = signedLeave(b, [a, b, c].map((dev) => dev.company.selfKey), b.clock.now());
  b.mesh.bye(LEFT);
  await settle(20);
  assert.equal(live(a, b.company.selfKey), false, 'its goodbye ended its row');
  assert.equal(a.company.state.removals().some((one) => one.key === b.company.selfKey), false, 'nobody took it out');
  assert.equal(await a.company.takeCarried(leave), true);
  assert.equal(a.company.leaves.mine(a.numbers).length, 1);
});

// ------------------------------------------------------------------ 2 what it brought in while a PC had not heard of its removal

test('2 a device brought in by one that was out already goes with it, once the late removal arrives', async () => {
  const { devs: [a, b, c] } = await companyOf('Beta', 'Gamma');
  later(HOUR, a, b, c);
  const word = saysOut(a, b.company.selfKey, a.clock.now()); // Alpha takes Beta out; Gamma does not hear it yet
  later(HOUR, a, b, c);
  const fresh = brought(b, 'dev_fresh0000001');
  await fresh.show(c); // refused or taken: Gamma cannot know yet
  assert.equal(await hears(c, word), true);
  assert.equal(live(c, b.company.selfKey), false, 'Beta is out on Gamma');
  assert.equal(live(c, fresh.key), false, 'and so is what it brought after that');
});

test('2 the time in such a row is its signer\'s own word: an early one changes nothing', async () => {
  const { devs: [a, b, c] } = await companyOf('Beta', 'Gamma');
  later(HOUR, a, b, c);
  const word = saysOut(a, b.company.selfKey, a.clock.now());
  later(HOUR, a, b, c);
  const fresh = brought(b, 'dev_fresh0000002', { addedAt: word.at - HOUR / 2 });
  await fresh.show(c);
  assert.equal(await hears(c, word), true);
  assert.equal(live(c, fresh.key), false, 'it came to Gamma after Beta was out');
});

test('2 honest: a device it brought in before its removal stays', async () => {
  const { devs: [a, b, c] } = await companyOf('Beta', 'Gamma');
  later(HOUR, a, b, c);
  const good = brought(b, 'dev_good00000001');
  assert.equal(await good.show(c), true);
  later(HOUR, a, b, c);
  assert.equal(await hears(c, saysOut(a, b.company.selfKey, a.clock.now())), true);
  assert.deepEqual([live(c, b.company.selfKey), live(c, good.key)], [false, true]);
});

// ------------------------------------------------------------------ 3 a removal it signed, passed on by a PC of the list

/** Alpha has Beta out; Gamma has not heard it and an hour later takes Beta's word, dated `ago` before that, that Delta is out. */
async function lateWord(ago = 0) {
  const { devs: [a, b, c, d] } = await companyOf('Beta', 'Gamma', 'Delta');
  later(HOUR, a, b, c, d);
  const betaOut = saysOut(a, b.company.selfKey, a.clock.now());
  assert.equal(await hears(a, betaOut), true);
  later(HOUR, a, b, c, d);
  const deltaOut = saysOut(b, d.company.selfKey, b.clock.now() - ago);
  assert.equal(await hears(a, deltaOut), false, 'Alpha does not believe Beta any more');
  await hears(c, deltaOut);
  assert.deepEqual([live(a, d.company.selfKey), live(a, b.company.selfKey)], [true, false]);
  return { a, c, delta: d.company.selfKey, beta: b.company.selfKey };
}

test('3 a PC that hears its removal does not pass on, under its own name, what the device said after it', async () => {
  const { a, c, delta, beta } = await lateWord();
  await tells(a, c);
  assert.equal(live(c, beta), false, 'Gamma knows it now');
  await tells(c, a);
  assert.equal(live(a, delta), true, 'Delta stays on Alpha');
});

test('3 the time in such a word is its signer\'s own: an early one changes nothing', async () => {
  const { a, c, delta, beta } = await lateWord(1.5 * HOUR); // dated half an hour before Beta was out, heard an hour after it
  await tells(a, c);
  assert.equal(live(c, beta), false, 'Gamma knows it now');
  await tells(c, a);
  assert.equal(live(a, delta), true, 'Delta stays on Alpha');
});

test('3 the same where that PC speaks first: who hears it can tell whose word it was', async () => {
  const { a, c, delta } = await lateWord();
  await tells(c, a);
  assert.equal(live(a, delta), true, 'Delta stays on Alpha');
});

test('3 honest: a removal it signed while it was a device of the company still reaches a PC that was off', async () => {
  const { devs: [a, b, c, d] } = await companyOf('Beta', 'Gamma', 'Delta');
  later(HOUR, a, b, c, d);
  assert.equal(await hears(c, saysOut(b, d.company.selfKey, b.clock.now())), true); // Alpha is off
  later(HOUR, a, b, c, d);
  assert.equal(await hears(c, saysOut(c, b.company.selfKey, c.clock.now())), true);
  await tells(c, a);
  assert.deepEqual([live(a, b.company.selfKey), live(a, d.company.selfKey)], [false, false]);
});

// ------------------------------------------------------------------ 4 an old signed row on a device that has just joined

test('4 the old row of a device that was taken out does not admit it on a PC that joined afterwards', async () => {
  const { world, devs: [a, b] } = await companyOf('Beta');
  const old = a.company.rowFor(b.company.selfKey)!;
  later(HOUR, a, b);
  a.company.remove(b.company.selfKey);
  await settle(20);
  const e = await world.add('Echo', 'http://10.0.0.9:47812', { setUp: false });
  later(HOUR, e);
  await join(world, a, e, a.company.ids().myId!);
  assert.equal(await admits(e, old), false);
  assert.equal(live(e, b.company.selfKey), false);
  new KvRepo(e.db).set('company', 'removals', [], 1);
  assert.equal(await admits(e, old), true, 'the row itself is sound: only the removal that came with the join keeps it out');
});

test('4 honest: a device nobody took out is admitted by its row on a PC that has just joined', async () => {
  const { world, devs: [a] } = await companyOf('Beta');
  const e = await world.add('Echo', 'http://10.0.0.9:47812', { setUp: false });
  await join(world, a, e, a.company.ids().myId!);
  const good = brought(a, 'dev_good00000002');
  assert.equal(await good.show(e), true);
  assert.equal(live(e, good.key), true);
});

// ------------------------------------------------------------------ 5 times that are not here yet, and more removals than are kept

test('5 removals of keys nobody knows do not push out the one of a real device', async () => {
  const { world, devs: [a, b, c] } = await companyOf('Beta', 'Gamma');
  const old = a.company.rowFor(c.company.selfKey)!;
  later(HOUR, a, b, c);
  a.company.remove(c.company.selfKey);
  await settle(20);
  later(HOUR, a, b);
  for (let i = 0; i < 256; i++) await hears(a, saysOut(b, newKey(), b.clock.now()));
  const kept = a.company.state.removals().some((one) => one.key === c.company.selfKey);
  const e = await world.add('Echo', 'http://10.0.0.9:47812', { setUp: false });
  later(2 * HOUR, e);
  await join(world, a, e, a.company.ids().myId!);
  const admitted = await admits(e, old);
  assert.deepEqual({ kept, admitted }, { kept: true, admitted: false }, 'Gamma\'s removal is still kept, and its old row admits it nowhere');
});

test('5 a removal dated far ahead is not kept with that time', async () => {
  const { devs: [a, b, c] } = await companyOf('Beta', 'Gamma');
  await hears(a, saysOut(b, c.company.selfKey, YEAR_2100));
  assert.deepEqual(a.company.state.removals().filter((one) => one.at > a.clock.now() + SKEW_MS).map((one) => new Date(one.at).getUTCFullYear()), []);
});

test('5 a phone whose row is dated far ahead can still be taken out today', async () => {
  const { devs: [a, b, c] } = await companyOf('Beta', 'Gamma');
  const phone = brought(b, 'dev_phone0000001', { kind: 'phone', addedAt: YEAR_2100 });
  await phone.show(c); // refused, or taken with a time that can be true
  later(HOUR, a, b, c);
  await hears(c, saysOut(a, phone.key, a.clock.now()));
  assert.equal(live(c, phone.key), false);
});

test('5 honest: a removal from a PC whose clock is a little ahead counts', async () => {
  const { devs: [a, b, c] } = await companyOf('Beta', 'Gamma');
  assert.equal(await hears(a, saysOut(b, c.company.selfKey, a.clock.now() + 2 * MINUTE)), true);
  assert.equal(live(a, c.company.selfKey), false);
});
