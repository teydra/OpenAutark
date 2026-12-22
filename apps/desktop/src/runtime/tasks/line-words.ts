// What a to-do is named by: its line's own words (tasks/quick.ts makes it with them; tasks/spoken-title.ts lets title and notes
// follow when the line's better words came).
// Owns: a line's title and its rest. Never: reads or writes a task.

import { excerpt } from '../../shared/text/chat-names.ts';

/** A line's title: its first row, shortened. */
export const lineTitle = (text: string): string => excerpt(text.trim().split(/\r?\n/)[0].trim(), 120);

/**
 * B-078 (owner 06.11.: "mehrere Textfelder, die richtig riesig sind pro Task"): a quick task's notes hold only what
 * the title does not – the lines after a whole first line, else (a cut first line) the whole text.
 */
export function restNotes(text: string, title: string): string {
  const trimmed = text.trim();
  const [first, ...rest] = trimmed.split(/\r?\n/);
  if (excerpt(first.trim(), Infinity) !== title) return trimmed;
  return rest.join('\n').trim();
}
