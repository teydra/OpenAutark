// Which words are noted for a question (company/contests.ts), and which of them a PC asks about itself with (company/asks.ts).
// asks.test.ts has the questions and the answers.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { againstOf, MAX_AGAINST } from '../../../src/runtime/company/contests.ts';
import { noteBrought } from '../../../src/runtime/company/heard.ts';
import { Removed } from '../../../src/runtime/company/removed.ts';
import { deviceEntryOf } from '../../../src/runtime/company/rows.ts';
import { fingerprintOf, fromB64url } from '../../../src/runtime/devices/keys.ts';
import { clearRemovedHere, removedHere, setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import type { Removal } from '../../../src/shared/company/index.ts';
import { askedOn, companyOf, Fresh, hears, HOUR, how, keyOf, later, passesRow, says, saysOut, tells, toldOn } from './outsiders.ts';
import type { Dev } from './rig.ts';

type Five = [Dev, Dev, Dev, Dev, Dev];
/** Delta has Beta out, Epsilon has heard it, Gamma has not. */
async function start(): Promise<Five> {
  const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon') as Five;
  const [, b, , d, e] = devs;
  await hears(d, saysOut(d, keyOf(b)));
  await tells(d, e);
  later(HOUR, ...devs);
  return devs;
}
const fresh = (count: number): Fresh[] => Array.from({ length: count }, (_, i) => new Fresh(`dev_more${String(i).padStart(7, '0')}`));
/** Beta says that Delta is out, and an hour later Epsilon tells Gamma the opposite: a person is asked, and Beta waits. */
async function asksStill(devs: Five): Promise<void> {
  const [, b, c, d, e] = devs;
  await says(keyOf(b), c, { removed: [saysOut(b, keyOf(d))], listed: {} });
  later(HOUR, ...devs);
  await tells(e, c);
  assert.ok(askedOn(c, ...devs).includes('Delta'));
  assert.equal(how(c, keyOf(b)), 'held');
}

test('a word counts for the device this PC knows that said it', async () => {
  const devs = await start();
  const [, b, c] = devs;
  const [one, two] = [new Fresh('dev_one00000001'), new Fresh('dev_two00000002')];
  for (const dev of [one, two]) passesRow(c, dev, b);
  later(1000, ...devs);
  await says(two.key, c, { removed: [two.saysOut(one.key, c.clock.now())], listed: {} });
  for (let i = 0; i < MAX_AGAINST; i += 8) {
    const words = fresh(8).map((dev, n) => ({ dev, at: c.clock.now() - 1000 - i - n }));
    await says(keyOf(b), c, { against: words.map(({ at }) => one.saysOut(two.key, at)), words: words.map(({ dev, at }) => ({ key: two.key, at, through: [dev.saysOut(two.key, at)] })), listed: {} });
  }
  assert.equal(againstOf(c.db).length, 1);
  await asksStill(devs);
});

test('with all places taken, a word about something no noted one is about is noted still', async () => {
  const devs = await start();
  const [, b, c] = devs;
  const two = new Fresh('dev_two00000002');
  const more = fresh(MAX_AGAINST);
  for (const dev of [two, ...more]) passesRow(c, dev, b);
  later(1000, ...devs);
  for (const dev of more) await says(two.key, c, { removed: [two.saysOut(dev.key, c.clock.now())], listed: {} });
  for (let i = 0; i < more.length; i += 8) await says(keyOf(b), c, { against: more.slice(i, i + 8).map((dev) => dev.saysOut(two.key, c.clock.now() - 1)), listed: {} });
  assert.equal(againstOf(c.db).length, MAX_AGAINST);
  await asksStill(devs);
});

test('the same where all noted ones have a device wait', async () => {
  const devs = await start();
  const [, b, c] = devs;
  const [one, two] = [new Fresh('dev_one00000001'), new Fresh('dev_two00000002')];
  const more = fresh(MAX_AGAINST);
  for (const dev of [one, two, ...more]) passesRow(c, dev, b);
  later(1000, ...devs);
  for (const dev of more) await says(two.key, c, { removed: [two.saysOut(dev.key, c.clock.now())], listed: {} });
  for (const [i, dev] of more.entries()) {
    const at = c.clock.now() - 1 - i;
    await says(one.key, c, { removed: [one.saysOut(two.key, at)], words: [{ key: two.key, at, through: [dev.saysOut(two.key, at)] }], listed: {} });
  }
  assert.equal(againstOf(c.db).filter((noted) => noted.hold).length, MAX_AGAINST);
  await asksStill(devs);
});

/** The PC keeps the mark that it was removed, as the app does. */
function marks(c: Dev): void {
  const state = c.company.state as unknown as { deps: { removedHere?(removal: Removal, first: string): void } };
  state.deps.removedHere = (removal, first) => { if (!removedHere(c.db)) setRemovedHere(c.db, { ...removal, first, heard: c.clock.now() }, c.clock.now()); };
  (c.company as unknown as { deps: { backHere?(): void } }).deps.backHere = () => clearRemovedHere(c.db);
}
/** What this PC signed itself: the keys. */
const signedBy = (c: Dev): string[] => c.company.state.said().filter(({ by }) => by === keyOf(c)).map(({ key }) => key);

/** Gamma hears of its own removal, and an hour later the hello of Delta. `out`: the one Keep takes out by Gamma's own word. */
async function asksItself(told: (c: Dev, b: Dev, one: Fresh, two: Fresh, at: number) => { from: string; removal: Removal; through?: Removal[]; out?: string }, before?: (c: Dev, one: Fresh, two: Fresh) => Promise<unknown>): Promise<void> {
  const devs = await start();
  const [, b, c, d] = devs;
  marks(c);
  const [one, two] = [new Fresh('dev_one00000001'), new Fresh('dev_two00000002')];
  for (const dev of [one, two]) passesRow(c, dev, b);
  noteBrought(c.db, c.numbers, two.key, [one.key], c.clock.now());
  later(1000, ...devs);
  const at = c.clock.now();
  const { from, removal, through, out = keyOf(b) } = told(c, b, one, two, at);
  await says(from, c, { removed: [removal], words: through ? [{ key: keyOf(c), at, through }] : [], listed: {} });
  assert.ok(removedHere(c.db));
  await before?.(c, one, two);
  later(HOUR, ...devs);
  await c.company.hearHello(d.company.state.hello());
  const asks = [...c.company.asks().values()];
  assert.deepEqual(asks.map(({ key, against }) => [key, against]), [[keyOf(c), out]]);
  c.company.keep(c.identity.deviceId);
  assert.equal(removedHere(c.db), undefined);
  assert.deepEqual(signedBy(c), [out]);
  // Beta is out by what Delta said, or by this PC's word; what came in with it waits
  assert.deepEqual([how(c, keyOf(b)), ...[one.key, two.key].map((key) => (key === out ? 'held' : how(c, key))), how(c, keyOf(d))], ['out', 'held', 'held', 'in']);
  assert.equal(how(c, out), 'out');
}

test('a PC that is out itself asks, whoever passed the word on', async () => {
  await asksItself((c, b, _one, _two, at) => ({ from: keyOf(b), removal: saysOut(b, keyOf(c), at), through: [new Fresh('dev_none0000001').saysOut(keyOf(c), at)] }));
  await asksItself((c, b, one, _two, at) => ({ from: keyOf(b), removal: saysOut(b, keyOf(c), at), through: [one.saysOut(keyOf(c), at)] }));
});

test('a PC that is out itself by a device that came in with another one asks too, and after Keep neither has a say', async () => {
  await asksItself((c, _b, one, _two, at) => ({ from: one.key, removal: one.saysOut(keyOf(c), at), out: one.key }));
  await asksItself((c, _b, _one, two, at) => ({ from: two.key, removal: two.saysOut(keyOf(c), at), out: two.key }));
  // also where a word about the first of them came before
  await asksItself((c, _b, _one, two, at) => ({ from: two.key, removal: two.saysOut(keyOf(c), at), out: two.key }), (c, one, two) => c.company.hearHello([two.saysOut(one.key, c.clock.now())]));
});

test('by its own word a PC that is out itself takes out only the one that said so', async () => {
  const devs = await start();
  const [a, , c] = devs;
  marks(c);
  const [one, two] = [new Fresh('dev_one00000001'), new Fresh('dev_two00000002')];
  passesRow(c, one, a);
  later(HOUR, ...devs);
  const between = c.clock.now();
  later(1000, ...devs);
  passesRow(c, two, a);
  later(1000, ...devs);
  await says(two.key, c, { removed: [two.saysOut(keyOf(c), c.clock.now())], listed: {} });
  assert.ok(removedHere(c.db));
  later(HOUR, ...devs);
  await c.company.hearHello([one.saysOut(keyOf(a), between)]);
  assert.deepEqual([...c.company.asks().values()].map(({ key, against }) => [key, against]), [[keyOf(c), two.key]]);
  c.company.keep(c.identity.deviceId);
  assert.equal(removedHere(c.db), undefined);
  assert.deepEqual([signedBy(c), how(c, two.key)], [[two.key], 'out']);
});

test('a word from before this PC was added is not the one that took it out', async () => {
  const devs = await start();
  const [a, b, c] = devs;
  marks(c);
  const added = c.numbers.deviceByKey(keyOf(c))!.addedAt;
  later(1000, ...devs);
  const at = c.clock.now();
  await says(keyOf(b), c, { removed: [saysOut(b, keyOf(c), at)], words: [{ key: keyOf(c), at, through: [saysOut(a, keyOf(c), added)] }], listed: {} });
  assert.deepEqual([removedHere(c.db)?.by, removedHere(c.db)?.first], [keyOf(b), keyOf(b)]);
  await c.company.hearHello([saysOut(b, keyOf(a), c.clock.now())]);
  assert.equal(c.company.asks().size, 0);
});

test('no word of a device that came in with the one it names is a reason to ask', async () => {
  const devs = await start();
  const [a, b, c] = devs;
  noteBrought(c.db, c.numbers, keyOf(b), [keyOf(a)], c.clock.now());
  setRemovedHere(c.db, saysOut(b, keyOf(c)), c.clock.now());
  await c.company.hearHello([saysOut(b, keyOf(a), 1)]);
  assert.equal(c.company.asks().size, 0);
});

test('a removal in question is not told to the meeting server', async () => {
  const devs = await start();
  const [, b, c, d, e] = devs;
  const told = (): boolean => c.company.relay().removed.includes(fingerprintOf(fromB64url(keyOf(d))));
  await hears(c, saysOut(b, keyOf(d)));
  assert.ok(told());
  later(HOUR, ...devs);
  await tells(e, c);
  assert.deepEqual([how(c, keyOf(b)), toldOn(c, keyOf(d)), told()], ['held', false, false]);
});

test('a phone taken out by a word that turns out not to stand is not waited for, to be told of it', async () => {
  const devs = await start();
  const [, b, c, , e] = devs;
  const phone = new Fresh('dev_phone000001');
  c.numbers.take({ users: c.numbers.users(), devices: [deviceEntryOf(phone.row(b, b, 'phone').device)] });
  noteBrought(c.db, c.numbers, phone.key, [keyOf(b)], c.clock.now());
  await hears(c, saysOut(b, phone.key));
  const removed = new Removed({ s: c, company: c.company, mesh: c.mesh, endWork: () => undefined } as unknown as ConstructorParameters<typeof Removed>[0]);
  const waited = (): boolean => removed.pins().some((one) => one.pub === phone.key);
  assert.deepEqual([waited(), removed.unsaid(phone.key)], [true, false]);
  later(HOUR, ...devs);
  await tells(e, c);
  assert.deepEqual([how(c, keyOf(b)), waited(), removed.unsaid(phone.key)], ['out', false, true]);
});
