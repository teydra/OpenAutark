// A waiting task's own next look (12.12.2026, Rebuild C step 1): a wait with no follow-up time of its own can hold its owner's
// first note once as that follow-up – `waitingOn.until`, with the owner's words in `waitingOn.note` – so there is one wake, not
// two. The wait holds ONE look, and never one that displaces something: a wait that already has a time of its own (explicit or
// default), a second note, a repeat, a watch and every note saved earlier (a note on an open task, a row from before) stay in
// `schedules` with their own id, time, words and delivery – nothing is merged or moved by a migration or a restart. A held look
// goes back to `schedules` (same time and words) when its wait ends or changes owner, or when the wait is given a time of its own.
// nextWake (watch.ts) is the one reader of both homes.
// Owns: the moves between a schedule and a wait. Never: merges notes, overwrites a wait's own time, touches a paused wait or a delayed start.

import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { isFinished, isPaused, type Task } from '../../shared/model/tasks.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { dayZone } from '../day/clock.ts';

type Deps = Pick<RuntimeServices, 'clock'> & Partial<Pick<RuntimeServices, 'scheduler' | 'settings'>>;
/** A look still ahead: when, and the owner's words. */
export interface Look { at: number; note: string }

/** SQL: the task row `alias` holds a look still ahead. */
export const lookSql = (alias: string): string => `(${alias}.status = 'waiting' AND ${alias}.assignee_kind = 'agent'
  AND json_extract(${alias}.waiting_on, '$.note') IS NOT NULL AND json_extract(${alias}.waiting_on, '$.followedUp') IS NULL)`;

/** Every look still ahead, soonest first – each with its task and that task's owner. */
export function waitingLooks(db: Db): Array<Look & { id: string; ownerId: string }> {
  return db.all<{ id: string; ownerId: string; at: number; note: string }>(
    `SELECT id, assignee_id AS ownerId, json_extract(waiting_on, '$.until') AS at, json_extract(waiting_on, '$.note') AS note
       FROM tasks t WHERE ${lookSql('t')} AND json_extract(waiting_on, '$.until') IS NOT NULL ORDER BY at`);
}

export function pendingLook(task: Pick<Task, 'status' | 'waitingOn'>): Look | undefined {
  const wait = task.status === 'waiting' ? task.waitingOn : undefined;
  return wait?.note && !wait.followedUp && wait.until !== undefined ? { at: wait.until, note: wait.note } : undefined;
}

/** Whether the task's wait can hold its owner's look: an agent's own waiting task, neither paused nor a delayed start. */
export function holdsLook(task: Pick<Task, 'status' | 'assigneeKind' | 'assigneeId' | 'waitingOn'>): boolean {
  return task.status === 'waiting' && task.assigneeKind === 'agent' && Boolean(task.assigneeId) && Boolean(task.waitingOn) && !isPaused(task) && !task.waitingOn!.opens;
}

/** Whether the wait can take a new look: it holds none, and has no time of its own that the look would displace (a delivered one is over). */
export function canHold(task: Pick<Task, 'status' | 'assigneeKind' | 'assigneeId' | 'waitingOn'>): boolean {
  return holdsLook(task) && !pendingLook(task) && (task.waitingOn!.until === undefined || task.waitingOn!.followedUp === true);
}

/**
 * Keeps a look in its one home across a change of `before` into `draft` (tasks/service.ts mutate) and returns what is left
 * to do once the draft is saved (inside the save's transaction). A wait that replaces another keeps the look; `note: ''` on the draft drops it.
 */
export function settleLook(s: Deps, before: Task, draft: Task): () => void {
  const held = pendingLook(before);
  let back: Look | undefined;
  const dropNote = () => {
    if (!draft.waitingOn) return;
    const { note: _note, ...wait } = draft.waitingOn;
    draft.waitingOn = wait;
  };
  if (draft.waitingOn?.note === '') dropNote();
  else if (held && holdsLook(draft) && draft.assigneeId === before.assigneeId && (draft.waitingOn!.until === undefined || draft.waitingOn!.until === held.at)) {
    draft.waitingOn = { ...draft.waitingOn!, note: draft.waitingOn!.note ?? held.note, until: held.at };
  } else if (held) { // the wait ended, changed owner or got a time of its own: the look is a note again
    back = held;
    dropNote();
  }
  return () => {
    if (!back || isFinished(draft.status) || back.at <= s.clock.now()) return; // over, or its time came
    s.scheduler?.create({
      ownerId: before.assigneeId!, taskId: before.id, kind: 'reminder', title: excerpt(back.note, 60),
      spec: { at: back.at, tz: dayZone(s) }, payload: { note: back.note },
    });
  };
}
