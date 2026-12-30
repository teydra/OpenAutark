// From a knock to one direct connection, and words in pieces, over relays inside the test (29.12.2026).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { Knock } from '../../../src/shared/link/find/knock.ts';
import type { Message, Pass, Word } from '../../../src/shared/link/find/messages.ts';
import { Words } from '../../../src/shared/link/find/pieces.ts';
import { isElsewhere } from '../../../src/shared/link/find/address.ts';
import { Tries, type Role, type Try } from '../../../src/shared/link/find/tries.ts';
import { checkSdp, fitSdp, MAX_CANDIDATES } from '../../../src/shared/link/sdp-check.ts';
import { fakeHost, ManualClock, memoryDb } from '../devices/fakes.ts';
import { ALL, bytes, hello, MINUTE, Net, number, pair, SECOND } from './find-net.ts';

const vectors = JSON.parse(readFileSync(new URL('../../link-vectors/find-v1.json', import.meta.url), 'utf8')) as { sdp: { why: string; op: string; in: string }[] };
const OFFER = vectors.sdp.find((one) => one.why === 'an offer')!.in;
const ANSWER = vectors.sdp.find((one) => one.op === 'answer')!.in;
const pass = (user: string): Pass => ({ urls: ['turn:198.51.100.4:3478?transport=udp'], user, word: 'word', until: 2_000_000_000 });

/** An app's side of tries: writes down what happens; `reaches` says whether its connections come about. */
class App {
  tries!: Tries;
  words?: Words;
  readonly log: string[] = [];
  readonly begun: Try[] = [];
  readonly failures: Try[] = [];
  reaches = true;
  offer = OFFER;
  readonly read = (message: Message): void => { this.tries.read(message); };
  use(way: ConstructorParameters<typeof Tries>[0], role: Role): Tries {
    return this.tries = new Tries(way, {
      role,
      addresses: () => ['127.0.0.1:7777', '169.254.3.4:7777', 'fe80::1:7777', '[fe80::1]:7777', '192.168.1.20:7777', '192.168.1.20:7777'],
      began: (one) => { this.begun.push(one); },
      dial: async (one, exchange) => {
        const answer = await exchange(this.offer);
        assert.ok(checkSdp(answer, 'answer', one.attempt));
        this.log.push(`dialed ${one.attempt}${one.pass ? ` as ${one.pass.user}` : ''}`);
        if (this.reaches) assert.equal(one.done(), true);
      },
      answer: async (one, offer) => {
        assert.ok(checkSdp(offer, 'offer', one.attempt));
        this.log.push(`answered ${one.attempt}${one.pass ? ` as ${one.pass.user}` : ''}`);
        if (this.reaches) setImmediate(() => one.done());
        return ANSWER;
      },
      failed: (one) => { this.failures.push(one); },
    });
  }
}
function apps(net: Net, roles: [Role, Role] = ['smaller', 'smaller']): { a: App; b: App; ways: ReturnType<typeof pair> } {
  const [a, b] = [new App(), new App()];
  const ways = pair(net.finder('a'), net.finder('b'), { a: a.read, b: b.read });
  a.use(ways.a.way, roles[0]);
  b.use(ways.b.way, roles[1]);
  return { a, b, ways };
}

test('both knock at the same moment: one connection, and a late hello of it begins no second one', async () => {
  const net = new Net();
  const { a, b, ways } = apps(net);
  a.tries.ring();
  b.tries.ring();
  await net.time.advance(8 * SECOND);
  assert.deepEqual([a.log, b.log], [['dialed 1'], ['answered 1']]);
  assert.deepEqual(a.begun[0]!.a, ['192.168.1.20:7777']);
  const first = ways.b.heard.find((one) => one.t === 'hello')!;
  b.tries.read(first);
  await net.time.advance(20 * SECOND);
  assert.deepEqual([a.log.length, b.log.length, a.failures.length, b.failures.length], [1, 1, 0, 0]);
  assert.equal(a.begun[0]!.done(), false);
  net.stop();
});

test('one side knocks alone, whoever offers', async () => {
  for (const roles of [['offers', 'answers'], ['answers', 'offers']] as [Role, Role][]) {
    const net = new Net();
    const { a, b } = apps(net, roles);
    a.tries.ring();
    await net.time.advance(8 * SECOND);
    assert.deepEqual([...a.log, ...b.log].sort(), ['answered 1', 'dialed 1']);
    net.stop();
  }
});

test('not reached: each side hears it once, and the second try goes with the two logins one of them brought', async () => {
  for (const second of ['a', 'b'] as const) {
    const net = new Net();
    const { a, b } = apps(net);
    a.reaches = b.reaches = false;
    a.tries.ring();
    await net.time.advance(25 * SECOND);
    assert.deepEqual([a.failures.length, b.failures.length], [1, 1]);
    a.reaches = b.reaches = true;
    const one = { a, b }[second];
    one.tries.second(one.failures[0]!, [pass('mine'), pass('theirs')]);
    await net.time.advance(8 * SECOND);
    assert.deepEqual([a.log.at(-1), b.log.at(-1)], second === 'a' ? ['dialed 2 as mine', 'answered 2 as theirs'] : ['dialed 2 as theirs', 'answered 2 as mine']);
    assert.deepEqual([a.failures.length, b.failures.length], [1, 1]);
    net.stop();
  }
});

test('a login that comes while the other side offers: the number stays, and only the offer that goes with the login counts', async () => {
  const net = new Net();
  const { a, b, ways } = apps(net, ['answers', 'offers']);
  b.tries = { read: () => {} } as unknown as Tries; // the test speaks for it
  const says = (body: object): void => { a.tries.read({ v: 1, m: number(), f: ways.b.f, ts: 0, ...body } as Message); };
  const numbers = (): string[] => ways.b.heard.flatMap((one) => (one.t === 'hello' ? [one.n] : []));
  says(hello());
  await net.time.advance(SECOND);
  says({ ...hello(), pass: pass('theirs') });
  await net.time.advance(SECOND);
  const [n, again] = numbers();
  assert.equal(again, n);
  says({ t: 'offer', to: ways.a.f, re: n, n: hello().n, sdp: OFFER });
  await net.time.advance(SECOND);
  assert.deepEqual(a.log, []);
  says({ t: 'offer', to: ways.a.f, re: n, n: hello().n, sdp: OFFER, pass: pass('theirs') });
  await net.time.advance(SECOND);
  assert.deepEqual(a.log, ['answered 2 as theirs']);
  net.stop();
});

test('an SDP that holds a name instead of an address goes out without it; one of nothing else ends the try', async () => {
  const net = new Net();
  const { a, b } = apps(net);
  a.offer = OFFER.replace(/192\.168\.1\.20 50000 typ host/, 'abc.local 50000 typ host');
  a.tries.ring();
  await net.time.advance(5 * SECOND);
  assert.equal(b.log.length, 1);
  a.offer = OFFER.replace(/a=candidate.*\r\n/g, '');
  a.tries.ring();
  await net.time.advance(5 * SECOND);
  assert.equal(a.failures.length, 1);
  assert.equal(b.log.length, 1);
  net.stop();
});

test('the other side started anew in the middle of a try: the new one takes its place without a failure', async () => {
  const net = new Net();
  const { a, ways } = apps(net);
  a.reaches = false;
  a.tries.ring();
  await net.time.advance(3 * SECOND);
  assert.equal(a.begun.length, 1);
  const again = new App();
  ways.b.way.close();
  const way = net.finder('b2').way({ root: ways.root, mine: ways.b.place, theirs: ways.a.place, takes: ALL, read: again.read });
  again.use(way, 'smaller');
  a.reaches = true;
  again.tries.ring();
  await net.time.advance(5 * SECOND);
  assert.equal(again.log.length, 1);
  assert.equal(a.begun.length, 2);
  assert.equal(a.failures.length, 0);
  net.stop();
});

test('a host has one try per guest, under one root', async () => {
  const net = new Net();
  const root = bytes(32);
  const place = bytes(32);
  const make = (name: string, role: Role): App => {
    const app = new App();
    app.use(net.finder(name).way({ root, mine: place, theirs: place, takes: ALL, read: app.read }), role);
    return app;
  };
  const host = make('host', 'host');
  const guests = ['g1', 'g2', 'g3'].map((name) => make(name, 'guest'));
  for (const guest of guests) guest.tries.ring();
  await net.time.advance(10 * SECOND);
  for (const guest of guests) assert.deepEqual(guest.log, ['dialed 1']);
  assert.equal(host.log.length, 3);
  // Where a host is sent by its guests it does not dial.
  assert.deepEqual([host.begun[0]!.a, guests[0]!.begun[0]!.a], [[], ['192.168.1.20:7777']]);
  // Try 2, brought by the host, for one of them only.
  for (const one of [host, ...guests]) one.reaches = false;
  guests[0]!.tries.ring();
  await net.time.advance(25 * SECOND);
  assert.equal(host.failures.length, 1);
  for (const one of [host, ...guests]) one.reaches = true;
  host.tries.second(host.failures[0]!, [pass('host'), pass('guest')]);
  await net.time.advance(8 * SECOND);
  assert.equal(guests[0]!.log.at(-1), 'dialed 2 as guest');
  assert.equal(host.log.at(-1), 'answered 2 as host');
  assert.equal(guests[1]!.log.length, 1);
  net.stop();
});

test('hellos under a link that nobody means: the host begins 40 tries a minute, 32 at once, and the newest one gets its turn', async () => {
  const net = new Net();
  const { a: host, ways } = apps(net, ['host', 'guest']);
  const stranger = (at: number): Message => ({ v: 1, m: number(), f: at.toString(16).padStart(16, '0'), ts: 0, ...hello() } as Message);
  let ended = 0;
  for (let at = 0; at < 36; at++) host.tries.read(stranger(at));
  assert.equal(host.begun.length, 36);
  for (const one of host.begun) one.onEnd(() => { ended++; });
  assert.equal(ended, 4);
  assert.equal(host.failures.length, 0);
  for (let at = 100; at < 200; at++) host.tries.read(stranger(at));
  assert.equal(host.begun.length, 40);
  await net.time.advance(MINUTE);
  host.tries.read(stranger(300));
  assert.equal(host.begun.length, 41);
  ways.a.way.close();
  net.stop();
});

test('nobody dials what is this device itself, its own cable or many at once', () => {
  for (const place of ['127.0.0.1:80', '0.0.0.0:80', '169.254.1.1:80', '224.0.0.1:80', '255.255.255.255:80', '[::1]:80', '[::]:80', '[fe80::1]:80', '[ff02::1]:80', '[::ffff:127.0.0.1]:80', '[::ffff:7f00:1]:80']) assert.equal(isElsewhere(place), false, place);
  for (const place of ['192.168.1.20:80', '10.0.0.1:80', '100.64.0.7:80', '203.0.113.9:80', '[2001:db8::7]:80', '[fd00::1]:80', '[::ffff:c0a8:114]:80']) assert.equal(isElsewhere(place), true, place);
});

test('a knock: at 0, 4, 12 and 30 s, then every half hour, every minute while somebody looks, anew when the lines are back', async () => {
  const net = new Net();
  const { a } = pair(net.finder('a'), net.finder('b'));
  await net.time.advance(5 * SECOND);
  const start = net.time.at;
  let rings: number[] = [];
  const knock = new Knock(a.way, () => { rings.push(Math.round((net.time.at - start) / SECOND)); });
  knock.start();
  knock.start();
  await net.time.advance(31 * SECOND);
  assert.deepEqual(rings, [0, 4, 12, 30]);
  await net.time.advance(34 * MINUTE);
  assert.equal(rings.length, 5);
  knock.look(true);
  await net.time.advance(MINUTE);
  assert.equal(rings.length, 9);
  await net.time.advance(10 * MINUTE);
  assert.ok(rings.length >= 17 && rings.length <= 20, String(rings.length));
  rings = [];
  for (const relay of net.relays) relay.fall();
  for (const relay of net.relays) relay.down = false;
  await net.time.advance(50 * SECOND);
  assert.ok(rings.length >= 4);
  knock.stop();
  rings = [];
  await net.time.advance(60 * MINUTE);
  assert.deepEqual(rings, []);
  net.stop();
});

function talk(net: Net, take: (word: Word) => void | Promise<void>): { say: Words; hear: Words; ways: ReturnType<typeof pair> } {
  let [say, hear]: Words[] = [];
  const ways = pair(net.finder('a'), net.finder('b'), { a: (m) => say!.read(m), b: (m) => hear!.read(m) });
  say = new Words(ways.a.way, () => {});
  hear = new Words(ways.b.way, take);
  return { say, hear, ways };
}
const text = (letters: number): Word => ({ w: 'text', msg: { text: 'ä'.repeat(letters / 2) } });

test('a word of 87,000 bytes comes whole, once, also when relays lose, double and mix up its pieces', async () => {
  const net = new Net(6);
  net.relays.forEach((relay, at) => { relay.times = 1 + (at % 3); relay.delay = 20 + at * 700; relay.loses = at === 1; });
  const got: Word[] = [];
  const { say } = talk(net, (word) => { got.push(word); });
  const word = text(87_000);
  const said = say.say(word);
  await net.time.advance(40 * SECOND);
  assert.equal(await said, true);
  assert.deepEqual(got, [word]);
  net.stop();
});

test('a lost got, a word that could not be kept, the same word again: sent until kept, taken once', async () => {
  const net = new Net();
  let full = true;
  const got: Word[] = [];
  const { say, ways } = talk(net, (word) => { if (full) { full = false; throw new Error('disk full'); } got.push(word); });
  assert.equal(say.say(text(10), '00000000000000aa'), say.say(text(10), '00000000000000aa'));
  const said = say.say(text(10), '00000000000000aa');
  await net.time.advance(12 * SECOND);
  assert.equal(await said, true);
  assert.equal(got.length, 1);
  const again = say.say(text(10), '00000000000000aa');
  await net.time.advance(30 * SECOND);
  assert.equal(await again, true);
  assert.equal(got.length, 1);
  ways.b.way.close();
  const alone = say.say(text(10));
  await net.time.advance(60 * SECOND);
  assert.equal(await alone, false);
  net.stop();
});

test('our own SDP is cut to what the other side takes: its public addresses stay', () => {
  const many = Array.from({ length: 30 }, (_, at) => `a=candidate:9${at} 1 udp ${1000 + at} 10.0.0.${at} ${50_000 + at} typ host\r\n`).join('');
  const fit = fitSdp(OFFER.replace('a=ice-ufrag', `${many}a=candidate:7 1 tcp 5 10.0.0.1 9 typ host tcptype active\r\na=ice-ufrag`), 'offer', 1)!;
  assert.equal(checkSdp(fit, 'offer', 1), fit);
  assert.equal(fit.match(/a=candidate/g)!.length, MAX_CANDIDATES);
  assert.match(fit, /203\.0\.114\.7 50001 typ srflx/);
  assert.equal(fitSdp(OFFER.replace('a=mid:0', 'a=mid:0\r\na=other'), 'offer', 1), undefined);
});

test('two devices make the same root, each from its own key and the public key of the other', async () => {
  const load = () => DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: new ManualClock() });
  const [one, other, third] = await Promise.all([load(), load(), load()]);
  const root = await one.pairRoot(other.publicKey);
  assert.equal(root.length, 32);
  assert.deepEqual(await other.pairRoot(one.publicKey), root);
  assert.notDeepEqual(await third.pairRoot(one.publicKey), root);
});