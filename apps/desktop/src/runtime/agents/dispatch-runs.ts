// The dispatcher's running turns: at most one per agent, each with its bookkeeping record (RunEntry)
// from the start to its settled wakes. start() builds the TurnRequest and runs the executor a
// microtask later (never inside the caller's pump); at the end the claimed wakes are done (or go back
// to the queue after a shutdown/urgent abort), the run leaves the running map – whatever the end: done, failed, skipped,
// stopped, cut, crashed or released – and with it the agent's "working" (dispatch-live.ts publishes the map; nothing
// about running work is stored) and the dispatcher hands the freed slot on (onEnded); keeping awake follows the activity
// event (runtime/day/keep-awake.ts).
// Every abort names its kind in TurnControl.stopKind and the abort reason's details.stopKind (the
// first one decides; the fake engine reads it, engines/fake.ts): interrupt/cancelRun = the human
// pressed Stop ('human', the task pauses), urgent = 'urgent', stop() = 'shutdown'. The person's Stop
// and a shutdown drop a deferred urgent interrupt, and a Stop after an urgent cut makes it a stop
// (wakes done) – stopped work never comes back through the urgent hand-over.
// B-054: the turn carries its group's origin (TurnRequest.origin; the activity rows show it). Einfach-Runde 2 point 3 (one
// way back): a turn that failed in a way that heals itself (TurnOutcome.wait – an account, a limit, the engine; no tool
// with an unknown effect ran) puts its wakes back with its restart line, due after againIn(attempts, PACE.work) – a chat's,
// a task's and a chat-free run's alike, they differ only in which wake goes back. A failed or crashed run with neither
// chat nor task (a mail, a connector event) has nowhere else to keep its note: its wakes go back after any failure.
// B-057 lanes: the running map is keyed by lane – the agent's main lane is its id (one main turn per agent, as before:
// has/get name it), a split's lane `<agentId>#<splitId>` (dispatch-lanes.ts starts it through launch()). A split lane counts
// toward its agent's parts at once (settings ai.partsAtOnce; B-080: no global limit), every lane stops with haltAll/stop() and shows in the activity rows (AgentActivity.split and its parent's chat,
// listed after the main lanes – consumers that want the agent's own turn in a chat skip split rows); a split lane has no
// wakes, and the agent works while any of its lanes runs.
// A split turn that planned no run or crashed tells the split service (split-turn.ts turnEndedEarly), a crashed main run too –
// a run a mail started as well (16.11.2026: it works with every tool and can split).
// B-059 (dispatch-settle.ts): #17 a crashed turn's streaming bubble fails and its task gets its after-turn handling;
// #18 a main-lane turn still running RELEASE_MS after its abort is released – run closed, cut calls unknown, its wakes
// settled as its abort said, the slot handed on; the late end of the hung work changes no bookkeeping here. B-057: a split
// lane too – its run closed; after the person's Stop the split service is told (turnEndedEarly: stopped), after a
// shutdown's cut it hears the hung turn's own late end.
// Runde „Halb“ 21.11.2026: the wakes of groups riding along in a turn (TurnRequest.riders) are done only when it ended done –
// every other end (failed, cut, skipped, crashed, released) leaves them due again, unspent, for a turn of their own.
// 04.12.2026 (check-in, DESIGN-2 §3): every end of a main-lane turn – done, failed, skipped, cut, crashed or released – goes to
// runtime/idle/turn-end.ts turnEnded in finish, once its wakes are settled: its outcome (RunEntry.outcome: idle, worked,
// unanswered, call, error; a crash is 'failed', a turn released or never started 'interrupted'), the person's Stop, whether
// its wakes went back (`back`) and whether only check-ins started it (RunEntry.checkIn) decide the agent's check-in.
// Owns: the running map (from before routing and the subconscious to the run's end), RunEntry, abort kinds, settling a
// turn's wakes (done, released, or released for a retry), closing a crashed run, live notes and the activity rows (with the route the turn reports,
// B-048 E4.5 – B-080: also after a model switch inside the turn, setModelInTurn – and the origin, B-054; B-083: with the
// turn's temperature and whether its engine sends it, turn-attempt.ts liveRoute).
// Never: decides which agent or group runs next, holds the slot FIFO or urgent picks (dispatcher.ts).

import { mailMarker } from '../tools/mail-scope.ts';
import { verifyWakeInitiator } from '../chat/delivery-initiator.ts';
import { roomOf } from '../tasks/thread.ts';
import type { RuntimeServices, WakeInitiatorEvidence } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { AgentActivity, WakeReason } from '../../shared/model/runs.ts';
import type { Effort } from '../../shared/model/providers.ts';
import type { Origin } from '../../shared/model/origin.ts';
import type { SplitTurn } from '../../shared/model/splits.ts'; // B-057
import { newId } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { StopKind, TurnControl, TurnOutcome, TurnRequest } from './turn-types.ts';
import type { LiveRoute } from './turn-attempt.ts'; // B-083: TurnRoute with the temperature
import { notesOf, wakeIds, type WakeGroup } from './dispatch-groups.ts';
import { personWaits } from './awaited-line.ts';
import { ToolBoundary } from './dispatch-boundary.ts';
import type { LiveStatus } from './dispatch-live.ts';
import { turnEndedEarly } from './split-turn.ts'; // B-057
import { abandonRun, armRelease, CRASH_NOTE, RELEASE_MS, settleCrash } from './dispatch-settle.ts'; // B-059 #17/#18
import { QUEUE_WORDS, longWaitLine, type TurnMemoryGate } from './dispatch-memory.ts';
import { turnEnded, type IdleOutcome } from '../idle/turn-end.ts';
import { isCheckInWake } from '../idle/check-in.ts';
import { againIn, PACE } from '../../shared/flow/again.ts';
import type { Timers } from '../flow/timers.ts';

/**
 * Einfach-Runde 2 point 3: when a failed turn's wakes are due again – the one waiting rule, againIn(attempts, PACE.work):
 * 1 minute, doubling to 30 (attempts counted by WakeQueue.claim; a claim handed back unrun does not count). The provider's
 * retry hint is not added: it is the account's cooling already, and the dispatcher's gate holds the wakes exactly until the
 * first account is free (dispatch-gate.ts) – a hint on the wake would keep the work waiting past an earlier free account.
 */
export function againAt(attempts: number, now: number): number {
  return now + againIn(attempts, PACE.work);
}

/** What a running turn needs from the composition root. */
export interface TurnDeps {
  services: () => RuntimeServices;
  executor: { execute(request: TurnRequest): Promise<TurnOutcome> };
  /** Main and split lanes share admission; their engine is not yet known when the dispatcher picks a wake. */
  memoryGate?: Pick<TurnMemoryGate, 'acquire'>;
  /** B-059 #18: how long an aborted main-lane turn may take to end before it is released (default RELEASE_MS; tests). */
  releaseMs?: number;
  /** The account gate's one timer (dispatch-gate.ts; tests pass fake timers). */
  timers?: Timers;
}

export interface RunEntry {
  runId: string;
  agentId: string;
  /** B-057: its lane – the agent id (main lane) or `<agentId>#<splitId>` (a split's). */
  lane: string;
  /** B-057: the split this lane's turn works for (absent on the main lane). */
  split?: SplitTurn;
  /** Chat of the run (the task's chat when the wakes named only the task). */
  conversationId?: string;
  taskId?: string;
  reason: WakeReason;
  /** B-054: what started the run (the group's origin). */
  origin?: Origin;
  wakeIds: string[];
  /** Runde „Halb“ 21.11.2026: the wakes of the groups riding along (TurnRequest.riders) – done once the turn ended done, else due again. */
  riderWakeIds?: string[];
  /** The turn ended done: its riders were seen. */
  ridden?: boolean;
  /** 04.12.2026: every wake of its group was a check-in and none rode along (runtime/idle counts such turns). */
  checkIn?: boolean;
  /** A person waits on this turn (awaited-line.ts personWaits): the turn gate lets it go first. */
  person?: boolean;
  /** 04.12.2026: how its executor ended (a crash: 'failed' with the error) – the check-in's table reads it in finish. */
  outcome?: IdleOutcome;
  /** B-054: the most claims any of its wakes had (WakeQueue.claim counts them) – the retry's backoff. */
  attempts: number;
  controller: AbortController;
  control: TurnControl;
  note: string;
  /** 11.12.2026: waits at the memory gate, not started (AgentActivity.queued). */
  queued?: AgentActivity['queued'];
  boundary: ToolBoundary; // calls in flight; an urgent interrupt waits for the next boundary
  startedAt: number;
  /** What happens to the claimed wakes afterwards: done, or back to the queue (shutdown/urgent). */
  settle: 'done' | 'release';
  /** Set when its wakes go back after a failure (markRetry): due then (againAt). */
  retryAt?: number;
  /** Einfach-Runde 2 point 3: the restart line the wakes go back with (TurnOutcome.wait). */
  restart?: string;
  /** B-059 #18: released after it ignored its abort – its bookkeeping is done; the late end of the executor changes nothing. */
  released?: boolean;
  releaseMemory?: () => void;
  finished: Promise<void>;
  /** B-048 E4.5: what the turn runs on now (turn.ts bindTurn → request.onRoute; B-080: with its account; B-083: its temperature); absent while it routes. */
  route?: LiveRoute;
}

export class RunningTurns {
  private readonly deps: TurnDeps;
  private readonly live: LiveStatus;
  private readonly onEnded: (agentId: string, split: boolean, ended: RunEntry) => void;
  private readonly running = new Map<string, RunEntry>(); // by lane (B-057): the agent id = its main lane
  /** Einfach-Runde 2 point 3: could routing take an account for the agent now (the dispatcher's gate, dispatch-gate.ts)? */
  private readonly accountsUsable?: (agentId: string) => boolean;
  /** A turn just got its engine (turn.ts bindTurn). */
  private readonly onBound?: (entry: RunEntry) => void;

  constructor(deps: TurnDeps, live: LiveStatus, onEnded: (agentId: string, split: boolean, ended: RunEntry) => void, accountsUsable?: (agentId: string) => boolean, onBound?: (entry: RunEntry) => void) {
    this.deps = deps;
    this.live = live;
    this.onEnded = onEnded;
    this.accountsUsable = accountsUsable;
    this.onBound = onBound;
  }

  /** Every running lane (main and split). */
  get size(): number { return this.running.size; }
  /** The agent's main lane runs. */
  has(agentId: string): boolean { return this.running.has(agentId); }
  /** The agent's main-lane turn. */
  get(agentId: string): RunEntry | undefined { return this.running.get(agentId); }
  entries(): RunEntry[] { return [...this.running.values()]; }
  byRunId(runId: string): RunEntry | undefined { return [...this.running.values()].find((item) => item.runId === runId); }
  /** B-057: the turn on that lane. */
  lane(key: string): RunEntry | undefined { return this.running.get(key); }
  /** B-057: running split lanes (of one agent). */
  lanes(agentId?: string): RunEntry[] { return this.entries().filter((entry) => entry.split && (!agentId || entry.agentId === agentId)); }

  /** 06.12.2026: how many running turns each account carries now (Settings › Models "Running now") – kept out of activity(), which phones hear. */
  accountsInUse(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const id of [...this.running.values()].map((entry) => entry.route?.accountId)) if (id) counts[id] = (counts[id] ?? 0) + 1;
    return counts;
  }

  /** B-057: main lanes first (a lookup by agent and chat finds the agent's own turn), split lanes after them. */
  activity(): AgentActivity[] {
    return [...this.running.values()]
      .sort((a, b) => Number(Boolean(a.split)) - Number(Boolean(b.split)) || a.startedAt - b.startedAt)
      .map((entry) => {
        const item: AgentActivity = { agentId: entry.agentId, runId: entry.runId, note: entry.note, startedAt: entry.startedAt };
        if (entry.conversationId) item.conversationId = entry.conversationId;
        if (entry.taskId) item.taskId = entry.taskId;
        if (entry.origin) item.origin = entry.origin;
        if (entry.route) Object.assign(item, { model: entry.route.model, modelName: entry.route.modelName, effort: entry.route.effort, engine: entry.route.engine }); // never the account
        if (entry.route?.local) item.local = true; // 3.4.77a: tools-meta reads the turn's lean answer here
        if (entry.route?.temperature !== undefined) Object.assign(item, { temperature: entry.route.temperature, temperatureSent: entry.route.temperatureSent === true }); // B-083
        if (entry.queued) item.queued = entry.queued;
        if (entry.boundary.inFlight) item.toolCalls = entry.boundary.inFlight;
        const split = entry.split; // B-057: a split's lane – its row reports its parent's chat (the chat's live block, F-52 views)
        if (split) item.split = { id: split.splitId, groupId: split.groupId, idx: split.idx, of: split.of, parentRunId: split.parentRunId, title: split.title };
        if (split?.parentConversationId) item.conversationId = split.parentConversationId;
        return item;
      });
  }

  /** Hook for ToolRegistryOptions: a call of that run started or ended (by call id, dispatch-boundary.ts). */
  setCall(ctx: { agentId: string; runId: string; callId: string }, running: boolean): void {
    this.ofRun(ctx.agentId, ctx.runId)?.boundary.tool(ctx.callId, running);
  }

  /** The running turn of that run on any lane of the agent (the main lane first). */
  private ofRun(agentId: string, runId: string): RunEntry | undefined {
    const main = this.running.get(agentId);
    if (main?.runId === runId) return main;
    return this.lanes(agentId).find((entry) => entry.runId === runId);
  }

  /** Starts the turn of `group` for an agent that has none running (the dispatcher checked); `riders` ride along in it (dispatch-groups.ts ridersOf). */
  start(services: RuntimeServices, agent: Agent, group: WakeGroup, riders: WakeGroup[] = []): void {
    let conversationId = group.conversationId; // a task's run works in the task's room (agents/turn-prepare.ts makes it): its live bar shows there
    if (!mailMarker(group.origin) && !conversationId && group.taskId) {
      try { const task = services.tasks.get(group.taskId); conversationId = task ? roomOf(task) : undefined; } catch { conversationId = undefined; }
    }
    const now = services.clock.now();
    const entry = runEntry({
      runId: newId('run', now), agentId: agent.id, lane: agent.id, conversationId, taskId: group.taskId, reason: group.reason,
      ...(group.origin ? { origin: group.origin } : {}), wakeIds: wakeIds([group]),
      attempts: Math.max(0, ...group.wakes.map((wake) => wake.attempts ?? 0)), startedAt: now,
      ...(riders.length ? { riderWakeIds: wakeIds(riders) } : {}),
    });
    if (!riders.length && group.wakes.length && group.wakes.every(isCheckInWake)) entry.checkIn = true;
    if (personWaits(services, agent.id, group, conversationId)) entry.person = true;
    let snapshot: WakeInitiatorEvidence | undefined;
    try {
      snapshot = services.wakes.takeRunInitiator?.([...entry.wakeIds, ...(entry.riderWakeIds ?? [])], source =>
        !!group.conversationId && !group.taskId && !group.origin && group.reason === 'message'
        && !riders.length // a single exact message cannot be the source of a second chat's wake
        && verifyWakeInitiator(services, agent.id, group.conversationId, source));
    } catch { /* The turn still owns its claims and settles them normally. */ }
    this.launch(services, entry, {
      runId: entry.runId, agentId: agent.id, conversationId: group.conversationId, taskId: group.taskId,
      ...(snapshot && group.conversationId ? { initiator: { ...snapshot, runId: entry.runId, agentId: agent.id, conversationId: group.conversationId } } : {}),
      reason: group.reason, ...(group.origin ? { origin: group.origin } : {}), ...(group.originNote ? { originNote: group.originNote } : {}),
      notes: notesOf(group),
      ...(riders.length ? { riders: riders.map((rider) => ({ conversationId: rider.conversationId!, notes: notesOf(rider) })) } : {}),
    });
  }

  /** Runs `entry`'s turn on its lane (B-057: dispatch-lanes.ts starts split lanes here); the request gets the live hooks. */
  launch(services: RuntimeServices, entry: RunEntry, base: Omit<TurnRequest, 'signal' | 'control' | 'onStatus' | 'onTool' | 'onRoute'>): void {
    this.running.set(entry.lane, entry);
    armRelease(entry, this.deps.releaseMs ?? RELEASE_MS, () => this.release(entry)); // B-059 #18 (B-057: split lanes too)
    this.live.emit(); // the agent works from now on, before routing and the subconscious
    const request: TurnRequest = {
      ...base, signal: entry.controller.signal, control: entry.control,
      onStatus: (note) => this.onStatus(entry, note),
      onTool: (callId, running) => entry.boundary.tool(callId, running),
      onRoute: (route) => this.onRoute(entry, route),
    };
    // Nobody awaits a normal run: a failure in the bookkeeping must not become an unhandled rejection.
    entry.finished = this.execute(request, entry).catch((error: unknown) => {
      services.log.error('dispatcher run bookkeeping failed', { agentId: entry.agentId, runId: entry.runId, error: String(error) });
    });
  }

  private async execute(request: TurnRequest, entry: RunEntry): Promise<void> {
    await Promise.resolve(); // never run the executor (or finish) inside pump()
    const services = this.deps.services();
    try {
      if (!request.signal.aborted && this.deps.memoryGate) {
        let queued = false;
        entry.releaseMemory = await this.deps.memoryGate.acquire({ runId: entry.runId, split: entry.split, person: entry.person, signal: request.signal }, (note) => {
          const hold: 'memory' | 'busy' = note.short === 'busy' ? 'busy' : 'memory';
          entry.queued = hold;
          if (note.waitedMs !== undefined) { this.onStatus(entry, longWaitLine(note)); return; } // a long wait, in plain words
          queued = true;
          services.log.info(hold === 'busy' ? 'turn waiting – autark is busy' : 'turn waiting for memory headroom', { agentId: entry.agentId, runId: entry.runId, splitId: entry.split?.splitId, ...note });
          this.onStatus(entry, QUEUE_WORDS[hold].line);
        });
        entry.queued = undefined;
        if (queued && !request.signal.aborted) this.onStatus(entry, 'Starting turn');
      }
      if (request.signal.aborted) { // interrupted before it started
        if (entry.split) turnEndedEarly(services, entry.runId, entry.split, entry.control.stopKind === 'human' ? 'stopped' : 'cut');
        return;
      }
      const outcome = await this.deps.executor.execute(request);
      entry.outcome = outcome;
      // Finished work is never re-run, even when a shutdown/urgent abort arrived too late.
      if (outcome.status === 'done' || outcome.status === 'skipped') entry.settle = 'done';
      entry.ridden = outcome.status === 'done'; // a skipped turn showed its riders nothing
      if (outcome.status === 'skipped' && entry.split) turnEndedEarly(services, entry.runId, entry.split, 'skipped'); // B-057: no run, no finish
      if (outcome.status === 'failed') services.log.info('turn failed', { agentId: entry.agentId, runId: entry.runId, error: outcome.error });
      if ((outcome.status === 'failed' || outcome.wait) && !this.mailReplyAttempted(services, entry)) this.markRetry(services, entry, outcome.wait?.note);
    } catch (error) {
      services.log.error('turn crashed', { agentId: entry.agentId, runId: entry.runId, error: String(error) });
      entry.outcome = { status: 'failed', error: error instanceof Error ? error.message : String(error) };
      const open = closeRun(services, entry.runId);
      turnEndedEarly(services, entry.runId, entry.split, 'crashed'); // B-057 – a mail-started run's splits too (it splits like any turn)
      if (!mailMarker(entry.origin)) settleCrash(services, entry, open); // B-059 #17: its bubble fails, its task gets its after-turn handling (a mail's run: its retry below)
      if (!this.mailReplyAttempted(services, entry)) this.markRetry(services, entry);
    } finally {
      entry.releaseMemory?.();
      if (!entry.released) this.finish(services, entry); // B-059 #18: a released turn was settled already
    }
  }

  /** B-059 #18: the aborted turn has not ended in time – its run is closed and its lane freed as if it had ended. */
  private release(entry: RunEntry): void {
    if (this.running.get(entry.lane) !== entry) return; // it ended
    const services = this.deps.services();
    entry.released = true;
    entry.releaseMemory?.();
    if (this.mailReplyAttempted(services, entry)) entry.settle = 'done';
    abandonRun(services, entry); // a mail-started run too: its splits hear it (afterParentTurn)
    // B-057: the split service hears the person's Stop now. A shutdown's cut stays 'running' there until its hung turn's
    // late end (or the boot reconcile) puts it back – never a second turn on its session meanwhile (prepareRestart cancel).
    if (entry.split && entry.control.stopKind === 'human') turnEndedEarly(services, entry.runId, entry.split, 'stopped');
    this.finish(services, entry);
  }

  private finish(services: RuntimeServices, entry: RunEntry): void {
    if (this.mailReplyAttempted(services, entry)) { entry.settle = 'done'; entry.retryAt = undefined; }
    entry.boundary.cancel(); // a deferred interrupt of an ended turn has nothing left to cut
    if (this.running.get(entry.lane) === entry) this.running.delete(entry.lane);
    if (!entry.split) { // B-057: a split lane has no wakes
      try {
        if (entry.settle === 'release') services.wakes.release(entry.wakeIds);
        else if (entry.retryAt !== undefined) services.wakes.release(entry.wakeIds, entry.retryAt, false, entry.restart);
        else services.wakes.done(entry.wakeIds);
        if (entry.riderWakeIds) { // riders: seen in a done turn, else due again as if never claimed (their own turn follows)
          if (entry.ridden) services.wakes.done(entry.riderWakeIds);
          else services.wakes.release(entry.riderWakeIds, undefined, true);
        }
      } catch (error) {
        services.log.warn('wake bookkeeping failed', { agentId: entry.agentId, error: String(error) });
      }
      // 04.12.2026: with the wakes settled, the check-in's table moves or ends the agent's one row (runtime/idle/turn-end.ts;
      // it never throws) – before onEnded can start the next turn.
      turnEnded(services, {
        agentId: entry.agentId, conversationId: entry.conversationId, taskId: entry.taskId, stopKind: entry.control.stopKind, checkIn: entry.checkIn,
        back: entry.settle === 'release' || entry.retryAt !== undefined,
      }, entry.outcome ?? { status: 'interrupted' });
    }
    this.live.emit(); // B-057: its splits still running keep the agent working after the main turn
    this.onEnded(entry.agentId, entry.split !== undefined, entry);
  }

  /** B-054: a failed run with neither chat nor task keeps its wakes for a retry with backoff (a stop or shutdown decides itself). */
  private mailReplyAttempted(services: RuntimeServices, entry: RunEntry): boolean {
    return mailMarker(entry.origin) && services.runs.items(entry.runId).some(item => item.kind === 'note' && item.data.mailReplyAttempted === true);
  }

  /**
   * Einfach-Runde 2 point 3 – one way back: a turn that failed in a way that heals itself (`restart`, TurnOutcome.wait) puts
   * its wakes back, a chat's, a task's and a chat-free run's alike; a chat-free run's go back after any failure (B-054: they
   * are the only record of its event). A stop, a shutdown or a split decides itself (the split service holds a part).
   */
  private markRetry(services: RuntimeServices, entry: RunEntry, restart?: string): void {
    if (entry.split || entry.settle === 'release' || entry.control.stopKind || entry.outcome?.declined) return;
    const chatFree = mailMarker(entry.origin) || (!entry.conversationId && !entry.taskId);
    if (restart === undefined && !chatFree) return;
    // While no account can run the agent its wake is due at once – the gate holds it and hands it back the moment one can
    // (dispatch-gate.ts: no retry tick); with an account usable after all, the doubling pause keeps a failure from looping.
    const now = services.clock.now();
    const held = this.accountsUsable?.(entry.agentId) === false;
    entry.retryAt = held ? now : againAt(entry.attempts, now);
    if (restart) entry.restart = restart;
    services.log.info(held ? 'turn waits for an account; its wake goes back' : restart ? 'turn failed; its wake goes back' : 'chat-free run failed; its wake is retried', { agentId: entry.agentId, runId: entry.runId, attempts: entry.attempts, dueAt: entry.retryAt });
  }

  // ------------------------------------------------------------------ live status

  /** B-048 E4.5: the turn (re)built its route – the activity rows say so at once (only on a change). */
  private onRoute(entry: RunEntry, route: LiveRoute): void {
    if (this.running.get(entry.lane) !== entry) return;
    this.onBound?.(entry);
    const before = entry.route;
    entry.route = {
      model: route.model, modelName: route.modelName, effort: route.effort, engine: route.engine, ...(route.accountId ? { accountId: route.accountId } : {}), ...(route.local ? { local: true as const } : {}),
      ...(route.temperature !== undefined ? { temperature: route.temperature, temperatureSent: route.temperatureSent === true } : {}), // B-083
    };
    if (before && before.model === route.model && before.modelName === route.modelName && before.effort === route.effort && before.engine === route.engine
      && before.temperature === route.temperature && before.temperatureSent === entry.route.temperatureSent) return; // shown the same
    this.live.emit();
  }

  private onStatus(entry: RunEntry, note: string): void {
    const clean = note.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!clean || clean === entry.note || this.running.get(entry.lane) !== entry) return;
    entry.note = clean;
    this.live.emit();
  }

}

/** A fresh record of a turn on `lane` (the main lane is the agent id; B-057: a split's `<agentId>#<splitId>`). */
export function runEntry(fields: Pick<RunEntry, 'runId' | 'agentId' | 'lane' | 'reason' | 'wakeIds' | 'attempts' | 'startedAt'>
  & Partial<Pick<RunEntry, 'conversationId' | 'taskId' | 'origin' | 'split' | 'riderWakeIds'>>): RunEntry {
  const control: TurnControl = { lastSeq: 0, steeredSeq: 0 };
  return { ...fields, controller: new AbortController(), control, note: '', boundary: new ToolBoundary(), settle: 'done', finished: Promise.resolve() };
}

/** Aborts a turn as `kind` (the first kind decides, see the header); `settle` 'release' keeps its wakes for later. */
export function abortTurn(entry: RunEntry, reason: string, kind: StopKind, settle?: 'release'): void {
  if (kind !== 'urgent') entry.boundary.cancel(); // a deferred urgent interrupt never undoes a Stop or a shutdown
  if (entry.controller.signal.aborted) {
    // Already cut: a shutdown keeps the wakes; the person's Stop turns an urgent hand-over into a stop.
    if (kind === 'shutdown') entry.settle = 'release';
    else if (kind === 'human' && entry.control.stopKind === 'urgent') { entry.control.stopKind = 'human'; entry.settle = 'done'; }
    return;
  }
  if (settle) entry.settle = settle;
  entry.control.stopKind = kind;
  entry.controller.abort(new WorkforceError('cancelled', reason, { details: { stopKind: kind } })); // the engine sees only the signal
}

/**
 * B-080 (model.set now): the running turn takes `target` inside itself when that model runs on the turn's engine and on
 * the turn's own account (TurnRoute.accountId) and the engine switches it (Engine.setModel) – a run note
 * {modelSet: 'in-turn'}; the engine's 'model' event, once a request runs on it, moves the turn's books and the activity row
 * and ends the request model.set wrote (turn-attempt.ts, FIXES-3 C1 – until then it stays for my next turn). False: another engine or account,
 * an engine without setModel, a refusal (B-083: a refusal or a switch the engine does not apply is logged once) – the
 * caller continues in a new turn (which uses that request).
 */
export async function setModelInTurn(services: RuntimeServices, entry: RunEntry, target: { modelId: string; effort?: Effort }): Promise<boolean> {
  const engine = entry.control.engine;
  const route = entry.route;
  const to = services.catalog.get(target.modelId);
  if (!engine?.setModel || !route?.accountId || !to || to.engine !== engine.id || route.engine !== engine.id || !to.accounts.includes(route.accountId)) return false;
  const effort = target.effort ?? route.effort;
  try {
    const applied = await engine.setModel(entry.runId, to.model, effort);
    // B-083 (verdict silently-substituted fix 4): an in-turn switch the engine does not apply is measurable – the caller cuts and continues
    if (!applied) { services.log.info('model switch inside the turn not applied', { runId: entry.runId, engine: engine.id, model: to.id, effort }); return false; }
  } catch (error) {
    services.log.info('model switch inside the turn refused', { runId: entry.runId, model: to.id, error: String(error) });
    return false;
  }
  // `from` (B-080 splits fix #4): the model the turn ran on before – a part's head names its start model from it (splits/results.ts)
  try { services.runs.item(entry.runId, { kind: 'note', data: { modelSet: 'in-turn', model: to.id, effort, from: route.model }, effectStatus: 'none' }); } catch { /* journal is best effort */ }
  return true;
}

/** The executor threw: make sure the run is not left 'running' in the journal. B-059 #17: true when it was still open (its own finish never ran). */
function closeRun(services: RuntimeServices, runId: string): boolean {
  let open = false;
  try {
    const run = services.runs.get(runId);
    open = run !== undefined && (run.status === 'running' || run.status === 'queued');
    if (open) services.runs.finish(runId, { status: 'failed', endedAt: services.clock.now(), error: CRASH_NOTE });
  } catch (error) {
    services.log.warn('could not close crashed run', { runId, error: String(error) });
  }
  return open;
}
