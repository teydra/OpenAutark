// What the input line shows and a time field sends, pure: the hint under the line (how many to-dos Enter makes, or what it
// will do with the time) and the patch a to-do's time field sends. The rule itself (which phrase is used, the line's
// to-dos) is shared/model/task-line.ts – the one the runtime runs for every input (tasks.addLine).
// Einfach-Runde 29.11.2026: one task door (tasks.addLine) – the line rule moved to shared/model/task-line.ts.
// Owns: the hint text and a time field's patch. Never: finds times itself (shared/text/when.ts), decides the line's
// to-dos (shared/model/task-line.ts), the DOM, rpc or a clock.

import type { Task } from '../../shared/model/tasks.ts';
import { linesOf, phraseTime } from '../../shared/model/task-line.ts';
import type { TimePhrase } from '../../shared/text/when.ts';

/** The hint under the line: how many to-dos Enter makes, or what it will do with the time. */
export function lineHint(text: string, phrases: readonly TimePhrase[], used: TimePhrase | undefined): string {
  if (!text.trim()) return 'A time in your words goes on the calendar · /15:00 works too';
  const lines = linesOf(text).length;
  if (lines > 1) return `${lines} to-dos – one per line`;
  if (used) return 'or click a time in the calendar';
  if (phrases.length > 1) return 'Pick the time you mean – or the assistant decides';
  if (phrases.length === 1) return phrases[0].allDay ? 'Click the day to use it – or the assistant decides' : 'No time – it goes on your list';
  return 'No time – it goes on your list. Click a time in the calendar to place it';
}

/** What a to-do's time field sends (tasks.update): the phrase's time – a clock time keeps the to-do's length –, or none. */
export function timePatch(task: Pick<Task, 'minutes'>, phrase: TimePhrase | null, zone?: string): { at: number | null; minutes: number | null } {
  if (!phrase) return { at: null, minutes: null };
  const time = phraseTime(phrase, zone);
  if (phrase.allDay) return { at: time.at, minutes: null };
  return { at: time.at, minutes: task.minutes ?? time.minutes ?? null };
}
