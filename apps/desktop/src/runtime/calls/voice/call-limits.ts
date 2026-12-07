// A forgotten live call ends by itself (review 07.12.2026 P4-2): nobody heard for IDLE_MS → the voice asks, IDLE_GRACE_MS
// later the call ends; a call on a paid voice ends PAID_MAX_MS after its first paid session, whatever is said – a
// reconnect or another device taking it over starts no new hour.
// Owns: these timers and each call's paid start. Never: ending or speaking itself (voice-calls.ts passes both in).

import type { Timers } from '../../flow/timers.ts';

export const IDLE_MS = 5 * 60_000;
export const IDLE_GRACE_MS = 60_000;
export const PAID_MAX_MS = 60 * 60_000;
export const IDLE_LINE = 'Still there? I hang up in a minute.';
export const IDLE_NOTE = 'Nobody spoke for 6 minutes – the call ended.';
export const PAID_NOTE = 'A call on a paid voice ends after 60 minutes – the call ended. Call again to go on.';

export interface Limited {
  /** The voice runs on an API key. */
  paid: boolean;
  say(line: string): void;
  end(note: string): void;
}

export class CallLimits {
  private readonly timers: Timers;
  private readonly now: () => number;
  private readonly paidSince = new Map<string, number>();

  constructor(timers: Timers, now: () => number) {
    this.timers = timers;
    this.now = now;
  }

  /** The limits of one voice session: `heard` for every final line heard in it, `stop` when it ends. */
  watch(callId: string, call: Limited): { heard(): void; stop(): void } {
    let idle: unknown;
    let longest: unknown;
    let stopped = false;
    const arm = () => {
      this.timers.clear(idle);
      idle = this.timers.set(() => {
        idle = this.timers.set(() => call.end(IDLE_NOTE), IDLE_GRACE_MS);
        call.say(IDLE_LINE);
      }, IDLE_MS);
    };
    arm();
    if (call.paid) {
      const since = this.paidSince.get(callId) ?? this.now();
      this.paidSince.set(callId, since);
      longest = this.timers.set(() => call.end(PAID_NOTE), Math.max(0, since + PAID_MAX_MS - this.now()));
    }
    return {
      heard: () => { if (!stopped) arm(); },
      stop: () => { stopped = true; this.timers.clear(idle); this.timers.clear(longest); },
    };
  }

  /** The call is over: its paid start is forgotten. */
  forget(callId: string): void {
    this.paidSince.delete(callId);
  }
}
