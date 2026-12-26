// Dispatcher rules for one pump (pure, no queue writes): claimed wakes are grouped by
// (chat, task) – B-054: a wake with neither chat nor task also by its origin's source, so a mail, task news and a
// review never fold into one turn (groupKey; chat and task groups are unchanged; the group keeps the oldest origin);
// the most important group runs first (answer/approval/message/manual > handoff/child > task/event > schedule >
// retry/review/report – 07.11.2026: a line of a person or colleague runs before the agent's own follow-up work, Befund
// qa-2026-11-07 R2; the chats – or single tasks – that
// urgent() named beat everything, in the order named – B-080 wave 3: a chat where a person waits before those of agents
// only, addPick); within a rank the more urgent task goes first (task
// priority 2 > 1 > 0, then an overdue task, T10, or work of any kind that has waited WAITED_MS – 6.1.39: beside a few overdue
// tasks a chat's work never came up), then the earliest wake due time; message groups
// with nothing unseen any more (e.g. the message was steered into the previous turn) are stale and
// need no paid turn – so is a pure quiet pickup whose lines another turn read meanwhile; the quiet pickup's note
// travels only on a pure review turn (B-050 K4). Plus small time helpers (B-080: no capacity default – no lane has a global limit).
// B-050: a hand-over or a follow-up (handoff, retry or review only) whose task is finished needs no turn (isStaleHandOver).
// CEO 14.12.2026: an agent's line wakes only those it names with @ (chat/delivery-route.ts), so the agent-to-agent cost
// machinery (lines riding along with a result, waiting for colleagues' running turns, riders, the answered note) is gone.
// Owns: those rules. Never: claims/releases wakes or runs turns (dispatcher.ts does).

import { mailPartition } from '../tools/mail-scope.ts';
import type { ChatService, Wake } from '../contracts.ts';
import type { WakeReason } from '../../shared/model/runs.ts';
import type { Origin } from '../../shared/model/origin.ts';
import type { Task, TaskStatus } from '../../shared/model/tasks.ts';
import { isQuietWake } from '../chat/quiet-pickup.ts';
import { rankOf } from '../wakes/rank.ts'; // Einfach-Runde 2 point 25: the one rank of the wake reasons
import { GROUP_NOTE } from '../chat/group-wake.ts';
import { isRestartNote } from './restart-note.ts';

export interface WakeGroup {
  conversationId?: string;
  taskId?: string;
  /** B-054: the oldest origin of its wakes (becomes TurnRequest.origin). */
  origin?: Origin;
  /** B-054 fix: the note of the wake that origin came from – only an outside event's ('event'), never an agent's own. */
  originNote?: string;
  wakes: Wake[];
  /** Strongest reason in the group (becomes TurnRequest.reason). */
  reason: WakeReason;
  rank: number;
  dueAt: number; // earliest
  createdAt: number; // earliest
  /** T10 (taskFacts): the task's priority (0 without a task) and whether its due time has passed, or its wakes waited WAITED_MS. */
  priority: Task['priority'];
  overdue: boolean;
}

/** What runs next after urgent(): a chat, or one task in it (a task made urgent, T10). */
export interface UrgentPick {
  conversationId: string;
  taskId?: string;
  /** B-080 wave 3: a person is a member of that chat (dispatch-steer.ts hasPerson) – it runs before the chats of agents only. */
  person?: boolean;
}

/**
 * A note that keeps a message wake plain: none, or the un-addressed group line's (chat/group-wake.ts GROUP_NOTE) – beside a
 * restart line a failed turn left (Einfach-Runde 2 point 3: its wake went back; once the chat moved on, it is stale too).
 */
const plainNote = (wake: Wake): boolean => {
  const own = (wake.note ?? '').split('\n\n').filter((part) => part.trim() && !isRestartNote(part)).join('\n\n');
  return !own || own === GROUP_NOTE;
};

/**
 * A quiet pickup (chat/quiet-pickup.ts: a 'review' wake with the quiet origin, no task) – it too answers the chat's unseen
 * lines. Einfach-Runde 2 point 25: known by its origin, a field – never by its note's words (a reworded note changed routing).
 */
const quietPickup = (wake: Wake): boolean => wake.reason === 'review' && !wake.taskId && isQuietWake(wake);

/** A wake about nothing but lines of its chat: once somebody read them, there is nothing left in it. */
export const linesOnly = (wake: Wake): boolean => (wake.reason === 'message' && plainNote(wake)) || quietPickup(wake);

/**
 * B-054: the group a wake joins – its chat and task as before; only a wake with neither also by its origin's source,
 * so chat-free, task-free work of different sources runs as separate turns (each on its own thread, origin.ts).
 */
export function groupKey(wake: Pick<Wake, 'conversationId' | 'taskId' | 'origin'>): string {
  const conv = wake.conversationId ?? '';
  const task = wake.taskId ?? '';
  return `${conv}\u0000${task}\u0000${conv || task ? '' : wake.origin?.source ?? ''}\u0000${mailPartition(wake.origin)}`;
}

/** The note an outside event's wake brings with its origin (an 'event' wake only: app text, quoted as data). */
function eventNote(wake: Wake): { originNote?: string } {
  return wake.origin && wake.reason === 'event' && wake.note?.trim() ? { originNote: wake.note } : {};
}

/** Groups wakes by groupKey; keeps the input order inside a group. */
export function groupWakes(wakes: Wake[]): WakeGroup[] {
  const groups = new Map<string, WakeGroup>();
  for (const wake of wakes) {
    const key = groupKey(wake);
    const rank = rankOf(wake.reason);
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        conversationId: wake.conversationId, taskId: wake.taskId, ...(wake.origin ? { origin: wake.origin } : {}), ...eventNote(wake), wakes: [wake],
        reason: wake.reason, rank, dueAt: wake.dueAt, createdAt: wake.createdAt, priority: 0, overdue: false,
      });
      continue;
    }
    group.wakes.push(wake);
    if (wake.origin && (!group.origin || wake.createdAt < group.createdAt)) { // the oldest origin wins (queue.ts merges alike)
      group.origin = wake.origin;
      group.originNote = eventNote(wake).originNote; // its note goes with it – or none
    }
    if (rank < group.rank) { group.rank = rank; group.reason = wake.reason; }
    group.dueAt = Math.min(group.dueAt, wake.dueAt);
    group.createdAt = Math.min(group.createdAt, wake.createdAt);
  }
  return [...groups.values()];
}

/** From here on a group that waits counts like an overdue task: among those the one that waits longest is next. */
export const WAITED_MS = 10 * 60_000;

/** Fills each group's priority and overdue flag from its task (an unknown task counts as normal) and from how long it waits. */
export function taskFacts(groups: WakeGroup[], taskOf: (id: string) => Pick<Task, 'priority' | 'at'> | undefined, now: number): void {
  for (const group of groups) {
    const task = group.taskId ? taskOf(group.taskId) : undefined;
    group.priority = task?.priority ?? 0;
    group.overdue = (task?.at !== undefined && task.at <= now) || now - group.dueAt >= WAITED_MS;
  }
}

/** True when the group is what urgent() named: its chat, and its task when one was named. */
export function isUrgent(group: WakeGroup, pick: UrgentPick | undefined): boolean {
  return Boolean(pick) && sameChat(group.conversationId, pick!.conversationId) && (pick!.taskId === undefined || group.taskId === pick!.taskId);
}

/** B-054 fix: no chat is no chat – '' (a chat-free task's group) and undefined (its group) match. */
const sameChat = (a: string | undefined, b: string | undefined): boolean => (a || '') === (b || '');

/** Sort order: the urgent pick first, then rank, task priority, overdue, the oldest due time, then creation. */
export function compareGroups(a: WakeGroup, b: WakeGroup, pick?: UrgentPick): number {
  if (pick) {
    const ua = isUrgent(a, pick) ? 0 : 1;
    const ub = isUrgent(b, pick) ? 0 : 1;
    if (ua !== ub) return ua - ub;
  }
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (a.priority !== b.priority) return b.priority - a.priority;
  if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
  if (a.dueAt !== b.dueAt) return a.dueAt - b.dueAt;
  return a.createdAt - b.createdAt;
}

/**
 * Queues a pick behind the ones urgent() named before (each chat or task once). B-080 wave 3: a pick where a person waits
 * goes in front of the first one without a person – the order inside each kind stays as named.
 */
export function addPick(picks: UrgentPick[] = [], pick: UrgentPick): UrgentPick[] {
  if (picks.some((item) => sameChat(item.conversationId, pick.conversationId) && item.taskId === pick.taskId)) return picks;
  const at = pick.person ? picks.findIndex((item) => !item.person) : -1;
  return at < 0 ? [...picks, pick] : [...picks.slice(0, at), pick, ...picks.slice(at)];
}

/**
 * The group to run: that of the first pick with live wakes, else the normal order. `left` are the
 * picks still waiting – one ends once its chat (task) runs, or has nothing left to run.
 */
export function nextGroup(live: WakeGroup[], picks: UrgentPick[] = []): { group?: WakeGroup; left: UrgentPick[] } {
  const pick = picks.find((item) => live.some((group) => isUrgent(group, item)));
  const group = [...live].sort((a, b) => compareGroups(a, b, pick))[0] as WakeGroup | undefined;
  return { group, left: picks.filter((item) => item !== pick && live.some((other) => other !== group && isUrgent(other, item))) };
}

export function wakeIds(groups: WakeGroup[]): string[] {
  return groups.flatMap((group) => group.wakes.map((wake) => wake.id));
}

/**
 * The group's wake notes for the turn input (labelled per note in agents/turn-prepare.ts noteLines). The quiet
 * pickup's note ("nobody waits on an answer") only on a pure review turn: merged
 * with other work (a person's new line, a task) it would silence an answer someone waits for – the
 * quiet lines still read "(quiet)" in the context.
 */
export function notesOf(group: WakeGroup): Array<{ text: string; at: number; reason?: WakeReason }> {
  const review = group.wakes.every((wake) => wake.reason === 'review');
  return group.wakes
    .filter((wake) => wake.note && wake.note.trim() && (review || !isQuietWake(wake)))
    .map((wake) => ({ text: wake.note!, at: wake.createdAt, reason: wake.reason }))
    .sort((a, b) => a.at - b.at);
}

/**
 * True for a plain message group (only 'message' wakes without notes, no task) – or a pure quiet pickup ('review'
 * wakes with only the pickup's note, B-050 K4) – whose chat has nothing new for the agent: no line after its cursor
 * from someone else. Also true when the agent is no longer a member (its answer could not be posted anyway).
 * Unknown state → false (the turn executor decides).
 */
export function isStaleMessageGroup(chats: Pick<ChatService, 'members' | 'messages'>, agentId: string, group: WakeGroup): boolean {
  if (!group.conversationId || group.taskId) return false;
  if (!group.wakes.every(linesOnly)) return false;
  try {
    const member = chats.members(group.conversationId).find((item) => item.memberId === agentId && !item.leftAt);
    if (!member) return true;
    const unseen = chats.messages(group.conversationId, { afterSeq: member.readSeq, limit: 200 });
    return !unseen.some((message) => message.authorId !== agentId && message.kind !== 'status' && message.state !== 'streaming');
  } catch {
    return false;
  }
}

/** Wakes only the agent's own earlier work queues: the ownership loop's retries and re-checks, a lead's pick, a chat retry. */
export const AUTOMATIC_REASONS: ReadonlySet<WakeReason> = new Set<WakeReason>(['retry', 'review']);

/**
 * A look back at a task (only 'retry' or 'review' wakes) that is finished already: no paid turn. A 'message',
 * 'answer', 'task' or 'child' wake on a finished task still runs (a line to read, a verifier's fact, how given work ended).
 */
export function isStaleHandOver(group: WakeGroup, statusOf: (taskId: string) => TaskStatus | undefined): boolean {
  if (!group.taskId || !group.wakes.every((wake) => AUTOMATIC_REASONS.has(wake.reason))) return false;
  const status = statusOf(group.taskId);
  return status === 'done' || status === 'dropped';
}

/** Resolves when all promises settled or after `ms` (whichever comes first). */
export async function settleWithin(promises: Array<Promise<unknown>>, ms: number): Promise<void> {
  if (!promises.length) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); timer.unref?.(); });
  try {
    await Promise.race([Promise.allSettled(promises).then(() => undefined), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
