// The watcher (Quests round 20.11.2026): what keeps tasks moving that is not a "look again later" – an agent's own look
// later is a reminder (schedules). The watcher handles operational passes and timed waits:
//  - a row without an owner (an older PC's "team" row) gets one now (tasks/give.ts pickOwner);
//  - an archived agent's unfinished work goes to its successor (tasks/owners.ts handOver), also for rows that arrive later;
//  - the follow-up of an owner's turn on its task (afterTurn): the person's Stop pauses it; a cut-off turn goes on now; an
//    outage (a usage limit, no model or account) gets one retry wake – againIn(its consecutive outage retries, PACE.work,
//    retry-after): 1 min, doubling to 30 min, counted per task in kv (tasks/outageTries:<id>), reset by a turn that was not
//    an outage – that comes forward when an account or a model comes back or the host is online again;
//  - at start (recover): the tasks and chats whose turn was cut off woken, the install receipt;
//  - the person's ring: a person's to-do whose time is reached and that has not rung pushes them once (a day without a time
//    at the start of that working day). Rebuild tasks P8 (30.11.2026): the ring is stored once – `ledger.ringedAt` on the
//    synced row, "rung up to", stamped before the push (a ring whose stamp fails comes at the next pass: never twice, never
//    lost); the PC's own mark went (migration 118), and a time set that came already counts as rung (tasks/timers.ts
//    settleRing). On the CEO PC with the smallest id that is not gone (no main PC: the next one rings while it is out),
//    never on a PC that joined as an employee; a ring that came due before this PC started or woke waits SETTLE_MS for the
//    sync, as the person's posts do (schedules/scheduler.ts), so a stamp another PC set meanwhile arrives first;
//  - a wait with until: follow up once when the date arrives (tasks/follow-up.ts) – rings and follow-ups share the watcher's
//    one timer, armed for the earlier of their next moments (no timer of the ring's own);
//  - stuck work told up the chain: its manager after a day, the head above after three (tasks/stuck-escalation.ts);
//  - the morning pass (tasks/morning.ts): once a day an agent hears of its quests and eligible standalone to-dos without a next note.
// Einfach-Runde 29.11.2026: one waiting rule (shared/flow/again.ts) – was a flat 30 min per outage. Rebuild tasks P2
// (30.11.2026): every wake and ring is on the task (its room, a notice that opens it), never in a chat.
// Where: an agent's tasks on the PC it runs on (devices/sync/home.ts).
// Owns: those passes and their timers. Never: calls a model (except the owner pick), writes "working", plans a look, or
// wakes a paused task.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { isFinished, isPaused, type Task } from '../../shared/model/tasks.ts';
import type { OwnershipService, RuntimeServices } from '../contracts.ts';
import type { TaskServiceImpl } from './service.ts';
import { OutageTracker, isOutage, onlineDeliveryAt } from '../agents/outages.ts';
import { firesHere, homeElsewhere, links } from '../devices/sync/home.ts';
import { DueTimer, REAL_DUE_TIMERS } from '../people/due-timer.ts';
import type { Timers } from '../people/join.ts';
import { interruptedNote, installReceipt, wakeInstaller } from './recover-notes.ts';
import { causeOf, restartNote, type RestartCause } from '../agents/restart-note.ts';
import { clockText, profileZone } from '../context/time.ts';
import { giveTask, pickOwner, tell } from './give.ts';
import { handOver } from './owners.ts';
import { KvRepo } from '../store/kv.ts';
import { followUpPass } from './follow-up.ts';
import { escalationPass } from './stuck-escalation.ts';
import { MorningPass } from './morning.ts';
import { nextWorkStart, ringAt } from '../../shared/model/day-settings.ts';
import { dayZone, daySettings } from '../day/clock.ts';
import { againIn, PACE } from '../../shared/flow/again.ts';
import { SETTLE_MS } from '../schedules/scheduler.ts';

const HOUR_MS = 3600_000;

export type TurnInput = Parameters<OwnershipService['afterTurn']>[0];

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
  private checkingWaits = false;
  readonly morning: MorningPass;
  private offs: Array<() => void> = [];
  private routing = new Set<string>();

  constructor(deps: WatchDeps, timers: Timers = REAL_DUE_TIMERS) {
    this.s = deps;
    this.due = new DueTimer(timers, () => deps.clock.now(), () => { this.ring(); this.checkWaits(); });
    this.morning = new MorningPass(deps, timers);
  }

  private get t(): TaskServiceImpl { return this.s.tasks as unknown as TaskServiceImpl; }

  // ------------------------------------------------------------- the follow-up of a turn

  afterTurn(input: TurnInput): void {
    const task = this.t.repo.get(input.taskId);
    if (!task || isFinished(task.status) || task.assigneeKind !== 'agent' || task.assigneeId !== input.agentId) return; // another agent's turn changes nothing
    if (!isOutage(input.outcome)) this.outageTries(task.id, 0); // a turn that was not an outage ends the run of retries
    if (input.outcome === 'stopped') { this.t.pause(task.id, HUMAN_ID); return; }
    if (isPaused(task)) return;
    const now = this.s.clock.now();
    if (input.progressed) this.t.emit(this.t.mutate(task.id, (draft) => { draft.ledger = { ...draft.ledger, movedAt: now }; }));
    if (input.outcome === 'interrupted') tell(this.s, task.assigneeId!, { reason: 'retry', taskId: task.id, note: interruptedNote('cut', excerpt(task.title, 60)) });
    else if (isOutage(input.outcome)) this.retryLater(task, input.outcome, now + againIn(this.outageTries(task.id, 1), PACE.work, input.retryAfterMs), input.note);
  }

  /** The task's consecutive outage retries (kv, so a restart keeps the count): `add` 1 counts one more and returns it, 0 resets. */
  private outageTries(taskId: string, add: 0 | 1): number {
    try {
      const kv = new KvRepo(this.s.db);
      const key = `outageTries:${taskId}`;
      const had = kv.get<number>('tasks', key) ?? 0;
      if (add === 0) { if (had) kv.delete('tasks', key); return 0; }
      kv.set('tasks', key, had + 1, this.s.clock.now());
      return had + 1;
    } catch { return 1; }
  }

  /** The one retry wake of a task whose turn hit an outage. */
  private retryLater(task: Task, outcome: string, at: number, message?: string): void {
    // Einfach-Runde 29.11.2026: the restart line (agents/restart-note.ts) – a limit, the stall, or no model or account reachable.
    const cause = outcome === 'limit' ? 'limit' : causeOf({ code: 'unavailable', ...(message ? { message } : {}) });
    const zone = (() => { try { return profileZone(this.s); } catch { return undefined; } })();
    this.s.wakes.wake({
      agentId: task.assigneeId!, reason: 'retry', taskId: task.id, dueAt: at,
      coalesceKey: `task:${task.id}`, note: restartNote({ cause, on: excerpt(task.title, 60), at: clockText(this.s.clock.now(), zone) }),
    });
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
        this.s.wakes.wake({ agentId: run.agentId, reason: 'retry', conversationId: run.conversationId, dueAt: now, note: interruptedNote(cutCause(run.error)), coalesceKey: `recover:${run.conversationId}` });
      }
    }
    let continued = 0;
    for (const id of cut) {
      const task = this.t.repo.get(id);
      if (task && !isFinished(task.status) && !isPaused(task) && task.assigneeKind === 'agent' && task.assigneeId && this.watchesHere(task)) {
        tell(this.s, task.assigneeId, { reason: 'retry', taskId: id, note: interruptedNote('restart', excerpt(task.title, 60)) });
        continued++;
      }
    }
    this.pass();
    this.checkWaits();
    this.escalate();
    let receipt: ReturnType<typeof installReceipt>;
    try { receipt = installReceipt(this.s); } catch (error) { this.s.log?.warn('install receipt not read', { error: String(error) }); }
    if (receipt) wakeInstaller(this.s, receipt);
    return continued;
  }

  /** The hourly pass, rows that arrive or change, the end of outages, the rings and the morning pass. Idempotent; returns the stop. */
  start(): () => void {
    if (this.offs.length) return () => this.stop();
    const { bus } = this.s;
    this.backAt = this.s.clock.now();
    const hourly = setInterval(() => { this.pass(); this.checkWaits(); this.escalate(); }, HOUR_MS);
    (hourly as { unref?: () => void }).unref?.();
    const tracker = new OutageTracker(this.accounts(), this.s.catalog?.list() ?? [], this.s.clock.now());
    this.offs = [
      () => clearInterval(hourly),
      bus.on('task.upserted', (task) => { // a row from here or another PC: an owner it lacks, a ring it brings
        const now = this.s.clock.now();
        if (!this.checkingWaits && (task.status === 'waiting' || isFinished(task.status))) { this.nextWait = now; this.armDue(); }
        if (isFinished(task.status)) return;
        if (task.assigneeKind === 'team' || (task.assigneeKind === 'agent' && task.assigneeId && !this.active(task.assigneeId))) this.owner(task);
        if (task.assigneeKind === 'human' && task.at !== undefined && task.at > now && task.at < (this.nextRing ?? Infinity)) { this.nextRing = task.at; this.armDue(); }
      }),
      bus.on('account.upserted', (account) => { if (tracker.account(account, this.s.clock.now())) this.outagesEnded(); }),
      bus.on('account.removed', ({ id }) => tracker.removed(id)),
      bus.on('models.updated', (list) => { if (tracker.models(list)) this.outagesEnded(); }),
    ];
    try {
      if (this.s.host) this.offs.push(this.s.host.onPower((event) => {
        if (event === 'online') this.outagesEnded(onlineDeliveryAt(this.accounts(), this.s.clock.now()));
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

  /** A row that needs an owner: an older PC's "team" row gets one; an archived agent's goes to its successor. */
  private owner(task: Pick<Task, 'id' | 'assigneeKind' | 'assigneeId'>): void {
    if (task.assigneeKind === 'agent' && task.assigneeId) { if (this.s.org.get(task.assigneeId)?.archivedAt !== undefined) handOver(this.t, task.assigneeId); return; }
    const row = this.t.repo.get(task.id);
    if (!row || !this.watchesHere(row) || this.routing.has(row.id)) return;
    this.routing.add(row.id);
    void pickOwner(this.t, row, SYSTEM_ID)
      .then((to) => { const fresh = this.t.repo.get(row.id); if (fresh?.assigneeKind === 'team' && !isFinished(fresh.status)) giveTask(this.t, row.id, to, SYSTEM_ID); })
      .catch((error: unknown) => this.s.log?.warn('giving an ownerless task an owner failed', { taskId: row.id, error: String(error) }))
      .finally(() => this.routing.delete(row.id));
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
      if (this.peopleHere()) {
        const zone = dayZone(this.s);
        const { workStart } = daySettings(this.s);
        for (const task of this.t.repo.ringsDue(now)) {
          const at = ringAt(task, zone, workStart);
          if (at === undefined || at > now || (task.ledger.ringedAt ?? 0) >= at || isPaused(task)) continue; // not due, rung (here or on another PC), or paused
          if (now < settleEnd && at < this.backAt!) { settling = true; continue; } // came due while this PC was away: the sync first
          if (!this.stamp(task.id, at)) continue; // not stamped: it rings at the next pass – never twice
          const timer = task.widget?.type === 'timer'; // a timer rings with its own words
          tell(this.s, task.assigneeId ?? HUMAN_ID, { kind: 'todo', title: timer ? excerpt(task.title, 80) : `Due: ${excerpt(task.title, 80)}`, body: excerpt(task.notes, 160), taskId: task.id });
          pushed++;
        }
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

  /** An account or a model came back (or the host is online): the outage retries of agent work go at `at`. */
  private outagesEnded(at = this.s.clock.now()): void {
    for (const agent of this.s.org.list()) {
      if (agent.archivedAt !== undefined) continue;
      for (const wake of this.s.wakes.list(agent.id)) {
        if (wake.claimedAt !== undefined || wake.reason !== 'retry' || !wake.taskId || wake.dueAt <= at || wake.dueAt > at + PACE.work.max) continue;
        this.s.wakes.wake({ agentId: agent.id, reason: 'retry', taskId: wake.taskId, ...(wake.conversationId ? { conversationId: wake.conversationId } : {}), dueAt: at, coalesceKey: `task:${wake.taskId}`, note: wake.note });
      }
    }
  }

  /** Where the task's owner lives: an agent where it runs, a person's work on the CEO PC with the smallest id. */
  private watchesHere(task: Task): boolean {
    if (task.assigneeKind === 'agent' && task.assigneeId) return !homeElsewhere(this.s, task.assigneeId);
    return this.peopleHere();
  }

  /** The people's rings and ownerless rows are this PC's: the CEO PC with the smallest id among those not gone (home.ts firesHere), never an employee's PC. */
  private peopleHere(): boolean {
    try {
      if (links(this.s.db).some(({ link }) => link.kind === 'employer')) return false;
      return firesHere(this.s, HUMAN_ID);
    } catch { return true; }
  }

  private active(agentId: string): boolean {
    const agent = this.s.org.get(agentId);
    return agent !== undefined && agent.archivedAt === undefined;
  }

  private accounts() {
    try { return this.s.accounts?.list() ?? []; } catch { return []; }
  }
}
