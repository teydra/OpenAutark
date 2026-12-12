// "## My calendar" – the agent's own times in its live block (context/prompt-volatile.ts), soonest first: its check-in
// (runtime/idle/check-in.ts), its schedules that still run – notes (a note once is how it waits) and posts – and the looks
// its waiting tasks hold (tasks/wait-note.ts), each with its next time and what it is. At most CALENDAR_LINES lines under the header (the last one counts the rest), '' when there
// is nothing. The schedules stay in the one schedule store: the scheduler lists them (on a PC where another fires them,
// with the next time their rule gives).
// 04.12.2026 (check-in, DESIGN-2 §6): the check-in line says what it is – the last resort after a turn of mine ended without
// <idle/> or with work open and nothing else brings me back – and what ends it.
// Owns: that rendering. Never: writes a schedule or a wake, or lists another agent's times.

import type { RuntimeServices } from '../contracts.ts';
import { type Schedule } from '../../shared/model/tasks.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { isOneOff } from '../schedules/spec.ts';
import { ruleWords } from '../schedules/when.ts';
import { checkInOf } from '../idle/check-in.ts';
import { dueText } from './time.ts';
import { waitingLooks } from '../tasks/wait-note.ts';

/** Entry lines under the header at most (with the header ≤ 6 lines). */
export const CALENDAR_LINES = 5;

type CalendarDeps = Pick<RuntimeServices, 'scheduler' | 'wakes' | 'clock' | 'db'>;

/** 04.12.2026: my check-in's entry – what it is and what ends it (its note says the rest when it comes). */
export const CHECK_IN_LINE = 'my check-in: the last resort after a turn of mine ended without <idle/> or with work open and nothing else brings me back (a turn that ends with <idle/> and nothing open ends it)';

/** One schedule as a calendar entry: kind and id, its rule when it repeats, what it is about, its words. */
function scheduleEntry(schedule: Schedule): string {
  const what = schedule.kind === 'reminder' ? 'my note' : `my post in ${schedule.conversationId ?? 'a chat'}`;
  const rule = isOneOff(schedule.spec) ? '' : ` (${ruleWords(schedule.spec)})`;
  const about = schedule.taskId ? ` about ${schedule.taskId}` : '';
  return `${what} ${schedule.id}${rule}${about}: ${excerpt(schedule.payload.note ?? schedule.payload.body ?? schedule.title, 100)}`;
}

/** "## My calendar" for `agentId` in `zone`; '' when nothing of its own is ahead. */
export function calendarSection(s: CalendarDeps, agentId: string, zone: string): string {
  const now = s.clock.now();
  const entries: Array<{ at: number; text: string }> = [];
  const pending = checkInOf(s.wakes, agentId);
  if (pending) entries.push({ at: pending.at, text: CHECK_IN_LINE });
  for (const schedule of s.scheduler.list({ ownerId: agentId })) {
    if (schedule.active && schedule.nextAt !== undefined) entries.push({ at: schedule.nextAt, text: scheduleEntry(schedule) });
  }
  for (const look of waitingLooks(s.db)) {
    if (look.ownerId === agentId) entries.push({ at: look.at, text: `my note ${look.id} (waiting task): ${excerpt(look.note, 100)}` });
  }
  if (!entries.length) return '';
  entries.sort((a, b) => a.at - b.at);
  const shown = entries.length > CALENDAR_LINES ? entries.slice(0, CALENDAR_LINES - 1) : entries;
  const lines = shown.map((entry) => `- ${dueText(entry.at, zone, now)} · ${entry.text}`);
  if (entries.length > shown.length) lines.push(`- (+${entries.length - shown.length} more – tasks.remind list)`);
  return ['## My calendar', ...lines].join('\n');
}
