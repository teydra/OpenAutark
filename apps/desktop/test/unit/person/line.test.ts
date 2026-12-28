// What one device may make another one believe beside the signed list: names, which agent did something, who has heard what.
// None of it decides anything, but a wrong "has heard it" would leave a removed device trusted without anybody seeing it.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { digestOf, entryId, Line, MAX_WAITING, type LineDeps } from '../../../src/runtime/person/line.ts';
import { Notes } from '../../../src/runtime/person/notes.ts';
import type { SecureChannel } from '../../../src/runtime/devices/channel.ts';
import { fromB64url } from '../../../src/runtime/devices/keys.ts';
import { noticeFor } from '../../../src/shared/person/index.ts';
import { comesIn, home, press } from './homes.ts';

type Given = ReturnType<LineDeps['speaker']['give']>;

/** Office began and let the other two in; the tablet is the device that listens here. */
async function three(t: TestContext) {
  const [office, laptop, tablet] = [await home(t, 'Office', undefined), await home(t, 'Laptop', undefined), await home(t, 'Tablet', undefined)];
  await office.service.start();
  await comesIn(laptop, office);
  await comesIn(tablet, office);
  const { store } = tablet.pc;
  const notes = new Notes(store.notes);
  /** A line of the tablet to that device, without a network: what it hears, and what it sends. */
  const from = (key: string, { given = { list: store.look().list ?? [] } as Given, refused = 0, turn = (work: () => void) => work() } = {}) => {
    const sent: { t: string }[] = [];
    let hear: (message: unknown) => void = () => undefined;
    let closed = false;
    const channel = { peerPub: fromB64url(key), onMessage: (next: typeof hear) => { hear = next; }, onClose: () => undefined, send: (message: { t: string }) => { sent.push(message); }, close: () => { closed = true; } } as unknown as SecureChannel;
    const line = new Line(channel, {
      store, notes, clock: { now: () => 1_000 } as LineDeps['clock'], card: () => ({ name: 'Tablet', kind: 'pc' }), changed: () => undefined, noted: () => undefined,
      speaker: { give: () => given, take: () => ({ news: 0, refused, useless: 0 }), hear: () => undefined, trusts: () => true } as unknown as LineDeps['speaker'],
    }, { may: () => true, spend: () => true }, turn);
    return { line, says: (message: object) => hear(message), sent, closed: () => closed };
  };
  return { office: office.pc.me, laptop: laptop.pc.me, tablet, me: tablet.pc.me, notes, from, list: () => store.look().list ?? [] };
}

test('a device names itself; what another one calls it never replaces that, and nobody names me or a stranger', async (t) => {
  const { office, laptop, me, notes, from, list } = await three(t);
  const stranger = 'A'.repeat(43);
  const say = (by: string, card: object, cards: object) => from(by).says({ t: 'list', v: 1, list: list(), card, cards, agents: {} });
  say(laptop, { name: 'Laptop', kind: 'pc' }, { [office]: { name: 'His office', kind: 'pc' }, [me]: { name: 'Mine now', kind: 'pc' }, [stranger]: { name: 'Bank', kind: 'pc' }, [laptop]: { name: 'Twice', kind: 'pc' } });
  const names = () => Object.fromEntries(Object.entries(notes.read().cards).map(([key, { name }]) => [key, name]));
  assert.deepEqual(names(), { [laptop]: 'Laptop', [office]: 'His office' });
  say(office, { name: 'Studio', kind: 'pc' }, { [laptop]: { name: 'Stolen', kind: 'phone' } });
  say(laptop, { name: 'Laptop', kind: 'pc' }, { [office]: { name: 'His office', kind: 'pc' } });
  assert.deepEqual(names(), { [laptop]: 'Laptop', [office]: 'Studio' });
});

test('which agent did it: the device that signed it says so, and nobody puts an agent beside what I signed', async (t) => {
  const { office, laptop, tablet, notes, from, list } = await three(t);
  const byOffice = entryId(list().find((entry) => entry.t === 'add')!);
  const say = (by: string, agents: object) => from(by).says({ t: 'list', v: 1, list: list(), card: {}, cards: {}, agents });
  say(laptop, { [byOffice]: 'Rob', ['x'.repeat(43)]: 'Nobody' });
  assert.deepEqual({ ...notes.read().agents }, { [byOffice]: 'Rob' });
  say(office, { [byOffice]: 'Ida' });
  say(laptop, { [byOffice]: 'Rob' });
  assert.deepEqual({ ...notes.read().agents }, { [byOffice]: 'Ida' });
  await tablet.service.remove({ key: laptop, asked: [], mine: [] }, press());
  const mine = entryId(list().find((entry) => entry.t === 'remove')!);
  say(office, { [mine]: 'Mallory' });
  assert.deepEqual({ ...notes.read().agents }, { [byOffice]: 'Ida' });
});

test('a device has heard a removal when it holds it, not when it says anything else', async (t) => {
  const { office, laptop, tablet, notes, from, list } = await three(t);
  const before = list();
  await tablet.service.remove({ key: laptop, asked: [], mine: [] }, press());
  const removal = entryId(list().find((entry) => entry.t === 'remove')!);
  const knows = () => notes.read().knows[removal];
  const lists = (given: unknown, options = {}) => from(office, options).says({ t: 'list', v: 1, list: given, card: {}, cards: {}, agents: {} });
  assert.deepEqual(knows(), []);
  lists(before);
  from(office).says({ t: 'have', v: 1, h: digestOf(before) });
  from(office).says({ t: 'have', v: 1, h: '' });
  from(office).says({ t: 'have', v: 1 });
  from(office).says({ t: 'heard', v: 1 });
  lists(list(), { refused: 1 }); // it sent something this device does not take: what it holds itself is not sure
  assert.deepEqual(knows(), []);
  from(office).says({ t: 'have', v: 1, h: digestOf(list()) });
  assert.deepEqual(knows(), [office]);
});

test('"heard" counts from a device that is out, and one that is in cannot make this one forget to tell it', async (t) => {
  const { office, laptop, notes, from } = await three(t);
  const inside = from(office);
  inside.says({ t: 'heard', v: 1 });
  assert.deepEqual([notes.read().told[office], inside.closed()], [undefined, false]);
  from(office, { given: undefined }).says({ t: 'heard', v: 1 });
  assert.equal(notes.read().told[office], undefined);
  const outside = from(laptop, { given: { notice: {} } as Given });
  outside.says({ t: 'heard', v: 1 });
  assert.deepEqual([notes.read().told[laptop], outside.closed()], [1_000, true]);
});

for (const queued of [false, true]) test(`out by a removal it heard elsewhere, this line answers that same removal once and nothing else${queued ? ', also when it waited for its turn' : ''}`, async (t) => {
  const { office, laptop, tablet, list } = await three(t);
  await tablet.service.remove({ key: laptop, asked: [], mine: [] }, press());
  const notice = JSON.parse(JSON.stringify(noticeFor(list(), laptop))) as { chain: unknown; removal: object };
  const { removal } = noticeFor(list(), laptop)!;
  const [sent, turns]: [object[], (() => void)[]] = [[], []];
  let [paid, closed] = [0, false];
  let hear: (message: unknown) => void = () => undefined;
  const channel = { peerPub: fromB64url(office), onMessage: (next: typeof hear) => { hear = next; }, onClose: () => undefined, send: (message: object) => { sent.push(message); }, close: () => { closed = true; } } as unknown as SecureChannel;
  const nobody = new Proxy({}, { get: (_, name) => { throw new Error(`nothing asks for ${String(name)}`); } });
  const line = new Line(channel, { store: nobody, speaker: nobody, notes: nobody, further: undefined } as unknown as LineDeps, { may: () => { throw new Error('no signature is checked'); }, spend: () => { paid++; return true; } }, (work) => { turns.push(work); });
  if (!queued) { line.removed(removal); line.tell(); assert.equal(line.say({ t: 'more' }), false); }
  const said = (given: unknown) => ({ t: 'notice', v: 1, notice: given });
  const others = [null, { ...said(notice), t: 'list' }, said(false), said({ removal: { ...notice.removal, sig: 'A'.repeat(86) } }), said({ removal: { ...notice.removal, extra: true } })];
  for (const message of others) hear(message);
  assert.deepEqual(sent, []);
  hear(said(notice));
  if (queued) { assert.deepEqual(sent, [], 'still waiting'); line.removed(removal); }
  hear(said(notice));
  line.tell();
  for (const turn of turns) turn();
  assert.deepEqual([sent, line.last, closed], [[{ t: 'heard', v: 1 }], true, false], 'one answer in all, and the other side closes the line');
  assert.equal(paid, others.length + 2, 'each message is paid for once');
});

test('a list is answered once, and words this version does not know are left alone', async (t) => {
  const { laptop, from, list } = await three(t);
  const known = from(laptop, { given: { list: list() } as Given });
  known.says({ t: 'list', v: 1, list: 'no list', card: { name: 'x', kind: 'pc' } });
  assert.deepEqual(known.sent.map(({ t: kind }) => kind), ['have']);
  for (const odd of [undefined, null, 'list', 7, [], {}, { t: 'pair' }, { t: 'sign', data: 'x' }]) known.says(odd as object);
  assert.equal(known.sent.length, 1);
});

test('a second notice, already waiting when the turns end or still on its way: the same removal is answered once', async (t) => {
  const { laptop, office, tablet, from, list } = await three(t);
  await tablet.service.remove({ key: laptop, asked: [], mine: [] }, press());
  const removal = list().find((entry) => entry.t === 'remove')!;
  const notice = { t: 'notice', v: 1, notice: { removal } };
  for (const queued of [true, false]) {
    const other = from(office, { turn: () => undefined });
    if (!queued) other.line.removed(removal);
    other.says({ t: 'list', v: 1, list: list() });
    other.says({ t: 'notice', v: 1, notice: { removal: { ...removal, sig: '' } } });
    assert.deepEqual(other.sent, []);
    other.says(notice);
    if (queued) other.line.removed(removal);
    assert.deepEqual(other.sent, [{ t: 'heard', v: 1 }]);
    other.says(notice);
    assert.equal(other.sent.length, 1);
  }
});

test('what waits for its turn has an end: with one more the line closes, and nothing of what waited is heard', async (t) => {
  const { laptop, notes, from, list } = await three(t);
  const turns: (() => void)[] = [];
  const turn = (work: () => void) => { turns.push(work); };
  const said = { t: 'list', v: 1, list: list(), card: { name: 'Flood', kind: 'pc' }, cards: {}, agents: {} };
  const flood = from(laptop, { turn });
  for (let i = 0; i < MAX_WAITING; i++) flood.says(said);
  assert.equal(flood.closed(), false);
  flood.says({ t: 'later version' });
  assert.equal(flood.closed(), true, 'words this version does not know wait as well');
  for (const work of turns.splice(0)) work();
  assert.deepEqual([flood.sent, notes.read().cards[laptop]], [[], undefined]);

  // As many as may wait are all heard, one after the other in their order, and then there is room for as many again.
  const honest = from(laptop, { turn });
  for (let round = 1; round <= 2; round++) {
    for (let i = 1; i <= MAX_WAITING; i++) honest.says({ ...said, card: { name: `Laptop ${round}.${i}`, kind: 'pc' } });
    for (let i = 1; i <= MAX_WAITING; i++) { turns.shift()!(); assert.equal(notes.read().cards[laptop]?.name, `Laptop ${round}.${i}`); }
  }
  assert.deepEqual([honest.closed(), honest.sent.length, turns.length], [false, 2 * MAX_WAITING, 0]);
});
