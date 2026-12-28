// "Add to this device" (CEO 23.12.2026; runtime/remote/company-offers.ts): a company made on one device of the person is only an
// offer on their others; one tap brings the device in, as one entry; one of which nobody can say who took it out needs an
// Accept while other people are in the company (who took it out: own-removals.test.ts); nobody else's device is offered or given anything. Two made-up PCs and a phone (account-rig.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { folderOf } from '../../../src/shared/model/companies.ts';
import { merged } from '../../../src/runtime/remote/company-offers.ts';
import { approvedPc, FOLLOW_FILE, followHere, grantForPc, takeFollow, takePc, type Here } from '../../../src/runtime/remote/profile-pc.ts';
import { takeLock } from '../../../src/runtime/remote/follow-lock.ts';
import { linkKindOf } from '../../../src/runtime/company/index.ts';
import { codeLink } from '../../../src/shared/company/index.ts';
import { localProfile, profileLogins } from '../../../src/runtime/root/profiles.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { phoneScope } from '../../../src/runtime/devices/phones/scope.ts';
import { ownWord } from '../../../src/runtime/rpc/own-word.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { FIRST, OWNER, Phone, SHOP, WINERY, accept, handlers, hasMark, listed, loopback, memberPcs, owner, share, tmp, twoPcs, withBea, Pc } from './account-rig.ts';
import { phoneKeys } from './phone.ts';
import { codeFor, settle, type Dev } from './rig.ts';
import { KEYS, NUMBER, addOf } from './same-number.ts';

const pub = (seed: number) => b64url(Buffer.alloc(32, seed));
const newPc = (seed: number) => ({ id: `dev_pcnew00000${seed}`, pub: pub(seed), kind: 'pc' as const, addresses: [], name: 'Notebook' });
const refused = /cannot take/;
const OTHER_CEO = /belongs to another CEO/;
const NOT_NOW = /could not be added now/;
const here = (pc: Pc, dir: string): Here => { const dev = pc.devs.get(dir)!; return { app: pc.app(dir), db: dev.db, numbers: dev.numbers }; };
/** The id of the folder here that holds the company `key`. */
const idOf = (pc: Pc, key: string): string => pc.ids().find((id): id is string => id !== null && pc.key(id) === key)!;

// ---------------------------------------------------------------- the person's other PC

test('a company of the person comes to their other PC only as an offer; one tap adds it, as one entry of the same person', async () => {
  const { one, two, a1, b1, a2Dir, b, c } = await twoPcs('tap');
  assert.deepEqual([two.ids(), two.opened], [[null], []], 'nothing came by itself');
  assert.deepEqual(await two.list(a2Dir), {
    [SHOP]: { key: b, name: SHOP, on: 'Desk' }, [WINERY]: { key: c, name: WINERY, on: 'Desk' },
  }, 'the name, the picture and the device that has it – no more');
  assert.deepEqual(listed(b1, 'pc'), ['Desk'], 'and an offer lists nobody');

  assert.deepEqual(await two.offers(a2Dir).addHere(b), { ok: true, id: 'company-2' });
  await settle(20);
  assert.deepEqual(two.opened, [{ id: 'company-2', create: true, start: 'join', background: true }]);
  const dir = two.dir('company-2');
  assert.equal(localProfile(two.app(dir))?.id, localProfile(two.app(a2Dir))?.id, 'bound to the same local profile');
  assert.equal(existsSync(path.join(dir, FOLLOW_FILE)), false);
  const dev = two.dev('company-2');
  assert.deepEqual([dev.company.keys.pub(), dev.numbers.self()!.user], [b, 1]);
  assert.ok(b1.mesh.online(dev.identity.deviceId), 'linked with its company on the first PC');
  assert.deepEqual(listed(b1, 'pc'), ['Desk', 'Laptop']);
  assert.equal(b1.numbers.users().filter((user) => user.kind === 'human').length, 1, 'no second person');

  assert.deepEqual(Object.keys(await two.list(a2Dir)), [WINERY], 'what is here is not offered');
  await assert.rejects(two.offers(a2Dir).addHere(b), /None of your devices offers/);
  assert.equal(two.ids().length, 2);

  // one made later is an offer too, and the other way round
  await one.run(one.later('Studio'));
  await two.run(two.later('Garden'));
  assert.deepEqual(Object.keys(await two.list(a2Dir)), ['Studio', WINERY]);
  assert.deepEqual(Object.keys(await one.list(one.dir(null))), ['Garden']);
  a1.bus.emit('device.upserted', a1.repo.get(two.dev(null).identity.deviceId) as never);
  await settle(20);
  assert.deepEqual([one.ids().length, two.ids().length], [4, 3], 'each link-up asks, none brings');
});

test('a PC is asked for its offers once per link: again when another link takes over without an offline between, not at every change of its row', async () => {
  const { two, a1 } = await twoPcs('relink');
  const id = two.dev(null).identity.deviceId, call = a1.mesh.call.bind(a1.mesh);
  let asked = 0;
  a1.mesh.call = ((...args: Parameters<typeof call>) => { if (args[1] === 'account.offers') asked++; return call(...args); }) as typeof a1.mesh.call;
  const upserted = async () => { a1.bus.emit('device.upserted', a1.repo.get(id) as never); await settle(20); };
  await upserted();
  assert.equal(asked, 0, 'the same link');
  a1.bus.emit('link.up', { deviceId: id });
  await upserted();
  await upserted();
  assert.equal(asked, 1, 'a new one: the answer over the old one may be lost');
});

test('a company that was quit there starts for the tap; an older PC on the other side is offered nothing it would take by itself', async () => {
  const { one, two, a2Dir, c } = await twoPcs('sleeping');
  assert.deepEqual(await two.offers(a2Dir).addHere(c), { ok: true, id: 'company-2' });
  assert.deepEqual(one.opened, [{ id: 'company-3', background: true }]);
  await settle(20);
  assert.deepEqual(listed(one.dev('company-3'), 'pc'), ['Desk', 'Laptop']);

  const old = await twoPcs('older', { old: true });
  assert.deepEqual(await old.two.offers(old.a2Dir).forThisPc(), [], 'an older PC does not know the question');
  assert.ok(old.a2.mesh.online(old.a1.identity.deviceId), 'and stays linked');
  assert.deepEqual(await old.a1.mesh.call(old.a2.identity.deviceId, 'account.companies', { have: [] }), { companies: [] }, 'nor does it hear of one');
});

test('the PC that has it is off: the offer stays and says so', async () => {
  const { one, two, a2, a1, a2Dir, a1Dir, b, b1Dir } = await twoPcs('off');
  const phone = new Phone('Pixel');
  await phone.accepted(a2);
  assert.equal(Object.keys(await two.list(a2Dir)).length, 2);
  one.quit(a1Dir); one.quit(b1Dir);
  a2.mesh.revoke(a1.identity.deviceId);
  a2.repo.patch(a1.identity.deviceId, { revokedAt: undefined, status: 'offline' });
  assert.deepEqual((await two.list(a2Dir))[SHOP], { key: b, name: SHOP, on: 'Desk', off: true });
  await assert.rejects(two.offers(a2Dir).addHere(b), { message: `Offline now. Turn on Desk to add ${SHOP}.` });
  assert.deepEqual((await phone.list(two, a2Dir))[SHOP], { key: b, name: SHOP, on: 'Desk', off: true });
  assert.deepEqual(await phone.tap(two, a2Dir, b), { off: true, on: 'Desk' });
  assert.deepEqual(two.ids(), [null], 'nothing made for it');
});

test('a PC that deleted the company comes back with one tap; one taken out on another device needs an Accept when other people are in the company', async () => {
  const { world, one, two, b1, a2Dir, b } = await twoPcs('again');
  await two.offers(a2Dir).addHere(b);
  await settle(20);
  const first = two.dev('company-2').company.selfKey;
  await two.deleteHere(two.dir('company-2'), b1);
  assert.deepEqual(listed(b1, 'pc'), ['Desk']);
  assert.deepEqual((await two.list(a2Dir))[SHOP], { key: b, name: SHOP, on: 'Desk' });
  assert.ok('ok' in await two.offers(a2Dir).addHere(b));
  await settle(20);
  const dev = two.dev(idOf(two, b));
  assert.notEqual(dev.company.selfKey, first, 'a fresh key: the old one never comes back');
  assert.deepEqual(listed(b1, 'pc'), ['Desk', 'Laptop']);

  withBea(b1);
  b1.company.remove(dev.company.selfKey); // taken out on the first PC, and nobody says that its person did it
  two.stop(two.dir(idOf(two, b)));
  await settle();
  assert.deepEqual(listed(b1, 'pc'), ['Desk']);
  const code = b1.company.ids().myId!; // with it the window that joins need not ask who joins
  assert.deepEqual((await two.list(a2Dir))[SHOP], { key: b, name: SHOP, on: 'Desk', ask: true, code });
  const before = two.ids().length;
  const link = codeLink(code, b); // the request names the company it is for
  assert.deepEqual(await two.offers(a2Dir).addHere(b), { ask: true, code: link }, 'the tap asks');
  const raw = { company: b, device: { ...newPc(3), name: 'Laptop' }, mark: two.mark };
  await assert.rejects(two.dev(null).mesh.call(one.dev(null).identity.deviceId, 'account.grant', raw), 'and a changed app gets no grant');
  assert.deepEqual([listed(b1, 'pc'), two.ids().length], [['Desk'], before]);

  const asked = two.later('Joining');
  const joining = await two.run(asked, { setUp: false });
  await world.ask(joining, link);
  await accept(one, one.dir('company-2'));
  assert.equal(joining.remote.state().outgoing?.status, 'accepted');
  assert.deepEqual(listed(b1, 'pc'), ['Desk', 'Laptop'], 'one Accept there, and it is one entry again');

  for (const clock of new Set([b1.clock, joining.clock])) clock.advance(1_000);
  await two.deleteHere(asked, b1); // it goes by itself this time
  assert.deepEqual((await two.list(a2Dir))[SHOP], { key: b, name: SHOP, on: 'Desk' }, 'its last goodbye was its own: a tap again');
});

test('a PC that heard that it was removed keeps its folder and is offered the company again: the tap asks, one Accept adds it in a new folder', async () => {
  const { world, one, two, b1, a2Dir, b } = await twoPcs('removed-stays');
  await two.offers(a2Dir).addHere(b);
  await settle(20);
  const out = two.dev('company-2');
  withBea(b1);
  b1.company.remove(out.company.selfKey);
  await settle();
  assert.deepEqual(Object.keys(await two.list(a2Dir)), [WINERY], 'as long as it has not heard it, the company counts as here');
  const removal = b1.company.state.removals().find((entry) => entry.key === out.company.selfKey)!;
  setRemovedHere(out.db, removal, out.clock.now()); // as company/removed.ts does (removed-pc.test.ts)
  const code = b1.company.ids().myId!;
  assert.deepEqual((await two.list(a2Dir))[SHOP], { key: b, name: SHOP, on: 'Desk', ask: true, code });
  assert.deepEqual(await two.offers(a2Dir).addHere(b), { ask: true, code: codeLink(code, b) });

  const joining = await two.run(two.later('Joining'), { setUp: false });
  await world.ask(joining, codeLink(code, b));
  await accept(one, one.dir('company-2'));
  assert.equal(joining.remote.state().outgoing?.status, 'accepted');
  assert.deepEqual(listed(b1, 'pc'), ['Desk', 'Laptop']);
  assert.notEqual(joining.company.selfKey, out.company.selfKey, 'a device key of its own: the old removal is not about it');
  assert.deepEqual(Object.keys(await two.list(a2Dir)), [WINERY], 'here again, so no offer');
  assert.deepEqual([two.ids().includes('company-2'), hasMark(two, 'company-2'), out.company.keys.pub()], [true, false, b], 'the folder of before stays as it was, until the person deletes it');
});

test('a company that did not run says only at the tap that it took this PC out: then the tap asks, and no empty folder stays', async () => {
  const { one, two, b1, a2Dir, b, b1Dir } = await twoPcs('asleep-out');
  await two.offers(a2Dir).addHere(b);
  await settle(20);
  withBea(b1);
  b1.company.remove(two.dev('company-2').company.selfKey);
  const code = b1.company.ids().myId!;
  two.stop(two.dir('company-2'));
  one.quit(b1Dir);
  assert.deepEqual((await two.list(a2Dir))[SHOP], { key: b, name: SHOP, on: 'Desk' });
  assert.deepEqual(await two.offers(a2Dir).addHere(b), { ask: true, code: codeLink(code, b) });
  assert.deepEqual(two.ids(), [null]);
});

test('the request of a tap goes to the company that was tapped, also when another one has its number', async () => {
  const { world, two, a1, a2Dir } = await twoPcs('one-number');
  const devs = [await addOf(world, 0, 'Shelf', 'http://10.0.3.1:47812'), await addOf(world, 1, 'Stand', 'http://10.0.3.2:47812')] as const;
  a1.mesh.register('account.offers', async () => ({ offers: [{ key: KEYS[1], name: 'Studio', ask: true, code: NUMBER }] }), ['ceo']);
  const tap = await two.offers(a2Dir).addHere(KEYS[1]!);
  assert.deepEqual(tap, { ask: true, code: codeLink(NUMBER, KEYS[1]) });
  const joining = await two.run(two.later('Joining'), { setUp: false });
  const out = await joining.remote.connect({ code: (tap as { code: string }).code });
  await settle();
  assert.deepEqual([out.deviceId, out.check], [devs[1].identity.deviceId, undefined], 'found without anything to type');
  assert.deepEqual(devs.map((dev) => dev.remote.state().incoming.length), [0, 1]);
});

// ---------------------------------------------------------------- who else

test('an invited person and a second CEO are offered nothing and get nothing, on their PC and on their phone', async () => {
  for (const [label, input] of [['invited', { as: 'Bea' }], ['ceo', { ceo: 'Bea' }]] as const) {
    const { one, two, a1, b1, a2, a1Dir, a2Dir, b } = await twoPcs(`who-${label}`, input);
    const bea = a1.numbers.users().find((user) => user.name === 'Bea')!;
    assert.equal(a1.numbers.deviceByKey(a2.company.selfKey)?.user, bea.n, 'her PC');
    if (label === 'ceo') assert.equal(bea.role, 'ceo');
    assert.deepEqual(await two.offers(a2Dir).forThisPc(), [], label);
    assert.deepEqual(await one.offers(a1Dir).forThisPc(), [], 'nor is his PC offered hers');
    for (const method of ['account.offers', 'account.phone', 'account.grant', 'account.repeatPc', 'account.companies']) {
      await assert.rejects(a2.mesh.call(a1.identity.deviceId, method, { company: b, device: newPc(1) }), /does not run/, `${label}: a link of another person does not even reach ${method}`);
    }

    // her phone on his PC, listed as hers
    const phone = new Phone('Fold');
    await phone.accepted(a2); // her own PC admits it for her
    share(a2, a1);
    const row = a1.numbers.deviceByKey(Phone.pub(phone.keys.get(a1.company.keys.pub()!)!));
    assert.equal(row?.user, bea.n);
    assert.deepEqual(await phone.list(two, a2Dir), {});
    if (a1.repo.list().some((record) => record.publicKey === row!.key)) {
      assert.deepEqual(await phone.list(one, a1Dir), {});
      assert.ok('error' in await phone.tap(one, a1Dir, b));
    }
    assert.ok('error' in await phone.tap(two, a2Dir, b));
    assert.deepEqual([listed(b1, 'pc'), listed(b1, 'phone')], [['Desk'], []], `${label}: nobody came in`);
  }
});

test('whose a PC is, the list says at every question, whatever its link still counts as: listed as another person\'s it is offered nothing and gets nothing', async () => {
  const { one, two, a1, b1, a2, a1Dir, a2Dir, b } = await twoPcs('who-list');
  const phone = new Phone('Pixel');
  await phone.accepted(a2);
  share(a2, a1);
  const ask = (method: string, params: object = {}) => a2.mesh.call(a1.identity.deviceId, method, params);
  assert.equal((await ask('account.offers') as { offers: unknown[] }).offers.length, 2);
  assert.ok(SHOP in await phone.list(two, a2Dir), 'its own person\'s: offered, to the phone on it too');

  const owner1 = a1.numbers.user(1)!;
  a1.numbers.put({ list: 'users', entry: { ...owner1, n: 77, name: 'Bea', ref: 'per_bea0000000' } });
  a1.numbers.put({ list: 'devices', entry: { ...a1.numbers.deviceByKey(a2.company.selfKey)!, user: 77 } });
  assert.equal(a1.numbers.deviceByKey(a2.company.selfKey)?.user, 77);
  assert.equal(linkKindOf(a1.db, a2.company.selfKey), 'ceo', 'the link still counts as his own');
  await assert.rejects(ask('account.offers'), OTHER_CEO);
  await assert.rejects(ask('account.grant', { company: b, device: { ...newPc(4), name: 'Laptop' } }), OTHER_CEO);
  assert.ok('error' in await phone.tap(two, a2Dir, b), 'nor does a phone that asks through it');
  assert.deepEqual(await one.offers(a1Dir).forThisPc(), [], 'and it is not asked for its companies');
  assert.deepEqual([listed(b1, 'pc'), listed(b1, 'phone')], [['Desk'], []]);
});

test('a PC or phone another person\'s device let in under a member\'s name sees none of that member\'s other companies and can add none', async () => {
  const { desk, laptop, first, shop, lap, firstDir, lapDir, b } = await memberPcs('placed');
  const key = lap.company.selfKey;
  const me = first.numbers.self()!.user;
  assert.deepEqual([first.numbers.user(me)?.role, first.numbers.deviceByKey(key)?.user], ['member', me], 'the CEO\'s PC put it on the member\'s list as theirs');
  assert.ok(lap.mesh.online(first.identity.deviceId), 'and it is linked with the member\'s PC');
  const ask = (method: string, params: object = {}) => lap.mesh.call(first.identity.deviceId, method, params);
  const tap = () => ask('account.grant', { company: b, device: { ...newPc(5), name: 'Laptop' } });
  const nobody = () => assert.deepEqual([listed(shop, 'pc'), listed(shop, 'phone')], [['Desk'], []]);
  assert.deepEqual(await ask('account.offers'), { offers: [] });
  assert.deepEqual(await laptop.offers(lapDir).forThisPc(), []);
  await assert.rejects(tap(), refused);

  // nor a phone, over that PC or on its own link with the member's PC
  const phone = new Phone('Fold');
  await phone.accepted(lap);
  share(lap, first);
  const row = first.numbers.deviceByKey(Phone.pub(phone.keys.get(lap.company.keys.pub()!)!))!;
  assert.equal(row.user, me);
  assert.ok('error' in await phone.tap(laptop, lapDir, b));
  if (!first.repo.list().some((record) => record.publicKey === row.key)) {
    first.repo.upsert({ id: row.ref!, name: row.name, kind: 'phone', role: 'client', fingerprint: '', publicKey: row.key, addresses: [], caps: {}, status: 'online', self: false, pairedAt: 1 });
  }
  assert.deepEqual(await phone.list(desk, firstDir), {});
  assert.ok('error' in await phone.tap(desk, firstDir, b));
  nobody();

  // what the member says on this PC about it counts, either way
  const word = (mine: boolean) => new KvRepo(first.db).set('plan-pc', key, mine, 1);
  word(false);
  assert.deepEqual(await ask('account.offers'), { offers: [] });
  await assert.rejects(tap(), refused);
  nobody();
  word(true);
  assert.deepEqual(Object.keys(await laptop.list(lapDir)), [SHOP]);
  assert.ok('ok' in await laptop.offers(lapDir).addHere(b));
  await settle(20);
  assert.deepEqual(listed(shop, 'pc'), ['Desk', 'Laptop']);
});

test('"It is mine" and an Accept prove a device in the window or on a phone proven there, not on one that is only listed', async () => {
  const { world, desk, laptop, first, shop, lap, firstDir, lapDir, b } = await memberPcs('phone-word');
  const lapKey = lap.company.selfKey;
  const services = {
    db: first.db, numbers: first.numbers, host: { app: desk.app(firstDir) },
    accounts: { planPc: (device: string, mine: boolean) => new KvRepo(first.db).set('plan-pc', first.repo.list().find((row) => row.id === device)!.publicKey!, mine, 1) },
  };
  const as = (scope: object, method: string, params: object) => handlers.get(method)!.handler(params as never, { scope, services, extras: { remote: first.remote } } as never);
  /** The phone's row on the member's PC, linked with it as its own person's (devices/phones/scope.ts). */
  const linked = (phone: Phone, at: Dev) => {
    const row = first.numbers.deviceByKey(Phone.pub(phone.keys.get(at.company.keys.pub()!)!))!;
    if (!first.repo.list().some((record) => record.publicKey === row.key)) {
      first.repo.upsert({ id: row.ref!, name: row.name, kind: 'phone', role: 'client', fingerprint: '', publicKey: row.key, addresses: [], caps: {}, status: 'online', self: false, pairedAt: 1 });
    }
    const scope = phoneScope({ db: first.db, numbers: () => first.numbers }, phone.idIn(first));
    assert.equal(scope?.kind, 'device', 'it works there as the member');
    return scope!;
  };
  const lapId = first.repo.list().find((row) => row.publicKey === lapKey)!.id;
  const nothing = async (why: string) => {
    assert.deepEqual(await laptop.offers(lapDir).forThisPc(), [], why);
    await assert.rejects(lap.mesh.call(first.identity.deviceId, 'account.grant', { company: b, device: { ...newPc(5), name: 'Laptop' } }), refused, why);
    assert.deepEqual(listed(shop, 'pc'), ['Desk'], why);
  };
  /** What a new PC is offered that asks the member's PC to join, by its person's My ID, once `scope` accepted it. */
  const acceptedBy = async (scope: object, name: string, host: string) => {
    const pc = new Pc(world, `phone-word-${name}`, name, host);
    const dir = pc.folder(null);
    profileLogins(pc.app(dir));
    const dev = await pc.run(dir, { setUp: false });
    await settle();
    await world.ask(dev, first.company.ids().myId!);
    const { id } = first.remote.state().incoming[0]!;
    await as(scope, 'remote.decide', { id, accept: true, code: codeFor(first, id) });
    await settle(20);
    assert.equal(dev.remote.state().outgoing?.status, 'accepted');
    return Object.keys(await pc.list(dir));
  };

  const placed = new Phone('Fold');
  await placed.accepted(lap); // under the member's name, as when the CEO's PC lets it in
  share(lap, first);
  const theirs = linked(placed, lap);
  await assert.rejects(async () => as(theirs, 'accounts.planPc', { device: lapId, mine: true }), /in Autark's window on this PC/);
  await nothing('its "It is mine"');
  assert.deepEqual(await acceptedBy(theirs, 'Notebook', 'http://10.0.1.8'), [], 'its Accept lets a PC in, but proves nothing');

  // a phone the member let in on that PC speaks for them, as the window does
  const own = new Phone('Pixel');
  await own.accepted(first);
  const mine = linked(own, first);
  assert.deepEqual(await acceptedBy(mine, 'Mini', 'http://10.0.1.9'), [SHOP]);
  await as(mine, 'accounts.planPc', { device: lapId, mine: true });
  assert.deepEqual(Object.keys(await laptop.list(lapDir)), [SHOP]);
  await as(theirs, 'accounts.planPc', { device: lapId, mine: false }); // "Not mine" only takes away
  await nothing('"Not mine"');
});

test('a phone whose row has no key, from an old version, speaks for the only CEO, not for a member; a browser without one never', async () => {
  const { a1 } = await twoPcs('no-key');
  const { first } = await memberPcs('no-key-member');
  const said = (dev: Dev, id = 'dev_oldphone00000001') => ownWord({ scope: { kind: 'device', deviceId: id }, services: { db: dev.db, numbers: dev.numbers } } as never);
  for (const dev of [a1, first]) dev.repo.upsert({ id: 'dev_oldphone00000001', name: 'Old', kind: 'phone', role: 'client', fingerprint: '', addresses: [], caps: {}, status: 'online', self: false, pairedAt: 1 });
  a1.repo.upsert({ id: 'dev_oldbrowser000001', name: 'Old tab', kind: 'browser', role: 'client', fingerprint: '', addresses: [], caps: {}, status: 'online', self: false, pairedAt: 1 });
  assert.deepEqual([said(a1), said(first), said(a1, 'dev_nowhere'), said(a1, 'dev_oldbrowser000001')], [true, false, false, false]);
});

test('a member who pressed Accept on their own PC gets their companies on the new one, until they say "Not mine"', async () => {
  const { desk, laptop, first, shop, lap, firstDir, lapDir, b } = await memberPcs('accepted', { own: true });
  assert.equal(first.numbers.user(first.numbers.self()!.user)?.role, 'member');
  assert.deepEqual(Object.keys(await laptop.list(lapDir)), [SHOP]);
  new KvRepo(first.db).set('plan-pc', lap.company.selfKey, false, 1);
  assert.deepEqual(await laptop.offers(lapDir).forThisPc(), []);
  new KvRepo(first.db).delete('plan-pc', lap.company.selfKey);
  // the same PC joins again with its key, let in by an Accept that is not the member's own: their earlier one still counts
  const row = first.numbers.deviceByKey(lap.company.selfKey)!;
  await (first.remote as unknown as { link(input: object): Promise<unknown> }).link({ kind: 'personal', user: row.user, info: { id: row.ref, name: row.name, kind: 'pc', pub: row.key, addresses: [] } });
  assert.deepEqual(Object.keys(await laptop.list(lapDir)), [SHOP]);
  assert.ok('ok' in await laptop.offers(lapDir).addHere(b));
  await settle(20);
  assert.deepEqual(listed(shop, 'pc'), ['Desk', 'Laptop']);

  // their phone, let in on that PC: offered there, and once in the other company it is known there too
  const phone = new Phone('Pixel');
  await phone.accepted(first);
  assert.deepEqual(Object.keys(await phone.list(desk, firstDir)), [SHOP]);
  assert.ok('grant' in await phone.tap(desk, firstDir, b));
  assert.deepEqual(listed(shop, 'phone'), ['Pixel']);
});

test('a company of another person that shares the profile by mistake is not offered: both must name one person', async () => {
  const { b1 } = await twoPcs('name');
  const stands = (person: string) => b1.remote.standing(person, { kind: 'pc', name: 'Laptop' }, { vouched: true });
  assert.deepEqual([stands('Isa'), stands(''), stands(' alex  LANE')], [undefined, undefined, { as: 'tap' }]);
  const { one, two, a2Dir, b, b1Dir } = await twoPcs('name-isa', { shopOf: 'Isa' });
  assert.deepEqual(Object.keys(await two.list(a2Dir)), [WINERY]);
  await assert.rejects(two.offers(a2Dir).addHere(b), /None of your devices offers/);
  one.quit(b1Dir);
  assert.deepEqual(Object.keys(await two.list(a2Dir)), [WINERY], 'nor while it does not run: its name stays with its person');
});

// ---------------------------------------------------------------- the phone

test('a phone adds a company of the PC it is linked to, and through it one of the other PC: one tap, one entry each', async () => {
  const { one, two, a1, a2, b1, a1Dir, a2Dir, b } = await twoPcs('phone');
  const garden = await two.run(two.later('Garden'));
  const g = garden.company.keys.pub()!;
  const phone = new Phone('Pixel');
  await phone.accepted(a1);
  share(a1, a2);
  assert.deepEqual([listed(b1, 'phone'), listed(garden, 'phone')], [[], []], 'the Accept brought it into this company only');
  assert.deepEqual(Object.entries(await phone.list(one, a1Dir)).map(([name, offer]) => [name, offer.on, offer.ask]), [['Garden', 'Laptop', undefined], [SHOP, 'Desk', undefined], [WINERY, 'Desk', undefined]]);

  const keys = phoneKeys();
  const added = await phone.tap(one, a1Dir, b, keys) as { grant: { company: { key: { pub: string } }; me: { user: number }; phone: { deviceId: string } } };
  assert.deepEqual([added.grant.company.key.pub, added.grant.me.user], [b, 1]);
  assert.deepEqual(listed(b1, 'phone'), ['Pixel']);
  const again = await phone.tap(one, a1Dir, b, keys) as typeof added; // the answer got lost
  assert.deepEqual([again.grant.phone, listed(b1, 'phone')], [added.grant.phone, ['Pixel']], 'the same place again');

  const far = await phone.tap(one, a1Dir, g) as typeof added;
  assert.equal(far.grant.company.key.pub, g);
  assert.deepEqual([listed(garden, 'phone'), garden.numbers.devices().find((row) => row.kind === 'phone')?.user], [['Pixel'], 1]);
  const other = await phone.tap(two, a2Dir, b) as typeof added; // over its link with the other PC of that company
  assert.equal(other.grant.company.key.pub, b, 'its fresh key takes the place of the entry once it links: one-entry.test.ts');
});

test('only the phone itself adds a company to it: a key signed by another, for another key or another company brings nobody in', async () => {
  const { one, a1, a2, b1, a1Dir, b, c } = await twoPcs('forged');
  const phone = new Phone('Pixel');
  await phone.accepted(a1);
  await settle(30);
  for (const forge of [{ by: phoneKeys() }, { pub: pub(9) }, { company: c }]) assert.deepEqual(await phone.tap(one, a1Dir, b, phoneKeys(), forge), { error: 'This phone cannot add companies here.' });
  // the person's other PC, with a changed app: it names the phone, but has no signature of it
  const listedKey = Phone.pub(phone.keys.get(a1.company.keys.pub()!)!);
  const answer = await a2.mesh.call(a1.identity.deviceId, 'account.phone', { company: b, phone: listedKey, device: { pub: pub(9) }, sig: b64url(Buffer.alloc(64, 1)) });
  assert.match((answer as { error: string }).error, NOT_NOW);
  assert.deepEqual(listed(b1, 'phone'), []);
  await phone.tap(one, a1Dir, b);
  const known = b1.numbers.devices().find((row) => row.kind === 'phone')!.key;
  assert.deepEqual(await one.offers(a1Dir).addToPhone(phone.idIn(a1), { company: b, device: { pub: listedKey }, sig: 'x' }), { error: 'This phone cannot add companies here.' }, 'nor with the key of its link');
  assert.equal(b1.numbers.deviceByKey(known)?.user, 1);
});

test('a phone that deleted the company taps it back; one that was taken out of a company with other people asks, by its key, by its mark and by its name', async () => {
  const { one, a1, b1, a1Dir, b } = await twoPcs('phone-out');
  const phone = new Phone('Pixel');
  await phone.accepted(a1);
  await phone.tap(one, a1Dir, b);
  const row = () => b1.numbers.devices().find((device) => device.kind === 'phone')!;
  const { goneText } = await import('../../../src/shared/company/index.ts');
  const { sign } = await import('node:crypto');
  const goodbye = (keys = phone.keys.get(b)!) => {
    const body = { ref: row().ref!, key: Phone.pub(keys), at: b1.clock.now() };
    return { ...body, sig: b64url(sign(null, Buffer.from(goneText(body)), keys.privateKey)) };
  };
  const gone = goodbye();
  assert.equal(await b1.company.takeGone([gone]), 1);
  assert.deepEqual(listed(b1, 'phone'), []);
  assert.ok('grant' in await phone.tap(one, a1Dir, b), 'it went by itself: one tap');
  await b1.company.takeGone([gone]); // the first goodbye again, late
  assert.deepEqual(listed(b1, 'phone'), ['Pixel'], 'a late record ends the old entry only');

  b1.clock.advance(60_000);
  withBea(b1);
  b1.company.remove(row().key);
  const code = b1.company.ids().companyId!;
  assert.deepEqual((await phone.list(one, a1Dir))[SHOP].ask, true);
  assert.deepEqual(await phone.tap(one, a1Dir, b), { ask: true, code });
  const stands = (device: { name: string; key?: string; mark?: string }) => b1.remote.standing(OWNER, { kind: 'phone', ...device }, { vouched: true })?.as;
  assert.equal(stands({ name: 'Renamed', mark: phone.mark }), 'accept', 'its mark');
  assert.equal(stands({ name: 'pixel', mark: pub(50) }), 'accept', 'its name with a mark nobody knows');
  assert.equal(stands({ name: 'Renamed' }), 'accept', 'and an app that says nothing about itself');
  assert.equal(stands({ name: 'Tablet', mark: pub(51) }), 'tap', 'another phone of the person was never here');
  // the offers of the other company turned the tap into a question; this company gives no place on their word alone either
  const place = b1.remote.linkPhone({ id: 'dev_phoneagain001', pub: pub(52), kind: 'phone', addresses: [], name: 'Pixel' }, { person: OWNER }, { mark: phone.mark });
  await assert.rejects(place, /cannot link/);
  assert.deepEqual(listed(b1, 'phone'), []);

  b1.clock.advance(60_000);
  await phone.accepted(b1); // the Accept
  assert.deepEqual(listed(b1, 'phone'), ['Pixel']);
  b1.clock.advance(60_000);
  await b1.company.takeGone([goodbye()]);
  assert.ok('grant' in await phone.tap(one, a1Dir, b), 'let in again, it counts by how it went last');
});

test('a company that names nobody here as the person, or refuses, is left out; a removed phone hears nothing', async () => {
  const { one, a1, b1, a1Dir, b } = await twoPcs('left-out');
  const phone = new Phone('Pixel');
  await phone.accepted(a1);
  b1.findable = false; // it admits nobody now
  assert.deepEqual(Object.keys(await phone.list(one, a1Dir)), [WINERY]);
  assert.match((await phone.tap(one, a1Dir, b) as { error: string }).error, NOT_NOW);
  b1.findable = true;
  a1.company.remove(Phone.pub(phone.keys.get(a1.company.keys.pub()!)!));
  await settle();
  assert.deepEqual(await phone.list(one, a1Dir), {});
  assert.ok('error' in await phone.tap(one, a1Dir, b));
  assert.deepEqual(listed(b1, 'phone'), []);
});

test('one entry per company: the device that is on, and the one that adds at once, come first', () => {
  const offer = (on: string, extra: object = {}) => ({ key: 'k', name: 'Acme', on, ...extra });
  assert.deepEqual(merged([[offer('A', { off: true })], [offer('B', { ask: true })], [offer('C')], [offer('D')]]), [offer('C')]);
  assert.deepEqual(merged([[{ ...offer('A'), name: 'Zoo' }], [{ ...offer('A'), key: 'l' }]]).map((one) => one.name), ['Acme', 'Zoo']);
});

// ---------------------------------------------------------------- the way of one tap between two PCs (profile-pc.ts)

test('an add whose answer was lost keeps its folder and uses it again', async () => {
  const { one, two, a2Dir, b, c, b1Dir } = await twoPcs('fails');
  loopback.linkFails = b1Dir; // it was offered, then its grant failed
  try { await assert.rejects(two.offers(a2Dir).addHere(b), NOT_NOW); } finally { loopback.linkFails = undefined; }
  assert.deepEqual(two.ids(), [null, 'company-2'], 'the answer might have been sent');
  assert.ok(!hasMark(two, 'company-2'));
  const original = two.dev('company-2').company.selfKey;

  const cannot = two.offers(a2Dir) as unknown as { deps: { remove?: unknown } };
  const { remove } = cannot.deps;
  delete cannot.deps.remove; // a host that cannot remove a company
  loopback.linkFails = b1Dir;
  try { await assert.rejects(two.offers(a2Dir).addHere(b), NOT_NOW); } finally { loopback.linkFails = undefined; cannot.deps.remove = remove; }
  const [, broken] = two.ids();
  assert.ok(existsSync(path.join(two.dir(broken), FOLLOW_FILE)), 'the folder keeps what it was made for');
  const opened = two.opened.length;
  assert.deepEqual(await two.offers(a2Dir).addHere(b), { ok: true, id: broken }, 'no third folder');
  assert.equal(two.opened.length, opened, 'it ran already');
  assert.ok(two.dev('company-2').company.selfKey === original, 'the same device, even after two unanswered tries');
  assert.ok(one.ids().length);

  two.busy = two.dir(broken); // its database cannot be read now: what it holds is unknown
  await assert.rejects(two.offers(a2Dir).addHere(c), /busy/);
  assert.equal(two.ids().length, 2, 'no second copy');
});

test('a company admits the other PC\'s new folder only as its own person\'s, with that person\'s name; a lost answer gives the same place', async () => {
  const { b1 } = await twoPcs('admit');
  const link = (seed: number, person = OWNER) => b1.remote.linkPc({ pc: newPc(seed), person });
  await assert.rejects(link(3, 'Isa'), /cannot link/);
  await assert.rejects(link(3, ''), /cannot link/);
  await assert.rejects(b1.remote.linkPc({ pc: { ...newPc(3), kind: 'phone' }, person: OWNER }), /cannot link/);
  const first = await link(3, ' alex  LANE') as { grant: { me: unknown }; holder: { pub: string } };
  assert.equal(first.holder.pub, b1.company.selfKey);
  const again = await link(3) as typeof first;
  assert.deepEqual(again.grant.me, first.grant.me, 'the same place again, no second row');
  assert.equal(b1.repo.list().filter((record) => record.publicKey === pub(3)).length, 1);
  assert.equal(b1.numbers.deviceByKey(pub(3))?.user, 1, 'the person\'s own PC');
  b1.company.remove(pub(3));
  await assert.rejects(link(3), /cannot link/, 'a key that was taken out never comes back');
});

test('a repeat request only recovers the existing active place of that same PC', async () => {
  const { a1, a2, b1, b } = await twoPcs('repeat-only');
  const pc = newPc(3);
  const repeat = (device = pc) => a2.mesh.call(a1.identity.deviceId, 'account.repeatPc', { company: b, device });
  await assert.rejects(repeat());
  assert.ok(!b1.numbers.deviceByKey(pc.pub));
  const first = await b1.remote.linkPc({ pc, person: OWNER });
  await assert.rejects(repeat({ ...pc, id: newPc(4).id }));
  const again = await repeat() as typeof first;
  assert.deepEqual((again.grant as { me: unknown }).me, (first.grant as { me: unknown }).me);
  assert.equal(b1.repo.list().filter((record) => record.publicKey === pc.pub).length, 1);
  b1.company.remove(pc.pub);
  await assert.rejects(repeat());
});

test('a forged, reused or stale ticket is refused, and the methods answer local runtimes only', async () => {
  const { one, two, a1, a2, a1Dir, a2Dir, b, b1Dir } = await twoPcs('tickets');
  const record = a1.repo.get(a2.identity.deviceId);
  const from = here(one, a1Dir);
  assert.throws(() => takePc('0'.repeat(64), 'company-2'), refused);
  let seen = '';
  await assert.rejects(grantForPc(from, record, { company: b, device: newPc(4) }, { ...one.checks, call: (async (dir: string, method: string, params: { ticket: string; folder: string }) => {
    assert.equal(method, 'profiles.linkPc');
    assert.equal(dir, b1Dir);
    seen = params.ticket;
    assert.throws(() => takePc(params.ticket, params.folder), refused, 'only the company it was handed to redeems it');
    assert.equal(takePc(params.ticket, 'company-2').pc.pub, pub(4));
    assert.throws(() => takePc(params.ticket, 'company-2'), refused, 'once');
    throw new Error('offline');
  }) as never }), /offline/);
  assert.throws(() => takePc(seen, 'company-2'), refused, 'stale');
  await assert.rejects(grantForPc(from, record, { company: b, device: { ...newPc(5), pub: a2.company.selfKey } }, one.checks), refused, 'not for the PC\'s own key');
  await assert.rejects(grantForPc(from, record, { company: b, device: { ...newPc(5), kind: 'phone' } }, one.checks), refused);
  a1.repo.patch(a2.identity.deviceId, { revokedAt: a1.clock.now(), status: 'revoked' });
  await assert.rejects(grantForPc(from, a1.repo.get(a2.identity.deviceId), { company: b, device: newPc(5) }, one.checks), refused, 'nor for a removed PC');
  const noCall = (async () => assert.fail('no call')) as never;
  await assert.rejects(approvedPc(one.app(b1Dir), seen, 'company-9', noCall), refused, 'an issuer that is no sibling');

  await assert.rejects(takeFollow('0'.repeat(64), 'company-2', newPc(6)), refused);
  const [folder] = [two.later(), two.later()]; // company-2 made for a company of the first PC, company-3 its sibling
  writeFileSync(path.join(folder, FOLLOW_FILE), JSON.stringify({ key: b, from: FIRST }));
  const self = newPc(7);
  const other = { grant: { company: { key: { pub: pub(8) } } }, holder: newPc(8) };
  await assert.rejects(followHere(two.app(folder), 't', 'company-3', self, noCall), refused, 'only from the sibling its mark names');
  await assert.rejects(followHere(two.app(folder), 't', FIRST, self, (async () => other) as never), refused, 'only a grant of the company it was made for');

  const device = { kind: 'pc', name: 'Laptop' };
  const params: Record<string, object> = { 'profiles.standing': { folder: 'company-2', person: OWNER, device }, 'profiles.takeFollow': { ticket: 't', folder: 'company-2', device: newPc(9) }, 'profiles.holds': { folder: 'company-2', person: OWNER, device: { ...device, key: pub(9) } } };
  for (const method of ['profiles.holds', 'profiles.removeDevice', 'profiles.takeRemoval', 'profiles.takePc', 'profiles.linkPc', 'profiles.repeatPc', 'profiles.takeFollow', 'profiles.followPc', 'profiles.standing', 'profiles.takePhone', 'profiles.linkLater', 'profiles.useLine', 'profiles.takeLine', 'profiles.handOver', 'profiles.takeLoad', 'profiles.undoLoad']) {
    await assert.rejects(async () => handlers.get(method)!.handler((params[method] ?? { ticket: 't', folder: 'company-2' }) as never, {
      scope: { kind: 'agent', agentId: 'agt_x' }, services: { host: { app: two.app(a2Dir) } }, extras: { remote: a2.remote },
    } as never), /Local runtimes only/, method);
  }
  const ask = (by: string) => handlers.get('profiles.standing')!.handler({ folder: by, person: OWNER, device } as never, {
    scope: owner, services: { host: { app: one.app(b1Dir) } }, extras: { remote: (one.devs.get(b1Dir) as Dev).remote },
  } as never);
  assert.deepEqual(await ask(folderOf({ id: null })), { as: 'tap' });
  await assert.rejects(async () => ask('company-9'), /cannot link/, 'only a sibling asks');
});

test('a lock a crash left is taken over once; a fresh one stays', () => {
  const file = path.join(tmp, 'follow-test.lock');
  writeFileSync(file, '1');
  assert.equal(takeLock(file), false, 'another company here follows now');
  const old = new Date(Date.now() - 21 * 60_000);
  utimesSync(file, old, old);
  assert.equal(takeLock(file), true);
  assert.equal(takeLock(file), false, 'now this one holds it');
  assert.deepEqual(readdirSync(tmp).filter((name) => name.startsWith('follow-test.lock.')), [], 'nothing left aside');
});
