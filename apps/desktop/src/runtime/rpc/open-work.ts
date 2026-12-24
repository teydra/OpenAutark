// openWorkOf, no more often than its own cost allows. 10.12.2026: it read every agent's open tasks on every
// `agent.activity` event (each status change of each running turn) – 37 ms a pass with 175 open tasks, about ten passes a
// second with 40 turns at work – and the runtime's one thread fell so far behind that engines timed out connecting to
// Autark's tools. A cheap pass (a small company) is never delayed.
// Owns: when the list is computed again. Never: sends anything (running-work.ts does).
import type { OpenWork } from '../../shared/api/events.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';

/** A pass below this is free to run at every event. */
const CHEAP_MS = 8;
/** A costlier one rests this many times its own length (at most 2.5 % of the thread), never longer than MAX_GAP_MS. */
const GAP_FACTOR = 40;
const MAX_GAP_MS = 5000;

export class OpenWorkLook {
  private open: OpenWork[] = [];
  private nextAt = -Infinity;
  private readonly compute: () => OpenWork[];
  private readonly now: () => number;

  constructor(compute: () => OpenWork[], now: () => number = () => performance.now()) {
    this.compute = compute;
    this.now = now;
  }

  /** Milliseconds until the list is computed again; 0 when the next look is a fresh one. */
  wait(): number {
    return Math.max(0, Math.ceil(this.nextAt - this.now()));
  }

  /** The list: computed anew when the last pass has rested, else the last one (stillOpen drops who started working since). */
  look(): OpenWork[] {
    const start = this.now();
    if (start >= this.nextAt) {
      this.open = this.compute();
      const end = this.now();
      const cost = end - start;
      this.nextAt = cost < CHEAP_MS ? end : end + Math.min(MAX_GAP_MS, cost * GAP_FACTOR);
    }
    return this.open;
  }
}

/** `open` without the agents that are working in `active`. */
export function stillOpen(open: OpenWork[], active: readonly AgentActivity[]): OpenWork[] {
  const working = new Set(active.map((run) => run.agentId));
  return working.size ? open.filter((item) => !working.has(item.agentId)) : open;
}
