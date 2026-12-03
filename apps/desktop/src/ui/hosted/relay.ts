// The iPhone web app's one connection to Autark's meeting server (B-078 follow-up; services/remote-relay protocol v1), as
// Android's relay/RelayLink.java and the PC's rendezvous/relay-client.ts: registration with the phone's own device key
// (challenge → hello, never findable), the PCs it pins, their presence (only with a box key the PC's device key signed;
// P5: with a company certificate and a server whose challenge says `max: 2` the hello is protocol 2 – `cert`, `users`:
// this phone's user, no removals – and the server also shows every device of the company with its key and certificate,
// taken when the key is its fingerprint's and the company key signed the certificate; pinned PCs come first),
// finding the devices under a code (identity-sync P5, 30.11.2026: each with its box key signed by its key and – protocol 2 –
// its company certificate and the user `as` whose Personal ID it answers for; whether it proves the code is the caller's:
// pair.ts checks the certificate, wake.ts the helper's key), sealed pairing requests (PAIR_INFO) and tunnels it opens
// (TUNNEL_INFO, the ephemeral key signed with the phone's key). A browser cannot see WebSocket pings, so a resume asks one
// `find` as a probe instead of a watchdog; more than 16 MiB waiting in the socket's send buffer ends the tunnel that filled
// it (MAX_SEND_BUFFER). The server's text beat is echoed (identity-sync P1: inbound data for its host). identity-sync P3: the
// box key, the seal, the signed texts and the tunnel are the link core's (shared/link) – the same code as the PC's.
// Owns: this connection's frames and requests. Never: accepts tunnels, answers pairing requests, or trusts a box key its
// device's key did not sign.

import { b64url, fromB64url, readU32, utf8, type Bytes } from '../../shared/bytes.ts';
import { certOk, type Cert } from '../../shared/company/index.ts';
import { boxSigned, boxText, fingerprint, helloText, newBox, openJson, PAIR_INFO, sealJson, sign, toBox, Tunnel, TUNNEL_INFO, tunnelText, type Box, type DeviceKey } from '../../shared/link/index.ts';
import { RELAY_BEAT } from '../../shared/model/relay.ts';

const MAX_SEND_BUFFER = 16 * 1024 * 1024;

/** The few WebSocket members used here (the browser's, or Node's global one in tests). */
export interface WsLike {
  binaryType: string;
  readonly readyState: number;
  readonly bufferedAmount: number;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export type WsFactory = (url: string) => WsLike;

export const browserSocket: WsFactory = (url) => new WebSocket(url) as unknown as WsLike;

export interface RelayEvents {
  /** A pinned PC or (protocol 2) a device of my company came online (with a signed box key) or left. */
  presence(fp: string, online: boolean): void;
  /** The connection ended. */
  down(reason: string): void;
  /**
   * Konrad #1425: the server's daily tunnel budget was seen used up now (`at`: a signalling tunnel only, a refused open
   * or a tunnel it closed with 'quota'), or – null – a full tunnel opened again.
   */
  limit?(at: number | null): void;
}

/** What a person reads when the server refuses an open for its daily limit (still "refused": probe() counts it as an answer). */
/** What a person reads when the server did not register this phone in time: the cause is the server or the network, never the code typed (the same words as the Android and iOS apps). */
export const NO_ANSWER = 'The meeting server did not answer in time. It may be busy, or this connection is weak – try again in a moment.';
export const LIMIT_REFUSED ='The meeting server refused this: its daily limit for connections through it is used up.';

/** A device found under a code: its key, its box key (signed by that key), and – protocol 2 – its certificate and `as`. */
export interface Found { fp: string; pub: Bytes; box: string; cert?: unknown; as?: number }

/** P5: what protocol 2 registers – this phone's company certificate and its user (presence by company follows). */
export interface RelayCompany { cert: Cert; user: number }

type Frame = Record<string, unknown>;

export class RelayLink {
  private readonly key: DeviceKey;
  /** fingerprint → raw Ed25519 key of each pinned PC, in the order the app keeps them. */
  private pins: Map<string, Bytes>;
  private company: RelayCompany | undefined;
  /** The server speaks protocol 2 (its challenge said `max: 2`). */
  private v2 = false;
  /** P5: online devices of my company that are not pinned – key checked against the fingerprint, certificate by my company key. */
  private readonly mates = new Map<string, Bytes>();
  private readonly events: RelayEvents;
  private readonly factory: WsFactory;
  private socket: WsLike | undefined;
  private box: Box | undefined;
  private readonly boxes = new Map<string, string>();
  private readonly pending = new Map<number, (frame: Frame | undefined) => void>();
  private readonly tunnels = new Map<number, Tunnel>();
  /** Text frames of the server, handled one after another in arrival order. */
  private inbound: Promise<void> = Promise.resolve();
  private nextRef = 1;
  private ready = false;
  private down = false;

  constructor(options: { key: DeviceKey; pins: Map<string, Bytes>; events: RelayEvents; socket?: WsFactory; company?: RelayCompany }) {
    this.key = options.key;
    this.pins = new Map(options.pins);
    this.company = options.company;
    this.events = options.events;
    this.factory = options.socket ?? browserSocket;
  }

  /** Connects and registers; resolves once the meeting server said ready (presence of pinned PCs checked). */
  async connect(url: string, timeoutMs = 15_000): Promise<void> {
    this.box = await newBox();
    await new Promise<void>((resolve, reject) => {
      const settle = (error?: Error) => { clearTimeout(timer); if (error) reject(error); else resolve(); };
      const timer = setTimeout(() => { settle(new Error(NO_ANSWER)); this.close(); }, timeoutMs); // the words first: close() may fire onclose at once
      let ws: WsLike;
      try { ws = this.factory(url); } catch (error) { settle(error as Error); return; }
      this.socket = ws;
      ws.binaryType = 'arraybuffer';
      ws.onmessage = (event) => {
        if (typeof event.data === 'string') { const text = event.data; this.inbound = this.inbound.then(() => this.text(text, settle)).catch(() => undefined); }
        else if (event.data instanceof ArrayBuffer) this.binary(new Uint8Array(event.data));
      };
      ws.onclose = (event) => { settle(new Error('The meeting server is not reachable.')); this.closed(`closed ${event.code ?? ''}`.trim()); };
      ws.onerror = () => undefined; // onclose follows
    });
  }

  isUp(): boolean { return this.ready && !this.down; }

  /**
   * The first pinned PC online, in the app's order; with none, the first device of my company online that is not pinned
   * (P5 – the phone's row in the hello lets it in). `skip`: devices that gave no channel on this connection.
   */
  firstOnline(skip: ReadonlySet<string> = new Set()): string | undefined {
    for (const fp of this.pins.keys()) if (this.boxes.has(fp)) return fp;
    for (const fp of this.mates.keys()) if (this.boxes.has(fp) && !skip.has(fp)) return fp;
    return undefined;
  }

  /** The raw key of a device of my company online that is not pinned (undefined for any other). */
  mate(fp: string): Bytes | undefined { return this.pins.has(fp) ? undefined : this.mates.get(fp); }

  /** New pins (phone.pcs grew the list): the meeting server learns them without a new connection. */
  setPins(pins: Map<string, Bytes>): void {
    this.pins = new Map(pins);
    for (const fp of [...this.boxes.keys()]) if (!this.pins.has(fp) && !this.mates.has(fp)) this.boxes.delete(fp);
    this.sendJson({ t: 'update', peers: [...this.pins.keys()] });
  }

  /** P5: the phone re-enrolled – a server of protocol 2 learns its certificate without a new connection. */
  setCompany(company: RelayCompany): void {
    this.company = company;
    if (this.v2) this.sendJson({ t: 'update', peers: [...this.pins.keys()], ...this.companyFrame() });
  }

  /** The certificate, the one user answered for (this phone's) and no removals – to a server of protocol 2 only. */
  private companyFrame(): Frame {
    return this.v2 && this.company ? { cert: this.company.cert, users: [this.company.user], removed: [] } : {};
  }

  close(): void {
    const ws = this.socket;
    if (ws) { try { ws.close(1000, 'bye'); } catch { /* closing */ } }
    this.closed('closed');
  }

  // ---------------------------------------------------------------- requests

  /** The devices accepting requests under `code` whose box key their own key signed (whether one proves the code: the caller's). */
  async find(code: string, timeoutMs = 10_000): Promise<Found[]> {
    const reply = await this.ask({ t: 'find', id: code }, timeoutMs);
    const out: Found[] = [];
    for (const entry of Array.isArray(reply.entries) ? reply.entries.slice(0, 4) : []) {
      const row = entry as Frame;
      if (typeof row?.pub !== 'string') continue;
      let pub: Bytes;
      try { pub = fromB64url(row.pub); } catch { continue; }
      if (pub.length !== 32 || !(await boxSigned(pub, row.box, row.boxSig))) continue;
      out.push({ fp: await fingerprint(pub), pub, box: row.box as string, ...(row.cert !== undefined ? { cert: row.cert } : {}), ...(Number.isSafeInteger(row.as) ? { as: row.as as number } : {}) });
    }
    return out;
  }

  /** True when the meeting server still answers within `timeoutMs` (a resume probe). */
  async probe(timeoutMs = 3_000): Promise<boolean> {
    if (!this.isUp()) return false;
    try { await this.ask({ t: 'find', id: '000000000' }, timeoutMs); return true; } catch (error) {
      return /refused/.test(String((error as Error)?.message)); // an error frame is still an answer
    }
  }

  /** One sealed message to a device found under a code, and its opened reply. */
  async request(pc: Found, body: unknown, timeoutMs: number): Promise<Frame> {
    const sealed = await toBox(pc.box, PAIR_INFO);
    const reply = await this.ask({ t: 'pair', to: pc.fp, e: sealed.e, c: await sealJson(sealed.cipher, body) }, timeoutMs);
    if (typeof reply.error === 'string') throw new Error(`The meeting server could not deliver the request (${reply.error}).`);
    const opened = await openJson(sealed.cipher, reply.c);
    if (!opened || typeof opened !== 'object') throw new Error('The reply could not be opened.');
    return opened as Frame;
  }

  /** A tunnel to the pinned PC `fp`; the ephemeral key is signed with this phone's key. */
  async open(fp: string): Promise<Tunnel> {
    const box = this.boxes.get(fp);
    if (!box) throw new Error('This device is not online at the meeting server.');
    const { e, cipher } = await toBox(box, TUNNEL_INFO);
    const es = b64url(await sign(this.key.privateKey, utf8(tunnelText(e, box))));
    const reply = await this.ask({ t: 'open', to: fp, e, es }, 10_000);
    const tid = reply.tid;
    if (reply.t !== 'opened' || typeof tid !== 'number' || !Number.isInteger(tid) || tid < 0) throw new Error('The meeting server did not open a tunnel.');
    if (reply.held === 'quota') this.events.limit?.(Date.now()); // a signalling tunnel: enough to agree on a direct way, no more
    else if (reply.held === undefined) this.events.limit?.(null);
    const tunnel = new Tunnel(tid, fp, {
      send: (frame) => {
        const ws = this.socket;
        if (!ws || this.down) return;
        try { ws.send(frame); } catch { ws.close(); return; }
        if (ws.bufferedAmount > MAX_SEND_BUFFER) this.tunnels.get(tid)?.close();
      },
      close: () => { this.tunnels.delete(tid); this.sendJson({ t: 'close', tid }); },
    }, cipher);
    this.tunnels.set(tid, tunnel);
    return tunnel;
  }

  private ask(frame: Frame, timeoutMs: number): Promise<Frame> {
    if (!this.isUp()) return Promise.reject(new Error('The meeting server is not connected.'));
    const ref = this.nextRef++;
    return new Promise<Frame>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(ref); reject(new Error('The meeting server did not answer in time.')); }, timeoutMs);
      this.pending.set(ref, (reply) => {
        clearTimeout(timer);
        this.pending.delete(ref);
        if (!reply) reject(new Error('The meeting server connection ended.'));
        else if (reply.t === 'error' && reply.code === 'quota') { this.events.limit?.(Date.now()); reject(new Error(LIMIT_REFUSED)); }
        else if (reply.t === 'error') reject(new Error(`The meeting server refused this (${String(reply.code)}).`));
        else resolve(reply);
      });
      this.sendJson({ ...frame, ref });
    });
  }

  private sendJson(frame: Frame): void {
    const ws = this.socket;
    if (!ws || this.down) return;
    try { ws.send(JSON.stringify(frame)); } catch { ws.close(); }
  }

  // ---------------------------------------------------------------- frames from the server

  private async text(text: string, settle: (error?: Error) => void): Promise<void> {
    let frame: Frame;
    try { frame = JSON.parse(text) as Frame; } catch { return; }
    switch (frame?.t) {
      case 'challenge': {
        const n = frame.n;
        if (typeof n !== 'string' || n.length > 64 || !this.box) { this.close(); return; }
        const box = this.box.pub;
        const [sig, boxSig] = await Promise.all([sign(this.key.privateKey, utf8(helloText(n))), sign(this.key.privateKey, utf8(boxText(box)))]);
        this.v2 = Number(frame.max) >= 2; // P5: a server from before speaks protocol 1 only
        const company = this.companyFrame();
        this.sendJson({ t: 'hello', v: company.cert ? 2 : 1, pub: b64url(this.key.pub), sig: b64url(sig), box, boxSig: b64url(boxSig), peers: [...this.pins.keys()], findable: false, ...company });
        return;
      }
      case 'ready':
        for (const entry of Array.isArray(frame.online) ? frame.online : []) await this.seen(entry as Frame, false);
        this.ready = true;
        settle();
        return;
      case 'presence':
        if (frame.online === true) await this.seen(frame, true);
        else if (typeof frame.fp === 'string') {
          this.mates.delete(frame.fp);
          if (this.boxes.delete(frame.fp)) this.events.presence(frame.fp, false);
        }
        return;
      case 'closed': {
        if (frame.code === 'quota') this.events.limit?.(Date.now());
        const tunnel = typeof frame.tid === 'number' ? this.tunnels.get(frame.tid) : undefined;
        if (tunnel) { this.tunnels.delete(tunnel.tid); tunnel.ended(); }
        return;
      }
      case 'incoming': this.sendJson({ t: 'close', tid: frame.tid }); return; // a phone accepts no tunnels
      case 'pair': this.sendJson({ t: 'pairReply', ref: frame.ref, error: 'failed' }); return; // nobody pairs with a phone
      case RELAY_BEAT: this.sendJson({ t: RELAY_BEAT }); return; // the echo: inbound data for the server's host
      default: {
        const waiter = typeof frame?.ref === 'number' ? this.pending.get(frame.ref) : undefined;
        waiter?.(frame);
      }
    }
  }

  /** A pinned PC, or (P5) a device of my company the server shows with its key and certificate – only with a box its key signed. */
  private async seen(entry: Frame, tell: boolean): Promise<void> {
    const fp = typeof entry?.fp === 'string' ? entry.fp : undefined;
    const pinned = fp ? this.pins.get(fp) : undefined;
    const mate = fp && !pinned ? await this.mateKey(entry, fp) : undefined;
    const pub = pinned ?? mate;
    if (!fp || !pub || !(await boxSigned(pub, entry.box, entry.boxSig))) return;
    const was = this.boxes.has(fp);
    this.boxes.set(fp, entry.box as string);
    if (mate) this.mates.set(fp, mate);
    if (!was && tell) this.events.presence(fp, true);
  }

  /** The key of a device of my company: its key is its fingerprint's, its certificate is for that key and signed by my company key. */
  private async mateKey(entry: Frame, fp: string): Promise<Bytes | undefined> {
    const company = this.company?.cert.company;
    if (!company || typeof entry.pub !== 'string' || entry.pub.length > 64) return undefined;
    let pub: Bytes;
    try { pub = fromB64url(entry.pub); } catch { return undefined; }
    if (pub.length !== 32 || (await fingerprint(pub)) !== fp) return undefined;
    return (await certOk(entry.cert, entry.pub))?.company === company ? pub : undefined;
  }

  private binary(data: Uint8Array): void {
    if (data.length < 5) return;
    this.tunnels.get(readU32(data, 0))?.receive(data);
  }

  private closed(reason: string): void {
    if (this.down) return;
    this.down = true;
    this.boxes.clear();
    this.mates.clear();
    for (const waiter of [...this.pending.values()]) waiter(undefined);
    for (const tunnel of [...this.tunnels.values()]) tunnel.ended();
    this.tunnels.clear();
    this.events.down(reason);
  }
}
