// 23.12.2026 (2.1.180): a phone that deleted its only company has no link left to tap "Add to this phone" over. It asks with the
// Company ID and shows its own goodbye, signed over to its new key (shared/company/proofs.ts Back), and is in again with no
// Accept (remote/service.ts back). One test per case: in again, whether its goodbye was heard or not; taken out by somebody,
// before or after, also by its own person, from one company or from all; one whose entry ended without a word about who did it;
// one that was linked twice; a goodbye somebody else saw, or a changed one; the phone of another person; the old goodbye
// afterwards.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import { backText, goneText, type About, type Back, type Gone } from '../../../src/shared/company/index.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { accept, OWNER, Pc, Phone, pressRemove, share, twoPcs } from './account-rig.ts';
import { ask, phoneKeys, type PhoneKeys } from './phone.ts';
import { settle, World, type Dev } from './rig.ts';

const signed = (keys: PhoneKeys, text: string): string => b64url(sign(null, Buffer.from(text, 'utf8'), keys.privateKey));
const goneOf = (dev: Dev, keys: PhoneKeys): Gone => {
  const body = { ref: dev.numbers.deviceByKey(Phone.pub(keys))!.ref!, key: Phone.pub(keys), at: dev.clock.now() };
  return { ...body, sig: signed(keys, goneText(body)) };
};
const backOf = (gone: Gone, keys: PhoneKeys, pub: string): Back => ({ gone, sig: signed(keys, backText(gone, pub)) });
const phones = (dev: Dev) => dev.numbers.devices().filter((row) => row.kind === 'phone');

/** One PC with a company and the person's phone in it. */
async function linked(label: string) {
  const pc = new Pc(new World({ realNumbers: true }), label, 'Desk', 'http://10.0.0.1');
  const dir = pc.folder(null);
  const dev = await pc.run(dir);
  const phone = new Phone('Pixel');
  const old = phoneKeys();
  await phone.accepted(dev, old);
  return { pc, dir, dev, phone, old };
}

/** The phone asks to come back under a new key, as the person it was (a PC cannot accept a Company ID's request without a name). */
async function comes(dev: Dev, about: (pub: string) => About, name = OWNER) {
  const before = dev.shown.length;
  const told: number[] = []; // how many requests each state sent to the window and the phones held
  const emit = dev.bus.emit.bind(dev.bus);
  dev.bus.emit = ((event: string, state: { incoming: unknown[] }) => {
    if (event === 'remote.updated') told.push(state.incoming.length);
    return (emit as (event: string, state: unknown) => void)(event, state);
  }) as typeof dev.bus.emit;
  const request = await ask(dev, { name, new: false }, false, phoneKeys(), { back: true });
  assert.equal(request.second.ok, true);
  assert.equal(dev.shown.length, before, 'nobody is asked before the goodbye was looked at');
  assert.deepEqual(dev.remote.state().incoming, [], 'nor is there a row to accept');
  const answer = request.wait(about(request.pub));
  await settle(30);
  dev.bus.emit = emit;
  const asked = dev.shown.length > before;
  if (!asked) assert.ok(told.every((rows) => rows === 0), 'no state on the way held a request to accept');
  return { answer, pub: request.pub, asked, told };
}

/** It stands as an ordinary request on the PC, and an Accept there still lets it in. */
async function needsAccept(pc: Pc, dir: string, came: Awaited<ReturnType<typeof comes>>, what: string): Promise<void> {
  const dev = pc.devs.get(dir)!;
  assert.equal(came.asked, true, `${what}: the PC asks its person`);
  assert.equal(dev.numbers.deviceByKey(came.pub), undefined, `${what}: not in before the Accept`);
  await accept(pc, dir);
  assert.equal((await came.answer).status, 'accepted', what);
  assert.equal(dev.numbers.deviceByKey(came.pub)?.removedAt, undefined, what);
}

for (const heard of [true, false]) {
  test(`a phone that deleted its only company is in again without an Accept, as the same person and as one entry; its goodbye was ${heard ? 'heard' : 'never heard'}`, async () => {
    const { dev, phone, old } = await linked(`back-${heard}`);
    const gone = goneOf(dev, old);
    if (heard) assert.equal(await dev.company.takeGone([gone]), 1);
    const came = await comes(dev, (pub) => ({ have: [], mark: phone.mark, back: backOf(gone, old, pub) }));
    assert.equal((await came.answer).status, 'accepted');
    assert.equal(came.asked, false, 'no request on the PC');
    assert.ok(came.told.length > 0, 'the window heard of the change');
    assert.deepEqual(phones(dev).map((row) => [row.key, row.user]), [[came.pub, dev.numbers.self()!.user]]);
    assert.equal(dev.notes.at(-1)?.title, 'Pixel is now in the company', 'the person hears that it is in');

    for (let i = 0; i < 2; i++) await dev.company.takeCarried(gone); // brought again by a PC that was off
    await settle(20);
    assert.deepEqual(phones(dev).map((row) => row.key), [came.pub], 'the old goodbye never meets the new entry');
  });
}

test('a phone somebody took out needs the Accept, whether that was before it says goodbye or after it came back once', async () => {
  const { pc, dir, dev, phone, old } = await linked('back-out');
  dev.company.remove(Phone.pub(old));
  dev.clock.advance(1_000);
  const first = await comes(dev, (pub) => ({ mark: phone.mark, back: backOf(goneOf(dev, old), old, pub) }));
  await needsAccept(pc, dir, first, 'taken out before');

  const again = await linked('back-out-later');
  const goodbye = goneOf(again.dev, again.old);
  const in1 = await comes(again.dev, (pub) => ({ mark: again.phone.mark, back: backOf(goodbye, again.old, pub) }));
  assert.equal((await in1.answer).status, 'accepted');
  again.dev.clock.advance(60_000);
  again.dev.company.remove(in1.pub);
  await settle(20);
  // it still has the key of its first entry and the goodbye it signed then; what it says about itself does not help it either
  for (const about of [{ mark: again.phone.mark }, {}]) {
    const in2 = await comes(again.dev, (pub) => ({ ...about, back: backOf(goodbye, again.old, pub) }));
    assert.equal(in2.asked, true, 'the PC asks its person');
    assert.equal(phones(again.dev).length, 0);
    const row = again.dev.remote.state().incoming[0]!;
    await again.dev.remote.decide(row.id, false);
    assert.equal((await in2.answer).status, 'declined');
  }
});

/** The request waits for an Accept and no entry came of it; here the person declines it. */
async function waits(dev: Dev, came: Awaited<ReturnType<typeof comes>>, what: string): Promise<void> {
  assert.equal(came.asked, true, `${what}: the PC asks its person`);
  assert.deepEqual(phones(dev), [], `${what}: no phone is in`);
  assert.equal(dev.numbers.deviceByKey(came.pub), undefined, `${what}: nor is there an entry of it`);
  await dev.remote.decide(dev.remote.state().incoming[0]!.id, false);
  assert.equal((await came.answer).status, 'declined', what);
}
/** What the person's other company, which still has the phone, would be told when they tap there. */
const byTap = (dev: Dev, phone: Phone, key: string) => dev.remote.standing(OWNER, { kind: 'phone', name: phone.name, key, mark: phone.mark }, { vouched: true })?.as;

test('a phone its own person removed needs the Accept when it asks for itself; a goodbye it signs after that changes nothing', async () => {
  const { pc, dir, dev, phone, old } = await linked('back-own');
  await pressRemove(pc, dir, phone.idIn(dev));
  assert.deepEqual(phones(dev), []);
  dev.clock.advance(1_000);
  const gone = goneOf(dev, old);
  assert.equal(byTap(dev, phone, gone.key), 'tap', 'a tap in another company of theirs would bring it in');
  await waits(dev, await comes(dev, (pub) => ({ mark: phone.mark, back: backOf(gone, old, pub) })), 'its goodbye comes with it');
  await dev.company.takeGone([gone]);
  await waits(dev, await comes(dev, (pub) => ({ mark: phone.mark, back: backOf(gone, old, pub) })), 'its goodbye was heard first');
  await waits(dev, await comes(dev, (pub) => ({ back: backOf(gone, old, pub) })), 'without its mark');
  assert.equal(dev.remote.standing(OWNER, { kind: 'phone', name: phone.name, key: gone.key, mark: phone.mark })?.as, 'accept', 'nobody speaks for it');
});

test('a phone whose entry ended without a word about who did it needs the Accept when it asks for itself, also where nobody but its person is in the company', async () => {
  const { dev, phone, old } = await linked('back-unsaid');
  dev.repo.patch(phone.idIn(dev), { revokedAt: dev.clock.now(), status: 'revoked' });
  assert.deepEqual(phones(dev), []);
  dev.clock.advance(1_000);
  const gone = goneOf(dev, old);
  assert.equal(byTap(dev, phone, gone.key), 'tap', 'a tap in another company of theirs would bring it in');
  await waits(dev, await comes(dev, (pub) => ({ mark: phone.mark, back: backOf(gone, old, pub) })), 'its goodbye comes with it');
  await dev.company.takeGone([gone]);
  await waits(dev, await comes(dev, (pub) => ({ mark: phone.mark, back: backOf(gone, old, pub) })), 'its goodbye was heard first');
  await waits(dev, await comes(dev, (pub) => ({ back: backOf(gone, old, pub) })), 'without its mark');
});

test('a phone its own person removed from all their companies needs the Accept in each of them', async () => {
  const { one, a1, b1, a1Dir } = await twoPcs('back-all');
  const phone = new Phone('Pixel');
  const [inA, inB] = [phoneKeys(), phoneKeys()];
  await phone.accepted(a1, inA);
  await phone.accepted(b1, inB);
  assert.deepEqual(await pressRemove(one, a1Dir, phone.idIn(a1), { companies: ['company-2'] }), { ok: true });
  for (const [dev, keys, what] of [[a1, inA, 'where Remove was pressed'], [b1, inB, 'the other company']] as const) {
    dev.clock.advance(1_000);
    const gone = goneOf(dev, keys);
    assert.equal(byTap(dev, phone, gone.key), 'tap', what);
    await waits(dev, await comes(dev, (pub) => ({ mark: phone.mark, back: backOf(gone, keys, pub) })), what);
  }
});

test('a phone that was linked twice, went by itself once and was then removed by its own person needs the Accept, with its older key too', async () => {
  const { pc, dir, dev, phone, old } = await linked('back-twice');
  const goodbye = goneOf(dev, old);
  const again = await comes(dev, (pub) => ({ mark: phone.mark, back: backOf(goodbye, old, pub) }));
  assert.equal((await again.answer).status, 'accepted');
  dev.clock.advance(60_000);
  await pressRemove(pc, dir, dev.repo.list().find((row) => row.publicKey === again.pub)!.id);
  assert.equal(byTap(dev, phone, goodbye.key), 'tap');
  await waits(dev, await comes(dev, (pub) => ({ mark: phone.mark, back: backOf(goodbye, old, pub) })), 'with its mark');
  await waits(dev, await comes(dev, (pub) => ({ back: backOf(goodbye, old, pub) })), 'without its mark');
});

test('two people of one name: a good goodbye still says whose phone it is; without one the PC refuses and says how to join', async () => {
  const { dev, phone, old } = await linked('back-names');
  dev.db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES ('per_alex2', ?, 'invited', '{}', 1, 1)`, [OWNER]);
  giveUser(dev.db, 'per_alex2', 'human', 1);
  const gone = goneOf(dev, old);
  const lost = await comes(dev, () => ({ mark: phone.mark }));
  const answer = await lost.answer;
  assert.equal(answer.status, 'declined');
  assert.match(String(answer.reason), /More than one person here is called Alex Lane\. Join with My ID instead\./);
  assert.equal(lost.asked, false, 'nobody is asked for what cannot be accepted');
  const came = await comes(dev, (pub) => ({ mark: phone.mark, back: backOf(gone, old, pub) }));
  assert.equal((await came.answer).status, 'accepted');
  assert.deepEqual(phones(dev).map((row) => [row.key, row.user]), [[came.pub, dev.numbers.self()!.user]]);
});

test('a goodbye somebody else saw, a changed one or none brings nobody in and takes nobody out', async () => {
  const { dev, phone, old } = await linked('back-forged');
  const gone = goneOf(dev, old);
  const other = phoneKeys();
  const cases: Array<[string, (pub: string) => About]> = [
    ['signed over to another new key', () => ({ mark: phone.mark, back: backOf(gone, old, Phone.pub(other)) })],
    ['signed over by another key', (pub) => ({ mark: phone.mark, back: backOf(gone, other, pub) })],
    ['a later moment', (pub) => ({ mark: phone.mark, back: backOf({ ...gone, at: gone.at + 1 }, old, pub) })],
    ['the goodbye of another device', (pub) => { const body = { ref: gone.ref, key: Phone.pub(other), at: gone.at }; return { mark: phone.mark, back: backOf({ ...body, sig: signed(other, goneText(body)) }, other, pub) }; }],
    ['only the mark', () => ({ mark: phone.mark })],
    ['nothing', () => ({})],
  ];
  for (const [what, about] of cases) {
    const came = await comes(dev, about);
    assert.equal(came.asked, true, `${what}: the PC asks its person`);
    assert.deepEqual(phones(dev).map((row) => row.key), [Phone.pub(old)], `${what}: the list stays as it is`);
    await dev.remote.decide(dev.remote.state().incoming[0]!.id, false);
    assert.equal((await came.answer).status, 'declined', what);
  }
});

test('the phone of another person comes back only at that person\'s PC; anywhere else somebody has to accept it', async () => {
  const rig = await twoPcs('back-mia', { as: 'Mia Berg' });
  const phone = new Phone('Pixel');
  const old = phoneKeys();
  await phone.accepted(rig.a2, old);
  share(rig.a2, rig.a1);
  assert.notEqual(rig.a1.numbers.deviceByKey(Phone.pub(old))!.user, rig.a1.numbers.self()!.user, `Mia's phone, not ${OWNER}'s`);
  const gone = goneOf(rig.a2, old);

  const at1 = await comes(rig.a1, (pub) => ({ mark: phone.mark, back: backOf(gone, old, pub) }), 'Mia Berg');
  assert.equal(at1.asked, true, `${OWNER}'s PC asks`);
  await rig.a1.remote.decide(rig.a1.remote.state().incoming[0]!.id, false);
  assert.equal((await at1.answer).status, 'declined');

  const at2 = await comes(rig.a2, (pub) => ({ mark: phone.mark, back: backOf(gone, old, pub) }), 'Mia Berg');
  assert.equal((await at2.answer).status, 'accepted');
  assert.equal(at2.asked, false);
  assert.equal(rig.a2.numbers.deviceByKey(at2.pub)!.user, rig.a2.numbers.self()!.user, 'as Mia');
});
