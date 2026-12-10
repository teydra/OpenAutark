// The ONE timer of the runtime, armed for min(next due schedule, next future wake, next job of the runtime's own –
// `every`, nothing stored and nothing the person sees) and re-armed on every change,
// on power resume and after clock jumps – no polling loop. Due schedules are taken with a compare-and-swap on
// next_at (+ lease marker), so an occurrence fires once even with two processes; catch-up after the PC was off
// follows the spec's policy: 'once' (default, one late fire), 'all' (every missed occurrence, capped) or 'skip'
// (drop fires later than the grace period). Due wakes are announced to the dispatcher through onDueWakes(); wakes
// due "now" are announced immediately (microtask batch). B-044: each arm reports the earliest due time to
// `nextDue` (next-due.json, settled at stop); `pausedBy`: an agent never resumes the person's pause. B-054: only a
// scheduled message requires a chat; a reminder needs none (Quests round 20.11.2026: the kinds are message and reminder). B-080: a stopped
// schedule without a recorded pause has ended (its runs are used up) – a new spec brings it back. F06 (16.11.2026):
// list/get show an active schedule another PC fires with its next time (`shown`, never stored).
// The person's posts fire on every PC of theirs (devices/sync/home.ts scheduleFiresHere): each occurrence's message id is
// fixed (fire.ts postKey), an interval is stored anchored (so every PC computes the same occurrences), a post already in
// the chat from another PC is not sent again (`posted`), and after a start, a resume or a clock jump they wait SETTLE_MS
// (`settleUntil`) so the sync can bring what another PC sent, paused or changed meanwhile.
// 3.4.53: a watch (spec.watch) has no time – it stays active without next_at and fires through runtime/watch/fire.ts.
// Owns: schedule CRUD, timing and firing. Never: runs agents (the dispatcher claims wakes).

import { HUMAN_ID, newId } from '../../shared/ids.ts';
import { syncedId } from '../numbers/index.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import type { RuntimeServices, Scheduler } from '../contracts.ts';
import type { Schedule, ScheduleRun, ScheduleSpec } from '../../shared/model/tasks.ts';
import type { NextDueSink } from './next-due.ts';
import { ScheduleRepo } from './repo.ts';
import { anchoredSpec, firesBetween, isOneOff, nextFire, validateSpec } from './spec.ts';
import { ScheduleGone, announceCreated, fireSchedule } from './fire.ts';
import { previewTimes } from './preview.ts';

export const MAX_TIMER_MS = 2 ** 31 - 1; // setTimeout overflows above this (~24.8 days)
/** How long the person's posts wait after a start, a resume or a clock jump: the sync brings the other PCs' news first. */
export const SETTLE_MS = 60_000;

/** The one timer shape (shared/flow/timers.ts), still named here for the files that import it from this one. */
export type { Timers };

export type SchedulerDeps = Pick<RuntimeServices, 'db' | 'bus' | 'clock' | 'wakes' | 'chats' | 'tasks'>
  & Partial<Pick<RuntimeServices, 'host' | 'notifications' | 'log'>>;

export interface SchedulerOptions {
  timers?: Timers;
  graceMs?: number; // 'skip' policy: fires later than this are dropped (default 2 min)
  maxCatchUp?: number; // 'all' policy cap (default 50)
  maxAgentSchedules?: number; // active schedules per agent (default 200)
  nextDue?: NextDueSink; // told the earliest due time on every arm (undefined: nothing due), settled at stop
  settleMs?: number; // the person's posts wait this long after a start, resume or clock jump (default SETTLE_MS)
}

type CreateInput = Parameters<Scheduler['create']>[0];

export class SchedulerImpl implements Scheduler {
  private readonly s: SchedulerDeps;
  private readonly repo: ScheduleRepo;
  private readonly timers: Timers;
  private readonly o: Required<Omit<SchedulerOptions, 'timers' | 'nextDue'>> & Pick<SchedulerOptions, 'nextDue'>;
  private readonly lease = newId('sch').slice(4); // per-process marker for audit/debugging
  private readonly dueListeners = new Set<(agentIds: string[]) => void>();
  private readonly unsubscribe: Array<() => void> = [];
  private timer: unknown;
  private expectedAt?: number;
  private wakeScanAt = 0;
  private immediate = new Set<string>();
  private flushQueued = false;
  private running = false;
  private settleUntil = 0; // the person's posts wait until then (after a start, resume or clock jump)
  private readonly jobs = new Set<{ at: number; everyMs: number; run: () => Promise<unknown> }>();

  constructor(deps: SchedulerDeps, options: SchedulerOptions = {}) {
    this.s = deps;
    this.repo = new ScheduleRepo(deps.db);
    this.timers = options.timers ?? realTimers;
    this.o = { graceMs: options.graceMs ?? 120_000, maxCatchUp: options.maxCatchUp ?? 50, maxAgentSchedules: options.maxAgentSchedules ?? 200, settleMs: options.settleMs ?? SETTLE_MS, nextDue: options.nextDue };
  }

  // ------------------------------------------------------------- lifecycle

  start(): void {
    if (this.running) return;
    this.running = true;
    this.wakeScanAt = this.s.clock.now();
    this.settleUntil = this.wakeScanAt + this.o.settleMs;
    this.unsubscribe.push(this.s.wakes.onChange(({ agentId, dueAt }) => {
      if (dueAt !== undefined && dueAt <= this.s.clock.now()) this.announce([agentId]);
      this.arm();
    }));
    if (this.s.host) {
      this.unsubscribe.push(this.s.host.onPower(event => {
        if (event === 'resume') this.settleUntil = this.s.clock.now() + this.o.settleMs;
        if (event === 'resume' || event === 'unlock') this.tick('power');
      }));
    }
    // Wakes already due (e.g. left from before a restart) and missed schedules.
    this.announce(this.s.wakes.dueAgents(this.wakeScanAt));
    this.tick('start');
  }

  async stop(): Promise<void> { // no timer or report after this; resolves once the last report is on disk
    this.running = false;
    if (this.timer !== undefined) this.timers.clear(this.timer);
    this.timer = undefined;
    for (const off of this.unsubscribe.splice(0)) off();
    await this.o.nextDue?.settle?.();
  }

  onDueWakes(listener: (agentIds: string[]) => void): () => void {
    this.dueListeners.add(listener);
    return () => this.dueListeners.delete(listener);
  }

  every(everyMs: number, at: number, run: () => Promise<unknown>): () => void {
    const job = { at, everyMs, run };
    this.jobs.add(job);
    this.arm();
    return () => { this.jobs.delete(job); this.arm(); };
  }

  private runJobs(now: number): void {
    for (const job of this.jobs) {
      if (job.at > now) continue;
      job.at = Infinity; // not due again while it runs
      void Promise.resolve().then(job.run)
        .catch((error) => this.s.log?.warn('scheduler: job failed', { error: String(error) }))
        .finally(() => { job.at = this.s.clock.now() + job.everyMs; this.arm(); });
    }
  }

  arm(): void {
    if (this.timer !== undefined) this.timers.clear(this.timer);
    this.timer = undefined;
    if (!this.running) return;
    const now = this.s.clock.now();
    if (this.wakeScanAt > now) this.wakeScanAt = now; // clock went backwards
    const settling = now < this.settleUntil;
    const posts = settling ? this.repo.nextAt('posts') : undefined; // the person's posts wait for the sync
    const candidates = [this.repo.nextAt(settling ? 'others' : 'all'), posts === undefined ? undefined : Math.max(posts, this.settleUntil), this.s.wakes.nextDueAfter(this.wakeScanAt)]
      .filter((t): t is number => t !== undefined);
    const due = candidates.length ? Math.min(...candidates) : undefined;
    try { this.o.nextDue?.report(due); } catch (error) { this.s.log?.warn('next-due report failed', { error: String(error) }); }
    // a job of the runtime's own never starts a closed app: it is not part of the next-due report
    const next = Math.min(due ?? Infinity, ...[...this.jobs].map((job) => job.at));
    if (next === Infinity) { this.expectedAt = undefined; return; }
    const delay = Math.min(Math.max(next - now, 0), MAX_TIMER_MS);
    this.expectedAt = now + delay;
    this.timer = this.timers.set(() => { this.timer = undefined; this.tick('timer'); }, delay);
  }

  /** Processes everything due now, then re-arms. Safe to call any time. */
  tick(source: 'timer' | 'power' | 'start' | 'manual' = 'manual'): void {
    const now = this.s.clock.now();
    if (source === 'timer' && this.expectedAt !== undefined && Math.abs(now - this.expectedAt) > 60_000) {
      this.s.log?.info('scheduler: clock jump detected', { driftMs: now - this.expectedAt });
      this.settleUntil = now + this.o.settleMs; // the PC slept: its links come back first
    }
    const which = now < this.settleUntil ? 'others' : 'all';
    for (let batch = 0; batch < 20; batch++) {
      const due = this.repo.due(now, 100, which);
      for (const schedule of due) this.fire(schedule, now);
      if (due.length < 100) break;
    }
    if (this.wakeScanAt > now) this.wakeScanAt = now;
    const agents = this.s.wakes.dueBetween(this.wakeScanAt, now);
    this.wakeScanAt = now;
    this.announce(agents);
    this.runJobs(now);
    this.arm();
  }

  // ------------------------------------------------------------- CRUD

  create(input: CreateInput): Schedule {
    const now = this.s.clock.now();
    const error = validateSpec(input.spec, { minEveryMs: 60_000 });
    if (error) throw new WorkforceError('bad_request', error);
    // B-054: only a scheduled message posts into a chat; a reminder needs none.
    if (input.kind === 'message' && !input.conversationId) throw new WorkforceError('bad_request', 'A scheduled message is posted in a chat: pass chatId.');
    if (input.kind === 'reminder' && input.ownerId === HUMAN_ID) throw new WorkforceError('bad_request', 'Reminders belong to agents; the person keeps a time as a to-do (its at).');
    if (input.ownerId !== HUMAN_ID && this.repo.activeCount(input.ownerId) >= this.o.maxAgentSchedules) throw new WorkforceError('conflict', 'Too many active schedules for this agent.');
    const schedule: Schedule = {
      // identity-sync P4: a new schedule's id is this device's next stamp of its owner (runtime/numbers syncedId)
      id: syncedId(this.s.db, 'sch', now, input.ownerId), ownerId: input.ownerId, kind: input.kind, title: input.title.trim() || input.kind, spec: anchoredSpec(input.spec, now),
      payload: input.payload ?? {}, runs: 0, active: input.active ?? true, createdAt: now,
    };
    if (input.conversationId) schedule.conversationId = input.conversationId;
    if (input.taskId) schedule.taskId = input.taskId;
    const first = this.firstFire(schedule.spec, now);
    if (first !== undefined) schedule.nextAt = first; else if (!schedule.spec.watch) schedule.active = false; // a watch has no time (runtime/watch)
    this.repo.insert(schedule);
    const shown = this.shown(schedule);
    this.s.bus.emit('schedule.upserted', shown);
    try { announceCreated(schedule, this.s); } catch (err) { this.s.log?.warn('schedule status line failed', { error: String(err) }); }
    this.arm();
    return shown;
  }

  update(id: string, patch: Partial<Pick<Schedule, 'conversationId' | 'title' | 'spec' | 'payload' | 'active'>>, by?: string): Schedule {
    const schedule = this.require(id);
    const agent = by !== undefined && by !== HUMAN_ID;
    if (patch.active && !schedule.active && agent && this.pausedByPerson(schedule)) throw new WorkforceError('forbidden', 'The person paused this schedule; only they can resume it.');
    if (patch.spec) {
      const error = validateSpec(patch.spec, { minEveryMs: 60_000 });
      if (error) throw new WorkforceError('bad_request', error);
      schedule.spec = anchoredSpec(patch.spec, this.s.clock.now());
    }
    if (patch.title !== undefined) schedule.title = patch.title.trim() || schedule.title;
    if (patch.conversationId) schedule.conversationId = patch.conversationId; // Settings › Scheduled: a message moves to another chat
    if (patch.payload) schedule.payload = { ...schedule.payload, ...patch.payload };
    if (patch.active === false && by !== undefined && (schedule.active || !agent)) schedule.pausedBy = by; // the person's pause always counts
    else if (patch.active) delete schedule.pausedBy;
    if (patch.active !== undefined) schedule.active = patch.active;
    // B-080 (live: Nora's used-up reminder got a new time and stayed off): a new spec brings an ended schedule back; one
    // with a recorded pause (the person's or an agent's) keeps it.
    if (patch.spec && !schedule.active && schedule.pausedBy === undefined && patch.active !== false) schedule.active = true;
    if (patch.spec || patch.active === true) {
      const next = this.firstFire(schedule.spec, this.s.clock.now());
      const exhausted = schedule.spec.maxRuns !== undefined && schedule.runs >= schedule.spec.maxRuns;
      if ((next === undefined && !schedule.spec.watch) || exhausted) { schedule.active = false; delete schedule.nextAt; } else if (next !== undefined) schedule.nextAt = next;
    }
    this.repo.save(schedule);
    const shown = this.shown(schedule);
    this.s.bus.emit('schedule.upserted', shown);
    this.arm();
    return shown;
  }

  remove(id: string): void {
    if (!this.repo.delete(id)) return;
    this.s.bus.emit('schedule.removed', { id });
    this.arm();
  }

  list(filter?: { conversationId?: string; ownerId?: string; taskId?: string }): Schedule[] { return this.repo.list(filter).map((schedule) => this.shown(schedule)); }

  get(id: string): Schedule | undefined {
    const schedule = this.repo.get(id);
    return schedule && this.shown(schedule);
  }

  /**
   * Feedback F06 (16.11.2026): a schedule as it is read. An agent's fires on the PC it runs on (devices/sync/tables.ts
   * placeSchedules), so on every other PC it keeps no due time; read there, it carries the next time its spec gives – its
   * display, never written to the row (firing stays with repo.nextAt/take on the PC that fires it).
   */
  private shown(schedule: Schedule): Schedule {
    // A copy: nextAt, nextRuns and recentRuns are display only – the caller's object (maybe one repo.save writes later) stays as stored.
    const recentRuns = this.repo.recentRuns(schedule.id);
    const view: Schedule = recentRuns.length ? { ...schedule, recentRuns } : { ...schedule };
    if (!view.active) return view;
    const now = this.s.clock.now();
    try {
      if (view.spec.maxRuns !== undefined && view.runs >= view.spec.maxRuns) return view;
      const next = view.nextAt ?? this.firstFire(view.spec, now);
      if (next !== undefined) {
        view.nextAt = next;
        view.nextRuns = previewTimes(view.spec, now, { firstAt: next, runs: view.runs });
      }
    } catch { /* a spec that no longer computes has no preview */ }
    return view;
  }

  next(spec: ScheduleSpec, after: number): number | undefined { return nextFire(spec, after); }

  /**
   * The person's pause: pausedBy 'human'. B-080 (live: 45 inactive rows, all used-up one-offs, read as the person's pause
   * by the pre-B-044 fallback, so an agent's paused:false was refused): the stored pausedBy is the only rule.
   */
  private pausedByPerson(schedule: Schedule): boolean {
    return schedule.pausedBy === HUMAN_ID;
  }

  // ------------------------------------------------------------- firing

  /** First fire: a past one-off `at` still fires (late, once); everything else strictly after now. */
  private firstFire(spec: ScheduleSpec, now: number): number | undefined {
    if (isOneOff(spec) && spec.at! <= now) {
      return spec.until !== undefined && spec.at! > spec.until ? undefined : spec.at;
    }
    return nextFire(spec, now);
  }

  private fire(schedule: Schedule, now: number): void {
    const occurrence = schedule.nextAt!;
    const spec = schedule.spec;
    // Interval schedules are anchored at their previous occurrence (no drift, no catch-up storm).
    const anchored: ScheduleSpec = spec.everyMs !== undefined && spec.at === undefined ? { ...spec, at: occurrence } : spec;
    const policy = spec.catchUp ?? 'once';
    let next: number | undefined;
    let occurrences = [occurrence];
    let missed: { at: number; reason: string } | undefined;
    try {
      next = nextFire(anchored, now);
      if (policy === 'skip' && now - occurrence > this.o.graceMs) {
        occurrences = [];
        missed = { at: occurrence, reason: 'Too late to catch up' };
      } else {
        if (policy === 'all') occurrences = [occurrence, ...firesBetween(anchored, occurrence, now, this.o.maxCatchUp - 1)];
        const remaining = spec.maxRuns === undefined ? Infinity : Math.max(0, spec.maxRuns - schedule.runs);
        occurrences = occurrences.slice(0, remaining);
        // Keep one entry for the first omitted occurrence, not a row for every minute a PC was off.
        if (occurrences.length && occurrences.length < remaining && occurrence < now) {
          const omitted = nextFire(anchored, occurrences[occurrences.length - 1]);
          if (omitted !== undefined && omitted <= now) missed = {
            at: omitted, reason: policy === 'all' ? 'Catch-up limit reached' : policy === 'skip' ? 'Missed runs are not replayed' : 'Only one missed run is replayed',
          };
        }
      }
    } catch (error) {
      // A stored spec that no longer computes (e.g. restored from another version) must not
      // stop the single timer or the runtime start: switch it off, visibly.
      this.s.log?.error('schedule fire failed', { scheduleId: schedule.id, error: String(error) });
      if (this.repo.take(schedule.id, occurrence, { lastAt: schedule.lastAt ?? now, addRuns: 0, active: false, lease: `${this.lease}:${now}`, spec })) {
        this.publishRuns(schedule.id, [{ plannedAt: occurrence, handledAt: now, status: 'failed', reason: 'Invalid schedule rule' }]);
      }
      return;
    }
    const runs = schedule.runs + occurrences.length;
    const active = next !== undefined && (spec.maxRuns === undefined || runs < spec.maxRuns);
    const taken = this.repo.take(schedule.id, occurrence, {
      nextAt: active ? next : undefined, lastAt: occurrences.length ? now : schedule.lastAt ?? now,
      addRuns: occurrences.length, active, lease: `${this.lease}:${now}`, spec, // bridge 0.3.21: an old interval's start is stored with it
    });
    if (!taken) return; // another process (or a re-entrant tick) fired this occurrence
    const history: ScheduleRun[] = [];
    for (const at of occurrences) {
      const result = this.execute(schedule, at);
      history.push({ plannedAt: at, handledAt: now, status: result.status, ...(result.reason ? { reason: result.reason } : {}) });
      if (result.stop) { missed = undefined; break; }
    }
    if (missed) history.push({ plannedAt: missed.at, handledAt: now, status: 'missed', reason: missed.reason });
    this.publishRuns(schedule.id, history);
  }

  private publishRuns(id: string, history: ScheduleRun[]): void {
    try { this.repo.recordRuns(id, history); } catch (error) {
      this.s.log?.warn('schedule history write failed', { scheduleId: id, error: String(error) });
    }
    const updated = this.get(id);
    if (updated) this.s.bus.emit('schedule.upserted', updated);
  }

  /**
   * Whether the post of this occurrence – or of a later one – is already in the chat: another PC of the person's fired it
   * and the row came here with the sync (meta.scheduleId + plannedAt, no extra field). A PC that comes back and finds its
   * old due time then only moves on. Reminders wake an agent on the one PC it runs on.
   */
  private posted(schedule: Schedule, occurrence: number): boolean {
    if (schedule.kind !== 'message' || !schedule.conversationId) return false;
    try {
      return this.s.db.get(
        `SELECT 1 AS hit FROM messages WHERE conversation_id = ? AND json_extract(meta, '$.scheduleId') = ? AND json_extract(meta, '$.plannedAt') >= ? LIMIT 1`,
        [schedule.conversationId, schedule.id, occurrence]) !== undefined;
    } catch { return false; }
  }

  /** Records the scheduler's effect, not whether the dispatcher started or finished the agent's turn. */
  private execute(schedule: Schedule, occurrence: number): Pick<ScheduleRun, 'status' | 'reason'> & { stop?: boolean } {
    if (this.posted(schedule, occurrence)) return { status: 'skipped', reason: 'Already sent on another PC' };
    try {
      fireSchedule(schedule, occurrence, this.s);
      return { status: schedule.kind === 'reminder' ? 'wake-queued' : 'sent' };
    } catch (error) {
      if (error instanceof ScheduleGone) {
        this.deactivate(schedule.id);
        this.s.log?.info('schedule deactivated', { scheduleId: schedule.id, reason: error.message });
        return { status: 'skipped', reason: error.message, stop: true };
      }
      this.s.log?.error('schedule fire failed', { scheduleId: schedule.id, error: String(error) });
      return { status: 'failed', reason: schedule.kind === 'reminder' ? 'Could not queue the wake' : 'Could not send the message' };
    }
  }

  /** Switches a schedule off; fire() emits after recording this run. */
  private deactivate(id: string): void {
    const current = this.repo.get(id);
    if (!current) return;
    current.active = false;
    delete current.nextAt;
    this.repo.save(current);
  }

  private announce(agentIds: string[]): void {
    for (const id of agentIds) this.immediate.add(id);
    if (!this.immediate.size || this.flushQueued) return;
    this.flushQueued = true;
    queueMicrotask(() => {
      this.flushQueued = false;
      const batch = [...this.immediate];
      this.immediate.clear();
      if (!batch.length) return;
      for (const listener of this.dueListeners) {
        try { listener(batch); } catch (error) { this.s.log?.error('onDueWakes listener failed', { error: String(error) }); }
      }
    });
  }

  private require(id: string): Schedule {
    const schedule = this.repo.get(id);
    if (!schedule) throw new WorkforceError('not_found', 'Schedule not found.', { details: { scheduleId: id } });
    return schedule;
  }
}
