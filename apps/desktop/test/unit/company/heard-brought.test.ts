// Which devices go with the one that brought them in, and which stay (company/heard.ts, state.ts endBrought): a new PC that takes
// the old one out stays, a device that only says the same after somebody else goes, and nothing a removed device adds to an
// honest removal ends anything. Beside each such case stands the honest one that has to go on working.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { removalText, rowText, type Removal, type RowBody, type SignedRow } from '../../../src/shared/company/index.ts';
import { addedInTime, HeardList, noteBrought } from '../../../src/runtime/company/heard.ts';
import { SKEW_MS } from '../../../src/runtime/company/leave.ts';
import { liveDevice } from '../../../src/runtime/company/rules.ts';
import type { StateMessage } from '../../../src/runtime/company/state.ts';
import { admitByRow } from '../../../src/runtime/company/trust.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { silentLog } from '../devices/fakes.ts';
import { World, settle, type Dev } from './rig.ts';

const HOUR = 3_600_000;

/** A company of one person, all of whose PCs list each other. */
async function companyOf(...names: string[]): Promise<Dev[]> {
  const world = new World({ realNumbers: true });
  const devs: Dev[] = [];
  for (const [i, name] of ['Alpha', ...names].entries()) {
    const dev = await world.add(name, `http://10.0.0.${i + 1}:47812`, i ? { setUp: false } : {});
    await settle();
    if (i) {
      const [holder] = devs;
      await world.ask(dev, holder.company.ids().myId!);
      await holder.remote.decide((holder.remote.state().incoming.find((entry) => !entry.via) ?? holder.remote.state().incoming[0]).id, true);
      for (let n = 0; n < 100 && dev.remote.state().outgoing?.status !== 'accepted'; n++) await settle(20);
    }
    devs.push(dev);
  }
  await settle(20);
  for (const dev of devs) for (const other of devs) if (dev !== other) dev.numbers.take({ users: other.numbers.users(), devices: other.numbers.devices() });
  for (const dev of devs) for (const other of devs) assert.ok(live(dev, keyOf(other)), `${dev.name} lists ${other.name}`);
  later(HOUR, ...devs);
  return devs;
}

const keyOf = (dev: Dev): string => dev.company.selfKey;
const live = (on: Dev, key: string): boolean => liveDevice(on.numbers, key) !== undefined;
const later = (ms: number, ...devs: Dev[]): void => { for (const dev of devs) dev.clock.advance(ms); };
/** The signed word of `by` that the device with key `key` is out since `at`; nothing is applied or sent. */
const saysOut = (by: Dev, key: string, at = by.clock.now()): Removal => by.company.confirmed({ key, at, by: '', sig: '' });
const hears = (on: Dev, removal: Removal): Promise<boolean> => on.company.state.takeRemoval(on.numbers, removal);
const says = (from: string, to: Dev, message: StateMessage) => to.company.state.receive(JSON.parse(JSON.stringify(message)), from);
/** What `from` tells `to` at a link-up about removals. */
const tells = (from: Dev, to: Dev) => says(keyOf(from), to, from.company.state.message(undefined, (removal) => from.company.passedOn(removal)));
const toldOn = (from: Dev, key: string): boolean => from.company.state.said().some((one) => one.key === key);

/** A device outside the rig, with a key of its own to sign with. */
class Fresh {
  private readonly pair = generateKeyPairSync('ed25519');
  readonly key = this.pair.publicKey.export({ format: 'jwk' }).x!;
  readonly ref: string;
  constructor(ref: string) { this.ref = ref; }

  saysOut(key: string, at: number): Removal {
    const body = { key, at, by: this.key };
    return { ...body, sig: this.signs(removalText(body)) };
  }

  /** The row about this device that `by` signs for the person of `person`. */
  row(by: Dev | Fresh, person: Dev, kind: 'pc' | 'phone' = 'pc'): SignedRow {
    const me = person.numbers.user(person.numbers.self()!.user)!;
    const body: RowBody = {
      device: { n: 40, user: me.n, kind, name: 'Fresh', key: this.key, ref: this.ref, addedAt: person.clock.now() },
      user: { n: me.n, kind: 'human', name: me.name, role: me.role === 'ceo' ? 'ceo' : 'member', ref: me.ref, addedAt: me.addedAt ?? 0 },
    };
    return by instanceof Fresh ? { ...body, by: by.key, sig: by.signs(rowText(body, by.key)) } : by.company.sign(body);
  }

  signs(text: string): string { return sign(null, Buffer.from(text, 'utf8'), this.pair.privateKey as KeyObject).toString('base64url'); }
}

/** `on` meets the device that shows `row`. */
async function meets(on: Dev, row: SignedRow): Promise<void> {
  const { key, ref, kind } = row.device;
  assert.equal(await admitByRow({ db: on.db, numbers: on.numbers, log: silentLog, clock: on.clock }, [row], key, ref, kind === 'phone' ? 'phone' : 'pc'), true, `${on.name} lets it in`);
}

// ------------------------------------------------------------------ whose word the removal is

test('honest: a new PC and a phone the old PC let in stay on PCs that were off, whoever tells them that the old one is out', async () => {
  const [a, old, c, d] = await companyOf('Old', 'Gamma', 'Delta');
  const [pc, phone] = [new Fresh('dev_newpc000001'), new Fresh('dev_newphone001')];
  const rows = [pc.row(old, old), phone.row(old, old, 'phone')];
  for (const row of rows) await meets(a, row);
  later(HOUR, a, old, c, d);
  const word = pc.saysOut(keyOf(old), a.clock.now());
  await says(pc.key, a, { removed: [word], words: [{ key: word.key, at: word.at, heard: word.at }], listed: { [pc.key]: 0, [phone.key]: 0 } });
  const all = (on: Dev) => [pc.key, phone.key, keyOf(old)].map((key) => live(on, key));
  assert.deepEqual(all(a), [true, true, false]);
  later(HOUR, a, old, c, d);
  for (const on of [c, d]) for (const row of rows) await meets(on, row); // the old PC has not heard it, and brings both
  later(HOUR, a, old, c, d);
  await says(pc.key, c, { removed: [word], words: [{ key: word.key, at: word.at, heard: word.at }], listed: { [pc.key]: 0, [phone.key]: 0 } });
  assert.deepEqual(all(c), [true, true, false], 'told by the new PC');
  later(HOUR, a, old, c, d);
  await tells(c, d);
  assert.deepEqual(all(d), [true, true, false], 'told by a PC that heard it from the new one');
  await tells(a, d);
  await tells(d, a);
  for (const on of [a, c, d]) assert.deepEqual(all(on), [true, true, false], `${on.name} at the end`);
});

for (const [when, shift] of [['before', -HOUR / 2], ['at the time of', 0], ['after', HOUR / 2]] as const) {
  test(`a PC that one taken out brought in, and that takes it out itself ${when} the real removal, goes once the real one is told`, async () => {
    const [a, b, c] = await companyOf('Beta', 'Gamma');
    const word = saysOut(a, keyOf(b));
    await hears(a, word);
    later(HOUR, a, b, c);
    const evil = new Fresh('dev_evil0000001');
    await meets(c, evil.row(b, b));
    later(HOUR, a, b, c);
    const copy = evil.saysOut(keyOf(b), word.at + shift);
    await says(evil.key, c, { removed: [copy], words: [{ key: copy.key, at: copy.at, heard: 1 }], listed: { [evil.key]: 0 } });
    assert.deepEqual([live(c, evil.key), live(c, keyOf(b))], [true, false], 'Gamma cannot know yet');
    later(HOUR, a, b, c);
    await tells(a, c);
    assert.deepEqual([live(c, evil.key), live(c, keyOf(b)), live(c, keyOf(a))], [false, false, true]);
    await tells(c, a);
    assert.deepEqual([a, c].map((on) => [live(on, evil.key), live(on, keyOf(b)), live(on, keyOf(a)), live(on, keyOf(c))]), [[false, false, true, true], [false, false, true, true]]);
    assert.equal(toldOn(c, keyOf(b)), true, 'and Beta\'s removal is told on');
  });
}

// ------------------------------------------------------------------ what is said beside an honest removal

test('what a device taken out adds to the honest removal of another one ends nothing that stays ended', async () => {
  const [a, b, c, d] = await companyOf('Beta', 'Gamma', 'Delta');
  const good = new Fresh('dev_good0000001');
  for (const on of [a, c]) await meets(on, good.row(d, d));
  later(HOUR, a, b, c, d);
  const word = saysOut(a, keyOf(d));
  for (const on of [a, b, c]) await hears(on, word);
  later(HOUR, a, b, c, d);
  await hears(a, saysOut(a, keyOf(b)));
  later(HOUR, a, b, c, d);
  const nobody = new Fresh('dev_nobody00001');
  const early = nobody.saysOut(keyOf(d), 1);
  await says(keyOf(b), c, {
    earlier: [early], removed: [word], listed: {},
    words: [{ key: word.key, at: 1, heard: 1 }, { key: word.key, at: word.at, heard: 1, through: [nobody.saysOut(keyOf(d), word.at), early] }],
  });
  assert.equal(live(c, good.key), true, 'on the word of nobody Gamma lists');
  await says(keyOf(b), c, { earlier: [saysOut(b, keyOf(d), 1)], removed: [word], words: [{ key: word.key, at: 1, heard: 1 }], listed: {} }); // Gamma believes Beta still
  later(HOUR, a, b, c, d);
  await tells(a, c);
  await tells(c, a);
  assert.equal(live(a, good.key), true, 'Alpha keeps it');
  assert.equal(toldOn(c, good.key), false, 'nor does Gamma tell anyone that it is out');
  const list = new HeardList(c.db, c.numbers);
  assert.equal(list.since(list.of(keyOf(d))!), word.at, 'and Delta was out from when Alpha said');
});

test('a device that says itself since when it is out takes nothing with it', async () => {
  const [a, , c, d] = await companyOf('Beta', 'Gamma', 'Delta');
  const good = new Fresh('dev_good0000002');
  await meets(c, good.row(d, d));
  later(HOUR, a, c, d);
  const at = c.numbers.deviceByKey(keyOf(d))!.addedAt + 1;
  await says(keyOf(d), c, { removed: [saysOut(d, keyOf(d), at)], words: [{ key: keyOf(d), at, heard: at }], listed: {} });
  assert.deepEqual([live(c, keyOf(d)), live(c, good.key)], [false, true]);
});

test('an app from before, which does not say whose word a removal is, ends nothing by it; the next one that does ends it', async () => {
  const [a, b, c] = await companyOf('Beta', 'Gamma');
  const word = saysOut(a, keyOf(b));
  await hears(a, word);
  later(HOUR, a, b, c);
  const phone = new Fresh('dev_phone000001');
  await meets(c, phone.row(b, b, 'phone'));
  later(HOUR, a, b, c);
  await says(keyOf(a), c, { removed: [word] });
  assert.deepEqual([live(c, keyOf(b)), live(c, phone.key)], [false, true]);
  await tells(a, c);
  assert.equal(live(c, phone.key), false);
});

// ------------------------------------------------------------------ from when on it was out

test('a removal made earlier elsewhere still ends what came after it, also on a PC that hears of it from the later one', async () => {
  const [a, b, c, d] = await companyOf('Beta', 'Gamma', 'Delta');
  await hears(a, saysOut(a, keyOf(b)));
  later(HOUR, a, b, c, d);
  const [phone, other] = [new Fresh('dev_phone000002'), new Fresh('dev_phone000008')];
  for (const on of [c, d]) await meets(on, phone.row(b, b, 'phone'));
  await meets(d, other.row(b, b, 'phone')); // Gamma never hears of this one
  later(HOUR, a, b, c, d);
  await hears(c, saysOut(c, keyOf(b)));
  assert.equal(live(c, phone.key), true, 'it came before the removal Gamma made');
  await tells(a, c);
  assert.equal(live(c, phone.key), false, 'and after the one Alpha made');
  later(HOUR, a, b, c, d);
  await tells(c, d);
  assert.deepEqual([keyOf(b), phone.key, other.key].map((key) => live(d, key)), [false, false, false], 'Delta hears both removals from Gamma');
});

test('what a PC brought in that is out already goes too, once it is told that the one before it was out', async () => {
  const [a, b, c, d] = await companyOf('Beta', 'Gamma', 'Delta');
  await hears(a, saysOut(a, keyOf(b)));
  later(HOUR, a, b, c, d);
  const [evil, phone] = [new Fresh('dev_evil0000002'), new Fresh('dev_phone000003')];
  await meets(c, evil.row(b, b));
  await meets(c, phone.row(evil, b, 'phone'));
  await says(evil.key, c, { removed: [evil.saysOut(keyOf(d), c.clock.now())] });
  later(HOUR, a, b, c, d);
  await hears(c, saysOut(c, evil.key));
  assert.deepEqual([live(c, evil.key), live(c, phone.key), toldOn(c, keyOf(d))], [false, true, true]);
  await tells(a, c);
  assert.deepEqual([keyOf(b), evil.key, phone.key].map((key) => live(c, key)), [false, false, false]);
  assert.equal(toldOn(c, keyOf(d)), false, 'nor is what it said told on');
});

// ------------------------------------------------------------------ who stands for a device

test('honest: a device another PC let in too stays, though this one had it from the PC that is out; and it stays on the next', async () => {
  const [a, b, c, d] = await companyOf('Beta', 'Gamma', 'Delta');
  const good = new Fresh('dev_good0000003');
  await hears(a, saysOut(a, keyOf(b)));
  later(HOUR, a, b, c, d);
  await meets(a, good.row(d, d));
  await meets(c, good.row(b, d));
  later(HOUR, a, b, c, d);
  await tells(a, c);
  assert.equal(live(c, good.key), true, 'Alpha has it from Delta');
  const next = await companyOf('Beta', 'Gamma', 'Delta');
  const [a2, b2, c2, d2] = next;
  const kept = new Fresh('dev_good0000004');
  await meets(a2, kept.row(b2, b2));
  later(HOUR, ...next);
  await hears(a2, saysOut(a2, keyOf(b2)));
  later(HOUR, ...next);
  for (const on of [c2, d2]) await meets(on, kept.row(b2, b2));
  later(HOUR, ...next);
  await tells(a2, c2);
  later(HOUR, ...next);
  await tells(c2, d2);
  assert.deepEqual([c2, d2].map((on) => live(on, kept.key)), [true, true]);
});

test('honest: a new PC whose clock is behind takes the old one out right after that one linked a phone: the phone stays everywhere', async () => {
  const [a, b, c, d] = await companyOf('Beta', 'Gamma', 'Delta');
  later(2 * 60_000, a, c, d);
  const phone = new Fresh('dev_phone000007');
  for (const on of [a, b, c, d]) await meets(on, phone.row(a, a, 'phone'));
  later(30_000, a, b, c, d);
  b.company.remove(keyOf(a));
  assert.ok(b.company.state.removals()[0].at < b.numbers.deviceByKey(phone.key)!.addedAt, 'by the clock of the new PC the old one was out before the phone came');
  for (const [one, other] of [[b, c], [c, d], [d, b], [c, b], [b, d]] as const) await tells(one, other);
  assert.deepEqual([b, c, d].map((on) => [live(on, phone.key), live(on, keyOf(a))]), [[true, false], [true, false], [true, false]]);
});

test('two PCs that both had a device from the one that is out do not keep it for each other', async () => {
  const [a, b, c, d] = await companyOf('Beta', 'Gamma', 'Delta');
  const word = saysOut(a, keyOf(b));
  await hears(a, word);
  later(HOUR, a, b, c, d);
  const evil = new Fresh('dev_evil0000003');
  for (const on of [c, d]) await meets(on, evil.row(b, b));
  later(HOUR, a, b, c, d);
  for (const on of [c, d]) await says(keyOf(a), on, { removed: [word] }); // from an app from before: it stays so far
  assert.deepEqual([c, d].map((on) => live(on, evil.key)), [true, true]);
  await tells(c, d);
  assert.equal(live(d, evil.key), false);
  await tells(d, c);
  assert.equal(live(c, evil.key), false);
});

// ------------------------------------------------------------------ removals against each other

test('where a device taken out strikes back first, the word of a third PC still takes it out', async () => {
  const [a, b, c, d] = await companyOf('Beta', 'Gamma', 'Delta');
  const word = saysOut(a, keyOf(b));
  for (const on of [a, d]) await hears(on, word);
  later(HOUR, a, b, c, d);
  const nobody = new Fresh('dev_nobody00002');
  const at = word.at - HOUR / 2;
  await says(keyOf(b), c, { removed: [saysOut(b, keyOf(a), at)], words: [{ key: keyOf(a), at, heard: 1, through: [nobody.saysOut(keyOf(a), at)] }] });
  assert.equal(live(c, keyOf(a)), false, 'Gamma believes Beta still');
  later(HOUR, a, b, c, d);
  await tells(d, c);
  assert.equal(live(c, keyOf(b)), false);
  assert.equal(toldOn(c, keyOf(a)), false, 'and Gamma does not tell on what Beta said');
});

for (const [when, early] of [['now', false], ['before it came', true]] as const) for (const passed of [false, true]) {
  const how = `${passed ? 'the word of the one taken out' : 'its own word'} dated ${when}`;
  test(`where a device it brought in strikes back for it, by ${how}, the word of a third PC still takes both out`, async () => {
    const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
    const [a, b, c, d, e] = devs;
    const word = saysOut(a, keyOf(b));
    for (const on of [a, d]) await hears(on, word);
    later(HOUR, ...devs);
    const evil = new Fresh('dev_evil0000004');
    await meets(c, evil.row(b, b));
    later(HOUR, ...devs);
    const at = early ? word.at - HOUR / 2 : c.clock.now();
    const through = passed ? [saysOut(b, keyOf(a), at)] : undefined;
    await says(evil.key, c, { removed: [evil.saysOut(keyOf(a), at)], words: [{ key: keyOf(a), at, heard: 1, ...(through ? { through } : {}) }], listed: { [evil.key]: 0 } });
    assert.equal(live(c, keyOf(a)), false, 'Gamma believes it still');
    later(HOUR, ...devs);
    await tells(c, e);
    assert.equal(live(e, keyOf(a)), false, 'and so does Epsilon, who has it from Gamma');
    later(HOUR, ...devs);
    await tells(d, c);
    assert.deepEqual([keyOf(b), evil.key].map((key) => live(c, key)), [false, false]);
    assert.equal(toldOn(c, keyOf(a)), false, 'and Gamma does not tell on what it said');
    later(HOUR, ...devs);
    await tells(d, e);
    assert.equal(live(e, keyOf(b)), false, 'Epsilon takes it from Delta too');
    for (let round = 0; round < 2; round++) for (const one of [c, d, e]) for (const other of [c, d, e]) if (one !== other) await tells(one, other);
    assert.deepEqual([c, d, e].map((on) => live(on, keyOf(b))), [false, false, false]);
    assert.deepEqual([live(d, keyOf(a)), toldOn(c, keyOf(a)), toldOn(e, keyOf(a))], [true, false, false], 'Alpha stays where the real word was known');
  });
}

const TELLERS = ['a PC that is out', 'a device it brought in', 'a device it brought in, like an app from before,', 'a device of its that another PC let in'] as const;
for (const [had, noted] of [['for long', false], ['from the lists', true]] as const) for (const [when, early] of [['now', false], ['long ago', true]] as const) for (const teller of TELLERS) {
  if (teller === TELLERS[3] && noted && early) continue;
  test(`${teller} cannot say that the one that took it out, known here ${had}, came with the one it takes out itself, dated ${when}`, async () => {
    const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon');
    const [a, b, c, d, e] = devs;
    const long = c.clock.now();
    later(HOUR, ...devs);
    if (noted) noteBrought(c.db, c.numbers, keyOf(d), [keyOf(e)], c.clock.now());
    later(HOUR, ...devs);
    const word = saysOut(d, keyOf(b));
    for (const on of [a, d]) await hears(on, word);
    const evil = new Fresh('dev_evil0000006');
    later(HOUR, ...devs);
    if (teller !== TELLERS[0]) await meets(c, evil.row(teller === TELLERS[3] ? e : b, b));
    const from = teller === TELLERS[0] ? keyOf(b) : evil.key;
    later(HOUR, ...devs);
    const back = saysOut(b, keyOf(a), early ? long : b.clock.now());
    later(HOUR, ...devs);
    await says(keyOf(b), c, { removed: [back], words: [{ key: back.key, at: back.at, heard: back.at }], listed: {} });
    const words = teller === TELLERS[2] ? {} : { words: [{ key: word.key, at: word.at, heard: c.clock.now() }] };
    await says(from, c, { removed: [word], ...words, listed: { [keyOf(d)]: { by: [keyOf(a)], at: c.clock.now() } } });
    assert.deepEqual([live(c, keyOf(b)), live(c, keyOf(d))], [false, true]);
    // One that goes with Beta by this word does not count as having told it: that takes a PC that stays.
    if (teller !== TELLERS[1]) assert.equal(toldOn(c, keyOf(a)), false, 'the word of Beta against Alpha is not told on');
    later(HOUR, ...devs);
    for (const [one, other] of [[d, c], [c, e], [d, e]] as const) await tells(one, other);
    assert.deepEqual([toldOn(c, keyOf(a)), live(e, keyOf(a)), live(e, keyOf(b))], [false, true, false]);
  });
}

test('honest: what a PC that is out says after that does not stand, though it gives a time from before the one that took it out came', async () => {
  const devs = await companyOf('Beta', 'Gamma', 'Delta');
  const [a, b, c, d] = devs;
  const good = new Fresh('dev_good0000005');
  const long = a.clock.now();
  later(HOUR, ...devs);
  for (const on of [b, c, d]) await meets(on, good.row(b, b));
  later(HOUR, ...devs);
  const real = good.saysOut(keyOf(a), b.clock.now());
  later(HOUR, ...devs);
  await says(good.key, c, { removed: [real], words: [{ key: keyOf(a), at: real.at, heard: real.at }], listed: { [good.key]: 0 } });
  later(HOUR, ...devs);
  await hears(d, saysOut(a, keyOf(b), long)); // Delta has not heard yet that Alpha is out
  later(HOUR, ...devs);
  await tells(d, c);
  assert.deepEqual([keyOf(b), good.key, keyOf(a)].map((key) => live(c, key)), [true, true, false]);
  await tells(c, d);
  assert.equal(live(d, keyOf(a)), false, 'and Delta hears that it came first');
});

test('honest: without notes, kept by an app from before, the removal by a PC that is out itself by now still counts', async () => {
  const [a, b, c, x] = await companyOf('Beta', 'Gamma', 'Xi');
  await hears(a, saysOut(b, keyOf(x)));
  later(HOUR, a, b, c, x);
  await hears(a, saysOut(a, keyOf(b)));
  new KvRepo(a.db).delete('company', 'heard');
  later(HOUR, a, b, c, x);
  await tells(a, c);
  assert.deepEqual([keyOf(b), keyOf(x)].map((key) => live(c, key)), [false, false]);
});

test('removals that each name others which are out are worked out once each, however many there are', async () => {
  const [, b, c] = await companyOf('Beta', 'Gamma');
  const at = b.clock.now();
  const many = Array.from({ length: 40 }, (_, i) => new Fresh(`dev_many${String(i).padStart(7, '0')}`));
  const start = performance.now();
  for (let i = many.length - 1; i >= 0; i--) {
    const through = many.slice(i + 1, i + 6).map((one) => one.saysOut(many[i].key, at));
    await says(keyOf(b), c, { removed: [saysOut(b, many[i].key, at)], words: [{ key: many[i].key, at, heard: 1, through }] });
  }
  const took = performance.now() - start;
  assert.ok(took < 20_000, `${Math.round(took)} ms`); // each asked again on every path: hours
});

test('a removal that went over many PCs still says whose word it was first', async () => {
  const [, b, c] = await companyOf('Beta', 'Gamma');
  const [gone, ...way] = Array.from({ length: 7 }, (_, i) => new Fresh(`dev_way00000${i}00`));
  const at = b.clock.now();
  const through = way.map((one) => one.saysOut(gone.key, at));
  await says(keyOf(b), c, { removed: [saysOut(b, gone.key, at)], words: [{ key: gone.key, at, heard: at, through }] });
  const told = c.company.state.wordFor(c.company.state.removals()[0]).through!;
  assert.deepEqual([told[0].by, told.at(-1)!.by, told.length], [keyOf(b), way.at(-1)!.key, 6]);
});

// ------------------------------------------------------------------ clocks

test('honest: a row from a PC whose clock is a little ahead keeps its time; one far ahead does not', async () => {
  const [a] = await companyOf();
  const now = a.clock.now();
  const entry = { ...a.numbers.deviceByKey(keyOf(a))!, key: new Fresh('dev_clock000001').key };
  const at = (addedAt: number): number => addedInTime(a.db, a.numbers, { ...entry, addedAt }, now).addedAt;
  assert.deepEqual([at(now + 2000), at(now + SKEW_MS), at(now + SKEW_MS + 1)], [now + 2000, now + SKEW_MS, now]);
});
