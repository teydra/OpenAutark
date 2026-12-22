// A spoken line's better words reach what was named after its first ones (2.1.114, owner 21.12.2026: the wrong names must go): the
// plain service's words stand at once and name the to-do (title, notes) or the untitled chat; when the hearing model wrote the
// line anew (voice/retake.ts), those names follow – as long as they still are the line's own words. One that somebody changed
// stays. It is the same line, heard better: no change line in the thread, and nobody is told or woken.
// Owns: that. Never: names anything that was not named after the line, or changes a message.

import type { Message } from '../../shared/model/chat.ts';
import type { Task, TaskView } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import { lineTitle, restNotes } from './line-words.ts';
import { TaskRepo } from './repo.ts';

type QuietTasks = { mutate(id: string, change: (draft: Task) => void): Task; emit(task: Task): TaskView };

/** `message` has better words now; `was`: the ones it was sent with. */
export function namesFollow(s: RuntimeServices, message: Message, was: string): void {
  try {
    s.chats.renamed(message, was);
    const task = message.taskId ? new TaskRepo(s.db).get(message.taskId) : undefined;
    if (!task || task.title !== lineTitle(was)) return;
    const title = lineTitle(message.body);
    const notes = task.notes === restNotes(was, task.title) ? restNotes(message.body, title) : task.notes;
    if (!title || (title === task.title && notes === task.notes)) return;
    const tasks = s.tasks as unknown as QuietTasks;
    tasks.emit(tasks.mutate(task.id, (draft) => {
      Object.assign(draft, { title, notes });
      if (draft.widget?.type === 'confirm' && draft.widget.instructions === task.title) draft.widget = { ...draft.widget, instructions: title };
    }));
  } catch (error) { s.log.warn('a title did not follow its line\'s better words', { messageId: message.id, error: String(error) }); }
}
