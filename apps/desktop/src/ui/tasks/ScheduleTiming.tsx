// The same timing and history in each existing schedule row. Dates use the UI's local zone.
// Owns: the run labels and time formatting. Never: loads or calculates schedule times.
import type { Schedule, ScheduleRun } from '../../shared/model/tasks.ts';
import { fullDate, locale, resetTime, time } from '../lib/format.ts';
import { scheduleState, type ScheduleState } from './schedule-state.ts';

const STATE_TEXT: Record<Exclude<ScheduleState, 'next'>, string> = { none: 'No next run', paused: 'Paused', ended: 'Ended' };
const RUN_TEXT: Record<ScheduleRun['status'], string> = {
  'wake-queued': 'Wake queued',
  sent: 'Message sent',
  missed: 'Missed',
  skipped: 'Skipped',
  failed: 'Failed',
};
const weekdayTime = new Intl.DateTimeFormat(locale, { weekday: 'short', hour: '2-digit', minute: '2-digit' });

/** Today → '18:00', this week → 'Mon 18:00', later → '20 Oct, 18:00'. */
export function whenText(ms: number, now = Date.now()): string {
  if (new Date(ms).toDateString() === new Date(now).toDateString()) return time(ms);
  if (ms > now && ms - now < 6 * 86_400_000) return weekdayTime.format(ms);
  return resetTime(ms);
}

function RunTime({ at, history = false }: { at: number; history?: boolean }) {
  return <time dateTime={new Date(at).toISOString()} title={fullDate(at)}>{history ? fullDate(at) : whenText(at)}</time>;
}

export function ScheduleTiming({ schedule }: { schedule: Schedule }) {
  const state = scheduleState(schedule);
  const next = state === 'next' ? schedule.nextRuns ?? [schedule.nextAt!] : [];
  return (
    <div class="schedule-timing tabular">
      {state === 'next' ? <div>
        {next.length > 1 ? 'Next runs: ' : 'Next '}
        {next.map((at, index) => <span key={at}>{index > 0 && ' · '}<RunTime at={at} /></span>)}
      </div> : <div>{state === 'none' && schedule.spec.watch ? 'Watching' : STATE_TEXT[state]}</div>}
      {!!schedule.recentRuns?.length && <details class="schedule-history">
        <summary>Last runs on this PC</summary>
        <ul>
          {schedule.recentRuns.map((run, index) => <li key={index}>
            <RunTime at={run.status === 'missed' ? run.plannedAt : run.handledAt} history /> · {RUN_TEXT[run.status]}
            {run.reason && ` · ${run.reason}`}
            {run.status !== 'missed' && run.handledAt !== run.plannedAt && <> (planned <RunTime at={run.plannedAt} history />)</>}
          </li>)}
        </ul>
      </details>}
    </div>
  );
}
