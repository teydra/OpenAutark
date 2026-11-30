// An incoming meeting-server tunnel whose first frame was read already (18.11.2026: an offer for a direct path or the
// handshake's hello – rendezvous/service.ts decides by it): HeldSocket hands that frame and every later one to whoever
// runs the handshake. identity-sync P5 (30.11.2026): helloKind reads – unchecked, only to route – the kind the hello's
// signed row names for a device unknown here (a phone goes to the phone bridge, a PC to the mesh; each checks the row).
// Owns: holding the first frame and the routing peek. Never: trusts what it reads.

import type { SocketLike } from '../channel.ts';

/** The device kind the first row of a hello names (unchecked), or undefined for anything else. */
export function helloKind(data: Uint8Array, isText: boolean): 'pc' | 'phone' | 'web' | undefined {
  if (!isText || data.length > 4096) return undefined;
  try {
    const hello = JSON.parse(Buffer.from(data).toString('utf8')) as { t?: unknown; rows?: Array<{ device?: { kind?: unknown } }> };
    const kind = hello?.t === 'hello' && Array.isArray(hello.rows) ? hello.rows[0]?.device?.kind : undefined;
    return kind === 'pc' || kind === 'phone' || kind === 'web' ? kind : undefined;
  } catch {
    return undefined;
  }
}

/** An incoming tunnel whose first frame was read already: it hands that frame and every later one to the handshake. */
export class HeldSocket implements SocketLike {
  private readonly inner: SocketLike;
  private readonly listeners: Array<(data: Uint8Array, isText: boolean) => void> = [];
  private queue: Array<[Uint8Array, boolean]> = [];
  private started = false;

  constructor(inner: SocketLike) { this.inner = inner; }

  start(data: Uint8Array, isText: boolean): void {
    this.queue.push([data, isText]);
    this.started = true;
    this.inner.onMessage((more, text) => this.deliver(more, text));
  }

  private deliver(data: Uint8Array, isText: boolean): void {
    if (!this.listeners.length) { this.queue.push([data, isText]); return; }
    for (const listener of this.listeners) listener(data, isText);
  }

  send(data: Uint8Array | string): void { this.inner.send(data); }
  close(code?: number, reason?: string): void { this.inner.close(code, reason); }
  onClose(listener: (code?: number) => void): void { this.inner.onClose(listener); }
  onMessage(listener: (data: Uint8Array, isText: boolean) => void): void {
    this.listeners.push(listener);
    if (!this.started) return;
    const queued = this.queue;
    this.queue = [];
    for (const [data, isText] of queued) listener(data, isText);
  }
}
