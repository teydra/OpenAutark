// The relay connection itself (rendezvous/relay-client.ts) against a scripted socket and manual
// timers: it registers with a signature of the challenge and a signed box key, reconnects with
// growing pauses only while an address is set, trusts presence only with a box its pinned key
// signed, ends a silent connection (watchdog) and probes it once on resume – never polling;
// pins changed during registration are sent after 'ready'; incoming tunnels need the opener's
// signed ephemeral key and stay within caps; pairing senders must be key fingerprints. identity-sync P3: the client handles
// the server's frames in order through one queue (the seal is asynchronous WebCrypto) – `drained` waits for it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type WebSocket from 'ws';
import { b64url, fingerprintOf, fromB64url, generateEd25519, rawPublic, signEd25519, verifyEd25519 } from '../../../src/runtime/devices/keys.ts';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import type { FindBy } from '../../../src/runtime/devices/rendezvous/relay-shapes.ts';
import { PAIR_INFO, TakenKeys, boxText, helloText, newBox, openJson, sealJson, toBox, tunnelText, type Tunnel } from '../../../src/shared/link/index.ts';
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

function setup() {
  const keys = generateEd25519();
  const identity = { publicKey: rawPublic(keys.publicKey), sign: (data: Uint8Array) => signEd25519(keys.privateKey, data) };
  const sockets: FakeWs[] = [];
  const timers = manualTimers();
  const presence: string[] = [];
  const incoming: Tunnel[] = [];
  const pairs: Array<{ from: string; source: string | undefined }> = [];
  const client = new RelayClient({
    identity, log: silentLog, timers, random: () => 0.5,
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

test('pins changed while registering reach the relay after ready; tunnels need the opener\'s signed key, within caps; pairing senders are checked', async () => {
  const { client, sockets, incoming, pairs } = setup();
  const peer = generateEd25519();
  const peerPub = b64url(rawPublic(peer.publicKey));
  const fp = fingerprintOf(rawPublic(peer.publicKey));
  client.configure('ws://127.0.0.1:9');
  const ws = sockets[0];
  ws.frame({ t: 'challenge', v: 1, n: 'n' });
  await drained(client);
  const hello = ws.sent[0] as Record<string, unknown>;
  assert.deepEqual(hello.peers, []);
  client.setPeers([{ fp, pub: peerPub }], false); // paired while 'hello' was on its way
  assert.equal(ws.sent.length, 1, 'nothing is sent before ready');
  ws.frame({ t: 'ready', fp: 'me', online: [] });
  await drained(client);
  assert.deepEqual(ws.sent[1], { t: 'update', peers: [fp], findable: false }, 'the relay learns the new pin at once');

  const box = hello.box as string;
  const open = (tid: number, e: string, es?: string) => ws.frame({ t: 'incoming', tid, from: fp, e, ...(es ? { es } : {}) });
  const signed = (e: string) => b64url(signEd25519(peer.privateKey, Buffer.from(tunnelText(e, box))));
  const closes = () => ws.sent.filter((frame) => frame.t === 'close').map((frame) => frame.tid);
  const e1 = (await newBox()).pub;
  open(1, e1); // no signature: e.g. a relay standing in for the pinned PC
  open(2, e1, b64url(signEd25519(generateEd25519().privateKey, Buffer.from(tunnelText(e1, box)))));
  await drained(client);
  assert.deepEqual(closes(), [1, 2]);
  assert.equal(incoming.length, 0);
  open(3, e1, signed(e1));
  await drained(client);
  assert.equal(incoming.length, 1, 'signed by the pinned key: accepted');
  open(4, e1, signed(e1));
  await drained(client);
  assert.deepEqual(closes(), [1, 2, 4], 'a replayed key is refused');
  const e2 = (await newBox()).pub;
  const e3 = (await newBox()).pub;
  open(5, e2, signed(e2));
  open(6, e3, signed(e3));
  await drained(client);
  assert.equal(incoming.length, 2);
  assert.deepEqual(closes(), [1, 2, 4, 6], 'at most two incoming tunnels per PC');

  const { e, cipher } = await toBox(box, PAIR_INFO); // a pairing message sealed to this client's box
  ws.frame({ t: 'pair', ref: 1, from: '[a](//ev.il)', src: '0123456789abcdef', e, c: await sealJson(cipher, { op: 'wellKnown' }) });
  await drained(client);
  assert.deepEqual(ws.sent.at(-1), { t: 'pairReply', ref: 1, error: 'stale' }, 'a sender that is no key fingerprint is refused');
  const sealed = await toBox(box, PAIR_INFO);
  ws.frame({ t: 'pair', ref: 2, from: 'c'.repeat(64), src: '0123456789abcdef', e: sealed.e, c: await sealJson(sealed.cipher, { op: 'wellKnown' }) });
  await drained(client);
  for (let i = 0; i < 50 && !ws.sent.some((frame) => frame.ref === 2); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(typeof ws.sent.find((frame) => frame.ref === 2)?.c, 'string', 'the reply goes back sealed');
  assert.deepEqual(pairs, [{ from: 'c'.repeat(64), source: '0123456789abcdef' }]);
  client.stop();
});

test('0.3.68: a pairing answer too long for the server goes back as a short refusal and is logged; so are a dropped frame and an answer without its connection', async () => {
  const keys = generateEd25519();
  const sockets: FakeWs[] = [];
  const timers = manualTimers();
  const warned: string[] = [];
  let reply: unknown;
  let hold: Promise<void> = Promise.resolve();
  const client = new RelayClient({
    identity: { publicKey: rawPublic(keys.publicKey), sign: (data) => signEd25519(keys.privateKey, data) }, timers, random: () => 0.5,
    log: { ...silentLog, warn: (message: string) => { warned.push(message); } } as typeof silentLog,
    socket: () => { const ws = new FakeWs(); sockets.push(ws); return ws as unknown as WebSocket; },
    events: { changed: () => undefined, presence: () => undefined, incoming: () => undefined, pair: async () => { await hold; return reply; } },
  });
  client.configure('ws://127.0.0.1:9');
  const start = async (ws: FakeWs) => { ws.frame({ t: 'challenge', v: 1, n: 'n' }); ws.frame({ t: 'ready', fp: 'me', online: [] }); await drained(client); };
  await start(sockets[0]);
  const box = sockets[0].sent[0].box as string;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
  const ask = async (ws: FakeWs, ref: number) => {
    const { e, cipher } = await toBox(box, PAIR_INFO);
    ws.frame({ t: 'pair', ref, from: 'c'.repeat(64), src: '0123456789abcdef', e, c: await sealJson(cipher, { op: 'pair' }) });
    await drained(client);
    await settle();
    const frame = ws.sent.find((sent) => sent.ref === ref);
    return { bytes: JSON.stringify(frame ?? '').length, value: frame && await openJson(cipher, frame.c) as Record<string, unknown> };
  };
  reply = { ok: true, grant: 'x'.repeat(12_185) }; // the longest that fits, umlauts counted as bytes
  const fits = await ask(sockets[0], 1);
  assert.ok(fits.bytes <= 16_384 && fits.bytes > 16_300, `${fits.bytes}`);
  assert.deepEqual(fits.value, reply);
  assert.deepEqual(warned, []);
  for (const long of ['x'.repeat(12_300), 'ü'.repeat(6_200)]) {
    reply = { ok: true, grant: long };
    const refused = await ask(sockets[0], 2);
    assert.equal(refused.value?.ok, false);
    assert.match((refused.value?.error as { message: string }).message, /too long for the meeting server/);
    assert.deepEqual(warned.splice(0), ['pairing answer not sent: too long for the meeting server']);
    sockets[0].sent.length = 0;
  }
  sockets[0].frame({ t: 'error', code: 'bad_request' });
  await drained(client);
  assert.deepEqual(warned.splice(0), ['the meeting server dropped a message of this PC']);

  reply = { ok: true };
  let go = () => undefined as void;
  hold = new Promise((resolve) => { go = resolve; });
  assert.equal((await ask(sockets[0], 3)).value, undefined, 'it waits for a person');
  sockets[0].terminate();
  timers.fire(1_000);
  await start(sockets[1]);
  go();
  await settle();
  assert.equal(sockets[1].sent.some((frame) => frame.t === 'pairReply'), false, 'a ref of the old connection is not answered on the new one');
  assert.deepEqual(warned, ['pairing answer not sent: the meeting server connection ended']);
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
  ws.frame({ t: 'ready', fp: 'me', online: [{ fp, box, boxSig: forged }] });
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
  next.frame({ t: 'ready', fp: 'me', online: [] });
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
    ws.frame({ t: 'ready', fp: 'me', online: [] });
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
  ws.frame({ t: 'ready', fp: 'me', online: [] });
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
  sockets[0].frame({ t: 'ready', fp: 'x', online: [] });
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
  sockets[0].frame({ t: 'ready', fp: 'x', online: [] });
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

test('a pairing message is answered once, however its key is spelled; a box that took its fill gets a successor with the next hello', async () => {
  const { client, sockets, timers, pairs } = setup();
  client.configure('ws://127.0.0.1:9');
  const start = async (ws: FakeWs) => { ws.frame({ t: 'challenge', v: 1, n: 'n' }); ws.frame({ t: 'ready', fp: 'me', online: [] }); await drained(client); return ws.sent[0].box as string; };
  const answerTo = async (ws: FakeWs, ref: number, e: string, c: string) => {
    ws.frame({ t: 'pair', ref, from: 'c'.repeat(64), src: '0123456789abcdef', e, c });
    await drained(client);
    for (let i = 0; i < 50 && !ws.terminated && !ws.sent.some((frame) => frame.ref === ref); i++) await new Promise((resolve) => setTimeout(resolve, 5));
    return ws.sent.find((frame) => frame.ref === ref);
  };
  const message = async (box: string) => { const { e, cipher } = await toBox(box, PAIR_INFO); return { e, c: await sealJson(cipher, { op: 'wellKnown' }) }; };
  const box = await start(sockets[0]);
  const one = await message(box);
  assert.equal(typeof (await answerTo(sockets[0], 1, one.e, one.c))?.c, 'string');
  assert.deepEqual(await answerTo(sockets[0], 2, one.e, one.c), { t: 'pairReply', ref: 2, error: 'stale' }, 'the same message again');
  assert.deepEqual(await answerTo(sockets[0], 3, `${one.e}=`, one.c), { t: 'pairReply', ref: 3, error: 'stale' }, 'the same key, written differently');
  assert.equal(pairs.length, 1);
  const spoiled = await message(box);
  assert.deepEqual(await answerTo(sockets[0], 4, spoiled.e, one.c), { t: 'pairReply', ref: 4, error: 'stale' }, 'does not open');
  assert.equal(typeof (await answerTo(sockets[0], 5, spoiled.e, spoiled.c))?.c, 'string', 'what never opened did not use up its key');

  (client as unknown as { taken: TakenKeys }).taken = new TakenKeys(1);
  const last = await message(box);
  const over = await message(box);
  assert.equal(typeof (await answerTo(sockets[0], 6, last.e, last.c))?.c, 'string');
  await answerTo(sockets[0], 7, over.e, over.c);
  assert.equal(sockets[0].terminated, true, 'a full box ends its connection');
  assert.equal(pairs.length, 3, 'and answers nothing more');
  for (const ms of timers.delays()) timers.fire(ms);
  assert.equal(sockets.length, 2);
  const next = await start(sockets[1]);
  assert.notEqual(next, box, 'the new connection brings a new box');
  assert.deepEqual(await answerTo(sockets[1], 8, last.e, last.c), { t: 'pairReply', ref: 8, error: 'stale' }, 'an old message does not open at it');
  const fresh = await message(next);
  assert.equal(typeof (await answerTo(sockets[1], 9, fresh.e, fresh.c))?.c, 'string');
  assert.equal(pairs.length, 4);
  client.stop();
});
