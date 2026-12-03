// The iPhone web app's registration at the meeting server (src/ui/hosted/relay.ts, identity-sync P5) against a scripted
// server socket: the hello is protocol 2 with the certificate, this phone's user and no removals only when the server's
// challenge says max 2 and the page holds a certificate – else protocol 1 as before; a re-enrolled phone tells a server of
// protocol 2 its certificate in an update. Presence by company: a device the server shows with its key and certificate is
// taken when the key is its fingerprint's, its box is signed by that key and the company key signed the certificate –
// not another company's, not a key that is not the fingerprint's; pinned PCs come first, a skipped one is passed over.
// Owns: these assertions. Never: a real server (pair-flow.test.ts, company-reach.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b64url, random, utf8 } from '../../../src/shared/bytes.ts';
import { certText, type Cert } from '../../../src/shared/company/index.ts';
import { boxText, fingerprint, newDeviceKey, sign, type DeviceKey } from '../../../src/shared/link/index.ts';
import { NO_ANSWER, RelayLink, type RelayCompany, type WsLike } from '../../../src/ui/hosted/relay.ts';
import { until } from './rig.ts';

type Frame = Record<string, unknown>;

class ScriptedSocket implements WsLike {
  binaryType = '';
  readyState = 1;
  bufferedAmount = 0;
  readonly sent: Frame[] = [];
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  send(data: string | Uint8Array): void { if (typeof data === 'string') this.sent.push(JSON.parse(data) as Frame); }
  close(): void { this.onclose?.({ code: 1000 }); }
  server(frame: Frame): void { this.onmessage?.({ data: JSON.stringify(frame) }); }
}

async function certFor(company: DeviceKey, device: number, user: number, key: Uint8Array): Promise<Cert> {
  const body = { company: b64url(company.pub), device, user, key: b64url(key) };
  return { ...body, sig: b64url(await sign(company.privateKey, utf8(certText(body)))) };
}

/** A presence entry as the server sends it for a device of a company (its key, box and certificate). */
async function entry(key: DeviceKey, cert: Cert | undefined, options: { fp?: string } = {}): Promise<Frame> {
  const box = b64url(random(32));
  return { fp: options.fp ?? await fingerprint(key.pub), box, boxSig: b64url(await sign(key.privateKey, utf8(boxText(box)))), pub: b64url(key.pub), ...(cert ? { cert } : {}) };
}

/** A link registered at the scripted server; `max` – what the challenge says; the hello it sent. */
async function registered(options: { max?: number; company?: RelayCompany; pins?: Map<string, Uint8Array>; online?: Frame[] }) {
  const sockets: ScriptedSocket[] = [];
  const presence: Array<[string, boolean]> = [];
  const link = new RelayLink({
    key: await newDeviceKey(), pins: new Map([...(options.pins ?? new Map())].map(([fp, pub]) => [fp, new Uint8Array(pub)])),
    events: { presence: (fp, online) => presence.push([fp, online]), down: () => undefined }, socket: () => { const ws = new ScriptedSocket(); sockets.push(ws); return ws; },
    ...(options.company ? { company: options.company } : {}),
  });
  const connected = link.connect('ws://meeting.test');
  await until(() => sockets.length, (n) => n === 1, 'the socket');
  const ws = sockets[0];
  ws.server({ t: 'challenge', v: 1, n: 'challenge-nonce', ...(options.max ? { max: options.max } : {}) });
  await until(() => ws.sent.length, (n) => n === 1, 'the hello');
  ws.server({ t: 'ready', fp: 'f'.repeat(64), online: options.online ?? [] });
  await connected;
  return { link, ws, hello: ws.sent[0], presence };
}

test('the hello is protocol 2 with the certificate when the server says max 2 and the page holds one, else protocol 1', async () => {
  const company = await newDeviceKey();
  const phone = await newDeviceKey();
  const cert = await certFor(company, 4, 2, phone.pub);
  const pins = new Map([['a'.repeat(64), new Uint8Array(32).fill(1)]]);
  const v2 = (await registered({ max: 2, company: { cert, user: 2 }, pins })).hello;
  assert.equal(v2.t, 'hello');
  assert.equal(v2.v, 2);
  assert.deepEqual(v2.cert, cert);
  assert.deepEqual(v2.users, [2], 'this phone\'s user');
  assert.deepEqual(v2.removed, []);
  assert.deepEqual(v2.peers, ['a'.repeat(64)], 'the pins as today');
  assert.equal(v2.findable, false);
  for (const hello of [(await registered({ company: { cert, user: 2 }, pins })).hello, (await registered({ max: 2, pins })).hello]) {
    assert.equal(hello.v, 1, 'a server from before, or a page without a certificate: protocol 1');
    assert.equal('cert' in hello || 'users' in hello || 'removed' in hello, false);
    assert.deepEqual(hello.peers, ['a'.repeat(64)]);
  }
});

test('a re-enrolled phone tells a server of protocol 2 its certificate; a server from before hears nothing new', async () => {
  const company = await newDeviceKey();
  const phone = await newDeviceKey();
  const cert = await certFor(company, 4, 1, phone.pub);
  const v2 = await registered({ max: 2 });
  v2.link.setCompany({ cert, user: 1 });
  assert.deepEqual(v2.ws.sent.at(-1), { t: 'update', peers: [], cert, users: [1], removed: [] });
  const v1 = await registered({});
  v1.link.setCompany({ cert, user: 1 });
  assert.equal(v1.ws.sent.length, 1, 'only the hello');
});

test('presence by company: a device with its key and the company\'s certificate is taken; pinned PCs come first', async () => {
  const company = await newDeviceKey();
  const other = await newDeviceKey();
  const phone = await newDeviceKey();
  const [mate, stranger, liar, pinned] = await Promise.all([newDeviceKey(), newDeviceKey(), newDeviceKey(), newDeviceKey()]);
  const mateFp = await fingerprint(mate.pub);
  const pinnedFp = await fingerprint(pinned.pub);
  const { link, ws, presence } = await registered({
    max: 2, company: { cert: await certFor(company, 4, 1, phone.pub), user: 1 }, pins: new Map([[pinnedFp, pinned.pub]]),
    online: [
      await entry(stranger, await certFor(other, 2, 1, stranger.pub)), // another company's
      await entry(liar, await certFor(company, 3, 1, liar.pub), { fp: mateFp.replace(/^./, (c) => (c === 'a' ? 'b' : 'a')) }), // its key is not the fingerprint's
      await entry(mate, await certFor(company, 2, 1, mate.pub)),
    ],
  });
  assert.equal(link.firstOnline(), mateFp, 'the company\'s device, while no pinned PC is online');
  assert.deepEqual(link.mate(mateFp), mate.pub);
  assert.equal(link.mate(await fingerprint(stranger.pub)), undefined);
  assert.equal(link.firstOnline(new Set([mateFp])), undefined, 'one that gave no channel is passed over');
  ws.server({ t: 'presence', online: true, ...(await entry(pinned, undefined)) });
  await until(() => presence.length, (n) => n === 1, 'the pinned PC online');
  assert.equal(link.firstOnline(), pinnedFp, 'a pinned PC first');
  assert.equal(link.mate(pinnedFp), undefined, 'a pinned PC is no company device of this list');
  ws.server({ t: 'presence', online: false, fp: mateFp });
  ws.server({ t: 'presence', online: false, fp: pinnedFp });
  await until(() => presence.length, (n) => n === 3, 'both gone');
  assert.equal(link.firstOnline(), undefined);
  assert.equal(link.mate(mateFp), undefined);
});

test('without a certificate the page takes no company devices (protocol 1 shows only pinned PCs)', async () => {
  const company = await newDeviceKey();
  const mate = await newDeviceKey();
  const { link } = await registered({ max: 2, online: [await entry(mate, await certFor(company, 2, 1, mate.pub))] });
  assert.equal(link.firstOnline(), undefined);
});

test('a server that never says ready ends the connect with words about the server, not the code (Koppelhinweis 03.12.2026)', async () => {
  const sockets: ScriptedSocket[] = [];
  const link = new RelayLink({
    key: await newDeviceKey(), pins: new Map(), events: { presence: () => undefined, down: () => undefined },
    socket: () => { const ws = new ScriptedSocket(); sockets.push(ws); return ws; },
  });
  await assert.rejects(link.connect('ws://meeting.test', 50), (error: Error) => {
    assert.equal(error.message, NO_ANSWER);
    assert.match(error.message, /did not answer in time/);
    assert.match(error.message, /busy/);
    assert.match(error.message, /try again/);
    assert.doesNotMatch(error.message, /register|code/i, 'no jargon, no blame on the code the person typed');
    return true;
  });
  assert.equal(sockets.length, 1);
  assert.equal(link.isUp(), false);
});
