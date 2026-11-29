// The one task door (owner 29.11.2026: whatever a person sends as a task – typed in the Tasks page's line, said into the
// floating to-do button, said into the Android bubble – goes through ONE door that does what the Tasks page's line does
// on Enter; no second logic anywhere, so a later change of the task system reaches every input by itself): tasks.addLine.
// It runs the shared line rule (shared/model/task-line.ts: the time phrases in the person's zone, the one they picked or
// the only clock time, one to-do per non-empty line, the used phrase leaving the title; a calendar slot's time for every
// line) and makes each line exactly as tasks.quickCreate does (tasks/quick.ts quickCreate, the function – not the RPC),
// the files on the first to-do only. Line n has the clientId `${clientId}:${n}`, so a retried send answers the first
// to-dos and makes nothing twice. A line that did not stand is reported by its title in `failed`; when none stood, the
// first error is thrown (a send that failed whole is a failed call). Files with no words make one to-do (its title is the
// file's name – quickCreate).
// Einfach-Runde 29.11.2026: one task door (tasks.addLine).
// Owns: the line → to-dos step and the per-line ids. Never: finds times or splits lines itself (shared/model/task-line.ts),
// checks who may call it (the handlers do) or creates a task other than through quickCreate.

import type { Attachment } from '../../shared/model/chat.ts';
import type { AddLineParams, AddLineResult } from '../../shared/model/task-center.ts';
import { lineTodosOf, type LineTodo, type PhraseChoice } from '../../shared/model/task-line.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { dayZone } from '../day/clock.ts';
import { quickCreate, type QuickInput } from './quick.ts';

type Deps = Parameters<typeof quickCreate>[0];
/** The send as the service gets it: the files already resolved to stored attachments. */
export type LineInput = Omit<AddLineParams, 'attachments'> & { attachments?: Attachment[] };

/** The person's choice among the phrases of the text, as the call carries it. */
function choiceOf(input: Pick<LineInput, 'picked' | 'dropped'>): PhraseChoice {
  return { picked: input.picked?.trim().toLowerCase() || null, dropped: new Set((input.dropped ?? []).map((key) => key.trim().toLowerCase())) };
}

/** tasks.addLine: the text's to-dos now, each as quickCreate makes it (see the header). `view` shows a task as the caller sees it. */
export async function addLine(s: Deps, input: LineInput, by: string, view: (task: TaskView) => TaskView = (task) => task): Promise<AddLineResult> {
  const found = lineTodosOf(input.text, s.clock.now(), dayZone(s), choiceOf(input), input.slotAt);
  const list: LineTodo[] = found.length ? found : [{ title: '' }]; // no words: files only (or quickCreate says what is missing)
  const tasks: TaskView[] = [];
  const failed: string[] = [];
  let assistantId: string | undefined;
  let first: unknown;
  for (const [index, todo] of list.entries()) {
    const line: QuickInput = {
      text: todo.title, clientId: `${input.clientId}:${index}`,
      ...(todo.at !== undefined ? { at: todo.at } : {}), ...(todo.minutes !== undefined ? { minutes: todo.minutes } : {}),
      ...(input.quest ? { quest: input.quest } : {}), ...(input.target ? { target: input.target } : {}), ...(input.private !== undefined ? { private: input.private } : {}),
      ...(index === 0 && input.attachments?.length ? { attachments: input.attachments } : {}),
    };
    try {
      const made = await quickCreate(s, line, by);
      tasks.push(view(made.task));
      assistantId = made.assistantId ?? assistantId;
    } catch (error) {
      first ??= error;
      failed.push(todo.title);
    }
  }
  if (!tasks.length) throw first;
  return { tasks, ...(assistantId ? { assistantId } : {}), failed };
}
