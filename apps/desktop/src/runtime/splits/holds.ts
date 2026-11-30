// Parts that wait for an account (B-057 S11): a split run that ended because no account could run it (a usage limit or
// an outage – SplitRunEnd.wait) is queued again WITHOUT using an attempt – while no account can run a turn for its agent.
// Einfach-Runde 2 point 3 (30.11.2026): it waits at the dispatcher's one gate like every wake – a split lane does not start
// while no account can run it, and the gate fires the lanes the moment one can (agents/dispatch-gate.ts). The own timer,
// tracker of account changes, doubling pause and day bound are gone: a part never starts, fails and waits in a loop, so
// nothing has to bound it. A wait end while an account can run the agent (the part's own route failed) counts like any
// retryable failure (SPLIT_LIMITS.attempts bounds it).
// A held part's next attempt reads one line why it runs again (note(), agents/restart-note.ts; service.inputFor puts it in its input).
// Owns: which parts were held (for that line). Never: starts a part (the runner pumps), keeps a timer or reads its runs.

import { restartNote } from '../agents/restart-note.ts';

export const WAIT_TEXT = 'No account can run it right now (a usage limit or an outage); it starts again when one can.';

export class SplitHolds {
  /** Parts held since their last real attempt. */
  private readonly held = new Set<string>();
  private readonly canRun: (agentId: string) => boolean;

  /** `canRun`: could routing take an account for the agent now (Dispatcher.accountsUsable). */
  constructor(canRun: (agentId: string) => boolean) {
    this.canRun = canRun;
  }

  /** Holds a part whose run met an outage while no account can run its agent; false: one can – its end counts as usual. */
  hold(splitId: string, agentId: string): boolean {
    if (this.canRun(agentId)) return false;
    this.held.add(splitId);
    return true;
  }

  /**
   * The line the part's next attempt reads when it was held for an account (agents/restart-note.ts, the one wording of a
   * restart); undefined for a part that was never held. Kept until the part ends (clear).
   */
  note(splitId: string): string | undefined {
    return this.held.has(splitId) ? restartNote({ cause: 'wait', part: true }) : undefined;
  }

  /** The part ended for good (or runs again after a real attempt): no hold is kept for it. */
  clear(splitId: string): void {
    this.held.delete(splitId);
  }
}
