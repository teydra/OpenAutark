// A to-do's tool (owner 19.11.2026: "direkt in den Task arbeiten"): the widget the asker chose from the
// catalog – record audio or video (the big teleprompter only while recording, tasks.css), upload, choice, form,
// confirm, checklist, review, timer – through the chat's own AskBlock, an agent's mini-app (AppTodo.tsx), "Open
// browser" for a browser agent's confirm (BrowserTodo.tsx), else one "Done"; a finished one says when. "Can't do…"
// replaces it with one line why (the asker hears it). F07 take guard: while its recorder records or holds an unsent
// take, leaving its chat, declining or removing asks "Discard recording?" first.
// 04.12.2026 (A3 rule 4): the person's own tools draw here (a timer, their own recording, a mini-app, Done …), with
// the block's own header – no bare variant. An ask someone else made is not drawn a second time: its line is the drawing;
// "Open browser" stays. An ask with no line (a security request, tasks/approval-todo.ts) is drawn here – nowhere else in
// its room could answer it (benchmark 08.12.2026: the notice's Open led to a request without buttons). The take guard
// also sees a recording made at the ask's line in the room.
// 04.12.2026 (a task opens as the normal chat): it stands under the task's start message (chat/TaskStart.tsx), or in the
// task's details (TaskFacts.tsx) when an ask's line is the start; one menu for a task wherever it is drawn (menuOfTask).
// 09.12.2026: this is the ask's own view, so an answer here opens the room that asked (openAskedIn); lists never jump.
// Owns: the tool's body, the reason line, the take guard, the menu's handlers and which menu a task gets. Never: the
// frame around it or an ask.

import { DETAILS_WORD } from '../../shared/text/permission-words.ts';
import { useEffect, useState } from 'preact/hooks';
import { shownWidget, type Task, type TaskView } from '../../shared/model/tasks.ts';
import { appWidgetOf } from '../../shared/blocks/app-todo.ts';
import { newId } from '../../shared/ids.ts';
import { AskBlock } from '../blocks/AskBlock.tsx';
import { isAskTask, shownBlock, targetKey } from '../blocks/ask.ts';
import { discardTake, heldTakes } from '../blocks/ui/media-devices.ts';
import { dayZone } from '../lib/day-store.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { Button, confirm } from '../lib/ui.tsx';
import { AppTodoBody } from './AppTodo.tsx';
import { BrowserTodo, BrowserTodoNote, handBackQuietly, useBrowserTodo } from './BrowserTodo.tsx';
import type { MenuSection } from '../lib/popover.tsx';
import { openAskedIn, openTask } from './jump.ts';
import { applyTask, decline, removeOwn } from './page-actions.ts';
import { taskIndex } from './page-data.ts';
import { isMine, questChoices } from './page-model.ts';
import { declining } from './page-state.ts';
import { withoutRepeat } from './repeats-title.ts';
import { renameTask, taskMenu } from './task-menu.ts';
import { askTargetOf, todoLabel } from './todo-model.ts';
import { todoMenu, type TodoMenuHandlers } from './todo-menu.ts';
import { doneText } from './when-text.ts';
import { asView } from './work-model.ts';

/** The record widget's draft key behind a to-do (AskBlock keys its widget by the target). */
export function takeKeyOf(task: Pick<Task, 'id'>): string {
  return targetKey(askTargetOf(task));
}

type TakeTask = Pick<Task, 'id' | 'widget'> & { messageId?: string };

/** The key under which this to-do's recorder holds a take: its own tool's, or its line's block in the room. */
function heldKeyOf(task: TakeTask, held: ReadonlySet<string>): string | undefined {
  if (task.widget?.type !== 'record') return undefined;
  if (held.has(takeKeyOf(task))) return takeKeyOf(task);
  const line = task.messageId ? `b_${task.messageId}_` : undefined;
  return line ? [...held].find((key) => key.startsWith(line) && /^\d+$/.test(key.slice(line.length))) : undefined;
}

/** F07: this to-do's recorder is recording or holds an unsent take. */
export function holdsTake(task: TakeTask, held: ReadonlySet<string> = heldTakes.value): boolean {
  return heldKeyOf(task, held) !== undefined;
}

const DISCARD_TAKE = { title: 'Discard recording?', body: 'It has not been sent yet.', confirmLabel: 'Discard', danger: true };

/** Before a guarded to-do's detail closes, or it is declined or removed: "Discard recording?" – the take goes then. */
export async function letGoOfTake(task: TakeTask): Promise<boolean> {
  const key = heldKeyOf(task, heldTakes.peek());
  if (key === undefined) return true;
  const ok = await confirm(DISCARD_TAKE);
  if (ok) discardTake(key);
  return ok;
}

/** "Mark done" on a mini-app to-do: told apart from a real wf.complete result (the takes the app registered still go, X03). */
const MARKED_DONE_ANSWER = { done: true, manual: true, note: 'Marked done by hand (not finished in the app)' };

/** What the own to-do menu's settling items do for `task`. */
export function todoHandlers(task: Task): TodoMenuHandlers {
  return {
    onDecline: () => { declining.value = task.id; openTask(task.id); },
    onMarkDone: () => void (async () => {
      try { applyTask(await rpc.call('tasks.finish', { id: task.id, answer: MARKED_DONE_ANSWER, clientId: newId('up') })); handBackQuietly(task.id); } catch (error) { toastError(error, 'Could not complete'); }
    })(),
    onRemove: () => void letGoOfTake(task).then((ok) => (ok ? removeOwn(task) : undefined)),
    onRename: () => void renameTask(task),
  };
}

/** A task's one menu: the person's own to-do's (todo-menu.ts), any other task's (task-menu.ts). */
export function menuOfTask(task: Task): MenuSection[] {
  return isMine(task) && task.kind !== 'quest' ? todoMenu(task, todoHandlers(task), questChoices(taskIndex.peek())) : taskMenu(asView(task));
}

/** "Can't do…": one line why (optional), in place of the tool; the asker hears it. */
function DeclineReason(props: { task: Task; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (busy || !(await letGoOfTake(props.task))) return;
    setBusy(true);
    if (await decline(props.task, reason.trim())) { handBackQuietly(props.task.id); props.onClose(); } else setBusy(false);
  };
  return (
    <form class="todo-tool todo-decline" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <input class="input" type="text" value={reason} maxLength={500} autoFocus disabled={busy}
        placeholder="Why not? (optional)" aria-label="Why you can't do this"
        onInput={(event) => setReason((event.currentTarget as HTMLInputElement).value)}
        onKeyDown={(event) => { if (event.key === 'Escape') props.onClose(); }} />
      <div class="w-actions">
        <Button type="submit" variant="primary" busy={busy}>Send</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={props.onClose}>Cancel</Button>
      </div>
    </form>
  );
}

/** A to-do without a widget: one "Done". */
function PlainDone(props: { task: Task }) {
  const [busy, setBusy] = useState(false);
  const done = async () => {
    setBusy(true);
    try { applyTask(await rpc.call('tasks.finish', { id: props.task.id, clientId: newId('up') })); } catch (error) { toastError(error, 'Could not complete'); }
    setBusy(false);
  };
  return <div class="w-actions"><Button variant="primary" busy={busy} onClick={() => void done()}>Done</Button></div>;
}

/** A permission ask's exact step (3.4.26): closed under one small "Details" link, the plain sentence above stays the ask. */
function AskDetail(props: { detail: string }) {
  return <details class="ask-detail"><summary>{DETAILS_WORD}</summary><pre>{props.detail}</pre></details>;
}

export function TodoWidget(props: { task: TaskView; now: number }) {
  const { task } = props;
  const browser = useBrowserTodo(task);
  const reason = declining.value === task.id;
  const finished = task.status === 'done' || task.status === 'dropped';
  useEffect(() => { if (finished) handBackQuietly(task.id); }, [finished, task.id]);
  if (task.assigneeKind !== 'human') return null; // an agent's to-do: its thread says how it goes
  if (finished) {
    const when = task.completedAt ? doneText(task.completedAt, props.now, dayZone.value) : 'done';
    return <p class="todo-tool todo-finished">{task.status === 'dropped' ? 'Dropped' : `${when[0].toUpperCase()}${when.slice(1)}`}{task.result?.summary ? ` · ${task.result.summary}` : ''}</p>;
  }
  if (reason) return <DeclineReason task={task} onClose={() => { declining.value = null; }} />;
  if (isAskTask(task) && task.messageId) return browser ? <BrowserTodo task={task} target={browser} /> : <BrowserTodoNote task={task} />; // its line draws the ask
  const app = appWidgetOf(task.widget);
  const label = todoLabel(task);
  return (
    <div class={`todo-tool${!task.widget || task.widget.type === 'confirm' ? ' plain' : ''}`}>
      {browser ? <BrowserTodo task={task} target={browser} /> : <BrowserTodoNote task={task} />}
      {app ? <AppTodoBody task={task} widget={app} />
        : task.widget
          ? <AskBlock block={shownBlock(withoutRepeat(shownWidget(task)!, label), { question: label, context: task.notes })} target={askTargetOf(task)} authorId={task.createdBy} onAnswered={() => { handBackQuietly(task.id); openAskedIn(task.id); }} />
          : <PlainDone task={task} />}
      {task.ledger?.askDetail && <AskDetail detail={task.ledger.askDetail} />}
    </div>
  );
}
