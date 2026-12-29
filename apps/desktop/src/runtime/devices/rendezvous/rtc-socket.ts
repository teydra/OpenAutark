// F25 stage 2 (16.11.2026): a WebRTC data channel (werift, PC ↔ PC: pc-rtc.ts) as a SocketLike (devices/channel.ts), so
// the two PCs run the usual pinned-key handshake and SecureChannel over it – DTLS is only the outer wrapper, never what
// this PC trusts. Text messages (the handshake, ≤ 4 KiB) go as strings. A binary channel frame is cut into
// pieces [flags][bytes] of 16 KiB (flag MORE: another piece follows; every piece but the last is exactly 16 KiB, which
// fits any SCTP max-message-size) and joined again here, up to the channel's 8 MiB frame limit.
// Until the link marks the socket trusted (the handshake done: mesh.ts accept, reach.ts), at most 16 KiB arrive in all and
// binary data before the first text ends it – as on a tunnel (tunnel.ts). A piece out of shape ends it, and so does a
// send buffer past 16 MiB: that way is too slow, and the mesh redials (no fallback).
// Owns: framing, those caps and the close semantics of one data channel. Never: ICE, signalling or trust decisions.

import { PersonSetup, SETUP_MESSAGE } from '../person-setup.ts';
import type { SocketLike } from '../channel.ts';

/** The part of werift's RTCDataChannel this socket uses. */
export interface DataChannelLike {
  readonly bufferedAmount: number;
  send(data: Buffer | string): void;
  close(): void;
  readonly onMessage: { subscribe(listener: (data: string | Buffer) => void): unknown };
  readonly stateChanged: { subscribe(listener: (state: string) => void): unknown };
}

/** Bytes of a frame per piece. */
export const PIECE = 16 * 1024;
const MORE = 1;
const MAX_MESSAGE = 8 * 1024 * 1024 + 1024;
/** Everything the other end may send before the handshake is done. */
export const MAX_EARLY = 16 * 1024;
/** Unsent bytes past which this way ends (the mesh redials, no fallback). */
export const MAX_BUFFERED = 16 * 1024 * 1024;

export class RtcSocket implements SocketLike {
  closed = false;
  /** The code it closed with (REFUSED_CLOSE: the handshake refused the key; 1006: the data channel went away). */
  code?: number;
  /** How it runs: straight, or through a company PC that passes on (pass.ts). */
  way: 'rtc' | 'pc' = 'rtc';
  private readonly channel: DataChannelLike;
  private readonly messageListeners: Array<(data: Buffer, isText: boolean) => void> = [];
  private readonly closeListeners: Array<(code?: number) => void> = [];
  private parts: Buffer[] = [];
  private size = 0;
  private early = 0;
  private spoke = false;
  private trust = false;
  private texts = false;
  /** A short, sealed pairing or My ID exchange. Never accepts binary, even after the first text. */
  textOnly(): void { this.texts = true; }
  private setup?: PersonSetup;
  private first?: (data: Buffer) => boolean;
  /** True replays this first frame to the handshake just installed. */
  route(first: (data: Buffer) => boolean): void { this.first = first; }
  person(mine: boolean): void { this.setup = new PersonSetup(this, mine); }
  proved(): void { this.setup?.proved(); this.trusted(); }

  constructor(channel: DataChannelLike) {
    this.channel = channel;
    channel.onMessage.subscribe((data) => this.receive(data));
    channel.stateChanged.subscribe((state) => { if (state === 'closed') this.ended(1006); });
  }

  /** The handshake is done: the early caps end (the channel's own limits hold from here). */
  trusted(): void { this.trust = true; }

  /** A string (a handshake text) or a channel frame – the link core hands Uint8Arrays (identity-sync P3), not Buffers. */
  send(data: Uint8Array | string): void {
    if (this.closed) return;
    if (this.texts && (typeof data !== 'string' || Buffer.byteLength(data) > MAX_EARLY)) return this.close(4000, 'bad text');
    if (this.channel.bufferedAmount > MAX_BUFFERED) { this.close(1006, 'send buffer full'); return; }
    try {
      if (typeof data === 'string') { this.channel.send(data); this.setup?.sent(); return; }
      let offset = 0;
      do {
        const chunk = data.subarray(offset, offset + PIECE);
        offset += chunk.length;
        const piece = Buffer.allocUnsafe(1 + chunk.length);
        piece[0] = offset < data.length ? MORE : 0;
        piece.set(chunk, 1);
        this.channel.send(piece);
      } while (offset < data.length);
    } catch {
      this.close(1006, 'send failed');
    }
  }

  private receive(data: string | Buffer): void {
    if (this.closed) return;
    const isText = typeof data === 'string';
    const bytes = isText ? Buffer.from(data, 'utf8') : data;
    if (this.texts && !isText) return this.close(4000, 'not text');
    if (!this.trust && !this.texts) {
      this.early += bytes.length;
      if (this.early > MAX_EARLY || (!isText && !this.spoke)) return this.close(4000, 'not a handshake');
    }
    if (isText) {
      if (this.parts.length || bytes.length > MAX_EARLY) return this.close(4000, 'bad text');
      this.spoke = true;
      if (this.first) {
        const first = this.first;
        this.first = undefined;
        try { if (!first(bytes) || this.closed) return; } catch { return this.close(4000, 'bad opening'); }
      }
      return this.emit(bytes, true);
    }
    const more = bytes.length > 0 && bytes[0] === MORE;
    const payload = bytes.length - 1;
    if (payload < 1 || payload > PIECE || (bytes[0] & ~MORE) || (more && payload !== PIECE)) return this.close(4000, 'bad piece');
    this.size += payload;
    if (this.size > MAX_MESSAGE) return this.close(4000, 'too large');
    this.parts.push(Buffer.from(bytes.subarray(1)));
    if (more) return;
    const whole = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts);
    this.parts = [];
    this.size = 0;
    this.emit(whole, false);
  }

  private emit(data: Buffer, isText: boolean): void {
    if (this.closed) return;
    if (this.setup && !this.setup.done) {
      // The next proof or very first secure frame can arrive while a signature is checked.
      // Keep it within MAX_EARLY until Links has installed its listener.
      if (this.setup.waiting) {
        void this.setup.waiting.then(() => this.emit(data, isText));
        return;
      }
      if (!isText || data.length > SETUP_MESSAGE) return this.close(4000, 'bad setup');
    }
    for (const listener of [...this.messageListeners]) listener(data, isText);
  }

  close(code = 1000, _reason?: string): void {
    if (this.closed) return;
    this.ended(code); // first: the channel's own 'closed' must not overwrite the code
    try { this.channel.close(); } catch { /* already gone */ }
  }

  private ended(code: number): void {
    if (this.closed) return;
    this.closed = true;
    this.code = code;
    this.parts = [];
    queueMicrotask(() => { for (const listener of this.closeListeners) listener(code); });
  }

  onMessage(listener: (data: Buffer, isText: boolean) => void): void { this.messageListeners.push(listener); }
  onClose(listener: (code?: number) => void): void { this.closeListeners.push(listener); }
}
