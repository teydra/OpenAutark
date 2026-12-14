// The window's tasks (Einfach-Runde 2, point 14, 30.11.2026; owner: "one map of tasks by id and nothing else stored"): ONE
// map holds every task this window knows, once, by id – the open work (tasks.list; the steps it nests are taken out and
// stored as their own rows), the person's to-dos (todos.list), what finished since the start of today (the Tasks page's
// window), a task a view opened (tasks.get), and every task event and RPC answer. A row keeps no copy of its steps: a
// task's steps are the rows whose parentId names it. Everything else is computed from the map – the views with their
// steps and progress (taskViews), the open work (`tasks`), For you (`todos`), the finished window – so the Tasks list, a
// task's detail and its bubble in a chat show one and the same task. Of two copies of a task the newer (rev) wins; a task's
// own event or answer replaces a copy of the same rev (`running` changes without a new rev).
// One handler (lib/store-events.ts: putTask/dropTask) and one reload (store.loadAll: replaceTasks with the snapshot – the
// open work, the to-dos and the finished window in one go). phone-local 02.12.2026: in a phone app the rows are its local store's
// (pwa/local-page.ts puts and drops them as their units change) – no row is dropped for the day's window there, and whether a turn
// runs on a task is laid over from the live activity (`runningIds`: a stored row never says who works).
// Owns: the map and its rules. Never: renders, polls, or keeps a second list of tasks.

import { computed, signal } from '@preact/signals';
import { isDraft, type Task, type TaskView } from '../../shared/model/tasks.ts';
import { onForYouList } from '../../shared/model/todo-later.ts';
import { readsLocal } from './local-store.ts';

/** Every task this window knows, by id – a row without its steps (they are rows of their own). */
const rows = signal<ReadonlyMap<string, TaskView>>(new Map());
/** In a phone app: the tasks a turn runs on now (from the activity, pwa/local-page.ts); null elsewhere (the PC's views say it). */
export const runningIds = signal<ReadonlySet<string> | null>(null);
/** The start of the finished window (the person's today, set by the Tasks page); 0 while no page asked for it. */
const finishedFrom = signal(0);

export const isOpenTask = (task: Pick<Task, 'status'>): boolean => task.status === 'open' || task.status === 'waiting';
const isFinishedTask = (task: Pick<Task, 'status'>): boolean => task.status === 'done' || task.status === 'dropped';
const finishedAt = (task: Pick<Task, 'completedAt' | 'updatedAt'>): number => task.completedAt ?? task.updatedAt;

/**
 * Puts `task` and the steps it carries into `into`: its own copy (`own`: an event, an answer, a list's row) unless an older
 * rev, a nested step only when newer than the row held. The row is kept without steps.
 */
function place(into: Map<string, TaskView>, task: Task | TaskView, own: boolean): void {
  const known = into.get(task.id);
  if (!known || task.rev > known.rev || (own && task.rev === known.rev)) {
    into.set(task.id, { conversationTitle: '', running: false, ...known, ...task, steps: [], progress: { done: 0, total: 0 } });
  }
  for (const step of (task as Partial<TaskView>).steps ?? []) place(into, step, false);
}

/** A task event or an RPC answer (task-cache.ts putTask hands RPC answers here too). */
export function putTask(task: TaskView): void {
  putTasks([task]);
}

export function putTasks(list: readonly TaskView[]): void {
  if (!list.length) return;
  const next = new Map(rows.peek());
  for (const task of list) place(next, task, true);
  rows.value = next;
}

/** task.removed, or a delete this window made. */
export function dropTask(id: string): void {
  if (!rows.peek().has(id)) return;
  const next = new Map(rows.peek());
  next.delete(id);
  rows.value = next;
}

/**
 * The one reload (store.loadAll; a phone's copy at start): the snapshot's lists are what is open now, the to-dos and – with
 * `finished` – what finished in the window. A row they would hold but do not (finished or removed meanwhile) goes; any
 * other row (an older task a view opened) stays as it is, and its view refreshes it when it shows again.
 */
export function replaceTasks(lists: ReadonlyArray<readonly TaskView[]>, finished: boolean): void {
  const next = new Map<string, TaskView>();
  for (const list of lists) for (const task of list) place(next, task, true);
  const since = finishedFrom.peek();
  const covered = (task: TaskView) => isOpenTask(task) || (finished && since > 0 && isFinishedTask(task) && finishedAt(task) >= since);
  for (const [id, task] of rows.peek()) if (!next.has(id) && !covered(task)) next.set(id, task);
  rows.value = next;
}

/** The finished window's start (0: none asked for yet). */
export const finishedWindow = (): number => finishedFrom.peek();

/**
 * The Tasks page's day: the window starts at `since`; rows that finished before it and are no step of an open task go
 * (the map does not grow over the days). True when the window moved (the caller loads it: page-data.ts watchFinished).
 */
export function setFinishedWindow(since: number): boolean {
  if (since === finishedFrom.peek()) return false;
  finishedFrom.value = since;
  const all = rows.peek();
  const old = readsLocal() ? [] : [...all.values()].filter((task) => isFinishedTask(task) && finishedAt(task) < since && !(task.parentId && all.get(task.parentId) && isOpenTask(all.get(task.parentId)!)));
  if (old.length) {
    const next = new Map(all);
    for (const task of old) next.delete(task.id);
    rows.value = next;
  }
  return true;
}

const bySort = (a: Task, b: Task): number => a.sort - b.sort || a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Draft lines (12.12.2026: the Android bubble's text, status 'draft') ride in the same map – a task event carries them like any
 * row – but are no work yet: every list, count and search below is over `taskViews`, which leaves them out. Only the Tasks
 * page's "Recording interrupted" card reads them (`draftViews`; tasks/use-drafts.ts).
 */
export const draftViews = computed<TaskView[]>(() => [...rows.value.values()].filter(isDraft));

/** The draft lines the PC holds now (tasks.list status draft): these rows are the map's drafts; a draft held but not listed is gone (sent or deleted meanwhile). */
export function putDrafts(list: readonly TaskView[]): void {
  const next = new Map(rows.peek());
  for (const [id, task] of next) if (isDraft(task) && !list.some((entry) => entry.id === id)) next.delete(id);
  for (const task of list) if (isDraft(task)) place(next, task, true);
  rows.value = next;
}

/** Every task as a view, in the runtime's step order (sort, then age): its steps are the rows that name it as parent. */
export const taskViews = computed<ReadonlyMap<string, TaskView>>(() => {
  const all = [...rows.value.values()].filter((task) => !isDraft(task)).sort(bySort);
  const children = new Map<string, TaskView[]>();
  for (const task of all) {
    if (!task.parentId) continue;
    const list = children.get(task.parentId);
    if (list) list.push(task); else children.set(task.parentId, [task]);
  }
  const live = runningIds.value;
  return new Map(all.map((row) => {
    const task = live && live.has(row.id) !== row.running ? { ...row, running: live.has(row.id) } : row;
    const steps = children.get(task.id);
    return [task.id, steps ? { ...task, steps, progress: { done: steps.filter((step) => step.status === 'done').length, total: steps.length } } : task];
  }));
});

/** The open work: every open or waiting task, at any level. */
export const tasks = computed<TaskView[]>(() => [...taskViews.value.values()].filter(isOpenTask));

/** For you, in todos.list's order (open before waiting, timed first by time, then priority, then age). */
export const todos = computed<TaskView[]>(() => [...taskViews.value.values()].filter(onForYouList).sort((a, b) =>
  Number(a.status === 'waiting') - Number(b.status === 'waiting') || Number(a.at === undefined) - Number(b.at === undefined)
  || (a.at ?? 0) - (b.at ?? 0) || b.priority - a.priority || a.createdAt - b.createdAt));

/** What finished (done or dropped) in the window, every level; empty while no page asked for a window. */
export const finishedTasks = computed<TaskView[]>(() => {
  const since = finishedFrom.value;
  return since ? [...taskViews.value.values()].filter((task) => isFinishedTask(task) && finishedAt(task) >= since) : [];
});

/** The rows a phone keeps in its copy (pwa/device-copy.ts): all open work and to-dos, and the newest `others` besides. */
export function heldTasks(others: number): TaskView[] {
  const all = [...rows.peek().values()];
  const rest = all.filter((task) => !isOpenTask(task) && !isDraft(task)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, others);
  return [...all.filter(isOpenTask), ...rest];
}

/** Any change of the map (the device copy marks itself changed). */
export const taskRows = computed(() => rows.value);
