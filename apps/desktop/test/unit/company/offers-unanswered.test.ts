// "Add to this device" when a company or a PC gives no answer (CEO 25.12.2026: "the company is on two PCs and one is online, but the
// other not. And it's like only ask for one"; runtime/remote/company-offers.ts): what is on comes first, however slow it is, and only
// when every PC that has a company is off does the line send the person to them, by name. No answer lets nobody in, and a real no
// stays one. What answers comes before what does not, and a phone has its answer while it still waits, however many PCs hang.
// Two to four made-up PCs and a phone (account-rig.ts).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { storedPerson } from '../../../src/runtime/remote/company-keys.ts';
import { outdatedError, tooOldHere } from '../../../src/runtime/devices/floor.ts';
import { merged, type OffersDeps } from '../../../src/runtime/remote/company-offers.ts';
import { loadRows, stopLoad } from '../../../src/runtime/remote/load-rows.ts';
import { claimByHand, FOLLOW_FILE } from '../../../src/runtime/remote/profile-pc.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { codeLink } from '../../../src/shared/company/index.ts';
import { WorkforceError, type ErrorCode } from '../../../src/shared/errors.ts';
import { FIRST, OWNER, Pc, Phone, SHOP, WINERY, accept, call, listed, loopback, share, tmp, twoPcs, withBea } from './account-rig.ts';
import { World, settle, type Dev } from './rig.ts';

const NOT_NOW = { error: 'This company could not be added now. Try again in a moment.' };
afterEach(() => { loopback.standing = undefined; loopback.before = undefined; });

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
const decline = (): never => { throw new WorkforceError('forbidden', 'Declined.'); };
const silence = (): never => { throw new WorkforceError('timeout', 'No answer.'); };
/** The same calls as "PC method", in their order. What `say` throws or gives back for one is that PC's answer; it sees the time the PC is given, and what it is sent. */
function asks(at: Dev, say: (one: string, ms: number, params: Record<string, unknown>) => unknown = () => undefined): string[] {
  const calls: string[] = [], call = at.mesh.call.bind(at.mesh);
  at.mesh.call = (async (...args: Parameters<typeof call>) => {
    if (!args[1].startsWith('account.')) return call(...args);
    const one = `${at.repo.get(args[0])?.name} ${args[1]}`;
    calls.push(one);
    return await say(one, args[4] ?? 0, args[2] as Record<string, unknown>) ?? call(...args);
  }) as typeof at.mesh.call;
  return calls;
}
const taps = (calls: string[]) => calls.filter((one) => one.endsWith(' account.phone'));
/** How the offers of the company at `dir` start another one on this PC. */
const starts = (pc: Pc, dir: string, how: Partial<OffersDeps>) => { Object.assign((pc.offers(dir) as unknown as { deps: OffersDeps }).deps, how); };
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
/** The company at `dir` of the PC `by` is in the folder `own` of the PC `pc` too, let in there by the person's My ID. */
async function joins(pc: Pc, own: string, by: Pc, dir: string): Promise<Dev> {
  const dev = await pc.run(own, { setUp: false });
  await settle();
  await pc.world.ask(dev, by.devs.get(dir)!.company.ids().myId!);
  await accept(by, dir);
  assert.equal(dev.remote.state().outgoing?.status, 'accepted');
  return dev;
}
/** One more PC of the person, in Desk's first company. */
async function another(one: Pc, a1Dir: string, label: string, name: string, host: string) {
  const pc = new Pc(one.world, label, name, host), dir = pc.folder(null);
  profileLogins(pc.app(dir));
  return { pc, dev: await joins(pc, dir, one, a1Dir) };
}
/** A third PC of the person, Tower, and their company "Garden" on Laptop and Tower only; Desk has heard so, and has the phone. */
async function gardenElsewhere(label: string) {
  const pcs = await twoPcs(label);
  const { one, two, a1, a2, a1Dir } = pcs;
  const { pc: three, dev: a3 } = await another(one, a1Dir, `${label}-3`, 'Tower', 'http://10.0.0.3');
  const gardenDir = two.later('Garden');
  const garden = await two.run(gardenDir);
  const towerDir = three.later('Garden');
  const joining = await joins(three, towerDir, two, gardenDir);
  await settle(20);
  const phone = new Phone('Pixel');
  await phone.accepted(a1);
  const seen = await one.list(a1Dir);
  assert.deepEqual([Object.keys(seen), seen.Garden?.off], [['Garden'], undefined], 'both are on, and what they have is kept');
  share(a1, a2);
  share(a1, a3);
  return { ...pcs, a3, gardens: { Laptop: garden, Tower: joining }, dirs: { Laptop: gardenDir, Tower: towerDir }, g: garden.company.keys.pub()!, phone };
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
  withBea(b1); // who took the Laptop out is not known, and it can have been her: it asks
  b1.company.remove(two.dev('company-2').company.selfKey);
  two.stop(two.dir('company-2'));
  await settle();
  const asks = { key: b, name: SHOP, on: 'Desk', ask: true, code: b1.company.ids().myId! };
  assert.deepEqual((await two.list(a2Dir))[SHOP], asks);
  mute(a2, a1);
  assert.deepEqual((await two.list(a2Dir))[SHOP], asks);
  assert.deepEqual(await two.offers(a2Dir).addHere(b), { ask: true, code: codeLink(asks.code, b) }, 'the link that names this company');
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

for (const tries of [1, 2, 3]) test(`one tap brings the company also when it gives no answer yet, as one that is still starting: ${tries} time(s)`, async () => {
  const { one, a1, b1, a1Dir, b } = await twoPcs('not-yet-' + tries);
  const phone = new Phone('Pixel');
  await phone.accepted(a1);
  let asked = 0;
  loopback.before = (method) => { if (method === 'profiles.standing' && asked++ < tries) silence(); };
  const added = await phone.tap(one, a1Dir, b);
  if (tries < 3) assert.ok('grant' in added, JSON.stringify(added));
  else assert.deepEqual(added, NOT_NOW, 'it has an end');
  assert.deepEqual([asked, listed(b1, 'phone')], [3, tries < 3 ? ['Pixel'] : []].map((v, i) => i === 0 ? Math.min(tries + 1, 3) : v));
});

test('one tap brings a company whose file could not be read for a moment', async () => {
  const { one, a1, b1Dir, a1Dir, b } = await twoPcs('unread');
  const phone = new Phone('Pixel');
  await phone.accepted(a1);
  one.busy = b1Dir;
  starts(one, a1Dir, { time: { now: () => Date.now(), wait: async () => { one.busy = undefined; } } });
  assert.ok('grant' in await phone.tap(one, a1Dir, b));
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

test('the company here says no to a phone: that counts, and no other PC is asked', async () => {
  const { one, a1, b, b2, a1Dir, phone } = await shopOnBoth('here-no');
  const calls = asks(a1);
  loopback.before = (method) => { if (method === 'profiles.standing') throw new WorkforceError('forbidden', 'Not this phone.'); };
  assert.deepEqual(await phone.tap(one, a1Dir, b), NOT_NOW);
  assert.deepEqual(calls, []);
  assert.deepEqual(listed(b2, 'phone'), []);
});

test('a phone taken out while the company here was asked is brought to no other PC', async () => {
  const { one, a1, b, b1Dir, b2, a1Dir, phone } = await shopOnBoth('out-meanwhile');
  const calls = mute(a1);
  loopback.standing = { dir: b1Dir, code: 'timeout', first: () => { a1.company.remove(Phone.pub(phone.keys.get(a1.company.keys.pub()!)!)); } };
  assert.deepEqual(await phone.tap(one, a1Dir, b), NOT_NOW);
  assert.deepEqual(calls.filter((method) => method === 'account.phone'), []);
  assert.deepEqual(listed(b2, 'phone'), []);
});

test('a PC that answers comes before one that gives no answer: in the list, at a phone\'s tap and for this PC', async () => {
  const { one, a1, a1Dir, g, gardens, phone } = await gardenElsewhere('answers-first');
  const calls = asks(a1, (call) => { if (call.startsWith('Laptop')) silence(); }); // Laptop stands first in Desk's list
  const offer = { key: g, name: 'Garden', on: 'Tower' };
  assert.deepEqual(await one.list(a1Dir), { Garden: offer });
  assert.deepEqual((await phone.list(one, a1Dir)).Garden, offer);
  assert.ok('grant' in await phone.tap(one, a1Dir, g));
  assert.deepEqual(taps(calls), ['Tower account.phone'], 'the one that hangs is not waited for');
  assert.deepEqual(listed(gardens.Tower, 'phone'), ['Pixel']);
  assert.ok('ok' in await one.offers(a1Dir).addHere(g));
  assert.deepEqual(calls.filter((call) => call.endsWith(' account.grant')), ['Tower account.grant']);
});

test('what a PC says now counts more than what another one said before it hung', async () => {
  const { one, a1, a1Dir, g } = await gardenElsewhere('says-now');
  asks(a1, (call) => {
    if (call === 'Laptop account.offers') silence();
    return call === 'Tower account.offers' ? { offers: [{ key: g, name: 'Garden', ask: true, code: '123456789' }] } : undefined;
  });
  assert.deepEqual(await one.list(a1Dir), { Garden: { key: g, name: 'Garden', on: 'Tower', ask: true, code: '123456789' } });
  assert.deepEqual(await one.offers(a1Dir).addHere(g), { ask: true, code: codeLink('123456789', g) });
});

test('a lost reply in Workshop directs the other company to Workshop, never to its own link to the same PC', async () => {
  const { one, two, a1, a2, a2Dir, b1, b2, c, c1Dir } = await shopOnBoth('retry-from');
  const b2Dir = two.dir('company-2');
  writeFileSync(path.join(a2Dir, 'settings.json'), JSON.stringify({ profile: { name: OWNER, company: 'Workshop' } }));
  await one.run(c1Dir);
  assert.notEqual(a1.identity.deviceId, b1.identity.deviceId);
  assert.equal((await two.list(b2Dir))[WINERY]?.on, 'Desk');
  const real = a2.mesh.call.bind(a2.mesh);
  let lost = false;
  asks(a2, async (method, ms, params) => {
    if (method !== 'Desk account.grant' || lost) return;
    lost = true;
    await real(a1.identity.deviceId, 'account.grant', params, undefined, ms);
    silence();
  });
  const calls = asks(b2);
  await assert.rejects(two.offers(a2Dir).addHere(c), { message: NOT_NOW.error });
  const fromShop = async () => (await two.offers(b2Dir).forThisPc(true)).find((item) => item.key === c)!;
  const row = await fromShop();
  assert.ok(row.load?.operation);
  assert.match(row.load.retryHint!, /Open Workshop/);
  assert.equal(row.off, true);
  await assert.rejects(two.offers(b2Dir).addHere(c), /Open Workshop/);
  const file = path.join(two.dir(row.load.id), FOLLOW_FILE);
  const saved = readFileSync(file, 'utf8');
  const orphan = JSON.parse(saved);
  delete orphan.from;
  writeFileSync(file, JSON.stringify(orphan));
  assert.match((await fromShop()).load?.retryHint!, /unavailable/);
  await assert.rejects(two.offers(b2Dir).addHere(c), /unavailable/);
  assert.ok(calls.every((method) => method.endsWith(' account.offers')));
  writeFileSync(file, saved);
  assert.deepEqual(await two.offers(a2Dir).addHere(c), { ok: true, id: row.load.id });
});

test('a lost reply keeps the original offline PC on the tile even while another offers the company', async () => {
  const { one, a1, a2, a1Dir, g } = await gardenElsewhere('retry-offline');
  const calls = asks(a1, (method) => { if (method === 'Laptop account.grant') silence(); });
  const offers = one.offers(a1Dir);
  await assert.rejects(offers.addHere(g), { message: NOT_NOW.error });
  off(a1, a2);
  const row = (await offers.forThisPc(true)).find((item) => item.key === g)!;
  assert.equal(row.load?.stage, 'asking');
  assert.equal(row.off, true);
  assert.equal(row.on, 'Laptop');
  assert.equal((await one.list(a1Dir)).Garden?.on, 'Tower');
  await assert.rejects(offers.addHere(g), /Turn on Laptop/);
  assert.deepEqual(calls.filter((method) => method.endsWith(' account.grant')), ['Laptop account.grant']);
});

for (const cut of ['reply', 'holder']) {
  test(`two holders, interrupted at ${cut}: a later refusal does not discard the outstanding place`, async () => {
    const { one, a1, a2, a1Dir, g, gardens } = await gardenElsewhere('registered-' + cut);
    const real = a1.mesh.call.bind(a1.mesh);
    let attempt = 0, refreshed = false;
    const calls = asks(a1, async (call, ms, params) => {
      // A fresh offer is not an answer to a grant request whose reply was lost.
      if (attempt === 1 && !refreshed && cut === 'reply' && call === 'Laptop account.offers') {
        refreshed = true;
        return { offers: [{ key: g, name: 'Garden', ask: true, code: gardens.Laptop.company.ids().myId! }] };
      }
      // After losing the reply, the other holder ranks first. Retry must still go to the original PC.
      if (attempt > 0 && cut === 'holder' && call === 'Laptop account.offers') silence();
      if (call !== 'Laptop account.grant') return;
      attempt++;
      if (attempt === 2) decline();
      if (attempt !== 1 || cut !== 'reply') return;
      await real(a2.identity.deviceId, 'account.grant', params, undefined, ms);
      silence();
    });
    if (cut === 'holder') loopback.before = (method, dir) => {
      if (method !== 'profiles.followPc') return;
      const remote = one.devs.get(dir)!.remote;
      const followed = remote.followed.bind(remote);
      remote.followed = async (take) => {
        remote.followed = followed;
        return followed(async (self) => { await take(self); return silence(); });
      };
    };
    const add = () => one.offers(a1Dir).addHere(g);
    await assert.rejects(add(), { message: NOT_NOW.error });
    loopback.before = undefined;
    const id = one.ids().find((item) => item && one.dev(item) && !one.dev(item).company.keys.pub())!;
    const original = one.dev(id).company.selfKey;
    const places = (dev: Dev) => dev.repo.list().filter((row) => row.name === 'Desk' && !row.self).map((row) => row.publicKey);
    assert.ok(places(gardens.Laptop).length === 1 && places(gardens.Laptop)[0] === original);
    assert.equal(places(gardens.Tower).length, 0);
    await assert.rejects(add(), { message: NOT_NOW.error });
    assert.ok(one.ids().includes(id));
    assert.deepEqual(await add(), { ok: true, id });
    assert.ok(one.dev(id).company.selfKey === original);
    assert.equal(places(gardens.Laptop).length, 1);
    assert.ok(places(gardens.Tower).every((key) => key === original));
    assert.deepEqual(calls.filter((call) => call.endsWith(' account.grant')), Array(3).fill('Laptop account.grant'));
  });
}

for (const cut of ['lost', 'stopping', 'legacy', 'late']) {
  test(`Stop in a second window keeps one place through re-add (reply: ${cut})`, async () => {
    const { one, a1, a2, a1Dir, b1Dir, g, gardens } = await gardenElsewhere('stop-' + cut);
    const app = one.app(b1Dir), real = a1.mesh.call.bind(a1.mesh);
    const shown = () => loadRows(app, []).find((row) => row.key === g)?.load;
    const add = () => one.offers(a1Dir).addHere(g);
    let removals = 0;
    starts(one, a1Dir, { remove: async () => { removals++; } });
    const no = async () => assert.fail('an unanswered request must neither wake nor remove');
    let first = true, stopping: Promise<void> | undefined, late: Promise<unknown> | undefined;
    const registered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    let id = '', token = '';
    const stop = () => stopLoad(app, id, g, token, no, no);
    const calls = asks(a1, async (method, ms, params) => {
      if (!first && cut !== 'legacy' && method === 'Laptop account.offers') silence(); // Tower ranks first on retry
      if (!first || method !== 'Laptop account.grant') return;
      first = false;
      const reply = await real(a2.identity.deviceId, 'account.grant', params, undefined, ms);
      id = shown()!.id;
      token = shown()!.operation!;
      // The rig runs in memory. Give the second window the actual unjoined state to check under its SQL writer.
      const file = path.join(one.dir(id), 'workforce.db');
      one.dev(id).db.raw.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
      if (cut === 'stopping') { stopping = stop(); return reply; }
      if (cut === 'late') { registered.resolve(); await release.promise; return reply; }
      return silence();
    });
    if (cut === 'late') starts(one, a1Dir, { call: (async (...args: Parameters<typeof call>) => {
      if (args[1] !== 'profiles.followPc' || !first) return call(...args);
      late = call(...args);
      await Promise.race([registered.promise, late]);
      return silence(); // the issuing window timed out before the original answer came back
    }) as never });
    await assert.rejects(add(), cut === 'stopping' ? /stopped/ : { message: NOT_NOW.error });
    assert.ok(id && token);
    const dir = one.dir(id), original = one.dev(id).company.selfKey;
    const places = (dev: Dev) => dev.repo.list().filter((row) => row.name === 'Desk' && !row.self && row.status !== 'revoked' && row.revokedAt === undefined);
    const place = gardens.Laptop.numbers.deviceByKey(original)?.n;
    assert.ok(place && places(gardens.Laptop).length === 1 && places(gardens.Laptop)[0]?.publicKey === original);
    const manual = () => claimByHand(one.app(dir));
    if (cut === 'legacy') {
      const mark = path.join(dir, FOLLOW_FILE);
      writeFileSync(mark, JSON.stringify({ key: g, from: FIRST }));
      const old = new Date(Date.now() - 8 * 86_400_000);
      utimesSync(mark, old, old);
      await one.offers(a1Dir).tidyNow();
      assert.equal(removals, 0);
      assert.equal(shown()?.stage, 'asking');
      assert.throws(manual, /waiting for your other PC/);
      // Even if this retry ends before asking, the older registration is unresolved.
      starts(one, a1Dir, { call: (async () => ({ ok: true })) as never });
      await assert.rejects(add(), { message: NOT_NOW.error });
      starts(one, a1Dir, { call: call as never });
      token = shown()!.operation!;
    }
    if (cut !== 'stopping') assert.throws(manual, /waiting for your other PC/);
    await (stopping ?? stop());
    if (cut === 'late') {
      release.resolve();
      await assert.rejects(late!);
    }
    assert.equal(shown()?.stage, 'asking');
    assert.ok(!shown()?.operation);
    await assert.rejects(stop(), /no longer/);
    assert.throws(manual, /waiting for your other PC/);
    assert.ok(!one.key(id));
    assert.equal(removals, 0);
    const grants = () => calls.filter((method) => method.endsWith(' account.grant'));
    assert.deepEqual(grants(), ['Laptop account.grant']);
    const added = await add();
    assert.ok('ok' in added && added.ok && added.id === id && one.key(id) === g && one.dev(id).company.selfKey === original);
    assert.deepEqual(grants(), ['Laptop account.grant', 'Laptop account.grant']);
    assert.equal(places(gardens.Laptop).length, 1);
    assert.equal(listed(gardens.Laptop, 'pc').filter((name) => name === 'Desk').length, 1);
    assert.ok(places(gardens.Laptop)[0]?.publicKey === original && gardens.Laptop.numbers.deviceByKey(original)?.n === place);
    assert.ok(places(gardens.Tower).every((row) => row.publicKey === original));
  });
}

test('this PC takes a company from the next PC when one does not give it, and asks no other one when it fails here', async () => {
  const { one, a1, a1Dir, g } = await gardenElsewhere('here-next');
  const calls = asks(a1, (call) => { if (call === 'Laptop account.grant') decline(); });
  loopback.before = (method) => { if (method === 'profiles.followPc') throw new Error('The new folder cannot join.'); };
  const before = loopback.calls.length;
  await assert.rejects(one.offers(a1Dir).addHere(g), { message: NOT_NOW.error });
  assert.equal(loopback.calls.slice(before).filter((method) => method === 'profiles.followPc').length, 1);
  loopback.before = undefined;
  const added = await one.offers(a1Dir).addHere(g);
  assert.ok('ok' in added);
  assert.deepEqual(calls.filter((call) => call.endsWith(' account.grant')), ['Laptop account.grant', 'Tower account.grant']);
  assert.equal(one.dev(added.id).company.keys.pub(), g);
  assert.deepEqual(await one.list(a1Dir), {}, 'it is here, once');
});

test('"Add to this device" on a PC has one end for all PCs: the next one is asked only while there is time for its answer, and gets what is left', async () => {
  for (const [label, passes, next] of [['over', 581_000, false], ['left', 580_000, true]] as const) {
    const { one, a1, a1Dir, g } = await gardenElsewhere(`end-${label}`);
    const grants: Array<[string, number]> = [], waits: number[] = [];
    asks(a1, (call, ms) => {
      if (!call.endsWith(' account.grant')) return undefined;
      grants.push([call.split(' ')[0]!, ms]);
      if (!call.startsWith('Laptop ')) return undefined;
      a1.clock.advance(passes);
      return decline();
    });
    loopback.before = (method, _, ms) => { if (method === 'profiles.followPc') waits.push(ms); };
    const adding = one.offers(a1Dir).addHere(g);
    if (next) assert.ok('ok' in await adding, label); else await assert.rejects(adding, { message: NOT_NOW.error }, label);
    assert.deepEqual(grants, [['Laptop', 370_000], ...(next ? [['Tower', 90_000]] : [])], label);
    assert.deepEqual(waits, [400_000, ...(next ? [120_000] : [])], label);
    loopback.before = undefined;
  }
});

test('a company folder that took nearly all the time to start here asks no PC to let it in', async () => {
  const { one, a1, a1Dir, g } = await gardenElsewhere('end-start');
  const grants: number[] = [];
  asks(a1, (call, ms) => { if (call.endsWith(' account.grant')) grants.push(ms); return undefined; });
  const { open } = (one.offers(a1Dir) as unknown as { deps: OffersDeps }).deps;
  let takes = 640_001;
  starts(one, a1Dir, { open: async (input) => { const done = await open(input); a1.clock.advance(takes); return done; } });
  const before = loopback.calls.length;
  await assert.rejects(one.offers(a1Dir).addHere(g), { message: NOT_NOW.error });
  assert.ok(!loopback.calls.slice(before).includes('profiles.followPc'));
  assert.deepEqual(grants, []);
  takes = 640_000;
  assert.ok('ok' in await one.offers(a1Dir).addHere(g), 'a minute is enough');
  assert.deepEqual(grants, [30_000], 'and the answer has time to come back');
});

test('a PC asked for another PC\'s place ends with the time that one gives it, or before an older one stops waiting: no company keeps a PC whose tap is over', async () => {
  for (const [label, given, passes, comes, link] of [
    ['given-over', 85_000, 85_000, false, 60_000], ['given-left', 85_000, 84_000, true, 60_000], ['older-over', undefined, 365_000, false, 60_000],
    ['older-left', undefined, 364_000, true, 60_000], ['too-much', 1e12, 365_000, false, 60_000], ['short', 40_000, 0, true, 40_000],
  ] as const) {
    const { two, a1, a2, b1, a2Dir, b } = await twoPcs(`grant-${label}`);
    const told: unknown[] = [], waits: Record<string, number> = {};
    asks(a2, (call, ms, params) => {
      if (call !== 'Desk account.grant') return;
      told.push([ms, params.ms]);
      if (given === undefined) delete params.ms; else params.ms = given;
    });
    loopback.before = (method, _, ms) => { waits[method] = ms; if (method === 'profiles.takePc') a1.clock.advance(passes); };
    const adding = two.offers(a2Dir).addHere(b);
    if (comes) assert.ok('ok' in await adding, label); else await assert.rejects(adding, { message: NOT_NOW.error }, label);
    assert.deepEqual(told, [[370_000, 365_000]], `${label}: Desk is told a little less than Laptop waits`);
    assert.equal(waits['profiles.linkPc'], link, label);
    assert.deepEqual(listed(b1, 'pc'), comes ? ['Desk', 'Laptop'] : ['Desk'], label);
    loopback.before = undefined;
  }
});

test('a new folder that asks for its place when the tap is nearly over gets none: the other PC is not asked without an end', async () => {
  const { two, a2, b1, a2Dir, b } = await twoPcs('grant-back');
  const told: unknown[] = [];
  asks(a2, (call, ms, params) => { if (call === 'Desk account.grant') told.push([ms, params.ms]); });
  let passes = 665_000;
  loopback.before = (method) => { if (method === 'profiles.takeFollow') a2.clock.advance(passes); };
  await assert.rejects(two.offers(a2Dir).addHere(b), { message: NOT_NOW.error });
  assert.deepEqual(told, []);
  assert.deepEqual(listed(b1, 'pc'), ['Desk']);
  passes = 664_000;
  assert.ok('ok' in await two.offers(a2Dir).addHere(b));
  assert.deepEqual(told, [[6_000, 1_000]]);
  assert.deepEqual(listed(b1, 'pc'), ['Desk', 'Laptop']);
});

test('a company on the other PC that takes the whole tap to start is not asked to let this PC in', async () => {
  const { one, two, a1, a1Dir, a2Dir, b1Dir, b } = await twoPcs('grant-start');
  const { open } = (one.offers(a1Dir) as unknown as { deps: OffersDeps }).deps;
  let takes = 365_000;
  starts(one, a1Dir, { open: async (input) => { const done = await open(input); a1.clock.advance(takes); return done; } });
  one.quit(b1Dir);
  const before = loopback.calls.length;
  await assert.rejects(two.offers(a2Dir).addHere(b), { message: NOT_NOW.error });
  assert.ok(one.devs.has(b1Dir), 'it did start');
  assert.ok(!loopback.calls.slice(before).includes('profiles.linkPc'));
  assert.deepEqual(listed(one.devs.get(b1Dir)!, 'pc'), ['Desk']);
  one.quit(b1Dir);
  takes = 364_000;
  assert.ok('ok' in await two.offers(a2Dir).addHere(b));
  assert.deepEqual(listed(one.devs.get(b1Dir)!, 'pc'), ['Desk', 'Laptop']);
});

test('a company on the other PC that does not start is waited for only as long as this PC waits', async () => {
  const { one, two, a1, a2, a1Dir, a2Dir, b1Dir, b } = await twoPcs('grant-never');
  one.quit(b1Dir);
  starts(one, a1Dir, { startMs: undefined, open: async () => undefined, time: { now: () => a1.clock.now(), wait: async (ms) => { a1.clock.advance(ms); } } });
  asks(a2, (call, _, params) => { if (call === 'Desk account.grant') params.ms = 60_000; });
  const start = a1.clock.now();
  await assert.rejects(two.offers(a2Dir).addHere(b), { message: NOT_NOW.error });
  const took = a1.clock.now() - start;
  assert.ok(took >= 60_000 && took < 62_000, `Desk waited ${took} ms for it`);
});

test('a company folder that does not start here for the next PC is waited for only as long as the whole tap has', async () => {
  const { one, a1, a1Dir, g } = await gardenElsewhere('end-no-start');
  const grants: string[] = [];
  asks(a1, (call) => {
    if (!call.endsWith(' account.grant')) return undefined;
    grants.push(call);
    a1.clock.advance(580_000);
    return decline();
  });
  const { open } = (one.offers(a1Dir) as unknown as { deps: OffersDeps }).deps;
  let opened = 0;
  starts(one, a1Dir, {
    startMs: undefined, open: async (input) => (++opened === 1 ? open(input) : undefined),
    time: { now: () => a1.clock.now(), wait: async (ms) => { a1.clock.advance(ms); } },
  });
  const start = a1.clock.now();
  await assert.rejects(one.offers(a1Dir).addHere(g), { message: NOT_NOW.error });
  const took = a1.clock.now() - start;
  assert.equal(opened, 2, 'the folder for the next PC did not start');
  assert.ok(took >= 640_000 && took < 642_000, `a minute is left for the grant and its way back: ${took} ms`);
  assert.deepEqual(grants, ['Laptop account.grant']);
});

test('two PCs whose company gives no answer and a third one that has it: the tap comes in there', async () => {
  const { one, a1, a2, a1Dir, g, gardens, dirs, phone } = await gardenElsewhere('third-has-it');
  const added = await one.offers(a1Dir).addHere(g);
  assert.ok('ok' in added);
  await settle(20);
  const hang = [one.dir(added.id), dirs.Laptop];
  loopback.before = (method, dir) => { if (method === 'profiles.standing' && hang.includes(dir)) silence(); };
  let sent: unknown;
  const calls = asks(a1, (call, _, params) => { if (call === 'Laptop account.phone') sent = params; });
  assert.ok('grant' in await phone.tap(one, a1Dir, g));
  assert.deepEqual(taps(calls), ['Laptop account.phone', 'Tower account.phone']);
  assert.ok(listed(gardens.Tower, 'phone').includes('Pixel'));
  await assert.rejects(a1.mesh.call(a2.identity.deviceId, 'account.phone', sent), { code: 'unavailable' }, 'Laptop passes the silence on as silence, also to a PC with an older version');
});

test('a PC that fails at the tap ends nothing: the next one that has the company gives it, and nobody is sent to one that is off', async () => {
  const { one, a1, a2, a3, a1Dir, g, gardens } = await gardenElsewhere('fails-first');
  let fails = (): unknown => { throw new WorkforceError('internal', 'Something broke there.'); };
  const calls = asks(a1, (call) => (call === 'Laptop account.phone' ? fails() : undefined));
  for (const name of ['Pixel 2', 'Fold']) {
    const phone = new Phone(name);
    await phone.accepted(a1);
    share(a1, a2);
    share(a1, a3);
    assert.ok('grant' in await phone.tap(one, a1Dir, g), name);
    assert.deepEqual(taps(calls.splice(0)), ['Laptop account.phone', 'Tower account.phone']);
    assert.ok(listed(gardens.Tower, 'phone').includes(name));
    fails = () => NOT_NOW; // an older version says so when its company gives no answer
  }
  off(a1, a3);
  const last = new Phone('Moto');
  await last.accepted(a1);
  share(a1, a2);
  assert.deepEqual(await last.tap(one, a1Dir, g), NOT_NOW, 'Laptop is on and has it: no reason to turn on Tower');
});

for (const [label, error] of [
  ['it unlinked this one', new WorkforceError('unavailable', 'Laptop is not reachable.', { details: { reachable: false, refused: true } })],
  ['its version is too old', outdatedError('dev_laptop', 'Laptop', '0.3.21')],
  ['this version is too old for it', tooOldHere('Laptop', '0.3.76')],
] as const) {
  test(`a PC that says no in the words of one out of reach is a no: ${label}`, async () => {
    const { one, a1, a3, a1Dir, g, phone } = await gardenElsewhere(`no-${label.replaceAll(' ', '-')}`);
    off(a1, a3);
    const calls = asks(a1, (call) => { if (call.startsWith('Laptop')) throw error; });
    const tower = { key: g, name: 'Garden', on: 'Tower', off: true };
    assert.deepEqual(await one.list(a1Dir), { Garden: tower });
    assert.deepEqual((await phone.list(one, a1Dir)).Garden, tower);
    assert.deepEqual(await phone.tap(one, a1Dir, g), { off: true, on: 'Tower' });
    assert.deepEqual(taps(calls), []);
  });
}

// ---------------------------------------------------------------- how long a tap may take

test('a phone has its answer within six and a half minutes, however many PCs hang: each gets only what is left, and with too little left none is asked', async () => {
  const { one, a1, a1Dir, g, phone } = await gardenElsewhere('whole-tap');
  const cases: Array<[hangs: number, asked: number[], whole: number]> = [[Infinity, [390], 390], [200, [390, 190], 390], [385, [390], 385]];
  for (const [hangs, asked, whole] of cases) {
    const given: number[] = [], told: unknown[] = [], start = a1.clock.now(), call = a1.mesh.call;
    asks(a1, (one, ms, params) => {
      if (!one.endsWith(' account.phone')) return;
      given.push(ms / 1000);
      told.push(params.ms);
      a1.clock.advance(Math.min(ms, hangs * 1000));
      silence();
    });
    assert.deepEqual(await phone.tap(one, a1Dir, g), NOT_NOW);
    assert.deepEqual(given, asked, `each hangs for ${hangs} s`);
    assert.deepEqual(told, asked.map((s) => (s - 5) * 1000), 'the other PC ends before this one stops waiting');
    assert.equal(a1.clock.now() - start, whole * 1000);
    assert.ok(whole < 7 * 60, 'the phone still waits');
    a1.mesh.call = call;
  }
});

test('a PC whose link breaks while another one is asked is not dialed for the tap: the phone reads to try again, not to turn it on', async () => {
  const { one, a1, a3, a1Dir, g, phone } = await gardenElsewhere('link-breaks');
  const calls = asks(a1, (call) => { if (call === 'Laptop account.phone') { off(a1, a3); throw new WorkforceError('internal', 'Something broke there.'); } });
  assert.deepEqual(await phone.tap(one, a1Dir, g), NOT_NOW);
  assert.deepEqual(taps(calls), ['Laptop account.phone']);
  assert.deepEqual(await phone.tap(one, a1Dir, g), { off: true, on: 'Tower' }, 'the next tap knows that it is off');
});

test('a PC whose link breaks while another one is asked counts as on for that tap: nobody is sent to a third one that is off', async () => {
  const { one, two, a1, a3, a1Dir, dirs, g, phone } = await gardenElsewhere('breaks-beside-off');
  const { pc: four, dev: a4 } = await another(one, a1Dir, 'breaks-beside-off-4', 'Attic', 'http://10.0.0.4');
  await joins(four, four.later('Garden'), two, dirs.Laptop);
  await settle(20);
  await one.list(a1Dir); // what Attic has is kept
  off(a1, a4);
  const calls = asks(a1, (call) => { if (call === 'Laptop account.phone') { off(a1, a3); throw new WorkforceError('internal', 'Something broke there.'); } });
  assert.deepEqual(await phone.tap(one, a1Dir, g), NOT_NOW);
  assert.deepEqual(taps(calls), ['Laptop account.phone']);
  const next = await phone.tap(one, a1Dir, g);
  assert.ok('off' in next, 'now both are known to be off');
  assert.deepEqual(next.on.split(' or ').sort(), ['Attic', 'Tower']);
});

test('the company here used up the time of the tap: no other PC is asked', async () => {
  const { one, a1, a1Dir, b, phone } = await shopOnBoth('used-up');
  const calls = asks(a1);
  loopback.before = (method) => { if (method === 'profiles.standing') { a1.clock.advance(385_000); silence(); } };
  assert.deepEqual(await phone.tap(one, a1Dir, b), NOT_NOW);
  assert.deepEqual(calls, []);
});

test('once the time of a tap is over nobody is let in, also when the company says yes then', async () => {
  const { one, a1, b1, a1Dir, b } = await twoPcs('too-late');
  const phone = new Phone('Pixel');
  await phone.accepted(a1);
  const waits: Record<string, number> = {};
  const late = (at: string, ms: number) => (method: string, _: string, given: number) => { waits[method] = given; if (method === at) a1.clock.advance(ms); };
  let before = loopback.calls.length;
  loopback.before = late('profiles.standing', 390_000);
  assert.deepEqual(await phone.tap(one, a1Dir, b), NOT_NOW);
  assert.ok(!loopback.calls.slice(before).includes('profiles.linkLater'), 'it is not even asked to let the phone in');
  before = loopback.calls.length;
  loopback.before = late('profiles.takePhone', 390_000);
  assert.deepEqual(await phone.tap(one, a1Dir, b), NOT_NOW);
  assert.ok(loopback.calls.slice(before).includes('profiles.takePhone'), 'its ticket came back too late');
  assert.deepEqual(listed(b1, 'phone'), []);
  loopback.before = late('profiles.standing', 100_000);
  assert.ok('grant' in await phone.tap(one, a1Dir, b), 'within the time');
  assert.deepEqual([waits['profiles.standing'], waits['profiles.linkLater']], [30_000, 290_000], 'once it is asked to let the phone in, it has all the time that is left');
  assert.deepEqual(listed(b1, 'phone'), ['Pixel']);
});

test('a PC asked for another one\'s phone ends with the time that one gives it, or before an older one stops waiting', async () => {
  const { two, a1, a2, b1, a2Dir, b } = await twoPcs('through-late');
  let given: number | undefined, passes = 0;
  const waits: Record<string, number> = {};
  asks(a2, (call, _, params) => { if (call === 'Desk account.phone') { if (given === undefined) delete params.ms; else params.ms = given; } });
  loopback.before = (method, _, ms) => { waits[method] = ms; if (method === 'profiles.takePhone') a1.clock.advance(passes); };
  for (const [name, ms, after, comes] of [
    ['A', 60_000, 60_000, false], ['B', 60_000, 59_000, true], ['C', 385_000, 384_000, true], ['D', undefined, 365_000, false], ['E', undefined, 364_000, true], ['F', 1e12, 390_000, false],
  ] as const) {
    const phone = new Phone(name);
    await phone.accepted(a2);
    share(a2, a1);
    [given, passes] = [ms, after];
    const got = await phone.tap(two, a2Dir, b);
    assert.equal('grant' in got, comes, `${name}: ${JSON.stringify(got).slice(0, 80)}`);
    assert.equal(listed(b1, 'phone').includes(name), comes);
  }
  [given, passes] = [12_000, 0];
  const phone = new Phone('G');
  await phone.accepted(a2);
  share(a2, a1);
  assert.ok('grant' in await phone.tap(two, a2Dir, b));
  assert.deepEqual([waits['profiles.standing'], waits['profiles.linkLater']], [12_000, 12_000], 'each wait ends with it');
});

test('a company that has to start for a tap is waited for only as long as the phone waits, and one that does not start is taken from the next PC', async () => {
  const { one, two, a1, a2, b1Dir, a1Dir, a2Dir, b, phone } = await shopOnBoth('starts');
  one.quit(b1Dir);
  two.quit(two.dir('company-2'));
  const fold = new Phone('Fold');
  await fold.accepted(a2);
  share(a2, a1);
  starts(two, a2Dir, { open: async () => { throw new WorkforceError('unavailable', 'It does not start.'); } });
  starts(one, a1Dir, { startMs: undefined, open: async () => undefined, time: { now: () => a1.clock.now(), wait: async (ms) => { a1.clock.advance(ms); } } });
  asks(a2, (call, _, params) => { if (call === 'Desk account.phone') params.ms = 60_000; });
  const start = a1.clock.now();
  assert.deepEqual(await fold.tap(two, a2Dir, b), NOT_NOW);
  const took = a1.clock.now() - start;
  assert.ok(took >= 60_000 && took < 62_000, `Desk waited ${took} ms for it`);
  starts(one, a1Dir, { open: async () => { throw new WorkforceError('unavailable', 'It does not start.'); } });
  starts(two, a2Dir, { open: async (input) => { await two.run(two.dir(input.id)); } });
  assert.ok('grant' in await phone.tap(one, a1Dir, b), 'Laptop has it, and it starts there');
  assert.deepEqual(listed(two.dev('company-2'), 'phone'), ['Pixel']);
});
