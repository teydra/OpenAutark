// Two removals that speak against each other (company/contests.ts) and the question a person answers (company/asks.ts): neither word
// ends a device by itself, no other device ends the question, and Keep and Remove bring the company back to what the person said –
// on a PC that was taken out itself too. asks-cases.test.ts goes through the orders of hearing.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { againstOf, answersOf, MAX_AGAINST, MAX_PER_SIGNER, noteAgainst, noteAnswer } from '../../../src/runtime/company/contests.ts';
import { READS_REFUSAL } from '../../../src/runtime/company/removed.ts';
import type { StateMessage } from '../../../src/runtime/company/state.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { toolRefusal } from '../../../src/runtime/devices/comm-only.ts';
import { removedHere, setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { taken } from '../../../src/runtime/devices/sync/access.ts';
import type { Wire } from '../../../src/runtime/devices/sync/kinds/kind.ts';
import { receiveLists } from '../../../src/runtime/devices/sync/lists.ts';
import { all, askedOn, companyOf, Fresh, hears, holding, HOUR, how, keeps, keyOf, knowsBy, later, passesRow, says, saysOut, tells } from './outsiders.ts';
import { apart, join, level, makePc, type Pc } from './pcs.ts';
import { settle, World, type Dev } from './rig.ts';

const DAY = 24 * HOUR;
const five = async () => await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon') as [Dev, Dev, Dev, Dev, Dev];
const ask = (on: Dev, about: Dev) => on.company.asks().get(keyOf(about));
/** Right after `dev` came in: a time before everything that happened since. */
const longAgo = (on: Dev, dev: Dev): number => on.numbers.deviceByKey(keyOf(dev))!.addedAt + 1;
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const refused = (code: string) => (error: unknown): boolean => (error as { code?: string }).code === code;
const messageOf = (from: Dev): StateMessage => plain(from.company.state.message(undefined, (removal) => from.company.passedOn(removal)));
/** What `to` makes of a line of the lists without a signature, sent by `from` and made by the device `by`: the one of `gone` ended at `removedAt`. */
function line(to: Dev, from: Dev, by: Dev, gone: Dev, removedAt: number) {
  const side = (dev: Dev) => {
    const self = dev.numbers.self()!;
    const device = dev.numbers.device(self.device)!;
    return { id: device.ref ?? dev.name, device, user: dev.numbers.user(self.user)! };
  };
  const entry = to.numbers.deviceByKey(keyOf(gone))!;
  const wire = { k: 'devices', id: String(entry.n), l: 9, at: from.clock.now(), by: side(by).id, s: { ...plain(entry), removedAt } } as unknown as Wire;
  return taken({ numbers: to.numbers, db: to.db, bus: to.bus, clock: to.clock } as unknown as RuntimeServices, wire, side(to), side(from));
}

/** Gamma has heard from Beta that Alpha is out, long ago, and then from Delta that Beta is. */
async function open(devs: [Dev, Dev, Dev, Dev, Dev]): Promise<void> {
  const [a, b, c, d, e] = devs;
  for (const dev of [d, e]) knowsBy(c, keyOf(dev), keyOf(a)); // so they wait with Alpha, and Delta's word alone does not end Beta
  await hears(d, saysOut(d, keyOf(b)));
  await hears(c, saysOut(b, keyOf(a), longAgo(c, a)));
  later(HOUR, ...devs);
  await tells(d, c);
  assert.equal(how(c, keyOf(a)), 'out');
  assert.deepEqual(ask(c, a), { key: keyOf(a), by: keyOf(b), other: keyOf(d), against: keyOf(b) });
}

/** Gamma has heard from Beta that Delta is out; Delta's word that Beta is, said before that, comes to it by Epsilon. */
async function waiting(devs: [Dev, Dev, Dev, Dev, Dev], at?: number): Promise<void> {
  const [, b, c, d, e] = devs;
  await hears(d, saysOut(d, keyOf(b), at));
  await tells(d, e);
  later(HOUR, ...devs);
  await hears(c, saysOut(b, keyOf(d)));
  later(HOUR, ...devs);
  await tells(e, c);
  assert.deepEqual([how(c, keyOf(b)), how(c, keyOf(d))], ['held', 'out'], 'neither is ended by the other one\'s word: Beta waits');
}

test('the real removal is heard first: what the removed PC says of its remover takes nothing from that one, however it is told', async () => {
  const devs = await five();
  const [, b, c, d, e] = devs;
  await hears(d, saysOut(d, keyOf(b)));
  await tells(d, c);
  assert.deepEqual([how(c, keyOf(b)), askedOn(c, ...devs)], ['out', []]);
  later(HOUR, ...devs);
  const old = saysOut(b, keyOf(d), longAgo(c, d));
  await c.company.hearHello([old]);
  await c.company.hearHello([saysOut(b, keyOf(d))]);
  // told at a link-up, with a time of hearing before all others and as if it had come by itself
  await says(keyOf(b), c, { removed: [old], words: [{ key: keyOf(d), at: old.at, heard: 1, through: [old] }], listed: { [keyOf(b)]: 0 } });
  assert.deepEqual([how(c, keyOf(d)), how(c, keyOf(b))], ['in', 'out']);
  assert.deepEqual(ask(c, b), { key: keyOf(b), by: keyOf(d), other: keyOf(b), against: keyOf(d) }, 'a person can still say that it was the other way round');
  await hears(d, saysOut(d, keyOf(e)));
  await tells(d, c);
  assert.equal(how(c, keyOf(e)), 'out', 'what Delta says goes on counting');
});

test('no other device ends the question: not the honest ones, not one the removed PC let in; Keep does, and takes that PC out with all it let in', async () => {
  const devs = await five();
  const [a, b, c, d, e] = devs;
  const evil = new Fresh('dev_evil0000001');
  passesRow(c, evil, b);
  await open(devs);
  await all(3, a, c, d, e);
  await says(evil.key, c, { removed: [evil.saysOut(keyOf(a), c.clock.now())], listed: { [keyOf(b)]: 0 } });
  await says(evil.key, c, { removed: [evil.saysOut(keyOf(d), c.clock.now())], listed: { [keyOf(b)]: 0 } });
  await all(1, a, c, d, e);
  assert.equal(how(c, keyOf(a)), 'out');
  assert.ok(ask(c, a), 'the person is still asked');
  assert.equal(how(c, keyOf(b)), 'in', 'and Beta, whom nobody has judged yet, is not out either');

  keeps(c, keyOf(a));
  assert.deepEqual([a, b, d, e].map((dev) => how(c, keyOf(dev))), ['in', 'out', 'in', 'in']);
  assert.notEqual(how(c, evil.key), 'in', 'what Beta let in does not stay');
  assert.deepEqual(askedOn(c, ...devs), []);
  assert.equal(c.company.state.removals().find((one) => one.key === keyOf(b))?.by, keyOf(c), 'by this PC\'s own word');
  // the same word again, and a new one
  await c.company.hearHello([saysOut(b, keyOf(a), longAgo(c, a)), saysOut(b, keyOf(a)), saysOut(b, keyOf(d))]);
  assert.deepEqual([a, b, d].map((dev) => how(c, keyOf(dev))), ['in', 'out', 'in']);
  assert.deepEqual(askedOn(c, a), [], 'Alpha is not asked about twice');
});

test('no time ends the question', async () => {
  const devs = await five();
  await open(devs);
  later(60 * DAY, ...devs);
  assert.deepEqual(askedOn(devs[2], devs[0]), ['Alpha']);
});

test('at a PC of an employee the person there answers for that PC, also about a CEO\'s device; a device on hold is still kept only by its own person or a CEO', async () => {
  const devs = await five();
  const [a, b, c] = devs;
  c.numbers.put({ list: 'users', entry: { n: 77, kind: 'human', name: 'Bea', role: 'member', ref: 'per_bea', status: 'active', addedAt: c.clock.now() } });
  c.numbers.put({ list: 'devices', entry: { ...c.numbers.deviceByKey(keyOf(c))!, user: 77 } });
  assert.equal(c.numbers.self()!.user, 77);
  await open(devs);
  assert.equal(c.company.holdOf(keyOf(a))?.keep, true, 'the page has the button');
  keeps(c, keyOf(a));
  assert.deepEqual([how(c, keyOf(a)), how(c, keyOf(b)), askedOn(c, ...devs)], ['in', 'out', []]);

  const others = await five();
  const evil = await holding(others, 'dev_evil0000001');
  const [, , g] = others;
  g.numbers.put({ list: 'users', entry: { n: 77, kind: 'human', name: 'Bea', role: 'member', ref: 'per_bea', status: 'active', addedAt: g.clock.now() } });
  g.numbers.put({ list: 'devices', entry: { ...g.numbers.deviceByKey(keyOf(g))!, user: 77 } });
  assert.throws(() => g.company.keep(evil.ref), refused('forbidden'));
});

test('a device kept here is not ended by a line without a signature from before that; one from after it counts', async () => {
  const world = new World({ realNumbers: true });
  const a = await makePc(world, 'Alpha', 'http://10.0.0.1:47812', { setUp: true });
  const b = await makePc(world, 'Beta', 'http://10.0.0.2:47812');
  const g = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(b, a);
  await join(g, a);
  await level(a, b, g);
  for (const pc of [a, b, g]) pc.clock.advance(HOUR);
  const [from, to] = [a.dev, g.dev]; // no person has said anything about Beta yet
  const gone = { ...plain(to.numbers.deviceByKey(keyOf(b.dev))!), removedAt: g.s.clock.now() };
  const ends = (removedAt: number) => line(to, from, from, b.dev, removedAt);

  assert.ok(ends(gone.removedAt), 'nobody was asked: as ever');
  noteAnswer(to.db, gone.key!, { by: [], at: [], when: gone.removedAt });
  assert.equal(ends(gone.removedAt), undefined);
  assert.ok(ends(gone.removedAt + 1));
  // the lists at a link-up add devices and end none (numbers/lists.ts take), so they need no such rule
  await receiveLists(g.sync.core!, plain({ users: from.numbers.users(), devices: from.numbers.devices().map((one) => (one.key === gone.key ? gone : one)) }), from.numbers.device(from.numbers.self()!.device)!.ref!);
  assert.equal(how(to, gone.key!), 'in');
});

test('one device has few places among the noted words, all together have few, and none of them pushes an open question out', async () => {
  const devs = await five();
  const [a, , c] = devs;
  await open(devs);
  const { db, numbers } = c;
  const before = againstOf(db).length;
  const note = (by: Fresh, key: string): boolean => {
    const removal = by.saysOut(key, c.clock.now());
    return noteAgainst(db, numbers, removal, { at: c.clock.now(), words: [removal] }, true, () => []);
  };
  const one = new Fresh('dev_evil0000001');
  const added = Array.from({ length: MAX_PER_SIGNER + 3 }, (_, i) => note(one, new Fresh(`dev_${i}`).key));
  assert.equal(added.filter(Boolean).length, MAX_PER_SIGNER);
  for (let i = 0; i < MAX_AGAINST + 5; i++) note(new Fresh(`dev_evil${i}`), new Fresh(`dev_other${i}`).key);
  assert.equal(againstOf(db).length, MAX_AGAINST);
  assert.ok(before > 0 && ask(c, a), 'the first one is still there');
});

test('both words name each other\'s signer: one is on hold, the other one asked about, and what a device on hold says does not count', async () => {
  const devs = await five();
  const [a, b, c, d, e] = devs;
  await waiting(devs);
  assert.deepEqual(ask(c, d), { key: keyOf(d), by: keyOf(b), other: keyOf(d), against: keyOf(b) });
  assert.deepEqual([ask(c, b)?.waits, ask(c, b)?.by], [true, keyOf(d)]);
  const more = saysOut(b, keyOf(a));
  await says(keyOf(b), c, { removed: [more], listed: {} });
  assert.equal(await hears(c, more), false);
  assert.deepEqual([how(c, keyOf(a)), how(c, keyOf(e))], ['in', 'in']);

  keeps(c, keyOf(d));
  assert.deepEqual([a, b, d, e].map((dev) => how(c, keyOf(dev))), ['in', 'out', 'in', 'in']);
  assert.deepEqual(askedOn(c, ...devs), []);
  await tells(e, c);
  await c.company.hearHello([saysOut(b, keyOf(d))]);
  assert.deepEqual([how(c, keyOf(d)), how(c, keyOf(b)), askedOn(c, d)], ['in', 'out', []]);
});

test('what the removed PC says of its remover to one that has not heard yet, and that one passes on, holds nobody: a person is asked, no more', async () => {
  const devs = await five();
  const [, b, c, d, e] = devs;
  await hears(d, saysOut(d, keyOf(b)));
  await tells(d, c);
  later(HOUR, ...devs);
  await hears(e, saysOut(b, keyOf(d)));
  await tells(e, c);
  assert.deepEqual([how(c, keyOf(d)), how(c, keyOf(b)), askedOn(c, ...devs)], ['in', 'out', ['Beta']]);
});

test('what the one that waits says of others does not count when another device passes it on either, until a person kept it', async () => {
  const devs = await five();
  const [a, b, c, d, e] = devs;
  await waiting(devs);
  await hears(a, saysOut(b, keyOf(e)));
  await tells(a, c);
  assert.deepEqual([how(c, keyOf(e)), how(c, keyOf(b)), how(c, keyOf(d))], ['in', 'held', 'out']);
  keeps(c, keyOf(b));
  await tells(a, c);
  assert.deepEqual([how(c, keyOf(e)), how(c, keyOf(b))], ['out', 'in']);
});

test('nor does a line of its making without a signature that ends another one', async () => {
  const devs = await five();
  const [a, b, c, , e] = devs;
  assert.ok(line(c, a, b, e, c.clock.now()), 'before: as ever');
  await waiting(devs);
  assert.equal(line(c, a, b, e, c.clock.now()), undefined);
  assert.ok(line(c, a, a, e, c.clock.now()), 'one that Alpha made counts');
});

test('the one that waits is taken out by a third one: a person is still asked, and one Keep is enough', async () => {
  const devs = await five();
  const [a, b, c, d, e] = devs;
  await waiting(devs);
  await hears(c, saysOut(a, keyOf(b)));
  assert.deepEqual([how(c, keyOf(b)), how(c, keyOf(d)), askedOn(c, ...devs)], ['out', 'out', ['Beta', 'Delta']]);
  keeps(c, keyOf(b));
  assert.deepEqual([how(c, keyOf(b)), how(c, keyOf(d)), askedOn(c, ...devs)], ['in', 'out', []]);
  await tells(e, c);
  assert.deepEqual([how(c, keyOf(b)), askedOn(c, ...devs)], ['in', []], 'the same words again change nothing');
});

test('this very PC does not go by the word of one it took out itself, nor by one its person said to be false', async () => {
  const devs = await five();
  const [, b, c, , e] = devs;
  const word = saysOut(b, keyOf(c));
  await hears(e, word);
  assert.equal((await tells(e, c)).removed, 1, 'nothing speaks against it: it is believed');
  noteAnswer(c.db, keyOf(c), { by: [keyOf(b)], at: [word.at], when: c.clock.now() });
  assert.equal(how(c, keyOf(b)), 'in');
  assert.equal((await tells(e, c)).removed, 0, 'answered, also where Beta is in the list again');

  const others = await five();
  const [, beta, gamma, , epsilon] = others;
  await hears(epsilon, saysOut(beta, keyOf(gamma)));
  later(HOUR, ...others);
  gamma.company.remove(keyOf(beta));
  assert.equal((await tells(epsilon, gamma)).removed, 0, 'its own word speaks against it');
});

/** Beta let two devices in after Alpha had taken it out. Gamma has heard from the first one that Alpha is out, and then from Delta what Alpha had said. */
async function helped(devs: [Dev, Dev, Dev, Dev, Dev]): Promise<[Fresh, Fresh]> {
  const [a, b, c, d, e] = devs;
  const word = saysOut(a, keyOf(b));
  for (const on of [a, d]) await hears(on, word);
  later(HOUR, ...devs);
  const [evil, silent] = [new Fresh('dev_evil0000001'), new Fresh('dev_evil0000002')];
  for (const one of [evil, silent]) passesRow(c, one, b);
  later(HOUR, ...devs);
  await says(evil.key, c, { removed: [evil.saysOut(keyOf(a), c.clock.now())], listed: {} });
  later(HOUR, ...devs);
  await tells(d, c);
  assert.deepEqual([a, b, d, e].map((dev) => how(c, keyOf(dev))), ['out', 'held', 'in', 'in']);
  assert.deepEqual([how(c, evil.key), how(c, silent.key)], ['held', 'in']);
  assert.deepEqual(askedOn(c, ...devs), ['Alpha', 'Beta'], 'nobody is asked about the one that waits along');
  return [evil, silent];
}

for (const answer of ['Keep', 'Remove'] as const) test(`who came in with the one that waits and signed the other word for it waits along, until ${answer} on the one it took out`, async () => {
  const devs = await five();
  const [a, b, c, d] = devs;
  const [evil] = await helped(devs);
  assert.deepEqual(c.company.holdOf(evil.key), { of: 'Beta', waits: [], keep: true });
  await says(evil.key, c, { removed: [evil.saysOut(keyOf(d), c.clock.now())], listed: {} });
  assert.equal(how(c, keyOf(d)), 'in', 'it takes nobody out meanwhile');
  if (answer === 'Keep') keeps(c, keyOf(a)); else c.company.remove(keyOf(a));
  assert.deepEqual([how(c, keyOf(a)), how(c, keyOf(b)), how(c, evil.key)], answer === 'Keep' ? ['in', 'out', 'held'] : ['out', 'in', 'in']);
  assert.deepEqual(askedOn(c, ...devs), []);
});

test('Keep on the one that waits along: its word is its own from then on, so what the one it took out had said before counts, and the person is still asked about that', async () => {
  const devs = await five();
  const [a, b, c] = devs;
  const [evil] = await helped(devs);
  const now = () => [how(c, evil.key), how(c, keyOf(b)), how(c, keyOf(a)), askedOn(c, ...devs)];
  keeps(c, evil.key);
  assert.deepEqual(now(), ['in', 'out', 'out', ['Beta']]);
  keeps(c, keyOf(b));
  assert.deepEqual(now(), ['in', 'in', 'out', []]);
});

test('another device the one that waits let in, which has signed nothing yet, goes on until the answer; whom it takes out meanwhile is asked about then', async () => {
  const devs = await five();
  const [a, b, c, d] = devs;
  const [, silent] = await helped(devs);
  await says(silent.key, c, { removed: [silent.saysOut(keyOf(d), c.clock.now())], listed: {} });
  assert.equal(how(c, keyOf(d)), 'out');
  later(HOUR, ...devs);
  keeps(c, keyOf(a));
  assert.deepEqual([how(c, keyOf(a)), how(c, keyOf(b)), how(c, silent.key)], ['in', 'out', 'held']);
  assert.deepEqual(askedOn(c, ...devs), ['Delta']);
  keeps(c, keyOf(d));
  assert.deepEqual([how(c, keyOf(d)), how(c, silent.key), askedOn(c, ...devs)], ['in', 'held', []]);
});

test('a word that is in question holds nobody else, however far back it is dated', async () => {
  const devs = await five();
  const [a, b, c, d, e] = devs;
  for (const dev of [a, e]) knowsBy(c, keyOf(dev), keyOf(b));
  await waiting(devs, longAgo(d, b));
  assert.deepEqual([how(c, keyOf(a)), how(c, keyOf(e))], ['in', 'in']);
});

test('Remove is an answer too: the device stays out, and the one it had spoken against is free, also when that word comes again', async () => {
  const devs = await five();
  const [, b, c, d, e] = devs;
  await waiting(devs);
  c.company.remove(keyOf(d));
  assert.deepEqual([how(c, keyOf(d)), how(c, keyOf(b)), askedOn(c, ...devs)], ['out', 'in', []]);
  await tells(e, c);
  assert.deepEqual([how(c, keyOf(d)), how(c, keyOf(b)), askedOn(c, ...devs)], ['out', 'in', []]);
});

test('Keep on the one that waits lets it go, and the other one stays out', async () => {
  const devs = await five();
  const [, b, c, d, e] = devs;
  await waiting(devs);
  keeps(c, keyOf(b));
  assert.deepEqual([how(c, keyOf(b)), how(c, keyOf(d)), askedOn(c, ...devs)], ['in', 'out', []]);
  await tells(e, c);
  assert.deepEqual([how(c, keyOf(b)), askedOn(c, ...devs)], ['in', []]);
});

test('the device that passed the word on lists the other one again: that one waits no more, and the person is still asked about the one that is out', async () => {
  const devs = await five();
  const [, b, c, d, e] = devs;
  await waiting(devs);
  const { removed: _removed, vouched: _vouched, words: _words, against: _against, earlier: _earlier, ...rest } = messageOf(e);
  await says(keyOf(e), c, { ...rest, listed: { ...(rest.listed as Record<string, unknown>), [keyOf(b)]: 0 } });
  assert.deepEqual([how(c, keyOf(b)), how(c, keyOf(d)), askedOn(c, ...devs)], ['in', 'out', ['Delta']]);
});

test('each device comes back by its own Keep alone', async () => {
  const devs = await five();
  const [a, b, c, d] = devs;
  await hears(d, saysOut(d, keyOf(b)));
  for (const dev of [a, d]) await hears(c, saysOut(b, keyOf(dev)));
  later(HOUR, ...devs);
  await tells(d, c);
  assert.deepEqual(askedOn(c, ...devs), ['Alpha', 'Delta']);
  keeps(c, keyOf(a));
  assert.deepEqual([how(c, keyOf(a)), how(c, keyOf(d)), askedOn(c, ...devs)], ['in', 'out', ['Delta']]);
  keeps(c, keyOf(d));
  assert.deepEqual([how(c, keyOf(a)), how(c, keyOf(d)), how(c, keyOf(b)), askedOn(c, ...devs)], ['in', 'in', 'out', []]);
});

for (const answer of ['Keep', 'Remove'] as const) test(`two working PCs take each other out: a third one asks once, and ${answer} settles it`, async () => {
  const devs = await five();
  const [a, , c, d] = devs;
  await hears(a, saysOut(a, keyOf(d)));
  await hears(d, saysOut(d, keyOf(a)));
  await tells(a, c);
  await tells(d, c);
  assert.deepEqual(askedOn(c, ...devs), ['Delta']);
  assert.deepEqual(ask(c, d), { key: keyOf(d), by: keyOf(a), other: keyOf(d), against: keyOf(a) });
  if (answer === 'Keep') keeps(c, keyOf(d)); else c.company.remove(keyOf(d));
  assert.deepEqual([how(c, keyOf(a)), how(c, keyOf(d))], answer === 'Keep' ? ['out', 'in'] : ['in', 'out']);
  await tells(a, c);
  await tells(d, c);
  assert.deepEqual([how(c, keyOf(a)), how(c, keyOf(d)), askedOn(c, ...devs)], [...(answer === 'Keep' ? ['out', 'in'] : ['in', 'out']), []]);
});

test('a hello shows at most three removals of PCs, its own first, each as it was signed first', async () => {
  const devs = await companyOf('Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta');
  const [a, b, c, d, e, z] = devs as [Dev, Dev, Dev, Dev, Dev, Dev];
  assert.deepEqual(d.company.state.hello(), []);
  await hears(d, saysOut(d, keyOf(z)));
  for (const dev of [b, c, e]) { later(1000, ...devs); await hears(a, saysOut(a, keyOf(dev))); }
  await tells(a, d);
  const shown = d.company.state.hello();
  assert.deepEqual(shown.map(({ by }) => by), [keyOf(d), keyOf(a), keyOf(a)]);
  assert.equal(shown[0]!.key, keyOf(z));
  setRemovedHere(d.db, saysOut(a, keyOf(d)), d.clock.now());
  assert.deepEqual(d.company.state.hello(), [], 'one that is out itself shows none');
});

/** The PC runs this version, and stops its agents. */
function runs(pc: Pc): void {
  pc.dev.mesh.updateSelf({ caps: { version: READS_REFUSAL } });
  Object.assign(pc.s.dispatcher, { haltAll: () => ({ runIds: [], settled: Promise.resolve() }) });
}
async function remove(by: Pc, pc: Pc): Promise<void> {
  by.clock.advance(1000);
  by.dev.company.remove(keyOf(pc.dev));
  await settle(30);
}
async function dials(pc: Pc, to: Pc): Promise<boolean> {
  await pc.dev.mesh.connect(to.dev.identity.deviceId).catch(() => undefined);
  await settle(20);
  return pc.dev.mesh.online(to.dev.identity.deviceId);
}

test('a PC taken out by one that was removed itself hears that from the hello of a PC it does not let in, and Keep there brings it back', async () => {
  const world = new World({ realNumbers: true });
  const a = await makePc(world, 'Alpha', 'http://10.0.0.1:47812', { setUp: true });
  const b = await makePc(world, 'Beta', 'http://10.0.0.2:47812');
  const g = await makePc(world, 'Gamma', 'http://10.0.0.3:47812');
  await join(b, a);
  await join(g, a);
  await level(a, b, g);
  for (const pc of [a, b, g]) runs(pc);
  if (!b.dev.mesh.online(g.dev.identity.deviceId)) assert.ok(await dials(b, g));
  await apart(a, g);
  await apart(a, b);
  await remove(a, b);
  await remove(b, g);
  assert.equal(removedHere(g.dev.db)?.by, keyOf(b.dev), 'Gamma has not heard about Beta, and believes it');
  assert.equal(g.dev.company.asks().size, 0);
  await g.dev.company.hearHello([new Fresh('dev_evil0000001').saysOut(keyOf(b.dev), g.s.clock.now())]);
  assert.equal(g.dev.company.asks().size, 0, 'the word of a device it does not know is no reason to ask');

  assert.equal(await dials(a, g), false, 'a PC that is out lets nobody in');
  assert.deepEqual(ask(g.dev, g.dev), { key: keyOf(g.dev), by: keyOf(b.dev), other: keyOf(a.dev), against: keyOf(b.dev) });
  assert.ok(toolRefusal(g.dev.db), 'the question alone changes nothing');
  g.dev.company.keep(g.dev.identity.deviceId);
  await settle(30);
  assert.equal(removedHere(g.dev.db), undefined);
  assert.equal(toolRefusal(g.dev.db), undefined, 'agents work here again');
  assert.deepEqual([how(g.dev, keyOf(a.dev)), how(g.dev, keyOf(b.dev)), g.dev.company.asks().size], ['in', 'out', 0]);
  assert.ok(await dials(g, a), 'and it links with the others');
  assert.equal(how(a.dev, keyOf(g.dev)), 'in');
  assert.ok(answersOf(g.dev.db)[keyOf(g.dev)], 'the same word does not take it out again');
});
