// The wake helper ("sleeper"): what runs while this PC's app is closed, so my other devices can start it again. The same
// Autark.exe as Node (ELECTRON_RUN_AS_NODE, sleeper-main.ts – Smart App Control blocks every new unsigned executable),
// without window, runtime or database: one outbound WebSocket to the meeting server under the helper's own key
// (wake-sign.ts; findable, pinning nobody), and one message it takes: a sealed 'pair' request carrying a wake signed by
// one of my own linked PCs, fresh and once (checkWake). Then it answers and starts the app (in the background);
// anything else is refused. A wake a PC sent by itself (`auto`) starts the app only while the company rests (deps.rests); else the
// helper answers that it was closed and waits on. It ends too when the server hands its key to another helper (close 4009) or the app starts
// by itself (run-state.json), and quietly once its company is gone (deps.gone, 21.12.2026: a removed company's folder came back).
// Reconnects by shared/flow/again.ts (PACE.link); 60 s without a server ping ends the socket;
// the server's text beat is echoed. Box key and seal: shared/link.
// 12.1.21 (24.12.2026): when nobody could wake this PC (wake-sign.ts wakeable) it never connects – sleeper-main.ts then only keeps the time.
// Owns: the helper's server connection and its one decision. Never: tunnels data, answers anything but a wake, starts
// anything but the app, or logs keys.

import type { KeyObject } from 'node:crypto';
import { importPrivate, signEd25519, b64url } from './keys.ts';
import { PAIR_INFO, TakenKeys, boxText, fromSender, helloText, newBox, openJson, sealJson, type Box } from '../../shared/link/index.ts';
import { byItself, checkWake, wakeable, wakeFpOf, type WakeFile } from './wake-sign.ts';
import { againIn, jittered, PACE } from '../../shared/flow/again.ts';
import { RELAY_BEAT, RELAY_WATCHDOG_MS } from '../../shared/model/relay.ts';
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
  socket(url: string): SleeperSocket;
  /** Starts in the background. For an automatic wake the app must still be resting when it takes the start. */
  startApp(restOnly: boolean): void;
  exit(): void;
  /** Its company is gone (sleeper-life.ts companyGone): looked at before each connection and wait and at each server ping, then it ends. */
  gone?(): boolean;
  /** Its company rests (shared/model/company-rest.ts resting): asked anew at each wake a PC sent by itself; missing = it does not. */
  rests?(): boolean;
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
  private readonly seen = new Set<string>();
  private ws?: SleeperSocket;
  private attempt = 0;
  private watchdog?: unknown;
  private retry?: unknown;
  private ended = false;

  constructor(deps: SleeperDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? realTimers;
    this.key = importPrivate(deps.file.key.pkcs8);
    this.fp = wakeFpOf(deps.file.key.pub);
  }

  /** Waits at the meeting server; without anyone who could wake this PC there is nothing to wait for there. */
  start(): void { if (wakeable(this.deps.file)) this.connect(this.deps.file.relay); }

  /** Ends the helper: the socket closes and nothing reconnects. */
  end(): void {
    if (this.ended) return;
    this.ended = true;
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
      if (this.ws !== ws) return;
      this.arm();
      if (isBinary) return; // no tunnels here
      let frame: Record<string, unknown>;
      try { frame = JSON.parse(data.toString('utf8')) as Record<string, unknown>; } catch { return; }
      if (frame && typeof frame === 'object') void this.control(ws, frame).catch((error: unknown) => this.deps.log?.(`a meeting server frame failed: ${String(error)}`));
    });
    ws.on('ping', () => { if (this.ws === ws && !this.goneNow()) this.arm(); });
    ws.on('close', (code) => { if (this.ws === ws) this.closed(code, relay); });
    ws.on('error', () => undefined);
  }

  private async control(ws: SleeperSocket, frame: Record<string, unknown>): Promise<void> {
    if (frame.t === 'challenge' && typeof frame.n === 'string' && frame.n.length <= 64) {
      const sign = (text: string) => b64url(signEd25519(this.key, Buffer.from(text, 'utf8')));
      const box = (await this.box).pub;
      send(ws, { t: 'hello', v: 1, pub: this.deps.file.key.pub, sig: sign(helloText(frame.n)), box, boxSig: sign(boxText(box)), peers: [], findable: true });
    } else if (frame.t === 'ready') {
      this.attempt = 0;
      if (this.ws === ws) this.deps.ready?.();
      this.deps.log?.('waiting for a wake at the meeting server');
    } else if (frame.t === 'pair') {
      await this.pair(ws, frame);
    } else if (frame.t === RELAY_BEAT) {
      send(ws, { t: RELAY_BEAT });
    }
  }

  /** A sealed request: a wake from one of my own PCs starts the app, one it sent by itself only a resting company's; anything else is refused. */
  private async pair(ws: SleeperSocket, frame: Record<string, unknown>): Promise<void> {
    const ref = frame.ref;
    const box = await this.box;
    const cipher = await fromSender(box, frame.e, PAIR_INFO);
    const body = cipher ? await openJson(cipher, frame.c) : undefined;
    const taken = cipher && body !== undefined ? this.taken.take(frame.e as string) : undefined;
    if (taken === 'full') { this.box = newBox(); this.taken = new TakenKeys(); ws.terminate(); return; } // the next hello announces the new box
    if (!cipher || taken !== 'first') { send(ws, { t: 'pairReply', ref, error: 'stale' }); return; }
    const mine = !this.ended && checkWake(body, frame.from, this.deps.file.pins, { wakeFp: this.fp, box: box.pub }, (this.deps.now ?? Date.now)(), this.seen);
    const restOnly = mine && byItself(body);
    const woken = mine && (!restOnly || this.deps.rests?.() === true);
    send(ws, { t: 'pairReply', ref, c: await sealJson(cipher, woken ? { ok: true } : mine ? CLOSED : REFUSED) });
    if (!woken) return;
    this.deps.log?.('woken by a linked PC: starting the app');
    this.deps.startApp(restOnly);
    // A rest-only start can still be declined. Keep listening until the app really runs.
    if (!restOnly) this.timers.set(() => this.end(), FLUSH_MS);
  }

  private closed(code: number, relay: string): void {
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

function send(ws: SleeperSocket, frame: Record<string, unknown>): void {
  try { ws.send(JSON.stringify(frame)); } catch { /* closing: the close handler reconnects */ }
}
