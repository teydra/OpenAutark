// Who has a task, beside its time (tasks/due.ts):
//  - a 'team' row gets its owner (row first, owner after – place, tasks/give.ts placeTask: the router's pick), at once where
//    it was made or given; one that stays without is placed by the PC whose turn it is (tasks/due.ts);
//  - an archived agent's unfinished work goes to its successor (tasks/owners.ts handOver), also for rows that arrive later;
//  - after an owner's turn on its task: the person's Stop pauses it, a cut-off turn goes on now; an outage plans nothing
//    here – the turn's own wake went back and the dispatcher's gate holds it until an account can run it; every other
//    turn meets the brake and the done check (brakeOrNudge, 16.12.2026); after every priced turn on it, its own or a
//    split part's, its cost so far goes out and the spend limit may pause it (spentCheck, 16.12.2026);
//  - at start (recover): the tasks and chats whose turn was cut off woken – a task whose turn a crash or a kill cut off again
//    and again (counted in agents/turn-cuts.ts, 22.12.2026) pauses instead –, waits on finished tasks ended, the install
//    receipt, and every open ask of an agent that has no line given its line (human.ts postAsk) – an ask always has one.
// Where: an agent's tasks on the PC it runs on (devices/sync/home.ts).
// Owns: that. Never: calls a model (except the owner pick), sets a time or wakes a paused task.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { saidTitle } from '../../shared/text/plugin-label.ts';
import { dropOf, isFinished, isPaused, type Task } from '../../shared/model/tasks.ts';
import { aiOf } from '../../shared/model/system.ts';
import { spentText } from '../../shared/text/run-cost.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import type { OwnershipService, RuntimeServices } from '../contracts.ts';
import type { Wake } from '../contracts/wakes.ts';
import { homeElsewhere, isSeat } from '../devices/sync/home.ts';
import { installReceipt, wakeInstaller } from '../system/install-record.ts';
import { causeOf, onTask, type RestartCause, restartNote } from '../agents/restart-note.ts';
import { AUTOMATIC_REASONS } from '../agents/dispatch-groups.ts';
import { isOutage } from '../agents/outages.ts';
import { cutKey, forgetCuts } from '../agents/turn-cuts.ts';
import { KvRepo } from '../store/kv.ts';
import { stayIn } from '../splits/stays.ts';
import { HELD_AT } from '../wakes/queue.ts';
import { backgroundRunning, recoverBackground, stopBackgroundOf } from '../tools/builtin/background.ts';
import { workEnded } from '../tools/work-task.ts';
import { approvalIdOf } from './approval-todo.ts';
import { recoverDepends } from './depends.ts';
import { placeTask, tell } from './give.ts';
import { stoodStill } from './givers.ts';
import { askerOf } from './answer-receipt.ts';
import { postAsk } from './human.ts';
import { handOver } from './owners.ts';
import type { TaskServiceImpl } from './service.ts';
import { settleNotices } from './stop-notices.ts';
import { roomOf } from './thread.ts';
import { BURN_PASS_MS, burnPass } from './burn.ts';

export type TurnInput = Parameters<OwnershipService['afterTurn']>[0];

/** The brake and the done check (brakeOrNudge). */
export const BRAKE_TURNS = 20;
export const BRAKE_SAME = 3;
export const NUDGES = 3;
const BRAKE_NS = 'task_brake';
const SPENT_NS = 'task_spent_usd'; // per task: up to which dollar multiple of the spend limit it has been asked (spentCheck)
type Brake = { turns: number; same: number; last: string; nudges: number };
/** The quiet pass (2#91): how long an open agent task may stay without a sign of work, and how often it is looked at. */
export const QUIET_MS = 30 * 60_000;
export const QUIET_PASS_MS = 5 * 60_000;
const QUIET_NS = 'task_quiet';

/** Why a run the start found cut off was cut: a restart unless its error says another cause (a stall, a limit). */
function cutCause(error: string | undefined): RestartCause {
  const cause = error ? causeOf(error) : 'restart';
  return cause === 'error' ? 'restart' : cause;
}

export type OwnershipDeps = Pick<RuntimeServices, 'tasks' | 'wakes' | 'chats' | 'clock' | 'db' | 'bus' | 'org' | 'settings'>
  & Partial<Pick<RuntimeServices, 'log' | 'accounts' | 'catalog' | 'host' | 'runs' | 'paths' | 'notifications' | 'people' | 'devices' | 'dispatcher' | 'scheduler' | 'cloud'>>;

export class TaskOwnership implements OwnershipService {
  private readonly s: OwnershipDeps;
  private off: (() => void) | undefined;
  private quiet: (() => void) | undefined; // the quiet pass on the runtime's clock (start)
  private burn: (() => void) | undefined; // the expiring-plan offer (tasks/burn.ts) on the runtime's clock
  /** The 'team' rows being placed now, each with its one running placing (place). */
  private readonly placing = new Map<string, Promise<void>>();

  constructor(deps: OwnershipDeps) { this.s = deps; }

  private get t(): TaskServiceImpl { return this.s.tasks as unknown as TaskServiceImpl; }

  /** 1.1.43: at the press of the person's Stop (agents/dispatcher.ts personStop), not at the end of the turn, which may never come. */
  stopped(input: Pick<TurnInput, 'agentId' | 'taskId'>): void {
    const task = this.own(input);
    if (!task) return;
    if (isFinished(task.status)) this.endWork(task.id, 'I was stopped'); // it takes no pause
    else if (isPaused(task)) this.t.emit(task); // paused before; Autark may have ended before that ended its work (start)
    else this.t.pause(task.id, HUMAN_ID); // that ends its work (start)
  }

  /** The task when it is this agent's: another agent's turn changes nothing. */
  private own({ agentId, taskId }: Pick<TurnInput, 'agentId' | 'taskId'>): Task | undefined {
    const task = this.t.repo.get(taskId);
    return task?.assigneeKind === 'agent' && task.assigneeId === agentId ? task : undefined;
  }

  afterTurn(input: TurnInput): void {
    const task = this.own(input);
    if (!task) return;
    if (isFinished(task.status)) { // a second look, for what the stopped turn still started. A task someone else marks done cuts its
      // turn too (tasks/owners.ts): that alone is no Stop, so what the turn left running, a server say, goes on.
      if (input.outcome === 'stopped' && !(input.taken && task.status === 'done')) this.endWork(task.id, 'I was stopped');
      return;
    }
    if (isPaused(task) || input.outcome === 'stopped') return; // the Stop paused it; one that is open by now was told to go on since
    const now = this.s.clock.now();
    if (input.progressed) this.t.emit(this.t.mutate(task.id, (draft) => { draft.ledger = { ...draft.ledger, movedAt: now }; }));
    if (input.outcome === 'interrupted' && !this.s.wakes.list(input.agentId).some(w => w.taskId === task.id && w.claimedAt !== undefined)) tell(this.s, task.assigneeId!, { reason: 'retry', taskId: task.id, note: restartNote({ cause: 'cut', on: onTask(task) }) });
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
      this.brake(task, why);
      return;
    }
    const agentId = task.assigneeId!;
    const now = this.s.clock.now();
    const woken = this.willWake(task, now, (w) => w.claimedAt === undefined, (run) => run.split !== undefined);
    if (input.outcome === 'done' && !woken && brake.nudges < NUDGES) {
      brake.nudges++;
      tell(this.s, agentId, { reason: 'retry', taskId: id, note: `${saidTitle(task.createdBy, task.title, 80)} is still open and nothing will wake me for it: I finish it, set a wait or a time on it, or close it.` });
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

  private brake(task: Task, why: string): void {
    this.t.pause(task.id, SYSTEM_ID, why);
    this.t.line(task, { type: 'note', text: `Autark paused this task: ${why}. A line here or Resume in its menu goes on.`, details: { taskId: task.id, brake: true } }, SYSTEM_ID);
  }

  /** A crash or a kill cut the task's turn off again and again (agents/turn-cuts.ts): it never reached the brake above. */
  private cutTooOften(task: Task, times: number): void {
    forgetCuts(this.s.db, cutKey({ agentId: task.assigneeId!, taskId: task.id }));
    new KvRepo(this.s.db).delete(BRAKE_NS, task.id);
    this.s.log?.warn('task brake: paused', { taskId: task.id, cuts: times });
    this.brake(task, `the app stopped in the middle of its turn ${times} times in a row`);
  }

  /** Something will wake the owner of an agent's task: a wait, a time ahead, a watch, a wake (as `wake` takes it), an open to-do, a run (as `run` takes it), a background
   *  command, or a part of it stays with this task or its whole quest (splits/stays.ts): it rests until a line comes, and a reminder would bring the main turn into its place. */
  private willWake(task: Task, now: number, wake: (w: Wake) => boolean, run: (activity: AgentActivity) => boolean): boolean {
    const agentId = task.assigneeId!;
    const stays = stayIn(this.s.db, agentId, roomOf(task))?.taskId;
    return task.status !== 'open' || task.ledger.watch !== undefined || (task.at !== undefined && task.at > now)
      || this.s.wakes.list(agentId).some((w) => w.taskId === task.id && w.dueAt < HELD_AT && wake(w))
      || this.t.repo.children(task.id).some((step) => !isFinished(step.status))
      || (this.s.dispatcher?.activity() ?? []).some((activity) => activity.agentId === agentId && run(activity))
      || backgroundRunning(agentId, task.id) || this.s.cloud?.jobs.openFor(agentId, task.id) === true || stays === task.id || stays === roomOf(task);
  }

  /**
   * Build list 2#91 + 2#13 ("agents must keep working – Autark should remind"): the done check above meets only a turn
   * that ended done; a task whose turn failed, whose wake was lost or that came from another PC stayed open in silence.
   * Each pass (compose/services.ts, every QUIET_PASS_MS) wakes the owner of every open agent task on this PC that nothing
   * will wake and that saw no change, step or line for QUIET_MS – once per quiet stretch (QUIET_NS holds the moment it
   * reminded about); the nudge is an automatic turn, so the brake still counts it. Returns how many it woke.
   */
  quietPass(now = this.s.clock.now()): number {
    const kv = new KvRepo(this.s.db);
    let woke = 0;
    let rows: Array<{ id: string }> = [];
    try {
      rows = this.s.db.all<{ id: string }>(`SELECT id FROM tasks WHERE assignee_kind = 'agent' AND status = 'open' AND assignee_id IS NOT NULL AND updated_at <= ?`, [now - QUIET_MS]);
    } catch (error) { this.s.log?.warn('quiet pass failed', { error: String(error) }); return 0; }
    for (const { id } of rows) {
      try {
        const silent = this.silent(id, now - QUIET_MS, now);
        if (!silent) continue;
        const { task, last } = silent;
        kv.set(QUIET_NS, id, last, now);
        const minutes = Math.round((now - last) / 60_000);
        tell(this.s, task.assigneeId!, { reason: 'retry', taskId: id, key: `quiet:${id}`, note: `${saidTitle(task.createdBy, task.title, 80)} has been open and quiet for ${minutes} min and nothing will wake me for it: I go on with it, set a wait or a time on it, or close it.` });
        this.s.log?.info('quiet pass: woke the owner', { taskId: id, agentId: task.assigneeId, minutes });
        woke++;
      } catch (error) { this.s.log?.warn('quiet pass: a task was skipped', { taskId: id, error: String(error) }); }
    }
    return woke;
  }

  /**
   * 24.12.2026: whether the quiet pass still has a task to remind an owner of who `works`, now or once it was quiet long enough.
   * Only a running company reminds, so this counts as open work (wakes/work-state.ts): a company that ended itself in between
   * would leave the task lying. Once reminded it counts no longer. Throws when the tasks cannot be read; one bad row is passed over.
   */
  quietAhead(works: (agentId: string) => boolean): boolean {
    const now = this.s.clock.now();
    const rows = this.s.db.all<{ id: string; agent: string }>(`SELECT id, assignee_id AS agent FROM tasks WHERE assignee_kind = 'agent' AND status = 'open' AND assignee_id IS NOT NULL`);
    const working = new Map<string, boolean>();
    return rows.some(({ id, agent }) => {
      if (!working.has(agent)) working.set(agent, works(agent));
      try { return working.get(agent)! && this.silent(id, now, now) !== undefined; } catch (error) { this.s.log?.warn('quiet tasks: a task was skipped', { taskId: id, error: String(error) }); return false; }
    });
  }

  /** The open agent task here that nothing will wake, whose last sign (`last`) is not after `upTo` and that no quiet pass has reminded of since. */
  private silent(id: string, upTo: number, now: number): { task: Task; last: number } | undefined {
    const task = this.t.repo.get(id);
    if (!task || isFinished(task.status) || isPaused(task) || task.assigneeKind !== 'agent' || !task.assigneeId) return undefined;
    if (!this.active(task.assigneeId) || !this.here(task)) return undefined;
    const last = this.lastSign(task);
    if (last > upTo || (new KvRepo(this.s.db).get<number>(QUIET_NS, id) ?? 0) >= last) return undefined;
    // a queued wake, or one claimed within the quiet span (its turn may still run); one claimed long ago is a lost turn
    if (this.willWake(task, now, (w) => w.claimedAt === undefined || now - w.claimedAt < QUIET_MS, (activity) => activity.taskId === id || activity.split !== undefined)) return undefined;
    return { task, last };
  }

  /** The newest sign of work on a task: its change, its last step, the last line in its room. */
  private lastSign(task: Task): number {
    const line = this.s.db.get<{ at: number | null }>('SELECT MAX(created_at) AS at FROM messages WHERE conversation_id = ?', [roomOf(task)])?.at ?? 0;
    return Math.max(task.updatedAt ?? 0, task.ledger.movedAt ?? 0, line);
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

  /** At start: the cut-off turns woken, one pass; returns how many go on now, a task's and a chat's alike (6.1.10). */
  recover(input: NonNullable<Parameters<OwnershipService['recover']>[0]> = {}): number {
    const now = this.s.clock.now();
    const stuck = new Map((input.stuck ?? []).map(({ taskId, times }) => [taskId, times]));
    const cut = new Set(stuck.keys()); // the tasks whose turn was cut off
    const chats = new Set<string>(); // the chats, each once per agent
    for (const runId of input.interruptedRuns ?? []) {
      const run = this.s.runs?.get(runId);
      if (!run) continue;
      if (run.taskId) { cut.add(run.taskId); continue; }
      // Older versions and turns without claims need a fallback. Never duplicate a returned wake.
      if (!run.conversationId || !this.active(run.agentId)) continue;
      chats.add(`${run.agentId} ${run.conversationId}`);
      if (!this.s.wakes.list(run.agentId).some(w => w.conversationId === run.conversationId && !w.taskId && w.attempts > 0)) {
        this.s.wakes.wake({ agentId: run.agentId, reason: 'retry', conversationId: run.conversationId, dueAt: now, note: restartNote({ cause: cutCause(run.error) }), coalesceKey: `recover:${run.conversationId}` });
      }
    }
    let continued = chats.size;
    for (const id of cut) {
      const task = this.t.repo.get(id);
      if (task && !isFinished(task.status) && !isPaused(task) && task.assigneeKind === 'agent' && task.assigneeId && this.here(task)) {
        if (stuck.has(id)) { this.cutTooOften(task, stuck.get(id)!); continue; }
        if (!this.s.wakes.list(task.assigneeId).some(w => w.taskId === id && w.attempts > 0)) tell(this.s, task.assigneeId, { reason: 'retry', taskId: id, note: restartNote({ cause: 'restart', on: onTask(task) }) });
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

  /** Ends the background and held commands of a task and its cloud jobs (2.1.107). `drop`: what started after that drop goes on. */
  private endWork(taskId: string, why: string, drop?: number): void {
    workEnded(taskId, drop); // what is only starting stands in no list yet: it asks for this
    stopBackgroundOf(taskId, why, drop);
    this.s.cloud?.jobs.stopOf(taskId, why, drop);
  }

  /** Rows that arrive or change (from here or another PC) with an archived owner go to its successor; the quiet pass every
   *  QUIET_PASS_MS on the runtime's clock; returns the stop. */
  start(): () => void {
    this.off ??= this.s.bus.on('task.upserted', (task) => {
      // Round 18: the person's Stop (a pause) or a drop ends the task's background commands; they wake nobody then. 1.1.43: this
      // runs at every later change of the task too, so what started after that drop goes on (tools/work-task.ts)
      if (task.status === 'dropped' || isPaused(task)) {
        this.endWork(task.id, task.status === 'dropped' ? 'its task was dropped' : 'its task was stopped', dropOf(task));
      }
      settleNotices(this.s, task);
      if (isFinished(task.status)) return;
      if (task.assigneeKind === 'agent' && task.assigneeId && this.archived(task.assigneeId)) handOver(this.t, task.assigneeId);
    });
    this.quiet ??= this.s.scheduler?.every(QUIET_PASS_MS, this.s.clock.now() + QUIET_PASS_MS, async () => this.quietPass());
    this.burn ??= this.s.scheduler?.every(BURN_PASS_MS, this.s.clock.now() + BURN_PASS_MS, async () => burnPass(this.s));
    return () => this.stop();
  }

  stop(): void {
    this.off?.();
    this.off = undefined;
    this.quiet?.();
    this.burn?.();
    this.quiet = this.burn = undefined;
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
   * What an agent asks of a person always has a line: every open to-do of theirs that has none (made before they stood as
   * lines – plain ones before 22.12.2026 –, or its line could not be posted) gets it now – quiet, no push. Once: the line anchors the row. Only the asker's own PC does it; a security
   * request has no line (the service answers it).
   */
  private giveAsksTheirLine(): void {
    try {
      for (const { id } of this.s.db.all<{ id: string }>("SELECT id FROM tasks WHERE assignee_kind = 'human' AND status IN ('open', 'waiting') AND message_id IS NULL")) {
        const task = this.t.repo.get(id);
        if (!task) continue;
        const asker = askerOf(this.s, task);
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
