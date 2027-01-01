// Owns: registration, signed discovery, ID reservation and one-shot WebRTC introductions.
// No application data on this connection. The direct socket survives signalling loss;
// the pinned handshake, sealed requests and signed company rows remain mandatory.
import type WebSocket from 'ws';
import { WorkforceError } from '../../../shared/errors.ts';
import { type FindBy, type NumberReply, type RelayClientDeps, type RelayCompany, type RelayEntry, type RelayPeer, type RelayPerson, type RelayStatus } from './relay-shapes.ts';
import { b64url } from '../keys.ts';
import type { Timers } from '../mesh.ts';
import { realTimers } from '../../flow/timers.ts';
import { DirectExchanges } from './direct-exchanges.ts';
import { DirectIntros } from './direct-intros.ts';
import type { RtcSocket } from './rtc-socket.ts';
import type { Talk } from './talk.ts';
import { TakenKeys, boxSigned, boxText, helloText, newBox, type Box } from '../../../shared/link/index.ts';
import { againIn, jittered, PACE } from '../../../shared/flow/again.ts';
import { helloApp, RELAY_BEAT, RELAY_WATCHDOG_MS } from '../../../shared/model/relay.ts';
import { localGone } from '../net-change.ts';
import { RelayDial } from './relay-dial.ts';
import type { RingEnv, RingOutcome } from '../../contracts/phone-ring.ts';
import { NUMBER_TIMEOUT_MS, OPEN_TIMEOUT_MS, PROBE_MS, RING_REPLY_MS, isMate, mateIn, numberIn, portTold, ringOutcome, socketError } from './relay-wire.ts';

export type { NumberReply, RelayClientDeps, RelayCompany, RelayEntry, RelayEvents, RelayPeer, RelayStatus } from './relay-shapes.ts';

const unavailable = (message: string) => new WorkforceError('unavailable', message);
/** `details`: the server's own word, and how many seconds it asks to wait. */
const refused = ({ code, wait }: Record<string, unknown>) =>
  code === 'update_required'
    ? new WorkforceError('unavailable', 'Update Autark on the other device to connect directly. Keep the existing pairing.', { details: { code } })
    : new WorkforceError('unavailable', `The meeting server refused this (${String(code).slice(0, 20)}).`, { details: { code: String(code).slice(0, 20), ...(Number.isFinite(wait) ? { wait } : {}) } });

interface Pending { expect: string; resolve(frame: Record<string, unknown>): void; reject(error: Error): void; handle: unknown }

export class RelayClient {
  private readonly deps: RelayClientDeps;
  private readonly timers: Timers;
  private readonly dial: RelayDial;
  /** This session's box key (made before the first hello; a new one only once `taken` is full). */
  private box: Promise<Box> = newBox();
  /** The ephemeral keys this box has taken, of pairing messages: each counts once. */
  private taken = new TakenKeys();
  /** Frames of the server, handled one after another in arrival order. */
  private queue: Promise<void> = Promise.resolve();
  private url?: string;
  private ws?: WebSocket;
  private ready = false;
  private status: RelayStatus = 'off';
  private error?: string;
  private logged?: string; // the last failure reason logged: one line per new reason, not one per retry
  private attempt = 0;
  private retry?: unknown;
  private watchdog?: unknown;
  private probe?: unknown;
  private peers = new Map<string, string>();
  private findable = false;
  private port?: number; private outside?: number;
  /** P5: the certificate, users and removed fingerprints for protocol 2 (none: protocol 1 only). */
  private company?: RelayCompany;
  /** The server speaks protocol 2 (its challenge said `max: 2`). */
  private v2 = false;
  /** The server on this connection gives out numbers of people (My ID). */
  numbers = false;
  private companyNumbers = false;
  private rings = false; // the server can push to a locked iPhone (its Apple key is set up)
  /** A reservation is public only after this connection proves membership with have. */
  private binding?: { confirmed: boolean; retry?: unknown };
  /** Devices online at the server (pinned, or – P5 – of my company: `mate`, the company its certificate names): key and box key. */
  private present = new Map<string, { pub: string; box: string; mate?: string }>();
  private pending = new Map<number, Pending>();
  private readonly intros: DirectIntros;
  private readonly exchanges: DirectExchanges;
  /** Pins and findable as last sent to the relay (a change before 'ready' is sent after it). */
  private announced = '';
  private nextRef = 1;
  private stopped = false;

  constructor(deps: RelayClientDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? realTimers;
    this.exchanges = new DirectExchanges({
      events: deps.events, log: deps.log, timers: this.timers, box: () => this.box, take: (e) => this.take(e),
      dial: (fp, pub, signal) => this.intros.dial(fp, pub, signal),
    });
    this.intros = new DirectIntros({
      client: deps, exchanges: this.exchanges, ready: () => this.ready,
      known: (fp) => this.peers.get(fp) ?? this.present.get(fp)?.pub,
      findable: () => this.visible(),
      search: (frame, signal) => {
        if (frame.kind === 'company' && !this.companyNumbers) throw unavailable('This meeting server does not support reserved Company IDs.');
        return this.ask(frame, 'found', OPEN_TIMEOUT_MS, signal);
      },
      introduce: (fp, sdp, signal) => this.ask({ t: 'intro', op: 'offer', to: fp, sdp }, 'intro', OPEN_TIMEOUT_MS, signal),
    });
    this.dial = new RelayDial(deps.log, deps.addresses);
  }

  state(): { status: RelayStatus; url?: string; error?: string; online: string[] } {
    return { status: this.status, ...(this.url ? { url: this.url } : {}), ...(this.error ? { error: this.error } : {}), online: [...this.present.keys()] };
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

  /** The linked devices this PC pins (fingerprint + key), whether it accepts requests here, its peer port, (P5) its company registration and the port its router opened. */
  setPeers(peers: RelayPeer[], findable: boolean, port?: number, company?: RelayCompany, outside?: number): void {
    const next = new Map(peers.map((peer) => [peer.fp, peer.pub]));
    const same = findable === this.findable && port === this.port && outside === this.outside && JSON.stringify(company ?? null) === JSON.stringify(this.company ?? null)
      && next.size === this.peers.size && [...next].every(([fp, pub]) => this.peers.get(fp) === pub);
    if (same) return; // device events fire often; the server hears only real changes
    this.peers = next;
    this.findable = findable;
    this.port = port; this.outside = outside;
    const old = this.company;
    this.company = company;
    if (old?.cert?.company !== company?.cert?.company || old?.shifted !== company?.shifted) {
      this.forgetBinding();
      // Omitting a certificate on update keeps the old one at the server.
      if (old?.cert && (!company?.cert || old.shifted && !company.shifted) && this.ws && this.announced) {
        this.ws.terminate();
        return;
      }
    }
    const kept = (fp: string) => this.peers.has(fp) || isMate(company, this.present.get(fp)?.mate, fp);
    for (const fp of [...this.present.keys()]) if (!kept(fp)) this.gone(fp);
    if (this.ready) { this.announce(); this.bindCompany(); }
  }

  online(fp: string): boolean { return this.ready && this.present.has(fp); }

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

  /** A direct socket only. Its caller proves both keys before using it. */
  async open(fp: string): Promise<RtcSocket> {
    const peer = this.present.get(fp);
    if (!this.ready || !peer) throw unavailable('The other device is not online at the meeting server.');
    const socket = await this.intros.dial(fp, peer.pub);
    if (this.present.get(fp)?.box !== peer.box) { socket.close(); throw unavailable('The other device went offline.'); }
    if (this.deps.numbersOnly) socket.person(true);
    return socket;
  }

  /** Devices accepting requests under this code (box key signed by its key; P5: the caller checks the certificate proves the code and fits `by`). */
  find(code: string, signal?: AbortSignal, by?: FindBy): Promise<RelayEntry[]> {
    return this.intros.find(code, signal, by);
  }
  findPerson(digits: string, signal?: AbortSignal): Promise<RelayPerson | undefined> {
    return this.intros.findPerson(digits, signal);
  }
  async askPerson(fp: string, first: { e: string; c: string; scanned?: true }): Promise<Talk> {
    return this.exchanges.askPerson(await this.intros.take(fp), first);
  }
  /** What a request to this device is sealed to (events.ask). */
  get ownBox(): Promise<Box> { return this.box; }
  /** My ID: `take` = "I take this number", `have` = "I have it, I am set up"; `person` shows that this device was let in (shared/person/proof.ts). */
  async number(command: 'take' | 'have', person: object): Promise<NumberReply> {
    return numberIn(await this.ask({ t: command, person }, 'number', NUMBER_TIMEOUT_MS));
  }
  async request(fp: string, box: string, body: unknown, options: { timeoutMs: number; signal?: AbortSignal }): Promise<unknown> {
    const cancel = (body as { body?: { kind?: string } } | null)?.body?.kind === 'remoteCancel';
    const peer = await this.intros.take(fp, box, options.signal, cancel);
    return this.exchanges.request(peer, box, body, options);
  }

  stop(): void {
    this.stopped = true;
    this.exchanges.stop();
    this.intros.stop();
    this.url = undefined;
    this.disconnect();
    this.setStatus('off');
  }

  private connect(): void {
    const url = this.url;
    if (!url || this.ws || this.stopped) return;
    let ws: WebSocket;
    try { ws = this.deps.socket ? this.deps.socket(url) : this.dial.open(url); } catch (error) { this.failed(socketError(error)); return; }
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

  private async frame(ws: WebSocket, data: Buffer, isBinary: boolean): Promise<void> {
    if (this.ws !== ws) return;
    if (isBinary) { ws.close(); return; }
    let frame: Record<string, unknown>;
    try { frame = JSON.parse(data.toString('utf8')) as Record<string, unknown>; } catch { return; }
    if (frame && typeof frame === 'object') await this.control(ws, frame);
  }

  private async control(ws: WebSocket, frame: Record<string, unknown>): Promise<void> {
    switch (frame.t) {
      case 'challenge': {
        if (typeof frame.n !== 'string' || frame.n.length > 64) { ws.close(); return; }
        this.numbers = frame.numbers === 1;
        this.companyNumbers = frame.companyNumbers === 1;
        this.rings = frame.rings === 1;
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
        this.sendJson({ t: 'hello', directOnly: true, v: this.v2 ? 2 : 1, pub: b64url(this.deps.identity.publicKey), sig: sign(helloText(frame.n)), box, boxSig: sign(boxText(box)), peers: [...this.peers.keys()], findable: this.visible(), ...helloApp(), ...portTold(this.ws, this.port, this.outside), ...this.companyFrame() });
        return;
      }
      case 'ready':
        if (frame.directOnly !== true) { this.error = 'This meeting server does not support direct introductions.'; ws.close(); return; }
        this.ready = true; this.attempt = 0; this.error = undefined; this.logged = undefined;
        this.dial.worked(ws);
        this.announce(); // pinned or revoked while 'hello' was on its way
        this.bindCompany();
        this.setStatus('connected');
        for (const entry of Array.isArray(frame.online) ? frame.online as Array<Record<string, unknown>> : []) await this.seen(entry);
        return;
      case 'presence':
        if (frame.online === true) await this.seen(frame);
        else if (typeof frame.fp === 'string') this.gone(frame.fp);
        return;
      case 'full': if (this.deps.numbersOnly) this.deps.events.full?.(); return;
      case RELAY_BEAT: this.sendJson({ t: RELAY_BEAT }); return;
      default: {
        if (frame.t === 'intro' && frame.op === 'offer') {
          if (this.ready && Number.isSafeInteger(frame.ref)) this.intros.offer(frame, (sdp) => this.ws === ws && this.ready
            && this.sendJson({ t: 'intro', ref: frame.ref, ...(sdp ? { op: 'answer', sdp } : { op: 'no' }) }));
          return;
        }
        const pending = typeof frame.ref === 'number' ? this.pending.get(frame.ref) : undefined;
        if (frame.t === 'error' && frame.ref === undefined) this.deps.log.warn('the meeting server dropped a message of this PC', { code: String(frame.code).slice(0, 20) });
        if (!pending || (frame.t !== pending.expect && frame.t !== 'error')) return;
        if (frame.t === 'error' && pending.expect === 'number') pending.resolve(frame); // neither yes nor no: why, and how long to wait
        else if (frame.t === 'error') pending.reject(refused(frame));
        else pending.resolve(frame);
      }
    }
  }

  private async seen(entry: Record<string, unknown>): Promise<void> {
    const fp = typeof entry.fp === 'string' ? entry.fp : '';
    const ws = this.ws;
    // a pinned device, or (P5) one of my company, by its certificate; and only with a box its own key signed
    const mate = this.peers.has(fp) ? undefined : await mateIn(entry, fp, this.company);
    const pub = this.peers.get(fp) ?? (mate ? entry.pub as string : undefined);
    if (!pub || !(await boxSigned(pub, entry.box, entry.boxSig)) || !this.ready || this.ws !== ws) return;
    if (this.peers.get(fp) !== pub && !isMate(this.company, mate, fp)) return; // unlinked, removed or another company while it was checked
    const known = this.present.has(fp);
    this.present.set(fp, { pub, box: entry.box as string, ...(mate ? { mate } : {}) });
    this.deps.events.changed();
    if (!known) this.deps.events.presence(fp, true);
  }

  private gone(fp: string): void {
    if (!this.present.delete(fp)) return;
    this.deps.events.changed();
    this.deps.events.presence(fp, false);
  }

  /** Whether `e` comes to this box for the first time. A full box gets a successor, which the next hello announces. */
  private take(e: string): boolean {
    const taken = this.taken.take(e);
    if (taken === 'full') { this.box = newBox(); this.taken = new TakenKeys(); this.renew(); }
    return taken === 'first';
  }

  private visible(): boolean {
    return this.findable && (!this.company?.shifted || this.binding?.confirmed === true);
  }

  private forgetBinding(): void {
    if (this.binding?.retry !== undefined) this.timers.clear(this.binding.retry);
    this.binding = undefined;
  }

  private bindCompany(): void {
    const reserve = this.deps.companyNumber;
    const pub = this.company?.cert?.company;
    if (!pub || !reserve || !this.company?.shifted || !this.v2 || !this.companyNumbers || this.binding || !this.ready) return;
    const binding: NonNullable<RelayClient['binding']> = { confirmed: false };
    this.binding = binding;
    let tries = 0;
    const current = () => this.binding === binding;
    const run = async () => {
      if (!current()) return;
      let hint = 0;
      let proved = false;
      try {
        const result = await reserve(async (op, claim) => {
          if (!current() || claim.company !== pub) throw unavailable('The company registration changed.');
          const reply = numberIn(await this.ask({ t: 'company', op, claim }, 'number', NUMBER_TIMEOUT_MS));
          if (!current()) throw unavailable('The company registration changed.');
          proved = op === 'have' && reply.yes === true;
          return reply;
        });
        if (!current()) return;
        if (result.yes === true && proved) {
          binding.confirmed = true;
          this.announce();
          return;
        }
        if (result.yes === false) return; // refused, not a transient failure: never change the key here
        if (result.yes === undefined) hint = (result.wait ?? 0) * 1000;
      } catch {
        if (!current()) return;
      }
      const delay = Math.max(hint, jittered(againIn(++tries, PACE.direct), this.deps.random));
      binding.retry = this.timers.set(() => void run(), Math.min(delay, 2_147_483_647));
    };
    void run();
  }

  private pins(): string { return JSON.stringify([[...this.peers.keys()].sort(), this.visible(), portTold(this.ws, this.port, this.outside).port ?? 0, this.v2 ? this.company ?? null : null]); }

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
    this.sendJson({ t: 'update', peers: [...this.peers.keys()], findable: this.visible(), ...portTold(this.ws, this.port, this.outside), ...this.companyFrame() });
  }

  /** A locked iPhone's push from Apple: the server gets the token and Apple's endpoint, nothing about the call. */
  async ring(token: string, env: RingEnv): Promise<RingOutcome> {
    return this.ready && this.rings ? ringOutcome(await this.ask({ t: 'ring', token, env }, 'ring', RING_REPLY_MS)) : 'off';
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

  /** Forgets the socket and everything on it (pending requests fail, presence clears). */
  private drop(): void {
    this.ws = undefined;
    this.ready = false;
    this.announced = '';
    this.companyNumbers = false;
    this.rings = false;
    this.forgetBinding();
    for (const handle of [this.watchdog, this.probe]) if (handle !== undefined) this.timers.clear(handle);
    this.watchdog = this.probe = undefined;
    for (const pending of [...this.pending.values()]) pending.reject(unavailable('The meeting server connection ended.'));
    this.intros.dropped();
    for (const fp of [...this.present.keys()]) this.gone(fp);
  }

  private cancelRetry(): void { if (this.retry !== undefined) this.timers.clear(this.retry); this.retry = undefined; }

  private setStatus(status: RelayStatus): void { if (this.status !== status) { this.status = status; this.deps.events.changed(); } }
}
