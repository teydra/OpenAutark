// TaskService ("simplified Asana", Quests round 20.11.2026): one task model – a quest holds to-dos (one level), a to-do
// is one thing one owner does; the person's work is a to-do owned by 'human' (or a colleague's per_… id). Tasks are rows
// of their own and never live in a chat (rebuild tasks P2, 30.11.2026): a task's work happens in its own room (tasks/thread.ts),
// where it came from is its origin. Four stored states: open,
// waiting, done, dropped; "working" is a live run on it (TaskView.running). Writes: create (tasks/create.ts), update
// (fields, its time, its quest, a wait set or ended, facts), give (tasks/give.ts), finish (done or dropped,
// with a result – a quest's end ends its open to-dos, tasks/quests.ts), pause / resume (the person's Stop), remove.
// Nothing plans a look: who hears of a change hears it at once (tasks/lifecycle.ts), and an agent's own "look again
// later" is a reminder (schedules). Human widget flows live in tasks/human.ts; owner moves (archived agents, pause) in
// tasks/owners.ts. "Only me" (Task.private, owner 20.11.2026) hides nothing: it marks a task the person does themselves –
// an agent never gives it to an agent or ends it (onlyMeLine); everyone reads it as any other.
// Owns: every write to `tasks`/`tasks_fts` and the task events.
// Never: shows unverified work as verified, stores "working", or keeps a second copy of the task text outside its row.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { UiBlock } from '../../shared/blocks/catalog.ts';
import type { Message, StatusLine } from '../../shared/model/chat.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { giverOf, isFinished, type CreateTaskInput, type Task, type TaskFilter, type TaskResult, type TaskView, type TaskWait, type TaskWatch } from '../../shared/model/tasks.ts';
import { nextRepeat } from '../../shared/model/repeat.ts';
import type { DesktopTick } from '../../shared/model/task-check.ts';
import type { RuntimeServices, TaskService } from '../contracts.ts';
import { ActivityTracker } from '../chat/activity.ts';
import { sharedTitleFor } from '../chat/titles.ts';
import { TaskRepo } from './repo.ts';
import { HumanTodos } from './human.ts';
import { keepEarlier } from './earlier-ask.ts';
import { handOver, onPersonLine, pauseTask, resumeTask } from './owners.ts';
import { TaskLifecycle } from './lifecycle.ts';
import { prepareWidget, settleRing } from './timers.ts';
import { dayZone } from '../day/clock.ts';
import { createTask, type CreateOptions } from './create.ts';
import { RunCostRepo } from '../store/run-cost.ts';
import { isHumanActor, isPersonId } from '../../shared/model/people.ts';
import { applyDepends, checkDepends, checkLoop, comesAfter, endPause } from './depends.ts';
import { answerByReply } from './reply-answer.ts';
import { giveTask, receiverOf, setGivenRoute, type GiveInput } from './give.ts';
import { addFacts, recordChange, takeInHand } from './changes.ts';
import { checkKind, checkMove, checkReopen, makeQuest } from './quests.ts';
import { dropThread, threadEvent } from './thread.ts';
import type { Effort } from '../../shared/model/providers.ts';
import '../contracts/people.ts';
import { nameOf } from './names.ts';
import { agentsWord, newResult, type NewResult } from './result-again.ts';
import type { Spent } from '../../shared/model/tasks.ts';


export type TaskDeps = Pick<RuntimeServices, 'db' | 'bus' | 'clock' | 'chats' | 'wakes'>
  & Partial<Pick<RuntimeServices, 'org' | 'scheduler' | 'notifications' | 'log' | 'dispatcher' | 'catalog' | 'people' | 'settings' | 'decisions' | 'ownership'>>;

/** A wait as a caller gives it (since is set here). */
export type WaitInput = Omit<TaskWait, 'since'>;

/**
 * What update() takes: the fields, its time (`at`/`minutes`, null clears), its quest (`parentId`, null takes it out), its
 * kind, a wait (status 'waiting' + waitingOn) or its end (status 'open') and a fact.
 */
export type TaskPatch = Partial<Pick<Task, 'title' | 'notes' | 'priority' | 'doneWhen' | 'sort' | 'widget' | 'dependsOn' | 'status' | 'private' | 'kind'>>
  & { at?: number | null; minutes?: number | null; parentId?: string | null; waitingOn?: WaitInput; fact?: string; facts?: string[] }
  & { repeat?: string | null; repeatFrom?: number; watch?: TaskWatch | null; hidden?: boolean }; // runtime callers: how it repeats, what it watches (null ends it), whether a person's list leaves it out

/** What finish() takes. */
export interface FinishInput {
  status: 'done' | 'dropped';
  summary: string;
  evidence?: TaskResult['evidence'];
  alsoHandled?: string[];
  followUps?: TaskResult['followUps'];
  quiet?: boolean;
  answer?: unknown;
}

/**
 * What "Only me" (Task.private) means for an agent, in its own words (owner 20.11.2026: the to-do needs the person; nothing
 * of it is hidden): it never goes to an agent and an agent never closes it. `held`: the "Only me" to-do a quest still holds.
 */
export function onlyMeLine(held?: string): string {
  return `${held ? `This quest still holds "${held}", which is` : 'This is'} the person's own ("Only me"): they do it and close it themselves. `
    + 'I help around it – notes, a reminder, its quest, a time – and it stays theirs.';
}

const FIELDS = new Set<string>(['title', 'notes', 'priority', 'doneWhen', 'sort', 'widget', 'private', 'kind']);
/** Fields a patch clears with null. */
const CLEARABLE = ['at', 'minutes'] as const;

export class TaskServiceImpl implements TaskService {
  readonly s: TaskDeps;
  readonly repo: TaskRepo;
  private readonly activity: ActivityTracker;
  private readonly human: HumanTodos;
  readonly life: TaskLifecycle; // read by tasks/create.ts
  private readonly offs: Array<() => void>;

  constructor(deps: TaskDeps) {
    this.s = deps;
    this.repo = new TaskRepo(deps.db);
    this.activity = new ActivityTracker(deps.bus, (tasks) => {
      for (const id of tasks) { const task = this.repo.get(id); if (task) this.emit(task); } // "Working" follows the live run
    });
    this.human = new HumanTodos(this);
    this.life = new TaskLifecycle(this);
    this.offs = [
      deps.bus.on('agent.removed', ({ id }) => handOver(this, id)),
      deps.bus.on('message.created', message => onPersonLine(this, message)),
      deps.bus.on('message.created', message => answerByReply(this, message)), // a typed reply answers the ask it replies to
    ];
  }

  // ------------------------------------------------------------- queries

  list(filter: TaskFilter = {}): TaskView[] { return this.views(this.repo.list(filter)); }
  todos(limit = 50, personId?: string): TaskView[] { return this.views(this.repo.todos(limit, personId)); }
  openFor(agentId: string): TaskView[] { return this.views(this.repo.openFor(agentId)); }

  get(id: string): TaskView | undefined {
    const task = this.repo.get(id);
    return task ? this.views([task])[0] : undefined;
  }

  // ------------------------------------------------------------- writes

  create(input: CreateTaskInput & { createdBy: string }, options: CreateOptions = {}): TaskView {
    return createTask(this, input, options);
  }

  /**
   * New work for `to` ("me", "team", an agent, the person or a colleague by id). "team": row first, owner after (owner
   * 07.12.2026) – the task is stored at once as a 'team' row (`team` narrows its placing to that team's agents) and the
   * watcher places it (tasks/give.ts placeTask); whoever wants the owner in its answer awaits `placed`. `route` is what
   * the work needs from its first turn on (for "team": the caller's, once placed).
   */
  async createTo(input: Omit<CreateTaskInput, 'assigneeKind' | 'assigneeId'> & { createdBy: string }, to: string, options: CreateOptions & { route?: GiveInput['route'] } = {}): Promise<TaskView> {
    const receiver = receiverOf(to, input.createdBy);
    if (receiver.kind === 'team') {
      const view = this.create({ ...input, assigneeKind: 'team' }, options);
      void this.s.ownership?.place?.(view.id); // made here, placed here
      return view;
    }
    const owner = receiver.kind === 'agent' ? { assigneeKind: 'agent' as const, assigneeId: receiver.id } : { assigneeKind: 'human' as const, ...(receiver.id ? { assigneeId: receiver.id } : {}) };
    const view = this.create({ ...input, ...owner }, options);
    if (receiver.kind === 'agent') setGivenRoute(this.s, receiver.id, view.id, options.route, input.createdBy);
    return view;
  }

  /**
   * A 'team' row once the watcher placed it (row first, owner after): waits for its placing on this PC – the router's
   * pick, a few seconds, on a busy PC up to about 90 – and returns the task as it stands; with `route`, the effort its new agent owner works at.
   */
  async placed(id: string, route?: GiveInput['route'], by?: string): Promise<TaskView | undefined> {
    try { await this.s.ownership?.place?.(id); } catch (error) { this.s.log?.warn('placing a task failed', { taskId: id, error: String(error) }); }
    const task = this.repo.get(id);
    if (task?.assigneeKind === 'agent' && task.assigneeId) setGivenRoute(this.s, task.assigneeId, id, route, by ?? giverOf(task));
    return task ? this.views([task])[0] : undefined;
  }

  /**
   * Changes fields; status 'waiting' with waitingOn sets (or refreshes) a wait, status 'open' ends it (a pause too) – and
   * a person's 'open' on finished work reopens it (a to-do of a closed quest only with its quest). `fact` adds one
   * line and counts as a move. A timer widget's time is the to-do's `at`.
   */
  update(id: string, patch: TaskPatch, by: string, rev?: number): TaskView {
    const current = this.require(id);
    if (patch.widget && current.assigneeKind === 'human') {
      const armed = prepareWidget(patch.widget, this.s.clock.now(), by, dayZone(this.s));
      patch = { ...patch, widget: armed.widget, ...(armed.at !== undefined && (patch.at === undefined || armed.deadline) ? { at: armed.at } : {}) };
    }
    if (patch.status !== undefined && isFinished(current.status)) {
      if (patch.status !== 'open' || !isHumanActor(by)) throw new WorkforceError('conflict', 'This task is finished; new work is a new task (tasks.save).', { details: { taskId: id } });
      checkReopen(this, current);
    }
    if (patch.status === 'waiting' && !patch.waitingOn && current.status !== 'waiting') throw new WorkforceError('bad_request', 'A wait says what it waits on (waitingOn).');
    if (patch.parentId !== undefined && patch.parentId !== (current.parentId ?? null)) checkMove(this, current, patch.parentId);
    if (patch.kind !== undefined) checkKind(this, { ...current, ...(patch.parentId !== undefined ? { parentId: patch.parentId ?? undefined } : {}) }, patch.kind);
    const parent = patch.parentId === undefined ? current.parentId : patch.parentId ?? undefined;
    const after = patch.dependsOn ? checkDepends(this.repo, id, parent, patch.dependsOn) : undefined;
    const now = this.s.clock.now();
    const task = this.mutate(id, draft => {
      const fields = draft as unknown as Record<string, unknown>;
      for (const key of Object.keys(patch)) if (FIELDS.has(key)) fields[key] = (patch as Record<string, unknown>)[key];
      for (const key of CLEARABLE) if (patch[key] === null) delete draft[key]; else if (patch[key] !== undefined) draft[key] = patch[key]!;
      if (draft.private === false) delete draft.private;
      if (patch.parentId !== undefined) { if (patch.parentId === null) delete draft.parentId; else draft.parentId = patch.parentId; }
      let moved = draft.notes !== current.notes || draft.title !== current.title || draft.doneWhen !== current.doneWhen;
      if (patch.fact?.trim()) {
        const fact = patch.fact.trim();
        draft.ledger = { ...draft.ledger, facts: [...(draft.ledger.facts ?? []).filter((item) => item !== fact), fact].slice(-20) };
        moved = true;
      }
      if (patch.facts !== undefined) draft.ledger = { ...draft.ledger, facts: patch.facts.slice(-20) }; // a runtime caller's whole list
      if (patch.repeat !== undefined) {
        draft.ledger = { ...draft.ledger, repeat: patch.repeat ?? undefined };
        if (draft.widget?.type === 'timer') draft.widget = { ...draft.widget, repeat: patch.repeat ?? undefined }; // the card shows the same word
      }
      if (patch.watch !== undefined) draft.ledger = { ...draft.ledger, watch: patch.watch ?? undefined };
      if (patch.hidden !== undefined) draft.ledger = { ...draft.ledger, hidden: patch.hidden || undefined };
      if (draft.assigneeKind === 'human') keepEarlier(current, draft);
      if (draft.at !== current.at || draft.ledger.repeat !== current.ledger.repeat) {
        // a new time or word starts a new series ("Later" hands the old one on) and is the note of whoever set it (tasks/due.ts)
        const { timeSet: _old, ...ledger } = draft.ledger;
        draft.ledger = { ...ledger, repeatFrom: patch.repeatFrom, ...(draft.at !== undefined || ledger.repeat ? { timeSet: { by, at: now } } : {}) };
      }
      if (patch.status === 'waiting') {
        const wait = patch.waitingOn ?? current.waitingOn!;
        const same = current.status === 'waiting' && current.waitingOn?.on === wait.on && current.waitingOn.who === wait.who;
        draft.status = 'waiting';
        draft.waitingOn = { ...wait, since: same ? current.waitingOn!.since : now }; // a refreshed wait keeps when it began
        moved = true;
      } else if (patch.status === 'open' && current.status !== 'open') {
        endPause(this.repo, draft, now); // open again – a Stop ends as with resume(): what it waited on still holds
        delete draft.completedAt;
        if (isFinished(current.status)) delete draft.result; // open again claims no result; thread and change log keep it
        if (isFinished(current.status)) addFacts(draft, [`Reopened by ${nameOf(this.s, by)}.`]);
        moved = true;
      } else if (patch.waitingOn && draft.status === 'waiting') {
        draft.waitingOn = { ...patch.waitingOn, since: draft.waitingOn?.since ?? now };
      }
      // 24.11.2026 (Demo Workshop, task_1rv87q8g): the Developer the Reviewer waited on set the wait to "Reviewer: round 2" –
      // a wait on the owner itself, which wakes nobody; the task stood 6 min. Whoever hands a wait back to its agent owner ends it.
      if (draft.status === 'waiting' && draft.waitingOn?.on === 'who' && draft.assigneeKind === 'agent' && draft.waitingOn.who === draft.assigneeId && by !== draft.assigneeId) {
        draft.status = 'open';
        delete draft.waitingOn;
        moved = true;
      }
      if (after) applyDepends(this.repo, draft, after, now);
      if (patch.dependsOn || patch.waitingOn || patch.parentId) checkLoop(this.repo, id, draft.parentId, comesAfter(draft)); // a throw here stores nothing
      if (moved) draft.ledger = { ...draft.ledger, movedAt: now };
      recordChange(draft, current, by, 'update', now); // the change log (tasks/changes.ts): the person's "Undo"
    }, rev);
    const view = this.emit(task);
    if (task.parentId && task.parentId !== current.parentId) makeQuest(this, this.require(task.parentId)); // only once the move stands, as on create
    for (const quest of new Set([current.parentId, task.parentId])) { // a to-do that came or went changes its quest's view
      if (quest && current.parentId !== task.parentId) { const fresh = this.repo.get(quest); if (fresh) this.emit(fresh); }
    }
    this.life.changed(current, task, by);
    return task.kind === 'quest' && isFinished(current.status) ? this.views([this.require(id)])[0] : view; // its to-dos reopened after `view`
  }

  /**
   * Gives task `id` to `to` ("me", "team", an agent, the person or a colleague by id); "team" stores it as a 'team' row
   * the watcher places (row first, owner after – await `placed` for its owner). An agent
   * never gives an "Only me" task to an agent or the team (onlyMeLine) – the person does that themselves if they want to.
   */
  async give(id: string, to: string, by: string, input: { note?: string; effort?: Effort; fact?: string } = {}): Promise<TaskView> {
    const task = this.require(id);
    const route = input.effort ? { effort: input.effort } : undefined;
    const receiver = receiverOf(to, by);
    if (task.private && receiver.kind !== 'human' && !isHumanActor(by)) throw new WorkforceError('conflict', onlyMeLine(), { details: { taskId: id } });
    const give: GiveInput = { ...(input.note ? { note: input.note } : {}), ...(route ? { route } : {}), ...(input.fact ? { fact: input.fact } : {}) };
    const given = giveTask(this, id, receiver, by, give);
    if (receiver.kind === 'team') void this.s.ownership?.place?.(id); // given here, placed here
    return given;
  }

  /**
   * Ends a task: done with what came out, or dropped with why (a quest takes its open to-dos along). A finished task comes
   * back as it is. An agent never ends an "Only me" task, nor a quest that still holds an open one (onlyMeLine).
   */
  finish(id: string, input: FinishInput, by: string): TaskView {
    const publish = this.writeFinish(this.require(id), input, by);
    return publish();
  }

  /** BEGIN IMMEDIATE holds the displayed occurrence through the revision-checked save. Publish only after COMMIT. */
  tickDesktop(row: DesktopTick, by: string, readOn?: string): TaskView {
    const { publish, post } = this.s.db.tx(() => {
      const before = this.require(row.id);
      const { input, post } = this.human.prepareTick(before, row, by, readOn);
      return { publish: this.writeFinish(before, input, by, true), post };
    });
    const view = publish();
    post?.();
    return view;
  }

  /** A locked row is the exact snapshot just checked. Other callers keep their usual reload at mutate(). */
  private writeFinish(before: Task, input: FinishInput, by: string, locked = false): () => TaskView {
    const id = before.id;
    if (isFinished(before.status)) return () => this.views([before])[0];
    if (!input.summary?.trim()) throw new WorkforceError('bad_request', 'Finishing a task needs a summary.');
    const human = isHumanActor(by);
    const kept = human || by === SYSTEM_ID ? undefined : before.private ? before : this.repo.children(id).find((todo) => todo.private && !isFinished(todo.status));
    if (kept) throw new WorkforceError('conflict', onlyMeLine(kept === before ? undefined : kept.title), { details: { taskId: kept.id } });
    const save = (change: (draft: Task) => void) => locked ? this.saveChange(before, change) : this.mutate(id, change);
    if (input.status === 'done' && before.ledger.repeat && before.at !== undefined && before.kind !== 'quest') {
      const now = this.s.clock.now();
      const checks = (input.evidence ?? []).filter((item) => item.kind === 'check').map((item) => ` · ${item.label}: ${item.passed === undefined ? 'noted' : item.passed ? 'passed' : 'failed'}${item.ref?.trim() ? ` (${item.ref.trim()})` : ''}`);
      const note = () => this.line(before, { type: 'note', text: `Round done: ${input.summary.trim()}${checks.join('')}`, details: { taskId: id, round: (before.ledger.doneCount ?? 0) + 1, ...(isPluginAuthor(by) ? { plugin: by } : {}) } }, by);
      if (!locked) note(); // keep the existing order for shared callers
      const task = save(draft => this.nextRound(draft, input, now, by));
      return () => {
        if (locked) note();
        return this.emit(task);
      };
    }
    const named = input.status === 'dropped' && by !== before.assigneeId && by !== HUMAN_ID && by !== SYSTEM_ID;
    const summary = named ? `Dropped by ${nameOf(this.s, by)}: ${input.summary.trim()}` : input.summary.trim();
    // whose words the summary holds: a plugin's own, or those its quest closed with (quests.ts closeTodos)
    const plugin = isPluginAuthor(by) ? by : by === SYSTEM_ID && before.parentId ? this.repo.get(before.parentId)?.result?.plugin : undefined;
    const now = this.s.clock.now();
    const task = save(draft => {
      draft.status = input.status;
      draft.result = {
        summary, evidence: input.evidence ?? [], verification: human ? 'reported_by_human' : agentsWord(input.status, input.evidence ?? []),
        ...(input.alsoHandled?.length ? { alsoHandled: input.alsoHandled } : {}), ...(input.followUps?.length ? { followUps: input.followUps } : {}),
        ...(input.answer !== undefined ? { answer: input.answer } : {}), ...(input.quiet ? { quiet: true as const } : {}), ...(plugin ? { plugin } : {}),
      };
      draft.completedAt = now;
      delete draft.waitingOn;
      recordChange(draft, before, by, 'finish', now);
    });
    return () => {
      const view = this.emit(task);
      this.life.finished(task, by, before);
      return task.kind === 'quest' ? this.views([this.require(id)])[0] : view; // its to-dos ended after `view`
    };
  }

  /** Another result for a task that ended, by the one who ended it (tasks/result-again.ts). */
  newResult(id: string, input: NewResult, by: string): TaskView { return newResult(this, id, input, by); }

  /**
   * "Done" on a repeating task ends this round, not the task: a person's to-do moves to its next time (an agent's task
   * moved when it woke its owner, tasks/due.ts). Dropping it, or repeat "", ends it. The round's summary and checks stay
   * as one quiet line in the thread – the row itself keeps no result.
   */
  private nextRound(draft: Task, input: FinishInput, now: number, by: string): void {
    if (draft.assigneeKind === 'human') {
      const from = draft.ledger.repeatFrom ?? draft.at!;
      draft.at = nextRepeat(draft.ledger.repeat!, from, Math.max(now, draft.at!), dayZone(this.s));
      draft.ledger.repeatFrom = draft.ledger.repeat === 'monthly' ? from : undefined; // the anchor day: 31 January is back on 31 March
      if (draft.widget?.type === 'timer') draft.widget = { ...draft.widget, at: new Date(draft.at).toISOString() };
    }
    draft.ledger = { ...draft.ledger, doneCount: (draft.ledger.doneCount ?? 0) + 1, movedAt: now, ...(input.answer !== undefined ? { answeredAt: now } : {}) };
    takeInHand(draft, by, now);
  }

  /** The person's Stop: a wait on 'paused' (who stopped it) until they or its owner move it on. */
  pause(id: string, by: string, why?: string): TaskView {
    const task = pauseTask(this, id, by, why);
    return task ? this.emit(task) : this.views([this.require(id)])[0];
  }

  /** Ends a pause: the task is open again and its owner hears it. */
  resume(id: string, by: string): TaskView {
    const task = resumeTask(this, id, by);
    return this.emit(task ?? this.require(id));
  }

  remove(id: string, by: string): void {
    const task = this.require(id);
    const parts = this.repo.children(id); // its to-dos go with it (ON DELETE CASCADE)
    this.repo.delete(id, this.s.clock.now());
    this.life.removed(task, by, parts);
    for (const gone of [task, ...parts]) dropThread(this.s, gone.id); // its room goes with it, and each part's thread from before one log (P4)
    this.s.bus.emit('task.removed', { id, ...(task.conversationId ? { conversationId: task.conversationId } : {}) });
    if (task.parentId) { const parent = this.repo.get(task.parentId); if (parent) this.emit(parent); }
  }

  // ------------------------------------------------------------- human flows (tasks/human.ts)

  ingestBlocks(message: Message, blocks: UiBlock[], indexes?: number[]): TaskView[] { return this.human.ingestBlocks(message, blocks, indexes); }
  answer(input: Parameters<TaskService['answer']>[0]): TaskView | undefined { return this.human.answer(input); }
  snooze(ref: string | { messageId: string; blockIndex: number }, until: number): TaskView { return this.human.snooze(ref, until); }
  stopRepeating(id: string, by: string): TaskView { return this.human.stopRepeating(id, by); }

  // ------------------------------------------------------------- shared internals

  require(id: string): Task {
    const task = this.repo.get(id);
    if (!task) throw new WorkforceError('not_found', 'Task not found.', { details: { taskId: id } });
    return task;
  }

  /** Load → change → save with rev check. Throws `conflict` when someone else wrote first. */
  mutate(id: string, change: (draft: Task) => void, expectedRev?: number): Task {
    const current = this.require(id);
    if (expectedRev !== undefined && expectedRev !== current.rev) {
      throw new WorkforceError('conflict', 'The task changed meanwhile. Reload and try again.', { details: { taskId: id, rev: current.rev } });
    }
    return this.saveChange(current, change);
  }

  private saveChange(current: Task, change: (draft: Task) => void): Task {
    const draft: Task = structuredClone(current);
    change(draft);
    draft.rev = current.rev + 1;
    draft.updatedAt = this.s.clock.now();
    settleRing(draft, current, draft.updatedAt); // a time set that came already counts as rung (tasks/timers.ts)
    if (!this.repo.save(draft, current.rev)) {
      throw new WorkforceError('conflict', 'The task changed meanwhile. Reload and try again.', { details: { taskId: current.id } });
    }
    return draft;
  }

  emit(task: Task): TaskView {
    const view = this.views([task])[0];
    this.s.bus.emit('task.upserted', view);
    return view;
  }

  /** True while a turn runs on this task (the live activity) – with `agentId`, a turn of that agent. */
  isRunning(id: string, agentId?: string): boolean { return this.activity.running(id, agentId); }

  /** To-dos, progress, chat title, whether a turn runs on it and what it used so far (taskViews). */
  views(tasks: Task[]): TaskView[] {
    return taskViews(this.repo, (conversationId?: string) => conversationId ? sharedTitleFor(this.s, conversationId) : '', id => this.activity.running(id), tasks,
      ids => new RunCostRepo(this.s.db).taskSpent(ids));
  }

  /** Quiet event line about a task in its room (tasks/thread.ts) – every task; a to-do of a quest's in the quest's (P4). */
  line(task: Task, line: StatusLine, by: string): void {
    threadEvent({ ...this.s, tasks: this }, task.id, line, by);
  }

  dispose(): void {
    this.activity.dispose();
    for (const off of this.offs) off();
  }
}

// Task → TaskView: steps and progress, the chat's title as the owner sees it, whether a turn runs on it, what it used so far.
export function taskViews(
  repo: TaskRepo, titleOf: (conversationId?: string) => string, running: (taskId: string) => boolean, tasks: Task[],
  spentOf: (taskIds: string[]) => Map<string, Spent> = () => new Map(),
): TaskView[] {
  const steps = repo.childrenOf(tasks.map(t => t.id));
  const spent = spentOf(tasks.map(t => t.id));
  const titles = new Map<string, string>();
  return tasks.map(task => {
    const own = steps.get(task.id) ?? [];
    const chat = task.conversationId;
    if (chat && !titles.has(chat)) titles.set(chat, titleOf(chat));
    return {
      ...task, steps: own,
      progress: { done: own.filter(step => step.status === 'done').length, total: own.length },
      conversationTitle: chat ? titles.get(chat) ?? '' : '',
      running: running(task.id),
      ...(spent.has(task.id) ? { spent: spent.get(task.id) } : {}),
    };
  });
}
