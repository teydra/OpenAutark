// What a change of way took from the page (phone app, 25.12.2026). The app moves the page's frames between the meeting
// server's tunnel and the direct way to the same PC without an end the page hears (relay/PageLink.java linked, iPhone
// Core/PageLink.swift). What went into a way that was dead already is gone then: a call would wait without an end, since any
// other answer clears the one answer deadline (rpc.ts), and an event would be missed.
// So the PC says each new way ('link.way', runtime/devices/phones/link.ts). Once an answer had its time to come, the page asks
// what the PC has of it (events.subscribe of no topic): the ids of its calls in work and how many events it was sent.
// - A call the PC does not have ends 'unavailable', as at a closed socket: its caller decides, and a Send goes again under
//   its own clientId (outbox.ts), so nothing is done twice.
// - Then, or when an event is missing, the page subscribes and loads again on the same line.
// - A file's bytes (MOVING) may still be on the old way, which the app keeps for them: such a call ends only when the PC
//   does not have it after that time either. Another change of way meanwhile does not start that time anew.
// - A PC with too many calls in work refuses the question: it is asked again.
// An older PC says neither: nothing changes there.
// Owns: how many events this page heard, and when it asks. Never: sends a call again or replaces the socket (rpc.ts).

import { MOVING } from './line-waits.ts';
import { LOST_TEXT, RpcError } from './rpc-error.ts';

/** A call of the page without its answer (rpc.ts). */
export interface Pending {
  resolve(value: unknown): void;
  reject(error: unknown): void;
  method: string;
}

/** What the PC has of this page (runtime/rpc/server.ts). */
interface Held { open?: number[]; sent?: number }

/** The app keeps a way it left at most this long (relay/Leaving.java LIMIT_MS). */
export const OLD_WAY_MS = 215_000;

export class WayCheck {
  private readonly calls: Map<number, Pending>;
  private readonly wait: () => number;
  private readonly ask: () => Promise<Held>;
  private readonly reload: () => void;
  private heard = 0;
  /** The PC's count less this page's own: when the line opened, and at the latest answer. They differ once an event is missing. */
  private first: number | undefined;
  private latest: number | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The calls for a file's bytes the PC did not have at the latest answer, and since when. */
  private missed = new Map<number, number>();

  /** `wait`: how long an answer may take now; `ask`: events.subscribe of no topic; `reload`: subscribes and loads everything on the open line. */
  constructor(calls: Map<number, Pending>, wait: () => number, ask: () => Promise<Held>, reload: () => void) {
    this.calls = calls;
    this.wait = wait;
    this.ask = ask;
    this.reload = reload;
  }

  /** The line opened, everything is subscribed and loaded now: nothing is missing. */
  opened(): void {
    this.first = this.latest = undefined;
  }

  event(name: string): void {
    if (name === 'link.way') this.checkIn(this.wait());
    else this.heard++;
  }

  /** An answer to events.subscribe, in its place among the events. */
  counted(held: Held | undefined): void {
    if (typeof held?.sent !== 'number') return;
    this.latest = held.sent - this.heard;
    this.first ??= this.latest;
  }

  /** After `ms`, unless a check is due already: that one looks at everything itself. */
  private checkLater(ms: number): void {
    if (!this.timer) this.checkIn(ms);
  }

  private checkIn(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; void this.check(); }, ms);
  }

  private async check(): Promise<void> {
    const asked = [...this.calls];
    const { open } = await this.ask().catch((error: unknown): Held => {
      if (error instanceof RpcError && error.code === 'rate_limited') this.checkLater(this.wait());
      return {}; // else the line went: its calls ended with it
    });
    if (!open) return;
    const now = Date.now();
    const missing = asked.filter(([id]) => this.calls.has(id) && !open.includes(id));
    const moving = new Map(missing.filter(([, call]) => MOVING.has(call.method)).map(([id]) => [id, this.missed.get(id) ?? now]));
    const lost = missing.filter(([id]) => now - (moving.get(id) ?? -Infinity) >= OLD_WAY_MS);
    for (const [id, call] of lost) {
      moving.delete(id);
      this.calls.delete(id);
      call.reject(new RpcError({ code: 'unavailable', message: LOST_TEXT }));
    }
    this.missed = moving;
    if (moving.size) this.checkLater(Math.min(...moving.values()) + OLD_WAY_MS - now);
    if (!lost.length && this.latest === this.first) return;
    await new Promise((resolve) => { setTimeout(resolve, 0); }); // as at a close: the callers hear the end before all loads again
    this.reload();
  }
}
