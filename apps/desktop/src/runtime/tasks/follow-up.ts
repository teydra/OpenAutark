// A deadline on a wait is a one-shot follow-up, not an appointment or an automatic reopening. The one exception is a delayed
// start (`opens`): nothing is awaited but the time itself, so the task opens then. A waiting task's look-again time is
// waitingOn.until, with its owner's own words in waitingOn.note (tasks/wait-note.ts): one wake, not two.
// Owns: the default deadline and the persisted one-shot delivery of dated waits. Never: ends a wait on something outside.
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { addDays, wallOf, wallTime } from '../../shared/text/when.ts';
import { dayZone } from '../day/clock.ts';
import { recoverDepends } from './depends.ts';
import { tell } from './give.ts';
import { holdsLook, isNoteOnce } from './wait-note.ts';
import type { TaskServiceImpl } from './service.ts';
import { ownerOf } from '../../shared/model/tasks.ts';
import { describeTask, taskRefs } from '../wakes/fresh.ts';

export function nextFollowUp(now: number, zone: string): number {
  return wallTime(addDays(wallOf(now, zone).date, 1), 9 * 60, zone);
}

/** A delayed start whose time came: the task is open and its agent is woken to do it – both in one transaction. Not
 *  t.update(status open): its wake words would read as news; these tell the owner the start has come and it does it now. */
function start(t: TaskServiceImpl, task: Task, owner: string): void {
  const { s } = t;
  const opened = s.db.tx(() => {
    const next = t.mutate(task.id, (draft) => { draft.status = 'open'; delete draft.waitingOn; draft.ledger = { ...draft.ledger, movedAt: s.clock.now() }; });
    tell(s, owner, { reason: 'task', taskId: task.id, note: `"${excerpt(task.title, 80)}" (${task.id}) is open now: the wait before its start is over, and I do it now.` });
    return next;
  });
  t.emit(opened);
  t.line(opened, { type: 'note', text: `Open: ${excerpt(task.title, 60)}`, details: { taskId: task.id, status: 'open' } }, SYSTEM_ID);
}

/** Recover old waits, enqueue each owner's due work, and return the next instant to check. */
export function followUpPass(t: TaskServiceImpl, here: (task: Task) => boolean, repair = false): number | undefined {
  const { s } = t;
  const now = s.clock.now();
  const rows = s.db.all<{ id: string }>("SELECT id FROM tasks WHERE status = 'waiting' AND waiting_on IS NOT NULL");
  const groups = new Map<string, Task[]>();
  let next: number | undefined;
  for (const { id } of rows) {
    let task = t.repo.get(id);
    if (!task?.waitingOn || !here(task)) continue;
    try {
      if (repair) recoverDepends(t, task);
      task = t.repo.get(id);
      // a note once set before the task waited – or before one home – moves into the wait (tasks/wait-note.ts, via mutate)
      if (repair && task && holdsLook(task) && s.scheduler?.list({ taskId: id, ownerId: task.assigneeId }).some(isNoteOnce)) {
        t.emit(t.mutate(id, () => {}));
        task = t.repo.get(id);
      }
      const wait = task?.waitingOn;
      if (!task || task.status !== 'waiting' || !wait || wait.followedUp) continue;
      let at = wait.until;
      if (at === undefined && wait.on === 'outside') {
        const until = nextFollowUp(now, dayZone(s));
        t.emit(t.mutate(id, (draft) => { draft.waitingOn = { ...wait, until }; }));
        at = until;
      }
      if (at === undefined) continue;
      if (at > now) { next = Math.min(next ?? at, at); continue; }
      const owner = ownerOf(task);
      if (!owner) continue;
      if (task.assigneeKind === 'agent' && s.org?.get(owner)?.archivedAt !== undefined) continue;
      if (wait.opens && task.assigneeKind === 'agent') { start(t, task, owner); continue; }
      const group = groups.get(owner) ?? [];
      group.push(task);
      groups.set(owner, group);
    } catch (error) {
      s.log?.warn('could not check a task wait', { taskId: id, error: String(error) });
    }
  }
  for (const [owner, tasks] of groups) {
    try {
      const [first] = tasks;
      const single = tasks.length === 1;
      const words = 'Follow up on ' + tasks.map(describeTask).join('; '); // the person's card: its words now
      const ref = (task: Task) => ({ id: task.id, status: 'followup' as const });
      const own = tasks.flatMap((task) => (task.waitingOn?.note ? [`\n\nMy note on ${taskRefs([ref(task)])}: ${task.waitingOn.note.replace(/\n{2,}/g, '\n')}`] : [])); // one paragraph each (renderRefs)
      const note = `Follow up on ${taskRefs(tasks.map(ref))}${own.join('')}`; // an agent's wake: read again at delivery (wakes/fresh.ts)
      // Record the delivery and the durable wake in the same SQLite transaction; a restart cannot enqueue it again.
      const marked = s.db.tx(() => {
        const changes = tasks.map((task) => t.mutate(task.id, (draft) => { draft.waitingOn = { ...draft.waitingOn!, followedUp: true }; }));
        if (first.assigneeKind === 'agent') tell(s, owner, { reason: 'schedule', key: `wait-follow-up:${now}`, ...(single ? { taskId: first.id } : {}), note });
        return changes;
      });
      for (const task of marked) t.emit(task);
      if (first.assigneeKind === 'human') tell(s, owner, { kind: 'todo', title: 'Task follow-up', body: excerpt(words, 240), ...(single ? { taskId: first.id } : {}) });
    } catch (error) {
      s.log?.warn('could not deliver a task follow-up', { owner, error: String(error) });
      next = Math.min(next ?? now + 60_000, now + 60_000);
    }
  }
  return next;
}
