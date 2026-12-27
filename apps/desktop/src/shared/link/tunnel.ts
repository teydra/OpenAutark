// One meeting-server tunnel as a Wire (identity-sync P3, 30.11.2026: was
// runtime/devices/rendezvous/tunnel.ts), so the usual pinned-key handshake and channel
// run through the relay unchanged. Frames to the relay are [u32 tunnel id][flags][≤ 60 KiB chunk]; a longer message is
// split (flag MORE) and joined again here, up to the channel's 8 MiB frame. Text frames (the handshake) are sealed to the
// other device with the tunnel's counter cipher (seal.ts) – the relay sees ciphertext only. Sealing and opening are
// asynchronous: sends leave and messages are delivered strictly in order (a channel frame never overtakes the sealed
// text before it). What a relay or an undecided device can make this one hold stays small: until a sealed text frame of
// the other end opened (only it holds the keys) and this end sent something of its own (its hello, or its welcome to the
// other's), every message stays ≤ 16 KiB and a binary one ends the tunnel (a handshake starts with text); text messages
// stay ≤ 16 KiB after that too. The bytes: test/link-vectors/link-v1.json. A message of many chunks is on its
// way for minutes when the server lets bytes through slowly: `movedAt` says when its last chunk came (devices/rpc-peer.ts).
// Owns: framing, joining, the text seal, those caps and the close of one tunnel. Never: the relay connection itself or
// trust decisions (the handshake makes them).

import { concat, utf8, writeU32, type Bytes } from '../bytes.ts';
import type { CloseWhy, Wire } from './channel.ts';
import type { CounterCipher } from './seal.ts';

export const HEADER = 5;
export const CHUNK = 60 * 1024;
const TEXT = 1;
const MORE = 2;
const MAX_MESSAGE = 8 * 1024 * 1024 + 1024;
/** Handshake text frames are ≤ 4 KiB (dial.ts); sealed and with headroom. */
export const MAX_TEXT = 16 * 1024;

export interface TunnelLink {
  /** One binary frame to the relay (header included). */
  send(frame: Uint8Array): void;
  /** Tells the relay this end closed the tunnel. */
  close(): void;
}

export class Tunnel implements Wire {
  readonly tid: number;
  /** Fingerprint of the device at the other end. */
  readonly peer: string;
  closed = false;
  /** When this end got the tunnel (main 7936463e: the log line that says how long it lived). */
  readonly born = Date.now();
  private readonly link: TunnelLink;
  private readonly cipher: CounterCipher;
  private readonly messageListeners: Array<(data: Uint8Array, isText: boolean) => void> = [];
  private readonly closeListeners: Array<(code?: number, why?: CloseWhy) => void> = [];
  /** Sends and deliveries wait here only while a text frame is being sealed or opened. */
  private sending: Promise<void> = Promise.resolve();
  private sealing = 0;
  private delivering: Promise<void> = Promise.resolve();
  private opening = 0;
  private parts: Uint8Array[] = [];
  private size = 0;
  private moved: number | undefined;
  /** A sealed text frame of the other end opened: it holds the tunnel keys. */
  private proven = false;
  /** This end sent something itself: it dialed, or it took up what the other end asked. */
  private said = false;

  constructor(tid: number, peer: string, link: TunnelLink, cipher: CounterCipher) {
    this.tid = tid;
    this.peer = peer;
    this.link = link;
    this.cipher = cipher;
  }

  send(data: Uint8Array | string): void {
    if (this.closed) return;
    this.said = true;
    if (typeof data !== 'string' && !this.sealing) { this.frames(data, false); return; }
    const body = typeof data === 'string' ? this.cipher.seal(utf8(data)) : Promise.resolve(data);
    body.catch(() => undefined);
    this.sealing++;
    this.sending = this.sending.then(async () => { this.frames(await body, typeof data === 'string'); })
      .catch(() => this.close()).finally(() => { this.sealing--; });
  }

  private frames(body: Uint8Array, isText: boolean): void {
    let offset = 0;
    do {
      if (this.closed) return; // the link closed it (send pressure)
      const chunk = body.subarray(offset, offset + CHUNK);
      const more = offset + chunk.length < body.length;
      const frame = new Uint8Array(HEADER + chunk.length);
      writeU32(frame, this.tid);
      frame[4] = (isText ? TEXT : 0) | (more ? MORE : 0);
      frame.set(chunk, HEADER);
      this.link.send(frame);
      offset += chunk.length;
    } while (offset < body.length);
  }

  /** A binary frame from the relay for this tunnel. */
  receive(frame: Uint8Array): void {
    if (this.closed || frame.length < HEADER) return;
    const flags = frame[4];
    const chunk = frame.subarray(HEADER);
    const open = this.proven && this.said;
    this.size += chunk.length;
    if (this.size > (!open || flags & TEXT ? MAX_TEXT : MAX_MESSAGE)) { this.close(); return; }
    if (!open && !(flags & TEXT) && !this.opening) { this.close(); return; }
    this.parts.push(chunk.slice());
    if (flags & MORE) { this.moved = Date.now(); return; }
    const whole: Bytes = this.parts.length === 1 ? new Uint8Array(this.parts[0]) : concat(...this.parts);
    this.parts = [];
    this.size = 0;
    if (!(flags & TEXT) && !this.opening) { this.emit(whole, false); return; }
    const data = flags & TEXT ? this.cipher.open(whole) : Promise.resolve(whole);
    this.opening++;
    this.delivering = this.delivering.then(async () => {
      const plain = await data;
      if (this.closed) return;
      if (!plain || (!(flags & TEXT) && !(this.proven && this.said))) { this.close(); return; }
      if (flags & TEXT) this.proven = true;
      try { this.emit(plain, (flags & TEXT) !== 0); } catch (error) { void Promise.reject(error); } // surfaces; the next still come
    }).finally(() => { this.opening--; });
  }

  private emit(data: Uint8Array, isText: boolean): void {
    for (const listener of this.messageListeners) listener(data, isText);
  }

  close(): void {
    if (this.closed) return;
    try { this.link.close(); } catch { /* the relay is gone */ }
    this.ended();
  }

  /** The relay ended the tunnel (the other end left, the pin ended, the relay connection went away). */
  ended(why?: CloseWhy): void {
    if (this.closed) return;
    this.closed = true;
    this.parts = [];
    void Promise.resolve().then(() => { for (const listener of this.closeListeners) listener(undefined, why); });
  }

  onMessage(listener: (data: Uint8Array, isText: boolean) => void): void { this.messageListeners.push(listener); }
  onClose(listener: (code?: number, why?: CloseWhy) => void): void { this.closeListeners.push(listener); }
  movedAt(): number | undefined { return this.moved; }
}
