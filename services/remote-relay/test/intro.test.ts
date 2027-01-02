import { test } from 'node:test';
import assert from 'node:assert/strict';
import { description } from '../src/intro.ts';
import { personOf } from '../src/numbers.ts';
import { createRelay, remoteIdOf } from '../src/relay.ts';
import { connect, device, type Client } from './clients.ts';
import { ask, online, person, server } from './people.ts';
import { answer, offer, sdp } from './sdp.ts';

/** Two devices that name each other. `old`: the caller is an app from before 0.3.77-beta.6 (no `directOnly` in its hello). */
async function pinned(port: number, old = false) {
  const b = device();
  const caller = await connect(port, { peers: [b.fp], extra: old ? { directOnly: undefined } : {} });
  assert.equal((await caller.next('ready')).directOnly, true);
  const target = await connect(port, { me: b, peers: [caller.fp] });
  await target.next('ready');
  await caller.next('presence');
  return { caller, target };
}

test('only an eligible peer learns an older client needs an update; no SDP is forwarded', async (t) => {
  const relay = await createRelay({ host: '127.0.0.1' });
  t.after(() => relay.close());
  const old = device();
  const current = await connect(relay.port, { peers: [old.fp] });
  await current.next('ready');
  const legacy = await connect(relay.port, { me: old, peers: [current.fp], extra: { directOnly: undefined } });
  await legacy.next('ready');
  await current.next('presence');
  const stranger = await connect(relay.port);
  await stranger.next('ready');
  stranger.send(offer(old.fp));
  assert.equal((await stranger.next('error')).code, 'unavailable');
  for (const [from, to] of [[current, legacy], [legacy, current]] as const) {
    from.send(offer(to.fp));
    assert.deepEqual(await from.next('error'), { t: 'error', ref: 77, code: 'update_required' });
    assert.deepEqual(to.frames, []);
  }
  assert.equal(relay.stats().introductions, 0);
});

test('no data passes, for a current and an old app: no tunnel, TURN, sealed forwarding or binary path', async (t) => {
  const legacy = { tunnels: true, turn: async () => { throw Error('obsolete'); } };
  const relay = await createRelay({ ...legacy, host: '127.0.0.1' });
  t.after(() => relay.close());
  for (const old of [false, true]) {
    const { caller, target } = await pinned(relay.port, old);
    for (const kind of ['open', 'turn', 'close', 'pair', 'pairReply', 'ask', 'say', 'end']) {
      caller.send({ t: kind, ref: 9, to: target.fp, c: 'YQ', e: 'eg', scanned: true });
      assert.deepEqual(await caller.next('error'), { t: 'error', ref: 9, code: 'direct_only' });
    }
    caller.ws.send(Buffer.alloc(6));
    assert.equal(await caller.closed, 1003);
    assert.equal((await target.next('presence')).online, false);
    assert.deepEqual(target.binary, []);
    assert.deepEqual(target.frames, []);
    target.ws.send(Buffer.alloc(65_536));
    assert.equal(await target.closed, 1009);
  }
  assert.equal(relay.stats().introductions, 0);
  // The same server still introduces two current devices.
  const { caller, target } = await pinned(relay.port);
  caller.send(offer(target.fp));
  const { ref, op } = await target.next('intro');
  assert.equal(op, 'offer');
  target.send(answer(ref));
  assert.equal((await caller.next('intro')).op, 'answer');
});

test('one response, only from the registered target, with verified sender keys; unpin ends pending', async (t) => {
  const { relay, from } = await server();
  t.after(() => relay.close());
  const { caller, target } = await pinned(relay.port);
  const stranger = await from('192.0.2.3');
  for (const extra of [{ from: stranger.fp }, { pub: stranger.pub }, { c: 'secret' }, { sdp: sdp + 'a=x:secret\r\n' }]) {
    caller.send({ ...offer(target.fp), ...extra });
    assert.equal((await caller.next('error')).code, 'bad_request');
  }
  caller.send(offer(target.fp));
  const { ref, src, ...intro } = await target.next('intro');
  assert.match(src, /^[0-9a-f]{16}$/);
  assert.deepEqual(intro, { t: 'intro', from: caller.fp, pub: caller.pub, op: 'offer', sdp: description(sdp, 'offer') });
  stranger.send(answer(ref));
  assert.equal((await stranger.next('error')).code, 'unavailable');
  target.send({ ...answer(ref), c: 'sealed' });
  assert.equal((await target.next('error')).code, 'bad_request');
  target.send(answer(ref));
  assert.deepEqual(await caller.next('intro'), { t: 'intro', ref: 77, from: target.fp, pub: target.pub, op: 'answer', sdp: description(answer(ref).sdp, 'answer') });
  target.send(answer(ref));
  assert.equal((await target.next('error')).code, 'unavailable');
  caller.send(offer(target.fp));
  await target.next('intro');
  target.send({ t: 'update', peers: [] });
  assert.equal((await caller.next('error')).code, 'unavailable');
  assert.equal(relay.stats().introductions, 0);
});

test('an unpinned offer needs a fresh result for this registration, consumed once', async (t) => {
  const { relay, from, clock } = await server({ limits: { pairTimeoutMs: 120 } });
  t.after(() => relay.close());
  const caller = await from('192.0.2.1');
  const key = device();
  const target = await from('192.0.2.2', key, { findable: true });
  const find = () => ask(caller, { t: 'find', id: remoteIdOf(key.fp) });
  const refused = async () => assert.equal((await ask(caller, offer(key.fp))).code, 'unavailable');
  await refused();
  await find();
  clock.now += 60_001;
  await refused();
  await find();
  caller.send(offer(key.fp));
  const { ref } = await target.next('intro');
  target.send({ t: 'intro', ref, op: 'no' });
  assert.equal((await caller.next('intro')).op, 'no');
  await refused();
  await find();
  const replacement = await from('192.0.2.2', key, { findable: true });
  await refused();
  await find();
  caller.send(offer(key.fp));
  await replacement.next('intro');
  assert.equal((await caller.next('error')).code, 'timeout');
  assert.equal(relay.stats().introductions, 0);
});

test('My ID discovery slots exclude pinned reconnects but still count new devices by wide source and target', async (t) => {
  const { relay, from } = await server();
  t.after(() => relay.close());
  const me = person();
  const linked = device();
  const target = await online((address, key) => from(address, key, { peers: [linked.fp] }), '192.0.2.2', me.first, me.proof);
  const id = personOf(me.proof, me.first.fp)!.number;
  const found = async (address: string): Promise<Client> => {
    const client = await from(address);
    assert.equal((await ask(client, { t: 'find', id })).entries[0].pub, target.pub);
    return client;
  };
  const peer = await from('2001:db8:0:1::1', linked, { peers: [target.fp] });
  peer.send(offer(target.fp));
  assert.equal((await target.next('intro')).from, peer.fp);
  // The pending reconnect does not take a place from a new device on the same connection source.
  const a = await found('2001:db8:0:1::1');
  assert.equal((await ask(a, { ...offer(target.fp), scanned: true })).code, 'bad_request');
  a.send(offer(target.fp));
  assert.equal((await target.next('intro')).from, a.fp);
  assert.equal((await ask(await found('2001:db8:0:fe::2'), offer(target.fp))).code, 'same_address');
  (await found('192.0.2.3')).send(offer(target.fp));
  await target.next('intro');
  assert.equal((await ask(await found('192.0.2.4'), offer(target.fp))).code, 'full');
  assert.deepEqual(await target.next('full'), { t: 'full' });
  assert.equal(relay.stats().introductions, 3);
});

test('only UDP data-channel descriptions, bounded single fields, no extensions carrying data', () => {
  assert.ok(description(sdp, 'offer'));
  assert.ok(description(sdp.replace('typ host', 'typ srflx raddr 0.0.0.0 rport 0').replace('WMS *', ' WMS').replace('ufrag 5051', 'ufrag 5051 network-id 2 network-cost 50'), 'offer'));
  for (const invalid of ['secret', sdp + 'a=ice-ufrag:AAAA\r\n', sdp + 'a=unknown:secret\r\n',
    sdp.replace('typ host', 'typ relay'), sdp.replace('udp', 'tcp'), sdp.replace('s=-', 's=secret'),
    sdp.replace('actpass', 'active'), sdp.replace('host generation', 'host foo generation'),
    sdp.replace('192.0.2.1', 'name.example'), sdp.replace('application', 'audio'), sdp.repeat(30)]) {
    assert.equal(description(invalid, 'offer'), undefined);
  }
});
