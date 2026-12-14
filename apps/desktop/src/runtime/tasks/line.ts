// The one task door (owner 29.11.2026: whatever a person sends as a task – typed in the Tasks page's line, said into the
// floating to-do button, said into the Android bubble – goes through ONE door that does what the Tasks page's line does
// on Enter; no second logic anywhere, so a later change of the task system reaches every input by itself): tasks.addLine.
// It runs the shared line rule (shared/model/task-line.ts: the time phrases in the person's zone, the one they picked or
// the only clock time, one to-do per non-empty line, the used phrase leaving the title; a calendar slot's time for every
// line) and makes each line through tasks/quick.ts quickCreateNow (a function, no RPC door of its own),
// the files on the first to-do only. Line n has the clientId `${clientId}:${n}`, so a retried send answers the first
// to-dos and makes nothing twice. A line that did not stand is reported by its title in `failed`; when none stood, the
// first error is thrown (a send that failed whole is a failed call). Files with no words make one to-do (its title is the
// file's name – quickCreate).
// Einfach-Runde 29.11.2026: one task door (tasks.addLine).
// Rebuild tasks P7: every door names itself (`from`) and gets the same rule – the Android bubble 'phone' and the float bar
// 'float' as the task's origin, the chat's /todo its chat (`{ chat }`, one the caller reads); a line without one was typed.
// Who gets the task is the door's own default (quickCreate's), never a second rule here.
// Owns: the line → to-dos step, the per-line ids and what a line's source gives it. Never: finds times or splits lines
// itself (shared/model/task-line.ts), checks who may call it (the handlers do) or creates a task other than through quickCreateNow.

import { HUMAN_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { ORIGINS, chatOrigin, type Origin } from '../../shared/model/origin.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { AddLineParams, AddLineResult, LineFrom } from '../../shared/model/task-center.ts';
import { lineTodosOf, type LineTodo, type PhraseChoice } from '../../shared/model/task-line.ts';
import type { Task, TaskView } from '../../shared/model/tasks.ts';
import { chatTitleFor } from '../chat/titles.ts';
import { dayZone } from '../day/clock.ts';
import { chatAccess } from '../people/access.ts';
import { isDraftTaskId } from '../../shared/model/task-rank.ts';
import { draftIdOf, draftRow, writeDraft } from './draft.ts';
import { quickCreate, quickCreateNow, type QuickInput } from './quick.ts';
import { TaskRepo } from './repo.ts';

type Deps = Parameters<typeof quickCreateNow>[0];
/** The send as the service gets it: the files already resolved to stored attachments. */
export type LineInput = Omit<AddLineParams, 'attachments'> & { attachments?: Attachment[]; /** The call named no `text` (a draft write that only brings files keeps the words). */ keepText?: true };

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

/** After a Send that did not stand: the draft row shows again as a draft, the lines made on the way (rolled back) are gone from the windows. */
function unshow(s: Deps, ids: readonly string[]): void {
  const repo = new TaskRepo(s.db);
  for (const id of ids) {
    const row = repo.get(id);
    if (row) (s.tasks as unknown as { emit(task: Task): TaskView }).emit(row);
    else s.bus?.emit('task.removed', { id });
  }
}

/** tasks.addLine: the text's to-dos now, each as quickCreate makes it (see the header). `view` shows a task as the caller sees it. */
export async function addLine(s: Deps, input: LineInput, by: string, view: (task: TaskView) => TaskView = (task) => task): Promise<AddLineResult> {
  const { origin } = sourceOf(s, input.from, by);
  if (input.draft) { // the draft line (draft.ts): one row under the phone's id, written again and again – no to-dos, no router, no wake
    const written = writeDraft(s, {
      clientId: input.clientId, taskId: draftIdOf(input.taskId), ...(input.keepText ? {} : { text: input.text }),
      ...(input.attachments?.length ? { attachments: input.attachments } : {}), ...(input.seq !== undefined ? { seq: input.seq } : {}),
      ...(input.pieces !== undefined ? { pieces: input.pieces } : {}), ...(input.open !== undefined ? { open: input.open } : {}), ...(origin ? { origin } : {}),
    }, by);
    return { tasks: [view(written)], failed: [] };
  }
  // Send of a draft line (no `draft`): the phone's task id names it, on any PC. A row of that id here is the draft (it becomes
  // line 0 – its words when the call brings none, its files kept, one wake) or the line that was sent already; no row here means
  // the draft was written through another PC and has not synced: the line is made under that id (one task when the row arrives).
  const phoneMade = isDraftTaskId(input.taskId) ? input.taskId : undefined;
  const row = phoneMade ? draftRow(new TaskRepo(s.db), by, phoneMade) : undefined;
  if (phoneMade && row && row.status !== 'draft') { // a retried Send, or a Send after another PC sent it: only the files the call brings are added (draft.ts writeDraft), the words stay
    return { tasks: [view(writeDraft(s, { clientId: input.clientId, taskId: phoneMade, ...(input.attachments?.length ? { attachments: input.attachments } : {}) }, by))], failed: [] };
  }
  const named = phoneMade && !row ? { id: phoneMade, clientId: input.clientId } : undefined;
  // A Send that carries nothing (the words and every piece are in the row on the other PC) cannot make the line yet: not a refusal for
  // good (the phone keeps the entry and asks again once the row has synced here – then it is the draft's words and files).
  if (named && !input.text.trim() && !input.attachments?.length) throw new WorkforceError('unavailable', 'The draft has not reached this PC yet.', { retryAfterMs: 5000 });
  const text = input.text.trim() || !row ? input.text : row.notes;
  const found = lineTodosOf(text, s.clock.now(), dayZone(s), choiceOf(input), input.slotAt);
  const list: LineTodo[] = found.length ? found : [{ title: '' }]; // no words: files only (or quickCreate says what is missing)
  const files = input.attachments ?? [];
  const lineOf = (todo: LineTodo, index: number): QuickInput => ({
    text: todo.title, clientId: `${input.clientId}:${index}`,
    ...(todo.at !== undefined ? { at: todo.at } : {}), ...(todo.minutes !== undefined ? { minutes: todo.minutes } : {}),
    ...(input.quest ? { quest: input.quest } : {}),
    ...(index === 0 && files.length ? { attachments: files } : {}), ...(index === 0 && row ? { takeDraft: row } : {}), ...(index === 0 && named ? { named } : {}), ...(origin ? { origin } : {}),
  });
  if (row || named) { // the Send of a draft is one change: every line or none – the draft row stays whole when any line fails, no later line is made or woken
    const shown: string[] = [];
    try {
      const made = s.db.tx(() => list.map((todo, index) => { const task = quickCreateNow(s, lineOf(todo, index), by).task; shown.push(task.id); return task; }));
      return { tasks: made.map(view), failed: [] };
    } catch (error) {
      unshow(s, shown); // the database is back as it was; the windows that heard the lines made so far hear that they are gone
      throw error;
    }
  }
  const tasks: TaskView[] = [];
  const failed: string[] = [];
  let first: unknown;
  for (const [index, todo] of list.entries()) {
    try { tasks.push(view((await quickCreate(s, lineOf(todo, index), by)).task)); } catch (error) { first ??= error; failed.push(todo.title); }
  }
  if (!tasks.length) throw first;
  return { tasks, failed };
}
