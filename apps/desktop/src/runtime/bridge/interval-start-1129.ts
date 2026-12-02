// bridge 0.3.28 (the release it first ships in; it was written 29.11.2026, after 0.3.23, merged after 0.3.27, and first said 0.3.21, which made the
// boundaries check call it due before it ever ran) – one-time conversion of schedules that repeat on a plain interval with no start time (stored before the
// scheduler anchored every interval, schedules/spec.ts anchoredSpec). Such a row computed its due times from whenever a
// PC first placed it, so two PCs of the person's could fire it at different times – a different message id each, a post
// sent twice. Its start is its synced createdAt: applied on every read of a schedule (schedules/repo.ts toSchedule) and
// wherever a raw row's due time is computed (devices/sync/tables.ts placeSchedules), and stored with the next write of
// the row (repo save, and take when it fires) – so every PC computes the same due times without a sync round. Delete it
// with its calls two releases after the one it ships in.
// Owns: that conversion. Never: changes any other spec.

import type { ScheduleSpec } from '../../shared/model/tasks.ts';

/** The spec with its start: an interval without one starts at `createdAt`; every other spec as it is. */
export function withIntervalStart(spec: ScheduleSpec, createdAt: number): ScheduleSpec {
  return spec.everyMs !== undefined && spec.at === undefined && spec.cron === undefined && spec.times === undefined ? { ...spec, at: createdAt } : spec;
}
