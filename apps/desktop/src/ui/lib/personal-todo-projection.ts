// Standalone personal list. A fresh session.info and its todos.list must both finish on the
// same authenticated channel. The server already selects and projects the caller's own rows.
// Owns: the current load and its rows. Never: reads the global task map, session or offline copy.

import { isPersonId } from '../../shared/model/people.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import type { PersonalTodoHandle } from '../hosted/personal-todo-session.ts';
import { TODO_LIMIT } from './load.ts';

interface Load {
  handle: PersonalTodoHandle;
  rows: readonly TaskView[];
  unsubscribe?: () => void;
}

const EMPTY: readonly TaskView[] = Object.freeze([]);

export function createPersonalTodoProjection(onChange: () => void) {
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
    const run: Load | null = handle && { handle, rows: EMPTY };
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
    run.rows = result;
    onChange();
  }

  return { rows, clear, load };
}
