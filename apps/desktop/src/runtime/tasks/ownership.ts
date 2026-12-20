// Who has a task, beside its time (tasks/due.ts):
//  - a 'team' row gets its owner (row first, owner after – place, tasks/give.ts placeTask: the router's pick), at once where
//    it was made or given; one that stays without is placed by the PC whose turn it is (tasks/due.ts);
//  - an archived agent's unfinished work goes to its successor (tasks/owners.ts handOver), also for rows that arrive later;
//  - after an owner's turn on its task: the person's Stop pauses it, a cut-off turn goes on now; an outage plans nothing
//    here – the turn's own wake went back and the dispatcher's gate holds it until an account can run it; every other
//    turn meets the brake and the done check (brakeOrNudge, 16.12.2026); after every priced turn on it, its own or a
//    split part's, its cost so far goes out and the spend limit may pause it (spentCheck, 16.12.2026);
//  - at start (recover): the tasks and chats whose turn was cut off woken, waits on finished tasks ended, the install
//    receipt, and every open ask of an agent that has no line given its line (human.ts postAsk) – an ask always has one.
// Where: an agent's tasks on the PC it runs on (devices/sync/home.ts).
// Owns: that. Never: calls a model (except the owner pick), sets a time or wakes a paused task.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { isFinished, isPaused, type Task } from '../../shared/model/tasks.ts';
import { aiOf } from '../../shared/model/system.ts';
import { spentText } from '../../shared/text/run-cost.ts';
import type { OwnershipService, RuntimeServices } from '../contracts.ts';
import { homeElsewhere, isSeat } from '../devices/sync/home.ts';
import { installReceipt, wakeInstaller } from '../system/install-record.ts';
import { causeOf, type RestartCause, restartNote } from '../agents/restart-note.ts';
import { AUTOMATIC_REASONS } from '../agents/dispatch-groups.ts';
import { isOutage } from '../agents/outages.ts';
import { KvRepo } from '../store/kv.ts';
import { backgroundRunning, recoverBackground, stopBackgroundOf } from '../tools/builtin/command.ts';
import { approvalIdOf } from './approval-todo.ts';
import { recoverDepends } from './depends.ts';
import { placeTask, tell } from './give.ts';
import { stoodStill } from './givers.ts';
import { postAsk } from './human.ts';
import { handOver } from './owners.ts';
import type { TaskServiceImpl } from './service.ts';

export type TurnInput = Parameters<OwnershipService['afterTurn']>[0];

/** The brake and the done check (brakeOrNudge). */
export const BRAKE_TURNS = 20;
export const BRAKE_SAME = 3;
export const NUDGES = 3;
const BRAKE_NS = 'task_brake';
const SPENT_NS = 'task_spent_usd'; // per task: up to which dollar multiple of the spend limit it has been asked (spentCheck)
type Brake = { turns: number; same: number; last: string; nudges: number };

/** Why a run the start found cut off was cut: a restart unless its error says another cause (a stall, a limit). */
function cutCause(error: string | undefined): RestartCause {
  const cause = error ? causeOf(error) : 'restart';
  return cause === 'error' ? 'restart' : cause;
}

export type OwnershipDeps = Pick<RuntimeServices, 'tasks' | 'wakes' | 'chats' | 'clock' | 'db' | 'bus' | 'org' | 'settings'>
  & Partial<Pick<RuntimeServices, 'log' | 'accounts' | 'catalog' | 'host' | 'runs' | 'paths' | 'notifications' | 'people' | 'devices' | 'dispatcher'>>;

export class TaskOwnership implements OwnershipService {
  private readonly s: OwnershipDeps;
  private off: (() => void) | undefined;
  /** The 'team' rows being placed now, each with its one running placing (place). */
  private readonly placing = new Map<string, Promise<void>>();

  constructor(deps: OwnershipDeps) { this.s = deps; }

  private get t(): TaskServiceImpl { return this.s.tasks as unknown as TaskServiceImpl; }

  afterTurn(input: TurnInput): void {
    const task = this.t.repo.get(input.taskId);
    if (!task || isFinished(task.status) || task.assigneeKind !== 'agent' || task.assigneeId !== input.agentId) return; // another agent's turn changes nothing
    if (input.outcome === 'stopped') { this.t.pause(task.id, HUMAN_ID); return; }
    if (isPaused(task)) return;
    const now = this.s.clock.now();
    if (input.progressed) this.t.emit(this.t.mutate(task.id, (draft) => { draft.ledger = { ...draft.ledger, movedAt: now }; }));
    if (input.outcome === 'interrupted' && !this.s.wakes.list(input.agentId).some(w => w.taskId === task.id && w.claimedAt !== undefined)) tell(this.s, task.assigneeId!, { reason: 'retry', taskId: task.id, note: restartNote({ cause: 'cut', on: excerpt(task.title, 60) }) });
    else if (input.outcome !== 'interrupted' && !isOutage(input.outcome)) this.brakeOrNudge(task.id, input);
  }

  /**
   * 16.12.2026 (CEO: as simple as possible), one record per task, local to this PC:
   * - the brake: automatic turns on a task (a retry, an unknown cause) since its last other turn – a person's or colleague's
   *   line, a give, a resume, its time – are counted; at BRAKE_TURNS, or BRAKE_SAME turns in a row that end the same way
   *   without progress, the task pauses with one line why; a line of the person in its room resumes it;
   * - the done check: a turn that ends done on an open task nothing will wake (no wait, time, watch, queued wake, open
   *   to-do, running part or background command) wakes its owner once more – at most NUDGES times in a row without a real step in between;
   *   after that it waits on the person with one line why (no silent dead end overnight).
   */
  private brakeOrNudge(id: string, input: TurnInput): void {
    const kv = new KvRepo(this.s.db);
    const was = kv.get<Brake>(BRAKE_NS, id);
    const auto = !input.reason || AUTOMATIC_REASONS.has(input.reason);
    const last = input.approach ?? '';
    // 4F3: a turn that failed before it did anything (the engine or the router gave no answer: no approach) is not the
    // agent going round in circles – it keeps the run of "same" as it was and counts only toward BRAKE_TURNS
    const outage = input.outcome === 'failed' && !input.progressed && !input.approach;
    const brake: Brake = {
      turns: auto ? (was?.turns ?? 0) + 1 : 0, last: outage ? was?.last ?? '' : last,
      same: outage && auto ? was?.same ?? 0 : auto && !input.progressed && was?.last === last ? (was?.same ?? 1) + 1 : 1,
      nudges: auto && !input.progressed ? was?.nudges ?? 0 : 0,
    };
    const task = this.t.repo.get(id);
    if (!task || isFinished(task.status) || isPaused(task)) { kv.delete(BRAKE_NS, id); return; }
    if (brake.turns >= BRAKE_TURNS || brake.same >= BRAKE_SAME) {
      kv.delete(BRAKE_NS, id);
      const why = brake.turns >= BRAKE_TURNS ? `${BRAKE_TURNS} automatic turns in a row` : `${BRAKE_SAME} turns in a row ended the same way without progress${last ? ` (${excerpt(last, 80)})` : ''}`;
      this.s.log?.warn('task brake: paused', { taskId: id, turns: brake.turns, same: brake.same });
      this.t.pause(id, SYSTEM_ID, why);
      this.t.line(task, { type: 'note', text: `Autark paused this task: ${why}. A line here or Resume in its menu goes on.`, details: { taskId: id, brake: true } }, SYSTEM_ID);
      return;
    }
    const agentId = task.assigneeId!;
    const now = this.s.clock.now();
    const woken = task.status !== 'open' || task.ledger.watch !== undefined || (task.at !== undefined && task.at > now)
      || this.s.wakes.list(agentId).some((w) => w.taskId === id && w.claimedAt === undefined)
      || this.t.repo.children(id).some((step) => !isFinished(step.status))
      || (this.s.dispatcher?.activity() ?? []).some((run) => run.agentId === agentId && run.split !== undefined)
      || backgroundRunning(agentId, id);
    if (input.outcome === 'done' && !woken && brake.nudges < NUDGES) {
      brake.nudges++;
      tell(this.s, agentId, { reason: 'retry', taskId: id, note: `"${excerpt(task.title, 80)}" is still open and nothing will wake me for it: I finish it, set a wait or a time on it, or close it.` });
    } else if (input.outcome === 'done' && !woken) { // no silent dead end: it waits on the person, with one line why
      kv.delete(BRAKE_NS, id);
      this.s.log?.warn('done check: waits on the person', { taskId: id, nudges: brake.nudges });
      const stuck = this.t.update(id, { status: 'waiting', waitingOn: { on: 'who', who: HUMAN_ID, why: `Stuck after ${NUDGES} reminders` } }, SYSTEM_ID);
      stoodStill(this.t, stuck, SYSTEM_ID, `is stuck: it stayed open after ${NUDGES} reminders with nothing set to wake it.`);
      this.t.line(task, { type: 'note', text: `Autark set this task waiting on you: it stayed open after ${NUDGES} reminders with nothing set to wake it. A line here wakes its owner.`, details: { taskId: id, brake: true } }, SYSTEM_ID);
      return;
    }
    kv.set(BRAKE_NS, id, brake, now);
  }

  /**
   * 16.12.2026 (research: nobody sees what work costs while it runs): after every priced turn on a task – its owner's and its
   * split parts' – its view goes out with what it used so far (TaskView.spent); each time that passes another multiple of
   * settings ai.taskSpendUsd, an agent's task pauses once with one question; a line of the person resumes it.
   */
  spentCheck(taskId: string): void {
    const task = this.t.repo.get(taskId);
    if (!task) return;
    const { spent } = this.t.emit(task);
    const limit = aiOf(this.s.settings.get()).taskSpendUsd;
    if (!limit || !spent || isFinished(task.status)) return;
    const kv = new KvRepo(this.s.db);
    const passed = Math.floor(spent.usd / limit) * limit; // in dollars, so a changed limit keeps what was asked about
    if (passed <= (kv.get<number>(SPENT_NS, taskId) ?? (kv.get<number>('task_spent', taskId) ?? 0) * limit)) return; // task_spent: the count of multiples 0.3.62–63 stored
    if (task.assigneeKind !== 'agent') return; // nobody is asked: it stays open for the agent that gets it back
    kv.set(SPENT_NS, taskId, passed, this.s.clock.now());
    if (isPaused(task)) return;
    this.s.log?.warn('task spend: paused', { taskId, usd: spent.usd, limit });
    this.t.pause(taskId, SYSTEM_ID, `it has ${spentText(spent)}, past the limit of $${limit} per task`);
    this.t.line(task, { type: 'note', text: `Autark paused this task: it has ${spentText(spent)}, past the company's limit of $${limit} per task (settings ai.taskSpendUsd). Go on? A line here resumes it.`, details: { taskId, brake: true } }, SYSTEM_ID);
  }

  /** At start: the cut-off turns woken, one pass; returns how many tasks go on now. */
  recover(input: { interruptedRuns?: readonly string[] } = {}): number {
    const now = this.s.clock.now();
    const cut = new Set<string>();
    for (const runId of input.interruptedRuns ?? []) {
      const run = this.s.runs?.get(runId);
      if (!run) continue;
      if (run.taskId) { cut.add(run.taskId); continue; }
      // Older versions and turns without claims need a fallback. Never duplicate a returned wake.
      if (run.conversationId && this.active(run.agentId) && !this.s.wakes.list(run.agentId).some(w => w.conversationId === run.conversationId && !w.taskId && w.attempts > 0)) {
        this.s.wakes.wake({ agentId: run.agentId, reason: 'retry', conversationId: run.conversationId, dueAt: now, note: restartNote({ cause: cutCause(run.error) }), coalesceKey: `recover:${run.conversationId}` });
      }
    }
    let continued = 0;
    for (const id of cut) {
      const task = this.t.repo.get(id);
      if (task && !isFinished(task.status) && !isPaused(task) && task.assigneeKind === 'agent' && task.assigneeId && this.here(task)) {
        if (!this.s.wakes.list(task.assigneeId).some(w => w.taskId === id && w.attempts > 0)) tell(this.s, task.assigneeId, { reason: 'retry', taskId: id, note: restartNote({ cause: 'restart', on: excerpt(task.title, 60) }) });
        continued++;
      }
    }
    try { recoverBackground(this.s); } catch (error) { this.s.log?.warn('background commands not recovered', { error: String(error) }); }
    this.giveAsksTheirLine();
    this.pass();
    this.endDoneWaits();
    let receipt: ReturnType<typeof installReceipt>;
    try { receipt = installReceipt(this.s); } catch (error) { this.s.log?.warn('install receipt not read', { error: String(error) }); }
    if (receipt) wakeInstaller(this.s, receipt);
    return continued;
  }

  /** Rows that arrive or change (from here or another PC) with an archived owner go to its successor; returns the stop. */
  start(): () => void {
    this.off ??= this.s.bus.on('task.upserted', (task) => {
      // Round 18: the person's Stop (a pause) or a drop ends the task's background commands; they wake nobody then
      if (task.status === 'dropped' || isPaused(task)) stopBackgroundOf(task.id, task.status === 'dropped' ? 'its task was dropped' : 'its task was stopped');
      if (isFinished(task.status)) return;
      if (task.assigneeKind === 'agent' && task.assigneeId && this.archived(task.assigneeId)) handOver(this.t, task.assigneeId);
    });
    return () => this.stop();
  }

  stop(): void {
    this.off?.();
    this.off = undefined;
  }

  /** Work of archived agents goes to their successors. Returns how many of them had some. */
  pass(): number {
    let touched = 0;
    try {
      const owners = this.s.db.all<{ id: string }>(`SELECT DISTINCT assignee_id AS id FROM tasks WHERE assignee_kind = 'agent' AND status IN ('open', 'waiting') AND assignee_id IS NOT NULL`);
      for (const { id } of owners) if (this.archived(id)) { handOver(this.t, id); touched++; }
    } catch (error) {
      this.s.log?.warn('task owner pass failed', { error: String(error) });
    }
    return touched;
  }

  /** A wait on a task that ended while the app was closed is over. */
  private endDoneWaits(): void {
    for (const { id } of this.s.db.all<{ id: string }>("SELECT id FROM tasks WHERE status = 'waiting' AND waiting_on IS NOT NULL")) {
      const task = this.t.repo.get(id);
      if (!task || !this.here(task)) continue;
      try { recoverDepends(this.t, task); } catch (error) { this.s.log?.warn('could not check a task wait', { taskId: id, error: String(error) }); }
    }
  }

  /**
   * An ask always has a line: every open ask of an agent that has none (made before asks stood as lines, or its line could
   * not be posted) gets it now – quiet, no push. Once: the line anchors the row. Only the asker's own PC does it; a security
   * request has no line (the service answers it).
   */
  private giveAsksTheirLine(): void {
    try {
      for (const task of this.t.repo.list({ status: ['open', 'waiting'], assigneeKind: 'human', includeSteps: true, limit: 500 })) {
        if (!task.widget || task.messageId || isFinished(task.status)) continue;
        const asker = task.createdBy !== HUMAN_ID && task.createdBy !== SYSTEM_ID ? task.createdBy : undefined;
        if (!asker || !this.active(asker) || homeElsewhere(this.s, asker) || approvalIdOf(this.s.db, task.id)) continue;
        postAsk(this.s, task.id, asker, undefined, { quiet: true });
      }
    } catch (error) {
      this.s.log?.warn('asks without a line were not given one', { error: String(error) });
    }
  }

  /**
   * Row first, owner after: places a 'team' row – the router's pick in its giver's name (tasks/give.ts placeTask) – here,
   * one placing per row at a time; on an employee's seat never. A crash mid-pick leaves the row to tasks/due.ts (unplaced).
   */
  place(taskId: string): Promise<void> {
    const running = this.placing.get(taskId);
    if (running) return running;
    const row = this.t.repo.get(taskId);
    if (!row || row.assigneeKind !== 'team' || isFinished(row.status) || !this.here(row)) return Promise.resolve();
    const work = placeTask(this.t, taskId)
      .then(() => undefined)
      .catch((error: unknown) => { this.s.log?.warn('giving an ownerless task an owner failed', { taskId, error: String(error) }); })
      .finally(() => { this.placing.delete(taskId); });
    this.placing.set(taskId, work);
    return work;
  }

  /** Whether the task's work may be done here: an agent's where it runs, any other on each of the person's own PCs. */
  private here(task: Task): boolean {
    if (task.assigneeKind === 'agent' && task.assigneeId) return !homeElsewhere(this.s, task.assigneeId);
    try { return !isSeat(this.s.db); } catch { return true; }
  }

  private archived(agentId: string): boolean { return this.s.org.get(agentId)?.archivedAt !== undefined; }

  private active(agentId: string): boolean {
    const agent = this.s.org.get(agentId);
    return agent !== undefined && agent.archivedAt === undefined;
  }
}
