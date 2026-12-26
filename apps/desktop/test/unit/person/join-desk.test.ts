// The device that is in and the requests it hears: which of them come in, which do not, and that none of them holds up another.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { standingOf } from '../../../src/shared/person/index.ts';
import { Tries } from '../../../src/runtime/person/join/tries.ts';
import { JOIN_MS } from '../../../src/runtime/person/join/words.ts';
import { asks, clockOf, comes, deskOf, ended, first, guesses, holds, others, settled, someKey, talks, types, word, type Asker, type DeskRig } from './join-rig.ts';
import { until } from './homes.ts';
import { joins, meet, pc, removes, type Pc } from './pcs.ts';

const inList = (one: Pc) => standingOf(one.store.look().list ?? []).in.size;
const MINUTE = 60_000;

test('the right digits let the new device in, and only then its name is known here', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const { in: come } = await comes(phone, rig, { digits: '47', more: { card: { name: 'Mallory', kind: 'pc' }, name: 'Mallory' } });
  await holds(rig, 1);
  assert.deepEqual(rig.desk.state(), { count: 1, kind: 'phone', until: rig.time.at + 5 * MINUTE });
  assert.deepEqual(rig.seen, ['ring']);
  const entered = await types(rig, '47', come) as { ok: true; key: string; name: string };
  assert.equal(await come, 'in');
  assert.equal(entered.ok, true);
  assert.equal(entered.name, 'New');
  assert.equal(entered.key, phone.me);
  assert.equal(inList(rig.pc), 2);
  assert.equal(inList(phone), 2);
  assert.deepEqual(rig.seen, ['ring', 'came']);
  assert.equal(rig.desk.state(), undefined);
});

test('ten requests at once through a server that counts nothing: two are held, and no digits go to them while one was refused', async (t) => {
  const rig = await first(t);
  const ten = await Promise.all(Array.from({ length: 10 }, (_, i) => asks(rig, { digits: String(i).padStart(2, '0') })));
  await until('eight are refused', () => ten.filter(({ over, code }) => over && code === 'full').length === 8);
  assert.equal(rig.desk.state()?.count, 2);
  assert.equal(rig.desk.state()?.full, true);
  const held = ten.filter(({ over }) => !over);
  assert.deepEqual(await types(rig, held[0]!.digits), { no: 'full' });
  assert.equal(held.some(({ words }) => words.length), false, 'nobody may have been given a guess');
  assert.equal(inList(rig.pc), 1);
});

test('while strangers hold the places of the server, the own device still comes in on the own network', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const strangers = await Promise.all(['11', '47', '13'].map((digits) => asks(rig, { digits })));
  await until('one is refused', () => strangers.some(({ over }) => over));
  const { in: come } = await comes(phone, rig, { digits: '47', address: '192.168.1.20' });
  await holds(rig, 3);
  const entered = await types(rig, '47', come) as { ok?: true; key?: string };
  assert.equal(entered.ok, true);
  assert.equal(entered.key, phone.me);
  assert.equal(strangers.some(({ words }) => words.length), false, 'the strangers were asked nothing');
});

test('a newer request pushes no older one out', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const { asker } = await comes(phone, rig, { digits: '47' });
  await holds(rig, 1);
  for (let i = 0; i < 5; i++) await asks(rig);
  await settled(rig);
  assert.equal(asker.over, false);
  assert.equal(rig.desk.state()?.count, 2);
});

test('one entry is one try for each request it was tried against, and closes all of them', async (t) => {
  const rig = await first(t);
  const three = [await asks(rig, { digits: '11' }), await asks(rig, { digits: '12' }), await asks(rig, { digits: '13', address: '192.168.1.66' })];
  await holds(rig, 3);
  assert.deepEqual(await types(rig, '47'), { no: 'no-match' });
  for (const one of three) assert.equal(await ended(one), 'no_match');
  assert.deepEqual(three.map(({ words }) => words.filter(({ t: type }) => type === 'answer').length), [1, 1, 1]);
  assert.equal(rig.desk.state(), undefined);
  assert.deepEqual(await types(rig, '11'), { no: 'none' });
  assert.equal(inList(rig.pc), 1);
});

test('two that both prove the digits: one of them guessed, so neither comes in', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const { asker, in: come } = await comes(phone, rig, { digits: '47' });
  const lucky = await asks(rig, { digits: '47' });
  await holds(rig, 2);
  assert.deepEqual(await types(rig, '47', lucky.prove()), { no: 'two' });
  assert.equal(await ended(asker), 'no_match');
  assert.equal(await ended(lucky), 'no_match');
  await assert.rejects(Promise.race([come, new Promise((_, no) => setTimeout(() => no(new Error('no list')), 300))]));
  assert.equal(inList(rig.pc), 1);
  assert.equal(rig.seen.includes('came'), false);
});

test('a second right proof counts too while the first one still asks the other devices', async (t) => {
  const rig = await first(t);
  const slow = await asks(rig, { digits: '47' }); // proves at once and gives no word yet
  const late = await asks(rig, { digits: '47' });
  await holds(rig, 2);
  const typed = rig.desk.enter('47');
  await slow.prove();
  const { end } = await late.look();
  await new Promise((resolve) => setTimeout(resolve, 300));
  rig.time.run(6_000); // the time for the proofs is over, and one is right: it is not in yet
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(late.over, false);
  late.talk.say({ t: 'end', end });
  assert.deepEqual(await typed, { no: 'two' });
  assert.equal(inList(rig.pc), 1);
});

test('a right guess that is not sent back in time was a wrong entry, and an end that comes later opens nothing', async (t) => {
  const rig = await first(t);
  const sly = await asks(rig, { digits: '47' });
  await holds(rig, 1);
  const typed = rig.desk.enter('47');
  const { end } = await sly.look(); // it knows now that it guessed right
  rig.time.run(6_000);
  assert.deepEqual(await typed, { no: 'no-match' });
  sly.talk.say({ t: 'end', end });
  assert.equal(await ended(sly), 'no_match');
  assert.equal(rig.desk.state(), undefined);
  assert.equal(new Tries(path.join(rig.pc.dir, 'tries'), clockOf(rig.time)).quiet, false);
  for (let i = 0; i < 2; i++) { await asks(rig); await holds(rig, 1); await rig.desk.decline(); }
  assert.equal(rig.desk.quiet, true, 'the held-back end was counted with the two others');
});

for (const [how, stops] of [
  ['gives no word of its own key in time', (rig: DeskRig) => rig.time.run(JOIN_MS)],
  ['ends it before the word of its own key', (_: DeskRig, one: Asker) => one.talk.end('cancelled')],
] as const) test(`right digits and a right proof, and then the new device ${how}: a wrong entry like any other, and its place is free`, async (t) => {
  const rig = await first(t);
  const one = await asks(rig, { digits: '47' });
  await holds(rig, 1);
  const typed = rig.desk.enter('47');
  await one.prove();
  one.talk.say({ t: 'gone', key: someKey() });
  await word(one, 'gone'); // under the keys of the proof: the desk has looked at it and waits for the word
  assert.equal(rig.desk.state()?.count, 1);
  stops(rig, one);
  assert.deepEqual(await typed, { no: 'no-match' });
  assert.equal(rig.desk.state(), undefined);
  assert.equal(inList(rig.pc), 1);
  assert.equal(rig.seen.includes('came'), false);
  assert.equal(rig.desk.quiet, false);
  for (let i = 0; i < 2; i++) { await asks(rig); await holds(rig, 1); await rig.desk.decline(); }
  assert.equal(rig.desk.quiet, true, 'the entry was counted with the two others');
});

test('the no of the person goes out as a sealed word before the end, to each that asks', async (t) => {
  const rig = await first(t);
  const [far, near] = [await asks(rig), await asks(rig, { address: '192.168.1.20' })];
  await holds(rig, 2);
  await rig.desk.decline();
  for (const one of [far, near]) {
    assert.equal(await ended(one), 'declined');
    assert.deepEqual(one.words, [{ t: 'declined' }]);
  }
  const scan = await asks(rig, { scanned: rig.desk.openCode().value });
  await word(scan, 'here');
  await rig.desk.decline();
  await ended(scan);
  assert.deepEqual(scan.words, [{ t: 'here' }, { t: 'declined' }]);
});

test('a request that was tried or refused does not come back: the same words open nothing a second time', async (t) => {
  const rig = await first(t);
  const once = await asks(rig, { digits: '11' });
  await holds(rig, 1);
  assert.deepEqual(await types(rig, '47'), { no: 'no-match' });
  const [mine, theirs] = talks();
  let code: string | undefined;
  mine.hear({ word: () => {}, end: (why) => { code = why ?? 'none'; } });
  rig.desk.hear({ talk: theirs, ...once.sent });
  await until('it is refused', () => code);
  assert.equal(code, 'unavailable');
  assert.equal(rig.desk.state(), undefined);
});

test('one address on the own network has one request, and what is refused there never shows as full', async (t) => {
  const rig = await first(t);
  const one = await asks(rig, { address: '192.168.1.66' });
  await holds(rig, 1);
  const again = await asks(rig, { address: '192.168.1.66' });
  assert.equal(await ended(again), 'full');
  assert.equal(rig.desk.state()?.full, undefined);
  const other = await asks(rig, { address: '192.168.1.67' });
  assert.equal(await ended(other), 'full');
  assert.equal(rig.desk.state()?.full, undefined, 'the digits still go to all that are held');
  assert.equal(one.over, false);
});

test('a point that nobody honest sends takes no place and is no entry', async (t) => {
  const rig = await first(t);
  const bad = await asks(rig, { more: { ask: { key: someKey(), request: Buffer.alloc(16, 7).toString('base64url'), y: Buffer.alloc(32).toString('base64url') } } });
  await settled(rig);
  assert.deepEqual(await types(rig, '47'), { no: 'none' });
  assert.ok(bad.over);
  assert.equal(rig.desk.state(), undefined);
  for (let i = 0; i < 2; i++) { await asks(rig); await holds(rig, 1); await rig.desk.decline(); }
  assert.equal(rig.desk.quiet, false, 'it was counted');
});

test('after three requests that came to nothing it holds the next one without ringing, also after a restart, until somebody came in', async (t) => {
  const rig = await first(t);
  await asks(rig); await holds(rig, 1); await rig.desk.decline(); // declined
  await asks(rig); await holds(rig, 1); rig.time.run(5 * MINUTE + 1); // ran out
  await holds(rig, 0);
  await asks(rig, { digits: '11' }); await holds(rig, 1); await types(rig, '47'); // wrong
  assert.equal(rig.desk.quiet, true);
  rig.desk.stop();
  const after = await deskOf(t, rig.pc, rig.time);
  const phone = await pc(t, 'phone');
  const { in: come } = await comes(phone, after, { digits: '47' });
  await holds(after, 1);
  assert.equal(after.desk.state()?.quiet, true);
  assert.deepEqual(after.seen, []);
  await types(after, '47', come);
  assert.equal(await come, 'in');
  assert.equal(after.desk.quiet, false);
  await asks(after);
  await holds(after, 1);
  assert.deepEqual(after.seen, ['came', 'ring']);
});

test('it rings again once one the person said no to came in through another device', async (t) => {
  const rig = await first(t);
  const [tablet, phone] = [await pc(t, 'tablet'), await pc(t, 'phone')];
  assert.equal(await joins(tablet, rig.pc), 'in');
  const key = await phone.speaker.newKey();
  for (const one of [key, someKey(), someKey()]) { await asks(rig, { key: one }); await holds(rig, 1); await rig.desk.decline(); }
  rig.desk.listed();
  assert.equal(rig.desk.quiet, true, 'none of them is in');
  const join = randomBytes(16).toString('base64url');
  const given = phone.speaker.joinBy({ root: rig.root, by: tablet.me, join });
  assert.ok(typeof given === 'object');
  assert.equal(typeof tablet.speaker.letIn({ key, join, ...given }), 'object');
  meet(tablet, rig.pc);
  rig.desk.listed();
  assert.equal(rig.desk.quiet, false);
});

test('opening the code rings again', async (t) => {
  const rig = await first(t);
  for (let i = 0; i < 3; i++) { await asks(rig); await holds(rig, 1); await rig.desk.decline(); }
  assert.equal(rig.desk.quiet, true);
  rig.desk.openCode();
  assert.equal(rig.desk.quiet, false);
});

test('a scan has a place of its own, and the digits are tried against it alone', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const strangers = await Promise.all(['47', '47', '47'].map((digits) => asks(rig, { digits })));
  await until('the places are taken', () => strangers.some(({ over }) => over));
  const { value } = rig.desk.openCode();
  const { in: come } = await comes(phone, rig, { digits: '47', scanned: value });
  await until('it is there', () => rig.desk.state()?.scanned);
  assert.deepEqual(rig.desk.state(), { count: 1, kind: 'phone', until: rig.time.at + 5 * MINUTE, scanned: true });
  assert.equal((await types(rig, '47', come) as { ok?: true }).ok, true);
  assert.equal(strangers.some(({ words }) => words.length), false);
});

test('one code has one place: a second scan of it is refused and pushes nobody out', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const { value } = rig.desk.openCode();
  const { in: come } = await comes(phone, rig, { digits: '47', scanned: value });
  await until('it is there', () => rig.desk.state()?.scanned);
  const second = await asks(rig, { digits: '48', scanned: value });
  assert.equal(await ended(second), 'full');
  assert.equal(rig.desk.state()?.count, 1);
  assert.equal(rig.desk.state()?.full, undefined, 'the digits are for the one that is held');
  assert.equal((await types(rig, '47', come) as { ok?: true; key?: string }).key, phone.me);
  assert.deepEqual(second.words, []);
});

const gone = (rig: DeskRig) => until('nobody asks any more', () => !rig.desk.state());

test('a scan hears at once that it is held, before anything else; a typed number and a refused scan hear nothing', async (t) => {
  const rig = await first(t);
  const typed = await asks(rig);
  const { value } = rig.desk.openCode();
  const scan = await asks(rig, { scanned: value });
  assert.deepEqual(await word(scan, 'here'), { t: 'here' });
  assert.equal(await ended(await asks(rig, { scanned: value })), 'full');
  await settled(rig);
  assert.deepEqual([typed.words, scan.words.length], [[], 1]);
});

test('a scan that ends once its digits show: they are tried against nobody else, also after the code was opened again', async (t) => {
  const rig = await first(t);
  const scan = await asks(rig, { digits: '47', scanned: rig.desk.openCode().value });
  await word(scan, 'here');
  const strangers = [await asks(rig, { digits: '47' }), await asks(rig, { digits: '48' })];
  await settled(rig);
  scan.talk.end();
  await holds(rig, 2);
  assert.deepEqual(await types(rig, '47'), { no: 'scan' });
  rig.desk.openCode();
  assert.deepEqual(await types(rig, '48'), { no: 'scan' });
  await settled(rig);
  assert.deepEqual(strangers.map((one) => [guesses(one), one.over]), [[0, false], [0, false]], 'nothing was tried, and they still wait');
  assert.equal(inList(rig.pc), 1);
});

test('digits that were refused for a scan are no wrong entry: the next request rings', async (t) => {
  const rig = await first(t);
  const scan = await asks(rig, { scanned: rig.desk.openCode().value });
  await word(scan, 'here');
  scan.talk.end();
  await gone(rig);
  await asks(rig, { digits: '11' });
  await holds(rig, 1);
  for (let i = 0; i < 5; i++) assert.deepEqual(await types(rig, '47'), { no: 'scan' });
  assert.equal(new Tries(path.join(rig.pc.dir, 'tries'), clockOf(rig.time)).quiet, false);
  await asks(rig, { digits: '12' });
  await holds(rig, 2);
  assert.deepEqual(rig.seen, ['ring', 'ring', 'ring']);
});

test('five minutes after the last scan a typed number gets in again', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const { value } = rig.desk.openCode();
  for (const wait of [3 * MINUTE, 5 * MINUTE - 1]) {
    const scan = await asks(rig, { scanned: value });
    await word(scan, 'here');
    scan.talk.end();
    await gone(rig);
    rig.time.run(wait);
  }
  const { in: come } = await comes(phone, rig, { digits: '47' });
  await holds(rig, 1);
  assert.deepEqual(await types(rig, '47'), { no: 'scan' }, 'the second scan counts, not the first');
  rig.time.run(1);
  assert.equal((await types(rig, '47', come) as { ok?: true }).ok, true);
  assert.equal(inList(rig.pc), 2);
});

test('a second scan in between gets in at once, and after it typed numbers do too', async (t) => {
  const rig = await first(t);
  const [phone, tablet] = [await pc(t, 'phone'), await pc(t, 'tablet')];
  const lost = await asks(rig, { scanned: rig.desk.openCode().value });
  await word(lost, 'here');
  lost.talk.end();
  await gone(rig);
  const stranger = await asks(rig, { digits: '47' });
  const again = await comes(phone, rig, { digits: '47', scanned: rig.desk.openCode().value });
  await word(again.asker, 'here');
  assert.equal((await types(rig, '47', again.in) as { key?: string }).key, phone.me);
  assert.equal(guesses(stranger), 0);
  stranger.talk.end();
  await gone(rig);
  const typed = await comes(tablet, rig, { digits: '12' });
  await holds(rig, 1);
  assert.equal((await types(rig, '12', typed.in) as { key?: string }).key, tablet.me);
});

test('a scan whose mark does not hold switches nothing: typed numbers go on', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  rig.desk.openCode();
  const wrong = await asks(rig, { scanned: new Uint8Array(16).fill(7) });
  assert.equal(await ended(wrong), 'unavailable');
  assert.deepEqual(wrong.words, []);
  const { in: come } = await comes(phone, rig, { digits: '47' });
  await holds(rig, 1);
  assert.equal((await types(rig, '47', come) as { key?: string }).key, phone.me);
});

test('a device that is in already does not ask to join: it takes no place and rings nowhere', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const { in: come } = await comes(phone, rig, { digits: '47' });
  await holds(rig, 1);
  await types(rig, '47', come);
  const rang = rig.seen.length;
  assert.equal(await ended(await asks(rig, { key: phone.me })), 'unavailable');
  assert.equal(rig.desk.state(), undefined);
  assert.equal(rig.seen.length, rang);
});

test('a value that does not fit is refused like any broken request while a code is open', async (t) => {
  const rig = await first(t);
  rig.desk.openCode();
  assert.equal(await ended(await asks(rig, { scanned: new Uint8Array(16).fill(7) })), 'unavailable');
  assert.equal(rig.desk.state(), undefined);
  assert.deepEqual(rig.seen, []);
});

test('a code counts once, five minutes after its view was closed at most, and the next view shows another one', async (t) => {
  const rig = await first(t);
  const { value: old } = rig.desk.openCode();
  const { value } = rig.desk.openCode();
  assert.notDeepEqual(old, value);
  assert.equal(await ended(await asks(rig, { scanned: old })), 'unavailable');
  rig.desk.codeClosed();
  rig.time.run(4 * MINUTE);
  const phone = await pc(t, 'phone');
  const { in: come } = await comes(phone, rig, { digits: '47', scanned: value });
  await until('it is there', () => rig.desk.state()?.scanned);
  await types(rig, '47', come);
  assert.equal(await come, 'in');
  assert.equal(await ended(await asks(rig, { scanned: value })), 'unavailable', 'used up');
  const { value: next } = rig.desk.openCode();
  rig.desk.codeClosed();
  rig.time.run(5 * MINUTE + 1);
  assert.equal(await ended(await asks(rig, { scanned: next })), 'unavailable', 'too late');
});

test('a request that comes by both ways is one request, and moves to the own network when strangers hold the server', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const { asker } = await comes(phone, rig, { digits: '47' });
  await holds(rig, 1);
  const [mine, theirs] = talks();
  let code: string | undefined;
  mine.hear({ word: () => {}, end: (why) => { code = why; } });
  rig.desk.hear({ talk: theirs, ...asker.sent, address: '192.168.1.20' });
  assert.equal(await ended(asker), 'taken');
  assert.equal(rig.desk.state()?.count, 1);
  assert.equal(code, undefined);
});

test('a request that the server holds is refused on the own network, where another one lies: no digits go to that one', async (t) => {
  const rig = await first(t);
  const other = await asks(rig, { digits: '11', address: '192.168.1.30' });
  const own = await asks(rig, { digits: '47' });
  await holds(rig, 2);
  const [mine, theirs] = talks();
  let code: string | undefined;
  mine.hear({ word: () => {}, end: (why) => { code = why; } });
  rig.desk.hear({ talk: theirs, ...own.sent, address: '192.168.1.20' });
  await until('it is refused there', () => code);
  assert.deepEqual([code, own.over, rig.desk.state()?.count], ['taken', false, 2]);
  rig.desk.full();
  await settled(rig);
  assert.deepEqual(await types(rig, '47'), { no: 'full' });
  assert.deepEqual([other.words, own.words], [[], []], 'nobody was given a guess');
});
test('a device that was removed does not come back in with its old key', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const { in: come } = await comes(phone, rig, { digits: '47' });
  await holds(rig, 1);
  await types(rig, '47', come);
  const key = phone.me;
  assert.equal(typeof removes(rig.pc, key), 'object');
  const back = await asks(rig, { digits: '52', key });
  await settled(rig);
  if (rig.desk.state()) {
    const typed = rig.desk.enter('52');
    const { join } = await back.prove();
    back.talk.say({ t: 'join', sig: phone.speaker.sign(Buffer.from(join)), card: { name: 'Back', kind: 'phone' } });
    assert.deepEqual(await typed, { no: 'no-match' });
  }
  assert.equal(inList(rig.pc), 1);
});

test('what is not two digits is no entry: it closes nothing and counts for nothing', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const { in: come } = await comes(phone, rig, { digits: '47' });
  await holds(rig, 1);
  for (const typed of ['4', '474', '4a', ' 47', '']) await assert.rejects(rig.desk.enter(typed), /two digits/);
  await types(rig, '47', come);
});

test('when the entry cannot be written down, nobody gets the guess', async (t) => {
  const rig = await first(t);
  const file = path.join(rig.pc.dir, 'tries');
  const one = await asks(rig, { digits: '47' });
  await holds(rig, 1);
  mkdirSync(path.join(file, 'in-the-way'), { recursive: true });
  await assert.rejects(rig.desk.enter('47'), /could not write/);
  assert.equal(one.words.length, 0);
  rmSync(file, { recursive: true });
  assert.equal(((await types(rig, '47', one.prove().then(({ join }) => one.talk.say({ t: 'join', sig: 'x', join })))) as { no?: string }).no, 'no-match');
});

test('requests beyond the count are refused before they are opened, and the one that was there stays', async (t) => {
  const rig = await first(t);
  const one = await asks(rig);
  await holds(rig, 1);
  let refused = 0;
  for (let i = 0; i < 500; i++) {
    const [mine, theirs] = talks();
    mine.hear({ word: () => {}, end: (why) => { if (why === 'full') refused++; } });
    rig.desk.hear({ talk: theirs, e: someKey(), c: 'x' });
  }
  await until('most are refused at once', () => refused >= 460);
  assert.equal(one.over, false);
  assert.equal(rig.desk.state()?.count, 1);
});

test('an app that speaks another version hears that, and rings nowhere', async (t) => {
  const rig = await first(t);
  assert.equal(await ended(await asks(rig, { v: 2 })), 'old_app');
  assert.deepEqual(rig.seen, []);
  assert.notEqual(others('99'), '99');
});
