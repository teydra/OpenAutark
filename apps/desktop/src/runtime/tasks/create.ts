// TaskService.create (split out of tasks/service.ts): checks, the row and a human to-do's armed widget. Rebuild tasks P2
// (30.11.2026): a task never enters a chat – no card is posted, nobody is seated, no 1:1 is made for work; its work happens
// in its own room (tasks/thread.ts). The chat it was started from (`conversationId`) is its origin – a fact, `chat:<id>`
// (shared/model/origin.ts); only a to-do made from an ask block (`anchor`, tasks/human.ts) keeps the chat of the message it
// points to. Its space: the input's (runtime callers), else the chat's it was started from, else its quest's, else the
// creating agent's. Its origin: the input's, else the chat it was started from (a task's room: that task's origin), else its
// quest's, else the creating run's (or that run's task's), else 'todo-list' (the person) or 'system'. `assignedBy` (§2.7):
// the person whose chat line started it gave it – they read it and hear how it ends. A to-do placed under a task goes into
// that task's quest (tasks/quests.ts: a top-level to-do that gets one becomes a quest). The owner is resolved before; a 'team'
// row is stored at once without one (row first, owner after – task router 07.12.2026) and placed by the watcher (tasks/give.ts
// placeTask), so a crash in the pick loses nothing. Its owner hears of it at once (lifecycle.created).
// 04.12.2026: a new task's id is this device's next stamp (numbers syncedId; the old task_ shape while stamps are off); its
// room keeps that id, so task rooms are numbered like chats.
// Owns: building and inserting a new task. Never: gives a task to an unknown or archived agent, leaves it without an
// owner, or takes an origin from an agent's or a person's text (runtime code sets it).

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { syncedId } from '../numbers/index.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { CreateTaskInput, Task, TaskView } from '../../shared/model/tasks.ts';
import { ORIGINS, chatOrigin, cleanOrigin, type Origin } from '../../shared/model/origin.ts';
import type { TaskServiceImpl } from './service.ts';
import { prepareWidget, settleRing } from './timers.ts';
import { dayZone } from '../day/clock.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { checkMayGive } from '../people/task-rules.ts';
import { taskSpace } from './space.ts';
import { applyDepends, checkDepends } from './depends.ts';
import { makeQuest, questFor } from './quests.ts';
import { checklistLedger } from '../../shared/model/task-plan.ts';
import { chatTitleFor } from '../chat/titles.ts';

/** `anchor`: the message a to-do made from an ask block points to (tasks/human.ts) – it keeps that message's chat. */
/** `team` (a 'team' row): the composer's team label its placing is narrowed to (ledger.team). */
export interface CreateOptions { takeDraft?: Task; /** A Send of a draft line whose row is not on this PC yet (draft.ts namedId): the task is made under the draft's id. */ named?: { id: string; clientId: string }; anchor?: Message; clientId?: string; runtimeWidget?: boolean; team?: string; askedIn?: string; askedFor?: string; askDetail?: string }

/** The creating agent's running turns (none for the person or the system; a failing lookup is none). */
function runsOf(t: TaskServiceImpl, createdBy: string) {
  if (isHumanActor(createdBy) || createdBy === SYSTEM_ID) return [];
  try { return t.s.dispatcher?.activity().filter((run) => run.agentId === createdBy) ?? []; } catch { return []; }
}

/** Where a task started from chat `id` came from: that chat – or, for a task's room, that task's own origin. */
function fromChat(t: TaskServiceImpl, id: string | undefined): Origin | undefined {
  if (!id) return undefined;
  const room = t.repo.get(id);
  if (room) return cleanOrigin(room.origin);
  return chatOrigin(id, chatTitleFor(t.s, id, HUMAN_ID));
}

/** Its origin (see the header). */
function originFor(t: TaskServiceImpl, input: CreateTaskInput & { createdBy: string }, parent: Task | undefined): Origin {
  const known = cleanOrigin(input.origin) ?? fromChat(t, input.conversationId) ?? cleanOrigin(parent?.origin);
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
    if (existing && existing.status !== 'draft') return t.views([existing])[0]; // a draft is taken over below (options.takeDraft)
  }
  const assigneeKind = input.assigneeKind ?? (input.assigneeId ? 'agent' : 'human');
  const team = assigneeKind === 'team'; // row first, owner after (task router 07.12.2026): the watcher places it (tasks/give.ts placeTask)
  const kind = input.kind ?? 'todo';
  if (kind === 'quest' && input.parentId) throw new WorkforceError('bad_request', 'A quest never sits in another quest.');
  const given = input.parentId ? t.repo.get(input.parentId) : undefined;
  if (input.parentId && !given) throw new WorkforceError('not_found', 'Quest not found.');
  const parent = given ? questFor(t, given) : undefined; // a to-do goes into a quest (tasks/quests.ts)
  if (parent && (parent.status === 'done' || parent.status === 'dropped')) throw new WorkforceError('conflict', 'That quest is closed; reopen it first.', { details: { taskId: parent.id } });
  if (assigneeKind === 'agent' && input.assigneeId && s.org) {
    const owner = s.org.get(input.assigneeId);
    if (!owner || owner.archivedAt !== undefined) throw new WorkforceError('not_found', 'Agent not found.');
  }
  const receiver = assigneeKind === 'agent' ? { kind: 'agent' as const, id: input.assigneeId! } : { kind: 'human' as const, ...(input.assigneeId && input.assigneeId !== HUMAN_ID ? { id: input.assigneeId } : {}) };
  if (!team) checkMayGive(s, input.createdBy, receiver, { widget: input.widget }); // a 'team' row's give is checked when it is placed
  const now = s.clock.now();
  const armed = input.widget && assigneeKind === 'human' ? prepareWidget(input.widget, now, options.runtimeWidget ? SYSTEM_ID : input.createdBy, dayZone(s)) : undefined;
  const task: Task = {
    id: options.takeDraft?.id ?? options.named?.id ?? syncedId(s.db, 'task', now, input.createdBy), kind, title: input.title.trim(), notes: input.notes ?? '',
    status: 'open', assigneeKind, createdBy: input.createdBy, priority: input.priority ?? 0,
    ledger: {
      movedAt: now, ...(input.checklist?.length ? checklistLedger(input.checklist) : input.plan?.length ? { plan: input.plan.map((line) => line.trim()).filter(Boolean).slice(0, 20) } : {}),
      ...(input.item ? { item: { ...input.item } } : {}), ...(input.again ? { again: input.again } : {}),
      ...(team && options.team?.trim() ? { team: options.team.trim() } : {}),
      ...(options.askedIn ? { askedIn: options.askedIn } : {}),
      ...(options.askedFor ? { askedFor: options.askedFor } : {}),
      ...(options.askDetail ? { askDetail: options.askDetail } : {}),
    },
    sort: now, rev: 0, createdAt: now, updatedAt: now,
  };
  const draft = options.takeDraft; // Send of a draft line: the same row becomes this task (same id, time of the first word, its files)
  if (draft) { task.rev = draft.rev + 1; task.createdAt = draft.createdAt; if (draft.ledger.draft) task.ledger.draft = draft.ledger.draft; } // the draft's own facts stay: a retried Send (any PC) finds its line by task id and clientId
  if (options.named) task.ledger.draft = { clientId: options.named.clientId, seq: 0 }; // as a taken draft keeps its facts: a retried Send or a late draft write finds this line by id and clientId
  if (options.anchor) { task.conversationId = options.anchor.conversationId; task.messageId = options.anchor.id; } // the message it points to
  const spaceId = input.spaceId ?? chat?.spaceId ?? (parent ? taskSpace(s, parent) : s.org?.get(input.createdBy)?.spaceId);
  if (spaceId) task.spaceId = spaceId;
  task.origin = originFor(t, input, parent);
  if (input.assignedBy && input.assignedBy !== input.createdBy) task.assignedBy = input.assignedBy;
  if (input.assigneeId && input.assigneeId !== HUMAN_ID) task.assigneeId = input.assigneeId;
  if (input.at !== undefined || armed?.at !== undefined) task.at = input.at ?? armed?.at;
  if (input.minutes !== undefined) task.minutes = input.minutes;
  if (input.private) task.private = true;
  if (input.doneWhen) task.doneWhen = input.doneWhen;
  if (input.widget) task.widget = armed?.widget ?? input.widget;
  if (input.files?.length) task.files = input.files.map((file) => ({ ...file })); // a quick task's files
  if (input.waitingOn) { task.status = 'waiting'; task.waitingOn = { ...input.waitingOn, since: now }; }
  if (input.dependsOn?.length) applyDepends(t.repo, task, checkDepends(t.repo, undefined, parent?.id, input.dependsOn), now);
  if (parent) task.parentId = parent.id;
  settleRing(task, undefined, now); // a time that came already counts as rung (tasks/timers.ts)
  if (draft) { if (!t.repo.save(task, draft.rev)) throw new WorkforceError('conflict', 'That draft changed; send it again.', { details: { taskId: draft.id } }); } else t.repo.insert(task, clientId);
  const view = t.emit(task);
  if (parent) { makeQuest(t, parent); const fresh = t.repo.get(parent.id); if (fresh) t.emit(fresh); } // its quest's to-dos changed: the page shows the new one at once
  t.life.created(task);
  return view;
}
