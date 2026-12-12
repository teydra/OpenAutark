// The watcher (Quests round 20.11.2026): what keeps tasks moving that is not a "look again later" – an agent's own look
// later is a reminder (schedules). The watcher handles operational passes and timed waits:
//  - a 'team' row gets its owner (row first, owner after – place, tasks/give.ts placeTask: the router's pick);
//  - an archived agent's unfinished work goes to its successor (tasks/owners.ts handOver), also for rows that arrive later;
//  - the follow-up of an owner's turn on its task (afterTurn): the person's Stop pauses it; a cut-off turn goes on now; an
//    outage (a usage limit, no model or account) plans nothing here – Einfach-Runde 2 point 3: the turn's own wake goes
//    back and the dispatcher's gate holds it until an account can run it (agents/dispatch-runs.ts, agents/dispatch-gate.ts);
//  - at start (recover): the tasks and chats whose turn was cut off woken, the install receipt, and (04.12.2026, Q4) every
//    open ask of an agent that has no line given its line, quiet (human.ts postAsk: its text, naming the row) – an ask always has one;
//  - the person's ring: a person's to-do whose time is reached and that has not rung pushes them once – all that fall due
//    together in ONE due notice per person (notify/due.ts; a timer rings with its own words; a day without a time at the
//    start of that working day). Rebuild tasks P8 (30.11.2026): the ring is stored once – `ledger.ringedAt` on the synced
//    row, "rung up to", stamped before the push (a ring whose stamp fails comes at the next pass: never twice, never lost);
//    the PC's own mark went (migration 118), and a time set that came already counts as rung (tasks/timers.ts
//    settleRing). On the CEO PC with the smallest id that is not gone (no main PC: the next one rings while it is out),
//    never on a PC that joined as an employee; a ring that came due before this PC started or woke waits SETTLE_MS for the
//    sync, as the person's posts do (schedules/scheduler.ts), so a stamp another PC set meanwhile arrives first;
//  - a wait with until: follow up once when the date arrives (tasks/follow-up.ts) – rings and follow-ups share the watcher's
//    one timer, armed for the earlier of their next moments (no timer of the ring's own);
//  - stuck work told up the chain: its manager after a day, the head above after three (tasks/stuck-escalation.ts);
//  - the morning pass (tasks/morning.ts): once a day an agent hears of its quests and eligible standalone to-dos without a next note.
// Einfach-Runde 2 point 3: an outage plans nothing here – the turn's own wake went back (agents/dispatch-runs.ts) and the
// dispatcher's gate holds it until an account can run it (agents/dispatch-gate.ts). Rebuild tasks P2 (30.11.2026): every
// wake and ring is on the task (its room, a notice that opens it), never in a chat.
// Where: an agent's tasks on the PC it runs on (devices/sync/home.ts).
// Owns: those passes and their timers. Never: calls a model (except the owner pick), writes "working", plans a look, or
// wakes a paused task.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { isFinished, isPaused, type Task, ownerOf } from '../../shared/model/tasks.ts';
import type { OwnershipService, RuntimeServices } from '../contracts.ts';
import type { TaskServiceImpl } from './service.ts';
import { companyHere, homeElsewhere } from '../devices/sync/home.ts';
import { DueTimer } from '../people/due-timer.ts';
import type { Timers } from '../schedules/scheduler.ts';
import { installReceipt, wakeInstaller } from '../system/install-record.ts';
import { causeOf, type RestartCause, restartNote } from '../agents/restart-note.ts';
import { placeTask, tell } from './give.ts';
import { handOver } from './owners.ts';
import { followUpPass } from './follow-up.ts';
import { escalationPass } from './stuck-escalation.ts';
import { MorningPass } from './morning.ts';
import { nextWorkStart, ringAt } from '../../shared/model/day-settings.ts';
import { dayZone, daySettings } from '../day/clock.ts';
import { DueNotices, type DueItem } from '../notify/due.ts';
import { SETTLE_MS } from '../schedules/scheduler.ts';
import { postAsk } from './human.ts';
import { approvalIdOf } from './approval-todo.ts';
import { realTimers } from '../flow/timers.ts';

const HOUR_MS = 3600_000;

export type TurnInput = Parameters<OwnershipService['afterTurn']>[0];

/** When an agent is woken next, and by what. */
export interface NextWake { at: number; note: string; taskId?: string; scheduleId?: string }

/**
 * The one answer to "when is this agent woken next?": the earlier of its waiting tasks' follow-up (waitingOn.until, with its
 * own words when it noted some) and its own reminders (schedules: repeats and notes; a watch fires on a change, not at a
 * time). Undefined: nothing is set.
 */
export function nextWake(s: Pick<RuntimeServices, 'db'>, agentId: string): NextWake | undefined {
  const wait = s.db.get<{ id: string; title: string; at: number; note: string | null }>(
    `SELECT id, title, json_extract(waiting_on, '$.until') AS at, json_extract(waiting_on, '$.note') AS note FROM tasks
       WHERE status = 'waiting' AND assignee_kind = 'agent' AND assignee_id = ? AND json_extract(waiting_on, '$.until') IS NOT NULL
         AND json_extract(waiting_on, '$.followedUp') IS NULL ORDER BY at LIMIT 1`, [agentId]);
  const note = s.db.get<{ id: string; task_id: string | null; title: string; next_at: number }>(
    `SELECT id, task_id, title, next_at FROM schedules WHERE owner_id = ? AND kind = 'reminder' AND active = 1
       AND next_at IS NOT NULL AND json_extract(spec, '$.watch') IS NULL ORDER BY next_at LIMIT 1`, [agentId]);
  if (note && (!wait || Number(note.next_at) <= Number(wait.at))) {
    return { at: Number(note.next_at), note: note.title, scheduleId: note.id, ...(note.task_id ? { taskId: note.task_id } : {}) };
  }
  return wait ? { at: Number(wait.at), note: wait.note ?? wait.title, taskId: wait.id } : undefined;
}

/** Why a run the start found cut off was cut: a restart unless its error says another cause (a stall, a limit). */
function cutCause(error: string | undefined): RestartCause {
  const cause = error ? causeOf(error) : 'restart';
  return cause === 'error' ? 'restart' : cause;
}

export type WatchDeps = Pick<RuntimeServices, 'tasks' | 'wakes' | 'chats' | 'clock' | 'db' | 'bus' | 'org' | 'settings'>
  & Partial<Pick<RuntimeServices, 'log' | 'accounts' | 'catalog' | 'host' | 'runs' | 'paths' | 'notifications' | 'people' | 'devices'>>;

export class TaskWatcher implements OwnershipService {
  private readonly s: WatchDeps;
  /** The watcher's one timer: the next ring or wait follow-up, whichever comes first (armDue). */
  private readonly due: DueTimer;
  private nextRing: number | undefined;
  private nextWait: number | undefined;
  /** When this PC last started or woke: rings that came due before wait SETTLE_MS for the sync (ring). */
  private backAt: number | undefined;
  /** What falls due together goes as one notice per person (notify/due.ts). */
  private readonly notices = new DueNotices();
  private checkingWaits = false;
  readonly morning: MorningPass;
  private offs: Array<() => void> = [];
  /** The 'team' rows being placed now, each with its one running placing (place). */
  private readonly placing = new Map<string, Promise<void>>();

  constructor(deps: WatchDeps, timers: Timers = realTimers) {
    this.s = deps;
    this.due = new DueTimer(timers, () => deps.clock.now(), () => { this.ring(); this.checkWaits(); });
    this.morning = new MorningPass(deps, timers);
  }

  private get t(): TaskServiceImpl { return this.s.tasks as unknown as TaskServiceImpl; }

  // ------------------------------------------------------------- the follow-up of a turn

  afterTurn(input: TurnInput): void {
    const task = this.t.repo.get(input.taskId);
    if (!task || isFinished(task.status) || task.assigneeKind !== 'agent' || task.assigneeId !== input.agentId) return; // another agent's turn changes nothing
    if (input.outcome === 'stopped') { this.t.pause(task.id, HUMAN_ID); return; }
    if (isPaused(task)) return;
    const now = this.s.clock.now();
    if (input.progressed) this.t.emit(this.t.mutate(task.id, (draft) => { draft.ledger = { ...draft.ledger, movedAt: now }; }));
    if (input.outcome === 'interrupted') tell(this.s, task.assigneeId!, { reason: 'retry', taskId: task.id, note: restartNote({ cause: 'cut', on: excerpt(task.title, 60) }) });
    // Einfach-Runde 2 point 3: an outage plans nothing here – the turn's own wake went back (agents/dispatch-runs.ts) and the
    // dispatcher's gate holds it until an account can run it (agents/dispatch-gate.ts).
  }

  // ------------------------------------------------------------- start

  /** At start: the cut-off turns woken, one pass; returns how many tasks go on now. */
  recover(input: { interruptedRuns?: readonly string[] } = {}): number {
    const now = this.s.clock.now();
    const cut = new Set<string>();
    for (const runId of input.interruptedRuns ?? []) {
      const run = this.s.runs?.get(runId);
      if (!run) continue;
      if (run.taskId) { cut.add(run.taskId); continue; }
      if (run.conversationId && this.active(run.agentId)) {
        this.s.wakes.wake({ agentId: run.agentId, reason: 'retry', conversationId: run.conversationId, dueAt: now, note: restartNote({ cause: cutCause(run.error) }), coalesceKey: `recover:${run.conversationId}` });
      }
    }
    let continued = 0;
    for (const id of cut) {
      const task = this.t.repo.get(id);
      if (task && !isFinished(task.status) && !isPaused(task) && task.assigneeKind === 'agent' && task.assigneeId && this.watchesHere(task)) {
        tell(this.s, task.assigneeId, { reason: 'retry', taskId: id, note: restartNote({ cause: 'restart', on: excerpt(task.title, 60) }) });
        continued++;
      }
    }
    this.giveAsksTheirLine();
    this.pass();
    this.checkWaits();
    this.escalate();
    let receipt: ReturnType<typeof installReceipt>;
    try { receipt = installReceipt(this.s); } catch (error) { this.s.log?.warn('install receipt not read', { error: String(error) }); }
    if (receipt) wakeInstaller(this.s, receipt);
    return continued;
  }

  /**
   * 04.12.2026 (Q4): an ask always has a line. Every open ask of an agent that has none (made before asks stood as lines, or
   * its line could not be posted) gets it now – quiet, no push – so no view needs a case for an ask without one. Once: the
   * line anchors the row. Only the asker's own PC does it; a security request has no line (the service answers it).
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

  /** The hourly pass, rows that arrive or change, the end of outages, the rings and the morning pass. Idempotent; returns the stop. */
  start(): () => void {
    if (this.offs.length) return () => this.stop();
    const { bus } = this.s;
    this.backAt = this.s.clock.now();
    const hourly = setInterval(() => { this.pass(); this.checkWaits(); this.escalate(); }, HOUR_MS);
    (hourly as { unref?: () => void }).unref?.();
    this.offs = [
      () => clearInterval(hourly),
      bus.on('task.upserted', (task) => { // a row from here or another PC: an owner it lacks, a ring it brings
        const now = this.s.clock.now();
        if (!this.checkingWaits && (task.status === 'waiting' || isFinished(task.status))) { this.nextWait = now; this.armDue(); }
        if (isFinished(task.status)) return;
        if (task.assigneeKind === 'team' || (task.assigneeKind === 'agent' && task.assigneeId && !this.active(task.assigneeId))) this.owner(task);
        if (task.assigneeKind === 'human' && task.at !== undefined && task.at > now && task.at < (this.nextRing ?? Infinity)) { this.nextRing = task.at; this.armDue(); }
      }),
    ];
    try {
      if (this.s.host) this.offs.push(this.s.host.onPower((event) => {
        if (event === 'resume') { this.backAt = this.s.clock.now(); this.ring(); } // woke: what came due while asleep waits for the sync
      }));
    } catch { /* a host without power events */ }
    this.ring();
    this.checkWaits();
    this.morning.start();
    return () => this.stop();
  }

  stop(): void {
    for (const off of this.offs.splice(0)) off();
    this.due.stop();
    this.morning.stop();
  }

  /** The one timer for the next ring or wait follow-up, whichever comes first – only while the watcher runs. */
  private armDue(): void {
    if (!this.offs.length) return;
    const next = [this.nextRing, this.nextWait].filter((at): at is number => at !== undefined);
    this.due.arm(next.length ? Math.min(...next) : undefined);
  }

  private checkWaits(): void {
    this.checkingWaits = true;
    try {
      this.nextWait = followUpPass(this.t, (task) => this.watchesHere(task), true);
      this.armDue();
    } finally { this.checkingWaits = false; }
  }

  /** Stuck work told up the chain: its manager after a day, the head above after three (tasks/stuck-escalation.ts). */
  escalate(): number {
    try { return escalationPass(this.t, (task) => this.watchesHere(task)); } catch (error) {
      this.s.log?.warn('stuck escalation pass failed', { error: String(error) });
      return 0;
    }
  }

  // ------------------------------------------------------------- the pass

  /** Rows without an owner get one; work of archived agents goes to their successors. Returns how many rows it touched. */
  pass(): number {
    let touched = 0;
    try {
      for (const task of this.t.repo.list({ status: ['open', 'waiting'], assigneeKind: 'team', includeSteps: true, limit: 500 })) { this.owner(task); touched++; }
      const owners = this.s.db.all<{ id: string }>(`SELECT DISTINCT assignee_id AS id FROM tasks WHERE assignee_kind = 'agent' AND status IN ('open', 'waiting') AND assignee_id IS NOT NULL`);
      for (const { id } of owners) if (!this.active(id) && this.s.org.get(id)?.archivedAt !== undefined) { handOver(this.t, id); touched++; }
    } catch (error) {
      this.s.log?.warn('task watcher pass failed', { error: String(error) });
    }
    return touched;
  }

  /** A row that needs an owner: a 'team' row is placed (place); an archived agent's goes to its successor. */
  private owner(task: Pick<Task, 'id' | 'assigneeKind' | 'assigneeId'>): void {
    if (task.assigneeKind === 'agent' && task.assigneeId) { if (this.s.org.get(task.assigneeId)?.archivedAt !== undefined) handOver(this.t, task.assigneeId); return; }
    void this.place(task.id);
  }

  /**
   * Row first, owner after (owner 07.12.2026): places a 'team' row – the router's pick in its giver's name (tasks/give.ts
   * placeTask) – on the PC that watches it, one placing per row at a time (a second caller gets the running one). A crash
   * mid-pick leaves the row as it was; the next start's pass places it.
   */
  place(taskId: string): Promise<void> {
    const running = this.placing.get(taskId);
    if (running) return running;
    const row = this.t.repo.get(taskId);
    if (!row || row.assigneeKind !== 'team' || isFinished(row.status) || !this.watchesHere(row)) return Promise.resolve();
    const work = placeTask(this.t, taskId)
      .then(() => undefined)
      .catch((error: unknown) => { this.s.log?.warn('giving an ownerless task an owner failed', { taskId, error: String(error) }); })
      .finally(() => { this.placing.delete(taskId); });
    this.placing.set(taskId, work);
    return work;
  }

  // ------------------------------------------------------------- the person's rings

  /**
   * Pushes the person once for every to-do of theirs that is due – its ring reached (a day without a time: the start of
   * that working day, day-settings.ts ringAt) and after the row's ledger.ringedAt, not paused – stamping the row first; a
   * ring that came due before this PC started or woke waits SETTLE_MS for the sync. Returns how many it pushed; then arms
   * the timer for the next ring (the next time, the next work start, the end of the wait for the sync).
   */
  ring(): number {
    const now = this.s.clock.now();
    const settleEnd = this.backAt === undefined ? 0 : this.backAt + SETTLE_MS;
    let pushed = 0;
    let settling = false;
    try {
      if (companyHere(this.s)) { // the people's rings and ownerless rows: done once
        const zone = dayZone(this.s);
        const { workStart } = daySettings(this.s);
        const dueItems: DueItem[] = [];
        for (const task of this.t.repo.ringsDue(now)) {
          const at = ringAt(task, zone, workStart);
          if (at === undefined || at > now || (task.ledger.ringedAt ?? 0) >= at || isPaused(task)) continue; // not due, rung (here or on another PC), or paused
          if (now < settleEnd && at < this.backAt!) { settling = true; continue; } // came due while this PC was away: the sync first
          if (!this.stamp(task.id, at)) continue; // not stamped: it rings at the next pass – never twice
          const timer = task.widget?.type === 'timer'; // a timer rings with its own words
          if (timer) tell(this.s, ownerOf(task), { kind: 'todo', title: excerpt(task.title, 80), body: excerpt(task.notes, 160), taskId: task.id });
          else dueItems.push({ who: ownerOf(task), title: excerpt(task.title, 80), body: excerpt(task.notes, 160), taskId: task.id });
          pushed++;
        }
        for (const { who, notice } of this.notices.notices(dueItems, now)) tell(this.s, who, notice); // one due notice per person (notify/due.ts)
      }
    } catch (error) {
      this.s.log?.warn('to-do rings failed', { error: String(error) });
    }
    let next: number | undefined;
    try { next = this.t.repo.nextRingAfter(now); } catch { next = undefined; }
    const moments = [next, nextWorkStart(now, dayZone(this.s), daySettings(this.s).workStart), settling ? settleEnd : undefined].filter((at): at is number => at !== undefined);
    this.nextRing = Math.min(...moments);
    this.armDue();
    return pushed;
  }

  /** The row says it rang up to `at` – before the push, so a ring never goes twice; false (logged) when it could not be written. */
  private stamp(taskId: string, at: number): boolean {
    try {
      this.t.emit(this.t.mutate(taskId, (draft) => { draft.ledger = { ...draft.ledger, ringedAt: Math.max(draft.ledger.ringedAt ?? 0, at) }; }));
      return true;
    } catch (error) {
      this.s.log?.warn('to-do ring not stamped – it rings at the next pass', { taskId, error: String(error) });
      return false;
    }
  }

  // ------------------------------------------------------------- helpers

  /** Where the task's owner lives: an agent where it runs, a person's work on the CEO PC with the smallest id. */
  private watchesHere(task: Task): boolean {
    if (task.assigneeKind === 'agent' && task.assigneeId) return !homeElsewhere(this.s, task.assigneeId);
    return companyHere(this.s);
  }

  private active(agentId: string): boolean {
    const agent = this.s.org.get(agentId);
    return agent !== undefined && agent.archivedAt === undefined;
  }
}
