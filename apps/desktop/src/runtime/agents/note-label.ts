// The one label every note in a turn's input carries: `[note · <time> · <subject>] <text>`.
// Owns: the label and the subjects (a task, a chat). Never: reads services or decides which notes a turn gets.

import type { TaskView } from '../../shared/model/tasks.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { saidInLabel } from '../../shared/text/plugin-label.ts';
import { displayZone, dueText } from '../context/time.ts';

/** The one label of every note: `[note · <time> · <subject>]` – my own situation, never a person's line. */
export function noteLabel(at: number, timezone: string | undefined, subject?: string): string {
  return `[note · ${dueText(at, displayZone(timezone), at)}${subject ? ` · ${subject}` : ''}]`;
}

/** A task as a note's subject: `task_… "<title, at most 60 characters>"`, a plugin's under its name. */
export function taskSubject(task: Pick<TaskView, 'id' | 'title' | 'createdBy'>): string {
  return `${task.id} ${isPluginAuthor(task.createdBy) ? saidInLabel(task.createdBy, task.title, 60) : `"${excerpt(task.title, 60)}"`}`;
}
