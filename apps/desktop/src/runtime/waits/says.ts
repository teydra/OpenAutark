// What a tool answers when a wait looks through it, and how that answer is read: the few words both sides share.
// It imports nothing, because the tools that say them (files.list, chat.answers, the surfaces) are also built into small
// programs of their own, which must not take the whole runtime with them.
// Owns: these words. Never: looks, or decides what a wait means (short.ts).

/** What chat.answers, files.list and computer.runs answer a look. */
export const NO_MESSAGES = 'No messages.';
export const NOT_THERE = '(not there)';

const CAME = 'it came';
export const CAME_WHEN = `value.startsWith(${JSON.stringify(CAME)})`;
/** What the tool of a surface answers a look: that it is there and what it saw, or that it is not (`seen` undefined). */
export const surfaceAnswer = (seen: string | undefined, more = ''): string => (seen === undefined ? `not yet${more}` : `${CAME}${!seen ? '' : seen.startsWith('\n') ? seen : ` – ${seen}`}`);
/** What it saw, without that it came. */
export const seenIn = (value: string): string => value.slice(CAME.length).replace(/^ – /, '');
