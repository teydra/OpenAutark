// "Add to this device" when a company or a PC gives no answer (CEO 25.12.2026: "the company is on two PCs and one is online, but the
// other not. And it's like only ask for one"; runtime/remote/company-offers.ts): what is on comes first, however slow it is, and only
// when every PC that has a company is off does the line send the person to them, by name. No answer lets nobody in, and a real no
// stays one. Two or three made-up PCs and a phone (account-rig.ts).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { storedPerson } from '../../../src/runtime/remote/company-keys.ts';
import { merged } from '../../../src/runtime/remote/company-offers.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { WorkforceError, type ErrorCode } from '../../../src/shared/errors.ts';
import { OWNER, Pc, Phone, SHOP, WINERY, accept, listed, loopback, share, tmp, twoPcs } from './account-rig.ts';
import { World, settle, type Dev } from './rig.ts';

const NOT_NOW = { error: 'This company could not be added now. Try again in a moment.' };
afterEach(() => { loopback.standing = undefined; });

/** For the PC `at`, the PC `dev` is off: its row stays. */
function off(at: Dev, dev: Dev): void {
  const id = dev.identity.deviceId;
  at.mesh.revoke(id);
  at.repo.patch(id, { revokedAt: undefined, status: 'offline' });
  assert.equal(at.mesh.online(id), false);
}
/** The calls `at` makes for offers and taps, by PC and method; `dev` answers them with this error, though it is on. */
function mute(at: Dev, dev?: Dev, code: ErrorCode = 'timeout'): string[] {
  const calls: string[] = [], call = at.mesh.call.bind(at.mesh);
  at.mesh.call = ((...args: Parameters<typeof call>) => {
    if (!args[1].startsWith('account.')) return call(...args);
    calls.push(args[1]);
    return args[0] === dev?.identity.deviceId ? Promise.reject(new WorkforceError(code, 'No answer.')) : call(...args);
  }) as typeof at.mesh.call;
  return calls;
}
/** Both PCs have "Side Shop", and Desk has heard so; the phone is linked with Desk's first company. */
async function shopOnBoth(label: string) {
  const pcs = await twoPcs(label);
  const { one, two, a1, a2, a1Dir, a2Dir, b } = pcs;
  assert.ok('ok' in await two.offers(a2Dir).addHere(b));
  await settle(20);
  writeFileSync(path.join(two.dir('company-2'), 'settings.json'), JSON.stringify({ profile: { name: OWNER, company: SHOP } })); // the app takes the name as it joins (devices/connect.ts joinedCompany)
  await one.list(a1Dir); // what Laptop has is kept
  const phone = new Phone('Pixel');
  await phone.accepted(a1);
  share(a1, a2);
  return { ...pcs, b2: two.dev('company-2'), phone };
}
/** A third PC of the person, Tower, and their company "Garden" on Laptop and Tower only; Desk has heard so, and has the phone. */
async function gardenElsewhere(label: string) {
  const pcs = await twoPcs(label);
  const { world, one, two, a1, a1Dir } = pcs;
  const three = new Pc(world, `${label}-3`, 'Tower', 'http://10.0.0.3');
  const a3Dir = three.folder(null);
  profileLogins(three.app(a3Dir));
  const a3 = await three.run(a3Dir, { setUp: false });
  await settle();
  await world.ask(a3, a1.company.ids().myId!);
  await accept(one, a1Dir);
  assert.equal(a3.remote.state().outgoing?.status, 'accepted');
  const gardenDir = two.later('Garden');
  const garden = await two.run(gardenDir);
  const joining = await three.run(three.later('Garden'), { setUp: false });
  await settle();
  await world.ask(joining, garden.company.ids().myId!);
  await accept(two, gardenDir);
  assert.equal(joining.remote.state().outgoing?.status, 'accepted');
  await settle(20);
  const phone = new Phone('Pixel');
  await phone.accepted(a1);
  const seen = await one.list(a1Dir);
  assert.deepEqual([Object.keys(seen), seen.Garden?.off], [['Garden'], undefined], 'both are on, and what they have is kept');
  return { ...pcs, a3, garden, g: garden.company.keys.pub()!, phone };
}

// ---------------------------------------------------------------- the list

test('a company on this PC that gives no answer is offered from here, not from the PC that is off; one that refuses is not', async () => {
  const { one, a1, a2, a1Dir, b1Dir, b, phone } = await shopOnBoth('silent-here');
  off(a1, a2);
  for (const code of ['timeout', 'unavailable'] as const) {
    loopback.standing = { dir: b1Dir, code };
    assert.deepEqual((await phone.list(one, a1Dir))[SHOP], { key: b, name: SHOP, on: 'Desk' }, code);
  }
  for (const code of ['forbidden', 'internal'] as const) {
    loopback.standing = { dir: b1Dir, code };
    assert.deepEqual((await phone.list(one, a1Dir))[SHOP], { key: b, name: SHOP, on: 'Laptop', off: true }, `${code}: that company said something else than nothing`);
  }
});

test('another person\'s company that gives no answer is offered to nobody', async () => {
  const { one, two, a1, a1Dir, a2Dir, b1Dir } = await twoPcs('silent-isa', { shopOf: 'Isa' });
  const phone = new Phone('Pixel');
  await phone.accepted(a1);
  loopback.standing = { dir: b1Dir, code: 'timeout' };
  assert.deepEqual(Object.keys(await two.list(a2Dir)), [WINERY]);
  assert.deepEqual(Object.keys(await phone.list(one, a1Dir)), [WINERY]);
});

test('a PC that is on but gives no answer counts as it was last heard, not as off, and before one that is off', async () => {
  const { one, a1, a2, a3, a1Dir, g, phone } = await gardenElsewhere('silent-pc');
  off(a1, a3);
  mute(a1, a2);
  const offer = { key: g, name: 'Garden', on: 'Laptop' };
  assert.deepEqual(await one.list(a1Dir), { Garden: offer });
  assert.deepEqual((await phone.list(one, a1Dir)).Garden, offer);
  assert.deepEqual(await phone.tap(one, a1Dir, g), NOT_NOW, 'and a tap it does not answer sends nobody to the one that is off');
});

test('every PC that has the company is off: each is named, in the list and at the tap', async () => {
  const { one, a1, a2, a3, a1Dir, g, phone } = await gardenElsewhere('all-off');
  off(a1, a2);
  assert.deepEqual((await one.list(a1Dir)).Garden, { key: g, name: 'Garden', on: 'Tower' }, 'one is on');
  off(a1, a3);
  const { on } = (await one.list(a1Dir)).Garden!;
  assert.deepEqual(on.split(' or ').sort(), ['Laptop', 'Tower']);
  assert.deepEqual((await one.list(a1Dir)).Garden, { key: g, name: 'Garden', on, off: true });
  await assert.rejects(one.offers(a1Dir).addHere(g), { message: `Offline now. Turn on ${on} to add Garden.` });
  assert.deepEqual((await phone.list(one, a1Dir)).Garden, { key: g, name: 'Garden', on, off: true });
  assert.deepEqual(await phone.tap(one, a1Dir, g), { off: true, on });
});

test('a PC that is on and refuses is a real no: what it once offered is not shown', async () => {
  const { two, a1, a2, a2Dir, b } = await twoPcs('refuses');
  const phone = new Phone('Pixel');
  await phone.accepted(a2);
  assert.ok(SHOP in await two.list(a2Dir), 'offered, and kept');
  const owner = a1.numbers.user(1)!;
  a1.numbers.put({ list: 'users', entry: { ...owner, n: 77, name: 'Bea', ref: 'per_bea0000000' } });
  a1.numbers.put({ list: 'devices', entry: { ...a1.numbers.deviceByKey(a2.company.selfKey)!, user: 77 } });
  await assert.rejects(a2.mesh.call(a1.identity.deviceId, 'account.offers', {}), { code: 'forbidden' });
  assert.deepEqual([await two.list(a2Dir), await phone.list(two, a2Dir)], [{}, {}]);
  assert.deepEqual(await phone.tap(two, a2Dir, b), NOT_NOW);
});

test('what a PC that gives no answer said about this PC still holds for this PC, and is not said to a phone', async () => {
  const { two, a1, a2, b1, a2Dir, b } = await twoPcs('kept-ask');
  const phone = new Phone('Pixel');
  await phone.accepted(a2);
  await two.offers(a2Dir).addHere(b);
  await settle(20);
  b1.company.remove(two.dev('company-2').company.selfKey);
  two.stop(two.dir('company-2'));
  await settle();
  const asks = { key: b, name: SHOP, on: 'Desk', ask: true, code: b1.company.ids().myId! };
  assert.deepEqual((await two.list(a2Dir))[SHOP], asks);
  mute(a2, a1);
  assert.deepEqual((await two.list(a2Dir))[SHOP], asks);
  assert.deepEqual(await two.offers(a2Dir).addHere(b), { ask: true, code: asks.code });
  assert.deepEqual((await phone.list(two, a2Dir))[SHOP], { key: b, name: SHOP, on: 'Desk' });
});

test('one line names each PC once and whole, as long as the phones show it', () => {
  const at = (...names: string[]) => merged(names.map((on) => [{ key: 'k', name: 'Acme', on, off: true as const }]))[0]!.on;
  assert.equal(at('Desk', 'Laptop', 'Desk', 'Tower'), 'Desk or Laptop or Tower');
  const long = 'L'.repeat(65);
  assert.equal(at('Desk', long, 'Laptop'), `Desk or ${long}`, '73 characters; a third name would be cut in the middle');
  assert.deepEqual(merged([[{ key: 'k', name: 'Acme', on: 'Desk', off: true }], [{ key: 'k', name: 'Acme', on: 'Laptop' }], [{ key: 'k', name: 'Acme', on: 'Tower', off: true }]]), [{ key: 'k', name: 'Acme', on: 'Laptop' }]);
});

test('whose company it is can be read from its database by another program while that company hangs in the middle of writing', async () => {
  const dir = path.join(tmp, 'hangs'), file = path.join(dir, 'workforce.db');
  const profile = (name: string) => writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profile: { name } }));
  mkdirSync(dir, { recursive: true });
  profile(OWNER);
  assert.equal(storedPerson(dir), undefined, 'no database');
  const db = new Db(file);
  try {
    migrate(db);
    assert.equal(storedPerson(dir), undefined, 'nobody yet');
    await new World({ realNumbers: true }).add('Desk', 'http://10.0.2.1:1', { db, owner: OWNER });
    const read = `import(${JSON.stringify(new URL('../../../src/runtime/remote/company-keys.ts', import.meta.url).href)}).then((keys) => console.log(keys.storedPerson(${JSON.stringify(dir)})))`;
    db.tx(() => {
      new KvRepo(db).set('test', 'half', 1, 1);
      const other = spawnSync(process.execPath, ['--no-warnings', '-e', read], { encoding: 'utf8', timeout: 60_000 }); // nothing runs here until it ends
      assert.equal(other.stdout.trim(), OWNER, other.stderr);
    });
    profile('Isa');
    assert.equal(storedPerson(dir), 'Isa');
  } finally { db.close(); }
  writeFileSync(file, 'no database');
  assert.equal(storedPerson(dir), undefined, 'one that cannot be read names nobody');
});

// ---------------------------------------------------------------- the tap

test('a tap on a company that gives no answer lets nobody in, here and through the PC the phone is linked with', async () => {
  const { one, two, a1, a2, b1, a1Dir, a2Dir, b1Dir, b } = await twoPcs('silent-tap');
  const phone = new Phone('Pixel'), fold = new Phone('Fold');
  await phone.accepted(a1);
  share(a1, a2);
  await fold.accepted(a2); // linked with Laptop only: its tap goes through it
  share(a2, a1);
  const before = loopback.calls.length, calls = mute(a2);
  loopback.standing = { dir: b1Dir, code: 'timeout' };
  assert.deepEqual(await phone.tap(one, a1Dir, b), NOT_NOW);
  assert.deepEqual(await fold.tap(two, a2Dir, b), NOT_NOW);
  assert.ok(calls.includes('account.phone'), 'Laptop brought the tap to Desk');
  const asked = loopback.calls.slice(before);
  assert.ok(asked.length >= 2 && asked.every((method) => method === 'profiles.standing'), `it was asked how each phone stands, and nothing more: ${asked}`);
  assert.deepEqual(listed(b1, 'phone'), []);
  loopback.standing = undefined;
  assert.ok('grant' in await phone.tap(one, a1Dir, b), 'it answers again: one tap');
  assert.ok('grant' in await fold.tap(two, a2Dir, b));
  assert.deepEqual(listed(b1, 'phone'), ['Fold', 'Pixel']);
});

test('the company here gives no answer and another PC that is on has it: the tap comes in there', async () => {
  const { one, b, b1Dir, b2, a1Dir, phone } = await shopOnBoth('through-other');
  loopback.standing = { dir: b1Dir, code: 'timeout' };
  const added = await phone.tap(one, a1Dir, b);
  assert.ok('grant' in added, JSON.stringify(added));
  assert.deepEqual(listed(b2, 'phone'), ['Pixel']);
});

test('the company here gives no answer and the other PC that has it is off: the tap asks to try again, not to turn that one on', async () => {
  const { one, a1, a2, b, b1Dir, a1Dir, phone } = await shopOnBoth('here-on');
  off(a1, a2);
  loopback.standing = { dir: b1Dir, code: 'timeout' };
  assert.deepEqual(await phone.tap(one, a1Dir, b), NOT_NOW);
});

test('a phone taken out while the company here was asked is brought to no other PC', async () => {
  const { one, a1, b, b1Dir, b2, a1Dir, phone } = await shopOnBoth('out-meanwhile');
  const calls = mute(a1);
  loopback.standing = { dir: b1Dir, code: 'timeout', first: () => { a1.company.remove(Phone.pub(phone.keys.get(a1.company.keys.pub()!)!)); } };
  assert.deepEqual(await phone.tap(one, a1Dir, b), NOT_NOW);
  assert.deepEqual(calls.filter((method) => method === 'account.phone'), []);
  assert.deepEqual(listed(b2, 'phone'), []);
});
