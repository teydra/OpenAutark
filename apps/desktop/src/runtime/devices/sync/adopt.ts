// A2A Felix #433 (05.12.2026, requirement 1 – unclear lineage), split out of tables.ts: a synced task that came before its
// parent is stored top-level with its parent noted in this PC's kv (a2a/marks.ts `lineage:`); when the parent arrives, the
// sync's tasks write calls adoptWaiting here.
// Owns: putting the waiting tasks under their parent through the write boundary. Never: decides who may own a task (a2a/identity.ts).

import type { RuntimeServices } from '../../contracts.ts';
import { TaskRepo } from '../../tasks/repo.ts';
import { settleRequestOwner } from '../../a2a/identity.ts';
import { clearPendingParent, partMarkOf, waitingFor } from '../../a2a/marks.ts';

/**
 * The parent `parentId` is here now – every task that waited for it (kv `lineage:`) is put under it, and it and everything
 * below it go through the write boundary (tasks/repo.ts save → settleRequestOwner), so a task that turns out to be part of a
 * foreign agent's request gets the owner the rule allows before anyone reads it as clear. Its rev stays (the row now matches
 * the version it came with); a row the rule changed is announced after the write, so the sync sends that change. Returns the
 * adopted ids.
 */
export function adoptWaiting(s: RuntimeServices, parentId: string): string[] {
  const waiting = waitingFor(s.db, parentId);
  if (!waiting.length) return [];
  const repo = new TaskRepo(s.db, s);
  const changed: string[] = [];
  const adopted: string[] = [];
  for (const id of waiting) {
    const child = repo.get(id);
    clearPendingParent(s.db, id);
    if (!child || child.parentId) continue; // gone, or a later version placed it already
    repo.save({ ...child, parentId }, child.rev);
    adopted.push(id);
    const after = repo.get(id);
    if (after && (after.assigneeKind !== child.assigneeKind || after.assigneeId !== child.assigneeId || partMarkOf(after) !== partMarkOf(child))) changed.push(id); // #456/#460: the part mark it got too
    const below = s.db.all<{ id: string }>(`WITH RECURSIVE down(id) AS (SELECT id FROM tasks WHERE parent_id = ? UNION SELECT t.id FROM tasks t JOIN down ON t.parent_id = down.id) SELECT id FROM down`, [id]);
    for (const { id: part } of below) {
      const was = repo.get(part);
      if (!was) continue;
      const next = { ...was, ledger: { ...was.ledger } };
      if (settleRequestOwner(s, was, next)) { repo.save(next, was.rev); changed.push(part); }
    }
  }
  if (changed.length) queueMicrotask(() => { try { for (const id of changed) { const view = s.tasks.get(id); if (view) s.bus.emit('task.upserted', view); } } catch { /* the store closed meanwhile (shutdown): the next start sends the rows as they stand */ } });
  if (adopted.length) reawake(s, adopted);
  return adopted;
}

/**
 * Felix #435 (requirement 2): wakes the dispatcher held back while a task's lineage was unclear (agents/dispatcher.ts hands
 * them back unrun, with no due time) are due again the moment the lineage is settled – on the task, the tasks below it and
 * their rooms. The dispatcher then decides on the settled lineage: an ordinary task wakes its owner (one turn – the held
 * wakes are the same rows, merged by their key, so nothing is queued twice), a part of a foreign agent's request is done
 * unrun. The queue is only asked to announce them; nothing here wakes anyone itself.
 */
export function reawake(s: RuntimeServices, taskIds: readonly string[]): void {
  if (!taskIds.length || !s.wakes) return;
  try {
    const marks = taskIds.map(() => '?').join(',');
    const now = s.clock.now();
    const rows = s.db.all<{ id: string }>(`WITH RECURSIVE down(id) AS (SELECT id FROM tasks WHERE id IN (${marks}) UNION SELECT t.id FROM tasks t JOIN down ON t.parent_id = down.id)
      SELECT w.id FROM wakes w WHERE w.claimed_at IS NULL AND w.due_at <= ? AND (w.task_id IN (SELECT id FROM down) OR w.conversation_id IN (SELECT id FROM down)) ORDER BY w.id`, [...taskIds, now]);
    if (rows.length) s.wakes.release(rows.map((row) => row.id), now, true);
  } catch (error) {
    s.log?.warn('wakes of a settled task not announced', { error: String((error as Error)?.message ?? error) });
  }
}
