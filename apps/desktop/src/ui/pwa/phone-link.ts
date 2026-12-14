// The page's RPC socket inside a phone app (identity-sync P8, 30.11.2026): the link's frames (shared/link/frames.ts), no
// HTTP, no /ws Hello, no token. In the iPhone web app the shell holds the channel (ui/hosted/link.ts, window.autarkHosted);
// in the Android app and the native iPhone app (apps/ios, 02.12.2026: "AutarkIOS/", native.ts inNativeApp) the app holds it and
// the page talks to the app over its port (native-port.ts): page → app
// {t:'link', f: frame}, app → page {t:'link', f: frame} and the replayed state {t:'link.state', up, pc?} – up while the
// app has a channel to a device of the company for the page. The socket opens once the state says up (at most
// OPEN_LIMIT_MS, as lib/rpc.ts waits for any socket) and closes when it says down or the app's port goes; lib/rpc.ts then
// reconnects as with any socket. The page's own calls take positive ids, the app's negative ones (one channel).
// Owns: choosing the phone socket, the Android one and answering calls on the link. Never: holds keys, dials, or adds a token.

import { OPEN_LIMIT_MS } from '../../shared/api/protocol.ts';
import { hostedShell, type HostedSocket } from './hosted.ts';
import { inNativeApp } from './native.ts';
import { isCall, type CallFrame } from '../../shared/link/frames.ts';
import { onNative, sendNative } from './native-port.ts';

/** The app's link state as its replayed 'link.state' says. */
const up = (msg: Record<string, unknown> | undefined): boolean => msg?.up === true;

/** The socket open on the app's port now (lib/rpc.ts keeps at most one), else null. */
let current: NativeLinkSocket | null = null;
let answering = false;

// Only the iOS simulator E2E bridge installs the flag. Never send frame data or identifiers.
function traceSocket(event: 'open' | 'unavailable'): void {
  if (typeof window !== 'undefined' && (window as Window & { __autarkE2ERpcTrace?: boolean }).__autarkE2ERpcTrace === true) {
    sendNative({ t: 'e2e.rpc-socket', event });
  }
}

/**
 * A device's call (the sync's window, ui/pwa/units.ts) that reaches the page while none of its sockets is open – the page still
 * starting, or between two sockets after the link went down and up – had no one to hear it, and the device waited for its call
 * deadline (2 min) with every line to this phone held back (iOS Store-E2E 47135782265, 03.12.2026: the link-up waited at 'lists').
 * It hears 'unavailable' at once, as from an app with no page (apps/ios PageLink), and the device tries again.
 */
function answerWhileClosed(): void {
  if (answering) return;
  answering = true;
  onNative('link', (msg) => {
    if (current?.readyState === 1) return;
    const f = msg.f;
    if (!isCall(f)) return;
    if (sendNative({ t: 'link', f: { id: f.id, error: { code: 'unavailable', message: 'The page on this phone is not open yet.' } } })) {
      traceSocket('unavailable');
    }
  });
}

/** A WebSocket-like over the phone app's port (Android or the native iPhone app): objects in, objects out (`frames`). */
export class NativeLinkSocket implements HostedSocket {
  readonly frames = true as const;
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  private readonly offs: Array<() => void> = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(waitMs = OPEN_LIMIT_MS) {
    answerWhileClosed();
    this.timer = setTimeout(() => { if (this.readyState === 0) this.ended(1006, 'The company’s devices are not reachable right now.'); }, waitMs);
    let linked = false, syncTrace = false;
    this.offs.push(onNative('link.state', (msg) => {
      linked = up(msg);
      syncTrace = msg.syncReady === true;
      if (linked && this.readyState === 0) {
        // A replay can run inside the constructor, before RPC has set onopen.
        queueMicrotask(() => {
          if (!linked || this.readyState !== 0) return;
          clearTimeout(this.timer);
          this.readyState = 1;
          current = this;
          traceSocket('open');
          this.onopen?.({});
          if (current === this && syncTrace) sendNative({ t: 'sync.ready' });
        });
      } else if (!linked && this.readyState === 1) this.ended(1006, '');
    }));
    this.offs.push(onNative('sync.probe', ({ probe }) => {
      if (current === this && typeof probe === 'number' && Number.isSafeInteger(probe)) sendNative({ t: 'sync.ready', probe });
    }));
    this.offs.push(onNative('link', ({ f }) => {
      if (this.readyState !== 1 || !f || typeof f !== 'object') return;
      if (syncTrace && isCall(f) && f.method === 'sync.lists') sendNative({ t: 'sync.lists-received', id: f.id });
      this.onmessage?.({ data: f });
    }));
  }

  send(data: string | object): void {
    if (this.readyState !== 1) throw new Error('The socket is not open.');
    const frame = typeof data === 'string' ? JSON.parse(data) as object : data;
    if (!sendNative({ t: 'link', f: frame })) this.ended(1006, '');
  }

  close(code = 1000, reason = ''): void { this.ended(code, reason); }

  private ended(code: number, reason: string): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    if (current === this) current = null;
    clearTimeout(this.timer);
    for (const off of this.offs.splice(0)) off();
    this.onclose?.({ code, reason });
  }
}

/** The page's socket when it runs inside a phone app (the link's frames), else undefined (a browser: its own /ws). */
export function phoneSocket(): HostedSocket | undefined {
  const hosted = hostedShell();
  if (hosted) return hosted.socket('/ws');
  return inNativeApp() ? new NativeLinkSocket() : undefined;
}

/** identity-sync P8: what this phone answers when a device of the company calls it on the link (ui/pwa/units.ts: the sync's window). */
const served = new Map<string, (params: unknown) => Promise<unknown>>();

/** Answers `method` when a device calls this phone on its link; returns the off switch. */
export function serve(method: string, handler: (params: unknown) => Promise<unknown>): () => void {
  served.set(method, handler);
  return () => { if (served.get(method) === handler) served.delete(method); };
}

/** One call from the device: its handler's answer, or an error frame (never thrown). */
export function serveCall(call: CallFrame, write: (frame: unknown) => void): void {
  const handler = served.get(call.method);
  const fail = (code: string, message: string) => { try { write({ id: call.id, error: { code, message } }); } catch { /* closed */ } };
  if (!handler) { fail('not_found', `Unknown method ${call.method}.`); return; }
  handler(call.params).then((result) => { try { write({ id: call.id, result: result ?? null }); } catch { /* closed */ } }, (error: unknown) => fail('conflict', String((error as Error)?.message ?? error).slice(0, 300)));
}

/** True inside a phone app: the page reaches a device over the link (no HTTP route of its own – media-stream.ts, files.ts). */
export function onPhoneLink(): boolean {
  return hostedShell() !== undefined || inNativeApp();
}

/** How long the phone app gets to keep an ```app frame before the page gives up on it. */
const FRAME_WAIT_MS = 3_000;

/**
 * identity-sync P8: an ```app frame inside a phone app – the sandbox document came over the link (blocks.sandboxDoc) and the
 * phone's own shell serves it from this page's origin with its policy: the iPhone web app's worker (autarkHosted.frame),
 * the Android or native iPhone app's local entrance ({t:'frame'} → {t:'frame', key, ok}). Resolves with the frame's URL.
 */
export function phoneFrame(key: string, html: string, policy: string): Promise<string> {
  const hosted = hostedShell();
  if (hosted?.frame) return hosted.frame(key, html, policy);
  return new Promise((resolve, reject) => {
    let off: () => void = () => undefined;
    const timer = setTimeout(() => { off(); reject(new Error('The app did not take the frame.')); }, FRAME_WAIT_MS);
    off = onNative('frame', (msg) => {
      if (msg.key !== key) return;
      clearTimeout(timer);
      off();
      if (msg.ok === true) resolve(new URL(`/sandbox/frame/${key}`, location.href).href); else reject(new Error('The app did not take the frame.'));
    });
    if (!sendNative({ t: 'frame', key, html, policy })) { clearTimeout(timer); off(); reject(new Error('The app did not take the frame.')); }
  });
}
