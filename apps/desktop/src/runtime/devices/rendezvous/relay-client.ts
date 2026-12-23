// The one outbound WebSocket to the self-hosted meeting server (services/remote-relay) while settings.devices.relay has an
// address. Registers this PC's key (signed challenge), a per-session box key, its peer listener port (the server adds the
// address it sees this PC on) and the fingerprints of its linked devices; identity-sync P5: with a server that says
// `max: 2`, protocol 2 – also its certificate, the users it answers for and the removed fingerprints (`company`), so the
// server shows it every device of its company (their key and certificate come along) and finds it under the codes.
// Opens and accepts tunnels (the last fallback), passes sealed pairing requests for devices found by a code (find: entries
// with a box their key signed; the caller checks the certificate). Reconnects on the link pace (againIn, one-shot timers);
// a host resume probes once (nudge). The server pings and beats every 30 s (the beat is echoed); no traffic for 60 s ends
// the connection (one watchdog); a change of this PC's addresses cuts a socket whose own address left, else probes it (P1).
// P3: box key, seal and tunnel are the link core's (asynchronous WebCrypto) – the server's frames are handled strictly in
// arrival order through one queue. A malicious server can drop traffic or hand out wrong addresses (the handshake refuses
// them) but not make this PC hold much: incoming tunnels need the opener's signed ephemeral key and are capped (2 per
// device, 32 in all); a send buffer the server does not drain ends the tunnel.
// Owns: the server connection, its requests and tunnels. Never: trusts a box key that its pinned or registered device
// key did not sign, accepts a tunnel from a device neither pinned nor of my company, or logs keys.
import WebSocket from 'ws';
import type { Logger } from '../../contracts.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { NumberReply, RelayClientDeps, RelayCompany, RelayEntry, RelayPeer, RelayStatus } from './relay-shapes.ts';
import { b64url, fingerprintOf, fromB64url, verifyEd25519 } from '../keys.ts';
import type { Timers } from '../mesh.ts';
import { realTimers } from '../../flow/timers.ts';
import { PAIR_INFO, TUNNEL_INFO, Tunnel, boxSigned, boxText, fromSender, helloText, newBox, openJson, sealJson, toBox, tunnelText, type Box } from '../../../shared/link/index.ts';
import { againIn, jittered, PACE } from '../../../shared/flow/again.ts';
import { RELAY_BEAT, RELAY_WATCHDOG_MS } from '../../../shared/model/relay.ts';
import { localGone } from '../net-change.ts';
import { proxied } from '../../http/env-proxy.ts';
import { FINGERPRINT, MAX_CONTROL_BYTES, MAX_INCOMING, MAX_INCOMING_PER_PEER, MAX_SEND_BUFFER, NUMBER_TIMEOUT_MS, OPEN_TIMEOUT_MS, PROBE_MS, SOURCE_TAG, TOO_LONG, addressesOf, socketError, today } from './relay-wire.ts';

export type { NumberReply, RelayClientDeps, RelayCompany, RelayEntry, RelayEvents, RelayPeer, RelayStatus } from './relay-shapes.ts';

/** 2.1.87: through the environment's HTTP CONNECT proxy (HTTPS_PROXY, NO_PROXY – a cloud VM's only way out); none: direct as before. */
const openSocket = (url: string, log?: Logger) => new WebSocket(url, { maxPayload: 70 * 1024, handshakeTimeout: 10_000, perMessageDeflate: false, followRedirects: false, ...proxied(url, (line, fields) => log?.warn(line, fields)) });
const unavailable = (message: string) => new WorkforceError('unavailable', message);

interface Pending { expect: string; resolve(frame: Record<string, unknown>): void; reject(error: Error): void; handle: unknown }

export class RelayClient {
  private readonly deps: RelayClientDeps;
  private readonly timers: Timers;
  /** This session's box key (made once, before the first hello). */
  private readonly box: Promise<Box> = newBox();
  /** Frames of the server, handled one after another in arrival order. */
  private queue: Promise<void> = Promise.resolve();
  private url?: string;
  private ws?: WebSocket;
  private ready = false;
  private status: RelayStatus = 'off';
  private error?: string;
  private logged?: string; // the last failure reason logged: one line per new reason, not one per retry
  /** 18.11.2026: the server refused or closed a tunnel today – its daily byte budget is used up ('quota') or tunnels are
   * switched off ('off', the emergency stop). Only the fallback is gone; meeting and direct links go on. */
  private held?: { why: 'quota' | 'off'; day: string };
  private attempt = 0;
  private retry?: unknown;
  private watchdog?: unknown;
  private probe?: unknown;
  private peers = new Map<string, string>();
  private findable = false;
  private port?: number;
  /** P5: the certificate, users and removed fingerprints for protocol 2 (none: protocol 1 only). */
  private company?: RelayCompany;
  /** The server speaks protocol 2 (its challenge said `max: 2`). */
  private v2 = false;
  /** The server on this connection gives out numbers of people (My ID). */
  numbers = false;
  /** Devices online at the server (pinned, or – P5 – of my company: `mate`): key, box key and the addresses the server saw them on. */
  private present = new Map<string, { pub: string; box: string; addrs: string[]; mate?: true }>();
  private pending = new Map<number, Pending>();
  private tunnels = new Map<number, Tunnel>();
  private inbound = new Set<Tunnel>();
  /** Ephemeral keys of tunnels already accepted in this session (a replay is refused). */
  private usedKeys = new Set<string>();
  /** Pins and findable as last sent to the relay (a change before 'ready' is sent after it). */
  private announced = '';
  private nextRef = 1;
  private stopped = false;

  constructor(deps: RelayClientDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? realTimers;
  }

  state(): { status: RelayStatus; url?: string; error?: string; held?: 'quota' | 'off'; online: string[]; tunnels: string[] } {
    const held = this.held?.day === today(this.deps.now?.() ?? Date.now()) ? this.held.why : undefined;
    return { status: this.status, ...(this.url ? { url: this.url } : {}), ...(this.error ? { error: this.error } : {}), ...(held ? { held } : {}), online: [...this.present.keys()], tunnels: [...new Set([...this.tunnels.values()].map((tunnel) => tunnel.peer))] };
  }

  /** Relay address from settings (undefined/empty = off). A change reconnects at once. */
  configure(url: string | undefined): void {
    const next = url || undefined;
    if (next === this.url || this.stopped) return;
    this.url = next;
    this.disconnect();
    this.attempt = 0;
    this.error = undefined;
    this.setStatus(next ? 'connecting' : 'off');
    if (next) this.connect();
  }

  /** The linked devices this PC pins (fingerprint + key), whether it accepts requests here, its peer port and (P5) its company registration. */
  setPeers(peers: RelayPeer[], findable: boolean, port?: number, company?: RelayCompany): void {
    const next = new Map(peers.map((peer) => [peer.fp, peer.pub]));
    const same = findable === this.findable && port === this.port && JSON.stringify(company ?? null) === JSON.stringify(this.company ?? null)
      && next.size === this.peers.size && [...next].every(([fp, pub]) => this.peers.get(fp) === pub);
    if (same) return; // device events fire often; the server hears only real changes
    this.peers = next;
    this.findable = findable;
    this.port = port;
    this.company = company;
    const removed = new Set(company?.removed ?? []);
    const kept = (fp: string) => this.peers.has(fp) || (this.present.get(fp)?.mate === true && !removed.has(fp));
    for (const fp of [...this.present.keys()]) if (!kept(fp)) this.gone(fp);
    for (const tunnel of [...this.tunnels.values()]) if (!kept(tunnel.peer)) tunnel.close();
    if (this.ready) this.announce(); // a new certificate goes with the update: the server groups presence again
  }

  online(fp: string): boolean { return this.ready && this.present.has(fp); }

  /** The addresses the server saw a pinned, online PC on (tried directly before any tunnel). */
  addresses(fp: string): string[] { return this.ready ? [...(this.present.get(fp)?.addrs ?? [])] : []; }

  /** Host resume/unlock: probe a connection that may have died while asleep, or reconnect now. */
  nudge(): void {
    if (!this.url || this.stopped) return;
    if (this.ws && this.ready) {
      if (this.probe !== undefined) return;
      this.probe = this.timers.set(() => { this.probe = undefined; this.ws?.terminate(); }, PROBE_MS);
      try { this.ws.ping(); } catch { /* closing */ }
      return;
    }
    if (!this.ws) { this.cancelRetry(); this.connect(); }
  }

  /** This PC's addresses changed: a socket on an address that left this PC ends now (a reconnect ~1 s later), else a probe. */
  networkChanged(): void { if (this.ws && localGone(this.ws)) this.ws.terminate(); else this.nudge(); }

  /** Ends the connection for a new one: the server keeps what it was told (a certificate, the removed list) as long as it lasts. */
  renew(): void { if (this.ready) this.ws?.terminate(); }

  /** A tunnel to a pinned PC online here; its text frames are sealed to that PC's box key. */
  async open(fp: string): Promise<Tunnel> {
    const box = this.present.get(fp)?.box;
    if (!this.ready || !box) throw unavailable('The other PC is not online at the meeting server.');
    const { e, cipher } = await toBox(box, TUNNEL_INFO);
    const es = b64url(this.deps.identity.sign(Buffer.from(tunnelText(e, box), 'utf8')));
    const reply = await this.ask({ t: 'open', to: fp, e, es }, 'opened', OPEN_TIMEOUT_MS);
    if (reply.held === 'quota' || reply.held === 'off') this.hold(reply.held); else this.held = undefined; // held: a signalling tunnel
    const tid = reply.tid;
    if (!Number.isInteger(tid)) throw unavailable('The meeting server did not open a tunnel.');
    return this.track(new Tunnel(tid as number, fp, this.link(tid as number), cipher));
  }

  /** Devices accepting requests under this code (box key signed by its key; P5: the caller checks the certificate proves the code). */
  async find(code: string, signal?: AbortSignal): Promise<RelayEntry[]> {
    const reply = await this.ask({ t: 'find', id: code }, 'found', OPEN_TIMEOUT_MS, signal);
    const entries = Array.isArray(reply.entries) ? reply.entries.slice(0, 4) as Array<Record<string, unknown>> : [];
    const out: RelayEntry[] = [];
    for (const entry of entries) {
      if (typeof entry.pub !== 'string' || !(await boxSigned(entry.pub, entry.box, entry.boxSig))) continue;
      const as = Number.isSafeInteger(entry.as) ? { as: entry.as as number } : {};
      out.push({ fp: fingerprintOf(fromB64url(entry.pub)), pub: entry.pub, box: entry.box as string, ...(entry.cert ? { cert: entry.cert } : {}), ...as });
    }
    return out;
  }
  /**
   * My ID (23.12.2026): `take` = "I take this number", `have` = "I have it, I am set up"; `person` shows that this device was let
   * in (shared/person/proof.ts). Without `yes` the answer is neither yes nor no: why, and the seconds the server asks to wait.
   */
  async number(command: 'take' | 'have', person: object): Promise<NumberReply> {
    const reply = await this.ask({ t: command, person }, 'number', NUMBER_TIMEOUT_MS);
    if (reply.t === 'number' && typeof reply.yes === 'boolean') return { yes: reply.yes };
    return { code: typeof reply.code === 'string' ? reply.code.slice(0, 20) : 'unreadable', ...(Number.isFinite(reply.wait) ? { wait: reply.wait as number } : {}) };
  }
  turn(): Promise<Record<string, unknown>> { return this.ask({ t: 'turn' }, 'turn', OPEN_TIMEOUT_MS); } // a login at its media relay, unchecked (shared/model/media-relay.ts)

  /** The key of a device online here (pinned, or of my company), for its tunnels' signed ephemeral keys. */
  private keyOf(fp: string): string | undefined { return this.peers.get(fp) ?? this.present.get(fp)?.pub; }

  /** One sealed pairing request to `fp` (box from find) and its opened reply. */
  async request(fp: string, box: string, body: unknown, options: { timeoutMs: number; signal?: AbortSignal }): Promise<unknown> {
    if (!this.ready) throw new Error('The meeting server is not connected.');
    const { e, cipher } = await toBox(box, PAIR_INFO);
    const reply = await this.ask({ t: 'pair', to: fp, e, c: await sealJson(cipher, body) }, 'pairReply', options.timeoutMs, options.signal);
    if (typeof reply.error === 'string') throw new Error(`The meeting server could not deliver the request (${reply.error}).`);
    const value = await openJson(cipher, reply.c);
    if (value === undefined) throw new Error('The reply could not be opened.');
    return value;
  }

  stop(): void {
    this.stopped = true;
    this.url = undefined;
    this.disconnect();
    this.setStatus('off');
  }

  // ---------------------------------------------------------------- connection

  private connect(): void {
    const url = this.url;
    if (!url || this.ws || this.stopped) return;
    let ws: WebSocket;
    try { ws = this.deps.socket ? this.deps.socket(url) : openSocket(url, this.deps.log); } catch (error) { this.failed(socketError(error)); return; }
    this.ws = ws;
    this.armWatchdog();
    ws.on('message', (data: Buffer, isBinary: boolean) => {
      if (this.ws !== ws) return;
      this.armWatchdog();
      this.queue = this.queue.then(() => this.frame(ws, data, isBinary)).catch((error: unknown) => this.deps.log.warn('meeting server frame failed', { error: String(error) }));
    });
    ws.on('ping', () => { if (this.ws === ws) this.armWatchdog(); });
    ws.on('pong', () => { if (this.probe !== undefined) { this.timers.clear(this.probe); this.probe = undefined; } });
    ws.on('close', (code: number) => { if (this.ws === ws) this.closed(code); });
    ws.on('error', (error: Error) => { if (this.ws === ws && !this.ready) this.error = socketError(error); });
  }

  /** One frame of the server (in arrival order): a tunnel's bytes, or a control message. */
  private async frame(ws: WebSocket, data: Buffer, isBinary: boolean): Promise<void> {
    if (this.ws !== ws) return;
    if (isBinary) { this.tunnels.get(data.length >= 4 ? data.readUInt32BE(0) : -1)?.receive(data); return; }
    let frame: Record<string, unknown>;
    try { frame = JSON.parse(data.toString('utf8')) as Record<string, unknown>; } catch { return; }
    if (frame && typeof frame === 'object') await this.control(ws, frame);
  }

  private async control(ws: WebSocket, frame: Record<string, unknown>): Promise<void> {
    switch (frame.t) {
      case 'challenge': {
        if (typeof frame.n !== 'string' || frame.n.length > 64) { ws.close(); return; }
        this.numbers = frame.numbers === 1;
        if (this.deps.numbersOnly && !this.numbers) { this.error = 'This meeting server gives out no numbers'; ws.close(); return; } // it hears neither the key nor whom it knows
        const sign = (text: string) => b64url(this.deps.identity.sign(Buffer.from(text, 'utf8')));
        const box = (await this.box).pub;
        if (this.ws !== ws) return;
        if (this.deps.events.hello) { // what it was told before counts no more: only what the owner sets now
          this.peers = new Map(); this.findable = false; this.company = undefined;
          try { this.deps.events.hello(); } catch (error) { this.deps.log.warn('meeting server: what holds now could not be read whole', { error: String(error) }); }
        }
        this.v2 = Number(frame.max) >= 2; // P5: a server from before speaks protocol 1 only
        this.announced = this.pins();
        this.sendJson({ t: 'hello', v: this.v2 ? 2 : 1, pub: b64url(this.deps.identity.publicKey), sig: sign(helloText(frame.n)), box, boxSig: sign(boxText(box)), peers: [...this.peers.keys()], findable: this.findable, ...(this.port ? { port: this.port } : {}), ...this.companyFrame() });
        return;
      }
      case 'ready':
        this.ready = true; this.attempt = 0; this.error = undefined; this.logged = undefined;
        this.announce(); // pinned or revoked while 'hello' was on its way
        this.setStatus('connected');
        for (const entry of Array.isArray(frame.online) ? frame.online as Array<Record<string, unknown>> : []) await this.seen(entry);
        return;
      case 'presence':
        if (frame.online === true) await this.seen(frame);
        else if (typeof frame.fp === 'string') this.gone(frame.fp);
        return;
      case 'incoming': return this.incoming(frame);
      case 'closed': {
        if (frame.code === 'quota') this.hold('quota');
        const tunnel = Number.isInteger(frame.tid) ? this.tunnels.get(frame.tid as number) : undefined;
        // F25 p13 (29.11.2026): who ended a tunnel – the other end ('closed') or the server ('slow', 'quota', 'off', 'forbidden') –
        // and how long it had lived: the line that tells a reconnect storm's cause from its look.
        if (tunnel) this.deps.log.info('relay tunnel ended by the server side', { code: typeof frame.code === 'string' ? frame.code.slice(0, 20) : undefined, ms: Date.now() - tunnel.born });
        tunnel?.ended(frame.code === 'quota' ? { error: 'relay daily limit' } : undefined);
        return;
      }
      case 'pair': return this.pairIn(ws, frame);
      case RELAY_BEAT: this.sendJson({ t: RELAY_BEAT }); return; // the echo: inbound data for the server's host
      default: {
        const pending = typeof frame.ref === 'number' ? this.pending.get(frame.ref) : undefined;
        if (frame.t === 'error' && frame.ref === undefined) this.deps.log.warn('the meeting server dropped a message of this PC', { code: String(frame.code).slice(0, 20) });
        if (!pending || (frame.t !== pending.expect && frame.t !== 'error')) return;
        if (frame.t === 'error' && pending.expect !== 'turn' && (frame.code === 'quota' || frame.code === 'off')) this.hold(frame.code);
        if (frame.t === 'error' && pending.expect === 'number') pending.resolve(frame); // neither yes nor no: why, and how long to wait
        else if (frame.t === 'error') pending.reject(unavailable(`The meeting server refused this (${String(frame.code).slice(0, 20)}).`));
        else pending.resolve(frame);
      }
    }
  }

  private async seen(entry: Record<string, unknown>): Promise<void> {
    const fp = typeof entry.fp === 'string' ? entry.fp : '';
    // a pinned device, or (P5) a device of my company the server shows with its key and certificate – its key must be its fingerprint's
    const mate = !this.peers.has(fp) && this.company?.cert && typeof entry.pub === 'string' && entry.pub.length <= 64 && entry.cert !== undefined
      && fingerprintOf(fromB64url(entry.pub)) === fp && !this.company.removed.includes(fp);
    const pub = this.peers.get(fp) ?? (mate ? entry.pub as string : undefined);
    if (!pub || !(await boxSigned(pub, entry.box, entry.boxSig)) || !this.ready || (this.peers.get(fp) ?? (mate ? pub : undefined)) !== pub) return; // only with a box its own key signed
    const known = this.present.has(fp);
    this.present.set(fp, { pub, box: entry.box as string, addrs: addressesOf(entry.addrs), ...(mate ? { mate: true as const } : {}) });
    this.deps.events.changed();
    if (!known) this.deps.events.presence(fp, true);
  }

  private gone(fp: string): void {
    if (!this.present.delete(fp)) return;
    this.deps.events.changed();
    this.deps.events.presence(fp, false);
  }

  /** A tunnel a pinned PC opened: only with its device key's signature over the ephemeral key, within the caps. */
  private async incoming(frame: Record<string, unknown>): Promise<void> {
    const tid = frame.tid;
    if (!Number.isInteger(tid)) return;
    const from = typeof frame.from === 'string' ? frame.from : '';
    const pub = this.keyOf(from);
    const e = typeof frame.e === 'string' && frame.e.length <= 64 ? frame.e : '';
    const box = await this.box;
    const signedByPeer = Boolean(pub && e && typeof frame.es === 'string' && frame.es.length <= 128 && !this.usedKeys.has(e)
      && verifyEd25519(fromB64url(pub), Buffer.from(tunnelText(e, box.pub), 'utf8'), fromB64url(frame.es)));
    const fromPeer = [...this.inbound].filter((tunnel) => tunnel.peer === from).length;
    const cipher = signedByPeer && fromPeer < MAX_INCOMING_PER_PEER && this.inbound.size < MAX_INCOMING ? await fromSender(box, e, TUNNEL_INFO) : undefined;
    if (!cipher || !this.ready) { this.sendJson({ t: 'close', tid }); return; }
    if (this.usedKeys.size >= 1_024) this.usedKeys.clear(); // e is fresh per tunnel; this only stops replays
    this.usedKeys.add(e);
    const tunnel = this.track(new Tunnel(tid as number, from, this.link(tid as number), cipher));
    this.inbound.add(tunnel);
    tunnel.onClose(() => this.inbound.delete(tunnel));
    this.deps.events.incoming(tunnel);
  }

  /** A sealed pairing message: opened in arrival order; its answer (it may wait for a person) goes back whenever it is ready. */
  private async pairIn(ws: WebSocket, frame: Record<string, unknown>): Promise<void> {
    const ref = frame.ref;
    const cipher = await fromSender(await this.box, frame.e, PAIR_INFO);
    const body = cipher ? await openJson(cipher, frame.c) : undefined;
    if (!cipher || body === undefined || typeof frame.from !== 'string' || !FINGERPRINT.test(frame.from)) { this.sendJson({ t: 'pairReply', ref, error: 'stale' }); return; }
    const source = typeof frame.src === 'string' && SOURCE_TAG.test(frame.src) ? frame.src : undefined;
    const answer = (reply: Record<string, unknown>) => {
      if (this.ws === ws && this.sendJson(reply)) return;
      this.deps.log.warn('pairing answer not sent: the meeting server connection ended'); // the server told the asking device; its ref means nothing on a new connection
    };
    void this.deps.events.pair(frame.from, body, source)
      .then(async (reply) => answer({ t: 'pairReply', ref, c: await sealJson(cipher, this.fitting(ref, reply)) })) // sealed once: the cipher counts
      .catch(() => answer({ t: 'pairReply', ref, error: 'failed' }));
  }

  /** `reply`, or a short refusal when its frame would be too long for the server: the asking device hears it at once. */
  private fitting(ref: unknown, reply: unknown): unknown {
    const bytes = JSON.stringify({ t: 'pairReply', ref, c: '' }).length + Math.ceil((Buffer.byteLength(JSON.stringify(reply)) + 16) * 4 / 3);
    if (bytes <= MAX_CONTROL_BYTES) return reply;
    this.deps.log.warn('pairing answer not sent: too long for the meeting server', { bytes });
    return TOO_LONG;
  }

  private track(tunnel: Tunnel): Tunnel {
    this.tunnels.set(tunnel.tid, tunnel);
    tunnel.onClose(() => { if (this.tunnels.get(tunnel.tid) === tunnel) { this.tunnels.delete(tunnel.tid); this.deps.events.changed(); } });
    this.deps.events.changed();
    return tunnel;
  }

  private link(tid: number) {
    return {
      send: (frame: Buffer) => {
        const ws = this.ws;
        if (!ws || !this.ready) return;
        // The relay paces this PC (it stops reading); past this, give the tunnel up instead of buffering on.
        if (ws.bufferedAmount > MAX_SEND_BUFFER) {
          const tunnel = this.tunnels.get(tid);
          if (tunnel) this.deps.log.warn('relay send buffer full; tunnel closed', { buffered: ws.bufferedAmount, ms: Date.now() - tunnel.born });
          tunnel?.close();
          return;
        }
        ws.send(frame);
      },
      close: () => { this.sendJson({ t: 'close', tid }); },
    };
  }

  private pins(): string { return JSON.stringify([[...this.peers.keys()].sort(), this.findable, this.port ?? 0, this.v2 ? this.company ?? null : null]); }

  /** P5: the certificate, the users answered for and the removed fingerprints – to a server of protocol 2 only. */
  private companyFrame(): Record<string, unknown> {
    const company = this.company;
    return this.v2 && company?.cert ? { cert: company.cert, users: company.users, removed: company.removed } : {};
  }

  /** Tells the server the current pins, findable, port and company when they differ from what it has. */
  private announce(): void {
    const now = this.pins();
    if (now === this.announced) return;
    this.announced = now;
    this.sendJson({ t: 'update', peers: [...this.peers.keys()], findable: this.findable, ...(this.port ? { port: this.port } : {}), ...this.companyFrame() });
  }

  private ask(frame: Record<string, unknown>, expect: string, timeoutMs: number, signal?: AbortSignal): Promise<Record<string, unknown>> {
    if (!this.ready) return Promise.reject(unavailable('The meeting server is not connected.'));
    if (signal?.aborted) return Promise.reject(new WorkforceError('cancelled', 'Cancelled.'));
    const ref = this.nextRef++;
    return new Promise((resolve, reject) => {
      const finish = () => { this.timers.clear(entry.handle); this.pending.delete(ref); signal?.removeEventListener('abort', abort); };
      const abort = () => { finish(); reject(new WorkforceError('cancelled', 'Cancelled.')); };
      const entry: Pending = {
        expect,
        resolve: (value) => { finish(); resolve(value); },
        reject: (error) => { finish(); reject(error); },
        handle: this.timers.set(() => { finish(); reject(new WorkforceError('timeout', 'The meeting server did not answer in time.')); }, timeoutMs),
      };
      this.pending.set(ref, entry);
      signal?.addEventListener('abort', abort, { once: true });
      this.sendJson({ ...frame, ref });
    });
  }

  /** False when it could not be handed to the socket. */
  private sendJson(frame: Record<string, unknown>): boolean {
    if (!this.ws) return false;
    try { this.ws.send(JSON.stringify(frame)); return true; } catch { return false; /* closing: the close handler cleans up */ }
  }

  private armWatchdog(): void {
    if (this.watchdog !== undefined) this.timers.clear(this.watchdog);
    const ws = this.ws;
    this.watchdog = this.timers.set(() => { this.watchdog = undefined; if (this.ws === ws) ws?.terminate(); }, RELAY_WATCHDOG_MS);
  }

  private hold(why: 'quota' | 'off'): void { this.held = { why, day: today(this.deps.now?.() ?? Date.now()) }; }

  /** The socket ended: everything on it ends, and (still configured) a reconnect is scheduled. */
  private closed(code: number): void {
    const wasReady = this.ready;
    this.drop();
    if (code === 4000) this.error = 'The meeting server refused this PC';
    else if (wasReady) this.error = 'Connection to the meeting server lost';
    else this.error ??= 'The meeting server is not reachable';
    if (code === 4009) this.attempt = Math.max(this.attempt, 4); // another start of this PC took over: wait ≥ 16 s (PACE.link)
    this.failed(this.error);
  }

  private failed(error: string): void {
    this.error = error;
    if (error !== this.logged && this.url && !this.stopped) { this.logged = error; this.deps.log[error.includes(': proxy ') ? 'warn' : 'info']('meeting server not reachable', { error }); }
    if (!this.url || this.stopped) { this.setStatus('off'); return; }
    this.setStatus('error');
    if (this.retry !== undefined) return;
    const delay = jittered(againIn(this.attempt + 1, PACE.link), this.deps.random);
    this.attempt++;
    this.retry = this.timers.set(() => { this.retry = undefined; this.connect(); }, delay);
  }

  private disconnect(): void {
    this.cancelRetry();
    const ws = this.ws;
    this.drop();
    try { ws?.terminate(); } catch { /* already closed */ }
  }

  /** Forgets the socket and everything on it (pending requests fail, tunnels end, presence clears). */
  private drop(): void {
    this.ws = undefined;
    this.ready = false;
    for (const handle of [this.watchdog, this.probe]) if (handle !== undefined) this.timers.clear(handle);
    this.watchdog = this.probe = undefined;
    for (const pending of [...this.pending.values()]) pending.reject(unavailable('The meeting server connection ended.'));
    for (const tunnel of [...this.tunnels.values()]) tunnel.ended();
    for (const fp of [...this.present.keys()]) this.gone(fp);
  }

  private cancelRetry(): void { if (this.retry !== undefined) this.timers.clear(this.retry); this.retry = undefined; }

  private setStatus(status: RelayStatus): void { if (this.status !== status) { this.status = status; this.deps.events.changed(); } }
}
