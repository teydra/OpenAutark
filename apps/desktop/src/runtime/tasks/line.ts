// The one task door (owner 29.11.2026: whatever a person sends as a task – typed in the Tasks page's line, said into the
// floating to-do button, said into the Android bubble – goes through ONE door that does what the Tasks page's line does
// on Enter; no second logic anywhere, so a later change of the task system reaches every input by itself): tasks.addLine.
// It runs the shared line rule (shared/model/task-line.ts: the time phrases in the person's zone, the one they picked or
// the only clock time, one to-do per non-empty line, the used phrase leaving the title; a calendar slot's time for every
// line) and makes each line through tasks/quick.ts quickCreate (a function, no RPC door of its own),
// the files on the first to-do only. Line n has the clientId `${clientId}:${n}`, so a retried send answers the first
// to-dos and makes nothing twice. A line that did not stand is reported by its title in `failed`; when none stood, the
// first error is thrown (a send that failed whole is a failed call). Files with no words make one to-do (its title is the
// file's name – quickCreate).
// Einfach-Runde 29.11.2026: one task door (tasks.addLine).
// Rebuild tasks P7: every door names itself (`from`) and gets the same rule – the Android bubble 'phone' and the float bar
// 'float' as the task's origin, the chat's /todo its chat (`{ chat }`, one the caller reads); a line without one was typed.
// Who gets the task is the door's own default (quickCreate's), never a second rule here.
// Owns: the line → to-dos step, the per-line ids and what a line's source gives it. Never: finds times or splits lines
// itself (shared/model/task-line.ts), checks who may call it (the handlers do) or creates a task other than through quickCreate.

import { HUMAN_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { ORIGINS, chatOrigin, type Origin } from '../../shared/model/origin.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { AddLineParams, AddLineResult, LineFrom } from '../../shared/model/task-center.ts';
import { linesOf, lineTodosOf, type LineTodo, type PhraseChoice } from '../../shared/model/task-line.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { chatTitleFor } from '../chat/titles.ts';
import { dayZone } from '../day/clock.ts';
import { chatAccess } from '../people/access.ts';
import { quickCreate, type QuickInput } from './quick.ts';

type Deps = Parameters<typeof quickCreate>[0];
/** The send as the service gets it: the files already resolved to stored attachments. */
export type LineInput = Omit<AddLineParams, 'attachments'> & { attachments?: Attachment[] };

/** The person's choice among the phrases of the text, as the call carries it. */
function choiceOf(input: Pick<LineInput, 'picked' | 'dropped'>): PhraseChoice {
  return { picked: input.picked?.trim().toLowerCase() || null, dropped: new Set((input.dropped ?? []).map((key) => key.trim().toLowerCase())) };
}

/** The origin of chat `id` (one `by` reads – the owner reads every chat –, else 'not_found'), named as the owner sees it. */
function fromChat(s: Deps, id: string, by: string): Origin {
  const chat = s.chats.get(id);
  if (!chat || (isPersonId(by) && !chatAccess(s.db, by, chat))) throw new WorkforceError('not_found', 'Chat not found.', { details: { conversationId: id } });
  return chatOrigin(id, chatTitleFor(s, id, HUMAN_ID));
}

/** What the line's source gives it (see the header): an origin. None: typed. */
function sourceOf(s: Deps, from: LineFrom | undefined, by: string): { origin?: Origin } {
  if (!from) return {};
  if (from === 'phone' || from === 'float') return { origin: { ...ORIGINS[from] } };
  return { origin: fromChat(s, from.chat, by) };
}

/** tasks.addLine: the text's to-dos now, each as quickCreate makes it (see the header). `view` shows a task as the caller sees it. */
export async function addLine(s: Deps, input: LineInput, by: string, view: (task: TaskView) => TaskView = (task) => task): Promise<AddLineResult> {
  const { origin } = sourceOf(s, input.from, by);
  const found = lineTodosOf(input.text, s.clock.now(), dayZone(s), choiceOf(input), input.slotAt);
  const list: LineTodo[] = found.length ? found : [{ title: '' }]; // no words: files only (or quickCreate says what is missing)
  const files = input.attachments ?? [];
  const rows = linesOf(input.text); // the typed lines, one per to-do (none for a files-only send)
  const tasks: TaskView[] = [];
  const failed: string[] = [];
  let first: unknown;
  let keepFiles: true | undefined;
  for (const [index, todo] of list.entries()) {
    const line: QuickInput = {
      text: todo.title, clientId: `${input.clientId}:${index}`,
      ...(todo.at !== undefined ? { at: todo.at } : {}), ...(todo.minutes !== undefined ? { minutes: todo.minutes } : {}),
      ...(input.quest ? { quest: input.quest } : {}),
      ...(index === 0 && files.length ? { attachments: files } : {}), ...(origin ? { origin } : {}),
    };
    try {
      const made = await quickCreate(s, line, by);
      tasks.push(view(made.task));
    } catch (error) {
      first ??= error;
      if (index === 0 && files.length) keepFiles = true; // the files were for this line: no task has them, the sender keeps them
      failed.push(rows[index]?.line.trim() || todo.title); // the line as it was typed: its time words and choice come back with it
    }
  }
  if (!tasks.length) throw first;
  return { tasks, failed, ...(keepFiles ? { keepFiles } : {}) };
}
