// Who counts as a device of my company when the meeting server shows it (relay-wire.ts mateIn, relay-client.ts seen): only
// one whose certificate the company's key signed for that very key, while nobody removed it. Each refusal has its control
// beside it: the same frame with a genuine certificate is taken, so a pass means the check decided.
// Owns: these assertions only.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import type { RelayCompany } from '../../../src/runtime/devices/rendezvous/relay-shapes.ts';
import { certText } from '../../../src/shared/company/index.ts';
import { World, settle, type Dev } from '../company/rig.ts';
import { silentLog } from '../devices/fakes.ts';
import { actor, atServer, byHand, certOf, mateOf, until, type Actor } from './by-hand.ts';

test('a device the server shows is one of my company only with a genuine certificate of it', async (t) => {
  const { world, dev, meeting, seat } = await atServer(t);
  const other = await world.add('Other', 'http://10.0.0.9:47812');
  await settle();
  const third = await actor();
  const mine = dev.company.cert()!.company;
  const shown: Array<[string, (who: Actor) => unknown]> = [
    ['no certificate', () => undefined], ['null', () => null], ['a number', () => 1], ['a word', () => 'x'], ['an empty object', () => ({})],
    ['this PC\'s own certificate', () => seat.hello.cert],
    ['the certificate of a third device of the company', () => certOf(dev, third)],
    ['a genuine certificate of another company', (who) => certOf(other, who)],
    ['the same with this company written over it', (who) => ({ ...certOf(other, who), company: mine })],
    ['one it signed itself', (who) => { const body = { company: mine, device: 9, user: 1, key: who.pub }; return { ...body, sig: who.sign(certText(body)) }; }],
    ['a genuine one with another user number', (who) => ({ ...certOf(dev, who), user: 2 })],
  ];
  for (const [what, cert] of shown) {
    const who = await actor();
    const value = cert(who);
    seat.present(who, value === undefined ? {} : { cert: value });
    const mate = await mateOf(dev, meeting, seat); // the server's frames are read in order, so the one before is decided
    assert.equal(meeting.relay.state().online.includes(who.fp), false, what);
    await assert.rejects(meeting.relay.open(who.fp));
    assert.equal(meeting.relay.online(mate.fp), true);
  }
});

test('a genuine certificate counts only for the entry whose key it names', async (t) => {
  const { dev, meeting, seat } = await atServer(t);
  const [genuine, own] = [await actor(), await actor()];
  const cert = certOf(dev, genuine);
  seat.present(own, { cert });                                              // its own key beside another device's certificate
  seat.present({ ...own, fp: genuine.fp }, { cert });                       // another fingerprint than its key's
  seat.present({ ...own, pub: genuine.pub }, { cert });                     // another key than its fingerprint's
  seat.present({ ...genuine, box: own.box, boxSig: own.boxSig }, { cert }); // the genuine key with a box it did not sign
  const mate = await mateOf(dev, meeting, seat);
  assert.deepEqual(meeting.relay.state().online, [mate.fp]);
  seat.present(genuine, { cert });
  await until(() => meeting.relay.state().online.length, (count) => count === 2, 'control: the genuine entry taken');
});

test('however many keys the server shows, the list holds the company\'s devices', async (t) => {
  const { dev, meeting, seat } = await atServer(t);
  for (let i = 0; i < 300; i++) {
    const who = await actor();
    seat.present(who, { cert: i % 2 ? seat.hello.cert : { ...certOf(dev, who), sig: b64url(Buffer.alloc(64, i)) } });
  }
  const mate = await mateOf(dev, meeting, seat);
  assert.deepEqual(meeting.relay.state().online, [mate.fp]);
});

/** Two companies, and a RelayClient alone at the server with the first one's; `whileChecked` runs once while the next entry's certificate is being checked. */
async function clientOf(t: TestContext) {
  const world = new World();
  const dev = await world.add('Alpha', 'http://10.0.0.1:47812');
  const other = await world.add('Other', 'http://10.0.0.9:47812');
  await settle();
  const server = await byHand();
  const presence: string[] = [];
  const client = new RelayClient({
    identity: { publicKey: dev.identity.publicKey as Buffer, sign: (data) => dev.identity.sign(data) as Buffer }, log: silentLog,
    events: { changed: () => undefined, presence: (fp, online) => { presence.push(`${online ? '+' : '-'}${fp}`); }, incoming: () => undefined, pair: async () => ({}) },
  });
  const relay = dev.company.relay();
  let during: (() => void) | undefined;
  const watched: RelayCompany = { ...relay, get cert() { const run = during; during = undefined; if (run) queueMicrotask(run); return relay.cert; } };
  client.setPeers([], true, undefined, watched);
  server.rtc.install(client);
  client.configure(server.url);
  t.after(async () => { client.configure(undefined); dev.mesh.close(); other.mesh.close(); await server.close(); });
  const seat = await server.seat();
  await until(() => client.state().status, (status) => status === 'connected', 'the client at the server');
  return { dev, other, client, seat, relay, presence, whileChecked: (run: () => void) => { during = run; } };
}

const CHANGES: Array<[string, (relay: RelayCompany, fp: string, other: Dev) => RelayCompany]> = [
  ['removed', (relay, fp) => ({ ...relay, removed: [...relay.removed, fp] })],
  ['left behind by a change of the company', (_relay, _fp, other) => other.company.relay()],
];
for (const [what, change] of CHANGES) {
  test(`a device ${what} while its certificate is being checked is not taken`, async (t) => {
    const { dev, other, client, seat, relay, presence, whileChecked } = await clientOf(t);
    const [late, last] = [await actor(), await actor()];
    let changed = false;
    whileChecked(() => { client.setPeers([], true, undefined, change(relay, late.fp, other)); changed = true; });
    seat.present(late, { cert: certOf(dev, late) });
    await until(() => changed, Boolean, 'the change during the check');
    seat.present(last, { cert: certOf(what === 'removed' ? dev : other, last) });
    await until(() => client.state().online, (list) => list.includes(last.fp), 'control: a device that fits, shown after it');
    assert.deepEqual([client.state().online, presence], [[last.fp], [`+${last.fp}`]]);
  });
}

test('a removal or another company\'s certificate takes the devices that no longer fit', async (t) => {
  const { dev, other, client, seat, relay } = await clientOf(t);
  const [one, two] = [await actor(), await actor()];
  for (const who of [one, two]) seat.present(who, { cert: certOf(dev, who) });
  await until(() => client.state().online.length, (count) => count === 2, 'both devices of the company');
  client.setPeers([], true, 47812, { ...relay });
  assert.equal(client.state().online.length, 2, 'control: the same company told again keeps both');
  client.setPeers([], true, 47812, { ...relay, removed: [one.fp] });
  assert.deepEqual(client.state().online, [two.fp], 'the removed one goes');
  await assert.rejects(client.open(one.fp));
  client.setPeers([], true, 47812, other.company.relay());
  assert.deepEqual(client.state().online, [], 'another company: none of the old one stays');
  await assert.rejects(client.open(two.fp));
});

test('a removal while the introduction is in flight closes only that direct socket', async (t) => {
  const { dev, client, seat, relay } = await clientOf(t);
  const [gone, stays] = [await actor(), await actor()];
  for (const who of [gone, stays]) seat.present(who, { cert: certOf(dev, who) });
  await until(() => client.state().online.length, (count) => count === 2, 'both devices of the company');
  const peers = new Map<string, { closed: boolean }>();
  seat.on = (frame) => {
    if (frame.t !== 'intro' || frame.op !== 'offer') return;
    const who = frame.to === gone.fp ? gone : stays;
    if (who === gone) client.setPeers([], true, undefined, { ...relay, removed: [gone.fp] });
    seat.rtc.answer(seat.fp, {
      sdp: String(frame.sdp), accept: (socket) => peers.set(who.fp, socket),
      reply: (sdp) => {
        seat.send({ t: 'intro', ref: frame.ref, op: 'answer', from: who.fp, pub: who.pub, sdp });
        return true;
      },
    });
  };
  await assert.rejects(client.open(gone.fp), /went offline/);
  assert.equal(peers.get(gone.fp)?.closed, true);
  const control = await client.open(stays.fp);
  assert.equal(peers.get(stays.fp)?.closed, false);
  control.close();
});
