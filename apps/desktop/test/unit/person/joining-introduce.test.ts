// A device that came in while another one was off, through one that is gone since: it makes itself known to the other one, so the
// two meet, and a removal there reaches it. What it shows for that can put nobody out and brings in nobody whom no device let in.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Entries, Entry } from '../../../src/shared/person/index.ts';
import { asksList, deskOf, type DeskRig, ended, someKey, word } from './join-rig.ts';
import { entries, firstHome, knows, LIMITS, newcomer, online, typed } from './joining-homes.ts';
import { press, until, type Home } from './homes.ts';
import { meetingServer } from './meeting-server.ts';
import { joins, pc, removes, sent, type Pc } from './pcs.ts';

/** The old phone let the new one in while the office PC was off, and was wiped. The office is not on again yet. */
async function apart(t: TestContext): Promise<{ office: Home; old: string; phone: Home }> {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  const old = await newcomer(t, 'Old', server);
  await typed(old, office);
  await online(office, 'Old');
  office.stop();
  const phone = await newcomer(t, 'Pocket', server);
  await typed(phone, old);
  phone.stop();
  old.stop();
  assert.equal(entries(office).length, 2);
  assert.equal(entries(phone).length, 3);
  return { office, old: old.pc.me, phone };
}

test('the old phone let the new one in while the PC was off and is wiped: the PC and the new phone meet all the same', async (t) => {
  const { office, old, phone } = await apart(t);
  await office.restart();
  await phone.restart();
  await online(office, 'Pocket');
  await online(phone, 'Office');
  await knows(office, 'Office,Old,Pocket');
  // And only now can Remove of the old phone name the new one, so that the person decides about it.
  assert.deepEqual(office.service.falls(old).map(({ key }) => key), [phone.pc.me]);
  assert.deepEqual(await office.service.remove({ key: old, asked: [phone.pc.me], mine: [phone.pc.me] }, press()), { ok: true });
  await knows(phone, 'Office,Pocket');
  assert.equal((await phone.get()).is, 'in');
});

test('the PC removed the old phone before it heard of the new one: the new one is told that it is out', async (t) => {
  const { office, old, phone } = await apart(t);
  await office.restart();
  assert.deepEqual(await office.service.remove({ key: old, asked: [], mine: [] }, press()), { ok: true });
  const was = entries(office).length;
  await phone.restart();
  assert.equal((await phone.get()).is, 'in');
  await until('it hears that it is out', async () => (await phone.get()).is === 'out');
  assert.equal(entries(office).length, was);
  await knows(office, 'Office');
});

// ---------------------------------------------------------------- the desk alone

interface Three { rig: DeskRig; office: Pc; old: Pc; phone: Pc; list(): Entries }
/** The office let `old` in, and that one the phone; the office never heard of the phone. */
async function three(t: TestContext): Promise<Three> {
  const [office, old, phone] = [await pc(t, 'office'), await pc(t, 'old'), await pc(t, 'phone')];
  await office.speaker.begin();
  assert.equal(await joins(old, office), 'in');
  assert.equal(await joins(phone, old), 'in');
  return { rig: await deskOf(t, office), office, old, phone, list: () => office.store.look().list! };
}

test('a device nobody here knows shows its way and gets the list; asked again it needs no way', async (t) => {
  const { rig, phone, list } = await three(t);
  const heard = await asksList(rig, phone, { way: sent(phone.speaker.way()) });
  assert.equal(((await word(heard, 'list')).list as Entries).length, 3);
  assert.equal(list().length, 3);
  assert.deepEqual(rig.seen, ['met']);
  await word(await asksList(rig, phone), 'list');
  assert.deepEqual(rig.seen, ['met'], 'it takes no place and rings nowhere');
  assert.equal(rig.desk.state(), undefined);
});

test('a device whose way leads over a removed one hears its removal, and nothing of its way is kept', async (t) => {
  const { rig, office, old, phone, list } = await three(t);
  assert.equal(typeof removes(office, old.me), 'object');
  const was = sent(list());
  const { notice } = await word(await asksList(rig, phone, { way: sent(phone.speaker.way()) }), 'notice');
  assert.ok(phone.speaker.hear(office.me, sent(notice) as never).holds);
  assert.equal(phone.is, 'out');
  assert.deepEqual(sent(list()), was);
  assert.deepEqual(rig.seen, []);
});

test('no way that is not signed step by step from a device in this list brings anybody in', async (t) => {
  const { rig, phone, list } = await three(t);
  const [stranger, friend] = [await pc(t, 'stranger'), await pc(t, 'friend')];
  await stranger.speaker.begin();
  assert.equal(await joins(friend, stranger), 'in');
  const was = sent(list());
  const way = sent(phone.speaker.way()!) as Entry[];
  const foreign = sent(friend.speaker.way()!) as Entry[];
  const last = way.at(-1) as Entry & { sig: string };
  const cases: [string, Pc, unknown][] = [
    ['another person\'s way', friend, foreign],
    ['the way of a device of this person, shown by a stranger', friend, way],
    ['a last step to the stranger under the old signature', friend, [...way.slice(0, -1), { ...last, key: friend.me }]],
    ['a step that nobody signed', phone, [...way.slice(0, -1), { ...last, sig: Buffer.alloc(64, 7).toString('base64url') }]],
    ['only the steps before it', phone, way.slice(0, -1)],
    ['no list', phone, { length: 1 }],
    ['nothing', phone, []],
    ['far too much', phone, Array.from({ length: 65 }, () => last)],
  ];
  for (const [why, who, shown] of cases) {
    const heard = await asksList(rig, who, { way: shown });
    await until(why, () => heard.over || heard.words.length > 1);
    assert.ok(heard.words.every(({ t: kind }) => kind === 'unknown'), why);
    assert.deepEqual(sent(list()), was, why);
  }
  assert.deepEqual(rig.seen, []);
});

test('of a way only the steps down to its own key are kept', async (t) => {
  const { rig, old, phone, list } = await three(t);
  const more = await pc(t, 'more');
  assert.equal(await joins(more, old), 'in');
  const way = sent(phone.speaker.way()!) as Entry[];
  const beside = old.store.look().list!.find((entry) => entry.t === 'add' && entry.key === more.me)!;
  const made = { ...beside, key: someKey() };
  const { list: given } = await word(await asksList(rig, phone, { way: sent([...way, beside, made]) }), 'list');
  for (const kept of [list(), given as Entries]) assert.deepEqual(kept.flatMap((entry) => (entry.t === 'add' ? [entry.key] : [])).sort(), [old.me, phone.me].sort());
});

test('a removal in the way puts nobody out', async (t) => {
  const { rig, office, old, phone, list } = await three(t);
  assert.equal(typeof removes(old, office.me), 'object');
  const removal = old.store.look().list!.find((entry) => entry.t === 'remove')!;
  const heard = await asksList(rig, phone, { way: sent([...phone.speaker.way()!, removal]) });
  await until('its answer', () => heard.over || heard.words.length > 1);
  assert.equal(list().some((entry) => entry.t === 'remove'), false);
  assert.equal(office.is, 'in');
});

test('the list goes only to whoever signs for this very question with the key it names', async (t) => {
  const { rig, old, phone } = await three(t);
  const stranger = await pc(t, 'stranger');
  await stranger.speaker.begin();
  for (const ask of [{ key: old.me }, { key: phone.me }]) {
    const heard = await asksList(rig, stranger, ask);
    await until('it ends', () => heard.over);
    assert.deepEqual(heard.words, []);
  }
  for (const wrong of [{ to: phone.me }, { over: 'an earlier question' }]) {
    const heard = await asksList(rig, old, wrong);
    await until('it ends', () => heard.over);
    assert.deepEqual(heard.words, []);
  }
  const unknown = await asksList(rig, stranger);
  await word(unknown, 'unknown');
  assert.equal(unknown.words.length, 1);
});

test('thirty ways that bring nobody in: what the own devices may ask is as before', async (t) => {
  const { rig, old, phone } = await three(t);
  const stranger = await pc(t, 'stranger');
  await stranger.speaker.begin();
  for (let i = 0; i < 30; i++) await word(await asksList(rig, stranger), 'unknown');
  const more = await asksList(rig, stranger);
  await until('it ends', () => more.over);
  assert.deepEqual(more.words, []);
  await word(await asksList(rig, old), 'list');
  await word(await asksList(rig, phone, { way: sent(phone.speaker.way()) }), 'list'); // nor of what one asks that nobody here knows yet
});

test('thirty requests with a wrong signature: what the device they name may ask is as before', async (t) => {
  const { rig, old } = await three(t);
  const stranger = await pc(t, 'stranger');
  await stranger.speaker.begin();
  for (let i = 0; i < 30; i++) assert.equal(await ended(await asksList(rig, stranger, { key: old.me })), 'unavailable');
  await word(await asksList(rig, old), 'list');
});

test('one device asks thirty times a minute at most', async (t) => {
  const { rig, old } = await three(t);
  for (let i = 0; i < 30; i++) await word(await asksList(rig, old), 'list');
  assert.equal(await ended(await asksList(rig, old)), 'unavailable');
  rig.time.run(60_000);
  await word(await asksList(rig, old), 'list');
});

test('six hundred questions a minute are looked at, whoever asks', async (t) => {
  const { rig, old } = await three(t);
  const wrong = { key: old.me, to: rig.pc.me, sig: old.speaker.sign(Buffer.from('another question')) };
  for (let i = 0; i < 599; i++) {
    const heard = await asksList(rig, old, wrong);
    while (!heard.over) await new Promise(setImmediate);
  }
  await word(await asksList(rig, old), 'list');
  assert.equal(await ended(await asksList(rig, old)), 'unavailable');
  rig.time.run(60_000);
  await word(await asksList(rig, old), 'list');
});

test('a way that brings its device in takes nothing from the ten', async (t) => {
  const { rig, old } = await three(t);
  const more = await Promise.all(Array.from({ length: 12 }, (_, i) => pc(t, `more${i}`)));
  for (const one of more) assert.equal(await joins(one, old), 'in');
  for (const one of more) await word(await asksList(rig, one, { way: sent(one.speaker.way()) }), 'list');
});

test('a removed device can sign ways without an end: ten of them are looked at in a minute', async (t) => {
  const { rig, office, old, phone } = await three(t);
  assert.equal(typeof removes(office, old.me), 'object');
  const way = sent(phone.speaker.way());
  for (let i = 0; i < 10; i++) await word(await asksList(rig, phone, { way }), 'notice');
  assert.equal(await ended(await asksList(rig, phone, { way })), 'unavailable');
});

test('ten ways that do not hold are looked at in a minute, no more; a device that is in still gets its list', async (t) => {
  const { rig, old, phone } = await three(t);
  const stranger = await pc(t, 'stranger');
  await stranger.speaker.begin();
  for (let i = 0; i < 10; i++) {
    const heard = await asksList(rig, stranger, { way: [] });
    await until('its answer', () => heard.over || heard.words.length > 1);
  }
  const heard = await asksList(rig, phone, { way: sent(phone.speaker.way()) });
  await ended(heard);
  assert.ok(heard.words.every(({ t: kind }) => kind === 'unknown'));
  await word(await asksList(rig, old), 'list');
  await rig.time.run(60_000);
  await word(await asksList(rig, phone, { way: sent(phone.speaker.way()) }), 'list');
});
