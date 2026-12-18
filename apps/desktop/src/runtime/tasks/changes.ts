// The change log of a task. Every write of update(), finish() or give() that changes one of the fields a reader sees –
// status, the wait, the result, its time and length, its title, priority, owner, its quest – leaves one entry in the
// task's ledger (`ledger.changes`: who, when, the values before and after). At most 10 entries, 24 hours each – plus, while
// a to-do stands dropped by its quest's close, the entry of that close, which holds its wait. It is how
// an agent learns that someone else ended or moved its task (taken.ts) and how a reopened quest gets its to-dos back
// (quests.ts). Notes, plan and facts are working text and are not logged.
// Owns: which fields count and the entry. Never: sends a message or wakes anyone.

import { SYSTEM_ID } from '../../shared/ids.ts';
import type { Task, TaskChange } from '../../shared/model/tasks.ts';

/** The fields a change entry carries. */
const LOGGED_FIELDS = [
  'title', 'status', 'waitingOn', 'result', 'completedAt', 'at', 'minutes', 'priority', 'doneWhen', 'assigneeKind', 'assigneeId', 'parentId', 'kind',
] as const satisfies ReadonlyArray<keyof Task>;

/** How long an entry is kept, and how many a task keeps. */
const CHANGE_WINDOW_MS = 24 * 60 * 60 * 1000;
const KEEP_CHANGES = 10;
/** How many facts a task keeps. */
const KEEP_FACTS = 20;

/** How a to-do that ended with its quest's close begins its result. */
export const CLOSED = 'Quest closed: ';

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Adds `facts` to what the task keeps, the newest last. */
export function addFacts(draft: Task, facts: readonly string[]): void {
  if (facts.length) draft.ledger = { ...draft.ledger, facts: [...(draft.ledger.facts ?? []), ...facts].slice(-KEEP_FACTS) };
}

/** The entries of `task` still within their 24 hours. */
export function liveChanges(task: Pick<Task, 'ledger'>, now: number): TaskChange[] {
  return (task.ledger.changes ?? []).filter((entry) => now - entry.at < CHANGE_WINDOW_MS);
}

/** Writes the entry for what `draft` changed against `before` (inside the write's own mutate); none when no logged field changed. */
export function recordChange(draft: Task, before: Task, by: string, kind: TaskChange['kind'], now: number): void {
  const was: Record<string, unknown> = {};
  const is: Record<string, unknown> = {};
  for (const key of LOGGED_FIELDS) {
    if (same(before[key], draft[key])) continue;
    was[key] = before[key] ?? null;
    is[key] = draft[key] ?? null;
  }
  if (!Object.keys(was).length) return;
  const entry: TaskChange = { id: `chg_${now.toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, '0')}`, at: now, by, kind, before: was, after: is };
  const recent = [...liveChanges(draft, now), entry].slice(-KEEP_CHANGES);
  const close = kind !== 'finish' && draft.status === 'dropped' && draft.result?.summary.startsWith(CLOSED)
    ? draft.ledger.changes?.findLast((old) => old.kind === 'finish' && old.by === SYSTEM_ID) : undefined;
  draft.ledger = { ...draft.ledger, changes: close && !recent.includes(close) ? [close, ...recent] : recent };
}
