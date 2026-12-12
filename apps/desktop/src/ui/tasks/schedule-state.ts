// The one state and ordering rule for schedules.
// Owns: schedule state and ordering. Never: imports the store, RPC or DOM.

import type { Schedule } from '../../shared/model/tasks.ts';

export type ScheduleState = 'next' | 'none' | 'paused' | 'ended';

type Stated = Pick<Schedule, 'active' | 'nextAt' | 'pausedBy'>;
type Ordered = Pick<Schedule, 'nextAt' | 'createdAt'>;

export function scheduleState(item: Stated): ScheduleState {
  if (item.active) return item.nextAt !== undefined ? 'next' : 'none';
  return item.pausedBy ? 'paused' : 'ended';
}

/** By the next run, then by creation – one without a next run after every one with. */
export function byNextRun(a: Ordered, b: Ordered): number {
  return (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity) || a.createdAt - b.createdAt;
}
