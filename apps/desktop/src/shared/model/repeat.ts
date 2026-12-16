// A task repeats by one short word (ledger.repeat; a person's timer widget holds the same word): daily · weekdays ·
// weekly · monthly, or an interval "<n>m|h|d|w". The next time keeps the clock time of the task's `at` in the given zone.
// Owns: reading that word and the next time. Never: I/O, timers or the clock.

import { addDays, wallOf, wallTime, weekdayOf } from '../text/when.ts';

const WORDS = ['daily', 'weekdays', 'weekly', 'monthly'];
const INTERVAL = /^(\d{1,4})\s*(m|h|d|w)$/;
const STEP_MS: Record<string, number> = { m: 60_000, h: 3_600_000 };
const UNITS: Record<string, string> = { m: 'min', h: 'h', d: 'days', w: 'weeks' };

export const REPEAT_HINT = '"daily", "weekdays", "weekly", "monthly" or an interval such as "30m", "2h", "3d", "2w"';

/**
 * The repeat word of a value: the word itself (any case), or the rule object an older timer row holds, read as the word
 * that comes closest; undefined when it does not repeat or is no word.
 */
export function repeatWord(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    if (WORDS.includes(text)) return text;
    const interval = INTERVAL.exec(text);
    return interval && Number(interval[1]) > 0 ? `${Number(interval[1])}${interval[2]}` : undefined;
  }
  if (!value || typeof value !== 'object') return undefined;
  const rule = value as { everyMs?: number; times?: string[]; days?: number[]; cron?: string };
  if (rule.everyMs) return `${Math.max(1, Math.round(rule.everyMs / 60_000))}m`;
  if (rule.cron) return cronWord(rule.cron);
  if (!rule.times?.length) return undefined;
  if (!rule.days || rule.days.length === 7) return 'daily';
  if (rule.days.join() === '1,2,3,4,5') return 'weekdays';
  return rule.days.length === 1 ? 'weekly' : 'daily';
}

function cronWord(cron: string): string {
  const [minute = '', hour = '', date = '', , day = ''] = cron.trim().split(/\s+/).slice(-5);
  const every = /^\*\/(\d+)$/;
  if (every.test(minute)) return `${every.exec(minute)![1]}m`;
  if (every.test(hour)) return `${every.exec(hour)![1]}h`;
  if (hour === '*') return '1h';
  if (date !== '*') return 'monthly';
  if (day === '*') return 'daily';
  if (day === '1-5' || day === '1,2,3,4,5') return 'weekdays';
  return /^\w+$/.test(day) ? 'weekly' : 'daily';
}

/** The next time of a repeating task: strictly after both its time and now, at the same clock time in `zone`. */
export function nextRepeat(repeat: string, at: number, now: number, zone?: string): number {
  const after = Math.max(at, now);
  const interval = INTERVAL.exec(repeat);
  const count = interval ? Number(interval[1]) : 1;
  const unit = interval?.[2];
  if (unit === 'm' || unit === 'h') {
    const step = count * STEP_MS[unit];
    return at + (Math.floor((after - at) / step) + 1) * step;
  }
  const { date, minutes } = wallOf(at, zone);
  const days = repeat === 'weekly' ? 7 : unit === 'w' ? count * 7 : unit === 'd' ? count : 1;
  // Jump near `after` first, so a time long past costs no long walk.
  const skipped = repeat === 'monthly' || repeat === 'weekdays' ? 0 : Math.max(0, Math.floor((after - at) / (days * 86_400_000)) - 1);
  for (let n = skipped + 1; ; n++) {
    const day = repeat === 'monthly' ? addMonths(date, n) : addDays(date, n * days);
    if (repeat === 'weekdays' && (weekdayOf(day) === 0 || weekdayOf(day) === 6)) continue;
    const next = wallTime(day, minutes, zone) + (at % 60_000); // wallOf reads whole minutes: the seconds come along
    if (next > after) return next;
  }
}

/** The same day of a later month (the 31st stays the last day of a shorter one). */
function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

/** "every day", "every 30 min" – how a repeat reads. */
export function repeatText(repeat: string): string {
  const interval = INTERVAL.exec(repeat);
  if (interval) return `every ${interval[1]} ${UNITS[interval[2]]}`;
  return `every ${repeat === 'daily' ? 'day' : repeat === 'weekly' ? 'week' : repeat === 'monthly' ? 'month' : 'weekday'}`;
}
