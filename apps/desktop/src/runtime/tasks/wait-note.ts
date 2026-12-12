// A waiting task's next look has one home (12.12.2026, Rebuild C step 1): its wait – `waitingOn.until`, with the owner's
// words in `waitingOn.note`. An agent's note once on its own waiting task IS that look, not a second wake in `schedules`:
// tasks.remind writes it there, a note set before the task started to wait moves in, and a wait that ends or changes owner
// before its time hands it back as a note. Repeats, watches and notes on open tasks or others' tasks stay schedules.
// Owns: the moves between a schedule and a wait. Never: touches a paused wait or a delayed start.

import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { isFinished, isPaused, type Schedule, type Task } from '../../shared/model/tasks.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { dayZone } from '../day/clock.ts';
import { isOneOff } from '../schedules/spec.ts';

type Deps = Pick<RuntimeServices, 'clock'> & Partial<Pick<RuntimeServices, 'scheduler' | 'settings' | 'log'>>;
/** A look still ahead: when, and the owner's words. */
export interface Look { at: number; note: string }

/** The longest words a wait keeps (tasks.remind takes this much). */
const NOTE_MAX = 4000;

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

/** A note once: what a wait can hold – never a repeat or a watch. */
export function isNoteOnce(schedule: Schedule): boolean {
  return schedule.kind === 'reminder' && schedule.active && schedule.nextAt !== undefined && isOneOff(schedule.spec) && !schedule.spec.watch;
}

/** The owner's notes once about a task that waits move into its wait: the earliest time, all words. Returns their ids. */
function moveIn(s: Deps, draft: Task): string[] {
  if (!holdsLook(draft) || !s.scheduler) return [];
  const notes = s.scheduler.list({ taskId: draft.id, ownerId: draft.assigneeId }).filter(isNoteOnce);
  if (!notes.length) return [];
  const { followedUp, ...wait } = draft.waitingOn!;
  const ahead = followedUp ? undefined : wait.until;
  const words = [...(!followedUp && wait.note ? [wait.note] : []), ...notes.map((note) => note.payload.note ?? note.title)];
  const at = Math.min(...notes.map((note) => note.nextAt!), ...(ahead !== undefined ? [ahead] : []));
  draft.waitingOn = { ...wait, until: at, note: [...new Set(words)].join(' · ').slice(0, NOTE_MAX) };
  return notes.map((note) => note.id);
}

/**
 * Keeps a look in its one home across a change of `before` into `draft` (tasks/service.ts mutate) and returns what is left
 * to do once the draft is saved. A wait that replaces another keeps the look; `note: ''` on the draft drops it.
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
  else if (held && holdsLook(draft) && draft.assigneeId === before.assigneeId) {
    draft.waitingOn = { ...draft.waitingOn!, note: draft.waitingOn!.note ?? held.note, until: draft.waitingOn!.until ?? held.at };
  } else if (held) {
    back = held;
    dropNote();
  }
  const moved = moveIn(s, draft);
  return () => {
    for (const id of moved) s.scheduler?.remove(id);
    if (!back || isFinished(draft.status) || back.at <= s.clock.now()) return; // over, or its time came
    try {
      s.scheduler?.create({
        ownerId: before.assigneeId!, taskId: before.id, kind: 'reminder', title: excerpt(back.note, 60),
        spec: { at: back.at, tz: dayZone(s) }, payload: { note: back.note },
      });
    } catch (error) { s.log?.warn('a waiting task\'s note could not be kept', { taskId: before.id, error: String(error) }); }
  };
}
