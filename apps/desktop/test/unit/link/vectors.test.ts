// The link wire's vectors (test/link-vectors/link-v1.json, identity-sync P3): the file was written from the desktop code
// before the link core (node:crypto, commit 2a8b9dfe); the link core (shared/link, WebCrypto – the runtime's and the
// iPhone web app's one implementation) run with the same fixed inputs gives exactly the same bytes, and opens the other
// side's frames from the file. Android checks the same file (apps/android/test/relay/LinkVectorsTest.java), Swift its
// embedded copy (apps/ios/Tests/CoreTests/DesktopVectors.swift).
// Owns: these assertions. Never: a network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { linkVectors, vectorsText, VECTORS_FILE, fixed, signerOf, INPUT } from '../../link-vectors/make.ts';
import { fromHex, until } from './helpers.ts';
import { SecureChannel, type Wire } from '../../../src/shared/link/channel.ts';
import { Tunnel } from '../../../src/shared/link/tunnel.ts';
import { CounterCipher, fromSender, newBox, openJson } from '../../../src/shared/link/seal.ts';
import { dial } from '../../../src/shared/link/dial.ts';
import { fromUtf8 } from '../../../src/shared/bytes.ts';
import { LINK_PROTOCOL } from '../../../src/shared/api/protocol.ts';

type Row = { hex: string; plain: string };
const committed = JSON.parse(readFileSync(VECTORS_FILE, 'utf8')) as Record<string, Record<string, unknown>>;
const h = committed.handshake;
const s = committed.seal;
const t = committed.tunnel;

test('the link core gives exactly the committed vectors (regenerate with node test/link-vectors/make.ts)', async () => {
  assert.equal(vectorsText(await linkVectors()), readFileSync(VECTORS_FILE, 'utf8'));
});

test('dial() writes the vector hello and auth and opens the PC\'s frames from the file', async () => {
  const texts: string[] = [];
  const frames: Uint8Array[] = [];
  let deliver: ((data: Uint8Array, isText: boolean) => void)[] = [];
  const wire: Wire = {
    send: (data) => {
      if (typeof data !== 'string') { frames.push(data); return; }
      texts.push(data);
      if (texts.length === 1) setImmediate(() => deliver.forEach((l) => l(Buffer.from(h.welcome as string), true)));
    },
    close() { throw new Error('closed'); }, onMessage: (l) => { deliver.push(l); }, onClose() {},
  };
  const phone = signerOf(INPUT.phoneSeed, INPUT.phoneId);
  const channel = await dial(wire, phone, { expect: (pub) => Buffer.from(pub).toString('hex') === h.pcPublic, fresh: fixed([INPUT.phoneEph], [INPUT.nonce]) });
  // the vector's hello is the phone's (p: FRAMES_PROTOCOL); a PC's dial() names LINK_PROTOCOL – only `p` differs, the key order is the same
  assert.deepEqual(texts, [JSON.stringify({ ...JSON.parse(h.hello as string), p: LINK_PROTOCOL }), h.auth]);
  assert.equal(channel.peerVersion.app, '0.3.24');
  const got: unknown[] = [];
  channel.onMessage((message) => got.push(message));
  for (const row of h.fromPc as Row[]) deliver.forEach((l) => l(fromHex(row.hex), false));
  await until(() => got.length === 2);
  assert.deepEqual(got.map((m) => JSON.stringify(m)), (h.fromPc as Row[]).map((row) => row.plain));
  for (const row of h.fromPhone as Row[]) await channel.send(JSON.parse(row.plain));
  assert.deepEqual(frames.map((f) => Buffer.from(f).toString('hex')), (h.fromPhone as Row[]).map((row) => row.hex));
  deliver = [];
});

test('a replayed or reordered frame ends the channel', async () => {
  const listeners: Array<(data: Uint8Array, isText: boolean) => void> = [];
  let closed = 0;
  const wire: Wire = { send() {}, close: () => { closed++; }, onMessage: (l) => { listeners.push(l); }, onClose() {} };
  const keys = { send: fromHex(h.serverToClientKey as string), receive: fromHex(h.clientToServerKey as string) };
  const channel = new SecureChannel(wire, keys, { id: 'phone', pub: new Uint8Array(32), version: { p: 2 } });
  const got: unknown[] = [];
  channel.onMessage((message) => got.push(message));
  const [first] = h.fromPhone as Row[];
  listeners.forEach((l) => l(fromHex(first.hex), false));
  listeners.forEach((l) => l(fromHex(first.hex), false));
  await until(() => channel.closed);
  assert.equal(channel.closed, true);
  assert.equal(closed, 1);
});

test('the owner of a box opens the vector\'s sealed pairing request; the tunnel opens the PC\'s frames from the file', async () => {
  const box = await newBox(fixed([INPUT.box]));
  assert.equal(box.pub, s.boxPublic);
  const owner = (await fromSender(box, s.openerPublic, s.info as string))!;
  assert.equal(JSON.stringify(await openJson(owner, s.requestSealed)), s.requestPlain);
  const frames: Uint8Array[] = [];
  const tunnel = new Tunnel(t.tid as number, 'pc', { send: (frame) => { frames.push(frame); }, close() {} }, new CounterCipher(fromHex(t.toOwnerKey as string), fromHex(t.toOpenerKey as string)));
  const got: string[] = [];
  tunnel.onMessage((data, isText) => { if (isText) got.push(fromUtf8(data)); });
  for (const frame of t.fromPcFrames as string[]) tunnel.receive(fromHex(frame));
  await until(() => got.length === 1);
  assert.deepEqual(got, [t.textFromPcPlain]);
});
