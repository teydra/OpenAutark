// The person's emergency stop of all agent work on this PC (window, tray, global shortcut, phone):
//   stop(): the latch goes on (kv 'work'/'stop', so a restart does not quietly lift it), the dispatcher starts no turn
//     while it holds (setHalted) and aborts every running turn at once as the person's Stop (haltAll: a task pauses –
//     "Stopped by you"); a computer drag or typing in progress is cut by ending the helper process
//     (computer/activity.ts cutInput), every Moonwalk job ends, the person's own too (browser/moon-live.ts); every background command the engines' sessions left running ends
//     (Engine.stopBackground), and so does each of shell.exec's (tools/builtin/background.ts follows `signal`) and every
//     open cloud job (cloud/jobs.ts stopAll); calls running here for a linked PC get the abort of `signal` (hold()).
//     The latch is kept before anything ends and counts as finished only once `stoppedRuns` is kept too: when Autark ends in
//     between, the next start ends the rest (turn-wakes.ts recoverTurns, compose/cloud.ts) before any agent works again.
//   resume(): the latch goes off and what waited runs; the paused tasks wait for the person (task Resume, or a message).
//   endWork(): this device was removed from its company (23.12.2026): the same ends once, without the latch.
//   `working` (not stored): agent turns run here or calls held for linked PCs run – announced with 'work.state' when it
//   flips, so main offers the global shortcut only then.
// Owns: the latch and the 'work.state' event. Never: lifts the latch for anything but the person's Resume, or stops
// work running on another PC.

import { WorkforceError } from '../../shared/errors.ts';
import type { WorkStopState } from '../../shared/model/work-stop.ts';
import type { RuntimeServices } from '../contracts.ts';
import '../contracts/cloud.ts';
import type { Engine } from '../engines/types.ts';
import { moonLiveOf } from '../browser/moon-live.ts';
import { computerActivityOf } from '../computer/activity.ts';
import { KvRepo } from '../store/kv.ts';
import { stopBackgroundIn } from '../tools/builtin/background.ts';

const KV = { ns: 'work', key: 'stop' };
export const WORK_STOP_REASON = 'All agent work was stopped by the person.';
/** Why a background command or a cloud job ended with that stop, as its agent reads it after the Resume. */
export const ALL_STOPPED = 'the person had stopped all agent work';
/** A stop's reason as an agent reads it inside a sentence: the person's, or why this company's work ended here (endWork). */
export const stopWords = (reason: string): string => (reason === WORK_STOP_REASON ? ALL_STOPPED : reason.replace(/^This /, 'this ').replace(/\.$/, ''));

export interface WorkStopDeps {
  services: () => RuntimeServices;
}

export class WorkStop {
  private readonly deps: WorkStopDeps;
  private state: WorkStopState = { stopped: false, at: 0 };
  private loaded = false;
  /** Aborted at the stop (and while a stored stop holds); a fresh one after Resume. */
  private stopper = new AbortController();
  private turns = false;
  private held = 0;
  private watching = false;

  constructor(deps: WorkStopDeps) {
    this.deps = deps;
  }

  current(): WorkStopState {
    this.load();
    return { ...this.state, working: this.working };
  }

  get stopped(): boolean {
    this.load();
    return this.state.stopped;
  }

  /** Agent turns run on this PC, or calls of linked PCs run here. */
  get working(): boolean {
    return this.turns || this.held > 0;
  }

  /** Aborts at the person's stop (already aborted while stopped). */
  get signal(): AbortSignal {
    this.load();
    return this.stopper.signal;
  }

  /** A tool call a linked PC runs here: its signal also aborts at the stop; it counts as work until `end()`. */
  hold(signal: AbortSignal): { signal: AbortSignal; end(): void } {
    const combined = AbortSignal.any([signal, this.signal]);
    if (this.stopped) return { signal: combined, end: () => {} };
    const before = this.working;
    this.held++;
    if (this.working !== before) this.emit();
    let ended = false;
    return {
      signal: combined,
      end: () => {
        if (ended) return;
        ended = true;
        const was = this.working;
        this.held = Math.max(0, this.held - 1);
        if (this.working !== was) this.emit();
      },
    };
  }

  /** Composition: a stored stop holds the dispatcher before it starts; `working` follows the turns. */
  restore(): void {
    if (this.stopped) this.deps.services().dispatcher.setHalted?.(true);
    this.watch();
  }

  /** Follows 'agent.activity' (the running turns) once; a flip of `working` is announced. */
  watch(): void {
    if (this.watching) return;
    try {
      this.deps.services().bus.on('agent.activity', ({ active }) => {
        const was = this.working;
        this.turns = active.length > 0;
        if (this.working !== was) this.emit();
      });
      this.watching = true;
    } catch { /* no bus: `working` follows the held calls only */ }
  }

  /** The person's emergency stop (`from`: the paired phone or browser). */
  stop(from?: string): WorkStopState {
    this.load();
    const services = this.deps.services();
    if (this.state.stopped) {
      cutInput(services); // no agent works, but a Moonwalk job the person started since then may
      return this.current();
    }
    const dispatcher = services.dispatcher;
    if (typeof dispatcher.setHalted !== 'function' || typeof dispatcher.haltAll !== 'function') {
      throw new WorkforceError('unavailable', 'Agent work cannot be stopped in this runtime.');
    }
    dispatcher.setHalted(true);
    this.state = { stopped: true, at: services.clock.now(), ...(from ? { stoppedFrom: from } : {}) };
    cutInput(services);
    this.save();
    this.stopper.abort(new WorkforceError('cancelled', WORK_STOP_REASON)); // calls run here for linked PCs
    const halted = dispatcher.haltAll(WORK_STOP_REASON);
    stopEngines(services);
    stopJobs(services, ALL_STOPPED);
    halted.endWork?.(); // after the jobs: each has told its agent why by then, and the pause keeps that word (tasks/stop-notices.ts)
    services.log.warn('all agent work stopped by the person', { runs: halted.runIds.length, from: from ?? 'this PC' });
    this.finish(halted.runIds.length);
    return this.current();
  }

  /** Everything this stop ends has ended, with `runs` turns. The parts stop on the event, so it is kept only after them. */
  finish(runs: number): void {
    this.state = { ...this.state, stoppedRuns: runs };
    this.emit();
    this.save();
  }

  /** The calls that run here for linked PCs end now; a later one runs again unless the person's stop holds (endWork). */
  endCalls(reason: string): void {
    if (this.stopped) return; // ended already
    const ended = this.stopper;
    this.stopper = new AbortController();
    ended.abort(new WorkforceError('cancelled', reason));
  }

  /** The person's Resume: agents work again; what waited runs. */
  resume(from?: string): WorkStopState {
    this.load();
    if (!this.state.stopped) return this.current();
    const services = this.deps.services();
    services.cloud?.jobs.retryStops(); // a cloud job whose stop could not be kept: after a restart only the latch below gave it again
    this.state = { stopped: false, at: services.clock.now() };
    this.save();
    this.stopper = new AbortController();
    services.log.info('agent work resumed by the person', { from: from ?? 'this PC' });
    services.dispatcher.setHalted?.(false);
    this.emit();
    return this.current();
  }

  private emit(): void {
    try { this.deps.services().bus.emit('work.state', this.current()); } catch { /* no listeners */ }
  }

  private load(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const stored = new KvRepo(this.deps.services().db).get<WorkStopState>(KV.ns, KV.key);
      if (stored && typeof stored === 'object' && stored.stopped === true) {
        this.state = { ...stored, stopped: true, at: Number(stored.at) || 0 };
        delete this.state.working; // describes the running process, never stored meaningfully
        this.stopper.abort(new WorkforceError('cancelled', WORK_STOP_REASON));
      }
    } catch { /* no stored stop */ }
  }

  private save(): void {
    const services = this.deps.services();
    try {
      const kv = new KvRepo(services.db);
      if (this.state.stopped) kv.set(KV.ns, KV.key, this.state, services.clock.now());
      else kv.delete(KV.ns, KV.key);
    } catch (error) {
      services.log.warn('stop state not stored', { error: String(error) });
    }
  }
}

/** A computer drag or typing in progress is cut, and every Moonwalk job ends: the person's own hangs on no agent's turn. */
function cutInput(services: RuntimeServices): void {
  try { if (computerActivityOf(services).cutInput()) services.log.info('agent work stop: running computer input cut'); } catch { /* no computer use here */ }
  try { moonLiveOf(services).stop(); } catch { /* no browser here */ }
}

/** Every engine ends the background commands its sessions left running (returns at once; a failure is logged). */
function stopEngines(services: RuntimeServices): void {
  if (!services.engines) return;
  let engines: Engine[] = [];
  try { engines = services.engines.all(); } catch (error) {
    services.log.warn('agent work stop: engines not reached for their background commands', { error: String(error) });
    return;
  }
  for (const engine of engines) {
    const failed = (error: unknown) => services.log.warn('agent work stop: background commands not ended', { engine: engine.id, error: String(error) });
    try { engine.stopBackground?.().catch(failed); } catch (error) { failed(error); }
  }
}

/** Every open cloud job ends, and its agent is told `why`. */
function stopJobs(services: RuntimeServices, why: string): void {
  try { services.cloud?.jobs.stopAll(why); } catch (error) { services.log.warn('agent work stop: cloud jobs not ended', { error: String(error) }); }
}

/**
 * This company's work here ends because this device left it (company/removed.ts): what the person's stop ends, and the
 * background and held commands of its agents and of linked PCs too. No latch: that no turn starts again is the dispatcher's
 * own look at the removal, and another company of this process works on.
 */
export function endWork(services: RuntimeServices, reason: string): void {
  cutInput(services);
  const commands = stopBackgroundIn(services.db, stopWords(reason)); // first: a command keeps the first reason it gets, and the signal below would name the person's stop
  latches.get(services)?.endCalls(reason);
  const halted = services.dispatcher?.haltAll?.(reason);
  stopEngines(services);
  stopJobs(services, stopWords(reason));
  halted?.endWork?.();
  if (commands) services.log.info('the commands running for this company ended', { commands });
}

// ------------------------------------------------------------------ per runtime

/** One latch per runtime, keyed by its RuntimeServices (the RPC handlers reach it through ctx.services). */
const latches = new WeakMap<object, WorkStop>();

export function bindWorkStop(services: object, stop: WorkStop): void {
  latches.set(services, stop);
}

/**
 * Runs `begin` now – or, in a company opened from a backup (why 'restored', portability/new-company.ts), once the person
 * presses Start there: its original may still run, so no timed task and no watch of the copy acts before. Returns the end of that wait.
 */
export function afterFirstStart(services: RuntimeServices, begin: () => void): () => void {
  if (latches.get(services)?.current().why !== 'restored') { begin(); return () => {}; }
  const off = services.bus.on('work.state', ({ stopped }) => { if (stopped) return; off(); begin(); });
  return off;
}

/** The abort of that stop, for work that outlives its turn; undefined in a runtime without a latch. */
export function workStopSignal(services: object): AbortSignal | undefined {
  return latches.get(services)?.signal;
}

/** The "Stop all" that Autark ended in the middle of: some of what ran then may still count as running. */
export function unfinishedStop(services: object): WorkStop | undefined {
  const stop = latches.get(services);
  return stop?.stopped && stop.current().stoppedRuns === undefined ? stop : undefined;
}

/** A linked PC's call here, held by that latch (devices/tools.ts); a runtime without one leaves it its own signal. */
export function holdWork(services: object, signal: AbortSignal): { signal: AbortSignal; end(): void } {
  return latches.get(services)?.hold(signal) ?? { signal, end: () => {} };
}

export function workStopOf(services: object): WorkStop {
  const stop = latches.get(services);
  if (!stop) throw new WorkforceError('unavailable', 'Agent work cannot be stopped in this runtime.');
  return stop;
}
