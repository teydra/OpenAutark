// The person's "Stop all" (agents/work-stop.ts) also ends what an agent left running: its background commands and cloud jobs. The
// agent has to hear that, or it waits for an end that never comes. The notice is a wake like any other, read after the Resume.
// But the turn that ran at the stop pauses its task as it ends, and a pause takes that task's wakes away: paused work must not
// start by itself. So each notice about a task also stands in a row of its own (kv), and one its agent had not read by then
// waits there until the task goes on. It is not a held wake (wakes/queue.ts HELD_AT): those say that Autark kept stopping, have a
// line with a tap in the chat, and one of a paused task is taken out again (agents/held-turns.ts).
// Owns: those rows, and when a notice is told. Never: stops anything, or wakes paused work.

import { isFinished, isPaused, type Task } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'stop.notice';
/** `kept`: the task was paused before its agent read it; no wake stands for it. */
type Row = { id: string; agentId: string; taskId: string; note: string; kept?: true };
type NoticeDeps = Pick<RuntimeServices, 'wakes' | 'clock'> & Partial<Pick<RuntimeServices, 'db' | 'tasks'>>;

/** One wake per notice, so that many of them never push one out of a full note. */
const keyOf = (id: string): string => `stopped:${id}`;
const rowsOf = (kv: KvRepo, taskId: string): Row[] => kv.list<Row>(NS, `${taskId} `).map((row) => row.value);

/** Tells whoever started the command or job `id` that the person stopped it. Told twice it is read once. */
export function tellStopped(s: NoticeDeps, of: { id: string; agentId: string; taskId?: string; conversationId?: string }, note: string): void {
  const { id, agentId, taskId } = of;
  const task = taskId ? s.tasks?.get(taskId) : undefined;
  if (task?.status === 'dropped') return; // nobody goes on with it
  const kept = task !== undefined && isPaused(task);
  if (taskId && s.db) new KvRepo(s.db).set(NS, `${taskId} ${id}`, { id, agentId, taskId, note, ...(kept ? { kept } : {}) } satisfies Row, s.clock.now());
  if (!kept) wake(s, of, note);
}

function wake(s: NoticeDeps, of: { id: string; agentId: string; taskId?: string; conversationId?: string }, note: string): void {
  const where = of.taskId ? { taskId: of.taskId } : of.conversationId ? { conversationId: of.conversationId } : {};
  s.wakes.wake({ agentId: of.agentId, reason: 'schedule', ...where, coalesceKey: keyOf(of.id), note });
}

/** Right before a pause takes the wakes of this task away: what its agent has not read yet is kept. */
export function keepNotices(s: NoticeDeps, taskId: string): void {
  if (!s.db) return;
  const kv = new KvRepo(s.db);
  for (const row of rowsOf(kv, taskId)) {
    if (row.kept) continue;
    if (s.wakes.hasKey?.(row.agentId, keyOf(row.id))) kv.set(NS, `${taskId} ${row.id}`, { ...row, kept: true } satisfies Row, s.clock.now());
    else kv.delete(NS, `${taskId} ${row.id}`); // a turn had it
  }
}

/** The task changed: once it goes on its agent reads what was kept, and what is read or has no reader any more goes. */
export function settleNotices(s: NoticeDeps, task: Pick<Task, 'id' | 'status' | 'waitingOn'>): void {
  if (!s.db || isPaused(task)) return;
  const kv = new KvRepo(s.db);
  for (const row of rowsOf(kv, task.id)) {
    if (row.kept && !isFinished(task.status)) {
      const { kept: _kept, ...told } = row;
      wake(s, row, row.note);
      kv.set(NS, `${task.id} ${row.id}`, told satisfies Row, s.clock.now());
    } else if (isFinished(task.status) || !s.wakes.hasKey?.(row.agentId, keyOf(row.id))) kv.delete(NS, `${task.id} ${row.id}`);
  }
}
