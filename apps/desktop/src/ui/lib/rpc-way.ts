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
//   does not have it after that time either.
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
export const OLD_WAY_MS = 200_000;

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
    if (name === 'link.way') this.checkIn(this.wait(), false);
    else this.heard++;
  }

  /** An answer to events.subscribe, in its place among the events. */
  counted(held: Held | undefined): void {
    if (typeof held?.sent !== 'number') return;
    this.latest = held.sent - this.heard;
    this.first ??= this.latest;
  }

  private checkIn(ms: number, files: boolean): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; void this.check(files); }, ms);
  }

  /** `files`: the old way is gone, so a file's bytes the PC does not have are lost too. */
  private async check(files: boolean): Promise<void> {
    const asked = [...this.calls];
    const { open } = await this.ask().catch((): Held => ({})); // the line went: its calls ended with it
    if (!open) return;
    const missing = asked.filter(([id]) => this.calls.has(id) && !open.includes(id));
    const lost = missing.filter(([, call]) => files || !MOVING.has(call.method));
    for (const [id, call] of lost) {
      this.calls.delete(id);
      call.reject(new RpcError({ code: 'unavailable', message: LOST_TEXT }));
    }
    if (lost.length < missing.length && !this.timer) this.checkIn(OLD_WAY_MS, true); // the check of a newer way looks at them itself
    if (!lost.length && this.latest === this.first) return;
    await new Promise((resolve) => { setTimeout(resolve, 0); }); // as at a close: the callers hear the end before all loads again
    this.reload();
  }
}
