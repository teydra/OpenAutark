// A forgotten live call ends by itself (review 07.12.2026 P4-2): nobody heard for IDLE_MS → the voice asks, IDLE_GRACE_MS
// later the call ends; a call on a paid voice ends PAID_MAX_MS after its first paid session, whatever is said – a
// reconnect or another device taking it over starts no new hour. An agent's seat in an outside meeting (calls/outside/seats.ts)
// says nothing to the strangers there: it goes after MEETING_IDLE_MS without a word, and hears PAID_SOON_MS before a paid end.
// Owns: these timers and each call's paid start. Never: ending or speaking itself (voice-calls.ts passes both in).

import type { Timers } from '../../flow/timers.ts';

export const IDLE_MS = 5 * 60_000;
export const IDLE_GRACE_MS = 60_000;
export const PAID_MAX_MS = 60 * 60_000;
export const PAID_SOON_MS = 5 * 60_000;
export const MEETING_IDLE_MS = 60 * 60_000;
export const IDLE_LINE = 'Still there? I hang up in a minute.';
export const IDLE_NOTE = 'Nobody spoke for 6 minutes – the call ended.';
export const MEETING_IDLE_NOTE = `Nobody spoke for ${MEETING_IDLE_MS / 60_000} minutes – the call ended.`;
export const PAID_NOTE = 'A call on a paid voice ends after 60 minutes – the call ended. Call again to go on.';

/** The same where ending the voice's call leaves the call itself on (the owner's AI on a phone app call). */
export const LEAVE_LINE = 'Still there? I leave the call in a minute.';
export const LEAVE_NOTE = 'Nobody spoke for 6 minutes – your AI left the call.';
export const LEAVE_PAID_NOTE = 'A paid voice stays on a call for 60 minutes – your AI left the call.';

/** Which limit ends a call. */
export type Limit = 'idle' | 'paid';

/** The seat in an outside meeting that holds a call: told before the paid end, which limit ended it, and that its voice said goodbye there. */
export interface MeetingSeat { soon(): void; ended(limit: Limit): void; goodbye(): void }

export interface Limited {
  /** The voice runs on an API key. */
  paid: boolean;
  /** Only the voice goes: the call it spoke on stays. */
  leaves?: boolean;
  /** Set for a seat's call: nothing is said into the meeting. */
  seat?: MeetingSeat;
  say(line: string): void;
  end(note: string, limit: Limit): void;
}

export class CallLimits {
  private readonly timers: Timers;
  private readonly now: () => number;
  private readonly paidSince = new Map<string, number>();
  /** The calls whose seat heard of the paid end already: a voice renewed inside the last minutes says it no second time. */
  private readonly warned = new Set<string>();

  constructor(timers: Timers, now: () => number) {
    this.timers = timers;
    this.now = now;
  }

  /** The limits of one voice session: `heard` for every line that starts the wait over, `stop` when it ends. */
  watch(callId: string, call: Limited): { heard(): void; stop(): void } {
    let idle: unknown;
    let longest: unknown;
    let soon: unknown;
    let stopped = false;
    const { seat } = call;
    const end = (limit: Limit, note: string) => { seat?.ended(limit); call.end(note, limit); };
    const arm = () => {
      this.timers.clear(idle);
      idle = seat ? this.timers.set(() => end('idle', MEETING_IDLE_NOTE), MEETING_IDLE_MS) : this.timers.set(() => {
        idle = this.timers.set(() => end('idle', call.leaves ? LEAVE_NOTE : IDLE_NOTE), IDLE_GRACE_MS);
        call.say(call.leaves ? LEAVE_LINE : IDLE_LINE);
      }, IDLE_MS);
    };
    arm();
    if (call.paid) {
      const since = this.paidSince.get(callId) ?? this.now();
      this.paidSince.set(callId, since);
      const left = Math.max(0, since + PAID_MAX_MS - this.now());
      longest = this.timers.set(() => end('paid', call.leaves ? LEAVE_PAID_NOTE : PAID_NOTE), left);
      if (seat && !this.warned.has(callId)) soon = this.timers.set(() => { this.warned.add(callId); seat.soon(); }, Math.max(0, left - PAID_SOON_MS));
    }
    return {
      heard: () => { if (!stopped) arm(); },
      stop: () => { stopped = true; for (const timer of [idle, longest, soon]) this.timers.clear(timer); },
    };
  }

  /** The call's paid time is used up: no paid voice may begin in it any more. */
  paidOver(callId: string): boolean {
    const since = this.paidSince.get(callId);
    return since !== undefined && this.now() - since >= PAID_MAX_MS;
  }

  /** The call is over: its paid start, and that its seat heard of the end, are forgotten. */
  forget(callId: string): void {
    this.paidSince.delete(callId);
    this.warned.delete(callId);
  }
}
