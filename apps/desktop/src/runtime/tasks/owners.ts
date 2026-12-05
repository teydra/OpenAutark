// Owner moves of tasks:
// - an archived agent's unfinished tasks are given to its successor (tasks/give.ts): the agent named when it was
//   archived, else its next active manager, else a manager agent of its space, else a company-wide manager. With no
//   manager left a task waits on the person. Rebuild tasks P2 (30.11.2026): nothing moves into a chat or a 1:1 with it – a
//   task never lives in a chat; its successor works in the task's room like any owner;
// - the responsible manager owns work "team" could not place (tasks/give.ts pickOwner);
// - a person's Stop pauses the work on a task (a wait on 'paused' with who stopped it – rebuild tasks P8; a row an older PC
//   sends in the old words reads the same, shared/model/tasks.ts isPaused); their line in the task's room, an answer
//   to an ask of the task, Resume, or giving it on ends the pause; a line of the person or colleague a task waits on opens
//   it (onPersonLine). The person ending or removing a task stops a turn still running on it.
// 02.12.2026 (task_52zcqqxn): a colleague or Autark ending, removing or giving away an agent's task tells that agent's
//   running turn at once instead of nothing (stopRuns); a person's end stops a to-do's turn inside a quest too.
// 02.12.2026 (Konrad): a turn that has not ended 2 minutes after that note is interrupted hard, like a person's drop
//   (TAKEN_GRACE_MS) – the engine's own bash bypasses the tool registry, and the block on the agent's other runs is
//   limited to those 2 minutes.
// A2A NO-GO #417 (Felix 05.12.2026): an archived agent's foreign-agent requests go to a live intake agent, else wait on the person.
// Owns: picking the successor / responsible manager and the pause rules.
// Never: archives agents (org/service.ts does, then emits 'agent.removed'), finishes a task, or hands work to an
// archived agent.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Agent } from '../../shared/model/org.ts';
import { isFinished, isPaused, pausedWait, type Task } from '../../shared/model/tasks.ts';
import { isAssistant, isManager } from '../../shared/model/agent-kind.ts';
import { isHumanActor, isPersonId } from '../../shared/model/people.ts';
import type { OrgService, RuntimeServices } from '../contracts.ts';
import type { TaskServiceImpl } from './service.ts';
import { giveTask, nameOf, requestShape, tell } from './give.ts';
import { isRequest, liveIntakeAgent, requestMoveRefusal } from '../a2a/identity.ts'; // A2A NO-GO #417 (Felix 05.12.2026)
import { takenFrom, takenLine, type Taken } from './taken.ts';


type OrgView = Pick<OrgService, 'get' | 'list' | 'managers'>;

/**
 * Who takes over an archived agent's work: its next active manager, else a manager agent of
 * its space, else one without a space, else a top-level manager of another space.
 */
export function successorFor(org: OrgView, agentId: string): Agent | undefined {
  const boss = org.managers(agentId).find(agent => agent.id !== agentId && !agent.archivedAt);
  if (boss) return boss;
  return rankedManagers(org, org.get(agentId)?.spaceId, agentId)[0];
}

/**
 * Who picks up team work in a chat without a lead (e.g. the hidden To-do chat): the manager
 * the successor ranking prefers for that space (top-level first), else a secretary, else the
 * oldest top-level agent, else any active agent. Undefined only when there is no agent at all.
 */
export function responsibleManager(org: OrgView, spaceId?: string): Agent | undefined {
  const manager = rankedManagers(org, spaceId, undefined, !spaceId)[0];
  if (manager) return manager;
  const rank = (agent: Agent) => (isAssistant(agent) ? 0 : 1) * 2 + (org.managers(agent.id).length ? 1 : 0);
  return org.list()
    .filter(agent => !agent.archivedAt)
    .sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0];
}

/**
 * Active managers ranked for a space: same space, no space, top-level elsewhere (shallow first
 * within a rank; `topFirst` puts the shallowest first across ranks).
 */
function rankedManagers(org: OrgView, space: string | undefined, exclude?: string, topFirst = false): Agent[] {
  const all = org.list();
  return all
    .filter(agent => agent.id !== exclude && !agent.archivedAt && isManager(agent, all))
    .map(agent => {
      const depth = org.managers(agent.id).length;
      const rank = space && agent.spaceId === space ? 0 : !agent.spaceId ? 1 : depth === 0 ? 2 : 3;
      return { agent, rank, depth };
    })
    .filter(entry => entry.rank < 3) // a sub-manager of another space is not responsible here
    .sort((a, b) => (topFirst ? a.depth - b.depth : 0) || a.rank - b.rank || a.depth - b.depth
      || a.agent.createdAt - b.agent.createdAt || a.agent.id.localeCompare(b.agent.id))
    .map(entry => entry.agent);
}

/** 'agent.removed' (and the watcher, for a task an archived agent still holds): its unfinished work goes to its successor. */
export function handOver(t: TaskServiceImpl, agentId: string): void {
  const org = t.s.org;
  const gone = org?.get(agentId);
  if (!org || !gone?.archivedAt) return;
  const owned = t.repo.openFor(agentId);
  if (!owned.length) return;
  const successor = successorFor(org, agentId);
  for (const task of owned) {
    t.s.wakes.cancel(agentId, { taskId: task.id });
    try {
      // A2A NO-GO #417 (Felix 05.12.2026): a foreign agent's request goes to a live intake agent, never to the colleague who
      // succeeds; with none (or from an old unmarked record, whose request stays with it) it waits on the person.
      if (isRequest(requestShape(task))) {
        const intake = liveIntakeAgent(t.s, agentId);
        if (intake && !requestMoveRefusal(t.s, requestShape(task), { kind: 'agent', id: intake })) giveTask(t, task.id, { kind: 'agent', id: intake }, SYSTEM_ID, { fact: `Taken over from ${gone.name} (archived).` });
        else waitOnPerson(t, task, gone.name);
        continue;
      }
      if (!successor) { waitOnPerson(t, task, gone.name); continue; }
      giveTask(t, task.id, { kind: 'agent', id: successor.id }, SYSTEM_ID, { fact: `Taken over from ${gone.name} (archived).` });
    } catch (error) {
      t.s.log?.warn('task handover failed', { taskId: task.id, agentId, error: String(error) });
    }
  }
}

/** No manager can take it over: it waits on the person, who hears of it once. */
function waitOnPerson(t: TaskServiceImpl, task: Task, previous: string): void {
  const why = `Owner archived: ${previous}`;
  if (task.status === 'waiting' && task.waitingOn?.on === 'who' && task.waitingOn.who === HUMAN_ID && task.waitingOn.why === why) return;
  t.emit(t.mutate(task.id, (draft) => {
    draft.status = 'waiting';
    draft.waitingOn = { on: 'who', who: HUMAN_ID, why, since: t.s.clock.now() };
    draft.ledger = { ...draft.ledger, facts: [...(draft.ledger.facts ?? []), `${previous} was archived; no manager could take this over.`].slice(-20) };
  }));
  tell(t.s, HUMAN_ID, { kind: 'blocker', title: excerpt(task.title, 80), body: why, taskId: task.id });
}

/** The person stopped the work: a wait on 'paused' (who stopped it), quiet 'Paused' line. Undefined when nothing changed. */
export function pauseTask(t: TaskServiceImpl, id: string, by: string): Task | undefined {
  const before = t.require(id);
  if (isFinished(before.status) || isPaused(before)) return undefined;
  const since = t.s.clock.now();
  const task = t.mutate(id, (draft) => {
    draft.status = 'waiting';
    draft.waitingOn = pausedWait(by === SYSTEM_ID ? HUMAN_ID : by, since);
  });
  for (const agentId of new Set([before.assigneeId].filter((id): id is string => Boolean(id)))) t.s.wakes.cancel(agentId, { taskId: id });
  t.line(task, { type: 'note', text: `Paused:${excerpt(task.title, 60)}`, details: { taskId: id, status: task.status } }, by);
  return task;
}

/** Ends a pause: open again, its owner hears it and goes on. Undefined when not paused. */
export function resumeTask(t: TaskServiceImpl, id: string, by: string): Task | undefined {
  const before = t.require(id);
  if (!isPaused(before)) return undefined;
  const now = t.s.clock.now();
  const task = t.mutate(id, (draft) => {
    draft.status = 'open';
    delete draft.waitingOn;
    draft.ledger = { ...draft.ledger, movedAt: now };
  });
  t.line(task, { type: 'note', text: `Resumed:${excerpt(task.title, 60)}`, details: { taskId: id, status: task.status } }, by);
  if (task.assigneeKind === 'agent' && task.assigneeId && by !== task.assigneeId) {
    tell(t.s, task.assigneeId, { reason: 'task', taskId: id, note: `${nameOf(t.s, by)} resumed my task "${excerpt(task.title, 120)}".` });
  }
  return task;
}

/**
 * 'message.created': a typed line of the person (or a colleague) in a task's room ends the pause they set on that task and
 * its parts; an answer resumes only the task its ask belongs to, wherever it was given. A line in a chat resumes nothing –
 * no task lives there. A scheduled or quiet line changes nothing. (Their line opens agent work that waits on them where it
 * is delivered: chat/delivery-route.ts.)
 */
export function onPersonLine(t: TaskServiceImpl, message: Message): void {
  if (message.silent || message.authorKind !== 'human' || message.meta?.via === 'schedule') return;
  const author = message.authorId;
  if (author !== HUMAN_ID && !isPersonId(author)) return;
  let only: string | undefined;
  if (message.kind === 'answer') {
    const todoId = message.meta?.answer?.taskId ?? message.taskId;
    const todo = todoId ? t.repo.get(todoId) : undefined;
    if (!todo) return;
    only = todo.parentId ?? todo.id;
  } else if (message.kind !== 'text') return;
  const room = t.repo.get(message.conversationId);
  const asked = only !== undefined ? t.repo.get(only) : undefined;
  const candidates = [...(room ? [room, ...t.repo.children(room.id)] : []), ...(asked ? [asked] : [])];
  for (const task of new Map(candidates.map((item) => [item.id, item])).values()) {
    if (!isPaused(task) || task.waitingOn?.who !== author || (only !== undefined && task.id !== only)) continue;
    try { t.resume(task.id, author); } catch (error) {
      t.s.log?.warn('resuming a paused task failed', { taskId: task.id, error: String(error) });
    }
  }
}

/**
 * A task ended (drop, finish, remove) or was given away by someone. A person (the owner or a `per_…` colleague) stops a
 * turn still running on it now, its split groups too – a to-do inside a quest as well (task_52zcqqxn, Konrad 02.12.2026:
 * the old exception for to-dos was a relic of steps that ran inside their parent's turn; runs are matched by the to-do's
 * own id). Anyone else – a colleague agent or Autark itself – never cuts another agent's turn: that turn gets a note at
 * once (takenLine), and the tool boundary refuses its further outside steps (tools/task-taken.ts). The one who made the
 * change hears nothing of its own change.
 */
export function stopRuns(t: TaskServiceImpl, task: Task, by: string): void {
  const dispatcher = t.s.dispatcher;
  if (typeof dispatcher?.activity !== 'function') return;
  if (!isHumanActor(by)) { tellRuns(t, dispatcher, task, by); return; }
  let running: Array<{ agentId: string; conversationId?: string }>;
  try { (t.s as Partial<Pick<RuntimeServices, 'splits'>>).splits?.stop({ taskId: task.id }, by); } catch (error) { t.s.log?.warn('stopping the task\'s splits failed', { taskId: task.id, error: String(error) }); }
  try { running = dispatcher.activity().filter(run => run.taskId === task.id); } catch { return; }
  for (const run of running) {
    dispatcher.interrupt(run.agentId, run.conversationId).catch((error: unknown) => {
      t.s.log?.warn('stopping the task turn failed', { taskId: task.id, agentId: run.agentId, error: String(error) });
    });
  }
}

/** task_52zcqqxn: a colleague or Autark ended or moved the task – each turn of its former owner on it hears it now. */
function tellRuns(t: TaskServiceImpl, dispatcher: NonNullable<RuntimeServices['dispatcher']>, task: Task, by: string): void {
  if (typeof dispatcher.tell !== 'function') return;
  let running: Array<{ agentId: string; runId: string }>;
  try { running = dispatcher.activity().filter(run => run.taskId === task.id && run.agentId !== by); } catch { return; }
  let now: Task | undefined;
  try { now = running.length ? t.repo.get(task.id) : undefined; } catch { return; } // no store to read: nothing to tell
  for (const run of running) {
    const owned = task.assigneeKind === 'agent' && task.assigneeId === run.agentId; // removed: the row is gone
    const taken: Taken | undefined = now ? takenFrom(now, run.agentId) : owned ? { by, how: 'removed', at: t.s.clock.now() } : undefined;
    if (!taken) continue; // not its own work, or it moved it itself
    const lost = () => t.s.log?.warn('the note that the task was taken did not reach the turn', { taskId: task.id, agentId: run.agentId, runId: run.runId });
    dispatcher.tell(run.agentId, run.runId, takenLine(t.s, now ?? task, taken), lost).catch((error: unknown) => {
      t.s.log?.warn('telling the task turn failed', { taskId: task.id, agentId: run.agentId, error: String(error) });
    });
    cutAfterGrace(t, dispatcher, task.id, run.agentId, run.runId);
  }
}

/** Konrad 02.12.2026: how long a turn may go on after the note that its task was taken away – then it is cut hard. */
export const TAKEN_GRACE_MS = 2 * 60_000;

/** After TAKEN_GRACE_MS the same run, still on the same task, is interrupted like a person's drop would; an ended run is left. */
function cutAfterGrace(t: TaskServiceImpl, dispatcher: NonNullable<RuntimeServices['dispatcher']>, taskId: string, agentId: string, runId: string): void {
  try {
    const handle = setTimeout(() => {
      try {
        const run = dispatcher.activity().find(item => item.agentId === agentId && item.runId === runId && item.taskId === taskId);
        if (!run) return; // the turn ended in time
        t.s.log?.warn('the turn on a taken task did not end in time – interrupting it', { taskId, agentId, runId });
        dispatcher.interrupt(run.agentId, run.conversationId).catch((error: unknown) => {
          t.s.log?.warn('interrupting the turn on a taken task failed', { taskId, agentId, error: String(error) });
        });
      } catch (error) {
        t.s.log?.warn('checking the turn on a taken task failed', { taskId, agentId, error: String(error) });
      }
    }, TAKEN_GRACE_MS);
    (handle as { unref?: () => void }).unref?.();
  } catch (error) {
    t.s.log?.warn('arming the grace check for a taken task failed', { taskId, agentId, error: String(error) });
  }
}
