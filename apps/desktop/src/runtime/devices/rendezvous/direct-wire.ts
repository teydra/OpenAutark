// Owns: One ordered direct data channel, one exchange. Timing includes the dial. A final message gets a
// short drain period: closing the underlying peer immediately can lose the last SCTP send.
import { WorkforceError } from '../../../shared/errors.ts';
import type { Timers } from '../../flow/timers.ts';
import { MAX_EARLY, type RtcSocket } from './rtc-socket.ts';
import { Talk } from './talk.ts';

export type Frame = Record<string, unknown>;
export const record = (value: unknown): value is Frame => !!value && typeof value === 'object' && !Array.isArray(value);
export const word = (value: unknown): value is string => typeof value === 'string' && value.length <= 15_000 && /^[\w-]+$/.test(value);
export const only = (frame: Frame, ...keys: string[]) => Object.keys(frame).every((key) => key === 't' || keys.includes(key));
const codeOf = (value: unknown) => typeof value === 'string' && /^[a-z_]{1,20}$/.test(value) ? value : undefined;
const unavailable = () => new WorkforceError('unavailable', 'The direct connection ended.');
const DRAIN_MS = 2_000;
const TALK_MS = 5 * 60_000;

export class DirectWire {
  readonly controller = new AbortController();
  readonly #timers: Timers;
  readonly #remove: () => void;
  #timer: unknown;
  #socket?: RtcSocket;
  #draining = false;
  #closed = false;
  #talk?: Talk;
  onFailure?: (error: unknown) => void;
  receive?: (frame: Frame) => void;

  constructor(timers: Timers, ms: number, remove: () => void) {
    this.#timers = timers;
    this.#remove = remove;
    this.#timer = timers.set(() => this.close(new WorkforceError('timeout', 'The device did not answer in time.')), ms);
  }

  get active(): boolean { return !this.#closed && !this.#draining && !this.#socket?.closed; }

  attach(socket: RtcSocket): boolean {
    if (!this.active || socket.closed) { socket.close(); this.close(); return false; }
    this.#socket = socket;
    socket.onClose(() => this.close());
    socket.onMessage((data, text) => {
      if (!this.active) return;
      try {
        const frame: unknown = text && data.length <= MAX_EARLY && JSON.parse(data.toString('utf8'));
        if (this.receive && record(frame)) return this.receive(frame);
      } catch { /* malformed or refused */ }
      this.close();
    });
    return true;
  }

  send(frame: Frame): boolean {
    if (!this.active || !this.#socket) return false;
    const text = JSON.stringify(frame);
    if (Buffer.byteLength(text) > MAX_EARLY) { this.close(); return false; }
    this.#socket.send(text);
    return this.active;
  }

  last(frame: Frame): boolean {
    if (!this.send(frame)) return false;
    this.#draining = true;
    this.#timers.clear(this.#timer);
    this.#timer = this.#timers.set(() => this.close(), DRAIN_MS);
    return true;
  }

  close(error?: unknown): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#timers.clear(this.#timer);
    this.#remove();
    this.controller.abort();
    this.#socket?.close();
    this.onFailure?.(error ?? unavailable());
    this.#talk?.ended('unavailable');
  }

  /** No trust upgrade: only text, each frame still capped, at most 64 words per direction.
   * The asker may send just four until the device answers with a sealed word. */
  talk(asking: boolean): Talk {
    this.#socket!.textOnly();
    this.#timers.clear(this.#timer);
    this.#timer = this.#timers.set(() => { talk.ended('timeout'); this.last({ t: 'end', code: 'timeout' }); }, TALK_MS);
    let sent = 0, heard = 0;
    const talk = new Talk({
      say: (c) => {
        if (!word(c) || ++sent > (asking && !heard ? 4 : 64)) { this.close(); return; }
        this.send({ t: 'say', c });
      },
      end: (code) => { this.last({ t: 'end', code: codeOf(code) }); },
    });
    this.#talk = talk;
    this.receive = (frame) => {
      if (frame.t === 'say' && only(frame, 'c') && word(frame.c) && ++heard <= (!asking && !sent ? 4 : 64)) return talk.came(frame.c);
      if (frame.t === 'end' && only(frame, 'code')) talk.ended(codeOf(frame.code));
      this.close();
    };
    return talk;
  }
}

/** Before 'asked' these refusals matter to My ID: the other device may still accept digits for somebody else. */
export function refused(frame: Frame): WorkforceError {
  const code = codeOf(frame.code);
  return frame.t === 'end' && only(frame, 'code') && code && ['full', 'same_address', 'blocked', 'rate_limited'].includes(code)
    ? new WorkforceError('unavailable', 'The device cannot take another request.', { details: { code } })
    : unavailable();
}
