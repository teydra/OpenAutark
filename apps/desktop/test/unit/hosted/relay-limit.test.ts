// Konrad #1425 (02.12.2026): the iPhone web app's meeting-server link (ui/hosted/relay.ts) hears the server's daily limit
// in all three ways the server says it (services/remote-relay relay.ts): a refused request (error 'quota'), a tunnel opened
// as a signalling tunnel only (opened held 'quota') and a tunnel it closed with 'quota'; a full tunnel clears it. The shell
// (hosted/shell.ts, AutarkHosted.limit) then names the limit and its end – the next 00:00 UTC at the latest
// (shared/model/relay.ts relayLimitEnds) – in the PC UI's away line (shell/connection-line.ts).
// Owns: these assertions. Never: a real socket, server or phone – a fake WebSocket that answers like the server.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relayLimitEnds } from '../../../src/shared/model/relay.ts';
import { b64url, utf8 } from '../../../src/shared/bytes.ts';
import { fingerprint, newDeviceKey, sign } from '../../../src/shared/link/index.ts';
import { LIMIT_REFUSED, RelayLink, type WsLike } from '../../../src/ui/hosted/relay.ts';
import { hostedLimit } from '../../../src/ui/pwa/hosted.ts';

type Frame = Record<string, unknown>;

/** A WebSocket that plays the meeting server: `answer` replies to each JSON frame the link sends. */
class FakeServer implements WsLike {
  binaryType = 'blob';
  readyState = 1;
  bufferedAmount = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  answer: (frame: Frame) => Frame | undefined = () => undefined;
  readonly online: Frame[] = [];
  send(data: string | Uint8Array): void {
    if (typeof data !== 'string') return;
    const frame = JSON.parse(data) as Frame;
    if (frame.t === 'hello') { this.push({ t: 'ready', online: this.online }); return; }
    const reply = this.answer(frame);
    if (reply) this.push({ ...reply, ref: frame.ref });
  }
  push(frame: Frame): void { setTimeout(() => this.onmessage?.({ data: JSON.stringify(frame) }), 0); }
  close(): void { this.readyState = 3; }
}

async function linked(): Promise<{ server: FakeServer; link: RelayLink; seen: (number | null)[]; fp: string }> {
  const pc = await newDeviceKey();
  const fp = await fingerprint(pc.pub);
  const box = b64url(new Uint8Array(32).fill(9));
  const server = new FakeServer();
  server.online.push({ fp, box, boxSig: b64url(await sign(pc.privateKey, utf8(`wf-relay-v1|box|${box}`))) });
  const seen: (number | null)[] = [];
  const link = new RelayLink({
    key: await newDeviceKey(), pins: new Map([[fp, pc.pub]]), socket: () => { server.push({ t: 'challenge', n: 'nonce-1' }); return server; }, // only now: connect() makes its box first, an earlier challenge finds no listener
    events: { presence: () => undefined, down: () => undefined, limit: (at) => seen.push(at) },
  });
  const connected = link.connect('wss://meet.invalid');
  await connected;
  return { server, link, seen, fp };
}

test('a refused request for the daily limit says so in words and tells the shell when it was seen', async () => {
  const { server, link, seen } = await linked();
  server.answer = () => ({ t: 'error', code: 'quota' });
  const before = Date.now();
  await assert.rejects(link.find('123456789'), (error: Error) => error.message === LIMIT_REFUSED);
  assert.equal(seen.length, 1);
  assert.ok(typeof seen[0] === 'number' && seen[0] >= before);
  assert.equal(await link.probe(), true, 'still an answer: the meeting server is reachable');
  server.answer = () => ({ t: 'error', code: 'busy' });
  await assert.rejects(link.find('123456789'), /The meeting server refused this \(busy\)\./, 'another refusal keeps its code');
  assert.equal(seen.length, 2, 'only the probe’s quota answer added one');
  link.close();
});

test('a signalling tunnel only, or a tunnel closed for the limit, is the limit; a full tunnel ends it', async () => {
  const { server, link, seen, fp } = await linked();
  server.answer = (frame) => (frame.t === 'open' ? { t: 'opened', tid: 1, held: 'quota' } : undefined);
  await link.open(fp);
  assert.equal(typeof seen.at(-1), 'number', 'held: quota');
  server.answer = (frame) => (frame.t === 'open' ? { t: 'opened', tid: 2 } : undefined);
  await link.open(fp);
  assert.equal(seen.at(-1), null, 'a full tunnel again');
  server.push({ t: 'closed', tid: 2, code: 'quota' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(typeof seen.at(-1), 'number', 'closed: quota');
  server.push({ t: 'closed', tid: 1 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(seen.length, 3, 'a plain close says nothing about the limit');
  link.close();
});

test('the limit ends at the next 00:00 UTC at the latest; the shell gives it to the PC UI only while it holds', () => {
  assert.equal(relayLimitEnds(Date.UTC(2026, 11, 2, 23, 59, 30)), Date.UTC(2026, 11, 3));
  assert.equal(relayLimitEnds(Date.UTC(2026, 11, 2, 0, 0, 0)), Date.UTC(2026, 11, 3));
  const now = Date.UTC(2026, 11, 2, 20);
  const g = globalThis as { autarkHosted?: unknown };
  try {
    assert.equal(hostedLimit(now), null, 'no shell');
    g.autarkHosted = { v: 1, base: '/app/' };
    assert.equal(hostedLimit(now), null, 'an older shell without limit()');
    g.autarkHosted = { v: 1, base: '/app/', limit: () => Date.UTC(2026, 11, 3) };
    assert.equal(hostedLimit(now), Date.UTC(2026, 11, 3));
    assert.equal(hostedLimit(Date.UTC(2026, 11, 3, 0, 0, 1)), null, 'over');
    g.autarkHosted = { v: 1, base: '/app/', limit: () => undefined };
    assert.equal(hostedLimit(now), null, 'none holds');
  } finally {
    delete g.autarkHosted;
  }
});
