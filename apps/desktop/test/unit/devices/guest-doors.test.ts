// The doors of guest links on this PC's Finder (runtime/devices/guest-doors.ts), over the relays of find-net.ts, and who may use one
// over RPC (rpc/handlers/guests.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GuestDoors } from '../../../src/runtime/devices/guest-doors.ts';
import type { Finding } from '../../../src/runtime/devices/finding.ts';
import type { Passage } from '../../../src/runtime/devices/pass.ts';
import { register } from '../../../src/runtime/rpc/handlers/guests.ts';
import { b64url } from '../../../src/shared/bytes.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { linkText, readLink } from '../../../src/shared/link/find/links.ts';
import { linkRoot } from '../../../src/shared/link/find/roots.ts';
import { Tries } from '../../../src/shared/link/find/tries.ts';
import { GUEST_DOOR_FOR, type GuestOffer } from '../../../src/shared/model/guest-door.ts';
import { bytes, MINUTE, Net, SECOND } from '../link/find-net.ts';
import { rpcFixture, s1Table, settle, TestClient } from '../rpc/s1-helpers.ts';

const sdp = (type: 'offer' | 'answer', port: number) => [
  'v=0', 'o=- 1 1 IN IP4 0.0.0.0', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
  'a=mid:0', 'a=ice-ufrag:abcd', `a=ice-pwd:${'p'.repeat(24)}`, `a=fingerprint:sha-256 ${Array(32).fill('AB').join(':')}`,
  `a=setup:${type === 'offer' ? 'actpass' : 'active'}`, 'a=sctp-port:5000', 'a=max-message-size:262144',
  `a=candidate:1 1 udp 2122260223 192.0.2.1 ${port} typ host`, 'a=end-of-candidates', '',
].join('\r\n');

async function link() {
  const read = readLink(linkText(bytes(8), bytes(16)))!;
  return linkRoot(read.text, read.host);
}

function setup(t: { after(run: () => void): void }, through?: () => Promise<Passage>) {
  const net = new Net();
  t.after(() => net.stop());
  const host = net.finder('host');
  const changes = new Set<() => void>();
  const finding = { on: true };
  const offers: { to: string; offer: GuestOffer }[] = [];
  const looks: string[] = [];
  const awaited: boolean[] = [];
  const doors = new GuestDoors({
    finding: { way: (spec) => (finding.on ? host.way(spec) : undefined), onChange: (run) => { changes.add(run); return () => changes.delete(run); } } as Pick<Finding, 'way' | 'onChange'>,
    offer: (to, offer) => { if ('look' in offer) looks.push(to); else if (!('answer' in offer)) offers.push({ to, offer }); },
    through,
    awaited: (on) => { awaited.push(on); },
    timers: net.time.timers,
  });
  const guest = (device: string, { root, place }: Awaited<ReturnType<typeof link>>, port: number) => {
    const heard = { answers: [] as string[], failed: 0, passes: [] as (string | undefined)[] };
    const way = net.finder(device).way({ root, mine: place, theirs: place, takes: ['hello', 'answer'], read: (message) => tries.read(message) });
    const tries: Tries = new Tries(way, {
      role: 'guest',
      dial: async (one, exchange) => { heard.passes.push(one.pass?.user); heard.answers.push(await exchange(sdp('offer', port))); },
      answer: () => Promise.reject(new Error('a guest does not answer')),
      failed: () => { heard.failed++; },
    });
    return { way, tries, heard };
  };
  return { net, doors, offers, looks, awaited, guest, turn(on: boolean) { finding.on = on; for (const run of changes) run(); } };
}

test('two guests at once reach the window that opened the door, over the lines its PC has already', async (t) => {
  const { net, doors, offers, guest } = setup(t);
  const [one, other] = [await link(), await link()];
  assert.equal(doors.listen('pc', { door: 'a', ...one, inCall: false }).on, true);
  assert.equal(doors.listen('dev_phone', { door: 'b', ...other, inCall: false }).on, true);
  await net.time.advance(5 * SECOND);
  for (const relay of net.relays) assert.ok(relay.listeners().filter((device) => device === 'host').length <= 1, 'one line per relay, however many links');

  const guests = [guest('g1', one, 5001), guest('g2', one, 5002)];
  for (const { tries } of guests) tries.ring();
  await net.time.advance(5 * SECOND);
  assert.deepEqual(offers.map(({ to, offer }) => [to, offer.door]), [['pc', 'a'], ['pc', 'a']]);
  assert.deepEqual(new Set(offers.map(({ offer }) => offer.f)), new Set(guests.map(({ way }) => way.f)));
  for (const { offer } of offers) doors.answer('pc', 'a', offer.id, sdp('answer', 6000));
  await net.time.advance(2 * SECOND);
  for (const { heard } of guests) assert.equal(heard.answers.length, 1);
  doors.met('pc', 'a', offers[0]!.offer.id);
  await net.time.advance(11 * SECOND);
  for (const { offer } of offers) doors.met('pc', 'a', offer.id); // said twice, said too late: no matter
});

test('nobody but the window that holds a door uses it, until one in the call takes it; a refused guest gets no answer', async (t) => {
  const { net, doors, offers, looks, guest } = setup(t);
  const one = await link();
  doors.listen('pc', { door: 'a', ...one, inCall: false });
  assert.equal(doors.listen('dev_phone', { door: 'a', ...one, inCall: false }).holds, false);
  for (const use of [() => doors.answer('dev_phone', 'a', 'x'), () => doors.met('dev_phone', 'a', 'x')]) assert.throws(use, { code: 'forbidden' });
  doors.close('dev_phone', 'a');
  assert.equal(doors.listen('dev_phone', { door: 'a', ...one, inCall: true }).holds, true);
  assert.deepEqual([looks, doors.listen('pc', { door: 'a', ...one, inCall: false }).holds], [['pc'], false]);
  doors.close('dev_phone', 'a');
  assert.equal(doors.listen('pc', { door: 'a', ...one, inCall: false }).holds, true);
  const { tries, heard } = guest('g1', one, 5001);
  await net.time.advance(3 * SECOND);
  tries.ring();
  await net.time.advance(5 * SECOND);
  doors.answer('pc', 'a', offers[0]!.offer.id);
  await net.time.advance(15 * SECOND);
  assert.deepEqual([heard.answers.length, heard.failed], [0, 1]);
});

test('guests are awaited only while a running meeting holds a door, not for a link that merely exists', async (t) => {
  const { net, doors, awaited } = setup(t);
  const [one, other] = [await link(), await link()];
  doors.listen('pc', { door: 'a', ...one, inCall: false });
  assert.deepEqual(awaited, []);
  doors.listen('pc', { door: 'a', ...one, inCall: true });
  doors.listen('pc', { door: 'a', ...one, inCall: true }); // renewed
  doors.listen('pc', { door: 'b', ...other, inCall: true });
  assert.deepEqual(awaited, [true]);
  doors.close('pc', 'a');
  assert.deepEqual(awaited, [true], 'the other meeting goes on');
  doors.listen('pc', { door: 'b', ...other, inCall: false });
  assert.deepEqual(awaited, [true, false], 'the call is over, its link stays');
  doors.listen('pc', { door: 'b', ...other, inCall: true });
  await net.time.advance(GUEST_DOOR_FOR + SECOND);
  assert.deepEqual(awaited, [true, false, true, false], 'a window that went away');
});

test('through a PC: the window gets the login this PC asked for, never one a guest names', async (t) => {
  const login = (user: string) => ({ urls: ['turn:93.184.216.34:47814?transport=udp'], user, word: 'word', until: 2_000_000_000 });
  let ended = 0;
  const { net, doors, offers, guest } = setup(t, async () => ({ logins: [login('host'), login('guest')], end: () => { ended++; } }));
  const one = await link();
  doors.listen('pc', { door: 'a', ...one, inCall: false });
  await net.time.advance(3 * SECOND);
  const { tries, way, heard } = guest('g1', one, 5001);
  await net.time.advance(3 * SECOND);
  tries.ring();
  for (let s = 0; s < 25 && offers.length < 2; s++) await net.time.advance(SECOND);
  assert.deepEqual(offers.map(({ offer }) => offer.pass?.user), [undefined, 'host']);
  assert.equal(heard.passes.at(-1), 'guest');
  doors.met('pc', 'a', offers[1]!.offer.id);
  await net.time.advance(MINUTE);
  assert.equal(ended, 0);
  doors.left('pc', 'a', offers[1]!.offer.id);
  assert.equal(ended, 1);

  const stranger = guest('g2', one, 5002);
  await net.time.advance(3 * SECOND);
  way.close();
  await stranger.way.send({ t: 'hello', n: '1f'.repeat(16), relays: 1, pass: login('evil') });
  await net.time.advance(5 * SECOND);
  assert.equal(offers.length, 3);
  assert.equal(offers[2]!.offer.pass, undefined);
});

test('a word under the number of a guest who is in ends nothing of that guest, only its own try', async (t) => {
  const login = (user: string) => ({ urls: ['turn:93.184.216.34:47814?transport=udp'], user, word: 'word', until: 2_000_000_000 });
  const ended: number[] = [];
  let made = 0;
  const { net, doors, offers, guest } = setup(t, async () => { const nth = ++made; return { logins: [login(`host${nth}`), login(`guest${nth}`)], end: () => { ended.push(nth); } }; });
  const one = await link();
  doors.listen('pc', { door: 'a', ...one, inCall: false });
  await net.time.advance(3 * SECOND);
  const { tries, way } = guest('g1', one, 5001);
  await net.time.advance(3 * SECOND);
  tries.ring();
  for (let s = 0; s < 25 && offers.length < 2; s++) await net.time.advance(SECOND);
  doors.met('pc', 'a', offers[1]!.offer.id);
  assert.equal(offers[1]!.offer.pass?.user, 'host1');

  // The guest's own way says it here, so it carries that guest's number; nobody comes to the try it begins.
  tries.read = () => {};
  void way.send({ t: 'hello', n: '1f'.repeat(16), relays: 1 }); // goes out as the relays' time runs on
  await net.time.advance(MINUTE);
  assert.deepEqual([made, ended], [2, [2]], 'the second passage came and went, the first one stands');
  void way.send({ t: 'hello', n: '2f'.repeat(16), relays: 1, pass: login('evil') });
  await net.time.advance(MINUTE);
  assert.deepEqual(ended, [2]);
  doors.left('pc', 'a', offers[1]!.offer.id);
  assert.deepEqual(ended, [2, 1]);
});

test('a door closes when its window is gone, and comes back with the Finder', async (t) => {
  const { net, doors, offers, guest, turn } = setup(t);
  const one = await link();
  turn(false);
  assert.equal(doors.listen('pc', { door: 'a', ...one, inCall: false }).on, false);
  turn(true);
  assert.equal(doors.listen('pc', { door: 'a', ...one, inCall: false }).on, true);
  const { tries } = guest('g1', one, 5001);
  await net.time.advance(3 * SECOND);
  tries.ring();
  await net.time.advance(5 * SECOND);
  assert.equal(offers.length, 1);
  await net.time.advance(GUEST_DOOR_FOR + MINUTE);
  tries.ring();
  await net.time.advance(20 * SECOND);
  assert.equal(offers.length, 1, 'nobody asked for the door any more');
  assert.equal(doors.listen('dev_phone', { door: 'a', ...one, inCall: false }).on, true, 'and its name is free');
  doors.stop();
});

const desktop: ClientScope = { kind: 'owner', person: true, desktop: true };
const phone: ClientScope = { kind: 'device', deviceId: 'dev_phone', secure: true };
const denied: Record<string, ClientScope> = {
  'RPC launch token': { kind: 'owner' },
  'agent CLI': { kind: 'owner', agentId: 'ag_other' },
  'employee phone': { kind: 'person', personId: 'per_x', deviceId: 'dev_phone', secure: true },
  'plain transport': { kind: 'device', deviceId: 'dev_phone' },
};

test('over RPC only a call window or a paired phone opens a door, and only it hears of its guests', async (t) => {
  const table = s1Table();
  register(table);
  const h = rpcFixture({ table });
  t.after(h.cleanup);
  Object.assign(h.services, { people: { caller: () => ({ id: 'per_x' }) } });
  const asked: unknown[] = [];
  const answers: unknown[] = [];
  const state = { link: 'x', on: true, holds: true };
  Object.assign(h.extras, { guests: { list: () => ['a'], listen: async (key: string, ask: object) => { asked.push([key, ask]); return state; }, doors: { answer: (...said: unknown[]) => { answers.push(said); } } } });
  const door = { door: 'a', box: b64url(bytes(32)) };
  const [win, mobile, ...others] = [desktop, phone, ...Object.values(denied)].map((scope) => new TestClient(h.server, scope));
  for (const client of [win!, mobile!, ...others]) await client.call('events.subscribe', { topics: ['system'] });
  for (const [at, label] of Object.keys(denied).entries()) {
    for (const [method, params] of [['guests.links', {}], ['guests.listen', door], ['guests.answer', { door: 'a', id: 'x' }], ['guests.met', { door: 'a', id: 'x' }], ['guests.left', { door: 'a', id: 'x' }], ['guests.close', { door: 'a' }]] as const) {
      assert.equal((await others[at]!.request(method, params)).error?.code, 'forbidden', `${label} ${method}`);
    }
  }
  assert.deepEqual(await win!.call('guests.links', {}), { doors: ['a'] });
  assert.deepEqual(await win!.call('guests.listen', { ...door, make: true }), state);
  assert.deepEqual(await mobile!.call('guests.listen', { ...door, inCall: true, asking: [{ id: 'peer1', name: 'Jo' }] }), state);
  assert.deepEqual(asked, [['pc', { ...door, inCall: false, asking: [], make: true }], ['dev_phone', { ...door, inCall: true, asking: [{ id: 'peer1', name: 'Jo' }], make: undefined }]]);
  assert.equal((await win!.request('guests.listen', { ...door, box: b64url(bytes(31)) })).error?.code, 'bad_request');

  const offer: GuestOffer = { door: 'a', id: 'x', f: 'f'.repeat(16), sdp: 'v=0', pass: { urls: ['turn:93.184.216.34:47814?transport=udp'], user: 'host', word: 'word', until: 2_000_000_000 } };
  h.bus.emit('guests.offer', { ...offer, to: 'dev_phone' });
  await settle();
  assert.deepEqual(mobile!.events('guests.offer'), [{ event: 'guests.offer', data: offer }]);
  for (const client of [win!, ...others]) assert.deepEqual(client.events('guests.offer'), []);
  h.bus.emit('guests.offer', { ...offer, to: 'pc' });
  await settle();
  assert.deepEqual(win!.events('guests.offer'), [{ event: 'guests.offer', data: offer }]);
  assert.equal(mobile!.events('guests.offer').length, 1);
  for (const client of others) assert.deepEqual(client.events('guests.offer'), []);

  // The window's answer comes through whole, line breaks and all; without one the guest is refused.
  const mine = sdp('answer', 6000);
  assert.deepEqual(await win!.call('guests.answer', { door: 'a', id: 'x', sdp: mine }), { ok: true });
  assert.deepEqual(await win!.call('guests.answer', { door: 'a', id: 'y' }), { ok: true });
  assert.deepEqual(answers, [['pc', 'a', 'x', mine], ['pc', 'a', 'y', undefined]]);
});
