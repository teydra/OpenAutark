// Devices this PC holds after a removal (company/origin.ts): out of its list at once and not removed, until a PC that was here
// before says on its own link that it let that device in, or had it before – or a person here does.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteBrought } from '../../../src/runtime/company/heard.ts';
import { setHolds } from '../../../src/runtime/company/rules.ts';
import type { StateMessage } from '../../../src/runtime/company/state.ts';
import { fingerprintOf } from '../../../src/runtime/devices/keys.ts';
import { all, companyOf, Fresh, hears, HOUR, how, keyOf, later, live, meets, passes, says, saysOut, tells, toldOn } from './outsiders.ts';
import type { Dev } from './rig.ts';

const MIN = 60_000;
const DAY = 24 * HOUR;
const five = () => companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
const hows = (key: string, ...devs: Dev[]) => devs.map((on) => how(on, key));
const print = (key: string) => fingerprintOf(Buffer.from(key, 'base64url'));

for (const claim of ['a key nobody knows', 'a circle of two', 'an older app, which says nothing of it'] as const) {
  test(`a way that cannot be followed holds a device, and a yes by hand settles it: ${claim}`, async () => {
    const devs = await five();
    const [a, b, c, d, e] = devs;
    const word = saysOut(d, keyOf(b));
    await hears(d, word);
    later(HOUR, ...devs);
    const one = new Fresh('dev_open0000001');
    await meets(b, one.row(b, b));
    if (claim === 'an older app, which says nothing of it') {
      passes(b, d, one.key);
      passes(d, c, one.key);
      later(HOUR, ...devs);
      await says(keyOf(d), c, { removed: [word], words: [{ key: word.key, at: word.at }], listed: { [one.key]: 0 } });
    } else {
      passes(b, d, one.key, [claim === 'a circle of two' ? keyOf(e) : new Fresh('dev_nobody00001').key]);
      if (claim === 'a circle of two') passes(b, e, one.key, [keyOf(d)]);
      passes(d, c, one.key);
      later(HOUR, ...devs);
      await tells(d, c);
    }
    assert.deepEqual([how(c, keyOf(b)), how(c, one.key), toldOn(c, one.key)], ['out', 'held', false]);
    await all(2, a, c, d, e);
    assert.deepEqual(hows(one.key, c, d), ['held', 'held']);
    c.company.letIn(one.key);
    assert.equal(how(c, one.key), 'in');
    await all(2, a, c, d, e);
    assert.deepEqual(hows(one.key, c, d), ['in', 'in'], 'the yes of a PC that was here before counts on the others too');
  });
}

test('what the PC that is out said of a way before anybody heard of it changes nothing', async () => {
  const devs = await five();
  const [a, b, c, d, e] = devs;
  const word = saysOut(d, keyOf(b));
  await hears(d, word);
  later(HOUR, ...devs);
  const evil = new Fresh('dev_evil0000020');
  await meets(b, evil.row(b, b));
  passes(b, c, evil.key);
  await says(keyOf(b), c, { listed: { [evil.key]: { by: [keyOf(e)], at: b.clock.now() } }, noted: 1 } as StateMessage);
  later(HOUR, ...devs);
  await tells(d, c);
  await all(2, a, c, d, e);
  assert.deepEqual([how(c, evil.key), toldOn(c, evil.key)], ['held', false]);
});

test('honest: a device that only the PC that is out told of is back once the PC that let it in says so itself', async () => {
  const devs = await five();
  const [a, b, c, d, e] = devs;
  await hears(d, saysOut(d, keyOf(b)));
  later(HOUR, ...devs);
  const good = new Fresh('dev_good0000020');
  await meets(e, good.row(e, e));
  for (const [from, to] of [[e, d], [e, b], [b, c]] as const) passes(from, to, good.key);
  later(HOUR, ...devs);
  await tells(e, d);
  await tells(d, c);
  assert.deepEqual([how(d, good.key), how(c, good.key)], ['in', 'held'], 'Delta has it from Epsilon, and that is no word of its own');
  assert.equal(toldOn(c, good.key), false);
  later(30 * DAY, ...devs);
  await tells(e, c);
  assert.equal(how(c, good.key), 'in');
  await all(2, a, c, d, e);
  assert.deepEqual(hows(good.key, c, d, e), ['in', 'in', 'in']);
});

test('a PC that was off while another one held the device learns the way it came', async () => {
  const devs = await five();
  const [a, b, c, d] = devs;
  await hears(d, saysOut(d, keyOf(b)));
  later(HOUR, ...devs);
  const evil = new Fresh('dev_evil0000021');
  await meets(a, evil.row(b, b));
  passes(a, c, evil.key);
  later(HOUR, ...devs);
  await tells(d, a);
  assert.deepEqual(hows(evil.key, a, c), ['held', 'in'], 'Gamma was off');
  later(DAY, ...devs);
  await tells(a, c);
  assert.deepEqual([how(c, keyOf(b)), how(c, evil.key), toldOn(c, evil.key)], ['out', 'held', false]);
});

test('two that vouch for each other settle neither', async () => {
  const devs = await five();
  const [a, b, c, d, e] = devs;
  const word = saysOut(d, keyOf(b));
  await hears(d, word);
  later(HOUR, ...devs);
  const [one, two] = [new Fresh('dev_evil0000022'), new Fresh('dev_evil0000023')];
  await meets(c, one.row(b, b));
  await meets(c, two.row(one, b));
  const at = c.clock.now();
  const vouch = async () => { for (const [by, of] of [[one, two], [two, one]] as const) await says(by.key, c, { listed: { [of.key]: { by: [by.key], at } }, noted: 1 } as StateMessage); };
  await vouch();
  later(HOUR, ...devs);
  await tells(d, c);
  await vouch();
  await all(2, a, c, d, e);
  assert.deepEqual([how(c, one.key), how(c, two.key)], ['held', 'held']);
});

for (const first of ['its own word', 'the word about the PC that let it in'] as const) {
  test(`honest: a device behind a held PC settles with that one: ${first} came first`, async () => {
    const devs = await five();
    const [a, b, c, d, e] = devs;
    await hears(d, saysOut(d, keyOf(b)));
    later(HOUR, ...devs);
    const [mid, last] = [new Fresh('dev_mid00000001'), new Fresh('dev_last0000001')];
    await meets(a, mid.row(a, a));
    passes(a, b, mid.key);
    passes(b, c, mid.key);
    const at = c.clock.now();
    await meets(c, last.row(mid, a));
    const speaks = () => says(mid.key, c, { listed: { [last.key]: { by: [mid.key], at } }, noted: at } as StateMessage);
    if (first === 'its own word') await speaks();
    later(HOUR, ...devs);
    await tells(d, c);
    assert.deepEqual([how(c, mid.key), how(c, last.key)], ['held', 'held']);
    if (first !== 'its own word') {
      await speaks();
      assert.deepEqual([how(c, mid.key), how(c, last.key)], ['held', 'held'], 'a held PC settles nobody');
    }
    await tells(a, c);
    if (first !== 'its own word') {
      assert.deepEqual([how(c, mid.key), how(c, last.key)], ['in', 'held']);
      await speaks();
    }
    assert.deepEqual([how(c, mid.key), how(c, last.key)], ['in', 'in']);
    await all(1, a, c, d, e);
    assert.equal(how(c, last.key), 'in');
  });
}

for (const via of ['the PC that took it out', 'the one that is out'] as const) for (const kind of ['pc', 'phone'] as const) {
  test(`honest: a ${kind} that a PC let in a day before it was retired stays on one that was off, told of by ${via}`, async () => {
    const devs = await five();
    const [a, b, c, d, e] = devs;
    const good = new Fresh('dev_retired0001');
    await meets(b, good.row(b, b, kind));
    passes(b, a, good.key);
    later(DAY, ...devs);
    const word = saysOut(a, keyOf(b));
    await hears(a, word);
    later(DAY, ...devs);
    if (via === 'the one that is out') passes(b, c, good.key);
    await tells(a, c);
    if (via !== 'the one that is out') passes(a, c, good.key);
    await tells(a, c);
    assert.deepEqual([how(c, keyOf(b)), how(c, good.key)], ['out', 'in']);
    await all(2, a, c, d, e);
    assert.deepEqual(hows(good.key, a, c), ['in', 'in']);
  });
}

for (const app of ['this one', 'an older one'] as const) {
  test(`a device from before the notes, first told of by the PC that is out: ${app} answers`, async () => {
    const devs = await five();
    const [a, b, c, d] = devs;
    const old = new Fresh('dev_old00000001');
    await meets(b, old.row(b, b));
    for (const on of [a, d]) on.numbers.take({ users: b.numbers.users(), devices: b.numbers.devices() }); // no note of it
    later(HOUR, ...devs);
    const word = saysOut(d, keyOf(b));
    for (const on of [a, d]) await hears(on, word);
    later(HOUR, ...devs);
    passes(b, c, old.key);
    await says(keyOf(d), c, { removed: [word], words: [{ key: word.key, at: word.at }], listed: { [old.key]: 0 } });
    assert.equal(how(c, old.key), 'held');
    if (app === 'this one') await tells(a, c);
    assert.equal(how(c, old.key), app === 'this one' ? 'in' : 'held');
  });
}

test('nothing about a held device goes out as removed, also where it was out before', async () => {
  const devs = await five();
  const [a, b, c, d] = devs;
  const [evil, phone] = [new Fresh('dev_evil0000024'), new Fresh('dev_phone000020')];
  await meets(c, phone.row(c, c, 'phone'));
  later(HOUR, ...devs);
  await hears(c, saysOut(c, phone.key));
  later(HOUR, ...devs);
  await hears(d, saysOut(d, keyOf(b)));
  later(HOUR, ...devs);
  await meets(c, evil.row(b, b));
  const again = c.numbers.deviceByKey(phone.key)!;
  c.numbers.put({ list: 'devices', entry: { ...again, n: 60, ref: 'dev_phone000021', addedAt: c.clock.now(), removedAt: undefined } });
  passes(c, c, phone.key, [keyOf(b)]);
  later(HOUR, ...devs);
  await tells(d, c);
  assert.deepEqual([how(c, evil.key), how(c, phone.key)], ['held', 'held']);
  const { removed } = c.company.relay();
  assert.deepEqual([evil.key, phone.key, keyOf(b)].map((key) => removed.includes(print(key))), [false, false, true]);
  const message = c.company.state.message(undefined, (removal) => c.company.passedOn(removal));
  const about = JSON.stringify([message.removed, message.earlier ?? []]);
  assert.deepEqual([evil.key, phone.key].map((key) => about.includes(key)), [false, false]);
  assert.equal(c.company.rowFor(evil.key), undefined, 'nor does this PC sign for it');
  later(HOUR, ...devs);
  await tells(c, a);
  assert.equal(toldOn(a, evil.key), false);
});

for (const when of ['every PC that was here before has spoken since', 'fifteen days have passed'] as const) {
  test(`honest: a phone that a third PC passes on is not held because of an old removal once ${when}`, async () => {
    const devs = await five();
    const [a, b, c, d, e] = devs;
    const word = saysOut(d, keyOf(b));
    for (const on of [d, c]) await hears(on, word);
    later(HOUR, ...devs);
    if (when === 'fifteen days have passed') later(15 * DAY, ...devs);
    else {
      await all(1, d, a, e);
      for (const on of [a, d, e]) await tells(on, c);
      later(HOUR, ...devs);
    }
    const phone = new Fresh('dev_phone000022');
    await meets(e, phone.row(e, e, 'phone'));
    passes(e, d, phone.key);
    passes(d, c, phone.key);
    assert.equal(how(c, phone.key), 'in');
    await tells(d, c);
    assert.equal(how(c, phone.key), 'in');
  });
}

test('a new row for a held device, dated later, does not bring it back', async () => {
  const devs = await five();
  const [a, b, c, d, e] = devs;
  await hears(d, saysOut(d, keyOf(b)));
  later(HOUR, ...devs);
  const evil = new Fresh('dev_evil0000025');
  await meets(c, evil.row(b, b));
  later(HOUR, ...devs);
  await tells(d, c);
  later(HOUR, ...devs);
  c.numbers.put({ list: 'devices', entry: { ...c.numbers.deviceByKey(evil.key)!, addedAt: c.clock.now() } });
  await tells(d, c);
  await all(1, a, c, d, e);
  assert.equal(how(c, evil.key), 'held');
});

test('what a phone brought in while it was out stays held after it is paired again', async () => {
  const devs = await five();
  const [a, , c, d] = devs;
  const [phone, evil] = [new Fresh('dev_phone000023'), new Fresh('dev_evil0000026')];
  for (const on of [a, c]) await meets(on, phone.row(a, a, 'phone'));
  later(HOUR, ...devs);
  const word = saysOut(a, phone.key);
  for (const on of [a, d]) await hears(on, word);
  later(HOUR, ...devs);
  await meets(c, evil.row(phone, a));
  later(HOUR, ...devs);
  const before = a.numbers.deviceByKey(phone.key)!;
  a.numbers.put({ list: 'devices', entry: { ...before, n: 60, ref: 'dev_phone000024', addedAt: a.clock.now(), removedAt: undefined } });
  a.company.letIn(phone.key);
  later(HOUR, ...devs);
  await tells(a, c);
  assert.equal(how(c, evil.key), 'held');
  c.numbers.put({ list: 'devices', entry: a.numbers.deviceByKey(phone.key)! }); // as the sync brings a new row under a known key
  noteBrought(c.db, c.numbers, phone.key, [keyOf(a)], c.clock.now());
  await tells(a, c);
  assert.deepEqual([how(c, phone.key), how(c, evil.key)], ['in', 'held']);
});

test('a held device has no say here, and the hold outlives a restart', async () => {
  const devs = await five();
  const [a, b, c, d, e] = devs;
  await hears(d, saysOut(d, keyOf(b)));
  later(HOUR, ...devs);
  const evil = new Fresh('dev_evil0000027');
  await meets(c, evil.row(b, b));
  await says(evil.key, c, { removed: [evil.saysOut(keyOf(e), c.clock.now())], listed: {} });
  assert.equal(live(c, keyOf(e)), false, 'Gamma cannot know yet');
  later(HOUR, ...devs);
  await tells(d, c);
  assert.deepEqual([how(c, evil.key), toldOn(c, keyOf(e))], ['held', false], 'what it said is not told on');
  await says(evil.key, c, { removed: [evil.saysOut(keyOf(a), c.clock.now())], listed: {} });
  assert.equal(live(c, keyOf(a)), true);
  setHolds(c.numbers, new Map()); // only the kept notes survive a restart
  c.company.state.start();
  assert.equal(how(c, evil.key), 'held');
});

test('a PC whose clock is behind counts a removal from when it was made: what the PC that is out let in since then waits, there and by its word', async () => {
  const devs = await five();
  const [a, b, c, d, e] = devs;
  a.clock.advance(-10 * MIN);
  await hears(d, saysOut(d, keyOf(b)));
  later(MIN, ...devs);
  const evil = new Fresh('dev_evil0000030');
  await meets(a, evil.row(b, b));
  passes(a, c, evil.key);
  later(MIN, ...devs);
  for (const [from, to] of [[d, a], [d, c], [a, c]] as const) await tells(from, to);
  assert.deepEqual([how(a, keyOf(b)), ...hows(evil.key, a, c)], ['out', 'held', 'held']);
  await all(2, a, c, d, e);
  assert.deepEqual([...hows(evil.key, a, c), toldOn(a, evil.key), toldOn(c, evil.key)], ['held', 'held', false, false]);
});

test('the same when it hears of the removal from another PC than the one that made it', async () => {
  const devs = await five();
  const [a, b, c, d] = devs;
  a.clock.advance(-10 * MIN);
  await hears(d, saysOut(d, keyOf(b)));
  await tells(d, c);
  later(MIN, ...devs);
  const evil = new Fresh('dev_evil0000031');
  await meets(a, evil.row(b, b));
  later(MIN, ...devs);
  await tells(c, a);
  assert.deepEqual([how(a, keyOf(b)), how(a, evil.key), toldOn(a, evil.key)], ['out', 'held', false]);
});

// Alpha says when the device came, or since when it writes that down, and what its clock shows: minutes after the removal, by its own clock. Two minutes after it Gamma hears that.
for (const [what, { came, noted, now }, stands] of [
  ['its clock is behind', { came: -9, now: -8 }, 'held'],
  ['its clock is behind and it has no note of that device', { noted: -9, now: -8 }, 'held'],
  ['an app from before sends no clock', { came: -9 }, 'in'],
  ['its clock was set back after it wrote that down', { came: -1, now: -8 }, 'in'],
  ['its clock is ahead, and nothing is moved', { came: 5, now: 12 }, 'held'],
  ['the two differ no more than any two clocks may', { came: -3, now: -2 }, 'in'],
] as Array<[string, { came?: number; noted?: number; now?: number }, 'in' | 'held']>) {
  test(`what a PC says of when a device came is read by the clock here: ${what}`, async () => {
    const devs = await five();
    const [a, b, c, d] = devs;
    const at = d.clock.now();
    await hears(d, saysOut(d, keyOf(b), at));
    later(MIN, ...devs);
    const one = new Fresh('dev_clock0000001');
    await meets(b, one.row(b, b));
    passes(b, c, one.key, [keyOf(a)]);
    later(MIN, ...devs);
    await tells(d, c);
    assert.equal(how(c, one.key), 'held', 'Alpha has not said yet when it came');
    const word: StateMessage = { listed: { [one.key]: came === undefined ? 0 : { by: [keyOf(b)], at: at + came * MIN } }, noted: noted === undefined ? at - DAY : at + noted * MIN };
    await says(keyOf(a), c, now === undefined ? word : { ...word, now: at + now * MIN });
    assert.equal(how(c, one.key), stands);
    later(HOUR, ...devs);
    await says(keyOf(a), c, now === undefined ? word : { ...word, now: c.clock.now() });
    assert.equal(how(c, one.key), stands, 'the same word once its clock is right again says nothing else');
  });
}
