// Sealing to a box key and the relay tunnel framing (the link core's seal.ts and tunnel.ts, shared/link – identity-sync
// P3; the runtime's relay client uses them): both directions open, tampering/wrong keys fail, box
// keys need the device key's signature, large messages are split into relay-sized chunks and joined again, text frames
// never travel in the clear, closing tells the relay once, nothing big is held before the other end proved it holds
// the tunnel keys and was answered, the frames held for an undecided device stay few and small (held-socket.ts), and a
// refused device hears why before the tunnel ends (5.1.19).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptSecure, connectSecure } from '../../../src/runtime/devices/channel.ts';
import { b64url, fingerprintOf, generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { HeldSocket } from '../../../src/runtime/devices/rendezvous/held-socket.ts';
import { PAIR_INFO, RefusedError, TUNNEL_INFO, TakenKeys, boxSigned, boxText, fromSender, newBox, openJson, sealJson, toBox, CHUNK, HEADER, MAX_TEXT, Tunnel } from '../../../src/shared/link/index.ts';
import { randomBytes } from 'node:crypto';
import { until } from '../link/helpers.ts';

const text = (data: Uint8Array) => Buffer.from(data).toString('utf8');

test('a sealed message opens only for the box owner, the reply only for the sender; box keys must be signed', async () => {
  const owner = await newBox();
  const { e, cipher } = await toBox(owner.pub, PAIR_INFO);
  const sealed = await sealJson(cipher, { kind: 'remote1', name: 'Laptop' });
  assert.ok(!Buffer.from(sealed, 'base64url').toString('latin1').includes('Laptop'), 'no plain text on the wire');
  const opened = (await fromSender(owner, e, PAIR_INFO))!;
  assert.deepEqual(await openJson(opened, sealed), { kind: 'remote1', name: 'Laptop' });
  assert.deepEqual(await openJson(cipher, await sealJson(opened, { ok: true })), { ok: true }, 'the reply goes back with the other key');
  assert.equal(await openJson((await fromSender(await newBox(), e, PAIR_INFO))!, sealed), undefined, 'another box cannot open it');
  assert.equal(await openJson((await fromSender(owner, e, TUNNEL_INFO))!, sealed), undefined, 'keys are bound to their purpose');
  const tampered = Buffer.from(sealed, 'base64url');
  tampered[2] ^= 1;
  assert.equal(await openJson((await fromSender(owner, e, PAIR_INFO))!, b64url(tampered)), undefined);
  assert.equal(await fromSender(owner, 'short', PAIR_INFO), undefined);

  const device = generateEd25519();
  const pub = b64url(rawPublic(device.publicKey));
  const sig = b64url(signEd25519(device.privateKey, Buffer.from(boxText(owner.pub))));
  assert.equal(await boxSigned(pub, owner.pub, sig), true);
  assert.equal(await boxSigned(pub, (await newBox()).pub, sig), false, 'a swapped box key fails');
  assert.equal(await boxSigned(b64url(rawPublic(generateEd25519().publicKey)), owner.pub, sig), false, 'another device key fails');
});

async function pair() {
  const owner = await newBox();
  const { e, cipher } = await toBox(owner.pub, TUNNEL_INFO);
  const wire: { a: Uint8Array[]; b: Uint8Array[]; closes: string[] } = { a: [], b: [], closes: [] };
  const a = new Tunnel(7, 'fp-b', { send: (frame) => { wire.a.push(frame); }, close: () => { wire.closes.push('a'); } }, cipher);
  const b = new Tunnel(7, 'fp-a', { send: (frame) => { wire.b.push(frame); }, close: () => { wire.closes.push('b'); } }, (await fromSender(owner, e, TUNNEL_INFO))!);
  return { a, b, wire };
}

test('tunnel frames: large binary messages are chunked and joined, text is sealed, close is told once', async () => {
  const { a, b, wire } = await pair();
  const got: Array<{ data: string; text: boolean }> = [];
  b.onMessage((data, isText) => got.push({ data: isText ? text(data) : `bin:${data.length}:${data[data.length - 1]}`, text: isText }));
  a.send('{"t":"hello","id":"dev_secret"}'); // the handshake always starts with text
  const big = Buffer.alloc(200_000, 3);
  a.send(big); // never overtakes the sealed text before it
  await until(() => wire.a.length === 1 + Math.ceil(big.length / CHUNK));
  assert.ok(!Buffer.from(wire.a[0]).toString('latin1').includes('dev_secret'), 'handshake text is sealed for the relay');
  const chunks = wire.a.slice(1);
  assert.ok(chunks.every((frame) => frame.length <= HEADER + CHUNK && Buffer.from(frame).readUInt32BE(0) === 7));
  assert.deepEqual(chunks.map((frame) => frame[4]), [2, 2, 2, 0], 'MORE on all but the last chunk');
  b.receive(wire.a.shift()!);
  await until(() => got.length === 1);
  b.send('{"t":"welcome"}'); // the other end proved it holds the keys and this one took it up: now a big message may come
  for (const frame of wire.a.splice(0)) b.receive(frame);
  await until(() => got.length === 2);
  assert.deepEqual(got, [{ data: '{"t":"hello","id":"dev_secret"}', text: true }, { data: 'bin:200000:3', text: false }]);

  let closed = 0;
  a.onClose(() => closed++);
  a.close();
  a.close();
  a.ended();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, 1);
  assert.deepEqual(wire.closes, ['a']);
  a.send('after close');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(wire.a.length, 0, 'nothing is sent after close');

  const forged = Buffer.concat([Buffer.from([0, 0, 0, 7, 1]), Buffer.alloc(40, 9)]);
  b.receive(forged);
  await until(() => b.closed);
  assert.equal(b.closed, true, 'a text frame that does not open ends the tunnel');
});

test('a relay cannot make a tunnel hold much: binary before the other end proved its keys, or big text, ends it', async () => {
  const frame = (flags: number, size: number) => { const out = Buffer.alloc(HEADER + size, 1); out.writeUInt32BE(7, 0); out[4] = flags; return out; };
  const early = (await pair()).b;
  early.receive(frame(2, CHUNK)); // MORE, binary, before any sealed text
  assert.equal(early.closed, true, 'binary before the handshake ends the tunnel');

  const flood = (await pair()).b;
  for (let index = 0; index < 3 && !flood.closed; index++) flood.receive(frame(1 | 2, 8 * 1024)); // TEXT | MORE
  assert.equal(flood.closed, true, 'text beyond 16 KiB ends it (nothing is reassembled up to 8 MiB)');

  const { a, b, wire } = await pair();
  a.send('x'.repeat(MAX_TEXT + 1));
  await until(() => wire.a.length > 0);
  for (const sent of wire.a.splice(0)) b.receive(sent);
  assert.equal(b.closed, true, 'even a genuine text message over the limit');
});

test('a tunnel takes binary only once this end answered the other: before that a proven end cannot make it hold much', async () => {
  const undecided = await pair();
  const heard: number[] = [];
  undecided.b.onMessage((data) => heard.push(data.length));
  undecided.a.send('{"t":"hello"}');
  undecided.a.send(Buffer.alloc(CHUNK * 3, 5));
  await until(() => undecided.wire.a.length === 4);
  undecided.b.receive(undecided.wire.a.shift()!);
  await until(() => heard.length === 1);
  undecided.b.receive(undecided.wire.a.shift()!);
  assert.equal(undecided.b.closed, true, 'binary for a device that was not answered yet ends the tunnel');
  assert.deepEqual([heard, undecided.wire.closes], [[13], ['b']]);

  const inOneTick = await pair(); // the binary frame is there before the text in front of it opened
  inOneTick.a.send('{"t":"hello"}');
  inOneTick.a.send(Buffer.alloc(10, 5));
  await until(() => inOneTick.wire.a.length === 2);
  for (const frame of inOneTick.wire.a.splice(0)) inOneTick.b.receive(frame);
  await until(() => inOneTick.b.closed);

  const answered = await pair(); // the control: the same frames after an answer
  const got: number[] = [];
  answered.b.onMessage((data) => { got.push(data.length); if (got.length === 1) answered.b.send('{"t":"welcome"}'); });
  answered.a.send('{"t":"hello"}');
  answered.a.send(Buffer.alloc(CHUNK * 3, 5));
  await until(() => answered.wire.a.length === 4);
  for (const frame of answered.wire.a.splice(0)) { answered.b.receive(frame); await until(() => got.length > 0); }
  await until(() => got.length === 2);
  assert.deepEqual([got, answered.b.closed], [[13, CHUNK * 3], false]);
});

test('the first frames of a device nobody listens to yet are held in order, few and small; more end the tunnel', () => {
  const line = () => {
    const told: { more?: (data: Uint8Array, isText: boolean) => void; closes: number } = { closes: 0 };
    const held = new HeldSocket({ send() {}, close: () => { told.closes++; }, onClose() {}, onMessage: (listener) => { told.more = listener; } });
    return { held, told };
  };
  const good = line();
  good.held.start(Buffer.from('0'), true);
  for (let index = 1; index < 8; index++) good.told.more!(Buffer.from(String(index)), true);
  const heard: string[] = [];
  good.held.onMessage((data) => heard.push(text(data)));
  good.told.more!(Buffer.alloc(MAX_TEXT * 4, 56), false); // somebody listens now: nothing is held any more
  assert.deepEqual([heard.slice(0, 8), heard[8].length, good.told.closes], [['0', '1', '2', '3', '4', '5', '6', '7'], MAX_TEXT * 4, 0]);

  const many = line();
  many.held.start(Buffer.from('0'), true);
  for (let index = 1; index < 8; index++) many.told.more!(Buffer.from('x'), true);
  assert.equal(many.told.closes, 0);
  for (let index = 0; index < 100; index++) many.told.more!(Buffer.from('x'), true);
  const late: string[] = [];
  many.held.onMessage((data) => late.push(text(data)));
  assert.deepEqual([many.told.closes, late], [1, []], 'the ninth frame ends it once, and nothing of it is handed on');

  const big = line();
  big.held.start(Buffer.alloc(MAX_TEXT / 2, 1), true);
  big.told.more!(Buffer.alloc(MAX_TEXT / 2, 1), true);
  assert.equal(big.told.closes, 0);
  big.told.more!(Buffer.alloc(1), true);
  assert.equal(big.told.closes, 1, 'together they stay within one handshake message');
});

test('the peer channel runs over a tunnel; messages right behind the handshake reach the listeners', async () => {
  const owner = await newBox();
  const { e, cipher } = await toBox(owner.pub, TUNNEL_INFO);
  const sides: { a?: Tunnel; b?: Tunnel } = {};
  // Synchronous delivery: the relay hands several frames over in one tick.
  sides.a = new Tunnel(1, 'b', { send: (frame) => sides.b!.receive(frame), close: () => sides.b!.ended() }, cipher);
  sides.b = new Tunnel(1, 'a', { send: (frame) => sides.a!.receive(frame), close: () => sides.a!.ended() }, (await fromSender(owner, e, TUNNEL_INFO))!);
  const signer = (deviceId: string) => {
    const keys = generateEd25519();
    return { deviceId, publicKey: rawPublic(keys.publicKey), sign: (data: Uint8Array) => signEd25519(keys.privateKey, data) };
  };
  const client = signer('dev_client00000');
  const server = signer('dev_server00000');
  const accepted = acceptSecure(sides.b, server, () => 'dev_client00000');
  const dialed = await connectSecure(sides.a, client, fingerprintOf(server.publicKey));
  void dialed.send({ n: 1 });
  void dialed.send({ n: 2 });
  const channel = await accepted;
  const got: unknown[] = [];
  channel.onMessage((message) => got.push(message));
  await until(() => got.length === 2); // the backlog goes out to every listener of the run that registered
  assert.deepEqual(got, [{ n: 1 }, { n: 2 }]);
  void channel.send({ back: true });
  const back: unknown[] = [];
  dialed.onMessage((message) => back.push(message));
  await until(() => back.length === 1);
  assert.deepEqual(back, [{ back: true }]);
});

test('5.1.19: a refused device hears the reason through a tunnel, where the text is sealed first and a close would overtake it', async () => {
  const owner = await newBox();
  const { e, cipher } = await toBox(owner.pub, TUNNEL_INFO);
  const sides: { a?: Tunnel; b?: Tunnel } = {};
  sides.a = new Tunnel(1, 'b', { send: (frame) => sides.b!.receive(frame), close: () => sides.b!.ended() }, cipher);
  sides.b = new Tunnel(1, 'a', { send: (frame) => sides.a!.receive(frame), close: () => sides.a!.ended() }, (await fromSender(owner, e, TUNNEL_INFO))!);
  const signer = (deviceId: string) => {
    const keys = generateEd25519();
    return { deviceId, publicKey: rawPublic(keys.publicKey), sign: (data: Uint8Array) => signEd25519(keys.privateKey, data) };
  };
  const server = signer('dev_server00000');
  const refused = acceptSecure(sides.b, server, () => undefined, undefined, () => ({ removed: { at: 5 } })).catch((error: unknown) => error);
  const heard = await connectSecure(sides.a, signer('dev_client00000'), fingerprintOf(server.publicKey)).catch((error: unknown) => error);
  assert.ok(heard instanceof RefusedError, String(heard));
  assert.deepEqual(heard.said.removed, { at: 5 });
  assert.match(String(await refused), /Unknown device/);
  assert.deepEqual([sides.a.closed, sides.b.closed], [true, true]);
});

test('a box takes each sender key once, in every spelling, and forgets none; full, it takes no more', () => {
  const key = () => b64url(randomBytes(32));
  const taken = new TakenKeys();
  const first = b64url(new Uint8Array(32)); // 43 characters, the last one with two spare bits: 'A' = 'B'
  assert.equal(taken.take(first), 'first');
  for (const same of [first, `${first}=`, `${first.slice(0, -1)}B`]) assert.equal(taken.take(same), 'again', same);
  for (let i = 1; i < 20_000; i++) assert.equal(taken.take(key()), 'first');
  assert.equal(taken.take(key()), 'full');
  assert.equal(taken.take(first), 'again', 'the first is still known');
});
