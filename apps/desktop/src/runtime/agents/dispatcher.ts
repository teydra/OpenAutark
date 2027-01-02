// One main turn per agent. A due wake starts it; finishing it hands the lane to the
// next group. Splits have their own lanes. No polling, including during cooldowns.
// Owns: admission, ordering, interrupts and quiet pickup. Never: settles claims
// (turn-wakes.ts) or schedules individual engine attempts.

import { endStoppedWork, keepWhole, saveClaim } from './turn-wakes.ts';
import type { Dispatcher, RuntimeServices, SplitLane } from '../contracts.ts';
import { restsNow, type Agent } from '../../shared/model/org.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import { PARTS_AT_ONCE } from '../../shared/model/splits.ts';
import {
  addPick, groupWakes, isStaleHandOver, isStaleMessageGroup, isUrgent, nextGroup, settleWithin, taskFacts, wakeIds, type UrgentPick,
} from './dispatch-groups.ts';
import { hasPerson, type SteerResult, type Taken } from './dispatch-steer.ts';
import { FoldRetries } from './dispatch-fold.ts'; // B-080
import { AccountGate } from './dispatch-gate.ts'; // Einfach-Runde 2 point 3
import type { HeldWork } from '../../shared/api/events.ts';
import { ringHeld } from './held-chat.ts';
import { IncomingLines, SETTLE_MS, taskOf } from './dispatch-incoming.ts';
import { LiveStatus } from './dispatch-live.ts';
import { abortTurn, RunningTurns, setModelInTurn, type RunEntry, type TurnDeps } from './dispatch-runs.ts';
import type { Effort } from '../../shared/model/providers.ts';
import { SplitLanes, switchLane, tellRun, type LaneStart } from './dispatch-lanes.ts'; // B-057
import { stopPendingSplits } from './split-stop.ts'; // B-057 S13
import { offerWaiting } from '../waits/deliver.ts';
import { addAppNote } from './app-notes.ts'; // CEO 19.12.2026
import { recordShutdownRuns } from '../runs/journal.ts';
import { pickUpQuiet, QUIET_DELAY_MS } from '../chat/quiet-pickup.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { fromEmployer } from '../devices/sync/employee.ts';
import { noteAway, settleAway } from './dispatch-wait-lines.ts'; // B-079: why a line waits, in its chat – until it is over (3.1.185)
import { isArriving } from './move.ts'; // Umzug 21.11.2026
import { endRemovedJobs, endRemovedWork, removesItself } from './removed.ts'; // 6.1.24
import { StoppedWork } from './team-stop.ts'; // 3.1.65
import { commOnlyHere } from '../devices/comm-only.ts'; // identity-sync P9
import { RestartGuard, automaticGroup, countRestart, holdRestarts, type RestartLimit } from './restart-guard.ts'; // AF-001

/** The dispatcher's deps: the turn's, and (AF-001; tests) how many automatic restarts an agent may make per window before a cooldown. */
export type DispatcherDeps = TurnDeps & { restartLimit?: Partial<RestartLimit> };

export class DispatcherImpl implements Dispatcher {
  private readonly deps: TurnDeps;
  private readonly runs: RunningTurns; // at most one running turn per agent on its main lane (B-057: plus its split lanes)
  private readonly lanes: SplitLanes; // B-057: the split lanes
  private readonly held = new Set<string>(); // paused agents whose wakes (and quiet lines) wait for un-pause
  private readonly urgentPick = new Map<string, UrgentPick[]>(); // agent → chats (or tasks) that run next, in order
  private readonly stopped = new Set<string>(); // agents whose running turn the person stopped: no quiet pickup after it
  private readonly folds = new FoldRetries(); // B-080: refused folds, tried again while their turn runs
  private told = 0; // B-083: each note its own fold (a retry re-sends that note only)
  private readonly restarts: RestartGuard; // AF-001: automatic restarts per agent and window
  private readonly live: LiveStatus;
  private readonly rests: StoppedWork; // 3.1.65: the one Stop of a chat, on this PC
  private readonly lines: IncomingLines; // urgent/steer/hear/relay into a running turn (dispatch-incoming.ts)
  private readonly accounts: AccountGate; // Einfach-Runde 2 point 3: no claim while no account can run a turn (dispatch-gate.ts)
  private readonly unsubscribe: Array<() => void> = [];
  private started = false;
  private halted = false; // the person's emergency stop (work-stop.ts)

  constructor(deps: DispatcherDeps) {
    this.deps = deps;
    this.restarts = new RestartGuard(deps.services().db, deps.restartLimit);
    this.live = new LiveStatus(deps.services, () => this.activity());
    // A microtask after bindTurn the engine's run() has begun: lines refused before it make the first request (dispatch-fold.ts).
    this.runs = new RunningTurns(deps, this.live, (agentId, split) => this.handOver(agentId, split), (agentId) => this.accounts.usable(agentId),
      (entry) => queueMicrotask(() => this.folds.kick(`${entry.agentId}:`)));
    // Einfach-Runde 2 point 3: an agent held for an account runs again the moment one can run it – its wakes and its parts.
    this.accounts = new AccountGate(deps.services, (agentIds) => { for (const id of agentIds) this.pump(id); this.lanes.fire(); }, deps.timers, () => this.live.emit());
    this.lanes = new SplitLanes({
      services: deps.services, runs: this.runs,
      gate: () => (this.halted ? 'refused' : !this.started || commOnlyHere(deps.services().db) ? 'busy' : 'ok'), // P9: no split turn on a communication-only device
      hold: (agentId) => { this.held.add(agentId); },
      accounts: (agentId) => this.accounts.allows(agentId),
    });
    this.lines = new IncomingLines(deps, this.runs, this.folds, this.urgentPick);
    this.rests = new StoppedWork(deps.services, (agentId) => this.runs.get(agentId)?.finished);
  }

  // ------------------------------------------------------------------ lifecycle

  start(): void {
    if (this.started) return;
    this.started = true;
    const services = this.deps.services();
    this.shutdownRuns(services, []); // running again here: nothing is cut off any more
    this.accounts.start(); // Einfach-Runde 2 point 3: account and model events hand held agents back
    this.rests.start(); // before anything runs
    // Immediate wakes (delivery → wakes.wake, due now) reach us through the scheduler's
    // wakes.onChange subscription in a microtask batch; future ones through its single timer.
    this.unsubscribe.push(services.scheduler.onDueWakes((agentIds) => { for (const id of agentIds) this.pump(id); }));
    this.unsubscribe.push(services.bus.on('agent.upserted', (agent) => this.onAgentChanged(agent)));
    const settle = () => settleAway(services); // a PC or an agent changed: every waiting line is checked against what is true now
    this.unsubscribe.push(services.bus.on('device.upserted', settle), services.bus.on('agent.upserted', settle));
    settle(); // and once now: a link that came up before this start missed both events
    let commOnly = commOnlyHere(services.db); // identity-sync P9: once this device takes tools and agents again, what waited runs
    this.unsubscribe.push(services.bus.on('numbers.changed', (change) => {
      if (change?.list !== 'devices') return;
      const was = commOnly;
      commOnly = commOnlyHere(services.db);
      if (was && !commOnly) this.resumeQueue();
    }));
    for (const id of services.wakes.dueAgents()) this.pump(id);
    // K4 round 3: quiet lines still open from before the start – every agent not working now picks them up a little later.
    for (const agent of services.org.list()) if (!this.runs.has(agent.id)) this.idle(agent.id, QUIET_DELAY_MS);
    this.lanes.fire(); // B-057: splits that waited for the start (split service reconcile)
    endRemovedJobs(services);
  }

  /** Stops pumping, interrupts running turns (their wakes go back to the queue), waits ≤ 5 s. */
  async stop(): Promise<void> {
    this.started = false;
    this.folds.stop(); // B-080
    this.accounts.stop(); // held agents' wakes stay queued: start() pumps every agent with due wakes
    for (const off of this.unsubscribe.splice(0)) off();
    this.held.clear();
    const entries = this.runs.entries();
    if (entries.length) this.shutdownRuns(this.deps.services(), entries.filter(entry => entry.control.stopKind !== 'human').map(entry => entry.runId));
    for (const entry of entries) abortTurn(entry, 'The runtime is shutting down.', 'shutdown');
    await settleWithin(entries.map((entry) => entry.finished), SETTLE_MS);
  }

  private shutdownRuns(services: RuntimeServices, runIds: string[]): void {
    try { recordShutdownRuns(services, runIds); } catch (error) {
      services.log.warn('cut-off runs not recorded', { runs: runIds.length, error: String(error) });
    }
  }

  /** The person's emergency stop: no new turn while halted; lifting it runs what waited (work-stop.ts). */
  setHalted(halted: boolean): void {
    this.halted = halted;
    if (!halted) this.resumeQueue();
  }

  /** Aborts every running turn at once as the person's Stop; its runs, and when they ended (≤ 5 s). `endWork` ends the work of
   *  their tasks – after the caller stopped every job itself: one that ends with its task tells its agent nothing. */
  haltAll(reason: string): { runIds: string[]; settled: Promise<void>; endWork: () => void } {
    const entries = this.runs.entries();
    for (const entry of entries) this.cut(entry, reason);
    return {
      runIds: entries.map((entry) => entry.runId), settled: settleWithin(entries.map((entry) => entry.finished), SETTLE_MS),
      endWork: () => { for (const entry of entries) endStoppedWork(this.deps.services(), entry); },
    };
  }

  private resumeQueue(): void {
    if (!this.started || this.halted) return;
    for (const id of this.deps.services().wakes.dueAgents()) this.pump(id);
    this.lanes.fire(); // B-057: then the splits that waited
  }

  // ------------------------------------------------------------------ control

  /** Stops the agent's main-lane turn (in that chat). B-057: never its splits – the person's Stop in a chat ends those itself (messages.stop). */
  async interrupt(agentId: string, conversationId?: string, taken = false): Promise<void> {
    const entry = this.runs.get(agentId);
    if (!entry || (conversationId && entry.conversationId !== conversationId)) return;
    this.personStop(entry, 'The turn was stopped.', taken);
    await settleWithin([entry.finished], SETTLE_MS);
  }

  awaited(runId: string): boolean { return this.runs.byRunId(runId)?.person === true; }

  /** Stops one run by id (RPC runs.cancel); false when it is not running here. */
  async cancelRun(runId: string): Promise<boolean> {
    const entry = this.runs.byRunId(runId);
    if (!entry) return false;
    this.personStop(entry, 'The turn was stopped.');
    await settleWithin([entry.finished], SETTLE_MS);
    return true;
  }

  /** The person's Stop of a running turn, and at once of its task's work: the turn may never come to its end – it waits for
   *  memory, throws, or the app dies. `taken`: its task was ended or given away, which is no Stop. */
  private personStop(entry: RunEntry, reason: string, taken = false): void {
    this.cut(entry, reason, taken);
    if (!taken) endStoppedWork(this.deps.services(), entry);
  }

  /** Cuts a turn as the person's Stop; its end is no idle moment for the quiet pickup. `taken` never covers a Stop, whichever
   *  came first (TurnControl.taken). */
  private cut(entry: RunEntry, reason: string, taken = false): void {
    if (this.runs.get(entry.agentId) === entry) this.stopped.add(entry.agentId);
    if (!taken) delete entry.control.taken; else if (entry.control.stopKind !== 'human') entry.control.taken = true;
    abortTurn(entry, reason, 'human');
    keepWhole(this.deps.services(), () => { // its groups and its claim at once: a crash between them let the turn go on without its parts
      stopPendingSplits(this.deps.services(), entry); // B-057 S13: the groups this turn split never start (split-stop.ts)
      if (entry.split || entry.control.stopKind !== 'human') return;
      if (!taken && entry.taskId) entry.owed = true;
      saveClaim(this.deps.services(), entry);
    });
  }

  // ------------------------------------------------------------------ lines for a running turn (dispatch-incoming.ts)

  urgent(agentId: string, conversationId: string): Promise<void> { return this.lines.urgent(agentId, conversationId); }
  steer(agentId: string, conversationId: string): Promise<boolean> { return this.lines.steer(agentId, conversationId); }
  hear(agentId: string, conversationId: string): Promise<boolean> { return this.lines.hear(agentId, conversationId); }
  relay(agentId: string, conversationId: string, text: string, mode: 'now' | 'next', options?: { pick?: boolean }): Promise<boolean> { return this.lines.relay(agentId, conversationId, text, mode, options); }

  /**
   * B-048 E4.2 – model.set now: the run ends at its next tool boundary like an urgent interrupt (its wakes
   * are kept) and its chat (task) runs next with `note`, on the route the request set. Called by a tool
   * of that very turn, so it never waits for the cut; a turn that ends first drops it (nothing is woken).
   * B-080: with `target` on the turn's engine and account the turn first switches inside itself (dispatch-runs.ts
   * setModelInTurn: no cut, the run goes on); only when that cannot be does the cut-and-continue follow.
   */
  continueNow(agentId: string, runId: string, note: string, target?: { modelId: string; effort?: Effort }): boolean {
    const lane = this.runs.byRunId(runId);
    if (lane?.split) return lane.agentId === agentId && !lane.controller.signal.aborted && target !== undefined // B-083: inside its turn or not at all
      && switchLane(this.deps.services(), lane, target, (text) => { addAppNote(runId, text); }); // an app note, never a person's line
    const entry = this.runs.get(agentId);
    if (!entry || entry.runId !== runId || entry.controller.signal.aborted || !entry.conversationId) return false;
    if (target && entry.route?.model === target.modelId && (target.effort === undefined || target.effort === entry.route.effort)) return true; // B-080 wave 3: already on it – no switch, no cut; the stored request stays
    if (this.restarts.holdUntil(agentId, this.deps.services().clock.now()) !== undefined) return false; // AF-001: cooling down – the new model takes the next turn
    const conversationId = entry.conversationId;
    const cut = () => entry.boundary.at(() => {
      if (entry.controller.signal.aborted || this.runs.get(agentId) !== entry) return;
      const services = this.deps.services();
      countRestart(services, this.restarts, agentId, conversationId); // AF-001: a restart the agent asked for itself
      this.urgentPick.set(agentId, addPick(this.urgentPick.get(agentId), entry.taskId ? { conversationId, taskId: entry.taskId } : { conversationId, person: hasPerson(services, conversationId) }));
      services.wakes.wake({ agentId, reason: entry.reason, conversationId, taskId: entry.taskId, note, coalesceKey: `model-now:${conversationId}:${entry.taskId ?? ''}` });
      abortTurn(entry, 'Continuing on the requested model.', 'urgent');
    });
    if (!target) cut();
    else void setModelInTurn(this.deps.services(), entry, target).then((inTurn) => { if (!inTurn) cut(); }, () => cut());
    return true;
  }

  /** 1.1.110: agents.split_tell waits for the engine's own yes – eight parts were called switched, and Codex had refused all eight. */
  async switchPart(agentId: string, runId: string, target: { modelId: string; effort?: Effort }): Promise<boolean> {
    const lane = this.runs.byRunId(runId);
    if (!lane?.split || lane.agentId !== agentId || lane.controller.signal.aborted) return false;
    return setModelInTurn(this.deps.services(), lane, target);
  }

  /**
   * Umzug 21.11.2026 (agents/move.ts): the agent now runs on another PC – its work here stops at once like the person's Stop
   * (review M5: the call in flight is cut through its signal), its wakes back in the queue with a continue-wake carrying
   * `note`, so they follow it there; its running parts stop. `ownRun`: the turn whose own agents.update call moved it – it ends
   * right after that call returns (its result is kept). Resolves once all of them ended; false when none ran.
   */
  async leave(agentId: string, note: string, ownRun?: string): Promise<boolean> {
    const parts = this.runs.lanes(agentId);
    for (const part of parts) this.lanes.stop(part.split!.splitId, 'human');
    const entry = this.runs.get(agentId);
    const cut = () => {
      if (!entry || entry.controller.signal.aborted || this.runs.get(agentId) !== entry) return;
      const { conversationId, taskId } = entry;
      this.deps.services().wakes.wake({ agentId, reason: entry.reason, conversationId, taskId, note, coalesceKey: `moved:${conversationId ?? ''}:${taskId ?? ''}` });
      abortTurn(entry, 'I moved to another PC.', 'urgent');
    };
    if (entry && entry.runId === ownRun) entry.boundary.at(cut);
    else cut();
    const ended = [...parts, ...(entry ? [entry] : [])];
    await Promise.allSettled(ended.map((item) => item.finished));
    return ended.length > 0;
  }

  /** B-083: a note of the agent to itself into its running turn `runId` (main or split lane; dispatch-lanes.ts tellRun – a refused one is tried again, `onLost` when that turn ends without it, `onTold` once it has it). */
  tell(agentId: string, runId: string, text: string | (() => string), onLost?: () => void, onTold?: Taken): Promise<SteerResult> {
    return tellRun({ services: this.deps.services(), runs: this.runs, folds: this.folds }, `${agentId}:note:${++this.told}`, { agentId, runId, text }, onLost, onTold);
  }

  wakesRead(runId: string): Map<string, string> | undefined { const control = this.runs.byRunId(runId)?.control; return control && (control.wakesRead ??= new Map()); } // read-wakes.ts

  activity(): AgentActivity[] { return this.runs.activity(); }
  accountsInUse(): Record<string, number> { return this.runs.accountsInUse(); }

  /** Einfach-Runde 2 point 3: could routing take an account for this agent now (dispatch-gate.ts)? */
  accountsUsable(agentId: string): boolean { return this.accounts.usable(agentId); }
  heldWork(agentId: string): HeldWork | undefined { return this.accounts.waits(agentId); } // 08.12.2026: why its due work waits there

  /** B-080: how many of its parts an agent runs at once – the one bound on parallel turns (system.resources shows it). */
  capacity(): number { return PARTS_AT_ONCE; }

  /** K4 round 3: a person's quiet line (or a colleague's quiet answer to an @question in a group) reached chats of these agents (chat/delivery.ts) – one with no turn running picks it up QUIET_DELAY_MS later (an answer: QUIET_ANSWER_DELAY_MS, chat/quiet-pickup.ts). */
  quietArrived(agentIds: readonly string[]): void {
    for (const id of agentIds) if (!this.runs.has(id)) this.idle(id, QUIET_DELAY_MS); // a running turn's end is the idle moment
  }

  /** Hook for ToolRegistryOptions: a call of that run started or ended (by call id, dispatch-boundary.ts). */
  setCall(ctx: { agentId: string; runId: string; callId: string }, running: boolean): void { this.runs.setCall(ctx, running); }

  // ------------------------------------------------------------------ B-057 split lanes (dispatch-lanes.ts)

  startSplit(input: { agentId: string; splitId: string }): LaneStart { return this.lanes.start(input); }
  splitLanes(agentId?: string): SplitLane[] { return this.lanes.list(agentId); }
  stopSplit(splitId: string, why: 'human' | 'shutdown'): boolean { return this.lanes.stop(splitId, why); }
  onLaneFree(listener: () => void): () => void { return this.lanes.onFree(listener); }

  // ------------------------------------------------------------------ pump

  /** Starts the next turn of an agent when it has due wakes (07.11.2026: at once – no slot to wait for); true when started. */
  pump(agentId: string): boolean {
    if (!this.started || this.halted) return false;
    const services = this.deps.services();
    try {
      if (this.runs.has(agentId)) { ringHeld(services, agentId); return false; } // a part that stays in a chat does not wait for this turn
      const home = homeElsewhere(services, agentId);
      if (home && fromEmployer(services.db, agentId)) { services.wakes.done(services.wakes.claim(agentId).map((wake) => wake.id)); return false; } // 21.11.2026: my employer's agent – the company delivers the line itself
      if (home) { noteAway(services, agentId, home); return false; } // its home PC runs it: the wakes stay unclaimed for the hand-over
      if (isArriving(services, agentId)) return false; // Umzug 21.11.2026: it just came here – its first turn waits for the PC it came from (agents/move.ts)
      if (commOnlyHere(services.db)) return false; // identity-sync P9: no agent turn on a communication-only device – its wakes wait (STATUS.md names it)
      return this.pumpNow(services, agentId);
    } catch (error) {
      services.log.error('dispatcher pump failed', { agentId, error: String(error) });
      return false;
    }
  }

  private pumpNow(services: RuntimeServices, agentId: string): boolean {
    let agent = services.org.get(agentId);
    if (!agent || agent.archivedAt) {
      const dropped = services.wakes.claim(agentId);
      if (dropped.length) {
        services.wakes.done(dropped.map((wake) => wake.id));
        services.log.info('wakes dropped', { agentId, count: dropped.length, reason: agent ? 'archived' : 'missing' });
      }
      return false;
    }
    if (restsNow(agent)) {
      this.held.add(agentId); // paused by the human or a manager, or stopped: wakes wait (onAgentChanged)
      return false;
    }
    const now = services.clock.now();
    ringHeld(services, agentId, now); // lines in a chat where a part of it stays are that part's, and no turn here
    if (!this.accounts.allows(agentId)) return false; // Einfach-Runde 2 point 3: nothing claimed – its wakes wait for an account (dispatch-gate.ts)

    const wakes = services.wakes.claim(agentId, now);
    if (!wakes.length) return false;
    const groups = groupWakes(wakes);
    const stale = groups.filter((group) => isStaleMessageGroup(services.chats, agentId, group) || isStaleHandOver(group, (id) => taskOf(services, id)?.status));
    if (stale.length) services.wakes.done(wakeIds(stale));
    const picks = this.urgentPick.get(agentId);
    // AF-001: while the agent cools down after too many automatic restarts, those groups wait (restart-guard.ts).
    const live = holdRestarts(services, this.restarts, agentId, groups.filter((group) => !stale.includes(group)));
    taskFacts(live, (id) => taskOf(services, id), services.clock.now());
    const { group, left: named } = nextGroup(live, picks);
    const rest = live.filter((item) => item !== group);
    const left = named.filter((pick) => rest.some((other) => isUrgent(other, pick)));
    if (left.length) this.urgentPick.set(agentId, left);
    else this.urgentPick.delete(agentId);
    if (!group) return false;
    if (rest.length) services.wakes.release(wakeIds(rest), undefined, true, undefined, { localDeferral: true });
    if (automaticGroup(group)) countRestart(services, this.restarts, agentId, group.conversationId); // AF-001
    this.runs.start(services, agent, group);
    if (rest.length) offerWaiting(services, agentId);
    return true;
  }

  /** A turn of `agentId` ended and its wakes are settled (dispatch-runs.ts): its next turn; every lane's end starts waiting splits (there are no global places; a split whose start failed is tried again). */
  private handOver(agentId: string, split: boolean): void {
    if (split) { this.lanes.fire(); return; }
    const stopped = this.stopped.delete(agentId);
    this.pump(agentId);
    if (!stopped && !this.runs.has(agentId)) this.idle(agentId);
    this.lanes.fire(); // B-080 review: also the retry for a split whose start failed with 'busy' (no other lane may end soon)
  }

  /** K4: the agent finished and nothing is due for it – the person's quiet lines it has not seen get a review wake (chat/quiet-pickup.ts), `delayMs` later. */
  private idle(agentId: string, delayMs = 0): void {
    if (!this.started || this.halted || this.held.has(agentId)) return;
    const services = this.deps.services();
    try {
      const agent = services.org.get(agentId);
      if (homeElsewhere(services, agentId)) return; // its home PC picks up its quiet lines
      if (agent && !agent.archivedAt && !restsNow(agent)) pickUpQuiet(services, agentId, delayMs);
      else if (agent && !agent.archivedAt) this.held.add(agentId); // paused: its quiet lines wait for the un-pause (onAgentChanged)
    } catch (error) {
      services.log.warn('quiet pickup failed', { agentId, error: String(error) });
    }
  }

  // ------------------------------------------------------------------ events

  /** 6.1.24: a removed agent works no further, wherever it was removed. Its running turn ends at once, a call in flight too; the
   *  one that removes itself ends once no call of it runs. No person stopped its task (`taken`): that goes to its successor. */
  private endRemoved(agentId: string): void {
    const services = this.deps.services();
    const entry = this.runs.get(agentId);
    const cut = () => {
      if (!entry || entry.controller.signal.aborted || this.runs.get(agentId) !== entry || services.org.get(agentId)?.archivedAt === undefined) return; // restored meanwhile
      this.cut(entry, 'I was removed.', true);
    };
    if (entry && removesItself(entry.runId)) entry.boundary.at(cut);
    else cut();
    endRemovedWork(services, agentId, entry?.finished);
  }

  /** A removed or stopped agent's work ends; agents that go on again get their held wakes. */
  private onAgentChanged(agent: Agent): void {
    if (!this.started) return;
    const id = agent.id;
    if (agent.archivedAt !== undefined) this.endRemoved(id);
    else this.rests.changed(agent);
    if (this.held.has(id) && (!restsNow(agent) || agent.archivedAt)) {
      this.held.delete(id);
      queueMicrotask(() => { if (!this.pump(id) && !this.runs.has(id)) this.idle(id, QUIET_DELAY_MS); this.lanes.fire(); }); // B-057: its waiting splits too
    }
  }
}
