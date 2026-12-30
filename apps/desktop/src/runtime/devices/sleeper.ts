// The wake helper ("sleeper"): what runs while this PC's app is closed, so my other devices can start it again. The same
// Autark.exe as Node (ELECTRON_RUN_AS_NODE, sleeper-main.ts – Smart App Control blocks every new unsigned executable),
// without window, runtime or database: one outbound WebSocket to the meeting server under the helper's own key
// (wake-sign.ts; findable, pinning nobody). Only a pinned device's introduction can open a direct WebRTC
// channel. It carries one sealed 'pair' request: a fresh, signed wake. The helper answers there and starts the app;
// anything else is refused. A wake a device sent by itself (`auto`) starts the app only while the company rests (deps.rests); else the
// helper answers that it was closed and waits on. It ends too when the server hands its key to another helper (close 4009) or the app starts
// by itself (run-state.json), and quietly once its company is gone (deps.gone, 21.12.2026: a removed company's folder came back).
// Reconnects by shared/flow/again.ts (PACE.link); 60 s without a server ping ends the socket;
// the server's text beat is echoed. Box key and seal: shared/link.
// 29.12.2026: at the same time it waits at the public relays (sleeper-relays.ts), where a wake arrives without our server; the first
// valid wake counts, and both ways share one decision (wake-judge.ts).
// 12.1.21 (24.12.2026): when nobody could wake this PC (wake-sign.ts wakeable) it never connects – sleeper-main.ts then only keeps the time.
// Owns: the helper's server connection and its app start. Never: tunnels data, answers anything but a wake, starts
// anything but the app, or logs keys.

import type { KeyObject } from 'node:crypto';
import { importPrivate, signEd25519, b64url } from './keys.ts';
import { PAIR_INFO, TakenKeys, boxText, fromSender, helloText, newBox, openJson, sealJson, type Box } from '../../shared/link/index.ts';
import { waitAtRelays, type AtRelaysDeps } from './sleeper-relays.ts';
import { WakeJudge, type Answer, type Verdict } from './wake-judge.ts';
import { wakeable, wakeFpOf, type WakeFile } from './wake-sign.ts';
import { againIn, jittered, PACE } from '../../shared/flow/again.ts';
import { DirectWire, only, word, type Frame } from './rendezvous/direct-wire.ts';
import { PcRtc } from './rendezvous/pc-rtc.ts';
import { DEFAULT_STUN, helloApp, RELAY_BEAT, RELAY_WATCHDOG_MS } from '../../shared/model/relay.ts';
import { WAKE_CLOSED } from '../../shared/model/wake.ts';

/** The part of a `ws` WebSocket the helper uses. */
export interface SleeperSocket {
  on(event: 'message', listener: (data: Buffer, isBinary: boolean) => void): unknown;
  on(event: 'ping' | 'open', listener: () => void): unknown;
  on(event: 'close', listener: (code: number) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  send(data: string): void;
  close(): void;
  terminate(): void;
}

export interface SleeperDeps {
  file: WakeFile;
  rtc?: Pick<PcRtc, 'answer' | 'stop'>;
  socket(url: string): SleeperSocket;
  /** Starts in the background. For an automatic wake the app must still be resting when it takes the start. */
  startApp(restOnly: boolean): void;
  exit(): void;
  /** Its company is gone (sleeper-life.ts companyGone): looked at before each connection and wait and at each server ping, then it ends. */
  gone?(): boolean;
  /** Its company rests (shared/model/company-rest.ts resting): asked anew at each wake a PC sent by itself; missing = it does not. */
  rests?(): boolean;
  /** Opens the lines to the public relays (lines.ts); without it the helper waits at the meeting server only. */
  find?: AtRelaysDeps['open'];
  /** The wakes taken so far (wake-judge.ts TAKEN_FILE). */
  taken?: { read(): string; write(text: string): void };
  /** The meeting server took the connection of the last `socket` (sleeper-main.ts keeps its address). */
  ready?(): void;
  now?(): number;
  timers?: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
  log?(line: string): void;
}

/** After the answer to a wake: the socket gets this long to send it before the helper ends. */
const FLUSH_MS = 1_000;
export const REFUSED = { ok: false, error: { code: 'forbidden', message: 'This PC wakes only for its own linked devices.' } };
/** The answer to a wake a PC sent by itself while the company does not rest. */
export const CLOSED = { ok: false, error: { code: WAKE_CLOSED, message: 'Autark was closed there, so only a person starts it.' } };
const REPLIES: Readonly<Record<Answer, object>> = { ok: { ok: true }, closed: CLOSED, refused: REFUSED };

const realTimers = {
  set: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clear: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class Sleeper {
  private readonly deps: SleeperDeps;
  private readonly timers: NonNullable<SleeperDeps['timers']>;
  private readonly key: KeyObject;
  private readonly fp: string;
  private box: Promise<Box> = newBox();
  /** The senders' keys this box has taken: each request is answered once. */
  private taken = new TakenKeys();
  private readonly judge: WakeJudge;
  private leaveRelays?: () => void;
  private readonly rtc: Pick<PcRtc, 'answer' | 'stop'>;
  private ws?: SleeperSocket;
  private ready = false;
  private attempt = 0;
  private watchdog?: unknown;
  private retry?: unknown;
  private ended = false;

  constructor(deps: SleeperDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? realTimers;
    const log = deps.log ?? (() => {});
    this.rtc = deps.rtc ?? new PcRtc({
      stun: () => deps.file.stun ?? DEFAULT_STUN,
      log: { debug: log, info: log, warn: log, error: log },
    });
    this.key = importPrivate(deps.file.key.pkcs8);
    this.fp = wakeFpOf(deps.file.key.pub);
    this.judge = new WakeJudge({ wakeFp: this.fp, pins: deps.file.pins, rests: () => deps.rests?.() === true, ...deps.taken, log });
  }

  /** Waits at the meeting server and at the public relays; without anyone who could wake this PC there is nothing to wait for. */
  start(): void {
    const { file, find, log } = this.deps;
    if (this.ended || !wakeable(file)) return;
    if (file.relay !== undefined) this.connect(file.relay);
    if (this.ended || !file.find || !find) return;
    this.leaveRelays = waitAtRelays({ file, open: find, take: (...wake) => this.take(...wake), done: () => this.end(), log });
  }

  /** The one decision about a wake, whichever way it came; it starts the app. */
  private take(...wake: Parameters<WakeJudge['judge']>): Verdict {
    if (this.goneNow()) return { answer: 'refused' };
    const verdict = this.judge.judge(...wake);
    if (verdict.start) {
      this.deps.log?.('woken by a linked device: starting the app');
      this.deps.startApp(verdict.start.restOnly);
    }
    return verdict;
  }

  /** Ends the helper: the socket closes and nothing reconnects. */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.rtc.stop();
    this.leaveRelays?.();
    for (const handle of [this.watchdog, this.retry]) if (handle !== undefined) this.timers.clear(handle);
    try { this.ws?.close(); } catch { /* closing */ }
    this.deps.exit();
  }

  /** Ends the helper when its company is gone; true then. */
  private goneNow(): boolean {
    if (this.ended || !this.deps.gone?.()) return this.ended;
    this.end();
    return true;
  }

  private connect(relay: string): void {
    if (this.goneNow()) return;
    let ws: SleeperSocket;
    try { ws = this.deps.socket(relay); } catch { this.again(relay); return; }
    this.ws = ws;
    this.arm();
    ws.on('message', (data, isBinary) => {
      if (this.ended || this.ws !== ws) return;
      this.arm();
      if (isBinary) return; // no tunnels here
      let frame: Frame;
      try { frame = JSON.parse(data.toString('utf8')) as Frame; } catch { return; }
      if (frame && typeof frame === 'object') void this.control(ws, frame).catch((error: unknown) => this.deps.log?.(`a meeting server frame failed: ${String(error)}`));
    });
    ws.on('ping', () => { if (this.ws === ws && !this.goneNow()) this.arm(); });
    ws.on('close', (code) => { if (this.ws === ws) this.closed(code, relay); });
    ws.on('error', () => undefined);
  }

  private async control(ws: SleeperSocket, frame: Frame): Promise<void> {
    if (frame.t === 'challenge' && typeof frame.n === 'string' && frame.n.length <= 64) {
      const sign = (text: string) => b64url(signEd25519(this.key, Buffer.from(text, 'utf8')));
      const box = (await this.box).pub;
      if (this.ws !== ws || this.ended) return;
      send(ws, { t: 'hello', directOnly: true, v: 1, pub: this.deps.file.key.pub, sig: sign(helloText(frame.n)), box, boxSig: sign(boxText(box)), peers: [], findable: true, ...helloApp() });
    } else if (frame.t === 'ready') {
      if (frame.directOnly !== true) { this.ready = false; ws.close(); return; }
      this.ready = true;
      this.attempt = 0;
      this.deps.ready?.();
      this.deps.log?.('waiting for a direct wake');
    } else if (frame.t === 'intro' && frame.op === 'offer' && this.ready && Number.isSafeInteger(frame.ref)) {
      this.offer(ws, frame);
    } else if (frame.t === RELAY_BEAT) {
      send(ws, { t: RELAY_BEAT });
    }
  }

  private offer(ws: SleeperSocket, { from, pub, sdp, ref }: Frame): void {
    const reply = (answer?: string) => this.ws === ws && this.ready && !this.ended
      && send(ws, { t: 'intro', ref, ...(answer ? { op: 'answer', sdp: answer } : { op: 'no' }) });
    // No ICE work or public address disclosure for a stranger. The signature is still mandatory on the channel.
    if (typeof from !== 'string' || typeof sdp !== 'string' || !this.deps.file.pins.some((pin) => pin.fp === from && pin.pub === pub)) {
      reply();
      return;
    }
    this.rtc.answer(from, {
      sdp, reply,
      accept: (socket) => {
        if (this.goneNow()) return socket.close();
        const wire = new DirectWire(this.timers, 10_000, () => {});
        if (!wire.attach(socket)) return;
        wire.receive = (first) => {
          wire.receive = undefined;
          if (first.t !== 'pair' || !only(first, 'e', 'c') || !word(first.e) || first.e.length !== 43 || !word(first.c)) return wire.close();
          void this.pair(wire, from, first).catch(() => wire.close());
        };
      },
    });
  }

  private async pair(wire: DirectWire, from: string, frame: Frame): Promise<void> {
    const session = this.box;
    const box = await session;
    const cipher = await fromSender(box, frame.e, PAIR_INFO);
    const body = cipher ? await openJson(cipher, frame.c) : undefined;
    if (!wire.active || this.goneNow()) return;
    const taken = cipher && body !== undefined && session === this.box ? this.taken.take(frame.e as string) : undefined;
    if (taken === 'full') {
      this.box = newBox();
      this.taken = new TakenKeys();
      this.ws?.terminate(); // announce the new box
    }
    if (!cipher || taken !== 'first') { wire.last({ t: 'pairReply', error: 'stale' }); return; }
    const { answer, start } = this.take(body, from, box.pub, (this.deps.now ?? Date.now)());
    // A rest-only start can still be declined. Keep listening until the app really runs.
    if (start && !start.restOnly) this.timers.set(() => this.end(), FLUSH_MS);
    wire.last({ t: 'pairReply', c: await sealJson(cipher, REPLIES[answer]) });
  }

  private closed(code: number, relay: string): void {
    this.ready = false;
    this.ws = undefined;
    if (this.watchdog !== undefined) this.timers.clear(this.watchdog);
    this.watchdog = undefined;
    if (this.ended) return;
    if (code === 4009) { this.deps.log?.('another wake helper took over'); this.end(); return; }
    this.again(relay);
  }

  private again(relay: string): void {
    if (this.goneNow() || this.retry !== undefined) return;
    const delay = jittered(againIn(this.attempt + 1, PACE.link));
    this.attempt++;
    this.retry = this.timers.set(() => { this.retry = undefined; this.connect(relay); }, delay);
  }

  private arm(): void {
    if (this.watchdog !== undefined) this.timers.clear(this.watchdog);
    const ws = this.ws;
    this.watchdog = this.timers.set(() => { this.watchdog = undefined; if (this.ws === ws) ws?.terminate(); }, RELAY_WATCHDOG_MS);
  }
}

function send(ws: SleeperSocket, frame: Frame): boolean {
  try { ws.send(JSON.stringify(frame)); return true; } catch { return false; /* closing: the close handler reconnects */ }
}
