// The encrypted message channel after the handshake (identity-sync P3, 30.11.2026: was runtime/devices/channel.ts): JSON messages as binary frames
// [u64 counter][AES-256-GCM ciphertext ‖ tag], one key per direction, the counter as nonce, strictly increasing
// (replay, reorder and a text frame after the handshake end the channel). WebCrypto is asynchronous: send() takes the
// next counter at once and the frames leave in counter order; frames are opened in parallel and delivered in arrival
// order. Messages that arrive before anyone listens wait (≤ 256) and go, in order, to every listener registered in the
// same synchronous run (a microtask later). close() refuses new sends at once, lets the frames already sent leave, then
// closes the wire. When the wire ends, the channel is closed at once; what had arrived is still handed out, then the end is told.
// B-087: a message whose frame would pass MAX_FRAME is refused in send() before its counter is used (the other side
// would drop the whole link for it).
// Owns: the Wire a link runs over, the framing, the counters and the backlog. Never: the handshake (handshake.ts,
// dial.ts), trust, or what the messages mean.

import { WorkforceError } from '../errors.ts';
import { concat, fromUtf8, readU64, u64, utf8, type Bytes } from '../bytes.ts';
import { aesKey, open, seal, type Key } from './crypto.ts';
import type { PeerVersion, SessionKeys } from './handshake.ts';

/** Why a socket error ended a link (logged with the close; no content, no peer address). */
export interface CloseWhy { error?: string; syscall?: string; localGone?: boolean; ageMs?: number; buffered?: number }

/**
 * What a link runs over: a WebSocket, a meeting-server tunnel (tunnel.ts), a WebRTC data channel. A string is a
 * handshake text frame, bytes are a channel frame. `D`: the byte type the wire hands its listeners (the runtime's Buffer).
 */
export interface Wire<D extends Uint8Array = Uint8Array> {
  send(data: Uint8Array | string): void;
  close(code?: number, reason?: string): void;
  onMessage(listener: (data: D, isText: boolean) => void): void;
  /** `code`: the close code when the wire knows one (REFUSED_CLOSE: the other side refused this one; a network error is 1006). */
  onClose(listener: (code?: number, why?: CloseWhy) => void): void;
  /** When a piece of a message that is not whole yet last came (Date.now()); a wire that cannot see that has none. */
  movedAt?(): number | undefined;
}

/** The close code a device sends when it does not accept the other (unknown device, bad key or signature). */
export const REFUSED_CLOSE = 4003;
/** B-087: the code for a dial that reached the dialing device itself (its dial falls through, unrefused). */
export const SELF_CLOSE = 4000;
/** The largest encrypted frame a device takes; a larger one ends the link. */
export const MAX_FRAME = 8 * 1024 * 1024;
/** The counter (8 bytes) and the GCM tag (16) around a message's bytes. */
const FRAME_OVERHEAD = 8 + 16;
const BACKLOG = 256;

export class SecureChannel {
  readonly peerId: string;
  readonly peerPub: Bytes;
  /** identity-sync P2: the link protocol and app version the other side named in its hello or welcome. */
  readonly peerVersion: PeerVersion;
  /** No more sends: this side closed it, or the wire ended. */
  closed = false;
  /** Its end is told: nothing is handed out any more. */
  private over = false;
  /** Hears every message with the bytes of its frame, for a count (rendezvous/phone-kinds.ts); undefined: nobody counts. */
  onFrame: ((message: unknown, bytes: number, way: 'out' | 'in') => void) | undefined;
  private readonly wire: Wire;
  private readonly sendKey: Promise<Key>;
  private readonly receiveKey: Promise<Key>;
  private sendCounter = 0n;
  private arrivedCounter = -1n;
  /** The last frame handed to the wire, and how many are still being sealed. */
  private sending: Promise<void> = Promise.resolve();
  private unsent = 0;
  private wireClosed = false;
  private delivering: Promise<void> = Promise.resolve();
  /** Frames that arrived and are still being opened. */
  private opening = 0;
  private listeners: Array<(message: unknown, bytes: number) => void> = [];
  private backlog: Array<[message: unknown, bytes: number]> = [];
  private flushing = false;
  private closeListeners: Array<(code?: number, why?: CloseWhy) => void> = [];
  /** How it ended, for a listener that comes after. */
  private ended: [code?: number, why?: CloseWhy] = [];

  constructor(wire: Wire, keys: SessionKeys, peer: { id: string; pub: Uint8Array; version: PeerVersion }) {
    this.wire = wire;
    this.sendKey = aesKey(keys.send);
    this.receiveKey = aesKey(keys.receive);
    for (const key of [this.sendKey, this.receiveKey]) key.catch(() => undefined); // a bad key fails each send or open (and closes)
    this.peerId = peer.id;
    this.peerPub = new Uint8Array(peer.pub);
    this.peerVersion = peer.version;
    wire.onMessage((data, isText) => this.receive(data, isText));
    wire.onClose((code, why) => {
      this.wireClosed = this.closed = true;
      // What arrived before the end is still being opened: it is handed out first (a phone's last answer, its close right behind it).
      if (this.opening) void this.delivering.then(() => this.end(code, why)); else this.end(code, why);
    });
  }

  /**
   * Seals `message` as the next frame. Throws (nothing sent, no counter used) when the channel is closed, and a
   * 'bad_request' WorkforceError (details.reachable false) for a message too large for one frame. The promise resolves
   * once the frame went to the wire (or the channel closed); it never rejects. `onWritten`: it went, with its size there.
   */
  send(message: unknown, onWritten?: (bytes: number) => void): Promise<void> {
    if (this.closed) throw new Error('Channel closed');
    const plain = utf8(JSON.stringify(message));
    if (plain.length + FRAME_OVERHEAD > MAX_FRAME) {
      const mb = (plain.length / 1024 / 1024).toFixed(1);
      throw new WorkforceError('bad_request', `Too large for the link: ${mb} MB (at most 8 MB per message).`, { details: { reachable: false, bytes: plain.length } });
    }
    const counter = this.sendCounter++;
    this.count(message, plain.length + FRAME_OVERHEAD, 'out');
    const sealing = this.sendKey.then((key) => seal(key, counter, plain));
    sealing.catch(() => undefined); // handled in the chain below; this keeps a failure from counting as unhandled meanwhile
    this.unsent++;
    this.sending = this.sending.then(async () => {
      const body = await sealing;
      if (!this.wireClosed) {
        this.wire.send(concat(u64(counter), body));
        try { onWritten?.(plain.length + FRAME_OVERHEAD); } catch { /* a diagnostic must not close the channel */ }
      }
    }).catch(() => this.close()).finally(() => { this.unsent--; });
    return this.sending;
  }

  /** Frames that arrived before the channel existed (the answering side's early frames). */
  feed(frames: Uint8Array[]): void {
    for (const frame of frames) this.receive(frame, false);
  }

  private receive(frame: Uint8Array, isText: boolean): void {
    if (this.closed) return;
    if (isText || frame.length < FRAME_OVERHEAD || frame.length > MAX_FRAME) { this.close(); return; } // after the handshake only frames
    const counter = readU64(frame, 0);
    if (counter <= this.arrivedCounter) { this.close(); return; } // replay or reorder
    this.arrivedCounter = counter;
    const opening = this.receiveKey.then((key) => open(key, counter, frame.subarray(8)), () => undefined);
    this.opening++;
    this.delivering = this.delivering.then(async () => {
      const plain = await opening;
      if (this.over) return;
      let message: unknown;
      try { message = plain ? JSON.parse(fromUtf8(plain)) : undefined; } catch { message = undefined; }
      if (message === undefined) { this.close(); return; }
      this.count(message, frame.length, 'in');
      try { this.deliver(message, frame.length); } catch (error) { void Promise.reject(error); } // a listener's error surfaces; the next frames still come
    }).finally(() => { this.opening--; });
  }

  private count(message: unknown, bytes: number, way: 'out' | 'in'): void {
    try { this.onFrame?.(message, bytes, way); } catch { /* a diagnostic must not close the channel */ }
  }

  private deliver(message: unknown, bytes: number): void {
    if (!this.listeners.length || this.flushing) { // while the backlog waits for its flush, newer ones queue behind it
      if (this.backlog.length >= BACKLOG) { this.close(); return; }
      this.backlog.push([message, bytes]);
      return;
    }
    for (const listener of this.listeners) listener(message, bytes);
  }

  /** `bytes`: the message's size on the wire. */
  onMessage(listener: (message: unknown, bytes: number) => void): void {
    this.listeners.push(listener);
    if (!this.backlog.length || this.flushing) return;
    this.flushing = true;
    void Promise.resolve().then(() => { // in order, before anything newer, to all listeners of this synchronous run
      this.flushing = false;
      for (const message of this.backlog.splice(0)) for (const each of [...this.listeners]) each(...message);
    });
  }

  /** `code`: the wire's close code (1000 when this side closed it). Added after the end, it hears it a microtask later. */
  onClose(listener: (code?: number, why?: CloseWhy) => void): void {
    if (this.over) void Promise.resolve().then(() => listener(...this.ended));
    else this.closeListeners.push(listener);
  }

  /** When a piece of a longer message last came (Wire.movedAt): it is on its way, however slow the line. */
  movedAt(): number | undefined { return this.wire.movedAt?.(); }

  /** Ends it at once, also while the last frames of an ended wire are being opened. */
  close(): void {
    if (this.over) return;
    const shut = () => { if (!this.wireClosed) { this.wireClosed = true; this.wire.close(1000, 'bye'); } };
    if (this.unsent) void this.sending.then(shut); else shut(); // the frames already sent leave first
    this.end(1000);
  }

  private end(code?: number, why?: CloseWhy): void {
    if (this.over) return;
    this.over = this.closed = true;
    this.ended = [code, why];
    this.backlog = [];
    for (const listener of this.closeListeners) listener(code, why);
  }
}
