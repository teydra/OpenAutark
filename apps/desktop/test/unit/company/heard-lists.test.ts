// Devices that went from list to list before anybody there heard of a removal (company/heard.ts, origin.ts): they are off every list
// with the one that brought them in, however many PCs they came over, and an honest one is back once the PC that let it in says so itself.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { broughtOf, restoreHolds } from '../../../src/runtime/company/heard.ts';
import { setHolds } from '../../../src/runtime/company/rules.ts';
import { all, companyOf, Fresh, hears, HOUR, how, keyOf, later, live, meets, passes, passesRow, says, saysOut, tells, toldOn } from './outsiders.ts';
import type { Dev } from './rig.ts';

test('a PC that one taken out brought in goes everywhere, also after it went from list to list', async () => {
  const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
  const [a, b, c, d, e] = devs;
  await hears(d, saysOut(d, keyOf(b)));
  later(HOUR, ...devs);
  const evil = new Fresh('dev_evil0000010');
  await meets(c, evil.row(b, b));
  for (const [from, to] of [[c, e], [e, d], [d, a]] as const) {
    later(HOUR, ...devs);
    passes(from, to, evil.key);
    if (from !== c) await tells(from, to);
    if (to === d) await tells(d, e);
  }
  later(HOUR, ...devs);
  await tells(a, c);
  assert.equal(live(c, evil.key), false, 'Alpha has it from Delta, and that one from a list too');
  await all(2, a, c, d, e);
  assert.deepEqual([a, c, d, e].map((on) => [live(on, evil.key), live(on, keyOf(b))]), Array(4).fill([false, false]));
});

test('honest: a PC that this one had from the PC that is out waits for the one that let it in, also when the one who made the removal has it on a signed word', async () => {
  const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
  const [a, b, c, d, e] = devs;
  await hears(d, saysOut(d, keyOf(b)));
  later(HOUR, ...devs);
  const good = new Fresh('dev_good0000010');
  await meets(d, good.row(e, e));
  await meets(c, good.row(b, b));
  later(HOUR, ...devs);
  passes(d, a, good.key);
  await tells(d, a);
  later(HOUR, ...devs);
  await tells(a, c);
  assert.deepEqual([live(c, keyOf(b)), how(c, good.key), broughtOf(c.db)[good.key].by], [false, 'held', [keyOf(b)]], 'a signed word says that Epsilon lists it, not that it let it in');
  await meets(e, good.row(e, e));
  await tells(e, c);
  assert.deepEqual([how(c, good.key), toldOn(c, good.key)], ['in', false], 'Epsilon let it in and says so itself');
});

for (const [over, signed] of [['a signed word', true], ['a list', false]] as const) {
  test(`what a teller knows of a device it did not let in itself settles nothing: it has that one from ${over}`, async () => {
    const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
    const [a, b, c, d, e] = devs;
    await hears(d, saysOut(d, keyOf(b)));
    later(HOUR, ...devs);
    const one = new Fresh('dev_either00001');
    await meets(c, one.row(b, b));
    if (signed) await meets(d, one.row(e, e));
    else for (const [from, to] of [[c, e], [e, d]] as const) passes(from, to, one.key);
    later(HOUR, ...devs);
    await tells(d, a);
    passes(d, a, one.key); // after what Delta told
    later(HOUR, ...devs);
    await tells(a, c);
    assert.deepEqual([live(c, keyOf(b)), how(c, one.key), broughtOf(c.db)[one.key].by], [false, 'held', [keyOf(b)]], 'Alpha does not know yet where it came from');
    later(HOUR, ...devs);
    await tells(d, a);
    await tells(a, c);
    assert.equal(how(c, one.key), 'held', 'Alpha knows it now');
    if (signed) await meets(e, one.row(e, e));
    await tells(e, c);
    assert.deepEqual([how(c, one.key), toldOn(c, one.key)], [signed ? 'in' : 'held', false], 'Epsilon speaks for itself');
  });
}

test('where a device came from is taken from the one it came from alone, and only where that can be read', async () => {
  const devs = await companyOf('Beta', 'Gamma', 'Delta');
  const [, b, c, d] = devs;
  const [listed, met] = [new Fresh('dev_listed00001'), new Fresh('dev_met00000001')];
  await meets(d, listed.row(d, d));
  passes(d, c, listed.key);
  await meets(c, met.row(d, d));
  later(HOUR, ...devs);
  const at = c.clock.now();
  const told = async (from: Dev, had: unknown): Promise<unknown[]> => {
    await says(keyOf(from), c, { removed: [], listed: { [listed.key]: had, [met.key]: had } } as Parameters<typeof says>[2]);
    return [listed, met].map((one) => broughtOf(c.db)[one.key].told);
  };
  assert.deepEqual(await told(b, { by: [keyOf(b)], at }), [undefined, undefined], 'not from another PC');
  for (const odd of [{ by: [], at }, { by: [1], at }, { by: 'x', at }, { by: [keyOf(b)], at: 0.5 }, 'x', null]) assert.deepEqual(await told(d, odd), [undefined, undefined], JSON.stringify(odd));
  assert.deepEqual(await told(d, { by: [keyOf(b)], at }), [{ by: [keyOf(b)], at }, undefined], 'nor about one that came on a signed word');
  assert.deepEqual(await told(d, 0), [0, undefined], 'the latest counts');
});

for (const [when, early] of [['now', false], ['long ago', true]] as const) for (const first of ['Delta', 'Epsilon'] as const) {
  test(`what a device that came over another PC's list says for the one that is out does not stand, dated ${when}, told by ${first} first`, async () => {
    const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
    const [a, b, c, d, e] = devs;
    const word = saysOut(a, keyOf(b));
    for (const on of [a, d]) await hears(on, word);
    later(HOUR, ...devs);
    const evil = new Fresh('dev_evil0000012');
    await meets(e, evil.row(b, b));
    later(HOUR, ...devs);
    passes(e, c, evil.key);
    later(HOUR, ...devs);
    const at = early ? c.numbers.deviceByKey(keyOf(a))!.addedAt + 1 : c.clock.now();
    await says(evil.key, c, { removed: [evil.saysOut(keyOf(a), at)], words: [{ key: keyOf(a), at, heard: 1 }], listed: {} });
    assert.equal(live(c, keyOf(a)), false, 'Gamma cannot know yet');
    later(HOUR, ...devs);
    if (first === 'Epsilon') await tells(d, e);
    await tells(first === 'Delta' ? d : e, c);
    if (first === 'Epsilon') assert.deepEqual([live(c, keyOf(b)), toldOn(c, keyOf(a))], [false, false], 'at once, for Epsilon, whom Gamma has it from, says where it came from');
    later(HOUR, ...devs);
    await all(2, d, e, c);
    assert.deepEqual([c, d, e].map((on) => [live(on, keyOf(b)), live(on, evil.key), toldOn(on, keyOf(a))]), Array(3).fill([false, false, false]));
    assert.deepEqual([d, e].map((on) => live(on, keyOf(a))), [true, true]);
  });
}

for (const known of [true, false]) test(`honest: a removal by a phone that was out and is paired again counts from the time it gives, ${known ? 'not from when the phone came back' : 'also on a PC that never had the phone before'}`, async () => {
  const devs = await companyOf('Beta', 'Gamma');
  const [a, b, c] = devs;
  const [mine, theirs] = [new Fresh('dev_phone000010'), new Fresh('dev_phone000011')];
  for (const on of known ? [a, c] : [a]) await meets(on, mine.row(a, a, 'phone'));
  later(HOUR, ...devs);
  const word = mine.saysOut(keyOf(b), a.clock.now());
  await says(mine.key, a, { removed: [word], words: [{ key: word.key, at: word.at, heard: word.at }], listed: {} });
  assert.equal(live(a, keyOf(b)), false);
  later(HOUR, ...devs);
  await meets(c, theirs.row(b, b, 'phone'));
  later(HOUR, ...devs);
  const out = saysOut(a, mine.key);
  for (const on of [a, c]) await hears(on, out);
  later(HOUR, ...devs);
  const before = a.numbers.deviceByKey(mine.key)!;
  const paired = { ...before, n: 60, ref: 'dev_phone000012', addedAt: a.clock.now(), removedAt: undefined }; // a new row and number under its key
  for (const on of [a, c]) on.numbers.put({ list: 'devices', entry: paired });
  assert.deepEqual([a, c].map((on) => live(on, mine.key)), [true, true], 'paired again');
  later(HOUR, ...devs);
  await tells(a, c);
  assert.deepEqual([keyOf(b), theirs.key, mine.key].map((key) => live(c, key)), [false, false, true]);
});

test('a later date in the signer’s row changes neither the removal nor what goes with it', async () => {
  const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
  const [a, b, c, d, e] = devs;
  const word = saysOut(d, keyOf(b));
  for (const on of [a, d]) await hears(on, word);
  later(HOUR, ...devs);
  const added = new Fresh('dev_after000001');
  await meets(c, added.row(b, b));
  await hears(c, saysOut(b, keyOf(e)));
  later(48 * HOUR, ...devs);
  const row = c.numbers.deviceByKey(keyOf(d))!;
  c.numbers.put({ list: 'devices', entry: { ...row, addedAt: word.at + 24 * HOUR } });
  await tells(d, c);
  assert.deepEqual([live(c, keyOf(b)), live(c, added.key), toldOn(c, keyOf(e))], [false, false, false]);
  await all(2, a, c, d);
  for (const on of [a, d]) assert.equal(live(on, keyOf(e)), true);
});

for (const order of ['nearest first', 'farthest first', 'the middle PC already told'] as const) {
  test(`an independent admission stands once the PC that made it speaks, not by two copies of the list: ${order}`, async () => {
    const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
    const [a, b, c, d, e] = devs;
    const source = order === 'the middle PC already told' ? e : d;
    const middle = source === e ? d : a;
    const last = source === e ? a : e;
    const word = saysOut(d, keyOf(b));
    for (const on of [a, d, e]) await hears(on, word);
    later(HOUR, ...devs);
    const good = new Fresh('dev_multi000001');
    await meets(source, good.row(source, source));
    passes(source, middle, good.key);
    passes(middle, last, good.key);
    if (source === e) await tells(middle, last);
    passes(source, b, good.key);
    passes(b, c, good.key);
    later(HOUR, ...devs);
    for (const from of order === 'nearest first' ? [middle, last] : [last, middle]) {
      await tells(from, c);
      assert.deepEqual([live(c, keyOf(b)), how(c, good.key), toldOn(c, good.key)], [false, 'held', false]);
    }
    await all(2, a, c, d, e);
    for (const on of [a, c, d, e]) assert.equal(live(on, good.key), true, on.name);
  });
}

for (const path of ['without the intermediate PC coming back', 'through two copies'] as const) {
  test(`a signed admission can be confirmed weeks later, ${path}`, async () => {
    const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
    const [a, b, c, d, e] = devs;
    const word = saysOut(d, keyOf(b));
    for (const on of [a, d, e]) await hears(on, word);
    later(HOUR, ...devs);
    const good = new Fresh('dev_confirm0001');
    await meets(e, good.row(e, e));
    await meets(c, good.row(b, b));
    passes(e, d, good.key);
    passes(d, a, good.key);
    await tells(d, a);
    await tells(a, c);
    const waiting = () => [live(c, good.key), toldOn(c, good.key), c.numbers.deviceByKey(good.key)?.removedAt];
    assert.deepEqual(waiting(), [false, false, undefined], 'no say for now; no removal');
    setHolds(c.numbers, new Map()); // only the persistent notes survive a restart
    c.company.state.start();
    assert.deepEqual(waiting(), [false, false, undefined]);
    later(30 * 24 * HOUR, ...devs);
    if (path === 'through two copies') {
      await tells(e, d);
      await tells(d, a);
      await tells(a, c);
      assert.deepEqual(waiting(), [false, false, undefined], 'what goes from PC to PC is no word of the one that let it in');
    }
    await tells(e, c);
    assert.deepEqual(waiting(), [true, false, undefined], 'the independent source settles it');
  });
}

test('a list source that ends on the removed side is not an independent admission', async () => {
  const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
  const [a, b, c, d, e] = devs;
  const word = saysOut(d, keyOf(b));
  for (const on of [a, d]) await hears(on, word);
  later(HOUR, ...devs);
  const one = new Fresh('dev_listed00002');
  await meets(b, one.row(b, b));
  passes(b, c, one.key);
  const at = b.clock.now();
  await says(keyOf(b), c, { listed: { [one.key]: { by: [keyOf(e)], at, sure: true } } });
  passes(b, e, one.key);
  passes(e, d, one.key);
  passes(d, a, one.key);
  await tells(e, d);
  await tells(d, a);
  await tells(a, c);
  assert.deepEqual([live(c, keyOf(b)), live(c, one.key)], [false, false]);
});

for (const claim of ['a name not on any list', 'a missing signer', 'a circle', 'no note'] as const) {
  test(`an incomplete account never becomes sponsorship: ${claim}`, async () => {
    const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
    const [a, b, c, d, e] = devs;
    const word = saysOut(d, keyOf(b));
    for (const on of [a, d]) await hears(on, word);
    later(HOUR, ...devs);
    const one = new Fresh('dev_missing0001');
    await meets(c, one.row(b, b));
    const at = c.clock.now();
    const via = (who: Dev) => ({ at, by: [keyOf(who)] });
    const had = claim === 'no note' ? 0 : claim === 'a circle' ?
      { ...via(e), told: { ...via(a), told: { ...via(e), told: { ...via(d), sure: true } } } } :
      { at, by: [new Fresh('dev_unknown0001').key], sure: claim === 'a missing signer' };
    await says(keyOf(a), c, { removed: [word], words: [{ key: word.key, at: word.at }], listed: { [one.key]: had } });
    assert.deepEqual([how(c, one.key), toldOn(c, one.key)], ['held', false]);
    assert.deepEqual(broughtOf(c.db)[one.key].by, [keyOf(b)], 'the original source is not overwritten');
    await tells(d, c);
    assert.deepEqual([how(c, one.key), toldOn(c, one.key)], ['held', false], 'off the list here, and nobody hears that it was taken out');
  });
}

for (const kept of ['the one it tells on', 'a later one, and that one as the first'] as const) {
  test(`honest: a removal that a PC whose clock is a day behind tells on, dated anew, is no earlier one. Kept here: ${kept}`, async () => {
    const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
    const [a, b, c, d, e] = devs;
    a.clock.advance(-24 * HOUR);
    const phone = new Fresh('dev_phone000030');
    await meets(c, phone.row(b, b, 'phone'));
    later(HOUR, ...devs);
    await hears(d, saysOut(d, keyOf(b)));
    later(HOUR, ...devs);
    if (kept !== 'the one it tells on') {
      await hears(e, saysOut(e, keyOf(b)));
      await tells(e, c);
    }
    await tells(d, c);
    assert.equal(how(c, phone.key), 'in', 'it was here before both');
    await tells(d, a);
    assert.equal(how(a, keyOf(b)), 'out');
    await tells(a, c);
    assert.equal(how(c, phone.key), 'in');
  });
}

test('a removal from before the one that is kept still counts when a PC whose clock is behind tells it on, dated anew', async () => {
  const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
  const [a, b, c, d, e] = devs;
  a.clock.advance(-HOUR / 6);
  await hears(e, saysOut(e, keyOf(b)));
  later(HOUR, ...devs);
  const evil = new Fresh('dev_evil0000032');
  await meets(c, evil.row(b, b));
  later(HOUR, ...devs);
  await hears(d, saysOut(d, keyOf(b)));
  await tells(d, c);
  assert.equal(how(c, evil.key), 'in', 'Gamma knows only of the later one');
  a.clock.advance(-2 * HOUR);
  await tells(e, a);
  await tells(a, c);
  assert.equal(how(c, evil.key), 'held');
});

test('many removals and many devices: the list is read once for all of them, and what is known by now is not worked out again', async () => {
  const devs = await companyOf('Beta', 'Gamma');
  const [a, b, c] = devs;
  const many = Array.from({ length: 40 }, (_, i) => new Fresh(`dev_many${String(i).padStart(7, '0')}`));
  for (const on of [a, c]) for (const one of many) passesRow(on, one, b);
  later(HOUR, ...devs);
  const out = many.slice(0, 30);
  for (const one of out) await hears(a, saysOut(a, one.key));
  await tells(a, c);
  assert.equal(out.filter((one) => how(c, one.key) === 'out').length, out.length);
  const { devices, deviceByKey, hold } = c.numbers;
  let [reads, holds] = [0, 0];
  Object.assign(c.numbers, {
    devices: (options?: { withRemoved?: boolean }) => { reads++; return devices(options); },
    deviceByKey: (key: string) => { reads++; return deviceByKey(key); },
    hold: (next: Parameters<NonNullable<typeof hold>>[0]) => { holds++; hold!(next); },
  });
  restoreHolds(c.db, c.numbers);
  assert.ok(reads < out.length, `${reads} reads to work out who waits`);
  [reads, holds] = [0, 0];
  await tells(a, c);
  assert.ok(holds < 5, `worked out ${holds} times for a message that says nothing new`);
  assert.ok(reads < 20 * out.length, `${reads} reads for a message that says nothing new`);
});
