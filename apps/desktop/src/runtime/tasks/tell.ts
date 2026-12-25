// Telling someone of their work: an agent by a wake, the person by a notification, a colleague by a push (tell), and a
// colleague's unread request taken back when the wait on them ends (withdrawWait). tasks/give.ts re-exports both.
// A notice names the task it is about: one a plugin made rings a person only so often (chat/plugin-account.ts PLUGIN_RINGS), and
// the last one says that the next come without a notice. What a person took in hand (ledger.theirs) is theirs and always rings.
// Owns: those two and that limit's one place (ringsStill). Never: changes a task.

import { HUMAN_ID } from '../../shared/ids.ts';
import { isPluginAuthor, pluginKey } from '../../shared/model/external-contacts.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { Task } from '../../shared/model/tasks.ts';
import type { WakeReason } from '../../shared/model/runs.ts';
import type { NotificationInput, RuntimeServices } from '../contracts.ts';
import { pluginAccount } from '../chat/plugin-account.ts';

export type TellWake = { reason: WakeReason; note?: string; taskId?: string; conversationId?: string; key?: string };
type Tellers = Pick<RuntimeServices, 'wakes' | 'bus'> & Partial<Pick<RuntimeServices, 'org' | 'notifications'>>;
type Counting = Pick<RuntimeServices, 'db' | 'clock'>;

/** What a plugin's last notice for now says at its end. */
const LAST_RING = 'More to-dos of this plugin come without a notice for now; they stand in Tasks.';

/** Whether a notice about `task` rings now, and counts it: what its text says at the end ('' as a rule); undefined: no notice. */
export function ringsStill(s: Counting, task: Task): string | undefined {
  if (!isPluginAuthor(task.createdBy) || task.ledger.theirs !== undefined) return '';
  const answer = pluginAccount(s).ring(pluginKey(task.createdBy), s.clock.now());
  return answer === 'quiet' ? undefined : answer === 'last' ? LAST_RING : '';
}

/** A wait on a colleague that ended or says something else now takes its unread request back (lifecycle.ts changed sends it). */
export function withdrawWait(s: Pick<RuntimeServices, 'wakes'>, before: Task, after?: Task): void {
  const wait = before.waitingOn, next = after?.waitingOn;
  if (wait?.on === 'who' && wait.who && (next?.who !== wait.who || next.why !== wait.why)) s.wakes.cancelKey?.(wait.who, `waits:${before.id}`);
}

/**
 * Tells `who`: an agent by a wake (under the task's one key, task:<id>, unless another is given), the person by a
 * notification (desktop and phone), a colleague by a push to their devices (pwa/person-push.ts). A notice names its task;
 * 'counted': its to-dos went through ringsStill one by one (tasks/due.ts).
 */
export function tell(s: Tellers, who: string, message: TellWake): void;
export function tell(s: Tellers & Counting, who: string, message: NotificationInput, about: Task | 'counted'): void;
export function tell(s: Tellers & Partial<Counting>, who: string, message: TellWake | NotificationInput, about?: Task | 'counted'): void {
  if ('reason' in message) {
    const agent = s.org?.get(who);
    if (s.org && (!agent || agent.archivedAt !== undefined)) return;
    s.wakes.wake({
      agentId: who, reason: message.reason, note: message.note, coalesceKey: message.key ?? (message.taskId ? `task:${message.taskId}` : undefined),
      ...(message.conversationId ? { conversationId: message.conversationId } : {}), ...(message.taskId ? { taskId: message.taskId } : {}),
    });
    return;
  }
  const last = about === undefined || about === 'counted' ? '' : ringsStill(s as Counting, about);
  if (last === undefined) return;
  const notice = last ? { ...message, body: [message.body, last].filter(Boolean).join(' · ') } : message;
  if (who === HUMAN_ID) s.notifications?.notify(notice);
  else if (isPersonId(who)) s.bus.emit('person.notice', { personId: who, ...notice });
}
