// Telling someone of their work: an agent by a wake, the person by a notification, a colleague by a push (tell), and a
// colleague's unread request taken back when the wait on them ends (withdrawWait). tellBy: a person's word that also ends
// a Stop. tasks/give.ts re-exports them.
// A notice names the task it is about: one a plugin made rings a person only so often (chat/plugin-account.ts PLUGIN_RINGS), and
// the last one says that the next come without a notice. What a person took in hand (ledger.theirs) is theirs and always rings,
// and so does what somebody else does with such a task: an agent that hands it on, an owner that is gone.
// Owns: those three and that limit's one place (ringsStill). Never: changes a task.

import { HUMAN_ID } from '../../shared/ids.ts';
import { isPluginAuthor, pluginLimitKey } from '../../shared/model/external-contacts.ts';
import { isHumanActor, isPersonId } from '../../shared/model/people.ts';
import type { Task } from '../../shared/model/tasks.ts';
import type { WakeReason } from '../../shared/model/runs.ts';
import type { NotificationInput, RuntimeServices } from '../contracts.ts';
import { goOn } from '../agents/team-rest.ts';
import { pluginAccount } from '../chat/plugin-account.ts';

export type TellWake = { reason: WakeReason; note?: string; taskId?: string; conversationId?: string; key?: string };
type Tellers = Pick<RuntimeServices, 'wakes' | 'bus'> & Partial<Pick<RuntimeServices, 'org' | 'notifications'>>;
type Counting = Pick<RuntimeServices, 'db' | 'clock'>;

/** What a plugin's last notice for now says at its end. */
const LAST_RING = 'More to-dos of this plugin come without a notice for now; they stand in Tasks.';

/** The due notice of one person, which names all their to-dos that fall due together: what each plugin was told for it (tasks/due.ts). */
export interface OneNotice { who: string; told: Map<string, string | undefined> }

/**
 * Whether a notice about `task` rings now, and counts it: what its text says at the end ('' as a rule); undefined: no notice.
 * With `one`, several to-dos of a plugin in the same notice count once.
 */
export function ringsStill(s: Counting, task: Task, one?: OneNotice): string | undefined {
  if (!isPluginAuthor(task.createdBy) || task.ledger.theirs !== undefined) return '';
  const plugin = pluginLimitKey(task.createdBy), key = `${one?.who} ${plugin}`;
  if (one?.told.has(key)) return one.told.get(key);
  const answer = pluginAccount(s).ring(plugin, s.clock.now());
  const last = answer === 'quiet' ? undefined : answer === 'last' ? LAST_RING : '';
  one?.told.set(key, last);
  return last;
}

/** A wait on a colleague that ended or says something else now takes its unread request back (lifecycle.ts changed sends it). */
export function withdrawWait(s: Pick<RuntimeServices, 'wakes'>, before: Task, after?: Task): void {
  const wait = before.waitingOn, next = after?.waitingOn;
  if (wait?.on === 'who' && wait.who && (next?.who !== wait.who || next.why !== wait.why)) s.wakes.cancelKey?.(wait.who, `waits:${before.id}`);
}

/**
 * Tells `who`: an agent by a wake (under the task's one key, task:<id>, unless another is given), the person by a
 * notification (desktop and phone), a colleague by a push to their devices (pwa/person-push.ts). A notice names its task, or
 * says 'always': it is no plugin's doing, or its to-dos went through ringsStill one by one (tasks/due.ts).
 */
export function tell(s: Tellers, who: string, message: TellWake): void;
export function tell(s: Tellers & Counting, who: string, message: NotificationInput, about: Task | 'always'): void;
export function tell(s: Tellers & Partial<Counting>, who: string, message: TellWake | NotificationInput, about?: Task | 'always'): void {
  if ('reason' in message) {
    const agent = s.org?.get(who);
    if (s.org && (!agent || agent.archivedAt !== undefined)) return;
    s.wakes.wake({
      agentId: who, reason: message.reason, note: message.note, coalesceKey: message.key ?? (message.taskId ? `task:${message.taskId}` : undefined),
      ...(message.conversationId ? { conversationId: message.conversationId } : {}), ...(message.taskId ? { taskId: message.taskId } : {}),
    });
    return;
  }
  const last = about === undefined || about === 'always' ? '' : ringsStill(s as Counting, about);
  if (last === undefined) return;
  const notice = last ? { ...message, body: [message.body, last].filter(Boolean).join(' · ') } : message;
  if (who === HUMAN_ID) {
    // A held phone copy must not arrive after the reminder that replaces it.
    if (notice.tag?.startsWith('soon:meeting/')) s.notifications?.notify(notice, { now: true });
    else s.notifications?.notify(notice);
  }
  else if (isPersonId(who)) s.bus.emit('person.notice', { personId: who, ...notice });
}

/** Tells an agent of work `by` gave it: a person's word also lets a stopped agent and its team go on (29.12.2026, agents/team-stop.ts). */
export function tellBy(s: Tellers & Parameters<typeof goOn>[0], by: string, who: string, message: TellWake): void {
  if (isHumanActor(by)) goOn(s, [who]);
  tell(s, who, message);
}
