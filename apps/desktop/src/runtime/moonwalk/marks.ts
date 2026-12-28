// What stands on this PC's screen from Moonwalk right now ('moonwalk.marks'): the engine draws and clears, the person's ✕
// takes one away, and what a job drew leaves MARK_AFTER_MS after its end.
// Owns: that list, its events and its timers. Never: opens a window (main/moon-layer.ts) or decides what is worth drawing.

import { cleanMark, MARK_AFTER_MS, MARK_LIMITS, type MoonMark, type MoonMarkOrder, type MoonMarks } from '../../shared/model/moon-marks.ts';
import type { MoonwalkState } from '../../shared/model/moonwalk.ts';
import type { RuntimeServices } from '../contracts.ts';
import { realTimers, type Timers } from '../flow/timers.ts';

export interface MarkDeps { now: () => number; emit: (state: MoonMarks) => void; timers?: Timers }

export class MarkList {
  private readonly held = new Map<string, { mark: MoonMark; timer?: unknown }>();
  /** Jobs seen running, so that their end is noticed once. */
  private readonly running = new Set<string>();
  private readonly timers: Timers;
  private readonly deps: MarkDeps;
  private count = 0;
  private at = 0;

  constructor(deps: MarkDeps) { this.deps = deps; this.timers = deps.timers ?? realTimers; }

  state(): MoonMarks { return { at: this.at, marks: [...this.held.values()].map(({ mark }) => ({ ...mark })) }; }

  /** Puts it on the screen and gives its id. The oldest leaves when too many stand there. */
  draw(order: MoonMarkOrder): string {
    const mark: MoonMark = { ...cleanMark(order), id: `mark-${++this.count}` };
    while (this.held.size >= MARK_LIMITS.marks) this.drop(this.held.keys().next().value!);
    this.held.set(mark.id, { mark });
    if (mark.ms) this.leave(mark.id, mark.ms);
    this.tell();
    return mark.id;
  }

  /** One mark, all of a job, or everything. */
  clear(which: { id?: string; job?: string } = {}): void {
    const gone = [...this.held.values()].filter(({ mark }) =>
      (which.id === undefined || mark.id === which.id) && (which.job === undefined || mark.job === which.job));
    for (const { mark } of gone) this.drop(mark.id);
    if (gone.length) this.tell();
  }

  /** The running jobs changed: what an ended one drew stays a little longer, then goes. */
  jobs({ jobs }: MoonwalkState): void {
    const now = new Set(jobs.filter((job) => !job.end).map((job) => job.id));
    for (const id of now) this.running.add(id);
    for (const id of [...this.running]) {
      if (now.has(id)) continue;
      this.running.delete(id);
      for (const [key, { mark, timer }] of this.held) if (mark.job === id && timer === undefined) this.leave(key, MARK_AFTER_MS);
    }
  }

  private leave(id: string, ms: number): void {
    this.held.get(id)!.timer = this.timers.set(() => { this.held.delete(id); this.tell(); }, ms);
  }

  private drop(id: string): void {
    const timer = this.held.get(id)?.timer;
    if (timer !== undefined) this.timers.clear(timer);
    this.held.delete(id);
  }

  private tell(): void {
    this.at = Math.max(this.at + 1, this.deps.now()); // two events of one millisecond keep their order
    try { this.deps.emit(this.state()); } catch { /* nobody listens */ }
  }
}

const lists = new WeakMap<object, MarkList>();

/** The one list of this runtime. */
export function moonMarksOf(services: Pick<RuntimeServices, 'bus' | 'clock'>): MarkList {
  let list = lists.get(services);
  if (!list) {
    const made = new MarkList({ now: () => services.clock.now(), emit: (state) => services.bus.emit('moonwalk.marks', state) });
    services.bus.on('moonwalk.state', (state) => { made.jobs(state); });
    lists.set(services, made);
    list = made;
  }
  return list;
}
