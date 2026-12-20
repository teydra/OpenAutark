// Telling someone of their work: an agent by a wake, the person by a notification, a colleague by a push (tell), and a
// colleague's unread request taken back when the wait on them ends (withdrawWait). tasks/give.ts re-exports both.
// Owns: those two. Never: changes a task.

import { HUMAN_ID } from '../../shared/ids.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { Task } from '../../shared/model/tasks.ts';
import type { WakeReason } from '../../shared/model/runs.ts';
import type { NotificationInput, RuntimeServices } from '../contracts.ts';

export type Tell = { reason: WakeReason; note?: string; taskId?: string; conversationId?: string; key?: string } | NotificationInput;

/** A wait on a colleague that ended or says something else now takes its unread request back (lifecycle.ts changed sends it). */
export function withdrawWait(s: Pick<RuntimeServices, 'wakes'>, before: Task, after?: Task): void {
  const wait = before.waitingOn, next = after?.waitingOn;
  if (wait?.on === 'who' && wait.who && (next?.who !== wait.who || next.why !== wait.why)) s.wakes.cancelKey?.(wait.who, `waits:${before.id}`);
}

/**
 * Tells `who`: an agent by a wake (under the task's one key, task:<id>, unless another is given), the person by a
 * notification (desktop and phone), a colleague by a push to their devices (pwa/person-push.ts).
 */
export function tell(s: Pick<RuntimeServices, 'wakes' | 'bus'> & Partial<Pick<RuntimeServices, 'org' | 'notifications'>>, who: string, message: Tell): void {
  if ('reason' in message) {
    const agent = s.org?.get(who);
    if (s.org && (!agent || agent.archivedAt !== undefined)) return;
    s.wakes.wake({
      agentId: who, reason: message.reason, note: message.note, coalesceKey: message.key ?? (message.taskId ? `task:${message.taskId}` : undefined),
      ...(message.conversationId ? { conversationId: message.conversationId } : {}), ...(message.taskId ? { taskId: message.taskId } : {}),
    });
    return;
  }
  if (who === HUMAN_ID) s.notifications?.notify(message);
  else if (isPersonId(who)) s.bus.emit('person.notice', { personId: who, ...message });
}
