// The Tasks page's view state: list or calendar where there is room for one only, the calendar's view, day and chips, the
// entry in the form, "Done today" open or closed, the to-do
// whose chat opens on its "Can't do" reason line, and each page's one input line (its text and files survive a switch to
// another view). Where the page is drawn: the main zone or the side pane.
// Owns: these signals. Never: data, renders or decides lists.

import { signal, type Signal } from '@preact/signals';
import type { Attachment } from '../../shared/model/chat.ts';
import { NO_CHOICE, type PhraseChoice } from '../../shared/model/task-line.ts';
import type { CalendarEvent } from '../../shared/model/calendar.ts';
import type { CalendarMode } from './calendar-model.ts';

export type PageScope = 'main' | 'pane';

export const oneColumn = signal<'list' | 'calendar'>('list');
export const doneOpen = signal(false);
/** The calendar's view, the day it is at (null: today) and the chips switched off ('mine', 'company'). */
export const calendarMode = signal<CalendarMode>('week');
export const calendarDate = signal<string | null>(null);
export const calendarOff = signal<ReadonlySet<string>>(new Set());
/** The calendar entry in the form beside the list: an existing one (`row`), or a new one at `minute` of `date`. */
export interface Draft { row?: CalendarEvent; date?: string; minute?: number }
export const editing = signal<Draft | null>(null);
/** The to-do whose chat shows the "Can't do" reason line (the menu's "Can't do…" opens it so). */
export const declining = signal<string | null>(null);

/** The one input line of a page: its text, what the person did with its time phrases, the files added for the new task. */
export interface Line {
  text: Signal<string>;
  choice: Signal<PhraseChoice>;
  field: { current: HTMLTextAreaElement | null };
  files: Signal<Attachment[]>;
}

const newLine = (): Line => ({ text: signal(''), choice: signal(NO_CHOICE), field: { current: null }, files: signal([]) });
const lines: Record<PageScope, Line> = { main: newLine(), pane: newLine() };

export function lineOf(scope: PageScope): Line { return lines[scope]; }

/** After a line was added: empty again, its choices gone. */
export function clearLine(line: Line): void {
  line.text.value = '';
  line.choice.value = NO_CHOICE;
  line.files.value = [];
}
