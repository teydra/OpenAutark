// One running turn per lane. Its stop has one reason, not a second decision about requeueing.
// The main turn owns its wakes until settlement (turn-wakes.ts); splits have their own queue.
// Owns: live turns, aborts and handing the lane back. Never: chooses what runs next.

import { endStoppedWork, saveClaim, settleWakes } from './turn-wakes.ts';
import { mailMarker } from '../tools/mail-scope.ts';
import { verifyWakeInitiator } from '../chat/delivery-initiator.ts';
import { roomOf } from '../tasks/thread.ts';
import type { ClaimedWakeInitiator, RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { AgentActivity, WakeReason } from '../../shared/model/runs.ts';
import type { Effort } from '../../shared/model/providers.ts';
import type { Origin } from '../../shared/model/origin.ts';
import type { SplitTurn } from '../../shared/model/splits.ts'; // B-057
import { newId } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { StopKind, TurnControl, TurnOutcome, TurnRequest, TurnRoute } from './turn-types.ts';
import { notesOf, wakeIds, type WakeGroup } from './dispatch-groups.ts';
import { personWaits } from './awaited-line.ts';
import { ToolBoundary } from './dispatch-boundary.ts';
import type { LiveStatus } from './dispatch-live.ts';
import { settleHeld } from './held-turns.ts'; // 3.1.37
import { turnEndedEarly } from './split-turn.ts'; // B-057
import { abandonRun, armRelease, closeOpenRun, CRASH_NOTE, RELEASE_MS, settleCrash } from './dispatch-settle.ts'; // B-059 #17/#18
import type { TurnMemoryGate, WaitNote } from './dispatch-memory.ts';
import { CLI_ENGINES } from '../models/catalog.ts';
import { QUEUE_WORDS, longWaitLine } from './wait-words.ts';
import type { Timers } from '../flow/timers.ts';

/** What a running turn needs from the composition root. */
export interface TurnDeps {
  services: () => RuntimeServices;
  executor: { execute(request: TurnRequest): Promise<TurnOutcome> };
  /** Main and split lanes share admission; their engine is not yet known when the dispatcher picks a wake. */
  memoryGate?: Pick<TurnMemoryGate, 'acquire' | 'engineStarts'> & Partial<Pick<TurnMemoryGate, 'program'>>;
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
  /** A person waits on this turn (awaited-line.ts personWaits): the turn gate lets it go first. */
  person?: boolean;
  /** How its executor ended (a crash: 'failed' with the error). */
  outcome?: Omit<TurnOutcome, 'runId'>;
  /** B-054: the most claims any of its wakes had (WakeQueue.claim counts them) – the retry's backoff. */
  attempts: number;
  controller: AbortController;
  control: TurnControl;
  /** The person's Stop of this turn has not ended its task's work yet (turn-wakes.ts endStoppedWork). */
  owed?: true;
  note: string;
  /** 11.12.2026: waits at the memory gate, not started (AgentActivity.queued). */
  queued?: AgentActivity['queued'];
  boundary: ToolBoundary; // calls in flight; an urgent interrupt waits for the next boundary
  startedAt: number;
  /** B-059 #18: released after it ignored its abort – its bookkeeping is done; the late end of the executor changes nothing. */
  released?: boolean;
  releaseMemory?: () => void;
  finished: Promise<void>;
  /** B-048 E4.5: what the turn runs on now (turn.ts bindTurn → request.onRoute; B-080: with its account; B-083: its temperature); absent while it routes. */
  route?: TurnRoute;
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

  /** Starts the turn of `group` for an agent that has none running (the dispatcher checked). */
  start(services: RuntimeServices, agent: Agent, group: WakeGroup): void {
    let conversationId = group.conversationId; // a task's run works in the task's room (agents/turn-prepare.ts makes it): its work view shows there
    if (!mailMarker(group.origin) && !conversationId && group.taskId) {
      try { const task = services.tasks.get(group.taskId); conversationId = task ? roomOf(task) : undefined; } catch { conversationId = undefined; }
    }
    const now = services.clock.now();
    const entry = runEntry({
      runId: newId('run', now), agentId: agent.id, lane: agent.id, conversationId, taskId: group.taskId, reason: group.reason,
      ...(group.origin ? { origin: group.origin } : {}), wakeIds: wakeIds([group]),
      attempts: Math.max(0, ...group.wakes.map((wake) => wake.attempts ?? 0)), startedAt: now,
    });
    saveClaim(services, entry);
    settleHeld(services); // what was held and begins again now needs no line
    if (personWaits(services, agent.id, group, conversationId)) entry.person = true;
    let snapshot: ClaimedWakeInitiator | undefined;
    try {
      snapshot = services.wakes.takeRunInitiator?.(entry.wakeIds, source =>
        !!group.conversationId && !group.taskId && !group.origin && group.reason === 'message'
        && verifyWakeInitiator(services, agent.id, group.conversationId, source));
    } catch { /* The turn still owns its claims and settles them normally. */ }
    this.launch(services, entry, {
      runId: entry.runId, agentId: agent.id, conversationId: group.conversationId, taskId: group.taskId,
      ...(snapshot && group.conversationId ? { initiator: { ...snapshot, runId: entry.runId, agentId: agent.id, conversationId: group.conversationId } } : {}),
      reason: group.reason, ...(group.origin ? { origin: group.origin } : {}), ...(group.originNote ? { originNote: group.originNote } : {}),
      notes: notesOf(group), ...(entry.attempts > 1 ? { redelivered: true } : {}),
    });
  }

  /** Runs `entry`'s turn on its lane (B-057: dispatch-lanes.ts starts split lanes here); the request gets the live hooks. */
  launch(services: RuntimeServices, entry: RunEntry, base: Omit<TurnRequest, 'signal' | 'control' | 'onStatus' | 'onTool' | 'onRoute' | 'beforeEngine'>): void {
    this.running.set(entry.lane, entry);
    const request: TurnRequest = {
      ...base, signal: entry.controller.signal, control: entry.control,
      onStatus: (note) => this.onStatus(entry, note),
      onTool: (callId, running) => entry.boundary.tool(callId, running),
      onRoute: (route) => this.onRoute(entry, route),
      beforeEngine: async (engine) => {
        const gate = this.deps.memoryGate;
        if (gate?.program && CLI_ENGINES.has(engine)) await this.queued(services, entry, (report) => gate.program!(entry.runId, report));
      },
    };
    // Nobody awaits a normal run: a failure in the bookkeeping must not become an unhandled rejection.
    entry.finished = this.execute(request, entry).catch((error: unknown) => {
      services.log.error('dispatcher run bookkeeping failed', { agentId: entry.agentId, runId: entry.runId, error: String(error) });
    });
    armRelease(services, entry, this.deps.releaseMs ?? RELEASE_MS, () => this.release(entry));
    this.live.emit();
  }

  /** Waits at the gate; while it is held, the turn's line says why. */
  private async queued<T>(services: RuntimeServices, entry: RunEntry, wait: (report: (note: WaitNote) => void) => Promise<T>): Promise<T> {
    let queued = false;
    const got = await wait((note) => {
      const hold = note.short === 'busy' || note.short === 'budget' || note.short === 'programs' ? note.short : 'memory';
      const before = entry.queued;
      entry.queued = hold;
      if (hold === 'programs' && before !== hold) this.reclaim(services, entry);
      if (note.waitedMs !== undefined) { this.onStatus(entry, longWaitLine(note)); return; } // a long wait, in plain words
      queued = true;
      const said = hold === 'busy' ? 'turn waiting – autark is busy' : hold === 'programs' ? 'turn waiting for a place for its program' : 'turn waiting for memory headroom';
      services.log.info(said, { agentId: entry.agentId, runId: entry.runId, splitId: entry.split?.splitId, ...note });
      this.onStatus(entry, QUEUE_WORDS[hold].line);
    });
    const placed = entry.queued === 'programs';
    entry.queued = undefined;
    if (placed) this.reclaim(services, entry);
    if (queued && !entry.controller.signal.aborted) this.onStatus(entry, 'Starting turn');
    return got;
  }

  /** Its claim says whether it waits for its program's place (turn-cuts.ts). A part has no claim, a released turn none any more. */
  private reclaim(services: RuntimeServices, entry: RunEntry): void {
    if (!entry.split && !entry.released) saveClaim(services, entry);
  }

  private async execute(request: TurnRequest, entry: RunEntry): Promise<void> {
    await Promise.resolve(); // never run the executor (or finish) inside pump()
    const services = this.deps.services();
    try {
      if (!request.signal.aborted && this.deps.memoryGate) {
        const gate = this.deps.memoryGate;
        entry.releaseMemory = await this.queued(services, entry, (report) => gate.acquire({ runId: entry.runId, split: entry.split, person: entry.person, engineLater: true, signal: request.signal }, report));
      }
      if (request.signal.aborted) { // interrupted before it started
        if (entry.split) turnEndedEarly(services, entry.runId, entry.split, entry.control.stopKind === 'human' ? 'stopped' : 'cut');
        return;
      }
      const outcome = await this.deps.executor.execute(request);
      entry.outcome = outcome;
      if (outcome.status === 'skipped' && entry.split) turnEndedEarly(services, entry.runId, entry.split, 'skipped'); // B-057: no run, no finish
      if (outcome.status === 'failed') services.log.info('turn failed', { agentId: entry.agentId, runId: entry.runId, error: outcome.error });
    } catch (error) {
      services.log.error('turn crashed', { agentId: entry.agentId, runId: entry.runId, error: String(error) });
      // A released turn was settled at its release; only a split's service still hears the late end (its session frees).
      if (entry.split) turnEndedEarly(services, entry.runId, entry.split, entry.control.stopKind === 'human' ? 'stopped' : 'crashed');
      if (entry.released) return;
      const open = closeOpenRun(services, entry.runId, 'failed', CRASH_NOTE);
      entry.outcome = { status: 'failed', error: String(error), manual: !open || !!entry.boundary.inFlight };
      if (!entry.split) settleCrash(services, entry, open);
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
    abandonRun(services, entry); // a mail-started run too: its splits hear it (afterParentTurn)
    // B-057: the split service hears the person's Stop now. A shutdown's cut stays 'running' there until its hung turn's
    // late end (or the boot reconcile) puts it back – never a second turn on its session meanwhile (prepareRestart cancel).
    if (entry.split && entry.control.stopKind === 'human') turnEndedEarly(services, entry.runId, entry.split, 'stopped');
    this.finish(services, entry);
  }

  private finish(services: RuntimeServices, entry: RunEntry): void {
    entry.boundary.cancel(); // a deferred interrupt of an ended turn has nothing left to cut
    if (this.running.get(entry.lane) === entry) this.running.delete(entry.lane);
    if (!entry.split) { // B-057: a split lane has no wakes
      try {
        endStoppedWork(services, entry); // once more, when it failed at the press: with the claim its mark goes
        settleWakes(services, entry, this.accountsUsable);
        settleHeld(services); // a chat this turn read has its answer
      } catch (error) {
        services.log.warn('wake bookkeeping failed', { agentId: entry.agentId, error: String(error) });
      }
    }
    this.live.emit(); // B-057: its splits still running keep the agent working after the main turn
    this.onEnded(entry.agentId, entry.split !== undefined, entry);
  }

  // ------------------------------------------------------------------ live status

  /** B-048 E4.5: the turn (re)built its route – the activity rows say so at once (only on a change). */
  private onRoute(entry: RunEntry, route: TurnRoute): void {
    if (this.running.get(entry.lane) !== entry) return;
    this.deps.memoryGate?.engineStarts(entry.runId); // engine.run() follows at once (turn.ts)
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
  & Partial<Pick<RunEntry, 'conversationId' | 'taskId' | 'origin' | 'split'>>): RunEntry {
  const control: TurnControl = { lastSeq: 0, steeredSeq: 0 };
  return { ...fields, controller: new AbortController(), control, note: '', boundary: new ToolBoundary(), finished: Promise.resolve() };
}

// A person's Stop can overrule an urgent hand-over. A later shutdown never undoes Stop.
export function abortTurn(entry: RunEntry, reason: string, kind: StopKind): void {
  if (kind !== 'urgent') entry.boundary.cancel();
  if (entry.controller.signal.aborted) {
    if (kind === 'human' && entry.control.stopKind === 'urgent') entry.control.stopKind = kind;
    return;
  }
  entry.control.stopKind = kind;
  entry.controller.abort(new WorkforceError('cancelled', reason, { details: { stopKind: kind } })); // the engine sees only the signal
}

/**
 * B-080 (model.set now): the running turn takes `target` inside itself when that model runs on the turn's engine and on
 * the turn's own account (TurnRoute.accountId) and the engine switches it (Engine.setModel) – a run note
 * {modelSet: 'in-turn'}; the engine's 'model' event, once a request runs on it, moves the turn's books and the activity row
 * . False: another engine or account,
 * an engine without setModel, a refusal (B-083: a refusal or a switch the engine does not apply is logged once) – the
 * caller continues in a new turn (which routes to my model).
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
