// The Tasks page's view state: list or calendar where there is room for one only, the calendar's view, day and chips, the
// entry in the form, "Done today", "Watches" and the agents' waits open or closed, and the one unsent input line
// (main zone and side pane show the same; it survives a switch to another view, a restart and a lost link: line-sync.ts). Where the page is drawn: the main zone or the side pane.
// Owns: these signals. Never: data, renders or decides lists.

import { signal, type Signal } from '@preact/signals';
import type { Attachment } from '../../shared/model/chat.ts';
import { NO_CHOICE, type PhraseChoice } from '../../shared/model/task-line.ts';
import type { CalendarEvent } from '../../shared/model/calendar.ts';
import type { TaskDraft } from '../../shared/model/task-draft.ts';
import type { Task } from '../../shared/model/tasks.ts';
import type { CalendarMode } from './calendar-model.ts';
import type { PendingLine } from './unsent-line.ts';

export type PageScope = 'main' | 'pane';

export const oneColumn = signal<'list' | 'calendar'>('list');
export const doneOpen = signal(false);
export const watchesOpen = signal(false);
/** The agents' work that waits for the person; null until they open or close it: open only while they have no to-do of their own. */
export const waitsOpen = signal<boolean | null>(null);
/** Someone asked to see the watches (showWatches): the page scrolls to them once and clears it. */
export const watchesWanted = signal(false);
/** The calendar's view, the day it is at (null: today) and the chips switched off ('mine', 'company'). */
export const calendarMode = signal<CalendarMode>('week');
export const calendarDate = signal<string | null>(null);
export const calendarOff = signal<ReadonlySet<string>>(new Set());
/** Each mounted calendar selects an entry by identity, or a free slot for a new entry. */
export type Draft = { entry: Pick<CalendarEvent, 'id' | 'ownerId' | 'sourceId' | 'externalId' | 'createdAt'> }
  | { entry?: never; date: string; minute: number };

/** What the person writes now: its text, what they did with its time phrases, the files and recordings for the new task. `field`: where this page shows it. */
export interface Line {
  text: Signal<string>;
  choice: Signal<PhraseChoice>;
  field: { current: HTMLTextAreaElement | null };
  files: Signal<Attachment[]>;
  /** It is on its way to become a task: nothing else gives it or changes it meanwhile. */
  giving: Signal<boolean>;
  /** The unsent line that still stands on the PC from when this page and the phone's bubble shared one (line-sync.ts). */
  onPc: Signal<TaskDraft | undefined>;
  /** What went to someone else just now: the field says so until the person writes again. */
  told: Signal<readonly Task[]>;
}

const shared = { text: signal(''), choice: signal<PhraseChoice>(NO_CHOICE), files: signal<Attachment[]>([]), giving: signal(false),
  onPc: signal<TaskDraft | undefined>(undefined), told: signal<readonly Task[]>([]) };
const lines: Record<PageScope, Line> = { main: { ...shared, field: { current: null } }, pane: { ...shared, field: { current: null } } };

/** This page's unsent tasks, oldest first, as the queue was last read (line-sync.ts): on their way or waiting for the person. */
export const waitingLines = signal<readonly PendingLine[]>([]);

export function lineOf(scope: PageScope): Line { return lines[scope]; }

/** The key of this page's microphone (chat/composer/voice.ts). */
export const micKey = (scope: PageScope): string => `tasks:${scope}`;

/** After a line was added: empty again, its choices gone. */
export function clearLine(line: Pick<Line, 'text' | 'choice' | 'files'>): void {
  line.text.value = '';
  line.choice.value = NO_CHOICE;
  line.files.value = [];
}
