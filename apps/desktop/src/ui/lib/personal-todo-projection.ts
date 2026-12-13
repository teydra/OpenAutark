// Standalone personal list. A fresh session.info and its todos.list must both finish on the
// same authenticated channel. The server already selects and projects the caller's own rows.
// Owns: the current load and its rows. Never: reads the global task map, session or offline copy.

import { isPersonId } from '../../shared/model/people.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { isLater, onForYouList } from '../../shared/model/todo-later.ts';
import type { PersonalTodoHandle } from '../hosted/personal-todo-session.ts';
import { TODO_LIMIT } from './load.ts';

interface Load {
  handle: PersonalTodoHandle;
  rows: readonly TaskView[];
  canFinish: boolean;
  pending: Set<string>;
  unsubscribe?: () => void;
}

const EMPTY: readonly TaskView[] = Object.freeze([]);

// Only a standalone, plain to-do can be ticked here. Never infer an answer to a widget.
function actionable(task: TaskView, now: number): boolean {
  return task?.kind === 'todo' && task.status === 'open' && onForYouList(task)
    && typeof task.id === 'string' && !!task.id.trim() && typeof task.title === 'string' && !!task.title.trim()
    && !task.parentId && !task.steps?.length && !task.ledger?.item && !task.ledger?.checklist?.length
    && !task.ledger?.plan?.length && !task.widget && !task.waitingOn && !isLater(task, now);
}

type Finish = (handle: PersonalTodoHandle, id: string) => Promise<TaskView>;

export function createPersonalTodoProjection(onChange: () => void, complete?: Finish) {
  let active: Load | null = null;
  const current = (run: Load): boolean => run === active && run.handle.isCurrent();

  function replace(next: Load | null): void {
    const previous = active;
    active = next;
    previous?.unsubscribe?.();
    onChange();
  }

  function rows(): readonly TaskView[] {
    const run = active;
    return run && current(run) ? run.rows : EMPTY;
  }

  function clear(): void { replace(null); }

  async function load(handle: PersonalTodoHandle | null): Promise<void> {
    // A queued load from an ended session must leave its replacement alone.
    if (handle && !handle.isCurrent()) return;
    const run: Load | null = handle && { handle, rows: EMPTY, canFinish: false, pending: new Set() };
    replace(run);
    if (!run || !current(run)) return;

    const unsubscribe = run.handle.subscribeRevoked(() => { if (active === run) clear(); });
    if (!current(run)) { unsubscribe(); return; }
    run.unsubscribe = unsubscribe;

    const info = await run.handle.call('session.info').catch(() => null);
    if (!current(run) || info?.kind !== 'person' || !isPersonId(info.person?.id)
      || !Array.isArray(info.allowedMethods) || !info.allowedMethods.includes('todos.list')) return;

    const result = await run.handle.call('todos.list', { limit: TODO_LIMIT }).catch(() => null);
    if (!current(run) || !Array.isArray(result)) return;
    const now = Date.now();
    const seen = new Set<string>();
    run.rows = Object.freeze(result.filter((task) => {
      if (!actionable(task, now) || seen.has(task.id)) return false;
      seen.add(task.id);
      Object.freeze(task);
      return true;
    }));
    run.canFinish = !!complete && info.allowedMethods.includes('tasks.finish');
    onChange();
  }

  function canFinish(): boolean {
    return !!active?.canFinish && current(active);
  }

  async function finish(row: TaskView): Promise<void> {
    const run = active;
    if (!complete || !run?.canFinish || !current(run) || !run.rows.includes(row) || run.pending.has(row.id)) return;
    const { id } = row;
    run.pending.add(id);
    const result = await complete(run.handle, id).catch(() => null);
    if (!current(run)) return;
    run.pending.delete(id);
    if (result?.id !== id || result.status !== 'done') throw new Error('Could not mark done.');
    run.rows = Object.freeze(run.rows.filter((task) => task !== row));
    onChange();
  }

  return { rows, clear, load, canFinish, finish };
}
