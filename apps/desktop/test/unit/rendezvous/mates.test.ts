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

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
    const closed = seat.closed.length;
    await seat.tunnel(who);
    await until(() => seat.closed.length, (count) => count === closed + 1, `the tunnel of a key with ${what} closed`);
    const kept = await seat.tunnel(mate);
    await pause(100);
    assert.equal(seat.closed.length, closed + 1, 'control: the tunnel of the company\'s device stays');
    kept.close();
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

test('a removal or another company\'s certificate takes the devices that no longer fit, with their tunnels', async (t) => {
  const { dev, other, client, seat, relay } = await clientOf(t);
  const [one, two] = [await actor(), await actor()];
  for (const who of [one, two]) seat.present(who, { cert: certOf(dev, who) });
  await until(() => client.state().online.length, (count) => count === 2, 'both devices of the company');
  await seat.tunnel(one);
  await seat.tunnel(two);
  await until(() => client.state().tunnels.length, (count) => count === 2, 'a tunnel of each');

  client.setPeers([], true, 47812, { ...relay });
  assert.equal(client.state().online.length, 2, 'control: the same company told again keeps both');
  client.setPeers([], true, 47812, { ...relay, removed: [one.fp] });
  assert.deepEqual(client.state().online, [two.fp], 'the removed one goes');
  await until(() => client.state().tunnels.length, (count) => count === 1, 'its tunnel closed');
  client.setPeers([], true, 47812, other.company.relay());
  assert.deepEqual(client.state().online, [], 'another company: none of the old one stays');
  await until(() => client.state().tunnels.length, (count) => count === 0, 'every tunnel closed');
});

test('a tunnel the server opens to a device removed in the meantime is closed again', async (t) => {
  const { dev, client, seat, relay } = await clientOf(t);
  const [gone, stays] = [await actor(), await actor()];
  for (const who of [gone, stays]) seat.present(who, { cert: certOf(dev, who) });
  await until(() => client.state().online.length, (count) => count === 2, 'both devices of the company');
  let tid = 500;
  seat.on = (frame) => {
    if (frame.t !== 'open') return;
    if (frame.to === gone.fp) client.setPeers([], true, undefined, { ...relay, removed: [gone.fp] });
    seat.send({ t: 'opened', ref: frame.ref, tid: ++tid });
  };
  await assert.rejects(client.open(gone.fp), /not online/);
  await until(() => seat.closed, (list) => list.includes(501), 'the server told to close it');
  assert.deepEqual(client.state().tunnels, []);
  await client.open(stays.fp);
  assert.deepEqual([client.state().tunnels, seat.closed], [[stays.fp], [501]], 'control: the tunnel to a device that stays');
});

for (const way of ['opened', 'incoming']) {
  test(`a tunnel keeps its number when the server gives it a second time (${way})`, async (t) => {
    const { dev, client, seat } = await clientOf(t);
    const [one, two, last] = [await actor(), await actor(), await actor()];
    for (const who of [one, two, last]) seat.present(who, { cert: certOf(dev, who) });
    await until(() => client.state().online.length, (count) => count === 3, 'three devices of the company');
    seat.on = (frame) => { if (frame.t === 'open') seat.send({ t: 'opened', ref: frame.ref, tid: 100 }); }; // 100: also the seat's first number
    await client.open(one.fp);
    if (way === 'opened') await assert.rejects(client.open(two.fp), /did not open/);
    else await seat.tunnel(two);
    if (way === 'opened') await seat.tunnel(one); // uses up the seat's 100
    await seat.tunnel(last);
    await until(() => client.state().tunnels, (list) => list.includes(last.fp), 'control: a tunnel with a number of its own');
    assert.deepEqual([client.state().tunnels, seat.closed], [[one.fp, last.fp], []]);
  });
}
