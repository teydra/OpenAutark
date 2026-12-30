// 23.12.2026 (2.1.181): "Delete from this device" – the signed goodbye of one device (runtime/company/gone.ts) on real
// companies (rig.ts) and the real meeting server (stage.ts). One test per case: told to a PC that is online, which passes it
// on; nobody online, so the first PC that comes back hears it; what is not signed by that device, not about it, changed or
// older than its new entry removes nothing; a device somebody took out stays "taken out", whatever it says later; the person
// stays in the company after their last device; the company put back from the recycle bin; a phone's own goodbye; one that is
// known from the list only; two PCs that cannot end the row tell each other once, not without end; nor do two whose lists of
// goodbyes are full and not the same. In a full list one that still has to end its row stays, and one dated far ahead holds no place.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goneText, type Gone } from '../../../src/shared/company/index.ts';
import { Gones, MAX_GONE } from '../../../src/runtime/company/gone.ts';
import { STATE_METHOD } from '../../../src/runtime/company/index.ts';
import { fingerprintOf } from '../../../src/runtime/devices/keys.ts';
import type { Numbers } from '../../../src/runtime/numbers/types.ts';
import { settle, type Dev } from './rig.ts';
import { Stage, off, parcels, targets, until } from './stage.ts';

const DAY = 24 * 60 * 60_000;
const live = (on: Dev, of: Dev): boolean => on.numbers.devices().some((device) => device.key === of.company.selfKey);
/** The entry of a device on a list, with the reference its goodbye names. */
const rowOf = (on: Dev, of: Dev) => {
  const row = on.numbers.deviceByKey(of.company.selfKey);
  assert.ok(row?.ref, 'the device has an entry with a reference');
  return { ...row, ref: row.ref };
};
const people = (dev: Dev): number => dev.numbers.users().filter((user) => user.kind === 'human' && user.status !== 'removed').length;
const signed = (by: Dev, body: Omit<Gone, 'sig'>): Gone => ({ ...body, sig: Buffer.from(by.identity.sign(Buffer.from(goneText(body), 'utf8'))).toString('base64url') });

/** The three PCs of one person, linked. */
async function three(stage: Stage): Promise<[Dev, Dev, Dev]> {
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  const c = await stage.add('Gamma', 'http://10.0.0.3:47812', a);
  await settle(30);
  return [a, b, c];
}

test('a PC that goes tells one that is online: it leaves the list there, and on a PC that was off, as one that went by itself', async (t) => {
  const stage = await Stage.open(t, true);
  const [a, b, c] = await three(stage);
  assert.ok(live(a, c) && live(b, c), 'all three know each other');
  off(b, a, c);
  for (const dev of [a, b, c]) dev.clock.advance(DAY);
  const pc = stage.pc(c);

  await pc.leaving.alone();
  c.off = true;
  await until('it is off Alpha\'s list', () => !live(a, c));
  await settle(60);
  assert.deepEqual(parcels(pc), [], 'nothing left to tell from there');
  assert.ok(a.company.wentItself(rowOf(a, c)));

  assert.equal(live(b, c), true, 'Beta was off');
  b.off = false;
  await b.mesh.connect(a.identity.deviceId).catch(() => undefined);
  await a.company.linkUp(b.identity.deviceId);
  await settle(20);
  assert.equal(live(b, c), false, 'Alpha passed it on');
  assert.ok(b.company.wentItself(rowOf(b, c)), 'Beta knows that it went by itself');
  assert.equal(people(a), 1);
});

test('nobody online: the company goes at once, and the first PC that comes back takes the device off its list; the person stays', async (t) => {
  const stage = await Stage.open(t, true);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const c = await stage.add('Gamma', 'http://10.0.0.3:47812', a, a.company.ids().companyId!, 'Mia');
  const [pa, pc] = [stage.pc(a), stage.pc(c)];
  const [mia] = a.numbers.users().filter((user) => user.kind === 'human' && user.n !== a.numbers.self()!.user);
  assert.equal(rowOf(a, c).user, mia.n, 'Gamma is Mia\'s only device');
  off(a, c);

  await pc.leaving.alone();
  c.off = true;
  assert.deepEqual(targets(pc), [a.company.selfKey]);
  const [parcel] = parcels(pc);
  assert.doesNotMatch(JSON.stringify(parcel), /\bTeydra\b|\bMia\b/, 'no name in it');
  assert.equal(live(a, c), true);

  a.clock.advance(30 * DAY); c.clock.advance(30 * DAY);
  stage.courier(pc);
  pa.online();
  await until('Alpha takes it off the list', () => !live(a, c));
  await until('the record is done', () => !parcels(pc).length);
  assert.ok(a.company.wentItself(rowOf(a, c)));
  assert.equal(a.numbers.user(mia.n)!.status, 'active', 'Mia stays in the company');
});

test('what is forged, foreign, changed or about another device removes nothing', async (t) => {
  const stage = await Stage.open(t, true);
  const [a, b, c] = await three(stage);
  const [refB, refC] = [rowOf(a, b).ref, rowOf(a, c).ref];
  const at = a.clock.now();
  const good = signed(c, { ref: refC, key: c.company.selfKey, at });
  const wrong: Array<[string, unknown]> = [
    ['signed by another device of the company', { ...good, sig: signed(b, { ref: refC, key: c.company.selfKey, at }).sig }],
    ['another device\'s row with the own key', signed(b, { ref: refC, key: b.company.selfKey, at })],
    ['a later moment under the same signature', { ...good, at: at + 1 }],
    ['another row under the same signature', { ...good, ref: refB }],
    ['no row of this company', signed(c, { ref: 'dev_other0000000001', key: c.company.selfKey, at })],
    ['no signature', { ...good, sig: '' }],
    ['nothing', null],
  ];
  for (const [what, value] of wrong) {
    assert.equal(await a.company.takeGone([value], b.company.selfKey), 0, what);
    assert.equal(await a.company.takeCarried(value), false, `${what}, carried`);
    assert.ok(live(a, b) && live(a, c), what);
  }
  assert.equal(await c.company.takeGone([good], a.company.selfKey), 0, 'never this device itself');
  assert.equal(await a.company.takeGone([good], b.company.selfKey), 1, 'the real one does');
  assert.equal(live(a, c), false);
  assert.equal(live(a, b), true);
});

test('added again: the old goodbye, however late and often it comes, never meets the new entry', async (t) => {
  const stage = await Stage.open(t, true);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const old = await stage.add('Gamma', 'http://10.0.0.3:47812', a);
  const late = signed(old, { ref: rowOf(a, old).ref, key: old.company.selfKey, at: a.clock.now() + DAY });
  old.off = true;
  a.clock.advance(2 * DAY);
  const again = await stage.add('Gamma', 'http://10.0.0.4:47812', a); // the same PC joins again before anybody heard its goodbye
  assert.notEqual(again.company.selfKey, old.company.selfKey);
  for (let i = 0; i < 3; i++) assert.equal(await a.company.takeCarried(late), true, 'heard: nobody needs to bring it again');
  assert.equal(live(a, again), true, 'the fresh entry stays');
  assert.equal(live(a, old), false, 'only the old one went');
});

test('taken out by somebody: what the device says afterwards does not make it one that went by itself', async (t) => {
  const stage = await Stage.open(t, true);
  const [a, b, c] = await three(stage);
  const ref = rowOf(a, c).ref;
  a.company.remove(c.company.selfKey);
  await settle(20);
  assert.equal(live(a, c), false);
  a.clock.advance(1_000);
  const gone = signed(c, { ref, key: c.company.selfKey, at: a.clock.now() });
  assert.equal(await a.company.takeCarried(gone), true, 'off the list already: nobody needs to bring it again');
  const before = signed(c, { ref, key: c.company.selfKey, at: rowOf(a, c).removedAt! });
  await a.company.takeCarried(before);
  await a.company.takeGone([before], c.company.selfKey);
  await a.company.takeGone([before], b.company.selfKey);
  assert.equal(a.company.wentItself(rowOf(a, c)), false);
});

test('taken out by a PC that signs no removal, as a member\'s does: the row says when, and nothing the device says later changes how it went', async (t) => {
  const stage = await Stage.open(t, true);
  const [a, b, c] = await three(stage);
  a.mesh.revoke(a.repo.list().find((record) => record.publicKey === c.company.selfKey)!.id);
  const { ref, key, removedAt } = rowOf(a, c);
  assert.ok(removedAt !== undefined, 'off the list');
  assert.deepEqual(a.company.state.removals(), [], 'and no signed removal says so: only the row does');
  a.clock.advance(1_000);
  const late = signed(c, { ref, key, at: a.clock.now() });
  assert.equal(await a.company.takeCarried(late), true, 'heard, so nobody brings it again');
  await a.company.takeGone([late], c.company.selfKey);
  await a.company.takeGone([late], b.company.selfKey);
  assert.equal(a.company.wentItself(rowOf(a, c)), false, 'whoever brings it');
});

test('it said goodbye to one PC while somebody took it out on another: once both know, the signed removal counts', async (t) => {
  const stage = await Stage.open(t, true);
  const [a, b, c] = await three(stage);
  const { ref, key } = rowOf(a, c);
  off(b, a, c);
  for (const dev of [a, b, c]) dev.clock.advance(1_000);
  assert.equal(await a.company.takeGone([signed(c, { ref, key, at: a.clock.now() })], key), 1);
  assert.ok(a.company.wentItself(rowOf(a, c)), 'all that Alpha knows so far');
  c.off = true;
  b.company.remove(key);
  b.off = false;
  await b.mesh.connect(a.identity.deviceId).catch(() => undefined);
  await Promise.all([a.company.linkUp(b.identity.deviceId), b.company.linkUp(a.identity.deviceId)]);
  await settle(20);
  for (const dev of [a, b]) {
    assert.ok(dev.company.state.removals().some((removal) => removal.key === key), `${dev.name} has the removal`);
    assert.equal(dev.company.wentItself(rowOf(dev, c)), false, dev.name);
  }
});

test('the company comes back out of the recycle bin before anybody was told: its goodbye is taken back', async (t) => {
  const stage = await Stage.open(t, true);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const c = await stage.add('Gamma', 'http://10.0.0.3:47812', a);
  const pc = stage.pc(c);
  off(a, c);
  const back = await pc.leaving.alone();
  assert.equal(parcels(pc).length, 1);
  back();
  assert.equal(parcels(pc).length, 0, 'the removal failed: the company stays');
  await pc.leaving.alone();
  assert.equal(parcels(pc).length, 1);
  stage.pc(c); // it runs again
  assert.equal(parcels(pc).length, 0);
});

test('a phone says its own goodbye: its row goes once the answer is out; a changed one is not taken', async (t) => {
  const stage = await Stage.open(t, true);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const phone = await stage.world.add('Phone', 'http://10.0.0.8:47812', { setUp: false }); // for its key
  const key = phone.company.selfKey;
  a.repo.upsert({ id: 'dev_phone0000000001', name: 'Phone', kind: 'phone', role: 'client', fingerprint: fingerprintOf(Buffer.from(key, 'base64url')), publicKey: key, addresses: [], caps: {}, status: 'offline', self: false, pairedAt: a.clock.now(), user: a.numbers.self()!.user });
  const gone = signed(phone, { ref: 'dev_phone0000000001', key, at: a.clock.now() });
  assert.equal(await a.company.takeGone([{ ...gone, at: gone.at + 1 }], key), 0);
  assert.equal(await a.company.takeGone([gone], key), 1);
  assert.equal(live(a, phone), true, 'the answer goes out first');
  await until('its row goes', () => !live(a, phone));
  assert.ok(a.company.wentItself(rowOf(a, phone)));
});

test('a phone this PC knows from the list only, as one that is paired with another PC: its goodbye takes it off here too', async (t) => {
  const stage = await Stage.open(t, true);
  const a = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const b = await stage.add('Beta', 'http://10.0.0.2:47812', a);
  const phone = await stage.world.add('Phone', 'http://10.0.0.8:47812', { setUp: false }); // for its key
  const [ref, key, at] = ['dev_phone0000000001', phone.company.selfKey, a.clock.now()];
  for (const dev of [a, b]) dev.numbers.put({ list: 'devices', entry: { n: 40, user: a.numbers.self()!.user, kind: 'phone', name: 'Phone', key, commOnly: false, addedAt: at, ref } });
  assert.ok(live(a, phone) && live(b, phone));
  assert.equal(await a.company.takeGone([signed(phone, { ref, key, at })], b.company.selfKey), 1);
  await until('both have it off the list', () => !live(a, phone) && !live(b, phone));
});

/** What a company does its work with, to stand something else in its place. */
interface Inside { removeHere(key: string, at: number): void; mesh: { call(id: string, method: string, params: unknown, timeoutMs?: number): Promise<unknown> } }
const inside = (dev: Dev): Inside => (dev.company as unknown as { deps: Inside }).deps;

test('the ended row came with the list before the goodbye itself: the goodbye still goes on to the links, once', async (t) => {
  const stage = await Stage.open(t, true);
  const [a, b, c] = await three(stage);
  const row = rowOf(b, c);
  off(c, a, b);
  const at = b.clock.now();
  b.numbers.put({ list: 'devices', entry: { ...row, removedAt: at } });
  assert.equal(live(b, c), false, 'Beta has the ended row, and no goodbye yet');
  let told = 0;
  const { mesh } = inside(b);
  const call = mesh.call.bind(mesh);
  mesh.call = (id, method, params, timeoutMs) => {
    if (method === STATE_METHOD && (params as { gone?: unknown }).gone) told += 1;
    return call(id, method, params, timeoutMs);
  };
  const gone = signed(c, { ref: row.ref, key: row.key!, at });
  await b.company.takeGone([gone], a.company.selfKey);
  await settle(20);
  assert.equal(told, 1, 'whoever is linked with Beta only hears it now, not at the next link-up');
  assert.ok(b.company.wentItself(rowOf(b, c)));
  await b.company.takeGone([gone], a.company.selfKey);
  await settle(10);
  assert.equal(told, 1, 'the same one again goes nowhere');
});

test('two PCs with as many goodbyes as a list holds, but not the same ones: once each heard the other, both keep the newest and nothing is new any more', async (t) => {
  const stage = await Stage.open(t, true);
  const [a, b, c] = await three(stage);
  const key = c.company.selfKey;
  // two of each time: which one stays must not hang on who came first
  const all = Array.from({ length: MAX_GONE + 1 }, (_, n) => signed(c, { ref: `dev_old${String(n).padStart(13, '0')}`, key, at: 1_000 + Math.floor(n / 2) }));
  const rows = new Map(all.map((gone) => [gone.ref, { ref: gone.ref, key, removedAt: gone.at }]));
  const numbers = { deviceByRef: (ref: string) => rows.get(ref) } as unknown as Numbers;
  const keeps = [a, b].map((dev) => new Gones({ db: dev.db, selfKey: dev.company.selfKey, sign: () => '', now: () => dev.clock.now(), removeHere: () => assert.fail('these rows ended long ago') }));
  for (const gone of all.slice(0, MAX_GONE)) assert.equal(await keeps[0]!.take(numbers, gone, 'pc'), 'ended');
  for (const gone of all.slice(1).reverse()) assert.equal(await keeps[1]!.take(numbers, gone, 'pc'), 'ended');
  let rounds = 0;
  for (let news = true; news; rounds++) {
    assert.ok(rounds < 4, 'they tell each other without end');
    news = false;
    const lists = keeps.map((keep) => keep.list()); // both sent before either heard the other
    for (const [i, keep] of keeps.entries()) for (const gone of lists[1 - i]!) if (await keep.take(numbers, gone, 'pc') === 'ended') news = true;
  }
  const newest = all.slice(1).reverse().map((gone) => gone.ref);
  for (const keep of keeps) assert.deepEqual(keep.list().map((gone) => gone.ref), newest);
});

/** The goodbyes of one PC with a full list: `fill` of them, each of a row that ended at that time; `more`: rows to add. */
function fullList(dev: Dev, by: Dev, now: number) {
  const key = by.company.selfKey;
  const rows = new Map<string, { ref: string; key: string; addedAt: number; removedAt?: number }>();
  const numbers = { deviceByRef: (ref: string) => rows.get(ref) } as unknown as Numbers;
  const gones = new Gones({ db: dev.db, selfKey: dev.company.selfKey, sign: () => '', now: () => now, removeHere: () => {} }); // its end waits, or fails
  const add = (name: string, at: number, removedAt?: number) => {
    const ref = `dev_${name.padStart(16, '0')}`;
    rows.set(ref, { ref, key, addedAt: 0, ...(removedAt === undefined ? {} : { removedAt }) });
    return signed(by, { ref, key, at });
  };
  const fill = async (count: number, from: number) => { for (let n = 0; n < count; n++) assert.equal(await gones.take(numbers, add(`full${from + n}`, from + n, from + n), 'pc'), 'ended'); };
  return { gones, numbers, rows, add, fill, has: (gone: Gone) => gones.list().some((one) => one.ref === gone.ref) };
}

test('a goodbye older than a full list is kept while its row is still here: the next start can end it, and it still says how the device went', async (t) => {
  const stage = await Stage.open(t, true);
  const [a, , c] = await three(stage);
  const { gones, numbers, rows, add, fill, has } = fullList(a, c, DAY);
  await fill(MAX_GONE, 10_000);
  const [old, older] = [add('late1', 2_000), add('late2', 1_000)];
  assert.equal(await gones.take(numbers, old, 'itself'), 'ended');
  assert.equal(await gones.take(numbers, older, 'itself'), 'ended');
  assert.ok(has(old) && has(older), 'neither takes the place of the other: both rows are still here');
  assert.equal(gones.list().length, MAX_GONE);
  assert.equal(await gones.take(numbers, older, 'pc'), 'known', 'and nothing about it is new the next time');
  assert.ok(gones.itself(rows.get(older.ref)!, []), 'it went by itself');
  for (const gone of [old, older]) rows.get(gone.ref)!.removedAt = gone.at;
  await fill(1, 20_000);
  assert.deepEqual([has(old), has(older)], [true, false], 'once its row ended it is one of the oldest again');
});

test('a goodbye dated far ahead holds no place in a full list for good', async (t) => {
  const stage = await Stage.open(t, true);
  const [a, , c] = await three(stage);
  const { gones, numbers, add, fill, has } = fullList(a, c, DAY);
  const ahead = add('ahead', 400 * DAY, 400 * DAY);
  assert.equal(await gones.take(numbers, ahead, 'pc'), 'ended');
  await fill(MAX_GONE - 1, 10_000);
  assert.ok(has(ahead), 'there was room');
  await fill(1, 20_000);
  assert.equal(has(ahead), false);
  assert.equal(gones.list().length, MAX_GONE);
});

for (const [how, removeHere] of [
  ['does nothing', () => {}],
  ['fails', () => { throw new Error('the database is locked'); }],
] as Array<[string, Inside['removeHere']]>) test(`two linked PCs where ending the row ${how}: each tells the other of the goodbye once, and the next start still ends it on both`, async (t) => {
  const stage = await Stage.open(t, true);
  const [a, b, c] = await three(stage);
  const { ref, key } = rowOf(a, c);
  off(c, a, b);
  const LIMIT = 20; // a message above it is refused: without end the exchange would never let this test go on
  const told = new Map([a, b].map((dev) => [dev, 0]));
  const real = new Map([a, b].map((dev) => [dev, inside(dev).removeHere]));
  for (const dev of [a, b]) {
    const { mesh } = inside(dev);
    const call = mesh.call.bind(mesh);
    mesh.call = (id, method, params, timeoutMs) => {
      if (method === STATE_METHOD && (params as { gone?: unknown }).gone) {
        told.set(dev, told.get(dev)! + 1);
        if (told.get(dev)! > LIMIT) return Promise.reject(new Error('told without end'));
      }
      return call(id, method, params, timeoutMs);
    };
    inside(dev).removeHere = removeHere;
  }
  const gone = signed(c, { ref, key, at: a.clock.now() });
  await a.company.takeGone([gone]);
  await settle(30);
  assert.deepEqual([told.get(a), told.get(b)], [1, 1], 'Alpha tells Beta, Beta tells its links once');
  await a.company.takeGone([gone], b.company.selfKey);
  await settle(10);
  assert.deepEqual([told.get(a), told.get(b)], [1, 1], 'the same goodbye again goes nowhere');
  assert.ok(live(a, c) && live(b, c), 'neither could end the row');

  for (const dev of [a, b]) inside(dev).removeHere = real.get(dev)!;
  await a.company.takeGone(a.company.gones.list()); // as at the start of the app
  await until('it is off both lists', () => !live(a, c) && !live(b, c));
  await settle(10);
  assert.deepEqual([told.get(a), told.get(b)], [2, 2], 'once more, now that the row went');
});
