// "## My calendar" – the agent's own times in its live block (context/prompt-volatile.ts), soonest first: its unfinished
// tasks with a time ahead (and their repeat), then the ones that wake it on an outside change. At most CALENDAR_LINES lines
// under the header (the last one counts the rest), '' when there is nothing.
// Owns: that rendering. Never: writes anything, or lists another agent's times.

import type { RuntimeServices } from '../contracts.ts';
import { repeatText } from '../../shared/model/repeat.ts';
import { isFinished, isPaused } from '../../shared/model/tasks.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { watchWords } from '../../shared/text/watch-words.ts';
import { dueText } from './time.ts';

/** Entry lines under the header at most (with the header ≤ 6 lines). */
export const CALENDAR_LINES = 5;

type CalendarDeps = Pick<RuntimeServices, 'tasks' | 'clock'>;

/** "## My calendar" for `agentId` in `zone`; '' when nothing of its own is ahead. */
export function calendarSection(s: CalendarDeps, agentId: string, zone: string): string {
  const now = s.clock.now();
  const entries: Array<{ at: number; text: string }> = [];
  for (const task of s.tasks.openFor(agentId).flatMap((top) => [top, ...(top.steps ?? [])])) {
    if (task.assigneeId !== agentId || isFinished(task.status) || isPaused(task)) continue;
    const about = `${task.id} "${excerpt(task.title, 80)}"`;
    if (task.at !== undefined && task.at > now) {
      const repeat = task.ledger.repeat ? ` (${repeatText(task.ledger.repeat)})` : '';
      entries.push({ at: task.at, text: `- ${dueText(task.at, zone, now)}${repeat} · ${about}` });
    }
    if (task.ledger.watch) entries.push({ at: Number.MAX_SAFE_INTEGER, text: `- ${watchWords(task.ledger.watch.on)} · ${about}` });
  }
  if (!entries.length) return '';
  entries.sort((a, b) => a.at - b.at);
  const shown = entries.length > CALENDAR_LINES ? entries.slice(0, CALENDAR_LINES - 1) : entries;
  const lines = shown.map((entry) => entry.text);
  if (entries.length > shown.length) lines.push(`- (+${entries.length - shown.length} more – tasks.list)`);
  return ['## My calendar', ...lines].join('\n');
}
