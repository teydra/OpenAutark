// The new device and whoever answers it for the number: which of them it takes and which it does not, and that it comes to its own
// person's device.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { answerTalk, newBox, openJson, openTalk, sealJson } from '../../../src/shared/link/index.ts';
import { fingerprintOf, fromB64url } from '../../../src/runtime/devices/keys.ts';
import { Request, type Found, type Right, type Stop } from '../../../src/runtime/person/join/request.ts';
import { SealedTalk, type Word } from '../../../src/runtime/person/join/sealed.ts';
import { goneOf, saysOut } from '../../../src/runtime/person/join/told.ts';
import { Tries } from '../../../src/runtime/person/join/tries.ts';
import { verify } from '../../../src/runtime/person/own.ts';
import { asks, cheat, clockOf, comes, deskOf, ended, first, holds, others, someKey, talks, word, type DeskRig } from './join-rig.ts';
import { until } from './homes.ts';
import { joins, pc, removes } from './pcs.ts';
import { fakeTimers, type FakeTimers } from './timers.ts';

const NUMBER = '000000000';
const MINUTE = 60_000;
type To = ConstructorParameters<typeof Request>[0]['to'];

function asking(t: TestContext, { to = { number: NUMBER }, key = someKey(), time = fakeTimers(Date.UTC(2026, 11, 24)), tries: kept }: { to?: To; key?: string; time?: FakeTimers; tries?: Tries } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'asking-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'tries');
  const tries = kept ?? new Tries(file, clockOf(time));
  const request = new Request({ to, key, kind: 'phone', tries, clock: clockOf(time), timers: time.timers, changed: () => {} });
  t.after(() => request.cancel());
  let over: Right | Stop | undefined;
  void request.outcome.then((outcome) => { over = outcome; });
  return {
    request, time, tries, file, key,
    digits: async () => (await until('the digits', () => request.shown)).digits,
    over: () => over,
    stop: async () => { const outcome = await request.outcome; assert.ok('stop' in outcome, 'somebody was taken'); return outcome; },
    taken: async () => { const outcome = await request.outcome; assert.ok('proven' in outcome, `it stopped: ${JSON.stringify(outcome)}`); return outcome; },
  };
}
const codeOf = (rig: DeskRig, value: Uint8Array) => ({ code: { number: NUMBER, device: fingerprintOf(fromB64url(rig.pc.me)), value, at: [] } });

test('the digits typed on the own device take that device, and no other word is needed', async (t) => {
  const rig = await first(t);
  const one = asking(t);
  one.request.add(rig.found());
  one.request.complete();
  const digits = await one.digits();
  assert.match(digits, /^\d\d$/);
  await holds(rig, 1);
  rig.desk.enter(digits).catch(() => {});
  const { by, root, told } = await one.taken();
  assert.deepEqual({ by, root, told }, { by: rig.pc.me, root: rig.root, told: [] });
  assert.equal(one.request.shown, undefined);
});

test('three answer and the first proof is wrong: it is over for all three, and one entry is counted', async (t) => {
  const root = someKey();
  const three = await Promise.all([1, 2, 3].map(() => cheat(root)));
  const one = asking(t);
  for (const { found } of three) one.request.add(found);
  one.request.complete();
  const digits = await one.digits();
  await until('all are asked', () => three.every((each) => each.asked()));
  await three[0]!.says(others(digits, 1));
  assert.equal((await one.stop()).stop, 'no-match');
  for (const each of three) assert.equal(await ended(each), 'no_match');
  await three[1]!.says(digits); // the right ones now, too late
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(three[1]!.words.some(({ t: type }) => type === 'end'), false);
  for (let i = 0; i < 3; i++) assert.equal(one.tries.wrong(NUMBER), true);
  assert.equal(one.tries.rest(NUMBER), undefined, 'four in all');
});

test('a right answer is not taken when a wrong one comes beside it', async (t) => {
  const root = someKey();
  const lucky = await cheat(root);
  const wrong = await cheat(root);
  const one = asking(t);
  one.request.add(lucky.found);
  one.request.add(wrong.found);
  const digits = await one.digits();
  await lucky.says(digits);
  await word(wrong, 'gone'); // the right one is proved, the others are asked about it
  await wrong.says(others(digits));
  assert.equal((await one.stop()).stop, 'no-match');
  assert.equal(await ended(lucky), 'no_match');
});

test('two right proofs: neither is taken', async (t) => {
  const root = someKey();
  const [lucky, real] = [await cheat(root), await cheat(root)];
  const one = asking(t);
  one.request.add(lucky.found);
  one.request.add(real.found);
  const digits = await one.digits();
  await lucky.says(digits);
  await word(real, 'gone');
  await real.says(digits);
  assert.equal((await one.stop()).stop, 'no-match');
});

test('forty devices behind one number: sixteen are asked at most', async (t) => {
  const root = someKey();
  const many = await Promise.all(Array.from({ length: 40 }, () => cheat(root)));
  const one = asking(t);
  for (const { found } of many) one.request.add(found);
  one.request.complete();
  await one.digits();
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(many.filter((each) => each.asked()).length, 16);
});

test('two My IDs behind one number: no digits are shown, and nobody is taken, also when the second comes later', async (t) => {
  const [a, b] = [await cheat(someKey()), await cheat(someKey())];
  const one = asking(t);
  one.request.add(a.found);
  one.request.add(b.found);
  assert.equal(one.request.shown, undefined);
  assert.equal((await one.stop()).stop, 'two-ids');
  const later = asking(t);
  later.request.add(a.found);
  await later.digits();
  later.request.add(b.found);
  assert.equal((await later.stop()).stop, 'two-ids');
  assert.equal(later.request.shown, undefined);
  assert.equal(await ended(a), 'cancelled');
});

test('words that are passed on from one box to another fit neither side', async (t) => {
  const rig = await first(t);
  const box = await newBox();
  const key = someKey();
  const found: Found = {
    person: { root: someKey(), devices: [{ fp: fingerprintOf(fromB64url(key)), pub: key, box: box.pub, links: [] }] },
    ask: async (_fp, { e, c }) => {
      const cipher = (await answerTalk(box, e))!;
      const { ask } = (await openJson(cipher, c)) as { ask: object };
      const on = await openTalk(rig.box.pub);
      const sent = await sealJson(on.cipher, { v: 1, kind: 'phone', ask: { ...ask, key } });
      const [mine, theirs] = talks();
      const [far, near] = talks();
      const [up, down] = [new SealedTalk(theirs, cipher), new SealedTalk(far, on.cipher)];
      up.hear({ word: (one: Word) => down.say(one), end: (code) => down.end(code) });
      down.hear({ word: (one: Word) => up.say(one), end: (code) => up.end(code) });
      rig.desk.hear({ talk: near, e: on.e, c: sent });
      return mine;
    },
  };
  const one = asking(t);
  one.request.add(found);
  one.request.complete();
  const digits = await one.digits();
  await holds(rig, 1);
  assert.deepEqual(await rig.desk.enter(digits), { no: 'no-match' });
  assert.equal((await one.stop()).stop, 'no-match');
  assert.equal(rig.pc.store.look().list!.length, 1);
});

test('a wrong answer before anybody can have typed says so, a later one does not', async (t) => {
  for (const [wait, soon] of [[0, true], [3_000, undefined]] as const) {
    const quick = await cheat(someKey());
    const one = asking(t);
    one.request.add(quick.found);
    const digits = await one.digits();
    one.time.run(wait);
    await quick.says(others(digits));
    assert.equal((await one.stop()).soon, soon);
  }
});

test('a device that was removed guesses right: another one of the person says so, and it is not taken', async (t) => {
  const rig = await first(t);
  const old = await pc(t, 'old');
  const { in: come } = await comes(old, rig, { digits: '47' });
  await holds(rig, 1);
  await rig.desk.enter('47');
  assert.equal(await come, 'in');
  assert.equal(typeof removes(rig.pc, old.me), 'object');
  const out = await cheat(rig.root, { key: old.me });
  const one = asking(t);
  one.request.add(out.found);
  one.request.add(rig.found());
  const digits = await one.digits();
  await holds(rig, 1);
  await out.says(digits);
  assert.equal((await one.stop()).stop, 'removed');
  assert.equal(await ended(out), 'cancelled');
});

test('a removal counts for the My ID it was made in, and only whole', async (t) => {
  const [one, old, other] = [await pc(t, 'one'), await pc(t, 'old'), await pc(t, 'other')];
  await one.speaker.begin();
  await other.speaker.begin();
  assert.equal(await joins(old, one), 'in');
  assert.equal(typeof removes(one, old.me), 'object');
  const { list, root } = one.store.look();
  const said = goneOf(list!, old.me);
  assert.equal(saysOut(said, { root: root!, by: old.me }, verify), true);
  assert.equal(saysOut(said, { root: other.store.look().root!, by: old.me }, verify), false);
  assert.equal(saysOut(said, { root: root!, by: other.me }, verify), false);
  for (let i = 0; i < said.length; i++) assert.equal(saysOut(said.filter((_, at) => at !== i), { root: root!, by: old.me }, verify), false, `without entry ${i}`);
});

test('a word longer than what is waited for ends the exchange, before it is whole', async () => {
  const [box, [mine, theirs]] = [await newBox(), talks()];
  const { e, cipher } = await openTalk(box.pub);
  const [says, hears] = [new SealedTalk(mine, cipher), new SealedTalk(theirs, (await answerTalk(box, e))!)];
  const heard: Word[] = [];
  let end: string | undefined;
  hears.hear({ word: (said) => { heard.push(said); }, end: (code) => { end = code ?? 'none'; } });
  const long = { t: 'x', text: 'x'.repeat(70_000) };
  hears.expect(80_000);
  says.say(long);
  assert.equal((await until('the long word', () => heard[0])).text, long.text);
  hears.expect(60_000);
  says.say(long);
  assert.equal(await until('the end', () => end), 'unreadable');
  assert.equal(heard.length, 1);
});

test('others who say nothing, nonsense or their own list about the one that proved it do not keep it out', async (t) => {
  const own = await first(t, 'own');
  const false1 = await first(t, 'other');
  const phone = await pc(t, 'phone');
  const { in: come } = await comes(phone, false1, { digits: '47' });
  await holds(false1, 1);
  await false1.desk.enter('47');
  await come;
  const [silent, loud, liar] = [await cheat(own.root), await cheat(own.root), await cheat(own.root)];
  const one = asking(t);
  for (const { found } of [own, silent, loud, liar].map((each) => ({ found: 'desk' in each ? each.found() : each.found }))) one.request.add(found);
  const digits = await one.digits();
  await holds(own, 1);
  void own.desk.enter(digits);
  await Promise.all([silent, loud, liar].map((each) => word(each, 'gone')));
  loud.talk().say({ t: 'gone', list: 'x'.repeat(5_000) });
  liar.talk().say({ t: 'gone', list: false1.pc.store.look().list });
  liar.talk().say({ t: 'gone', list: false1.pc.store.look().list });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(one.over(), undefined, 'it waits for the silent one');
  one.time.run(5_000);
  const { by, told } = await one.taken();
  assert.equal(by, own.pc.me);
  assert.ok(told.length <= 2);
  for (const each of [silent, loud, liar]) assert.ok((await until('an end', () => each.over)));
});

test('a scanned code asks its own device alone, however many others answer, and asks nobody about it', async (t) => {
  const rig = await first(t);
  const { value } = rig.desk.openCode();
  const [same, stranger] = [await cheat(rig.root), await cheat(someKey())];
  const one = asking(t, { to: codeOf(rig, value) });
  one.request.add(stranger.found);
  one.request.add(same.found);
  one.request.add(rig.found());
  one.request.add(stranger.found);
  one.request.complete();
  const digits = await one.digits();
  await until('it is there', () => rig.desk.state()?.scanned);
  void rig.desk.enter(digits);
  assert.equal((await one.taken()).by, rig.pc.me);
  assert.equal(same.asked() || stranger.asked(), false);
});

test('a scanned code: its value has to fit as well as its number', async (t) => {
  const rig = await first(t);
  rig.desk.openCode();
  const one = asking(t, { to: codeOf(rig, new Uint8Array(16).fill(9)) });
  one.request.add(rig.found());
  one.request.complete();
  assert.equal((await one.stop()).stop, 'scan', 'a code that is over: scan the one that stands there now');
  assert.equal(rig.desk.state(), undefined);
});

/** The words between a new device and `rig` wait here until the test passes them on. */
function carrier(rig: DeskRig) {
  const [mine, his] = talks();
  let theirs: Awaited<ReturnType<Found['ask']>> | undefined;
  let kept: Parameters<Found['ask']> | undefined;
  const found: Found = { person: rig.found().person, ask: async (...words) => { kept = words; return mine; } };
  return {
    found,
    asked: () => until('it was asked', () => kept),
    pass: async () => {
      const passed = theirs = await rig.found().ask(...kept!);
      passed.hear({ word: (one) => his.say(one), end: (code) => his.end(code) });
      his.hear({ word: (one) => passed.say(one), end: (code) => passed.end(code) });
    },
    say: (one: string) => his.say(one),
    /** The old device hears that it is over, the new one nothing. */
    cut: () => theirs!.end(),
  };
}
const calm = () => new Promise((resolve) => setTimeout(resolve, 60));

test('a scan that is said to be asked and is held back shows no digits, and half a minute later the code is to be scanned again', async (t) => {
  const rig = await first(t);
  const held = carrier(rig);
  const one = asking(t, { to: codeOf(rig, rig.desk.openCode().value) });
  one.request.add(held.found);
  one.request.complete();
  await held.asked();
  await calm();
  assert.equal(one.request.shown, undefined);
  one.time.run(29_999);
  await calm();
  assert.deepEqual([one.request.shown, one.over()], [undefined, undefined]);
  one.time.run(1);
  assert.deepEqual(await one.stop(), { stop: 'scan' });
});

test('a scan that ended while its digits stand there: the old device tries them against nobody', async (t) => {
  const rig = await first(t);
  const held = carrier(rig);
  const one = asking(t, { to: codeOf(rig, rig.desk.openCode().value) });
  one.request.add(held.found);
  await held.asked();
  await held.pass();
  const digits = await one.digits();
  assert.equal(one.request.shown!.until, one.time.at + 5 * MINUTE, 'five minutes from here');
  const strangers = [await asks(rig, { digits }), await asks(rig, { digits: others(digits) })];
  held.cut();
  await holds(rig, 2);
  assert.deepEqual(await rig.desk.enter(digits), { no: 'scan' });
  rig.desk.openCode();
  assert.deepEqual(await rig.desk.enter(digits), { no: 'scan' });
  await calm();
  assert.deepEqual(strangers.map(({ words, over }) => [words, over]), [[[], false], [[], false]]);
});

test('what does not come from the scanned device itself shows no digits', async (t) => {
  const rig = await first(t);
  const held = carrier(rig);
  const one = asking(t, { to: codeOf(rig, rig.desk.openCode().value) });
  one.request.add(held.found);
  await held.asked();
  held.say('{"t":"here"}'); // not sealed
  await calm();
  assert.equal(one.request.shown, undefined);
  one.request.complete();
  assert.equal((await one.stop()).stop, 'scan');
});

test('the word that a scan is held counts once and only for a scan: a second one does not make the digits stand longer', async (t) => {
  const rig = await first(t);
  const own = await cheat(rig.root, { key: rig.pc.me });
  const one = asking(t, { to: codeOf(rig, rig.desk.openCode().value) });
  one.request.add(own.found);
  one.request.complete();
  await until('it was asked', () => own.asked());
  await calm();
  own.talk().say({ t: 'here' });
  await one.digits();
  const stands = one.request.shown!.until;
  one.time.run(4 * MINUTE);
  own.talk().say({ t: 'here' });
  await calm();
  assert.equal(one.request.shown!.until, stands);
  one.time.run(MINUTE);
  assert.equal((await one.stop()).stop, 'late');

  const typed = asking(t);
  const other = await cheat(someKey());
  typed.request.add(other.found);
  await typed.digits();
  const before = typed.request.shown!.until;
  typed.time.run(MINUTE);
  other.talk().say({ t: 'here' });
  await calm();
  assert.equal(typed.request.shown!.until, before);
});

test('one request has one pair of digits for all, and the next one has its own', async (t) => {
  const seen = new Set<string>();
  const { found } = await cheat(someKey());
  for (let i = 0; i < 12; i++) {
    const one = asking(t);
    one.request.add(found);
    const digits = await one.digits();
    assert.equal(one.request.shown!.digits, digits);
    seen.add(digits);
    one.request.cancel();
    assert.equal(one.request.shown, undefined);
  }
  assert.ok(seen.size > 3);
});

test('five minutes after the digits stood there it is over for everybody', async (t) => {
  const slow = await cheat(someKey());
  const one = asking(t);
  one.request.add(slow.found);
  const digits = await one.digits();
  one.time.run(5 * MINUTE + 1);
  assert.equal((await one.stop()).stop, 'late');
  assert.equal(await ended(slow), 'timeout');
  await slow.says(digits);
  assert.equal(slow.words.length, 0);
});

test('why nobody could prove anything: no one there, all places taken, an old app, the way cut', async (t) => {
  const none = asking(t);
  none.request.complete();
  assert.deepEqual(await none.stop(), { stop: 'nobody' });

  for (const [code, stop] of [['full', 'full'], ['old_app', 'old-app'], ['unavailable', 'nobody'], ['timeout', 'late'], ['declined', 'nobody']] as const) {
    const refuses = await cheat(someKey());
    const one = asking(t);
    one.request.add(refuses.found);
    one.request.complete();
    await until('it was asked', () => refuses.asked() && refuses.talk());
    refuses.talk().end(code);
    assert.equal((await one.stop()).stop, stop, code);
  }
});

test('the person says no on one device: the whole request is over, with its last word alone and before any end', async (t) => {
  const root = someKey();
  const [no, waits] = [await cheat(root), await cheat(root)];
  const one = asking(t);
  one.request.add(no.found);
  one.request.add(waits.found);
  await until('both were asked', () => no.asked() && waits.asked() && one.request.shown);
  await calm();
  no.talk().say({ t: 'declined' });
  assert.deepEqual(await until('it is over', () => one.over()), { stop: 'declined' });
  assert.equal(await ended(waits), 'declined');
});

test('an end code without the sealed no: the other devices are asked on, and the right digits there let it in', async (t) => {
  const rig = await first(t);
  const cut = await cheat(rig.root);
  const one = asking(t);
  one.request.add(cut.found);
  one.request.add(rig.found());
  one.request.complete();
  const digits = await one.digits();
  await holds(rig, 1);
  await until('it was asked', () => cut.asked());
  await calm();
  cut.talk().end('declined'); // the code alone
  await calm();
  assert.equal(one.over(), undefined);
  assert.equal(one.request.shown?.digits, digits);
  void rig.desk.enter(digits);
  assert.equal((await one.taken()).by, rig.pc.me);
});

test('after a right proof a no counts from that device alone, and there too only as its word', async (t) => {
  const proved = async () => {
    const root = someKey();
    const [right, other] = [await cheat(root), await cheat(root)];
    const one = asking(t);
    one.request.add(right.found);
    one.request.add(other.found);
    const digits = await one.digits();
    await until('both were asked', () => right.asked() && other.asked());
    await right.says(digits);
    await word(other, 'gone');
    await calm(); // both sides use the keys of the proof
    return { one, right, other };
  };
  const cut = await proved();
  cut.right.talk().end('declined');
  assert.equal((await cut.one.stop()).stop, 'late');
  const said = await proved();
  said.right.talk().say({ t: 'declined' });
  assert.equal((await until('it is over', () => said.one.over()) as Stop).stop, 'declined');
  const another = await proved();
  another.other.talk().say({ t: 'declined' });
  another.other.talk().end('declined');
  assert.equal((await another.one.taken()).by, another.right.key);
});

test('a server that is asked too much says when to ask again', async (t) => {
  const { found } = await cheat(someKey());
  const one = asking(t);
  one.request.add({ person: found.person, ask: async () => { throw Object.assign(new Error('no'), { details: { code: 'blocked', wait: 120 } }); } });
  one.request.complete();
  assert.deepEqual(await one.stop(), { stop: 'busy', again: one.time.at + 120_000 });
});

test('when the entry cannot be written down, no proof is looked at', async (t) => {
  const real = await cheat(someKey());
  const one = asking(t);
  one.request.add(real.found);
  const digits = await one.digits();
  mkdirSync(path.join(one.file, 'in-the-way'), { recursive: true });
  await real.says(digits);
  assert.equal((await one.stop()).stop, 'late');
  assert.equal(real.words.length, 0);
});

test('five wrong in a row and typing this number rests an hour, also after a restart; a right one or another number does not wait', async (t) => {
  const one = asking(t);
  const again = () => new Tries(one.file, clockOf(one.time));
  for (let i = 0; i < 4; i++) one.tries.wrong(NUMBER);
  assert.equal(again().rest(NUMBER), undefined);
  one.tries.right(NUMBER); // the last one was no guess
  one.tries.wrong(NUMBER);
  assert.equal(again().rest(NUMBER), undefined);
  one.tries.wrong(NUMBER);
  const until1 = again().rest(NUMBER);
  assert.equal(until1, one.time.at + 60 * MINUTE);
  assert.equal(again().rest('111111111'), undefined);
  one.time.run(60 * MINUTE + 1);
  assert.equal(again().rest(NUMBER), undefined);
});

test('a right proof uses up no entry, also when the join breaks off after it six times', async (t) => {
  const rig = await first(t);
  const again = await deskOf(t, rig.pc, rig.time);
  const { tries } = asking(t);
  for (let i = 0; i < 6; i++) {
    const one = asking(t, { tries });
    one.request.add(again.found());
    const digits = await one.digits();
    await holds(again, 1);
    const typed = again.desk.enter(digits);
    await one.taken().then(({ talk }) => talk.end('cancelled'));
    await typed;
    assert.equal(tries.rest(NUMBER), undefined);
  }
});
