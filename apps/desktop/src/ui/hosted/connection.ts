// The iPhone web app's link to the company (B-078 follow-up, as Android's relay/PhoneConnection.java): one meeting-server
// connection with every PC this phone knows pinned, and one encrypted channel to one of them that is online. The page
// holds all of it while it is visible (iOS gives a service worker no long-lived socket).
// identity-sync P8 (30.11.2026): the channel carries the one frame set of every link (shared/link/frames.ts) – the shell's
// and the page's calls, their answers, live frames, beats and the device's calls to the phone (link.ts) – no streams. A
// device below FRAMES_PROTOCOL (an older Autark) gets no frames: it is skipped with "Update Autark on <device>".
// It reconnects with backoff (againIn(n, PACE.link): 1 s doubling to 30 s; one-shot timers, no polling) after the meeting
// server or the PC went away and right away when a pinned PC comes online. nudge() on resume (visible, pageshow, online, a
// push's 'wf.wake'): after more than 15 s hidden, or with no live connection, it dials again; otherwise one probe (3 s)
// checks the connection, since JavaScript sees no pings. After each connect, phone.pcs (a call on the link) lists the
// company's PCs; the pins grow with it.
// A removed phone hears nothing at all (no device takes its key): after 60 s with the meeting server answering and no
// channel, `unanswered` tells the shell, which offers Forget.
// F25 P3 (18.11.2026): on the channel through the tunnel (A) the page also tries the direct way to that PC (rtc.ts, the
// browser's WebRTC; RtcPlan says when), once the PC has said something on A. Once the PC says ready on the data channel
// (B), B carries the frames; A stays open and its late answers still arrive (link.ts listens on both). When B ends (or A
// ends), the page is back on A at once. A browser without WebRTC stays on A.
// W (19.11.2026): wake() sends a PC's wake over this same meeting-server link (wake.ts) – it needs no PC online.
// identity-sync P5 (30.11.2026): the hello carries the phone's signed row (company.ts), so a PC that has not heard of the
// phone yet takes it (runtime/company/trust.ts); a phone paired before (no certificate) asks once per channel with
// {t:'enrol'} until it holds one – the {t:'enrolled', …} answer is checked like a grant and kept (`enrolled`). With a
// certificate the page registers with protocol 2 (relay.ts): the server shows it every device of the company, and when no
// pinned PC is online it dials one of those; one that gives no channel (another phone, say) is skipped for the rest of
// that meeting-server link.
// Owns: connecting, reconnecting, the pins and which channel carries. Never: stores anything itself (the shell does), polls
// the PC, or talks to a PC it does not pin.

import type { PhonePc } from '../../shared/api/methods-phone.ts';
import { PACE, againIn } from '../../shared/flow/again.ts';
import { relayLimitEnds } from '../../shared/model/relay.ts';
import { b64url, fromB64url, same, type Bytes } from '../../shared/bytes.ts';
import { dial, fingerprint, FRAMES_PROTOCOL, signerOf, type SecureChannel, type Signer } from '../../shared/link/index.ts';
import { takeGrant, type Membership } from './company.ts';
import { HostedLink } from './link.ts';
import { browserRtc, RtcPlan, RtcWay, type RtcEnv } from './rtc.ts';
import { RelayLink, type RelayCompany, type WsFactory } from './relay.ts';
import type { Saved } from './store.ts';
import { wakeThrough } from './wake.ts';

const HIDDEN_REDIAL_MS = 15_000;
/** A channel that ends sooner than this counts as a failure (backoff, not an instant redial). */
const SHORT_LIVED_MS = 5_000;

export interface ConnectionOptions {
  saved: Saved;
  socket?: WsFactory;
  status?(text: string, connected: boolean): void;
  /** phone.pcs changed the list (the shell stores it). */
  pcsChanged?(pcs: PhonePc[]): void;
  /** P5: a phone paired before re-enrolled – its company and the company's PCs (the shell stores both). */
  enrolled?(company: Membership, pcs: PhonePc[]): void;
  /**
   * true once the meeting server answers but no pinned PC gave a channel for `unansweredMs` (removed there, or every PC
   * off); false when a channel comes up again.
   */
  unanswered?(unanswered: boolean): void;
  unansweredMs?: number;
  now?(): number;
  /** F25: the browser's WebRTC (default: this browser's, if it has one); null: the page stays on its tunnel. */
  rtc?: RtcEnv | null;
}

export const UNANSWERED_MS = 60_000;
export const UNANSWERED_TEXT = 'The company’s devices don’t answer this phone. It may have been removed there.';
export const NONE_ONLINE_TEXT = 'No device of the company is online. Autark has to run on at least one of them.';

export class Connection {
  /** The frames of this connection (link.ts): the shell's calls and the page's socket. */
  readonly link: HostedLink;
  private readonly options: ConnectionOptions;
  private saved: Saved;
  private relay: RelayLink | undefined;
  /** A: the channel through the tunnel (or to an unpinned company device). */
  private a: SecureChannel | undefined;
  private pcFp: string | undefined;
  private openedAt = 0;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private again = false;
  private stopped = true;
  private readonly waiters = new Set<() => void>();
  private lastStatus = '';
  private unansweredTimer: ReturnType<typeof setTimeout> | undefined;
  private unansweredSaid = false;
  private readonly rtcEnv: RtcEnv | undefined;
  private readonly plan = new RtcPlan();
  private way: RtcWay | undefined;
  private rtcTimer: ReturnType<typeof setTimeout> | undefined;
  /** The channel A the PC has said something on: its rtc listener is attached. */
  private heard: SecureChannel | undefined;
  /** An enrolled answer is being checked (one at a time). */
  private enrolling = false;
  /** P5: devices of the company (not pinned) that gave no channel on the current meeting-server link. */
  private readonly skip = new Set<string>();

  constructor(options: ConnectionOptions) {
    this.options = options;
    this.saved = options.saved;
    this.rtcEnv = options.rtc === null ? undefined : options.rtc ?? browserRtc();
    this.link = new HostedLink(this);
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.kick();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.unansweredTimer) clearTimeout(this.unansweredTimer);
    this.unansweredTimer = undefined;
    if (this.rtcTimer) clearTimeout(this.rtcTimer);
    this.rtcTimer = undefined;
    this.way?.close('closed');
    this.a?.close();
    this.relay?.close();
    this.relay = undefined;
    for (const wake of [...this.waiters]) wake();
  }

  /** The channel that carries the frames now: B while the direct way does, else A; undefined without one. */
  get channel(): SecureChannel | undefined {
    const b = this.way?.carrying;
    if (b && !b.closed) return b;
    return this.a && !this.a.closed ? this.a : undefined;
  }

  /** F25: how the page reaches its PC now – 'rtc' (directly) or 'relay' (through the tunnel); undefined: not at all. */
  get via(): 'rtc' | 'relay' | undefined { const channel = this.channel; return channel ? (channel === this.a ? 'relay' : 'rtc') : undefined; }

  /** F25: how the last try or way ended (for the tests and a status line; never an address). */
  lastRtc: string | undefined;

  /** When the meeting server last said its daily tunnel budget is used up (relay.ts RelayEvents.limit). */
  private limitSeenAt: number | undefined;

  /** Konrad #1425: while the server's daily limit holds, when it is whole again at the latest (ms; ui/pwa/hosted.ts `limit`). */
  get limitUntil(): number | undefined {
    if (this.limitSeenAt === undefined) return undefined;
    const until = relayLimitEnds(this.limitSeenAt);
    return until > (this.options.now ?? Date.now)() ? until : undefined;
  }

  /** The PC the channel goes to now. */
  get pc(): string | undefined { return this.channel ? this.pcFp : undefined; }

  get pcs(): PhonePc[] { return this.saved.pcs; }

  /** W (19.11.2026): wakes a PC of mine whose app is closed – its helper key `wakePub` – through this phone's own
   *  meeting-server link (wake.ts), also while none of my PCs is online. Without a link up it asks again and says so. */
  async wake(wakePub: string, name: string): Promise<void> {
    const relay = this.relay;
    if (!relay?.isUp()) { this.nudge(); throw new Error('This phone can’t reach the meeting server right now – try again in a moment.'); }
    await wakeThrough(relay, this.saved.key, wakePub, name);
  }

  /** The carrying channel once one is up, within `ms` (undefined when none came). Starts a try at once. */
  awaitChannel(ms: number): Promise<SecureChannel | undefined> {
    const now = this.channel;
    if (now || this.stopped) return Promise.resolve(now);
    return new Promise((resolve) => {
      const done = () => { clearTimeout(limit); this.waiters.delete(done); resolve(this.channel); };
      const limit = setTimeout(done, ms);
      this.waiters.add(done);
      this.kick();
    });
  }

  /** The page came back: redial after a long pause or a dead connection, else probe the one there is. */
  nudge(hiddenMs = 0): void {
    if (this.stopped) return;
    this.attempt = 0;
    this.plan.check(); // a resume or a network change: the direct way is tried again at once
    if (hiddenMs > HIDDEN_REDIAL_MS || !this.relay?.isUp()) { this.drop(); this.kick(); return; }
    const relay = this.relay;
    void relay.probe(3_000).then((alive) => {
      if (relay !== this.relay) return;
      if (!alive) this.drop();
      this.kick();
    });
  }

  /** Runs one connect step now (a waiting backoff timer is cancelled). */
  kick(): void {
    if (this.stopped) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    if (this.running) { this.again = true; return; }
    void this.run();
  }

  private drop(): void {
    this.a?.close();
    this.relay?.close();
    this.relay = undefined;
  }

  private schedule(): void {
    if (this.stopped || this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.run(); }, againIn(++this.attempt, PACE.link));
  }

  private say(text: string, connected: boolean): void {
    if (text === this.lastStatus) return;
    this.lastStatus = text;
    this.options.status?.(text, connected);
  }

  /** The meeting server answers, no PC does: one one-shot timer from the first such try (no polling). */
  private noAnswer(): void {
    if (this.stopped || this.unansweredTimer || this.unansweredSaid) return;
    this.unansweredTimer = setTimeout(() => {
      this.unansweredTimer = undefined;
      if (this.stopped || this.channel || !this.relay?.isUp()) return; // the next try without an answer starts it again
      this.unansweredSaid = true;
      this.say(UNANSWERED_TEXT, false);
      this.options.unanswered?.(true);
    }, this.options.unansweredMs ?? UNANSWERED_MS);
  }

  private answered(): void {
    if (this.unansweredTimer) clearTimeout(this.unansweredTimer);
    this.unansweredTimer = undefined;
    if (!this.unansweredSaid) return;
    this.unansweredSaid = false;
    this.options.unanswered?.(false);
  }

  private nameOf(fp: string): string { return this.saved.pcs.find((pc) => pc.fingerprint === fp)?.name ?? 'a device of the company'; }

  private pins(): Map<string, Bytes> {
    return new Map(this.saved.pcs.map((pc) => [pc.fingerprint, fromB64url(pc.publicKey)]));
  }

  /** P5: what protocol 2 registers (presence by company), once the phone holds a certificate. */
  private relayCompany(): RelayCompany | undefined {
    const company = this.saved.company;
    return company ? { cert: company.cert, user: company.me.user } : undefined;
  }

  /** This phone's side of the handshake: its key and id, and (P5) its signed row for a PC that has not heard of it. */
  private signer(): Signer {
    const row = this.saved.company?.row;
    return { ...signerOf(this.saved.key, this.saved.deviceId), ...(row ? { rows: [row] } : {}) };
  }

  /** P5: the PC's answer to {t:'enrol'} – kept when it holds for this phone (company.ts); an error answer is ignored. */
  private async enrolled(message: Record<string, unknown>, pc: PhonePc): Promise<void> {
    if (this.saved.company || this.enrolling || message.error !== undefined) return;
    this.enrolling = true;
    try {
      const taken = await takeGrant(message, { pub: b64url(this.saved.key.pub), id: this.saved.deviceId }, pc.publicKey);
      if (this.saved.company || this.stopped) return;
      this.saved = { ...this.saved, company: taken.company, pcs: taken.pcs };
      this.relay?.setPins(this.pins());
      this.relay?.setCompany(this.relayCompany()!);
      this.options.enrolled?.(taken.company, taken.pcs);
    } catch { /* not kept: the next channel asks again */ } finally {
      this.enrolling = false;
    }
  }

  private async run(): Promise<void> {
    if (this.stopped) return;
    this.running = true;
    let tried: string | undefined;
    try {
      if (!this.relay?.isUp()) {
        this.say('Reaching the meeting server…', false);
        const relay = new RelayLink({
          key: this.saved.key, pins: this.pins(), socket: this.options.socket, company: this.relayCompany(),
          events: {
            presence: (_fp, online) => { if (online && relay === this.relay) this.kick(); },
            down: () => { if (relay === this.relay) { this.relay = undefined; this.schedule(); } },
            limit: (at) => { this.limitSeenAt = at ?? undefined; }, // kept across links: a new link learns it again on its first open
          },
        });
        this.relay = relay;
        this.skip.clear();
        await relay.connect(this.saved.relay);
      }
      if (this.a && !this.a.closed) return;
      const relay = this.relay;
      const fp = relay?.firstOnline(this.skip);
      tried = fp;
      if (!relay || !fp) {
        this.say(this.unansweredSaid ? UNANSWERED_TEXT : NONE_ONLINE_TEXT, false);
        this.noAnswer();
        return;
      }
      this.say(`Connecting to ${this.nameOf(fp)}…`, false);
      // a pinned PC, else (P5) a device of the company that is not pinned: it takes this phone by the row in the hello
      const mate = relay.mate(fp);
      const pc = this.saved.pcs.find((row) => row.fingerprint === fp) ?? { deviceId: '', name: this.nameOf(fp), fingerprint: fp, publicKey: b64url(mate!) };
      const tunnel = await relay.open(fp);
      const channel = await dial(tunnel, this.signer(), { expect: (pub) => same(pub, fromB64url(pc.publicKey)), signal: AbortSignal.timeout(15_000) });
      if (channel.peerVersion.p < FRAMES_PROTOCOL) { // an older Autark speaks no frames: it has to update
        channel.close();
        this.skip.add(fp);
        throw new Error(`Update Autark on ${this.nameOf(fp)} – it is older than this app.`);
      }
      this.a = channel;
      this.pcFp = fp;
      this.openedAt = (this.options.now ?? Date.now)();
      this.link.attach(channel);
      channel.onMessage((value) => {
        const message = value as Record<string, unknown> | null;
        if (message?.t === 'rtc' && this.way?.a === channel) this.way.signal(message);
        if (message?.t === 'enrolled') void this.enrolled(message, pc);
        if (this.heard !== channel) { this.heard = channel; this.rtcStep(); }
      });
      channel.onClose(() => {
        if (this.way?.a === channel) this.way.close('closed');
        if (this.a !== channel) return;
        this.a = undefined;
        if (!this.channel) this.link.lost();
        this.say(`Lost the connection to ${this.nameOf(fp)}.`, false);
        if ((this.options.now ?? Date.now)() - this.openedAt < SHORT_LIVED_MS) this.schedule();
        else { this.attempt = 0; this.kick(); }
      });
      if (channel.closed) throw new Error(`${this.nameOf(fp)} closed the connection.`);
      if (!this.saved.company) void channel.send({ t: 'enrol' }); // P5: a phone paired before asks for its certificate
      this.say(`Connected to ${this.nameOf(fp)}.`, true);
      this.answered();
      for (const wake of [...this.waiters]) wake();
      void this.refreshPcs();
    } catch (error) {
      if (this.stopped) return;
      if (tried && this.relay?.mate(tried)) this.skip.add(tried); // a company device that gave no channel (another phone, say): not again on this link
      this.say(error instanceof Error ? error.message : 'The connection failed.', false);
      if (this.relay?.isUp()) this.noAnswer(); // a channel the PC refused or never opened
      this.schedule();
    } finally {
      this.running = false;
      if (this.again) { this.again = false; this.kick(); }
      else this.rtcStep();
    }
  }

  /** F25: starts a try of the direct way on A when the plan says so, else waits for the moment it does (one timer). */
  private rtcStep(): void {
    if (this.rtcTimer) { clearTimeout(this.rtcTimer); this.rtcTimer = undefined; }
    const env = this.rtcEnv;
    const a = this.a;
    const fp = this.pcFp;
    if (this.stopped || !env || !a || a.closed || !fp || this.heard !== a) return;
    if (this.way && this.way.state !== 'over') { if (this.way.a === a) return; this.way.close('moved'); }
    const now = (this.options.now ?? Date.now)();
    if (!this.plan.due(a, now)) {
      const wait = this.plan.wait(a, now);
      if (wait !== undefined) this.rtcTimer = setTimeout(() => { this.rtcTimer = undefined; this.rtcStep(); }, wait);
      return;
    }
    const pc = this.saved.pcs.find((row) => row.fingerprint === fp);
    if (!pc) return;
    const way = new RtcWay(a, { key: this.saved.key, deviceId: this.saved.deviceId }, fromB64url(pc.publicKey), {
      ready: (ready) => {
        if (ready !== this.way || !ready.b || this.stopped) return;
        this.plan.carried();
        this.lastRtc = 'ok';
        this.link.attach(ready.b); // B carries the frames from now; A's late answers still arrive
        this.say(`Connected to ${this.nameOf(fp)} directly.`, true);
      },
      over: (ended, outcome, wasReady) => {
        this.plan.ended(ended.a, outcome, (this.options.now ?? Date.now)());
        this.lastRtc = outcome;
        if (ended !== this.way) return;
        this.way = undefined;
        if (!this.channel) this.link.lost();
        else if (wasReady) this.say(`Connected to ${this.nameOf(fp)}.`, true); // back on A
        this.rtcStep();
      },
    }, env);
    this.way = way;
    way.start();
  }

  /** phone.pcs: the company's PCs with their keys (each key checked against its fingerprint); new ones get pinned. */
  async refreshPcs(): Promise<void> {
    try {
      const reply = await this.link.call('phone.pcs') as { pcs?: unknown };
      const rows = Array.isArray(reply?.pcs) ? reply.pcs as PhonePc[] : [];
      const next: PhonePc[] = [];
      for (const row of rows.slice(0, 16)) {
        if (!row || typeof row.publicKey !== 'string' || typeof row.fingerprint !== 'string' || typeof row.name !== 'string') continue;
        try { if ((await fingerprint(fromB64url(row.publicKey))) !== row.fingerprint) continue; } catch { continue; }
        next.push({ deviceId: String(row.deviceId ?? ''), name: row.name, fingerprint: row.fingerprint, publicKey: row.publicKey });
      }
      if (!next.length) return; // nothing new: keep the list
      if (this.pcFp && !next.some((pc) => pc.fingerprint === this.pcFp)) {
        const reached = this.saved.pcs.find((pc) => pc.fingerprint === this.pcFp);
        if (reached) next.unshift(reached);
      }
      if (JSON.stringify(next) === JSON.stringify(this.saved.pcs)) return;
      this.saved = { ...this.saved, pcs: next };
      this.relay?.setPins(this.pins());
      this.options.pcsChanged?.(next);
    } catch { /* the next connect asks again */ }
  }
}
