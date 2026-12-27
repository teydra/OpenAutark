// 23.12.2026 (2.1.180): a phone that deleted its only company has no link left to tap "Add to this phone" over. It asks with the
// Company ID and shows its own goodbye, signed over to its new key (shared/company/proofs.ts Back), and is in again with no
// Accept (remote/service.ts back). A request that says so shows nowhere: when its goodbye does not let it in, it ends with
// `again`, and what the person accepts is the phone's next request, a pairing of its own. One test per case: in again, whether
// its goodbye was heard or not; taken out by somebody, before or after, also by its own person, from one company or from all;
// one whose entry ended without a word about who did it; one that was linked twice; a goodbye somebody else saw, or a changed
// one; the phone of another person; the old goodbye afterwards.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import { backText, goneText, type About, type Back, type Gone } from '../../../src/shared/company/index.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { ADDRESS_WINDOW_MS, LOCAL_MAX } from '../../../src/runtime/remote/request-limits.ts';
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

/** The phone asks to come back under a new key, as the person it was (a PC cannot accept a Company ID's request without a name). Nothing shows, whatever comes of it. */
async function comes(dev: Dev, about: (pub: string) => About, name = OWNER) {
  const before = dev.shown.length;
  const told: number[] = []; // how many requests each state sent to the window and the phones held
  const emit = dev.bus.emit.bind(dev.bus);
  dev.bus.emit = ((event: string, state: { incoming: unknown[] }) => {
    if (event === 'remote.updated') told.push(state.incoming.length);
    return (emit as (event: string, state: unknown) => void)(event, state);
  }) as typeof dev.bus.emit;
  const keys = phoneKeys();
  const request = await ask(dev, { name, new: false }, false, keys, { back: true });
  assert.equal(request.second.ok, true);
  assert.equal(dev.shown.length, before, 'nobody is asked before the goodbye was looked at');
  assert.deepEqual(dev.remote.state().incoming, [], 'nor is there a row to accept');
  const answer = request.wait(about(request.pub));
  await settle(30);
  dev.bus.emit = emit;
  assert.equal(dev.shown.length, before, 'nor afterwards');
  assert.ok(told.every((rows) => rows === 0), 'no state on the way held a request to accept');
  return { answer, wait: request.wait, pub: request.pub, keys, told };
}

/** It ended, stays ended, and the phone hears that it may ask once more. */
async function endedAgain(dev: Dev, came: Awaited<ReturnType<typeof comes>>, what: string): Promise<void> {
  const answer = await came.answer;
  assert.deepEqual([answer.status, answer.again], ['declined', true], what);
  assert.match(String(answer.reason), /needs your OK this time\. Connect once more with the same code, then type the code this phone shows on /, what);
  assert.equal((await came.wait()).status, 'declined', `${what}: for good`);
  assert.equal(dev.numbers.deviceByKey(came.pub), undefined, `${what}: not in`);
}

/** The phone's next request stands on the PC from the start, whether it still says `back` (an app before 24.12.2026) or not, and an Accept there lets it in. */
async function thenAccepted(pc: Pc, dir: string, about: About, what: string): Promise<void> {
  const dev = pc.devs.get(dir)!;
  for (const more of [{ back: true }, {}]) {
    const before = dev.shown.length;
    const next = await ask(dev, { name: OWNER, new: false }, false, phoneKeys(), more);
    assert.equal(dev.shown.length, before + 1, `${what}: the PC asks its person at once`);
    assert.equal(dev.remote.state().incoming[0]?.deviceId, next.id, what);
    const answer = next.wait(about);
    await settle(30);
    assert.equal(dev.numbers.deviceByKey(next.pub), undefined, `${what}: not in before the Accept`);
    await accept(pc, dir);
    assert.equal((await answer).status, 'accepted', what);
    assert.equal(dev.numbers.deviceByKey(next.pub)?.removedAt, undefined, what);
  }
}

for (const heard of [true, false]) {
  test(`a phone that deleted its only company is in again without an Accept, as the same person and as one entry; its goodbye was ${heard ? 'heard' : 'never heard'}`, async () => {
    const { dev, phone, old } = await linked(`back-${heard}`);
    const gone = goneOf(dev, old);
    if (heard) assert.equal(await dev.company.takeGone([gone]), 1);
    const came = await comes(dev, (pub) => ({ have: [], mark: phone.mark, back: backOf(gone, old, pub) }));
    assert.equal((await came.answer).status, 'accepted');
    assert.ok(came.told.length > 0, 'the window heard of the change');
    assert.deepEqual(phones(dev).map((row) => [row.key, row.user]), [[came.pub, dev.numbers.self()!.user]]);
    assert.equal(dev.notes.at(-1)?.title, 'Pixel is now in the company', 'the person hears that it is in');

    for (let i = 0; i < 2; i++) await dev.company.takeCarried(gone); // brought again by a PC that was off
    await settle(20);
    assert.deepEqual(phones(dev).map((row) => row.key), [came.pub], 'the old goodbye never meets the new entry');
  });
}

test('a phone that comes back by itself over the local network leaves the count again, however often it does', async () => {
  const { dev, phone, old } = await linked('back-often');
  let keys = old;
  for (let n = 0; n < LOCAL_MAX + 2; n++) {
    const before = keys, gone = goneOf(dev, before);
    const came = await comes(dev, (pub) => ({ have: [], mark: phone.mark, back: backOf(gone, before, pub) }));
    assert.equal((await came.answer).status, 'accepted', `time ${n + 1}`);
    keys = came.keys;
    dev.clock.advance(1_000);
  }
});

test('a phone somebody took out needs the Accept, whether that was before it says goodbye or after it came back once', async () => {
  const { pc, dir, dev, phone, old } = await linked('back-out');
  dev.company.remove(Phone.pub(old));
  dev.clock.advance(1_000);
  const first = await comes(dev, (pub) => ({ mark: phone.mark, back: backOf(goneOf(dev, old), old, pub) }));
  await endedAgain(dev, first, 'taken out before');
  await thenAccepted(pc, dir, { mark: phone.mark }, 'taken out before');

  const again = await linked('back-out-later');
  const goodbye = goneOf(again.dev, again.old);
  const in1 = await comes(again.dev, (pub) => ({ mark: again.phone.mark, back: backOf(goodbye, again.old, pub) }));
  assert.equal((await in1.answer).status, 'accepted');
  again.dev.clock.advance(60_000);
  again.dev.company.remove(in1.pub);
  await settle(20);
  // it still has the key of its first entry and the goodbye it signed then; what it says about itself does not help it either
  for (const about of [{ mark: again.phone.mark }, {}]) {
    again.dev.clock.advance(ADDRESS_WINDOW_MS); // the one before is long ago: this one shows nowhere either
    const in2 = await comes(again.dev, (pub) => ({ ...about, back: backOf(goodbye, again.old, pub) }));
    await endedAgain(again.dev, in2, 'taken out later');
    assert.equal(phones(again.dev).length, 0);
  }
});

test('a phone its person took out waits for the code with its old goodbye, also while another entry of it is in', async () => {
  const { pc, dir, dev, phone, old } = await linked('back-out-in');
  dev.company.remove(Phone.pub(old));
  await settle(20);
  dev.clock.advance(1_000);
  const typed = phoneKeys();
  await phone.accepted(dev, typed); // in again under a new key, its code typed on the PC
  assert.deepEqual(phones(dev).map((row) => row.key), [Phone.pub(typed)]);
  dev.clock.advance(1_000);
  const came = await comes(dev, (pub) => ({ mark: phone.mark, back: backOf(goneOf(dev, old), old, pub) }));
  await endedAgain(dev, came, 'the entry that was taken out');
  assert.deepEqual(phones(dev).map((row) => row.key), [Phone.pub(typed)], 'the entry that is in stays as it is');
  await thenAccepted(pc, dir, { mark: phone.mark }, 'the entry that was taken out');
});

/** The goodbye does not let it in: its request ends, no row shows and no entry came of it. The next one would show at once, so time passes. */
async function waits(dev: Dev, came: Awaited<ReturnType<typeof comes>>, what: string): Promise<void> {
  await endedAgain(dev, came, what);
  assert.deepEqual(phones(dev), [], `${what}: no phone is in`);
  dev.clock.advance(ADDRESS_WINDOW_MS);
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
  assert.equal(answer.again, undefined, 'asking once more would not help');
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
    await endedAgain(dev, came, what);
    assert.deepEqual(phones(dev).map((row) => row.key), [Phone.pub(old)], `${what}: the list stays as it is`);
    dev.clock.advance(ADDRESS_WINDOW_MS);
  }
  const good = await comes(dev, (pub) => ({ mark: phone.mark, back: backOf(gone, old, pub) }));
  assert.equal((await good.answer).status, 'accepted', 'its own goodbye still does, as late as the last of these');
});

test('for ten minutes after a goodbye that was not taken the next request shows at once, and a good goodbye still lets it in by itself', async () => {
  const { dev, phone, old } = await linked('back-next');
  await endedAgain(dev, await comes(dev, () => ({ mark: phone.mark })), 'without a goodbye');
  dev.clock.advance(ADDRESS_WINDOW_MS - 1);
  const next = await ask(dev, { name: OWNER, new: false }, false, phoneKeys(), { back: true });
  assert.equal(dev.remote.state().incoming[0]?.deviceId, next.id, 'it shows');
  assert.equal((await next.wait({ mark: phone.mark, back: backOf(goneOf(dev, old), old, next.pub) })).status, 'accepted');
  assert.deepEqual(dev.remote.state().incoming, []);
  assert.deepEqual(phones(dev).map((row) => row.key), [next.pub]);
  dev.clock.advance(1);
  await comes(dev, () => ({ mark: phone.mark })); // asserts that nothing shows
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
  await endedAgain(rig.a1, at1, `${OWNER}'s PC`);

  const at2 = await comes(rig.a2, (pub) => ({ mark: phone.mark, back: backOf(gone, old, pub) }), 'Mia Berg');
  assert.equal((await at2.answer).status, 'accepted');
  assert.equal(rig.a2.numbers.deviceByKey(at2.pub)!.user, rig.a2.numbers.self()!.user, 'as Mia');
});
