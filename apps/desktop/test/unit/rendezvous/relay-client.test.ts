// The relay connection itself (rendezvous/relay-client.ts) against a scripted socket and manual
// timers: it registers with a signature of the challenge and a signed box key, reconnects with
// growing pauses only while an address is set, trusts presence only with a box its pinned key
// signed, ends a silent connection (watchdog) and probes it once on resume – never polling;
// pins changed during registration are sent after 'ready'; legacy server data frames are ignored.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type WebSocket from 'ws';
import { b64url, fingerprintOf, fromB64url, generateEd25519, rawPublic, signEd25519, verifyEd25519 } from '../../../src/runtime/devices/keys.ts';
import type { DirectPeer } from '../../../src/runtime/devices/rendezvous/relay-shapes.ts';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import type { FindBy } from '../../../src/runtime/devices/rendezvous/relay-shapes.ts';
import { PAIR_INFO, boxText, helloText, newBox, sealJson, toBox, tunnelText } from '../../../src/shared/link/index.ts';
import { bindOf, certText, newCompanyIdOf } from '../../../src/shared/company/index.ts';
import { key } from '../person/people.ts';
import { silentLog } from '../devices/fakes.ts';

class FakeWs extends EventEmitter {
  sent: Array<Record<string, unknown>> = [];
  pings = 0;
  terminated = false;
  send(data: string | Buffer): void { if (typeof data === 'string') this.sent.push(JSON.parse(data)); }
  ping(): void { this.pings++; }
  close(): void { this.terminate(); }
  terminate(): void { if (this.terminated) return; this.terminated = true; this.emit('close', 1006); }
  frame(value: Record<string, unknown>): void { this.emit('message', Buffer.from(JSON.stringify(value)), false); }
}

function manualTimers() {
  const queue = new Map<number, { fn: () => void; ms: number }>();
  let next = 0;
  return {
    set: (fn: () => void, ms: number) => { queue.set(++next, { fn, ms }); return next; },
    clear: (handle: unknown) => { queue.delete(handle as number); },
    delays: () => [...queue.values()].map((entry) => entry.ms),
    fire: (ms: number) => { for (const [id, entry] of [...queue]) if (entry.ms === ms) { queue.delete(id); entry.fn(); } },
  };
}

function setup(now = Date.now) {
  const keys = generateEd25519();
  const identity = { publicKey: rawPublic(keys.publicKey), sign: (data: Uint8Array) => signEd25519(keys.privateKey, data) };
  const sockets: FakeWs[] = [];
  const timers = manualTimers();
  const presence: string[] = [];
  const incoming: DirectPeer[] = [];
  const pairs: Array<{ from: string; source: string | undefined }> = [];
  const client = new RelayClient({
    identity, log: silentLog, timers, now, random: () => 0.5,
    socket: () => { const ws = new FakeWs(); sockets.push(ws); return ws as unknown as WebSocket; },
    events: {
      changed: () => undefined, presence: (fp, online) => presence.push(`${fp.slice(0, 4)}:${online}`),
      incoming: (tunnel) => incoming.push(tunnel), pair: async (from, _body, source) => { pairs.push({ from, source }); return { ok: true }; },
    },
  });
  return { client, identity, sockets, timers, presence, incoming, pairs };
}

/** Every frame the client got so far is handled (its queue ran through). */
const drained = async (client: RelayClient): Promise<void> => { await (client as unknown as { queue: Promise<void> }).queue; };

test('pins changed while registering reach the server after ready; no data forwarding', async () => {
  const { client, sockets, incoming, pairs } = setup();
  const peer = generateEd25519();
  const peerPub = b64url(rawPublic(peer.publicKey));
  const fp = fingerprintOf(rawPublic(peer.publicKey));
  client.configure('ws://127.0.0.1:9');
  const ws = sockets[0];
  ws.frame({ t: 'challenge', v: 1, n: 'n' });
  await drained(client);
  const hello = ws.sent[0] as Record<string, unknown>;
  assert.equal(hello.directOnly, true);
  assert.deepEqual(hello.peers, []);
  client.setPeers([{ fp, pub: peerPub }], false); // paired while 'hello' was on its way
  assert.equal(ws.sent.length, 1, 'nothing is sent before ready');
  ws.frame({ t: 'ready', directOnly: true, fp: 'me', online: [] });
  await drained(client);
  assert.deepEqual(ws.sent[1], { t: 'update', peers: [fp], findable: false }, 'the relay learns the new pin at once');

  const { e, cipher } = await toBox(hello.box as string, PAIR_INFO);
  ws.frame({ t: 'incoming', tid: 1, from: fp, e });
  ws.frame({ t: 'pair', ref: 2, from: fp, src: '0123456789abcdef', e, c: await sealJson(cipher, { op: 'wellKnown' }) });
  ws.frame({ t: 'ask', ref: 3, from: fp, e });
  await drained(client);
  assert.deepEqual([incoming, pairs], [[], []]);
  assert.deepEqual(ws.sent.map((frame) => frame.t), ['hello', 'update']);
  client.stop();
});

test('registration: signed challenge and box key; backoff only while configured; off stops everything', async () => {
  const { client, identity, sockets, timers } = setup();
  client.configure('ws://127.0.0.1:9');
  assert.equal(sockets.length, 1);
  sockets[0].frame({ t: 'challenge', v: 1, n: 'abc' });
  await drained(client);
  const hello = sockets[0].sent[0] as Record<string, string>;
  assert.equal(hello.t, 'hello');
  assert.ok(verifyEd25519(identity.publicKey, Buffer.from(helloText('abc')), fromB64url(hello.sig)));
  assert.ok(verifyEd25519(identity.publicKey, Buffer.from(boxText(hello.box)), fromB64url(hello.boxSig)));
  assert.equal(hello.pub, b64url(identity.publicKey));

  sockets[0].terminate(); // closed before ready
  assert.equal(client.state().status, 'error');
  assert.deepEqual(timers.delays().filter((ms) => ms !== 60_000), [1_000], 'first pause about 1 s');
  timers.fire(1_000);
  assert.equal(sockets.length, 2);
  sockets[1].terminate();
  assert.ok(timers.delays().includes(2_000), 'then about 2 s');
  client.configure(undefined);
  assert.equal(client.state().status, 'off');
  assert.deepEqual(timers.delays(), [], 'no reconnect, no watchdog once off');
});

test('presence counts only with a box key the pinned device signed; watchdog and resume probe end a dead connection', async () => {
  const { client, sockets, timers, presence } = setup();
  const peerKeys = generateEd25519();
  const peerPub = b64url(rawPublic(peerKeys.publicKey));
  const fp = 'f'.repeat(64);
  client.setPeers([{ fp, pub: peerPub }], true);
  client.configure('ws://127.0.0.1:9');
  const ws = sockets[0];
  ws.frame({ t: 'challenge', v: 1, n: 'n' });
  await drained(client);
  assert.equal(ws.sent[0].findable, true);
  assert.deepEqual(ws.sent[0].peers, [fp]);
  const box = (await newBox()).pub;
  const forged = b64url(signEd25519(generateEd25519().privateKey, Buffer.from(boxText(box))));
  ws.frame({ t: 'ready', directOnly: true, fp: 'me', online: [{ fp, box, boxSig: forged }] });
  await drained(client);
  assert.equal(client.state().status, 'connected');
  assert.equal(client.online(fp), false, 'a box not signed by the pinned key is ignored');
  ws.frame({ t: 'presence', fp, online: true, box, boxSig: b64url(signEd25519(peerKeys.privateKey, Buffer.from(boxText(box)))) });
  await drained(client);
  assert.equal(client.online(fp), true);
  ws.frame({ t: 'presence', fp: 'a'.repeat(64), online: true, box, boxSig: forged });
  await drained(client);
  assert.deepEqual(presence, ['ffff:true'], 'presence of unpinned PCs is ignored');

  client.setPeers([], true); // revoked here
  assert.equal(client.online(fp), false);
  assert.deepEqual(ws.sent.at(-1), { t: 'update', peers: [], findable: true });
  assert.deepEqual(presence, ['ffff:true', 'ffff:false']);

  client.nudge(); // host resume
  assert.equal(ws.pings, 1);
  ws.emit('pong');
  assert.equal(ws.terminated, false, 'an answered probe keeps the connection');
  client.nudge();
  timers.fire(5_000);
  assert.equal(ws.terminated, true, 'no pong within 5 s ends it');
  assert.equal(client.state().status, 'error');
  timers.fire(1_000);
  const next = sockets[1];
  next.frame({ t: 'challenge', v: 1, n: 'n2' });
  next.frame({ t: 'ready', directOnly: true, fp: 'me', online: [] });
  await drained(client);
  timers.fire(60_000);
  assert.equal(next.terminated, true, 'a connection silent for 60 s is ended (the relay pings and beats every 30 s)');
  client.stop();
});

test('the server hears the port the router opened when it sees this PC over IPv4, and this PC\'s own over IPv6, where no router translates it', async () => {
  for (const [from, told] of [['198.51.100.1', 40_001], ['::ffff:198.51.100.1', 40_001], ['2001:db8::1', 47_812], [undefined, 40_001]] as const) {
    const { client, sockets } = setup();
    client.setPeers([], true, 47_812, undefined, 40_001);
    client.configure('ws://127.0.0.1:9');
    const ws = sockets[0];
    if (from) Object.assign(ws, { _socket: { remoteAddress: from } });
    ws.frame({ t: 'challenge', v: 1, n: 'n' });
    ws.frame({ t: 'ready', directOnly: true, fp: 'me', online: [] });
    await drained(client);
    client.setPeers([], true, 47_812); // the router took its opening back
    assert.deepEqual(ws.sent.map((frame) => [frame.t, frame.port]), told === 47_812 ? [['hello', 47_812]] : [['hello', told], ['update', 47_812]], String(from));
    client.stop();
  }
});

test('identity-sync P1: the beat is echoed and counts as traffic; an address change cuts a socket on a vanished address, probes any other', async () => {
  const { client, sockets, timers } = setup();
  client.configure('ws://127.0.0.1:9');
  const ws = sockets[0];
  ws.frame({ t: 'challenge', v: 1, n: 'n' });
  ws.frame({ t: 'ready', directOnly: true, fp: 'me', online: [] });
  await drained(client);
  ws.sent.length = 0;
  ws.frame({ t: 'beat' });
  await drained(client);
  assert.deepEqual(ws.sent, [{ t: 'beat' }], 'echoed as is');
  assert.deepEqual(timers.delays(), [60_000], 'one watchdog, re-armed by the beat');

  Object.assign(ws, { _socket: { localAddress: '127.0.0.1' } }); // an address this PC still has
  client.networkChanged();
  assert.equal(ws.pings, 1, 'probed like a resume');
  assert.equal(ws.terminated, false);
  ws.emit('pong');
  Object.assign(ws, { _socket: { localAddress: '203.0.113.77' } }); // the Wi-Fi address that went away
  client.networkChanged();
  assert.equal(ws.terminated, true, 'cut at once');
  assert.equal(client.state().status, 'error');
  assert.ok(timers.delays().includes(1_000), 'and a new connection about 1 s later');
  client.stop();
});

test('find: what the person gave narrows the search; the digits alone, held by several companies, find nobody', async () => {
  const { client, sockets } = setup();
  client.configure('ws://127.0.0.1:9');
  sockets[0].frame({ t: 'challenge', v: 1, max: 2, n: 'abc' });
  sockets[0].frame({ t: 'ready', directOnly: true, fp: 'x', online: [] });
  await drained(client);
  const ask = async (by: FindBy | undefined, answer: Record<string, unknown>) => {
    const found = client.find('811926419', undefined, by);
    void found.catch(() => undefined);
    await drained(client);
    const { ref, ...frame } = sockets[0].sent.at(-1)!;
    sockets[0].frame({ t: 'found', ref, entries: [], ...answer });
    await drained(client);
    return { frame, found };
  };
  for (const by of [{ company: 'k'.repeat(43) }, { bind: 'b'.repeat(22) }, { fp: 'f'.repeat(64) }]) {
    const { frame, found } = await ask(by, { several: true });
    assert.deepEqual(frame, { t: 'find', id: '811926419', ...by });
    assert.deepEqual(await found, [], 'none of the one asked for: nobody, as from any server');
  }
  const keys = generateEd25519();
  const box = (await newBox()).pub;
  const plain = { pub: b64url(rawPublic(keys.publicKey)), box, boxSig: b64url(signEd25519(keys.privateKey, Buffer.from(boxText(box)))) }; // a device without a company certificate
  for (const entries of [[], [plain]]) {
    const { frame, found } = await ask(undefined, { several: true, entries });
    assert.deepEqual(frame, { t: 'find', id: '811926419' });
    await assert.rejects(found, { code: 'conflict', message: 'Several companies have these digits. Scan the QR code or use a join code.' }, `${entries.length} listed with it`);
  }
  assert.deepEqual(await (await ask(undefined, {})).found, []);
  assert.deepEqual((await (await ask(undefined, { entries: [plain] })).found).map((entry) => [entry.pub, entry.cert]), [[plain.pub, undefined]]);
  client.stop();
});

test('reserved lookup: only the fingerprint on the wire, only a pinned, signed company member can be introduced', async () => {
  let at = 0;
  const { client, sockets } = setup(() => at);
  const company = key('test company'), device = key('test device'), other = key('other company');
  const id = await newCompanyIdOf(company.pub);
  const box = (await newBox()).pub;
  const certFor = (signer: typeof company, pub = device.pub) => {
    const body = { company: signer.pub, device: 1, user: 1, key: pub };
    return { ...body, sig: signer.sign(certText(body)) };
  };
  const entry = { pub: device.pub, box, boxSig: device.sign(boxText(box)), cert: certFor(company) };
  const pins = { company: company.pub, bind: b64url(await bindOf(company.pub, device.pub)), fp: fingerprintOf(fromB64url(device.pub)) };
  client.configure('ws://127.0.0.1:9');
  const ws = sockets[0];
  ws.frame({ t: 'challenge', max: 2, n: 'abc', companyNumbers: 1 });
  ws.frame({ t: 'ready', directOnly: true, online: [] });
  await drained(client);
  const ask = async (by?: FindBy, entries: unknown[] = [entry], kind?: string) => {
    const found = client.find(id, undefined, by);
    const { ref, ...frame } = ws.sent.at(-1)!;
    assert.deepEqual(frame, { t: 'find', kind: 'company', id, ...(by?.fp ? { fp: by.fp } : {}) });
    ws.frame({ t: 'found', ref, entries, kind: kind ?? 'company' });
    return found;
  };
  for (const by of [undefined, pins]) assert.deepEqual(await ask(by), [{ pub: device.pub, box, cert: entry.cert, fp: pins.fp }]);
  for (const by of [{ company: other.pub }, { bind: 'b'.repeat(22) }, { fp: '0'.repeat(64) }]) assert.deepEqual(await ask(by), []);
  assert.deepEqual(await ask(undefined, [entry], 'person'), []);
  assert.deepEqual(await ask(undefined, [null, { ...entry, cert: certFor(other) }, { ...entry, cert: certFor(company, other.pub) }, { ...entry, as: 1 }]), []);
  at += 20_100;
  assert.deepEqual(await ask(undefined, [{ ...entry, boxSig: other.sign(boxText(box)) }, { ...entry, cert: { ...entry.cert, user: 2 } }]), []);
  client.stop();
});

test('reserved lookup cannot silently fall back to a legacy find', async () => {
  const { client, sockets } = setup();
  client.configure('ws://127.0.0.1:9');
  sockets[0].frame({ t: 'challenge', max: 2, n: 'abc' });
  sockets[0].frame({ t: 'ready', directOnly: true, online: [] });
  await drained(client);
  await assert.rejects(client.find('994429225'), { code: 'unavailable' });
  assert.equal(sockets[0].sent.some((frame) => frame.t === 'find'), false);
  client.stop();
});

test('identity-sync P5: a v2 hello and update carry the company registration (certificate, users, removed); a server from before gets none', async () => {
  const { client, sockets } = setup();
  const cert = { body: { n: 1 }, sig: 's'.repeat(86) } as never;
  const company = { cert, users: [3, 4], removed: ['f'.repeat(64)] };
  client.setPeers([], true, undefined, company);
  client.configure('ws://127.0.0.1:9');
  sockets[0].frame({ t: 'challenge', v: 1, max: 2, n: 'abc' });
  await drained(client);
  const hello = sockets[0].sent[0];
  assert.equal(hello.v, 2);
  assert.deepEqual([hello.cert, hello.users, hello.removed], [cert, [3, 4], company.removed]);
  sockets[0].frame({ t: 'ready', directOnly: true, fp: 'x', online: [] });
  await drained(client);
  client.setPeers([], true, undefined, { cert, users: [3], removed: [] });
  assert.deepEqual(sockets[0].sent.at(-1), { t: 'update', peers: [], findable: true, cert, users: [3], removed: [] });
  client.setPeers([], false, undefined, undefined);
  assert.deepEqual(sockets[0].sent.at(-1), { t: 'update', peers: [], findable: false }, 'no company: no registration');
  client.stop();

  const old = setup();
  old.client.setPeers([], true, undefined, company);
  old.client.configure('ws://127.0.0.1:9');
  old.sockets[0].frame({ t: 'challenge', v: 1, n: 'abc' });
  await drained(old.client);
  assert.equal(old.sockets[0].sent[0].v, 1, 'protocol 1 for a server that does not say max: 2');
  assert.equal('cert' in old.sockets[0].sent[0], false);
  old.client.stop();
});

test('My ID and reserved company searches share the window; disconnect aborts the next search', async () => {
  const { client, sockets, timers } = setup(() => 1);
  client.configure('ws://127.0.0.1:9');
  const ws = sockets[0];
  ws.frame({ t: 'challenge', max: 2, n: 'abc', companyNumbers: 1 });
  ws.frame({ t: 'ready', directOnly: true, online: [] });
  await drained(client);
  for (let i = 0; i < 7; i++) {
    const found = i % 2 ? client.find('994429225') : client.findPerson('123456789');
    const { ref } = ws.sent.at(-1)!;
    ws.frame({ t: 'found', ref, entries: [] });
    await found;
  }
  const waiting = client.findPerson('123456789');
  assert.ok(timers.delays().includes(20_100));
  ws.terminate();
  await assert.rejects(waiting, { code: 'cancelled' });
  assert.equal(ws.sent.filter((frame) => frame.t === 'find').length, 7);
  assert.ok(!timers.delays().includes(20_100));
  client.stop();
});
