// The page's RPC socket inside a phone app (identity-sync P8, 30.11.2026): the link's frames (shared/link/frames.ts), no
// HTTP, no /ws Hello, no token. In the iPhone web app the shell holds the channel (ui/hosted/link.ts, window.autarkHosted);
// in the Android app and the native iPhone app (apps/ios, 02.12.2026: "AutarkIOS/", native.ts inNativeApp) the app holds it and
// the page talks to the app over its port (native-port.ts): page → app
// {t:'link', f: frame}, app → page {t:'link', f: frame} and the replayed state {t:'link.state', up, pc?} – up while the
// app has a channel to a device of the company for the page. The socket opens once the state says up (at most
// OPEN_LIMIT_MS, as lib/rpc.ts waits for any socket) and closes when it says down or the app's port goes; lib/rpc.ts then
// reconnects as with any socket. The page's own calls take positive ids, the app's negative ones (one channel).
// Owns: choosing the phone socket and the Android one. Never: holds keys, dials, or adds a token.

import { OPEN_LIMIT_MS } from '../../shared/api/protocol.ts';
import { hostedShell, type HostedSocket } from './hosted.ts';
import { inNativeApp } from './native.ts';
import { onNative, sendNative } from './native-port.ts';

/** The app's link state as its replayed 'link.state' says. */
const up = (msg: Record<string, unknown> | undefined): boolean => msg?.up === true;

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
    this.timer = setTimeout(() => { if (this.readyState === 0) this.ended(1006, 'The company’s devices are not reachable right now.'); }, waitMs);
    let linked = false;
    this.offs.push(onNative('link.state', (msg) => {
      linked = up(msg);
      if (linked && this.readyState === 0) {
        // A replay can run inside the constructor, before RPC has set onopen.
        queueMicrotask(() => {
          if (!linked || this.readyState !== 0) return;
          clearTimeout(this.timer);
          this.readyState = 1;
          this.onopen?.({});
        });
      } else if (!linked && this.readyState === 1) this.ended(1006, '');
    }));
    this.offs.push(onNative('link', (msg) => { if (this.readyState === 1 && msg.f && typeof msg.f === 'object') this.onmessage?.({ data: msg.f }); }));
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
