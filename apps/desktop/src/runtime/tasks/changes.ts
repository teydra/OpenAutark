// The change log of a task. Every write of update(), finish() or give() that changes one of the fields a reader sees –
// status, the wait, the result, its time and length, its title, priority, owner, its quest – leaves one entry in the
// task's ledger (`ledger.changes`: who, when, the values before and after). At most 10 entries, 24 hours each – plus, while
// a to-do stands dropped by its quest's close, the entry of that close, which holds its wait. It is how
// an agent learns that someone else ended or moved its task (taken.ts) and how a reopened quest gets its to-dos back
// (quests.ts). Notes, plan and facts are working text and are not logged.
// A person's change to a task a plugin made leaves a mark besides, which stays (`ledger.theirs`, 25.12.2026).
// Owns: which fields count, the entry and that mark. Never: sends a message or wakes anyone.

import { SYSTEM_ID } from '../../shared/ids.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { isHumanActor } from '../../shared/model/people.ts';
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

/**
 * A person's hand on a task a plugin made makes it theirs for good: from now on the plugin changes, gives, fills and ends it
 * no more (rpc/plugin-writes.ts). Every write a person makes on a task comes past here – over recordChange, or itself where
 * nothing is logged (a pause, its end, a round done). With `before`: only when something about the task changed – its place in
 * their list (`sort`) is not about the task.
 */
export function takeInHand(draft: Task, by: string, now: number, before?: Task): void {
  if (draft.ledger.theirs !== undefined || !isPluginAuthor(draft.createdBy) || !isHumanActor(by)) return;
  if (before && !(Object.keys({ ...before, ...draft }) as Array<keyof Task>).some((key) => key !== 'sort' && !same(before[key], draft[key]))) return;
  draft.ledger = { ...draft.ledger, theirs: now };
}

/** The sync replaces a row whole (devices/sync/tables.ts): a copy that knows nothing of the person's hand here does not take it away. True when `incoming` was changed: it goes back. */
export function keepTheirs(incoming: Task, here: Task): boolean {
  if (here.ledger.theirs === undefined || incoming.ledger.theirs !== undefined) return false;
  incoming.ledger = { ...incoming.ledger, theirs: here.ledger.theirs };
  return true;
}

/** The entries of `task` still within their 24 hours. */
export function liveChanges(task: Pick<Task, 'ledger'>, now: number): TaskChange[] {
  return (task.ledger.changes ?? []).filter((entry) => now - entry.at < CHANGE_WINDOW_MS);
}

/** Writes the entry for what `draft` changed against `before` (inside the write's own mutate); none when no logged field changed. */
export function recordChange(draft: Task, before: Task, by: string, kind: TaskChange['kind'], now: number): void {
  takeInHand(draft, by, now, before);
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
