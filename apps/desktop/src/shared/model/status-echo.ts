// Status echoes report task or turn state. They remain in chat history, but automatic agent inputs
// omit them because the task and run already carry the state. Keep authored lines, quotes, work
// updates, results, answers, and handoffs that ask the recipient to act.
// Owns: the mark and the one rule every input builder asks. Never: writes, deletes or rewrites a row.

import type { Message, StatusLine } from './chat.ts';

/** Spread into the details of a `note` line that only reports state – the producer says it, nobody guesses from words. */
export const ECHO = { echo: true } as const;

/** Line types that only ever report state: who took a task (the router's why with it), which model or mode a turn runs on. */
const STATE_TYPES: ReadonlySet<StatusLine['type']> = new Set(['handoff', 'model_switched', 'mode_switched']);

/** How the router's why begins on a handoff that leaves its receiver something to do (tasks/give.ts routeLine writes them):
 *  nobody could be asked and the receiver places the task, or the pick is unsure and the receiver decides. */
export const NOT_PLACED = 'Not placed – ';
export const UNSURE = 'Unsure – ';
const ASKS_TO_PLACE = [NOT_PLACED, UNSURE].map((words) => ` · ${words}`);

/** The words of the task lines stored before the mark, at the start of a line or after the task title threadEvent put first. */
const OLD_WORDS = /(?:^| · )(?:Part: |Waiting: |Reopened: |Open again: |Open again with its quest: |Ready: |Open: |Paused:|Resumed:|Checklist: |Title: "|Time: |Day: |Length: \d|Time removed|Moved to quest "|Taken out of its quest|Done when: |Done-when cleared|Notes updated)/;
/** Lines that may quote such words and stay: a result, an answered question, where a task was run again from. */
const OLD_KEPT = /(?:^| · )(?:Done: |Dropped: |Answered: |Run again from ")/;

/** Whether `message` is a status echo, which no agent input carries. */
export function isStatusEcho(message: Pick<Message, 'kind' | 'meta'>): boolean {
  const status = message.kind === 'status' ? message.meta.status : undefined;
  // a person's words kept in a thread, and an agent's own work update (chat.send), are content whatever they say
  if (!status || status.details?.quote || status.details?.by === 'agent') return false;
  if (status.type === 'handoff') {
    if (typeof status.details?.echo === 'boolean') return status.details.echo;
    if (ASKS_TO_PLACE.some((words) => status.text.includes(words))) return false;
  }
  if (status.details?.echo === true || STATE_TYPES.has(status.type)) return true;
  // Legacy text does not separate a part title, its event, and arbitrary reason text.
  // Keep ambiguous lines rather than hiding a real result or answer; new state rows carry an explicit mark.
  return status.type === 'note' && typeof status.details?.taskId === 'string' && OLD_WORDS.test(status.text) && !OLD_KEPT.test(status.text);
}
