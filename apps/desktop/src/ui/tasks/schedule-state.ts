// The one state rule of a schedule, as every list of schedules says it (B-080; owner F06, 15.11.2026): active with its
// next run ("next"), active without one known here ("none"), paused by someone ("paused" – pausedBy names who), or
// stopped by itself because its runs are used up ("ended" – a one-shot reminder that fired, an until or maxRuns
// reached). Plus the agent page's split of an agent's schedules: its next AGENT_SCHEDULES_SHOWN active ones by their next
// run, the rest under "More (n)" – the later active ones, then the paused ones and ended ones with local history.
// An ended chatless reminder has no chat where its history can be read. Used by ui/team/AgentDetails.tsx and
// ui/chat/details/Schedules.tsx.
// Owns: that rule and that split. Never: imports the store, rpc or the DOM.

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

/** How many of an agent's schedules its page shows before "More". */
export const AGENT_SCHEDULES_SHOWN = 3;

/** The next runs first, then under "More" later active ones, paused ones and ended ones with history. */
export function agentSchedules<S extends Stated & Ordered & Pick<Schedule, 'ownerId' | 'recentRuns'>>(list: readonly S[], agentId: string): { next: S[]; more: S[] } {
  const own = list.filter((item) => item.ownerId === agentId);
  const active = own.filter((item) => item.active).sort(byNextRun);
  const paused = own.filter((item) => scheduleState(item) === 'paused').sort((a, b) => b.createdAt - a.createdAt);
  const ended = own.filter((item) => scheduleState(item) === 'ended' && item.recentRuns?.length).sort((a, b) => b.createdAt - a.createdAt);
  return { next: active.slice(0, AGENT_SCHEDULES_SHOWN), more: [...active.slice(AGENT_SCHEDULES_SHOWN), ...paused, ...ended] };
}
