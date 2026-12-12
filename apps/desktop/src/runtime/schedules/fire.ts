// What a due schedule does, per kind (Quests round 20.11.2026: message and reminder – a repeat lives in the reminder's
// spec, a person's ring in the to-do's own `at`):
//  * message  → a normal chat post by the owner (as if typed then), meta.via 'schedule' ("Send later"). Its id comes from
//               the schedule and the occurrence (clientId `sch:<id>:<due time>`, chat/message-repo.ts messageIdFor), so every
//               PC that fires the same occurrence writes the same message – one row after the sync, never a second post;
//  * reminder → wakes the owning agent with its own first-person note (no chat post) – on its task while that exists
//               (rebuild tasks P2: its turn runs in the task's room, agents/turn-prepare.ts), else in the chat it was
//               set in. The note is the wake's – a note once says "I am awake again"
//               with when it was set and for when (reminderNote: how an agent waits); the quest as it stands comes with
//               the turn (the agent's context reads the reminder's task).
// B-044: also the one quiet "Scheduled" chat line when a post is created (announceCreated). Reminder wakes carry the
// origin schedule:<id>.
// Owns: those effects. Never: computes times or touches the schedules table.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Schedule } from '../../shared/model/tasks.ts';
import { cleanOrigin, scheduleSource, type Origin } from '../../shared/model/origin.ts';
import { COMPANY } from '../../shared/model/scope.ts';
import { displayZone, dueText } from '../context/time.ts';
import { isOneOff } from './spec.ts';
import { withPrincipal } from '../scope.ts';

/** B-054: why a schedule's wake exists – 'Reminder', or 'Schedule' for a post. */
export function scheduleOrigin(schedule: Pick<Schedule, 'id' | 'kind' | 'title'> & { spec?: Schedule['spec'] }): Origin {
  const label = schedule.spec?.watch ? 'Watch' : schedule.kind === 'reminder' ? 'Reminder' : 'Schedule';
  return cleanOrigin({ source: scheduleSource(schedule.id), label })!;
}

export type FireDeps = Pick<RuntimeServices, 'chats' | 'tasks' | 'wakes'> & Partial<Pick<RuntimeServices, 'notifications' | 'log'>>;

/** Thrown when a schedule can never fire again (its chat or owner is gone). */
export class ScheduleGone extends Error {}

/** The key a post's message id comes from: the schedule and its due time – the same on every PC that fires it. */
export const postKey = (scheduleId: string, occurrence: number): string => `sch:${scheduleId}:${occurrence}`;

/** Where a reminder wakes: on its task – no chat, its turn runs in the task's room – while the task exists; else the chat it was set in. */
function reminderChat(schedule: Schedule, s: FireDeps): string | undefined {
  if (!schedule.taskId) return schedule.conversationId;
  try { if (s.tasks.get(schedule.taskId)) return undefined; } catch { /* the reminder's own chat */ }
  return schedule.conversationId;
}

/** `changed` (3.4.53, a watch): what its source saw, already cleaned and quoted – it follows the note. */
export function fireSchedule(schedule: Schedule, occurrence: number, s: FireDeps, changed?: string): void {
  // Rebuild A step 0: what it makes (a line, a wake) is made for whoever made it; a watch is a monitor – the company's.
  withPrincipal(schedule.spec?.watch ? COMPANY : schedule.principal ?? COMPANY, () => fire(schedule, occurrence, s, changed));
}

function fire(schedule: Schedule, occurrence: number, s: FireDeps, changed?: string): void {
  const ownerKind = schedule.ownerId === HUMAN_ID ? 'human' : 'agent';
  switch (schedule.kind) {
    case 'message': {
      if (!schedule.conversationId || !s.chats.get(schedule.conversationId)) throw new ScheduleGone('chat removed');
      s.chats.send({
        conversationId: schedule.conversationId,
        body: schedule.payload.body ?? schedule.title,
        mentions: schedule.payload.mentions,
        priority: schedule.payload.priority,
        silent: schedule.payload.silent === true,
        authorId: schedule.ownerId,
        authorKind: ownerKind,
        clientId: postKey(schedule.id, occurrence),
        taskId: schedule.taskId,
        meta: { via: 'schedule', scheduleId: schedule.id, plannedAt: occurrence, ...(schedule.payload.ultra === true && ownerKind === 'human' ? { ultra: true as const } : {}) }, // B-057: a person's suggestion only
      });
      return;
    }
    case 'reminder': {
      if (ownerKind !== 'agent') throw new ScheduleGone('reminders belong to agents');
      s.wakes.wake({
        agentId: schedule.ownerId, reason: 'schedule', conversationId: reminderChat(schedule, s), taskId: schedule.taskId,
        note: changed ? `${reminderNote(schedule, occurrence)}\n${changed}` : reminderNote(schedule, occurrence),
        coalesceKey: `sch:${schedule.id}`, origin: scheduleOrigin(schedule),
      });
      return;
    }
  }
}

/** A note once is how an agent waits: it reads that it is awake again, when it set the note and for when; a repeating note is its words. */
export function reminderNote(schedule: Pick<Schedule, 'createdAt' | 'spec' | 'payload' | 'title'>, occurrence: number): string {
  const note = schedule.payload.note ?? schedule.title;
  if (!isOneOff(schedule.spec)) return note;
  const zone = displayZone(schedule.spec.tz);
  return `I am awake again – at ${dueText(schedule.createdAt, zone, occurrence)} I set this note for ${dueText(occurrence, zone, occurrence)}: ${note}`;
}

/**
 * B-044: the one quiet chat line when a post is scheduled – the person's and the agents'
 * alike (reminders stay private). The UI shows it as "Scheduled · <when>" (details.nextAt),
 * linking to Chat details › Scheduled. A failed line never fails the schedule.
 */
export function announceCreated(schedule: Schedule, s: Pick<RuntimeServices, 'chats'>): void {
  if (!schedule.conversationId || schedule.kind === 'reminder') return;
  const details = { scheduleId: schedule.id, ...(schedule.nextAt !== undefined ? { nextAt: schedule.nextAt } : {}) };
  s.chats.status(schedule.conversationId, { type: 'schedule_created', text: `Scheduled · ${schedule.title}`, details }, { authorId: schedule.ownerId, taskId: schedule.taskId });
}
