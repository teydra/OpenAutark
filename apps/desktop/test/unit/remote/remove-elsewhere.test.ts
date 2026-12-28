// "Also remove it from these companies" (24.12.2026; runtime/remote/remove-elsewhere.ts): Remove asks which other companies
// of the person on this PC have the device or may have it, and with the box ticked it leaves the ones that do, each by its own
// rules. One test per case: with the box, without it, refused by one, a company that is closed, one that was restarted, PCs that
// give no answer; a phone and a PC; who is asked nothing; what a ticket is good for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { folderOf } from '../../../src/shared/model/companies.ts';
import { phoneScope } from '../../../src/runtime/devices/phones/scope.ts';
import { comesBack, stillIn } from '../../../src/ui/settings/connect-text.ts';
import { LOCAL_USERS_ON } from '../../../src/shared/model/local-user-picker.ts';
import { createLocalUser, usersApart } from '../../../src/runtime/root/local-users.ts';
import { createForLocalUser } from '../../../src/runtime/root/profiles.ts';
import { askElsewhere, FIRST, listed, loopback, OWNER, owner, Phone, pressRemove, SHOP, twoPcs, WINERY, withBea } from '../company/account-rig.ts';
import { settle, type Dev } from '../company/rig.ts';

const SHOP_FOLDER = folderOf({ id: 'company-2' });
const WINERY_FOLDER = folderOf({ id: 'company-3' });
const NOT_HERE = /Remove this device in the company you want it out of/;
const NOT_THEIRS = /Only its own person removes a device from their other companies too/;
/** Bea, signed in at this PC as a CEO of the company. */
const BEA = { kind: 'person', personId: 'per_bea0000000', deviceId: 'dev_beaphone000001', tokenId: 'tok_1', role: 'ceo', secure: true };

const phones = (...devs: Dev[]) => devs.map((dev) => listed(dev, 'phone'));
/** What a company of the person would say to the phone while another one vouches for it. */
const stands = (dev: Dev, phone: Phone) => dev.remote.standing(OWNER, {
  kind: 'phone', name: phone.name, key: Phone.pub(phone.keys.get(dev.company.keys.pub()!)!), mark: phone.mark,
}, { vouched: true })?.as;

/** The person's phone in the first company and in the shop on Desk; `winery`: that one runs too and has the phone as well. */
async function inBoth(label: string, winery = false) {
  const rig = await twoPcs(label);
  const phone = new Phone('Pixel');
  const c1 = winery ? await rig.one.run(rig.c1Dir) : undefined;
  if (winery) await settle(20);
  for (const dev of [rig.a1, rig.b1, ...(c1 ? [c1] : [])]) await phone.accepted(dev);
  return { ...rig, phone, c1: c1!, id: phone.idIn(rig.a1) };
}

test('Remove names the other companies of the person that have the phone, and the ones that may have it', async () => {
  const { one, a1Dir, b1, c1Dir, phone, id } = await inBoth('else-names');
  assert.deepEqual(await askElsewhere(one, a1Dir, id), { companies: [{ folder: SHOP_FOLDER, name: SHOP }], maybe: [WINERY] }, 'the winery is closed');

  const c1 = await one.run(c1Dir);
  await settle(20);
  assert.deepEqual(await askElsewhere(one, a1Dir, id), { companies: [{ folder: SHOP_FOLDER, name: SHOP }], maybe: [] }, 'it runs and does not have the phone');
  await new Phone('Old Pixel').accepted(c1);
  assert.deepEqual((await askElsewhere(one, a1Dir, id))!.maybe, [], 'nor with another phone of theirs, which it can tell apart');
  await phone.accepted(c1);
  assert.deepEqual((await askElsewhere(one, a1Dir, id))!.companies.map(({ name }) => name).sort(), [SHOP, WINERY]);

  b1.company.remove(Phone.pub(phone.keys.get(b1.company.keys.pub()!)!));
  await settle(20);
  assert.deepEqual((await askElsewhere(one, a1Dir, id))!.companies.map(({ name }) => name), [WINERY], 'one it was removed from is not named');
});

test("another user's company of the same name does not change what the person's own is called", async (t) => {
  usersApart.on = true;
  t.after(() => { usersApart.on = LOCAL_USERS_ON; });
  const { one, a1Dir, id } = await inBoth('else-namesake');
  const app = one.app(a1Dir);
  const other = createForLocalUser(app, { profileId: createLocalUser(app, 'Kim').id, company: SHOP });
  writeFileSync(path.join(one.dir(other), 'settings.json'), JSON.stringify({ profile: { name: 'Kim', company: SHOP } }));
  assert.equal(listCompanies(app).filter(({ label }) => label === SHOP).length, 2, 'both shops have their names on disk');
  assert.deepEqual((await askElsewhere(one, a1Dir, id))!.companies, [{ folder: SHOP_FOLDER, name: SHOP }]);
});

test('with the box the phone leaves both companies, and each keeps that its own person removed it', async () => {
  const { one, a1, b1, a1Dir, b1Dir, phone, id } = await inBoth('else-box');
  withBea(a1, b1);
  assert.deepEqual(await pressRemove(one, a1Dir, id, { companies: [SHOP_FOLDER] }), { ok: true });
  assert.deepEqual(phones(a1, b1), [[], []]);
  assert.deepEqual([stands(a1, phone), stands(b1, phone)], ['tap', 'tap'], 'though other people are in both');
  assert.deepEqual([await phone.list(one, a1Dir), await phone.list(one, b1Dir)], [{}, {}], 'but no company of theirs has it any more, so nothing is offered to it');
});

test('without the box it leaves this company only; the question says where it still is, and from there one tap brings it back', async () => {
  const { one, a1, b1, a1Dir, b1Dir, phone, id } = await inBoth('else-plain');
  withBea(a1, b1);
  const where = await askElsewhere(one, a1Dir, id);
  assert.equal(comesBack({ kind: 'phone', self: false }, where, false),
    'This phone is still in Side Shop. From there it can come back with one tap. It may be in Winery too. Look there: from there it could come back with one tap.');
  assert.deepEqual(await pressRemove(one, a1Dir, id), { ok: true });
  assert.deepEqual(phones(a1, b1), [[], ['Pixel']]);

  const added = await phone.tap(one, b1Dir, a1.company.keys.pub()!);
  assert.ok('grant' in added, 'no Accept');
  assert.deepEqual(phones(a1, b1), [['Pixel'], ['Pixel']]);
});

test('one company refuses: the phone still leaves the others, and the answer names the one it is still in', async () => {
  const { one, a1, b1, c1, a1Dir, b1Dir, id } = await inBoth('else-refused', true);
  loopback.refuses = b1Dir;
  try {
    const done = await pressRemove(one, a1Dir, id, { companies: [SHOP_FOLDER, WINERY_FOLDER] });
    assert.deepEqual(done, { ok: true, failed: [SHOP] });
    assert.equal(stillIn('Pixel', done.failed!).title, 'Pixel is still in Side Shop');
  } finally { delete loopback.refuses; }
  assert.deepEqual(phones(a1, b1, c1), [[], ['Pixel'], []]);
});

test('a company that was closed after the question is named as one it is still in', async () => {
  const { one, a1, b1, a1Dir, c1Dir, id } = await inBoth('else-closed', true);
  one.quit(c1Dir);
  assert.deepEqual(await pressRemove(one, a1Dir, id, { companies: [SHOP_FOLDER, WINERY_FOLDER] }), { ok: true, failed: [WINERY] });
  assert.deepEqual(phones(a1, b1), [[], []]);
});

test('a company that may not remove the device here leaves it in the others too', async () => {
  const { one, a1, b1, a1Dir, id } = await inBoth('else-first');
  a1.ownRemovals.remove = () => { throw new Error('This device may not remove another one.'); };
  await assert.rejects(pressRemove(one, a1Dir, id, { companies: [SHOP_FOLDER] }), /may not remove another one/);
  assert.deepEqual(phones(a1, b1), [['Pixel'], ['Pixel']]);
});

test('a phone is known by the mark another company kept, also after that one was restarted; after a restart of this company it is known again once it was linked', async () => {
  const { one, a1Dir, b1Dir, phone, id } = await inBoth('else-restart');
  const shop = { folder: SHOP_FOLDER, name: SHOP };
  const b1 = await one.restart(b1Dir);
  await settle(20);
  assert.deepEqual(await askElsewhere(one, a1Dir, id), { companies: [shop], maybe: [WINERY] }, 'the shop was restarted');

  const a1 = await one.restart(a1Dir);
  await settle(20);
  assert.deepEqual(await askElsewhere(one, a1Dir, id), { companies: [], maybe: [SHOP, WINERY] }, 'this company was: its row in the shop has another key, and nothing here says that it is the same phone');
  phone.linked(one, a1Dir);
  assert.deepEqual(await askElsewhere(one, a1Dir, id), { companies: [shop], maybe: [WINERY] }, 'the phone was linked since');
  assert.deepEqual(await pressRemove(one, a1Dir, id, { companies: [SHOP_FOLDER] }), { ok: true });
  assert.deepEqual(phones(a1, b1), [[], []]);
});

test('a phone taken out of the other company between the question and the yes is out there: nothing is reported', async () => {
  const { one, a1, b1, a1Dir, phone, id } = await inBoth('else-meanwhile');
  assert.deepEqual((await askElsewhere(one, a1Dir, id))!.companies.map(({ name }) => name), [SHOP]);
  b1.company.remove(Phone.pub(phone.keys.get(b1.company.keys.pub()!)!));
  await settle(20);
  assert.deepEqual(await pressRemove(one, a1Dir, id, { companies: [SHOP_FOLDER] }), { ok: true });
  assert.deepEqual(phones(a1, b1), [[], []]);
});

test('the person\'s other PCs that give no answer hold the question up for 7 s, and what the companies here said is kept', async (t) => {
  const { one, a1Dir, id } = await inBoth('else-silent');
  one.silent = true;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const turns = async () => { for (let i = 0; i < 50; i += 1) await new Promise((done) => { setImmediate(done); }); };
  let where: unknown = 'no answer yet';
  void askElsewhere(one, a1Dir, id).then((answer) => { where = answer; });
  await turns();
  t.mock.timers.tick(6_999); // longer than a PC is asked for its companies (company-offers.ts ASK_MS), so those that did answer still count
  await turns();
  assert.equal(where, 'no answer yet');
  t.mock.timers.tick(1);
  await turns();
  assert.deepEqual(where, { companies: [{ folder: SHOP_FOLDER, name: SHOP }], maybe: [WINERY] });
});

test('another PC has its own key in each company and says to none what it is: the question names them as ones to look in, and one told to remove it says that it did not', async () => {
  const { one, two, a1, b1, a2, a1Dir, a2Dir, b } = await twoPcs('else-pc');
  await two.offers(a2Dir).addHere(b);
  await settle(20);
  assert.deepEqual([listed(a1, 'pc'), listed(b1, 'pc')], [['Desk', 'Laptop'], ['Desk', 'Laptop']]);
  assert.notEqual(two.dev('company-2').company.selfKey, a2.company.selfKey);
  const id = a1.repo.list().find((row) => row.publicKey === a2.company.selfKey)!.id;
  const where = await askElsewhere(one, a1Dir, id);
  assert.deepEqual(where, { companies: [], maybe: [SHOP, WINERY] });
  assert.equal(comesBack({ kind: 'pc', self: false }, where, false), 'It may be in Side Shop and Winery too. Look there: from there it could come back with one tap.');
  assert.deepEqual(await pressRemove(one, a1Dir, id, { companies: [SHOP_FOLDER] }), { ok: true, failed: [SHOP] });
  assert.deepEqual([listed(a1, 'pc'), listed(b1, 'pc')], [['Desk'], ['Desk', 'Laptop']]);
});

test('the person has the box at their PC and on their own phone; another person or an agent has none and reaches no other company', async () => {
  const { one, a1, b1, a1Dir, phone, id } = await inBoth('else-who');
  withBea(a1, b1);
  const own = phoneScope({ db: a1.db, numbers: () => a1.numbers }, id)!;
  assert.deepEqual((await askElsewhere(one, a1Dir, id, own))!.companies.map(({ name }) => name), [SHOP], 'on the phone let in at this PC');

  for (const [who, scope] of [['another person', BEA], ['an agent', { ...owner, agentId: 'ag_1' }], ['a device nobody let in here', { kind: 'device', deviceId: 'dev_listedonly0001' }]] as const) {
    if ('agentId' in scope) await assert.rejects(askElsewhere(one, a1Dir, id, scope), /own step/, who); // rpc-guard.ts answers before the method does
    else assert.equal(await askElsewhere(one, a1Dir, id, scope), null, who);
    await assert.rejects(pressRemove(one, a1Dir, id, { companies: [SHOP_FOLDER], scope }), NOT_THEIRS, who);
    assert.deepEqual(phones(a1, b1), [['Pixel'], ['Pixel']], `${who}: nothing is removed`);
  }
  assert.deepEqual(await pressRemove(one, a1Dir, id, { scope: BEA }), { ok: true }, 'Bea removes it from her company');
  assert.deepEqual(phones(a1, b1), [[], ['Pixel']]);
  assert.equal(stands(a1, phone), 'accept');
});

test('a device of another person, this PC itself and a company of another person have no box', async () => {
  const mia = await twoPcs('else-mia', { as: 'Mia Berg' });
  const hers = mia.a1.repo.list().find((row) => row.publicKey === mia.a2.company.selfKey)!.id;
  assert.equal(await askElsewhere(mia.one, mia.a1Dir, hers), null);
  await assert.rejects(pressRemove(mia.one, mia.a1Dir, hers, { companies: [SHOP_FOLDER] }), NOT_HERE);
  assert.deepEqual(listed(mia.a1, 'pc'), ['Desk', 'Laptop'], 'it is not removed here either');

  const self = mia.a1.identity.deviceId;
  assert.equal(await askElsewhere(mia.one, mia.a1Dir, self), null);
  await assert.rejects(pressRemove(mia.one, mia.a1Dir, self, { companies: [SHOP_FOLDER] }));
  assert.deepEqual([listed(mia.a1, 'pc'), listed(mia.b1, 'pc')], [['Desk', 'Laptop'], ['Desk']]);

  const other = await twoPcs('else-shop', { shopOf: 'Bea' });
  const phone = new Phone('Pixel');
  for (const dev of [other.a1, other.b1]) await phone.accepted(dev);
  assert.deepEqual((await askElsewhere(other.one, other.a1Dir, phone.idIn(other.a1)))!.companies, []);
});

test('this PC itself is no device that another company here has, neither by its key there nor by what it says about itself', async () => {
  const { one, a1, b1, b1Dir, phone } = await inBoth('else-self');
  const shop = one.elsewhere(b1Dir);
  assert.equal(shop.holds(OWNER, { kind: 'pc', name: 'Desk', key: b1.company.selfKey }), false, 'by its key');
  assert.equal(shop.holds(OWNER, { kind: 'pc', name: 'Desk', key: a1.company.selfKey, mark: one.mark }), false, 'by its mark');
  assert.equal(shop.holds(OWNER, { kind: 'phone', name: phone.name, key: Phone.pub(phone.keys.get(a1.company.keys.pub()!)!), mark: phone.mark }), true, 'the phone is one');
});

test('a company removes a device for another one only on a ticket that one handed out for it, once', async () => {
  const { one, a1, b1, a1Dir, b1Dir, id } = await inBoth('else-ticket');
  const [first, shop] = [one.elsewhere(a1Dir), one.elsewhere(b1Dir)];
  await assert.rejects(shop.removeHere('0'.repeat(64), FIRST), NOT_HERE, 'a ticket nobody handed out');
  await assert.rejects(shop.removeHere('0'.repeat(64), 'company-9'), NOT_HERE, 'a company that is not here');
  assert.deepEqual(phones(b1), [['Pixel']]);

  const removeHere = shop.removeHere.bind(shop);
  let used = '';
  shop.removeHere = async (ticket, issuer) => {
    used = ticket;
    assert.throws(() => first.take(ticket, WINERY_FOLDER), NOT_HERE, 'it is for the shop');
    await removeHere(ticket, issuer);
    assert.throws(() => first.take(ticket, SHOP_FOLDER), NOT_HERE, 'it is used up');
  };
  assert.deepEqual(await pressRemove(one, a1Dir, id, { companies: [SHOP_FOLDER] }), { ok: true });
  assert.ok(used);
  assert.deepEqual(phones(a1, b1), [[], []]);
  await assert.rejects(removeHere(used, FIRST), NOT_HERE);
});

test('folders that are not companies of the person here are refused before anything is removed', async () => {
  const { one, a1, b1, a1Dir, id } = await inBoth('else-folder');
  for (const companies of [['company-9'], [SHOP_FOLDER, 'company-9'], [FIRST]]) {
    await assert.rejects(pressRemove(one, a1Dir, id, { companies }), NOT_HERE, companies.join());
  }
  assert.deepEqual(phones(a1, b1), [['Pixel'], ['Pixel']]);
});

test('a phone on hold waits here even when another company of the same person speaks for it', async () => {
  const { a1, phone, id } = await inBoth('else-held');
  const pub = Phone.pub(phone.keys.get(a1.company.keys.pub()!)!);
  assert.equal(stands(a1, phone), 'tap');
  a1.numbers.hold!(new Map([[pub, { ref: id }]]));
  assert.equal(stands(a1, phone), undefined);
  assert.equal(a1.remote.standing(OWNER, { kind: 'phone', name: phone.name, mark: phone.mark }, { vouched: true }), undefined);
  await assert.rejects(a1.remote.linkPhone({ kind: 'phone', name: phone.name, id, pub, addresses: [] }, { person: OWNER }), /cannot link/);
  a1.numbers.hold!(new Map());
  assert.equal(stands(a1, phone), 'tap');
});
