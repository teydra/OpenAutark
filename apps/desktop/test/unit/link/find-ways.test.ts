// Two devices find each other over relays that have their bad days (29.12.2026): lines, choice of relays, clock, what is dropped.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { relayOrder, sealKey, sealMessage, topic, hourOf } from '../../../src/shared/link/find/roots.ts';
import { writeMessage, type Message } from '../../../src/shared/link/find/messages.ts';
import { writeEvent } from '../../../src/shared/link/find/event.ts';
import { Finder } from '../../../src/shared/link/find/finder.ts';
import { Knock } from '../../../src/shared/link/find/knock.ts';
import { ALL, bytes, hello, MINUTE, Net, number, pair, SECOND } from './find-net.ts';

const good = (list: { host: string; state: string }[]): string[] => list.filter((one) => one.state === 'good').map((one) => one.host);

test('a hello arrives once, although it goes to five relays and comes in twice from each', async () => {
  const net = new Net();
  for (const relay of net.relays) relay.times = 2;
  const { a, b } = pair(net.finder('a'), net.finder('b'));
  const sent = a.way.send(hello());
  await net.time.advance(2 * SECOND);
  assert.equal(await sent, true);
  assert.equal(b.heard.length, 1);
  assert.equal(b.heard[0]!.f, a.f);
  assert.equal(net.relays.reduce((sum, one) => sum + one.sent.length, 0), 5);
  net.stop();
});

test('stands at 3, sends to 5: they meet although the first two of the inbox are out of reach for the sender', async () => {
  const net = new Net();
  const listens = net.finder('b');
  const cut = new Set<string>();
  const sends = net.finder('a', { cut });
  const { a, b } = pair(sends, listens);
  const order = await relayOrder(b.place, net.hosts);
  cut.add(order[0]!).add(order[1]!);
  await net.time.advance(3 * SECOND);
  assert.deepEqual(good(listens.state().listens[0]!), order.slice(0, 3));
  void a.way.send(hello());
  await net.time.advance(5 * SECOND);
  assert.equal(b.heard.length, 1);
  assert.deepEqual(good(sends.state().sends[0]!), order.slice(2, 7));
  net.stop();
});

test('a relay that falls is replaced by the next one, and taken again when it is back', async () => {
  const net = new Net();
  const finder = net.finder('b');
  const { b } = pair(net.finder('a'), finder);
  const order = await relayOrder(b.place, net.hosts);
  await net.time.advance(3 * SECOND);
  net.relay(order[0]!).fall();
  await net.time.advance(3 * SECOND);
  assert.deepEqual(good(finder.state().listens[0]!), order.slice(1, 4));
  net.relay(order[0]!).down = false;
  await net.time.advance(5 * MINUTE);
  assert.deepEqual(good(finder.state().listens[0]!), order.slice(0, 3));
  assert.deepEqual(net.relay(order[3]!).listeners().filter((one) => one === 'b'), []);
  net.stop();
});

test('a line that is dead without closing is noticed by its ping', async () => {
  const net = new Net();
  const finder = net.finder('b');
  const { b } = pair(net.finder('a'), finder);
  const order = await relayOrder(b.place, net.hosts);
  await net.time.advance(3 * SECOND);
  net.relay(order[1]!).dead = true;
  await net.time.advance(80 * SECOND);
  assert.deepEqual(good(finder.state().listens[0]!), [order[0], order[2], order[3]]);
  net.stop();
});

for (const why of ['blocked: no', 'error: database is full', '']) test(`a relay that refuses with "${why}" is left out for a while, and what it refused goes elsewhere`, async () => {
  const net = new Net();
  const { a, b } = pair(net.finder('a'), net.finder('b'));
  const order = await relayOrder(b.place, net.hosts);
  for (const host of order.slice(0, 3)) net.relay(host).refuses = why;
  // The listener stands at the three that refuse; it must also hear over one that does not.
  net.relay(order[0]!).fall();
  await net.time.advance(3 * SECOND);
  void a.way.send(hello());
  await net.time.advance(5 * SECOND);
  assert.equal(b.heard.length, 1);
  void a.way.send(hello());
  await net.time.advance(5 * SECOND);
  assert.equal(net.relay(order[1]!).sent.length, 1);
  net.stop();
});

test('one event a second to a relay, an offer before waiting pieces, and a full queue loses its last ones only', async () => {
  const net = new Net(5);
  const { a, b } = pair(net.finder('a'), net.finder('b'));
  await net.time.advance(3 * SECOND);
  const piece = (k: number) => ({ t: 'say', doc: number(), k: 0, of: 1, b: Buffer.from([k]).toString('base64url') }) as const;
  for (let k = 0; k < 90; k++) void a.way.send(piece(k));
  void a.way.send(hello());
  await net.time.advance(100 * SECOND);
  for (const relay of net.relays) {
    const times = relay.sent.map((one) => one.at);
    for (let i = 1; i < times.length; i++) assert.ok(times[i]! - times[i - 1]! >= SECOND, 'faster than one a second');
    assert.ok(times.length > 50 && times.length <= 66, `${times.length} events`);
  }
  assert.ok(b.heard.findIndex((one) => one.t === 'hello') <= 1);
  net.stop();
});

test('a relay that asks for a pause gets one, and the event afterwards', async () => {
  const net = new Net(3);
  const { a } = pair(net.finder('a'), net.finder('b'));
  await net.time.advance(3 * SECOND);
  for (const relay of net.relays) relay.refuses = 'rate-limited: slow down';
  void a.way.send(hello());
  void a.way.send({ t: 'got', doc: number() });
  await net.time.advance(SECOND);
  for (const relay of net.relays) relay.refuses = undefined;
  await net.time.advance(8 * SECOND);
  for (const relay of net.relays) assert.equal(relay.sent.length, 1);
  net.stop();
});

test('a flood on one relay does not hide the knock that comes over another', async () => {
  const net = new Net();
  const { a, b, root } = pair(net.finder('a'), net.finder('b'));
  const order = await relayOrder(b.place, net.hosts);
  await net.time.advance(3 * SECOND);
  const seconds = Math.floor(net.time.at / SECOND);
  const name = await topic(root, hourOf(seconds));
  const rubbish = JSON.parse((await writeEvent(name, Buffer.alloc(540).toString('base64'), seconds)).frame)[1] as unknown;
  for (let i = 0; i < 3000; i++) net.relay(order[0]!).pass(name, rubbish, 'b');
  // The time stands still for these: they all come in at the same moment.
  await net.time.advance(SECOND);
  void a.way.send(hello());
  await net.time.advance(2 * SECOND);
  assert.equal(b.heard.length, 1);
  net.stop();
});

test('dropped: an event kept back for three minutes, an own one, another version answered once a minute with old', async () => {
  const net = new Net();
  const { a, b, root } = pair(net.finder('a'), net.finder('b'), {}, { answersOld: true });
  const order = await relayOrder(b.place, net.hosts);
  await net.time.advance(3 * SECOND);
  const key = await sealKey(root);
  const pass = async (away: number, change: (json: string) => string = (json) => json): Promise<void> => {
    const seconds = Math.floor(net.time.at / SECOND);
    const json = writeMessage({ v: 1, m: number(), f: a.f, ts: seconds - away, ...hello() } as Message);
    const content = await sealMessage(key, new TextEncoder().encode(change(new TextDecoder().decode(json))), bytes(12));
    const name = await topic(root, hourOf(seconds));
    net.relay(order[0]!).pass(name, JSON.parse((await writeEvent(name, content, seconds)).frame)[1], 'b');
    await net.time.advance(2 * SECOND);
  };
  await pass(180);
  await pass(0, (json) => json.replace(a.f, b.f));
  assert.equal(b.heard.length, 0);
  await pass(0, (json) => json.replace('"v":1', '"v":2'));
  await pass(0, (json) => json.replace('"v":1', '"v":2'));
  assert.equal(b.heard.length, 0);
  assert.deepEqual(a.heard.map((one) => one.t), ['old']);
  await pass(60);
  assert.equal(b.heard.length, 1);
  net.stop();
});

test('a clock one hour wrong is noticed and corrected, on either side', async () => {
  for (const behind of [60 * MINUTE, -60 * MINUTE]) {
    const net = new Net();
    const wrong = net.finder('a', { behind });
    const { a, b } = pair(wrong, net.finder('b'));
    void a.way.send(hello());
    void b.way.send(hello());
    await net.time.advance(5 * SECOND);
    assert.deepEqual([a.heard.length, b.heard.length], [1, 1]);
    assert.ok(Math.abs(wrong.seconds() - net.time.at / SECOND) <= 1);
    net.stop();
  }
});

test('a time that becomes known only after the first knocks makes the device knock again at once', async () => {
  const net = new Net();
  const from = net.time.at;
  const world = net.world('a', { behind: 60 * MINUTE });
  const late = new Finder({ ...world, date: async (host) => (net.time.at - from < 45 * SECOND ? undefined : world.date!(host)) }, net.hosts);
  net.finders.push(late);
  const { a, b } = pair(late, net.finder('b'));
  const knock = new Knock(a.way, () => void a.way.send(hello()));
  knock.start();
  await net.time.advance(45 * SECOND);
  assert.equal(b.heard.length, 0);
  await net.time.advance(20 * SECOND);
  assert.ok(b.heard.length > 0);
  knock.stop();
  net.stop();
});
test('topics go with the hours, and the device is still heard after a night of sleep', async () => {
  const net = new Net(6);
  const { a, b } = pair(net.finder('a'), net.finder('b'));
  await net.time.advance(80 * MINUTE);
  void a.way.send(hello());
  await net.time.advance(3 * SECOND);
  assert.equal(b.heard.length, 1);
  net.time.sleep(9 * 60 * MINUTE);
  await net.time.advance(20 * SECOND);
  void a.way.send(hello());
  await net.time.advance(5 * SECOND);
  assert.equal(b.heard.length, 2);
  net.stop();
});

test('without a network it waits, and knocks once the lines stand again', async () => {
  const net = new Net();
  const finder = net.finder('a');
  const { a, b } = pair(finder, net.finder('b'));
  for (const relay of net.relays) relay.fall();
  let ups = 0;
  a.way.onUp(() => { ups++; });
  const lost = a.way.send(hello());
  await net.time.advance(30 * SECOND);
  assert.equal(await lost, false);
  assert.equal(a.way.stands(), false);
  for (const relay of net.relays) relay.down = false;
  await net.time.advance(2 * MINUTE);
  assert.equal(ups, 1);
  void a.way.send(hello());
  await net.time.advance(5 * SECOND);
  assert.equal(b.heard.length, 1);
  net.stop();
});

test('two hundred pairs share the three lines of one inbox', async () => {
  const net = new Net();
  const finder = net.finder('b');
  const mine = bytes(32);
  const root = bytes(32);
  let heard = 0;
  for (let i = 0; i < 200; i++) finder.way({ root: i === 150 ? root : bytes(32), mine, theirs: bytes(32), takes: ALL, read: () => { heard++; } });
  await net.time.advance(3 * SECOND);
  assert.equal(finder.state().open.length, 3);
  const knocks = net.finder('a').way({ root, theirs: mine, takes: ALL, read: () => {} });
  void knocks.send(hello());
  await net.time.advance(3 * SECOND);
  assert.equal(heard, 1);
  net.stop();
});

test('a closed way hears nothing more, and with the last one the lines go', async () => {
  const net = new Net();
  const finder = net.finder('b');
  const { a, b } = pair(net.finder('a'), finder);
  await net.time.advance(3 * SECOND);
  b.way.close();
  assert.equal(await b.way.send(hello()), false);
  void a.way.send(hello());
  await net.time.advance(10 * SECOND);
  assert.equal(b.heard.length, 0);
  assert.deepEqual(finder.state().open, []);
  net.stop();
});

test('ways that are opened and closed at once, or closed later, leave no line behind', async () => {
  const net = new Net();
  const finder = net.finder('b');
  const open = () => finder.way({ root: bytes(32), mine: bytes(32), takes: ALL, read: () => {} });
  open().close();
  const later = open();
  await net.time.advance(3 * SECOND);
  assert.equal(finder.state().open.length, 3);
  open();
  later.close();
  await net.time.advance(3 * SECOND);
  assert.equal(finder.state().listens.length, 1);
  assert.equal(finder.state().open.length, 3);
  net.stop();
});

test('one root has one way at a time, and after its end another', () => {
  const finder = new Net().finder('b');
  const root = bytes(32);
  const open = () => finder.way({ root, mine: bytes(32), takes: ALL, read: () => {} });
  const way = open();
  assert.throws(open, /open/);
  way.close();
  open();
  finder.stop();
});

test('the clock of a device is set back by three hours while it runs: heard and sending again within seconds', async () => {
  const net = new Net();
  const spec = { behind: -180 * MINUTE };
  const { a, b } = pair(net.finder('a', spec), net.finder('b'));
  void a.way.send(hello());
  await net.time.advance(20 * SECOND);
  assert.equal(b.heard.length, 1);
  spec.behind = 0;
  await net.time.advance(15 * SECOND);
  void a.way.send(hello());
  void b.way.send(hello());
  await net.time.advance(5 * SECOND);
  assert.deepEqual([a.heard.length, b.heard.length], [1, 2]);
  net.stop();
});

test('after a night of sleep no relay is asked for a topic of last evening', async () => {
  const net = new Net(6);
  const { b, root } = pair(net.finder('a'), net.finder('b'));
  await net.time.advance(10 * SECOND);
  net.time.sleep(9 * 60 * MINUTE);
  const woke = net.time.at;
  await net.time.advance(30 * SECOND);
  const now = await topic(root, hourOf(Math.floor(net.time.at / SECOND)));
  const asked = net.relays.flatMap((one) => one.asked).filter((one) => one.device === 'b' && one.at >= woke);
  assert.ok(asked.length >= 3);
  for (const one of asked) assert.ok(one.topics.includes(now));
  assert.ok(b.way.stands());
  net.stop();
});

test('a topic of ours is found behind others in the same event', async () => {
  const net = new Net();
  const { a, b, root } = pair(net.finder('a'), net.finder('b'));
  await net.time.advance(3 * SECOND);
  const seconds = Math.floor(net.time.at / SECOND);
  const name = await topic(root, hourOf(seconds));
  const content = await sealMessage(await sealKey(root), writeMessage({ v: 1, m: number(), f: a.f, ts: seconds, ...hello() } as Message), bytes(12));
  const event = JSON.parse((await writeEvent(name, content, seconds)).frame)[1] as { tags: string[][] };
  event.tags.unshift(['e', 'x'], ['p', 'another']);
  net.relay((await relayOrder(b.place, net.hosts))[0]!).pass(name, event, 'b');
  await net.time.advance(SECOND);
  assert.equal(b.heard.length, 1);
  net.stop();
});

test('a relay that ends every request is asked less and less, and others take its place', async () => {
  const net = new Net();
  const finder = net.finder('b');
  const { b } = pair(net.finder('a'), finder);
  const order = await relayOrder(b.place, net.hosts);
  net.relay(order[0]!).closes = true;
  await net.time.advance(40 * MINUTE);
  const asked = net.relay(order[0]!).asked.filter((one) => one.device === 'b').length;
  assert.ok(asked >= 4 && asked <= 7, String(asked));
  assert.deepEqual(good(finder.state().listens[0]!), order.slice(1, 4));
  net.stop();
});

test('its own message played back after a restart is dropped; a device without the same secret would read it', async () => {
  for (const [again, heard] of [[true, 0], [false, 1]] as const) {
    const net = new Net();
    const own = bytes(32);
    const { a, b, root } = pair(net.finder('a', { own }), net.finder('b'));
    const mine = a.f;
    a.way.close();
    let got = 0;
    net.finder('a2', { own: again ? own : bytes(32) }).way({ root, mine: a.place, theirs: b.place, takes: ALL, read: () => { got++; } });
    await net.time.advance(3 * SECOND);
    const seconds = Math.floor(net.time.at / SECOND);
    const name = await topic(root, hourOf(seconds));
    const content = await sealMessage(await sealKey(root), writeMessage({ v: 1, m: number(), f: mine, ts: seconds, ...hello() } as Message), bytes(12));
    const event = JSON.parse((await writeEvent(name, content, seconds)).frame)[1] as unknown;
    for (const relay of net.relays) relay.pass(name, event, 'a2');
    await net.time.advance(SECOND);
    assert.equal(got, heard);
    net.stop();
  }
});

test('two relays that lie together about the time move no clock', async () => {
  for (let round = 0; round < 12; round++) {
    const net = new Net(8);
    net.relays[0]!.lies = net.relays[1]!.lies = -7200;
    const finder = net.finder('a');
    pair(finder, net.finder('b'));
    await net.time.advance(130 * MINUTE);
    assert.equal(finder.state().clockBehind, 0);
    net.stop();
  }
});

test('kinds a way is not for never reach its reader, and a reader that throws stops nothing', async () => {
  const net = new Net();
  const { a, b } = pair(net.finder('a'), net.finder('b'), { b: () => { throw new Error('a fault in the app'); } }, { takes: ['hello'] });
  void a.way.send({ t: 'got', doc: number() });
  void a.way.send(hello());
  void a.way.send(hello());
  await net.time.advance(5 * SECOND);
  assert.deepEqual(b.heard.map((one) => one.t), ['hello', 'hello']);
  net.stop();
});
