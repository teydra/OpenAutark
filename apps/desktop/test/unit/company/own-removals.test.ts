// Who took a device out decides how it comes back (company/own-removals.ts, remote/standing.ts; Stanislaus 24.12.2026 on his own
// phone that asked for an Accept: "That's my own phone"). A device its own person removed comes back with one tap from another
// company of theirs, up to a live row on every PC of the company; one that another person or an agent took out, or of which
// nobody can say who did while other people are in the company, asks for an Accept. The person's word reaches their other PCs
// and nobody else's, and an old removal that arrives late takes nobody out again. Remove with the box: remote/remove-elsewhere.test.ts.
// Owns: these assertions. Never: a phone that asks for itself (phone-back.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_NOTES, OWN_REMOVALS_METHOD, OwnRemovals } from '../../../src/runtime/company/own-removals.ts';
import { STATE_METHOD } from '../../../src/runtime/company/index.ts';
import { PC_WORD } from '../../../src/runtime/accounts/signer.ts';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { PeopleRepo } from '../../../src/runtime/people/repo.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { localAgentTurn, type ToolContext, type ToolOutput } from '../../../src/runtime/tools/types.ts';
import { silentLog } from '../devices/fakes.ts';
import { OWNER, Phone, SHOP, beaJoins, between, cut, linkUp, listed, pressRemove, removalWays, share, tower, twoPcs, withBea, type Pc } from './account-rig.ts';
import { phoneKeys } from './phone.ts';
import { settle, type Dev } from './rig.ts';

const MINUTE = 60_000;
type Rig = Awaited<ReturnType<typeof twoPcs>>;

const companyKey = (dev: Dev): string => dev.company.keys.pub()!;
const keyOf = (phone: Phone, dev: Dev): string => Phone.pub(phone.keys.get(companyKey(dev))!);
/** How the phone stands with this company when another company of its person speaks for it. */
const stands = (dev: Dev, phone: Phone): string | undefined =>
  dev.remote.standing(OWNER, { kind: 'phone', name: phone.name, key: keyOf(phone, dev), mark: phone.mark }, { vouched: true })?.as;
/** The PC as the member of the company `key` that runs on it. */
const inShop = (pc: Pc, key: string): Dev => [...pc.devs.values()].find((dev) => dev.company.keys.pub() === key)!;
const removalOf = (dev: Dev, key: string) => dev.company.state.removals().find((one) => one.key === key);
/** The removals noted there as the person's own. */
const notes = (dev: Dev) => new KvRepo(dev.db).get<Array<{ key: string; at: number }>>('company', 'own-removals') ?? [];

/** The person's phone in both of their companies; `at` holds its row in the first one, and every PC of that company lists it. */
async function withPhone(rig: Rig, at: Dev = rig.a1): Promise<Phone> {
  const phone = new Phone('Pixel');
  await phone.accepted(at);
  await phone.accepted(rig.b1);
  if (at !== rig.a1) share(at, rig.a1);
  if (at !== rig.a2) share(at, rig.a2);
  assert.deepEqual([listed(rig.a1, 'phone'), listed(rig.a2, 'phone'), listed(rig.b1, 'phone')], [['Pixel'], ['Pixel'], ['Pixel']]);
  return phone;
}
/** What the second company, in which the phone still is, offers it of the first. */
const offered = (rig: Rig, phone: Phone) => phone.offer(rig.one, rig.b1Dir, companyKey(rig.a1));
const asks = async (rig: Rig, phone: Phone, what: string): Promise<void> => {
  const code = rig.a1.company.ids().companyId!;
  const offer = await offered(rig, phone);
  assert.deepEqual([offer?.ask, offer?.code], [true, code], `${what}: the offer says that it asks`);
  assert.deepEqual(await phone.tap(rig.one, rig.b1Dir, companyKey(rig.a1)), { ask: true, code }, `${what}: the tap asks`);
  assert.deepEqual(listed(rig.a1, 'phone'), [], `${what}: nothing came in`);
};
const comesIn = async (rig: Rig, phone: Phone, what: string): Promise<void> => {
  const offer = await offered(rig, phone);
  assert.ok(offer && !offer.ask, `${what}: the offer adds at once`);
  assert.ok('grant' in await phone.tap(rig.one, rig.b1Dir, companyKey(rig.a1)), `${what}: one tap`);
  share(rig.a1, rig.a2);
  rig.a1.company.broadcast(); // the old removal once more, to a PC that has the new row
  rig.a2.company.broadcast();
  await settle(20);
  share(rig.a2, rig.a1);
  assert.deepEqual([listed(rig.a1, 'phone'), listed(rig.a2, 'phone')], [['Pixel'], ['Pixel']], `${what}: in, on both PCs`);
};

// ---------------------------------------------------------------- the person's own removal

for (const how of ['pressed Remove', 'is the only person there'] as const) {
  test(`a phone comes back with one tap where its person ${how}, and is in on both PCs`, async () => {
    const rig = await twoPcs(`own-phone-${how.length}`);
    const phone = await withPhone(rig);
    if (how === 'pressed Remove') await pressRemove(rig.one, rig.a1Dir, phone.idIn(rig.a1));
    else rig.a1.company.remove(keyOf(phone, rig.a1)); // no word of a person goes with it
    await settle();
    assert.deepEqual([listed(rig.a1, 'phone'), listed(rig.a2, 'phone')], [[], []], 'out on both PCs');
    await comesIn(rig, phone, how);
  });

  test(`a PC comes back with one tap where its person ${how}, and is in on both PCs`, async () => {
    const { one, two, b1, b1Dir, a2Dir, b } = await twoPcs(`own-pc-${how.length}`);
    await two.offers(a2Dir).addHere(b);
    await settle(20);
    const laptop = inShop(two, b);
    const before = laptop.company.selfKey;
    if (how === 'pressed Remove') {
      withBea(b1);
      await pressRemove(one, b1Dir, laptop.identity.deviceId);
    } else b1.company.remove(before);
    two.stop(two.dir('company-2'));
    await settle();
    assert.deepEqual(listed(b1, 'pc'), ['Desk']);
    assert.deepEqual((await two.list(a2Dir))[SHOP], { key: b, name: SHOP, on: 'Desk' }, 'no question');
    assert.ok('ok' in await two.offers(a2Dir).addHere(b));
    await settle(20);
    const again = inShop(two, b);
    assert.notEqual(again.company.selfKey, before, 'under a key of its own');
    b1.company.broadcast(); // the old removal reaches it too
    await settle();
    assert.deepEqual([listed(b1, 'pc'), listed(again, 'pc')], [['Desk', 'Laptop'], ['Desk', 'Laptop']]);
    assert.ok(b1.mesh.online(again.identity.deviceId), 'and linked');
  });
}

test('with other people in the company one tap brings back what its person removed at the PC that answers', async () => {
  const rig = await twoPcs('own-among-others');
  const phone = await withPhone(rig);
  withBea(rig.a1, rig.a2);
  await pressRemove(rig.one, rig.a1Dir, phone.idIn(rig.a1));
  assert.equal(stands(rig.a1, phone), 'tap');
  await comesIn(rig, phone, 'pressed at this PC');
});

test('pressed at the person\'s other PC: an Accept until this one heard that it was them, then one tap', async () => {
  const rig = await twoPcs('own-other-pc');
  const phone = await withPhone(rig, rig.a2);
  withBea(rig.a1, rig.a2);
  const link = between(rig.a2, ({ method, params }) => (method === OWN_REMOVALS_METHOD ? cut() : params));
  await pressRemove(rig.two, rig.a2Dir, phone.idIn(rig.a2));
  assert.deepEqual(listed(rig.a1, 'phone'), [], 'the removal itself arrived');
  assert.ok(link.calls.some((call) => call.method === OWN_REMOVALS_METHOD), 'it was told, and did not get there');
  await asks(rig, phone, 'before the word');
  link.undo();
  await linkUp(rig.a2, rig.a1); // told again at the next link-up
  assert.equal(stands(rig.a1, phone), 'tap');
  await comesIn(rig, phone, 'after the word');
});

test('the person\'s word goes on from one of their PCs to the next, and to nobody else\'s', async () => {
  const rig = await twoPcs('own-chain');
  const phone = await withPhone(rig, rig.a2);
  const third = await tower(rig.world, 'own-chain', rig.one, rig.a1Dir);
  const bea = await beaJoins(rig, rig.a2, third);
  const direct = ({ to, params }: { to: string; params: unknown }) => (to === third.identity.deviceId ? cut() : params); // Laptop does not reach Tower: only Desk can tell it
  const sent = [between(rig.a1), between(rig.a2, direct), between(third)];
  await pressRemove(rig.two, rig.a2Dir, phone.idIn(rig.a2));
  await settle(20);
  for (const dev of [rig.a1, rig.a2, third]) assert.equal(stands(dev, phone), 'tap', dev.name);
  const told = sent.flatMap(({ calls }) => calls).filter((call) => call.method === OWN_REMOVALS_METHOD).map((call) => call.to);
  assert.ok(told.length > 0);
  assert.equal(told.includes(bea.identity.deviceId), false, 'Bea\'s PC is not told');
  assert.ok(sent[0]!.calls.some((call) => call.to === bea.identity.deviceId && call.method === STATE_METHOD), 'though it hears of the removal');
});

// ---------------------------------------------------------------- everybody else's

for (const passedOn of [false, true]) {
  test(`one another person took out asks for an Accept, ${passedOn ? 'also where a PC of the person passed the removal on in its own name' : 'where their PC is linked with both PCs of the person'}`, async () => {
    const rig = await twoPcs(`bea-removes-${passedOn}`);
    const phone = await withPhone(rig);
    rig.a2.off = passedOn; // her PC then gets no link with the Laptop, which keeps the one it has with the Desk
    const bea = await beaJoins(rig);
    bea.company.remove(keyOf(phone, rig.a1));
    await settle(20);
    assert.deepEqual([listed(rig.a1, 'phone'), listed(rig.a2, 'phone')], [[], []]);
    assert.equal(rig.a2.numbers.users().some((user) => user.name === 'Bea'), !passedOn, 'whether the Laptop knows her');
    if (passedOn) assert.equal(removalOf(rig.a2, keyOf(phone, rig.a1))!.by, rig.a1.company.selfKey, 'it has the removal from the person\'s own Desk, signed there');
    rig.a2.off = false; // on again: a PC that is off answers nobody
    assert.equal(stands(rig.a2, phone), 'accept', 'whose word it was goes with it');
    share(rig.a1, rig.a2);
    assert.equal(stands(rig.a2, phone), 'accept', 'and once she is in its list too');
    await asks(rig, phone, 'at the Desk');
  });
}

test('one another person took out on the person\'s own PC, signed in there, asks for an Accept', async () => {
  const rig = await twoPcs('bea-here');
  const phone = await withPhone(rig);
  withBea(rig.a1, rig.a2);
  await pressRemove(rig.one, rig.a1Dir, phone.idIn(rig.a1), { scope: { kind: 'person', personId: 'per_bea0000000', secure: true } });
  assert.deepEqual(listed(rig.a1, 'phone'), [], 'she may remove it');
  await asks(rig, phone, 'signed in on this PC');
});

for (const how of ['with its tool', 'by the method of the button'] as const) {
  test(`one an agent took out ${how} asks for an Accept while other people are in the company`, async () => {
    const rig = await twoPcs(`agent-removes-${how.length}`);
    const { a1 } = rig;
    const phone = await withPhone(rig);
    withBea(a1, rig.a2);
    const agent = { id: 'ag_mira', name: 'Mira' } as never;
    if (how === 'with its tool') {
      const removal = { ...removalWays(a1), everywhere: (key: string) => a1.company.remove(key) };
      const tool = deviceTools({ computer: { activity: {} }, browser: {}, phone: {}, removal } as never).find((one) => one.name === 'devices.remove')!;
      const services = { org: { get: () => agent } } as never;
      const ctx = { mode: 'general', signal: new AbortController().signal, status: () => undefined, ...localAgentTurn(services, agent, 'run_1'), services } as unknown as ToolContext;
      const out = await tool.run({ n: a1.numbers.deviceByKey(keyOf(phone, a1))!.n }, ctx) as ToolOutput;
      assert.equal(out.isError, undefined);
      await settle();
    } else await pressRemove(rig.one, rig.a1Dir, phone.idIn(a1), { scope: { kind: 'agent', agentId: 'ag_mira' } });
    assert.deepEqual(listed(a1, 'phone'), []);
    await asks(rig, phone, how);
  });
}

test('a removal that comes without a word about whose it was asks for an Accept while other people are in the company', async () => {
  const rig = await twoPcs('no-words');
  const phone = await withPhone(rig);
  withBea(rig.a1, rig.a2);
  between(rig.a2, ({ method, params }) => { // an app that sends neither
    if (method === OWN_REMOVALS_METHOD) return cut();
    const { words: _words, listed: _listed, ...rest } = params as Record<string, unknown>;
    return method === STATE_METHOD ? rest : params;
  });
  rig.a2.company.remove(keyOf(phone, rig.a1));
  await settle(20);
  assert.deepEqual(listed(rig.a1, 'phone'), []);
  await asks(rig, phone, 'nobody can say');
});

test('a row that ended without a signed removal: one tap where the person is alone, an Accept among others', async () => {
  const rig = await twoPcs('plain-line');
  const phone = await withPhone(rig);
  rig.a1.numbers.put({ list: 'devices', entry: { ...rig.a1.numbers.deviceByKey(keyOf(phone, rig.a1))!, removedAt: rig.a1.clock.now() } }); // a line of the sync, or a phone paired again elsewhere
  assert.equal(removalOf(rig.a1, keyOf(phone, rig.a1)), undefined);
  assert.equal(stands(rig.a1, phone), 'tap');
  withBea(rig.a1);
  assert.equal(stands(rig.a1, phone), 'accept');
});

test('a PC the person said is not theirs hears nothing about whose word a removal was', async () => {
  const rig = await twoPcs('not-mine');
  const phone = await withPhone(rig);
  withBea(rig.a1, rig.a2);
  const word = (mine: boolean) => new KvRepo(rig.a1.db).set(PC_WORD, rig.a2.company.selfKey, mine, 1);
  word(false);
  const link = between(rig.a1, ({ params }) => params);
  const told = () => link.calls.filter(({ method }) => method === OWN_REMOVALS_METHOD).length;
  await pressRemove(rig.one, rig.a1Dir, phone.idIn(rig.a1));
  await settle(20);
  assert.deepEqual([told(), stands(rig.a1, phone), stands(rig.a2, phone)], [0, 'tap', 'accept']);
  word(true);
  await linkUp(rig.a1, rig.a2);
  assert.ok(told() > 0, 'theirs again: it hears it at the next link-up');
  assert.equal(stands(rig.a2, phone), 'tap');
  link.undo();
});

test('a word about a removal from another person\'s PC is not believed', async () => {
  const rig = await twoPcs('bea-says');
  const phone = await withPhone(rig);
  const bea = await beaJoins(rig, rig.a2);
  const key = keyOf(phone, rig.a1);
  bea.company.remove(key);
  await settle(20);
  const note = { key, at: removalOf(rig.a1, key)!.at };
  await bea.mesh.call(rig.a1.identity.deviceId, OWN_REMOVALS_METHOD, { removals: [note] }).catch(() => undefined);
  await settle();
  assert.equal(stands(rig.a1, phone), 'accept', 'over her link');

  // the method itself, whatever kind of link it came over: only a PC that the list gives to this PC's own person counts
  let hear: ((params: unknown, from: string) => Promise<unknown>) | undefined;
  let kinds: readonly string[] | undefined;
  let vouched = true;
  const { a1 } = rig;
  const heard = new OwnRemovals({
    db: a1.db, clock: a1.clock, log: silentLog, bus: a1.bus, numbers: () => a1.numbers, company: a1.company, person: (ref) => new PeopleRepo(a1.db).get(ref), proven: () => vouched,
    mesh: { register: (_method: string, handler: never, only: never) => { hear = handler; kinds = only; }, call: async () => undefined, online: () => false } as never,
  });
  heard.start();
  assert.deepEqual(kinds, ['ceo'], 'the kind of link between two PCs of one person');
  const tablet = new Phone('Tablet');
  await tablet.accepted(a1);
  for (const [who, from] of [['Bea\'s PC', bea.identity.deviceId], ['the removed phone itself', phone.idIn(a1)], ['a phone of the person that is in', tablet.idIn(a1)], ['this PC', a1.identity.deviceId], ['a device nobody knows', 'dev_nobody']] as const) {
    assert.deepEqual(await hear!({ removals: [note] }, from), { ok: true, kept: false }, who);
    assert.equal(stands(a1, phone), 'accept', who);
  }
  for (const odd of [undefined, null, {}, { removals: 'x' }, { removals: [null, {}, { key, at: 'now' }, { key: 'short', at: note.at }, { key, at: -1 }] }]) {
    assert.deepEqual(await hear!(odd, rig.a2.identity.deviceId), { ok: true, kept: false });
  }
  vouched = false;
  assert.deepEqual(await hear!({ removals: [note] }, rig.a2.identity.deviceId), { ok: true, kept: false }, 'a PC the list gives to the person, though nothing here shows that it is theirs');
  assert.equal(stands(a1, phone), 'accept', 'so its word is none');
  vouched = true;
  assert.deepEqual(await hear!({ removals: [note] }, rig.a2.identity.deviceId), { ok: true, kept: true }, 'the person\'s other PC is');
  assert.equal(stands(a1, phone), 'tap');
  heard.stop();
});

test('the word covers that one removal: a later one of the same phone by another person asks for an Accept', async () => {
  const rig = await twoPcs('earlier-word');
  const phone = await withPhone(rig);
  const bea = await beaJoins(rig, rig.a2);
  await pressRemove(rig.one, rig.a1Dir, phone.idIn(rig.a1));
  assert.equal(stands(rig.a1, phone), 'tap');
  for (const dev of [rig.a1, rig.a2, bea]) dev.clock.advance(MINUTE);
  await phone.again(rig.a1);
  bea.numbers.put({ list: 'devices', entry: rig.a1.numbers.deviceByKey(keyOf(phone, rig.a1))! }); // a phone linked again reaches the other PCs as an entry of its own (numbers/lists.ts put), not with the list
  assert.deepEqual([listed(rig.a1, 'phone'), listed(bea, 'phone')], [['Pixel'], ['Pixel']]);
  for (const dev of [rig.a1, rig.a2, bea]) dev.clock.advance(MINUTE);
  bea.company.remove(keyOf(phone, rig.a1));
  await settle(20);
  assert.deepEqual(listed(rig.a1, 'phone'), []);
  await asks(rig, phone, 'the later one');
});

test('of two removals of one phone each one counts: another person\'s earlier one, heard after the person\'s own, asks for an Accept', async () => {
  const rig = await twoPcs('two-removals');
  const { a1, a2 } = rig;
  const phone = await withPhone(rig);
  const bea = await beaJoins(rig, a2);
  for (const dev of [a1, a2, bea]) dev.clock.advance(MINUTE);
  const link = between(bea, () => cut());
  bea.company.remove(keyOf(phone, a1));
  await settle(20);
  assert.deepEqual(listed(a1, 'phone'), ['Pixel'], 'nobody heard her yet');
  for (const dev of [a1, a2]) dev.clock.advance(MINUTE);
  await pressRemove(rig.one, rig.a1Dir, phone.idIn(a1));
  assert.equal(stands(a1, phone), 'tap');
  link.undo();
  await linkUp(bea, a1);
  assert.equal(removalOf(a1, keyOf(phone, a1))!.by, a1.company.selfKey, 'the person\'s own is the one kept');
  assert.equal(stands(a1, phone), 'accept');
});

test('a later removal by another person stays hers where the person presses Remove after it: an Accept on both their PCs', async () => {
  const rig = await twoPcs('later-kept');
  const { a1, a2 } = rig;
  const phone = await withPhone(rig);
  const bea = await beaJoins(rig, a2);
  const key = keyOf(phone, a1);
  const revoke = a1.mesh.revoke.bind(a1.mesh);
  a1.mesh.revoke = () => { throw new Error('the database is busy'); }; // her removal is kept here, and the phone's entry does not end
  bea.clock.advance(MINUTE); // her clock runs ahead
  bea.company.remove(key);
  await settle(20);
  a1.mesh.revoke = revoke;
  assert.deepEqual([listed(a1, 'phone'), listed(a2, 'phone')], [['Pixel'], []]);
  await pressRemove(rig.one, rig.a1Dir, phone.idIn(a1));
  assert.deepEqual(listed(a1, 'phone'), []);
  assert.equal(removalOf(a1, key)!.by, bea.company.selfKey, 'the later one is kept');
  assert.deepEqual([stands(a1, phone), stands(a2, phone)], ['accept', 'accept']);
});

test('a phone whose entry had ended before its person pressed Remove asks for an Accept while other people are in the company', async () => {
  const rig = await twoPcs('ended-earlier');
  const { a1 } = rig;
  const phone = await withPhone(rig);
  withBea(a1);
  a1.clock.advance(MINUTE);
  await pressRemove(rig.one, rig.a1Dir, phone.idIn(a1));
  assert.equal(stands(a1, phone), 'tap');
  const row = a1.numbers.deviceByKey(keyOf(phone, a1))!;
  a1.numbers.put({ list: 'devices', entry: { ...row, removedAt: row.removedAt! - 1 } }); // a line of the sync: it was out already, and nobody signed that
  assert.equal(stands(a1, phone), 'accept');
});

test('a device of another person that is removed here is not noted as the person\'s own', async () => {
  const rig = await twoPcs('not-theirs');
  const bea = await beaJoins(rig, rig.a2);
  assert.deepEqual(listed(rig.a1, 'pc'), ['Desk', 'Laptop', 'Office']);
  await pressRemove(rig.one, rig.a1Dir, bea.identity.deviceId);
  assert.deepEqual([listed(rig.a1, 'pc'), notes(rig.a1), notes(rig.a2)], [['Desk', 'Laptop'], [], []]);
});

test('of two entries that may be the device each one counts: one that another person took out is enough for an Accept', async () => {
  const rig = await twoPcs('two-entries');
  const phone = await withPhone(rig);
  const bea = await beaJoins(rig, rig.a2);
  await pressRemove(rig.one, rig.a1Dir, phone.idIn(rig.a1));
  const older = keyOf(phone, rig.a1);
  for (const dev of [rig.a1, rig.a2, bea]) dev.clock.advance(MINUTE);
  await phone.accepted(rig.a1);
  share(rig.a1, bea);
  for (const dev of [rig.a1, rig.a2, bea]) dev.clock.advance(MINUTE);
  bea.company.remove(keyOf(phone, rig.a1));
  await settle(20);
  for (const [what, mark] of [['with its mark', phone.mark], ['by its older key and its name', undefined]] as const) {
    assert.equal(rig.a1.remote.standing(OWNER, { kind: 'phone', name: phone.name, key: older, ...(mark ? { mark } : {}) }, { vouched: true })?.as, 'accept', what);
  }
});

// ---------------------------------------------------------------- who counts as another person

test('nobody else could have removed it: an invited person without a device and one who left long before do not count, one who left since does', async () => {
  const rig = await twoPcs('who-counts');
  const { a1 } = rig;
  const phone = await withPhone(rig);
  const add = (id: string, columns: { status: string; joined?: number; revoked?: number }) => {
    a1.db.run('INSERT INTO people (id, name, status, scopes, created_at, updated_at, joined_at, revoked_at) VALUES (?, ?, ?, \'{}\', 1, 1, ?, ?)', [id, id, columns.status, columns.joined ?? null, columns.revoked ?? null]);
    giveUser(a1.db, id, 'human', 1);
  };
  a1.clock.advance(60 * MINUTE);
  const now = a1.clock.now();
  a1.company.remove(keyOf(phone, a1)); // with nobody's word
  assert.equal(stands(a1, phone), 'tap', 'alone');
  add('per_invited000', { status: 'invited' });
  assert.equal(stands(a1, phone), 'tap', 'invited, never here');
  add('per_leftbefore', { status: 'revoked', joined: 1, revoked: now - 40 * MINUTE });
  assert.equal(stands(a1, phone), 'tap', 'gone long before');
  const undo = (id: string) => a1.db.run('UPDATE people SET status = \'invited\', joined_at = NULL, revoked_at = NULL WHERE id = ?', [id]);
  for (const [what, id, columns] of [
    ['here now', 'per_herenow000', { status: 'active', joined: 1 }],
    ['left since', 'per_leftsince0', { status: 'revoked', joined: 1, revoked: now + 1 }],
    ['left, nobody knows when', 'per_leftwhen00', { status: 'revoked', joined: 1 }],
  ] as const) {
    add(id, columns);
    assert.equal(stands(a1, phone), 'accept', what);
    undo(id);
    assert.equal(stands(a1, phone), 'tap', `without: ${what}`);
  }
});

test('an agent is no other person, and a device of a user the list does not name counts as one', async () => {
  const rig = await twoPcs('who-counts-2');
  const { a1 } = rig;
  const phone = await withPhone(rig);
  a1.numbers.put({ list: 'users', entry: { ...a1.numbers.user(1)!, n: 40, name: 'Mira', ref: 'ag_mira0000000', kind: 'ai', role: 'member' } });
  a1.company.remove(keyOf(phone, a1));
  assert.equal(stands(a1, phone), 'tap');
  const row = a1.numbers.deviceByKey(a1.company.selfKey)!;
  a1.numbers.put({ list: 'devices', entry: { ...row, n: 90, user: 78, key: Phone.pub(phoneKeys()), ref: 'dev_ofnobody00', name: 'Unknown' } });
  assert.equal(stands(a1, phone), 'accept');
});

// ---------------------------------------------------------------- what stays as it was

test('offered nothing: a phone of another person or another local profile, one that is in no company any more, one that is not proven; somebody new still needs an Accept', async () => {
  const rig = await twoPcs('nothing');
  const phone = await withPhone(rig);
  await pressRemove(rig.one, rig.a1Dir, phone.idIn(rig.a1));
  assert.equal(rig.a1.remote.standing('Cleo Park', { kind: 'phone', name: phone.name, key: keyOf(phone, rig.a1), mark: phone.mark }, { vouched: true }), undefined, 'another person');
  const forged = await phone.tap(rig.one, rig.b1Dir, companyKey(rig.a1), phoneKeys(), { by: phoneKeys() });
  assert.deepEqual([forged, listed(rig.a1, 'phone')], [{ error: 'This phone cannot add companies here.' }, []], 'not signed by the phone that is in');
  await pressRemove(rig.one, rig.b1Dir, phone.idIn(rig.b1));
  assert.deepEqual(await phone.list(rig.one, rig.b1Dir), {}, 'no company speaks for it any more');
  assert.ok('error' in await phone.tap(rig.one, rig.b1Dir, companyKey(rig.a1)));
  assert.deepEqual([listed(rig.a1, 'phone'), listed(rig.b1, 'phone')], [[], []]);

  const cleo = await rig.world.add('Studio', 'http://10.0.0.8:1', { owner: 'Cleo', setUp: false });
  await settle();
  await rig.world.ask(cleo, rig.a1.company.ids().companyId!, 'Cleo');
  assert.equal(rig.a1.remote.state().incoming.length, 1, 'somebody new is asked for');
  assert.notEqual(cleo.remote.state().outgoing?.status, 'accepted');
  assert.equal(cleo.company.keys.pub(), undefined);

  const other = await twoPcs('other-profile', { shopOf: 'Cleo Park' });
  const hers = new Phone('Pixel');
  await hers.accepted(other.a1);
  await hers.accepted(other.b1);
  await pressRemove(other.one, other.a1Dir, hers.idIn(other.a1));
  assert.equal(await offered(other, hers), undefined, 'a company of another local profile offers it nothing');
  assert.ok('error' in await hers.tap(other.one, other.b1Dir, companyKey(other.a1)));
  assert.deepEqual(listed(other.a1, 'phone'), []);
});

test('a phone that asks for itself gets the strict answer: only one that went by itself comes in by its tap', async () => {
  const rig = await twoPcs('strict');
  const phone = await withPhone(rig);
  const device = { kind: 'phone' as const, name: phone.name, key: keyOf(phone, rig.a1), mark: phone.mark };
  await pressRemove(rig.one, rig.a1Dir, phone.idIn(rig.a1));
  assert.deepEqual([rig.a1.remote.standing(OWNER, device)?.as, rig.a1.remote.standing(OWNER, device, { vouched: true })?.as], ['accept', 'tap']);
});

// ---------------------------------------------------------------- the old removal afterwards

test('the old removal reaches a third PC after the phone is back: it stays in everywhere', async () => {
  const rig = await twoPcs('late-phone');
  const phone = await withPhone(rig);
  const third = await tower(rig.world, 'late-phone', rig.one, rig.a1Dir);
  assert.deepEqual(listed(third, 'phone'), ['Pixel']);
  const away = [rig.a1, rig.a2].map((dev) => between(dev, ({ to, params }) => (to === third.identity.deviceId ? cut() : params)));
  const old = keyOf(phone, rig.a1);
  await pressRemove(rig.one, rig.a1Dir, phone.idIn(rig.a1));
  for (const dev of [rig.a1, rig.a2, rig.b1, third]) dev.clock.advance(MINUTE);
  await comesIn(rig, phone, 'while the third PC is away');
  share(rig.a1, third); // the lists come first, the signed removal after them
  assert.equal(removalOf(third, old), undefined);
  for (const link of away) link.undo();
  await linkUp(rig.a1, third);
  assert.ok(removalOf(third, old), 'now it has heard of it');
  assert.equal(third.numbers.deviceByKey(old)?.removedAt !== undefined, true);
  for (const [from, to] of [[third, rig.a1], [rig.a1, rig.a2], [rig.a2, third]] as const) { share(from, to); await linkUp(from, to).catch(() => undefined); }
  for (const dev of [rig.a1, rig.a2, third]) {
    assert.deepEqual(listed(dev, 'phone'), ['Pixel'], dev.name);
    assert.equal(dev.numbers.deviceByKey(keyOf(phone, rig.a1))?.removedAt, undefined);
  }
});

test('the old removal reaches a third PC after the PC is back: it stays in everywhere', async () => {
  const rig = await twoPcs('late-pc');
  const { world, one, two, b1, b1Dir, a2Dir, b } = rig;
  await two.offers(a2Dir).addHere(b);
  await settle(20);
  const laptop = inShop(two, b);
  const third = await tower(world, 'late-pc', one, b1Dir);
  assert.deepEqual(listed(third, 'pc'), ['Desk', 'Laptop', 'Tower']);
  const away = between(b1, ({ to, params }) => (to === third.identity.deviceId ? cut() : params));
  await pressRemove(one, b1Dir, laptop.identity.deviceId);
  two.stop(two.dir('company-2'));
  for (const dev of [b1, third, two.dev(null)]) dev.clock.advance(MINUTE);
  assert.ok('ok' in await two.offers(a2Dir).addHere(b));
  await settle(20);
  const again = inShop(two, b);
  share(b1, third);
  away.undo();
  await linkUp(b1, third);
  assert.ok(removalOf(third, laptop.company.selfKey));
  share(third, b1);
  for (const dev of [b1, third]) {
    assert.deepEqual(listed(dev, 'pc'), ['Desk', 'Laptop', 'Tower'], dev.name);
    assert.equal(dev.numbers.deviceByKey(again.company.selfKey)?.removedAt, undefined);
  }
});

test('the words kept are bounded, and one of a phone that is in again is dropped', async () => {
  const rig = await twoPcs('bounded');
  const phone = await withPhone(rig);
  const { a1, a2 } = rig;
  await pressRemove(rig.one, rig.a1Dir, phone.idIn(a1));
  assert.deepEqual(notes(a1).map((one) => one.key), [keyOf(phone, a1)]);
  a1.clock.advance(MINUTE);
  await phone.again(a1);
  const many = Array.from({ length: MAX_NOTES + 20 }, (_, i) => ({ key: Phone.pub(phoneKeys()), at: a1.clock.now() + i }));
  const say = (part: typeof many) => a2.mesh.call(a1.identity.deviceId, OWN_REMOVALS_METHOD, { removals: part });
  await say(many.slice(0, 40));
  assert.deepEqual([notes(a1).length, notes(a1).some((one) => one.key === keyOf(phone, a1))], [40, false], 'the phone is in again, and there was room for its word');
  await say(many.slice(40));
  assert.equal(notes(a1).length, MAX_NOTES);
  assert.equal(notes(a1)[0]!.at, many.at(-1)!.at, 'the newest stay');
});
