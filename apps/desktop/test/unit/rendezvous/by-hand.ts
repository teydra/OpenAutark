// Test rig: the meeting server's side of the protocol spoken by hand, so a test decides frame by frame what a device is
// told – who is online with which certificate, addresses, introductions, broken frames. The device is
// built like the app builds it (the company rig's device with its real row check, and a Meeting around it).
// Owns: the rig only.

import { LocalRtc } from './local-rtc.ts';
import type { TestContext } from 'node:test';
import { once } from 'node:events';
import { WebSocketServer, type WebSocket } from 'ws';
import { b64url, fingerprintOf, fromB64url, generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { Meeting } from '../../../src/runtime/devices/rendezvous/service.ts';
import { REMOTE_KINDS } from '../../../src/runtime/remote/service.ts';
import { PAIR_INFO, boxText, fromSender, newBox, openJson, sealJson, toBox } from '../../../src/shared/link/index.ts';
import { World, settle, type Dev } from '../company/rig.ts';
import { silentLog } from '../devices/fakes.ts';

/** A key pair a test made, with a box key signed by it: what a device shows at the meeting server. */
export interface Actor {
  pub: string;
  fp: string;
  raw: Uint8Array;
  box: string;
  boxSig: string;
  sign(text: string): string;
  /** A pairing message sealed to its box key: what it says, and the seal for the reply. */
  open(e: unknown, sealed: unknown): Promise<{ body: unknown; reply(value: unknown): Promise<string> }>;
  /** Its side of the peer handshake; `rows`: what it shows in its hello. */
  signer(deviceId: string, rows?: unknown[]): { deviceId: string; publicKey: Uint8Array; sign(data: Uint8Array): Uint8Array; rows?: unknown[] };
}

export async function actor(): Promise<Actor> {
  const keys = generateEd25519();
  const raw = rawPublic(keys.publicKey);
  const box = await newBox();
  const sign = (text: string) => b64url(signEd25519(keys.privateKey, Buffer.from(text, 'utf8')));
  return {
    pub: b64url(raw), fp: fingerprintOf(raw), raw, box: box.pub, boxSig: sign(boxText(box.pub)), sign,
    open: async (e, sealed) => {
      const cipher = (await fromSender(box, e, PAIR_INFO))!;
      return { body: await openJson(cipher, sealed), reply: (value) => sealJson(cipher, value) };
    },
    signer: (deviceId, rows) => ({ deviceId, publicKey: raw, sign: (data: Uint8Array) => signEd25519(keys.privateKey, data), ...(rows ? { rows } : {}) }),
  };
}

/** The certificate `dev`'s company gives the key of `who`, as a device of its user 1. */
export const certOf = (dev: Dev, who: Pick<Actor, 'pub'>, n = 9): Record<string, unknown> => ({ ...dev.company.certFor(n, 1, who.pub) });

/** One device's connection as the server holds it. */
export class Seat {
  /** Every control frame the device sent after its hello. */
  readonly frames: Array<Record<string, unknown>> = [];
  /** The test's own answer to a frame of the device (a search, an introduction). */
  on?: (frame: Record<string, unknown>) => void;
  private readonly replies = new Map<number, (frame: Record<string, unknown>) => void>();
  readonly rtc: LocalRtc;
  private nextRef = 1;
  readonly ws: WebSocket;
  readonly hello: Record<string, unknown>;

  constructor(ws: WebSocket, hello: Record<string, unknown>, rtc: LocalRtc) { this.rtc = rtc; this.ws = ws; this.hello = hello; }

  /** The device's box key and fingerprint, as its hello gave them. */
  get box(): string { return this.hello.box as string; }
  get fp(): string { return fingerprintOf(fromB64url(this.hello.pub as string)); }

  send(frame: unknown): void { this.ws.send(typeof frame === 'string' ? frame : JSON.stringify(frame)); }

  /** "This device is online": `extra` adds or replaces fields (addrs, cert). */
  present(who: Pick<Actor, 'fp' | 'pub' | 'box' | 'boxSig'>, extra: Record<string, unknown> = {}): void {
    this.send({ t: 'presence', online: true, fp: who.fp, pub: who.pub, box: who.box, boxSig: who.boxSig, addrs: [], ...extra });
  }

  /** Offer an introduction as a peer; only the offer/answer use the WebSocket. */
  async introduce(who: { fp: string; pub: string }, sdp: string): Promise<string> {
    const ref = this.nextRef++;
    this.send({ t: 'intro', op: 'offer', ref, from: who.fp, pub: who.pub, src: '0123456789abcdef', sdp });
    const answer = await new Promise<Record<string, unknown>>((resolve) => this.replies.set(ref, resolve));
    if (answer.op !== 'answer' || typeof answer.sdp !== 'string') throw new Error('introduction refused');
    return answer.sdp;
  }

  direct(who: Actor) { return this.rtc.dial((sdp) => this.introduce(who, sdp)); }

  async pair(who: Actor, body: unknown): Promise<unknown> {
    const socket = await this.direct(who);
    try {
      const { e, cipher } = await toBox(this.box, PAIR_INFO);
      const reply = new Promise<Record<string, unknown>>((resolve) => {
        socket.onMessage((data) => resolve(JSON.parse(data.toString())));
        socket.onClose(() => resolve({ error: 'closed' }));
      });
      socket.send(JSON.stringify({ t: 'pair', e, c: await sealJson(cipher, body) }));
      const frame = await reply;
      return frame.c === undefined ? { error: frame.error } : openJson(cipher, frame.c);
    } finally { socket.close(); }
  }

  text(frame: Record<string, unknown>): void {
    this.frames.push(frame);
    this.on?.(frame);
    if (frame.t === 'intro' && frame.op !== 'offer' && typeof frame.ref === 'number') {
      this.replies.get(frame.ref)?.(frame);
      this.replies.delete(frame.ref);
    }
  }
}

export interface ByHand { rtc: LocalRtc; url: string; port: number; seats: Seat[]; seat(): Promise<Seat>; close(): Promise<void> }

/** The server: every device that connects gets a challenge and, after its hello, "ready" with nobody online. */
export async function byHand(): Promise<ByHand> {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(wss, 'listening');
  const port = (wss.address() as { port: number }).port;
  const seats: Seat[] = [];
  const rtc = new LocalRtc();
  const waiting: Array<(seat: Seat) => void> = [];
  let taken = 0;
  wss.on('connection', (ws) => {
    ws.on('error', () => undefined);
    ws.send(JSON.stringify({ t: 'challenge', v: 1, n: 'challenge-by-hand', max: 2 }));
    let seat: Seat | undefined;
    ws.on('message', (data, isBinary) => {
      if (isBinary) { ws.close(); return; }
      let frame: Record<string, unknown>;
      try { frame = JSON.parse(String(data)) as Record<string, unknown>; } catch { return; }
      if (seat) { seat.text(frame); return; }
      if (frame.t !== 'hello') return;
      seat = new Seat(ws, frame, rtc);
      seat.send({ t: 'ready', directOnly: true, fp: seat.fp, online: [] });
      seats.push(seat);
      waiting.shift()?.(seat);
    });
  });
  return {
    rtc, url: `ws://127.0.0.1:${port}`, port, seats,
    seat: () => (seats.length > taken ? Promise.resolve(seats[taken++]) : new Promise((resolve) => { taken++; waiting.push(resolve); })),
    close: async () => { for (const client of wss.clients) client.terminate(); await new Promise((resolve) => wss.close(() => resolve(undefined))); },
  };
}

/** The Meeting the app builds around a device (devices/connect.ts): its company, carried leaves, pairing requests and, with `stun`, the WebRTC way. */
export function meetingOf(dev: Dev, server: ByHand, options: { stun?: () => readonly string[] | undefined } = {}): Meeting {
  const meeting = new Meeting({
    db: dev.db, bus: dev.bus, log: silentLog, clock: dev.clock, identity: dev.identity, mesh: dev.mesh,
    remote: {
      handle: (body, from) => dev.remote.handle(body as Record<string, unknown>, from),
      wellKnown: () => dev.remote.wellKnown(),
      kinds: REMOTE_KINDS,
    },
    relayUrl: () => server.url, findable: () => dev.findable, port: () => undefined,
    company: { relay: () => dev.company.relay(), onChange: (listener) => dev.company.onChange(listener) },
    carried: ({ left, rows, told }, answered) => dev.company.takeCarried(left, rows, told, answered),
    stun: options.stun ?? (() => []), // only local candidates in tests
  });
  // The hand-written server stands in for signalling; only the RTC transport is simulated.
  server.rtc.install(meeting.relay);
  meeting.start();
  return meeting;
}

/** One set-up PC ("Alpha", the only device of its company) at a server the test speaks. `before` runs before it connects. */
export async function atServer(t: TestContext, before?: (dev: Dev, world: World) => void | Promise<void>, options: Parameters<typeof meetingOf>[2] = {}) {
  const server = await byHand();
  const world = new World();
  const dev = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  await before?.(dev, world);
  const meeting = meetingOf(dev, server, options);
  t.after(async () => { meeting.stop(); dev.mesh.close(); await server.close(); });
  const seat = await server.seat();
  await until(() => meeting.relay.state().status, (status) => status === 'connected', 'the device at the server');
  return { server, world, dev, meeting, seat };
}

/** A device of `dev`'s company with a key of its own, online at the server and taken by the device. */
export async function mateOf(dev: Dev, meeting: Meeting, seat: Seat): Promise<Actor> {
  const mate = await actor();
  seat.present(mate, { cert: certOf(dev, mate) });
  await until(() => meeting.relay.state().online, (list) => list.includes(mate.fp), 'the company device online');
  return mate;
}

export async function until<T>(read: () => T, ok: (value: T) => boolean, what: string, timeoutMs = 8_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
