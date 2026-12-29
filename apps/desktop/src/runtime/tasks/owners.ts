// Owner moves of tasks:
// - an archived agent's unfinished tasks go to its successor (tasks/give.ts): the agent named at archiving, else its next
//   active manager, else a manager of its space, else a company-wide one; with none left a task waits on the person;
// - the responsible manager owns work "team" could not place (tasks/give.ts pickOwner);
// - a person's Stop pauses a task (a wait on 'paused' with who stopped it); their line in its room, an answer, Resume or
//   giving it on ends the pause; a line of the one a task waits on opens it (onPersonLine). The person ending or removing
//   a task stops a turn still running on it; a colleague or Autark ending, removing or giving away an agent's task tells
//   its running turn (stopRuns), and one still running TAKEN_GRACE_MS later is interrupted hard.
// Owns: picking the successor / responsible manager and the pause rules.
// Never: archives agents (org/service.ts), finishes a task (but an archived agent's own face), or hands work to an archived agent.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { saidTitle } from '../../shared/text/plugin-label.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Agent } from '../../shared/model/org.ts';
import { ORIGINS } from '../../shared/model/origin.ts';
import { isFinished, isPaused, pausedWait, type Task } from '../../shared/model/tasks.ts';
import { DOUBLE_TEMPLATE, forUnnamedWork, isAssistant, isManager } from '../../shared/model/agent-kind.ts';
import { byId, depthOf } from '../../shared/model/org-chain.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import { isHumanActor, isPersonId } from '../../shared/model/people.ts';
import type { OrgService, RuntimeServices } from '../contracts.ts';
import type { TaskServiceImpl } from './service.ts';
import { addFacts, takeInHand } from './changes.ts';
import { giveTask, tell, tellBy, withdrawWait } from './give.ts';
import { takenFrom, takenLine, type Taken } from './taken.ts';
import { endPause, heldBy } from './depends.ts';
import { goesOn, stoodStill } from './givers.ts';
import { nameOf, noticeTitle } from './names.ts';
import { keepNotices } from './stop-notices.ts';
import { addAppNote } from '../agents/app-notes.ts';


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
 * Who picks up work nobody could be picked for: in a space, the manager the successor ranking prefers there; without one
 * (or none for that space) the person's personal manager (shared/text/manager-chat.ts managerAgent), else an assistant,
 * else the oldest top-level agent, else any active agent – a double only when it is the last one. Undefined only when there is no agent at all.
 */
export function responsibleManager(org: OrgView, spaceId?: string): Agent | undefined {
  const all = org.list();
  const manager = (spaceId ? rankedManagers(org, spaceId)[0] : undefined) ?? managerAgent(all);
  if (manager) return manager;
  const map = byId(all);
  const rank = (agent: Agent) => (isAssistant(agent) ? 0 : 1) * 2 + (depthOf(map, agent) ? 1 : 0);
  return [...forUnnamedWork(all.filter(agent => !agent.archivedAt))]
    .sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0];
}

/** Active managers ranked for a space: same space, no space, top-level elsewhere (shallow first within a rank). */
function rankedManagers(org: OrgView, space: string | undefined, exclude?: string): Agent[] {
  const all = org.list();
  const map = byId(all);
  return all
    .filter(agent => agent.id !== exclude && !agent.archivedAt && agent.template !== DOUBLE_TEMPLATE && isManager(agent, all))
    .map(agent => {
      const depth = depthOf(map, agent);
      const rank = space && agent.spaceId === space ? 0 : !agent.spaceId ? 1 : depth === 0 ? 2 : 3;
      return { agent, rank, depth };
    })
    .filter(entry => entry.rank < 3) // a sub-manager of another space is not responsible here
    .sort((a, b) => a.rank - b.rank || a.depth - b.depth || a.agent.createdAt - b.agent.createdAt || a.agent.id.localeCompare(b.agent.id))
    .map(entry => entry.agent);
}

/** An agent's task for its own face and voice (org/own-face.ts): nobody else can do it, so it ends with its agent. */
const isOwnFace = (task: Task) => task.origin?.source === ORIGINS.faceAndVoice.source && task.origin.label === ORIGINS.faceAndVoice.label;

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
      if (isOwnFace(task)) { t.finish(task.id, { status: 'dropped', summary: `Its agent ${gone.name} was archived`, quiet: true }, SYSTEM_ID); continue; }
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
  withdrawWait(t.s, task);
  const left = t.mutate(task.id, (draft) => {
    draft.status = 'waiting';
    draft.waitingOn = { on: 'who', who: HUMAN_ID, why, since: t.s.clock.now() };
    addFacts(draft, [`${previous} was archived; no manager could take this over.`]);
  });
  t.emit(left);
  tell(t.s, HUMAN_ID, { kind: 'blocker', title: noticeTitle(task), body: why, taskId: task.id }, 'always');
  stoodStill(t, left, HUMAN_ID, `has no owner any more: ${previous} was archived and no manager could take it over. It waits on ${nameOf(t.s, HUMAN_ID)}.`); // the person just heard it
}

/** The person stopped the work, or Autark did (`why`): a wait on 'paused' (who stopped it), quiet 'Paused' line; whoever gave it hears it. Undefined when nothing changed. */
export function pauseTask(t: TaskServiceImpl, id: string, by: string, why?: string): Task | undefined {
  const before = t.require(id);
  if (isFinished(before.status) || isPaused(before)) return undefined;
  const since = t.s.clock.now();
  return t.s.db.tx(() => { // whole or not at all: a pause that kept its wake would start the task again
    const task = t.mutate(id, (draft) => {
      draft.status = 'waiting';
      draft.waitingOn = { ...pausedWait(by === SYSTEM_ID ? HUMAN_ID : by, since), ...heldBy(before) };
      takeInHand(draft, by, since);
    });
    keepNotices(t.s, id);
    if (before.assigneeId) t.s.wakes.cancel(before.assigneeId, { taskId: id });
    withdrawWait(t.s, before);
    t.line(task, { type: 'note', text: `Paused: ${excerpt(task.title, 60)}`, details: { taskId: id, status: task.status } }, by);
    stoodStill(t, task, by, `was paused: ${why ?? `${nameOf(t.s, by)} stopped it`}. It goes on when ${nameOf(t.s, HUMAN_ID)} says so.`);
    return task;
  });
}

/** Ends a pause: open again, its owner hears it and goes on – or waits on its tasks again. Undefined when not paused. */
export function resumeTask(t: TaskServiceImpl, id: string, by: string): Task | undefined {
  const before = t.require(id);
  if (!isPaused(before)) return undefined;
  const now = t.s.clock.now();
  const task = t.mutate(id, (draft) => {
    endPause(t.repo, draft, now);
    draft.ledger = { ...draft.ledger, movedAt: now };
    takeInHand(draft, by, now);
  });
  goesOn(t, task);
  t.line(task, { type: 'note', text: `Resumed: ${excerpt(task.title, 60)}`, details: { taskId: id, status: task.status } }, by);
  if (task.status === 'open' && task.assigneeKind === 'agent' && task.assigneeId && by !== task.assigneeId) {
    tellBy(t.s, by, task.assigneeId, { reason: 'task', taskId: id, note: `${nameOf(t.s, by)} resumed my task ${saidTitle(task.createdBy, task.title, 120)}.` });
  }
  return task;
}

/**
 * 'message.created': a typed line of the person (or a colleague) in a task's room ends the pause they set on that task and
 * its parts; an answer resumes only the task its ask belongs to, wherever it was given. A line in a chat resumes nothing –
 * no task lives there. A scheduled or quiet line changes nothing. (Their line ends no wait of agent work on them: delivering
 * it wakes the owner with the task, chat/delivery-route.ts.)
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
 * change hears nothing of its own change. A turn cut here, now or after its grace, was not stopped by a person: it says so
 * (interrupt's `taken`), so a server it left running on a done task goes on (tasks/ownership.ts afterTurn).
 * `parts`: the to-dos that end with their quest. Nobody would tell a split part at work on one of them, so it stops too.
 */
export function stopRuns(t: TaskServiceImpl, task: Task, by: string, parts: readonly Task[] = []): void {
  const dispatcher = t.s.dispatcher;
  if (typeof dispatcher?.activity !== 'function') return;
  if (!isHumanActor(by)) { tellRuns(t, dispatcher, task, by); return; }
  let running: Array<{ agentId: string; conversationId?: string }>;
  for (const { id } of [task, ...parts]) {
    try { (t.s as Partial<Pick<RuntimeServices, 'splits'>>).splits?.stop({ taskId: id }, by, undefined, true); } catch (error) { t.s.log?.warn('stopping the task\'s splits failed', { taskId: id, error: String(error) }); }
  }
  try { running = dispatcher.activity().filter(run => run.taskId === task.id); } catch { return; }
  for (const run of running) {
    dispatcher.interrupt(run.agentId, run.conversationId, true).catch((error: unknown) => {
      t.s.log?.warn('stopping the task turn failed', { taskId: task.id, agentId: run.agentId, error: String(error) });
    });
  }
}

/** task_52zcqqxn: a colleague or Autark ended or moved the task – each turn of its former owner on it hears it now. */
function tellRuns(t: TaskServiceImpl, dispatcher: NonNullable<RuntimeServices['dispatcher']>, task: Task, by: string): void {
  let running: Array<{ agentId: string; runId: string }>;
  try { running = dispatcher.activity().filter(run => run.taskId === task.id && run.agentId !== by); } catch { return; }
  let now: Task | undefined;
  try { now = running.length ? t.repo.get(task.id) : undefined; } catch { return; } // no store to read: nothing to tell
  for (const run of running) {
    const owned = task.assigneeKind === 'agent' && task.assigneeId === run.agentId; // removed: the row is gone
    const taken: Taken | undefined = now ? takenFrom(now, run.agentId) : owned ? { by, how: 'removed', at: t.s.clock.now() } : undefined;
    if (!taken) continue; // not its own work, or it moved it itself
    const lost = () => t.s.log?.warn('the note that the task was taken did not reach the turn', { taskId: task.id, agentId: run.agentId, runId: run.runId });
    if (!addAppNote(run.runId, takenLine(t.s, now ?? task, taken), lost)) lost(); // an app note, never a person's line (CEO 19.12.2026)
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
        dispatcher.interrupt(run.agentId, run.conversationId, true).catch((error: unknown) => {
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
