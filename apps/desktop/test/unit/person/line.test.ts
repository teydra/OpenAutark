// What one device may make another one believe beside the signed list: names, which agent did something, who has heard what.
// None of it decides anything, but a wrong "has heard it" would leave a removed device trusted without anybody seeing it.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { digestOf, entryId, Line, type LineDeps } from '../../../src/runtime/person/line.ts';
import { Notes } from '../../../src/runtime/person/notes.ts';
import type { SecureChannel } from '../../../src/runtime/devices/channel.ts';
import { fromB64url } from '../../../src/runtime/devices/keys.ts';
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
  const from = (key: string, { given = { list: store.look().list ?? [] } as Given, refused = 0 } = {}) => {
    const sent: { t: string }[] = [];
    let hear: (message: unknown) => void = () => undefined;
    let closed = false;
    const channel = { peerPub: fromB64url(key), onMessage: (next: typeof hear) => { hear = next; }, onClose: () => undefined, send: (message: { t: string }) => { sent.push(message); }, close: () => { closed = true; } } as unknown as SecureChannel;
    new Line(channel, {
      store, notes, clock: { now: () => 1_000 } as LineDeps['clock'], card: () => ({ name: 'Tablet', kind: 'pc' }), changed: () => undefined, noted: () => undefined,
      speaker: { give: () => given, take: () => ({ news: 0, refused, useless: 0 }), hear: () => undefined } as unknown as LineDeps['speaker'],
    }, { may: () => true, spend: () => true }, (work) => work());
    return { says: (message: object) => hear(message), sent, closed: () => closed };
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

test('a list is answered once, and words this version does not know are left alone', async (t) => {
  const { laptop, from, list } = await three(t);
  const known = from(laptop, { given: { list: list() } as Given });
  known.says({ t: 'list', v: 1, list: 'no list', card: { name: 'x', kind: 'pc' } });
  assert.deepEqual(known.sent.map(({ t: kind }) => kind), ['have']);
  for (const odd of [undefined, null, 'list', 7, [], {}, { t: 'pair' }, { t: 'sign', data: 'x' }]) known.says(odd as object);
  assert.equal(known.sent.length, 1);
});
