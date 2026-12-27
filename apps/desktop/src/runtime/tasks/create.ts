// TaskService.create: checks, the row and a human to-do's armed widget. A task never enters a chat – no card, nobody
// seated, no 1:1; its work happens in its own room (tasks/thread.ts), and the chat it was started from is its origin
// `chat:<id>` (shared/model/origin.ts); only a to-do from an ask block (`anchor`) keeps its message's chat.
// Space: the input's, else the start chat's, else its quest's, else the creating agent's. Origin: the input's, else the
// start chat (a task room: that task's origin), else its quest's, else the creating run's, else 'todo-list' or 'system'.
// "Plugin X" goes on over no room and no quest: what a person puts into a plugin's quest came from them, not from it.
// `assignedBy`: the person whose line started it. A to-do under a task goes into that task's quest (tasks/quests.ts).
// A 'team' row is stored at once without an owner and placed by the watcher (tasks/give.ts placeTask), so a crash in the
// pick loses nothing. Its owner hears at once (lifecycle.created). The id is this device's next stamp (numbers syncedId).
// Owns: building and inserting a new task. Never: gives a task to an unknown or archived agent, leaves it without an
// owner, or takes an origin from an agent's or a person's text (runtime code sets it).

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { syncedId } from '../numbers/index.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Message } from '../../shared/model/chat.ts';
import { isFinished, type CreateTaskInput, type Task, type TaskView } from '../../shared/model/tasks.ts';
import { ORIGINS, chatOrigin, cleanOrigin, type Origin } from '../../shared/model/origin.ts';
import { shutMeeting } from '../knowledge/acl.ts';
import type { TaskServiceImpl } from './service.ts';
import { prepareWidget, settleRing } from './timers.ts';
import { dayZone } from '../day/clock.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { checkMayGive } from '../people/task-rules.ts';
import { taskSpace } from './space.ts';
import { applyDepends, checkDepends, checkLoop, comesAfter } from './depends.ts';
import { makeQuest, questFor } from './quests.ts';
import { chatTitleFor } from '../chat/titles.ts';

/**
 * `anchor`: the message a to-do made from an ask block points to (tasks/human.ts) – it keeps that message's chat.
 * `team` (a 'team' row): the composer's team label its placing is narrowed to (ledger.team).
 */
export interface CreateOptions { anchor?: Message; clientId?: string; runtimeWidget?: boolean; team?: string; askedIn?: string; askedFor?: string; askedRun?: string; askDetail?: string }

/** The creating agent's running turns (none for the person or the system; a failing lookup is none). */
function runsOf(t: TaskServiceImpl, createdBy: string) {
  if (isHumanActor(createdBy) || createdBy === SYSTEM_ID) return [];
  try { return t.s.dispatcher?.activity().filter((run) => run.agentId === createdBy) ?? []; } catch { return []; }
}

/** The origin of a room's task or of a quest, as a task from there takes it over (a plugin's never, see the header). */
function handedOn(origin: Origin | undefined): Origin | undefined {
  const known = cleanOrigin(origin);
  return known?.source.startsWith('plugin:') ? undefined : known;
}

/** Where a task started from chat `id` came from: that chat – or, for a task's room, that task's own origin. */
function fromChat(t: TaskServiceImpl, id: string | undefined): Origin | undefined {
  if (!id) return undefined;
  const room = t.repo.get(id);
  if (room) return handedOn(room.origin);
  return chatOrigin(id, chatTitleFor(t.s, id, HUMAN_ID));
}

/**
 * Made in an invite-only meeting or a room that comes from one, a to-do keeps a chat of that meeting whatever woke its
 * maker or wherever the room's own to-do came from: knowledge/acl.ts knows it by it. Elsewhere: undefined.
 */
function meetingOrigin(t: TaskServiceImpl, id: string | undefined): Origin | undefined {
  if (!id || !shutMeeting(t.s.db, id)) return undefined;
  const from = fromChat(t, id);
  if (from?.source.startsWith('chat:') && shutMeeting(t.s.db, from.source.slice(5))) return from;
  return chatOrigin(id, chatTitleFor(t.s, id, HUMAN_ID));
}

/** Its origin (see the header). */
function originFor(t: TaskServiceImpl, input: CreateTaskInput & { createdBy: string }, parent: Task | undefined): Origin {
  const known = meetingOrigin(t, input.conversationId) ?? cleanOrigin(input.origin) ?? fromChat(t, input.conversationId) ?? handedOn(parent?.origin);
  if (known) return known;
  for (const run of runsOf(t, input.createdBy)) {
    const from = cleanOrigin(run.origin) ?? (run.taskId ? cleanOrigin(t.repo.get(run.taskId)?.origin) : undefined);
    if (from) return from;
  }
  return input.createdBy === HUMAN_ID ? { ...ORIGINS.todoList } : { ...ORIGINS.system };
}

export function createTask(t: TaskServiceImpl, input: CreateTaskInput & { createdBy: string }, options: CreateOptions = {}): TaskView {
  const s = t.s;
  const chat = input.conversationId ? s.chats.get(input.conversationId) : undefined;
  if (input.conversationId && !chat) throw new WorkforceError('not_found', 'Chat not found.', { details: { conversationId: input.conversationId } });
  if (!input.title?.trim()) throw new WorkforceError('bad_request', 'A task needs a title.');
  const clientId = options.clientId ?? (input.clientId ? `cli:${input.clientId}` : undefined);
  if (clientId) {
    const existing = t.repo.byClientId(clientId);
    if (existing) return t.views([existing])[0];
  }
  const assigneeKind = input.assigneeKind ?? (input.assigneeId ? 'agent' : 'human');
  const team = assigneeKind === 'team'; // row first, owner after (task router 07.12.2026): the watcher places it (tasks/give.ts placeTask)
  const kind = input.kind ?? 'todo';
  if (kind === 'quest' && input.parentId) throw new WorkforceError('bad_request', 'A quest never sits in another quest.');
  const given = input.parentId ? t.repo.get(input.parentId) : undefined;
  if (input.parentId && !given) throw new WorkforceError('not_found', 'Quest not found.');
  const parent = given ? questFor(t, given) : undefined; // a to-do goes into a quest (tasks/quests.ts)
  if (parent && isFinished(parent.status)) throw new WorkforceError('conflict', 'That quest is closed; reopen it first.', { details: { taskId: parent.id } });
  if (assigneeKind === 'agent' && input.assigneeId && s.org) {
    const owner = s.org.get(input.assigneeId);
    if (!owner || owner.archivedAt !== undefined) throw new WorkforceError('not_found', 'Agent not found.');
  }
  const receiver = assigneeKind === 'agent' ? { kind: 'agent' as const, id: input.assigneeId! } : { kind: 'human' as const, ...(input.assigneeId && input.assigneeId !== HUMAN_ID ? { id: input.assigneeId } : {}) };
  if (!team) checkMayGive(s, input.createdBy, receiver, { widget: input.widget }); // a 'team' row's give is checked when it is placed
  const now = s.clock.now();
  const armed = input.widget && assigneeKind === 'human' ? prepareWidget(input.widget, now, options.runtimeWidget ? SYSTEM_ID : input.createdBy, dayZone(s)) : undefined;
  const task: Task = {
    id: syncedId(s.db, 'task', now, input.createdBy), kind, title: input.title.trim(), notes: input.notes ?? '',
    status: 'open', assigneeKind, createdBy: input.createdBy, priority: input.priority ?? 0,
    ledger: {
      movedAt: now, ...(input.repeat || armed?.repeat ? { repeat: input.repeat ?? armed!.repeat } : {}), ...(input.watch ? { watch: input.watch } : {}),
      ...(team && options.team?.trim() ? { team: options.team.trim() } : {}),
      ...(options.askedIn ? { askedIn: options.askedIn } : {}),
      ...(options.askedFor ? { askedFor: options.askedFor } : {}),
      ...(options.askedRun ? { askedRun: options.askedRun } : {}),
      ...(options.askDetail ? { askDetail: options.askDetail } : {}),
    },
    sort: now, rev: 0, createdAt: now, updatedAt: now,
  };
  if (options.anchor) { task.conversationId = options.anchor.conversationId; task.messageId = options.anchor.id; } // the message it points to
  const spaceId = input.spaceId ?? chat?.spaceId ?? (parent ? taskSpace(s, parent) : s.org?.get(input.createdBy)?.spaceId);
  if (spaceId) task.spaceId = spaceId;
  task.origin = originFor(t, input, parent);
  if (input.assignedBy && input.assignedBy !== input.createdBy) task.assignedBy = input.assignedBy;
  if (input.assigneeId && input.assigneeId !== HUMAN_ID) task.assigneeId = input.assigneeId;
  if (input.at !== undefined || armed?.at !== undefined) task.at = armed?.deadline ? armed.at : input.at ?? armed?.at; // a deadline is the ask's time
  if (task.at !== undefined || task.ledger.repeat) task.ledger.timeSet = { by: input.createdBy, at: now }; // whose note its wake is (tasks/due.ts)
  if (input.minutes !== undefined) task.minutes = input.minutes;
  if (input.private) task.private = true;
  if (input.doneWhen) task.doneWhen = input.doneWhen;
  if (input.widget) task.widget = armed?.widget ?? input.widget;
  if (input.files?.length) task.files = input.files.map((file) => ({ ...file })); // a quick task's files
  const own = input.waitingOn?.on === 'who' && assigneeKind === 'agent' && input.waitingOn.who === input.assigneeId; // handed to the one it names: theirs to move (tasks/service.ts update)
  if (input.waitingOn && !own) { task.status = 'waiting'; task.waitingOn = { ...input.waitingOn, since: now }; }
  checkLoop(t.repo, undefined, parent?.id, comesAfter(task));
  if (input.dependsOn?.length) applyDepends(t.repo, task, checkDepends(t.repo, undefined, parent?.id, input.dependsOn), now);
  if (parent) task.parentId = parent.id;
  settleRing(task, undefined, now); // a time that came already counts as rung (tasks/timers.ts)
  t.repo.insert(task, clientId);
  const view = t.emit(task);
  if (parent) { makeQuest(t, parent); const fresh = t.repo.get(parent.id); if (fresh) t.emit(fresh); } // its quest's to-dos changed: the page shows the new one at once
  t.life.created(task);
  return view;
}
