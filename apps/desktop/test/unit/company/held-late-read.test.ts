// A message about the list that is read long after it was built looks like one from a PC whose clock is behind; a later one of the
// same run takes that back (origin.ts runOf).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { STATE_METHOD } from '../../../src/runtime/company/state.ts';
import { EVERY_LINK } from '../../../src/runtime/devices/mesh-methods.ts';
import { companyOf, Fresh, hears, HOUR, how, keyOf, later, meets, says, saysOut, tells } from './outsiders.ts';
import { settle, stopAll } from './rig.ts';

const MINUTE = 60_000;
afterEach(stopAll);

// Where Gamma's clock is off, the row of a new device is dated by that clock (`row(b, c)`): noteBrought never notes a device as
// come before its row's date, so a right date would hide the slow clock.

/** `kept` came to Alpha before Beta was taken out, and to Gamma and Delta after it: Delta holds it until Alpha has spoken. */
async function stand(ref: string) {
  const devs = await companyOf('Beta', 'Gamma', 'Delta');
  // Only what a test says is heard. A message a company sends by itself is read whenever it arrives: after a test moved the
  // clocks on by hours that is one more late message, at a moment nobody chose.
  for (const dev of devs) {
    dev.company.linkUp = async () => {};
    dev.mesh.register(STATE_METHOD, async () => ({ ok: true }), EVERY_LINK); // what a timer still sends is not read
  }
  await settle();
  const [a, b, c, d] = devs;
  const kept = new Fresh(ref);
  await meets(a, kept.row(b, b));
  later(HOUR, ...devs);
  await hears(a, saysOut(a, keyOf(b)));
  later(HOUR, ...devs);
  for (const on of [c, d]) await meets(on, kept.row(b, b));
  later(HOUR, ...devs);
  /** What Alpha tells now; it is read when the caller says so. */
  const built = () => a.company.state.message(undefined, (removal) => a.company.passedOn(removal));
  return { devs, a, b, c, d, kept, built };
}

test('a message read hours late holds a device only until a message read in time', async () => {
  const { devs, a, b, d, kept, built } = await stand('dev_late0000001');
  const other = new Fresh('dev_late0000002'); // Alpha never had it: it came by Beta alone
  await meets(d, other.row(b, b));
  const late = built();
  later(2 * HOUR, ...devs);
  await says(keyOf(a), d, late);
  assert.equal(how(d, kept.key), 'held', 'by this message alone Alpha may have had it only after the removal');
  await tells(a, d);
  assert.equal(how(d, kept.key), 'in');
  assert.equal(how(d, keyOf(b)), 'out');
  assert.equal(how(d, other.key), 'held');
});

for (const [what, apart, between, ref] of [
  ['read at once', 10 * MINUTE, 0, 'dev_late0000003'],
  ['built hardly more than two clocks may differ and read seconds apart', 5 * MINUTE + 1000, 2000, 'dev_late0000008'],
] as const) {
  test(`messages read late in one go do not count as a clock that is behind: ${what}`, async () => {
    const { devs, a, d, kept, built } = await stand(ref);
    const first = built();
    later(apart, ...devs);
    const second = built();
    later(2 * HOUR, ...devs);
    await says(keyOf(a), d, first);
    later(between, ...devs);
    await says(keyOf(a), d, second);
    assert.equal(how(d, kept.key), 'held', 'both of them were late');
    await tells(a, d);
    assert.equal(how(d, kept.key), 'in');
  });
}

test('a device first told of by a clock already seen to be behind stays held when that clock is set right', async () => {
  const { devs, a, b, c, d } = await stand('dev_late0000006');
  const other = new Fresh('dev_late0000007');
  c.clock.set(d.clock.now() - 3 * HOUR);
  await tells(c, d);
  later(10 * MINUTE, ...devs);
  await tells(c, d);
  for (const on of [d, c]) await meets(on, other.row(b, c));
  await tells(a, d);
  await tells(c, d);
  assert.equal(how(d, other.key), 'held');
  c.clock.set(d.clock.now());
  await tells(c, d);
  assert.equal(how(d, other.key), 'held');
});

test('a clock that was behind, shown twice and then set right, stays read as it was', async () => {
  const { devs, a, b, c, d, kept } = await stand('dev_late0000004');
  const other = new Fresh('dev_late0000005');
  c.clock.set(d.clock.now() - 3 * HOUR); // so Gamma writes down a time before the removal
  for (const on of [d, c]) await meets(on, other.row(b, c));
  await tells(a, d);
  await tells(c, d);
  assert.equal(how(d, other.key), 'held');
  later(10 * MINUTE, ...devs);
  await tells(c, d);
  c.clock.set(d.clock.now());
  await tells(c, d);
  assert.equal(how(d, other.key), 'held');
  assert.equal(how(d, kept.key), 'in');
});

test('a wrong clock set right between two messages: what was held stays held', async () => {
  const { a, d, kept } = await stand('dev_late0000009');
  a.clock.set(d.clock.now() - 2.5 * HOUR);
  await tells(a, d);
  assert.equal(how(d, kept.key), 'held');
  a.clock.set(d.clock.now());
  await tells(a, d);
  assert.equal(how(d, kept.key), 'held', 'only a message of the same run says that the first one was late');
});

test('a clock here that is set between two messages says nothing about the first', async () => {
  const { devs, a, d, kept, built } = await stand('dev_late0000011');
  const late = built();
  later(2 * HOUR, ...devs);
  await says(keyOf(a), d, late);
  assert.equal(how(d, kept.key), 'held');
  d.clock.set(d.clock.now() - 2 * HOUR);
  await tells(a, d);
  assert.equal(how(d, kept.key), 'held');
});

test('an app from before does not say when it started: what was held stays held, as before', async () => {
  const { devs, a, d, kept, built } = await stand('dev_late0000012');
  const old = () => ({ ...built(), started: undefined });
  const late = old();
  later(2 * HOUR, ...devs);
  await says(keyOf(a), d, late);
  await says(keyOf(a), d, old());
  assert.equal(how(d, kept.key), 'held');
});

test('a message in time from before does not shrink what a later one of the same run shows: a PC that stood still', async () => {
  const devs = await companyOf('Beta', 'Gamma', 'Delta');
  const [a, b, c, d] = devs;
  const other = new Fresh('dev_late0000013');
  await tells(c, d);
  later(3 * HOUR, a, b, d); // Gamma stood still: neither its clock nor its uptime moved
  await hears(a, saysOut(a, keyOf(b)));
  later(HOUR, a, b, d);
  for (const on of [c, d]) await meets(on, other.row(b, c));
  await tells(a, d);
  await tells(c, d);
  assert.equal(how(d, other.key), 'held');
});

test('a clock set a little, to where two clocks may differ: what was held stays held', async () => {
  const devs = await companyOf('Beta', 'Gamma', 'Delta');
  const [a, b, c, d] = devs;
  const other = new Fresh('dev_late0000014');
  c.clock.set(d.clock.now() - 5.5 * MINUTE);
  await hears(a, saysOut(a, keyOf(b)));
  later(MINUTE, ...devs);
  for (const on of [d, c]) await meets(on, other.row(b, c));
  await tells(a, d);
  await tells(c, d);
  assert.equal(how(d, other.key), 'held');
  c.clock.set(c.clock.now() + 40_000);
  await tells(c, d);
  assert.equal(how(d, other.key), 'held');
});

test('a clock set a little the other way, further behind: what was held stays held', async () => {
  const devs = await companyOf('Beta', 'Gamma', 'Delta');
  const [a, b, c, d] = devs;
  const other = new Fresh('dev_late0000015');
  c.clock.set(d.clock.now() - 290_000);
  await tells(c, d); // the run begins within what two clocks may differ
  await hears(a, saysOut(a, keyOf(b)));
  later(MINUTE, ...devs);
  c.clock.set(c.clock.now() - 40_000);
  for (const on of [d, c]) await meets(on, other.row(b, c));
  await tells(a, d);
  await tells(c, d);
  assert.equal(how(d, other.key), 'held');
  await tells(c, d);
  assert.equal(how(d, other.key), 'held');
});

test('a clock set a little within a run: a word heard after it counts as far behind as the run began', async () => {
  const devs = await companyOf('Beta', 'Gamma', 'Delta');
  const [a, b, c, d] = devs;
  const other = new Fresh('dev_late0000019');
  c.clock.set(d.clock.now() - 5.5 * MINUTE);
  await tells(c, d); // the run begins: Gamma is clearly behind
  await hears(a, saysOut(a, keyOf(b)));
  later(MINUTE, ...devs);
  c.clock.set(c.clock.now() + 40_000); // by this message alone it is within what two clocks may differ
  for (const on of [d, c]) await meets(on, other.row(b, c));
  await tells(a, d);
  await tells(c, d);
  assert.equal(how(d, other.key), 'held');
});

test('a message read later still than the one before does not take back what that one let in', async () => {
  const { devs, a, d, kept, built } = await stand('dev_late0000018');
  const first = built();
  later(30 * MINUTE, ...devs);
  await says(keyOf(a), d, first);
  assert.equal(how(d, kept.key), 'in', 'half an hour late does not reach past the removal');
  const second = built();
  later(3 * HOUR, ...devs);
  await says(keyOf(a), d, second);
  assert.equal(how(d, kept.key), 'in', 'what a word was once moved by is never raised');
});

test('since when a PC keeps notes, read late, is taken back too', async () => {
  const { devs, a, d, kept, built } = await stand('dev_late0000016');
  const noted = a.clock.now() - 3 * HOUR; // an hour before the removal
  const told = () => { const m = built(); return { ...m, noted, listed: { ...(m.listed as object), [kept.key]: 0 } }; };
  const late = told();
  later(2 * HOUR, ...devs);
  await says(keyOf(a), d, late);
  assert.equal(how(d, kept.key), 'held');
  await says(keyOf(a), d, told());
  assert.equal(how(d, kept.key), 'in');
});

test('a message that arrives after a newer one: the same word is not moved, another one holds only until the next', async () => {
  const { devs, a, d, kept, built } = await stand('dev_late0000017');
  const first = built();
  const listed = first.listed as Record<string, { at: number }>;
  // As it would read if Alpha had said something else of it then.
  const other = { ...first, listed: { ...listed, [kept.key]: { ...listed[kept.key]!, at: listed[kept.key]!.at - MINUTE } } };
  later(2 * HOUR, ...devs);
  await tells(a, d);
  assert.equal(how(d, kept.key), 'in');
  await says(keyOf(a), d, first);
  assert.equal(how(d, kept.key), 'in', 'what was heard in time is not moved');
  await says(keyOf(a), d, other);
  assert.equal(how(d, kept.key), 'held');
  await tells(a, d);
  assert.equal(how(d, kept.key), 'in');
});
