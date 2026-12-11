// SubconsciousImpl: one service around the agents' turns, on the cheap decision model (the Decisions use – Settings › Models: Luna,
// Haiku or any connected chat model); the good model is the main AI itself. Unterbewusstsein v1 (14.11.2026), v2 (15.11.2026),
// v3 (03.12.2026, owner: it should keep what is said, point the main AI at what it knows, and use the cache): the job before a
// turn is one line on the agent's mind (mind.ts – one kept conversation per agent) – on a person's message, on a colleague's when
// only colleagues woke the turn, else on the turn's task (a task, schedule, retry, review or handoff wake), each with content
// (the cheap check, wake.ts). Its answer keeps notes in memory, gives the turn's "## From my memory" (hints.ts) and sets the
// turn's effort – not while that is decided already (route-turn.ts requestHolds, which first ends a step set for an earlier message).
// 17.11.2026 (measured 15.–17.11.: 1,367 calls held their turns 9.5 s on average, 30 % were cut at the wait): the turn waits for
// the line, at most ROUTE_WAIT_MS, only while the recent median of the lane that answers (the last RECENT_CALLS lines of that
// model, kept in process memory) is under FAST_MS; otherwise it starts at once at its settled effort and the line runs beside
// it. A line the turn did not wait for, or whose wait ran out, still keeps its notes; its pointers reach the thread's next turn
// (hints.ts keepHints) and its effort is dropped – it would be another message's. Every turn with content runs its line, so the
// lane is measured on every turn and one answer under FAST_MS – a recovered lane, or another model answering – ends a slow
// stretch. The model stays the router's.
// 24.11.2026 (Konrad #390 "Der Fallback darf nicht still auf ein langsames Modell springen": from 13:10 "auto" ran on Haiku, 22 s instead of
// 6 s, because the Codex weekly window stood at 91 %): while the router has put the helper calls past the helper default (the log
// says why, routing/helper-default.ts), the lane is the model it chose, a lane nobody measured is not known fast and runs beside
// the turns (pace()), and each median measured here goes to the router, whose fallback prefers a model measured fast.
// FIXES-3 D2 (real calls 18.11.2026: a line the call voice handed over waited 2.2–5.9 s for the call): a turn of a running
// call (BeforeTurn.callId, agents/turn-prepare.ts – a task's turn too) starts at once the same way, whatever the lane's pace.
// Each line leaves one info event 'subconscious route' with what it did, the model that answered and its tokens. Nothing runs
// after a turn: the next line reads what the turn answered. ask() – the main AI's own call (the subconscious tool): the loop
// (flow.ts), its answer is the tool output. A trace kept in kv – put back by a turn that never reached its engine, or the timeout
// decisions a native turn could not take in (agents/native-timeout.ts) – is handed to the agent's next turn on that thread by
// beforeTurn() (a note or hit older than a day goes). Also verify() (a task result against its done-condition) and toolTimeout()
// (the decision hub directly, for a tool call past its deadline). The model use of a mind, a run and a check is booked on the
// agent it works for (a check of a person's task on the subconscious itself) – none while no model is connected.
// Owns: which line or call happens with which budget, whether a turn waits for it, the kept trace and failure isolation. Never:
// makes a turn wait longer than ROUTE_WAIT_MS, judges an agent's answer, or turns memory into instructions.

import { MAIN_THREAD } from '../../shared/model/origin.ts';
import type { RuntimeServices, Subconscious } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { Task, TaskResult } from '../../shared/model/tasks.ts';
import { capTrace, hasTrace, NOTE_CALL, type SubconsciousTrace } from '../../shared/model/subconscious.ts';
import { createEngineRunner, type EngineRunnerDeps } from '../decision/engine-runner.ts';
import { bookTurnCost, priceTurn } from '../agents/turn-cost.ts';
import '../contracts/vectors.ts';
import type { StructuredRunner } from '../decision/types.ts';
import { askContext, type AskContext } from './exchange.ts';
import { runFlow, type FlowInput } from './flow.ts';
import { requestHolds, takeEffort } from './route-turn.ts';
import { Minds, runnerOpener, type MindLook } from './mind.ts';
import { forgetHints, keepHints, startHints, turnHints, type MemoryHint } from './hints.ts';
import { cachedInput } from '../engines/shared.ts';
import { createChatOpener, type ChatOpener } from '../decision/engine-runner.ts';
import { SUBCONSCIOUS_ID } from './tools.ts';
import { verifyResult, type Verdict } from './verify.ts';
import { hasContent } from './wake.ts';
import { chooseToolTimeout } from './tool-timeout.ts';
import type { ToolTimeoutInput } from '../tools/timeout.ts';
import { KvRepo } from '../store/kv.ts';
import { HELPER_FAST_MS, helperAway, helperModel, noteHelperTime } from '../routing/helper-default.ts';
import { sourceOf } from '../routing/model-facts.ts';
import { isChatModel } from '../../shared/model/models-uses.ts';

/**
 * helperModel's guess, only on a PC whose every chat model is local (Felix's review of #626): there it is the lane for sure. With a
 * cloud chat model beside it the router can send the line there – so the line runs and is measured, as before 23.1.107.
 */
function onlyLocalGuess(services: RuntimeServices): string | undefined {
  try {
    const chat = services.catalog.list().filter((model) => model.available && isChatModel(model));
    return chat.length && chat.every((model) => sourceOf(model) === 'local') ? helperModel(services)?.model.id : undefined;
  } catch { return undefined; }
}
import { chosenFor, isProviderChoice } from '../../shared/model/models-uses.ts';

/** The time limit of one helper call (a cold CLI start on a loaded 8 GB PC took up to 200 s to its first request, q2m live 02.11.2026). */
const CALL_MS = 180_000;
/** The main AI's own call. Each step of a CLI that starts a process per call took 20–70 s on the 8 GB reference PC (Claude Code, measured 02.11.2026); the steps bound a run, this only catches a hang. */
export const ASK_MS = 300_000;
const ASK_STEPS = 12;
/** How long a turn waits at most for the call before it (one small structured call: 2.7–4.3 s measured on Luna/low, E4 arm NEW 14.11.2026). */
export const ROUTE_WAIT_MS = 12_000;
/**
 * A turn waits for the call before it while the lane's recent median is under this (measured 15.–17.11.2026: on Luna through the
 * running Codex app-server p50 3.9 s and no call cut; on Haiku through a Claude Code process per call p50 10.8 s, 37 % cut at the
 * 12 s wait – 1.5 hours of turns waiting for nothing).
 */
export const FAST_MS = HELPER_FAST_MS;
/** The lane's calls the median is taken over, per model that answers. */
export const RECENT_CALLS = 20;
const PENDING_NS = 'subconscious_trace';
/** A kept note or hit older than this is about something else by now: it is dropped, not shown. */
const KEPT_MS = 24 * 60 * 60_000;
/** The calls that age: what a run told or found for the main AI, and an entry opened before 21.11.2026 still kept for a turn that never ran. */
const ABOUT_NOW: ReadonlySet<string> = new Set([NOTE_CALL, 'vector.search', 'knowledge.open']);

export interface SubconsciousDeps {
  services: () => RuntimeServices;
  /** The decision model, also of widget fills (tests); false = none; absent = the engines' runner. */
  runner?: StructuredRunner | false;
  /**
   * The minds' kept conversations (tests); absent = the engines' (decision/engine-runner.ts createChatOpener) – or, with a
   * `runner` given, each line one call on it with the conversation so far as text (runnerOpener).
   */
  opener?: ChatOpener | false;
}

type BeforeTurn = Parameters<NonNullable<Subconscious['beforeTurn']>>[0];

/** What the call before a turn weighs: the person's lines when a person wrote, else a colleague's with content, else the turn's task; undefined without content. */
function wakeOf(input: BeforeTurn): { said: string; from: 'person' | 'colleague' | 'task' } | undefined {
  const wake = input.said ? { said: input.said, from: 'person' as const }
    : input.woke && hasContent(input.woke) ? { said: input.woke, from: 'colleague' as const }
      : { said: input.taskText ?? '', from: 'task' as const };
  return hasContent(wake.said) ? wake : undefined;
}

export class SubconsciousImpl implements Subconscious {
  private readonly deps: SubconsciousDeps;
  /** The calls before a turn in flight (settle waits for them at the app's stop). */
  private readonly routing = new Set<Promise<unknown>>();
  /** How long the last calls before a turn took, newest last, per model that answered (process memory: a new start measures anew). */
  private readonly recent = new Map<string, number[]>();
  /** The model that answered the newest call: the lane whose times decide whether a turn waits. */
  private lane = '';
  /** The traces beforeTurn handed to a turn with hints: put back, they carry those hints to the next turn. */
  private readonly withHints = new WeakSet<SubconsciousTrace>();
  /** One kept conversation per agent (mind.ts): the line before each turn. */
  private readonly minds: Minds;

  constructor(deps: SubconsciousDeps) {
    this.deps = deps;
    this.minds = new Minds({ services: deps.services, opener: (agentId) => this.chatOpener(agentId) });
  }

  /**
   * The kept conversation of `agentId`'s mind: the tests' own, one call per line on a given runner, else the engines' with its use
   * booked on that agent – none while no model is connected.
   */
  private chatOpener(agentId: string): ChatOpener | undefined {
    if (this.deps.opener === false || this.deps.runner === false) return undefined;
    if (this.deps.opener) return this.deps.opener;
    if (this.deps.runner) return runnerOpener(this.deps.runner);
    const services = this.deps.services();
    if (!this.connected(services)) return undefined;
    return createChatOpener(this.runnerDeps(this.deps.services, agentId));
  }

  /** A task result against its done-condition, on the decision model, its use booked on the agent whose result it is. */
  verify(task: Task, result: TaskResult): Promise<Verdict> {
    const services = this.deps.services();
    const owner = task.assigneeKind === 'agent' && task.assigneeId ? task.assigneeId : SUBCONSCIOUS_ID;
    return verifyResult(services, task, result, this.decisionRunner(services, owner));
  }

  toolTimeout(input: ToolTimeoutInput & { agent: Agent; signal: AbortSignal }) {
    return chooseToolTimeout(this.deps.services(), input);
  }

  /**
   * What the agent's turn gets: the hints of the call before it, with those a call beside my last turn kept for it, as this
   * turn's "## From my memory" (hints.ts – written on every turn, so a turn without any shows none); and the trace kept for
   * this thread. Never throws.
   */
  async beforeTurn(input: BeforeTurn): Promise<SubconsciousTrace | undefined> {
    const hints = await this.lookFirst(input);
    const services = this.deps.services();
    try { startHints(services, input.agent.id, input.thread, hints); } catch (error) { this.log('subconscious hints not kept', error); }
    const kept = this.takeTrace(input.agent.id, input.thread);
    if (!turnHints(services, input.agent.id, input.thread).length) return kept;
    // A turn with hints gets a trace (empty when nothing was kept): a turn that never reaches its engine puts it back
    // (agents/turn.ts, turn-prepare.ts), and putBack then keeps this turn's hints for the next one – the wake is still open.
    const trace = kept ?? { calls: [] };
    this.withHints.add(trace);
    return trace;
  }

  /**
   * How the line before a turn runs: 'wait' while the median of the last RECENT_CALLS lines the answering lane took is under
   * FAST_MS (none measured yet: it waits), else 'beside'. Every turn with content runs its line (03.12.2026: the mind keeps what
   * was said), so a slow lane is measured on every turn and a recovered one is noticed without a probe.
   */
  private pace(services: RuntimeServices): 'wait' | 'beside' {
    // 24.11.2026 (Konrad #390): while "auto" runs past the helper default (the router's log line says why) the lane is the model it
    // was put on – a lane nobody measured is not known fast, so the line runs beside the turn until one of its own times shows it is.
    const away = helperAway(services);
    const times = this.recent.get(away ?? this.lane);
    if (!times?.length) return away === undefined ? 'wait' : 'beside';
    const sorted = [...times].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] < FAST_MS ? 'wait' : 'beside';
  }

  /**
   * The model the lines run on as far as known now: a Decisions model chosen in Settings, else where "auto" sends them, else the last that
   * answered, else the one a line would be routed to now (helperModel) – 11.12.2026 (task 23.1.107, Sara on 0.3.52: nothing was known
   * before the first line, so on the first turn of a PC with only a local model the line went out and held the turn's model).
   */
  private laneNow(services: RuntimeServices): string {
    let pinned: string | undefined;
    try { const chosen = chosenFor(services.settings.get().routing, 'decision'); pinned = chosen && !isProviderChoice(chosen) ? chosen : undefined; } catch { /* none */ }
    return pinned ?? helperAway(services) ?? (this.lane || onlyLocalGuess(services)) ?? '';
  }

  /** 3.4.32: whether that model runs on this PC (a local runtime – the turn's own model shares its processor). */
  private onThisPc(services: RuntimeServices): boolean {
    const lane = this.laneNow(services);
    let model;
    try { model = lane ? services.catalog.get(lane) : undefined; } catch { return false; }
    return model ? sourceOf(model) === 'local' : false;
  }

  /** One more call took `ms` on the lane of the model that answered it (`by`; a cut call: the lane it was sent on). */
  private took(ms: number, by?: string): void {
    this.lane = by ?? this.lane;
    const times = this.recent.get(this.lane) ?? [];
    // A call under FAST_MS on a lane whose median was slow starts its count anew: the times before are not this lane's speed.
    const sorted = [...times].sort((a, b) => a - b);
    const slow = times.length > 0 && sorted[Math.floor(sorted.length / 2)] >= FAST_MS;
    const next = ms < FAST_MS && slow ? [ms] : [...times, ms];
    const kept = next.slice(-RECENT_CALLS);
    this.recent.set(this.lane, kept);
    // the router's fallback prefers a model measured fast (routing/helper-default.ts fastest) – it learns the medians here
    try { noteHelperTime(this.deps.services(), this.lane, [...kept].sort((a, b) => a - b)[Math.floor(kept.length / 2)]); } catch { /* the lane's own times stay */ }
  }

  /**
   * The line before a turn on the agent's mind (mind.ts), saying so when the effort is decided already. While the lane
   * answers fast (pace()) the turn waits for it, at most ROUTE_WAIT_MS; its stop ends the wait and the line. While it is slow the
   * turn starts at once at its settled effort and the line runs beside it. A line the turn no longer waits for still keeps its
   * notes (mind.ts); its pointers reach the thread's next turn (hints.ts keepHints) and its effort is dropped. Each line leaves one
   * info event: agent, what woke the turn, the effort it set (or 'same effort', 'held by request', 'beside', cut / failed) with
   * how many hints it gave and notes it kept (`dropped`: of both, by grounds.ts), whether the mind was new, the model that answered with its tokens, and its time in
   * ms (runtime.log). Returns the hints for this turn. Never throws.
   */
  private async lookFirst(input: BeforeTurn): Promise<MemoryHint[]> {
    try {
      const services = this.deps.services();
      if (input.signal?.aborted) return [];
      const held = requestHolds(services, input.agent, input.taskId); // first on every turn: it ends a step set for an earlier message
      const wake = wakeOf(input);
      if (!wake) return []; // re-review 14.11.: no wait on a tool call in the chat – the main lane runs one turn at a time, only my parts' calls showed there
      if (!this.minds.ready(input.agent.id)) return [];
      const started = Date.now();
      const pace = input.callId ? 'beside' : this.pace(services); // FIXES-3 D2: a turn a running call hands over starts at once, as on a slow lane
      // 3.4.32 (10.12.2026, a loaded PC with only a local model: 3 of 3 lines ran beside the person's turn, held its model up for
      // 3 of 9 minutes and were cut at CALL_MS with nothing kept): a local model is this PC's own processor, which the turn needs.
      // Its line never runs beside a turn – none starts, and one whose wait ran out is stopped and counts as slow.
      // 23.1.107: also on the first turn, where no lane is measured yet (pace 'wait'): on a PC with only local chat models the lane is
      // known from helperModel (laneNow, onlyLocalGuess). There the line NEVER runs beside a turn – every turn logs 'none: local model' and
      // the lane is never measured (took() runs only after a line), so even a fast local helper (a GPU) is not tried. Measuring it while
      // the agent is idle would be a second path; left out on purpose until a real PC shows it is missed. A PC with a cloud chat model
      // too keeps main's way: the line runs and its lane is measured.
      if (this.onThisPc(services)) { this.logRoute(input.agent.id, wake.from, 'none: local model', 0, {}, {}); return []; }
      const stop = new AbortController();
      const signal = input.signal ? AbortSignal.any([input.signal, stop.signal]) : stop.signal;
      const line = this.minds.look({
        agent: input.agent, ...(input.conversationId ? { conversationId: input.conversationId } : {}), thread: input.thread, said: wake.said, from: wake.from,
        ...(input.mode ? { mode: input.mode } : {}), ...(held ? { held: true } : {}), ...(pace === 'beside' ? { beside: true } : {}), signal,
      });
      this.track(line);
      // A line the turn does not wait for (or whose wait ran out) still keeps its notes; its pointers reach the thread's next turn and its effort is dropped.
      const late = (look: MindLook | undefined, outcome: string) => {
        if (!look) { this.logRoute(input.agent.id, wake.from, 'failed', Date.now() - started, {}, {}); return; }
        const ms = Date.now() - started;
        this.took(ms, look.by);
        if (!input.signal?.aborted) keepHints(services, input.agent.id, input.thread, look.hints);
        this.logRoute(input.agent.id, wake.from, outcome, ms, { hints: look.hints.length, kept: look.kept, dropped: look.dropped, fresh: look.fresh }, look);
      };
      if (pace === 'beside') {
        void line.then((look) => late(look, 'beside'));
        return [];
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waited = new Promise<'cut'>((resolve) => { timer = setTimeout(() => resolve('cut'), ROUTE_WAIT_MS); (timer as { unref?: () => void }).unref?.(); });
      const stopped = new Promise<'cut'>((resolve) => input.signal?.addEventListener('abort', () => resolve('cut'), { once: true }));
      const look = await Promise.race([line, waited, stopped]).finally(() => clearTimeout(timer));
      if (look === 'cut') {
        if (!input.signal?.aborted && this.onThisPc(services)) {
          stop.abort();
          this.took(Date.now() - started, this.laneNow(services) || undefined);
          this.logRoute(input.agent.id, wake.from, 'cut: local model stopped', Date.now() - started, {}, {});
        } else if (!input.signal?.aborted) void line.then((answer) => late(answer, 'cut'));
        else this.logRoute(input.agent.id, wake.from, 'cut', Date.now() - started, {}, {});
        return [];
      }
      const ms = Date.now() - started;
      if (!look) { this.logRoute(input.agent.id, wake.from, held ? 'held by request' : 'failed', ms, {}, {}); return []; }
      this.took(ms, look.by);
      const effort = !held && look.effort ? takeEffort(services, input.agent, look.effort) : undefined;
      this.logRoute(input.agent.id, wake.from, effort ?? (held ? 'held by request' : 'same effort'), ms, { hints: look.hints.length, kept: look.kept, dropped: look.dropped, fresh: look.fresh }, look);
      return look.hints;
    } catch (error) {
      this.log('subconscious look failed', error);
      return [];
    }
  }

  /** A call in flight until it settles (settle waits for them at the app's stop). */
  private track(call: Promise<unknown>): void {
    this.routing.add(call);
    void call.finally(() => this.routing.delete(call));
  }

  /**
   * One info event of a call: what it did, the model that answered and its tokens (all input, the cached part of it, output), its time.
   * The counts sit under `use` with keys the log's safety net leaves alone: a key with "token" in its name is written as
   * '[redacted]' (system/log.ts → shared/secrets/secret-names.ts) – measured 18.11.2026 on the first real run, every count of this line was.
   */
  private logRoute(agentId: string, wake: string, outcome: string, ms: number, did: { hints?: number; kept?: number; dropped?: number; fresh?: boolean }, use: Partial<Pick<MindLook, 'by' | 'usage'>>): void {
    const tokens = use.usage ? { use: { input: use.usage.inputTokens, cached: cachedInput(use.usage), output: use.usage.outputTokens } } : {};
    try { this.deps.services().log.info('subconscious route', { agentId, wake, outcome, ...did, ...(use.by ? { model: use.by } : {}), ...tokens, ms }); } catch { /* nothing to report to */ }
  }

  /** A turn that never reached its engine: its trace waits for the next turn on the thread, and so do the hints beforeTurn gave it. Never throws. */
  putBack(agentId: string, thread: string, trace: SubconsciousTrace): void {
    if (this.withHints.delete(trace)) {
      try { const services = this.deps.services(); keepHints(services, agentId, thread, turnHints(services, agentId, thread)); } catch (error) { this.log('subconscious hints not kept', error); }
    }
    if (trace.calls.length) this.keepTrace(agentId, thread, trace);
  }

  /** The person's Forget: a kept trace that mentions it never reaches the main AI. Never throws. */
  forget(match: (text: string) => boolean): void {
    try {
      this.minds.forgetAll(); // a mind may hold what was forgotten: each opens anew from memory as it is now
      forgetHints(this.deps.services(), match);
      const kv = new KvRepo(this.deps.services().db);
      for (const row of kv.list<SubconsciousTrace>(PENDING_NS)) if (match(JSON.stringify(row.value))) kv.delete(PENDING_NS, row.key);
    } catch (error) {
      this.log('subconscious trace not cleared', error);
    }
  }

  /** The main AI's own call: the loop with `ask` as the task; the answer is its tool output. Never throws. */
  async ask(input: { agent: Agent; conversationId?: string; thread?: string; taskId?: string; mode?: string; ask: string; context?: AskContext; signal?: AbortSignal }): Promise<string> {
    try {
      const services = this.deps.services();
      const result = await this.flow({
        agent: input.agent, conversationId: input.conversationId, thread: input.thread ?? MAIN_THREAD, taskId: input.taskId, ...(input.mode ? { mode: input.mode } : {}),
        task: input.ask, context: askContext(services, { agentId: input.agent.id, conversationId: input.conversationId, context: input.context }),
        maxSteps: ASK_STEPS, budgetMs: ASK_MS, signal: input.signal,
      });
      if (result.answer) return result.answer;
      if (result.end === 'no-model' || result.end === 'no-prompt') return 'The subconscious cannot answer: no model is connected for it.';
      if (result.end === 'failed' || result.end === 'budget') return 'The subconscious could not answer in time.';
      return 'The subconscious has nothing to add.';
    } catch (error) {
      this.log('subconscious ask failed', error);
      return 'The subconscious could not answer.';
    }
  }

  /** Resolves when the calls before a turn in flight ended – at once when none runs (the app's stop, compose/lifecycle.ts; tests). */
  async settle(): Promise<void> {
    await Promise.allSettled([...this.routing]);
  }

  private flow(input: FlowInput) {
    const services = this.deps.services();
    return runFlow(services, this.decisionRunner(services, input.agent.id), input);
  }

  private keepTrace(agentId: string, thread: string, trace: SubconsciousTrace): void {
    try {
      const { db, clock } = this.deps.services();
      const kv = new KvRepo(db);
      const key = `${agentId}:${thread}`;
      const now = clock.now();
      const before = kv.get<SubconsciousTrace>(PENDING_NS, key)?.calls ?? [];
      kv.set(PENDING_NS, key, capTrace({ calls: [...before, ...trace.calls.map((call) => ({ ...call, at: call.at ?? now }))] }), now);
    } catch (error) {
      this.log('subconscious trace not kept', error);
    }
  }

  private takeTrace(agentId: string, thread: string): SubconsciousTrace | undefined {
    try {
      const { db, clock } = this.deps.services();
      const kv = new KvRepo(db);
      const key = `${agentId}:${thread}`;
      const held = kv.get<SubconsciousTrace>(PENDING_NS, key);
      if (!held) return undefined;
      kv.delete(PENDING_NS, key);
      const oldest = clock.now() - KEPT_MS;
      const trace = { calls: held.calls.filter((call) => !ABOUT_NOW.has(call.tool) || (call.at ?? 0) >= oldest) };
      return hasTrace(trace) ? trace : undefined;
    } catch (error) {
      this.log('subconscious trace not read', error);
      return undefined;
    }
  }

  private connected(services: RuntimeServices): boolean {
    try { return services.catalog.list().some((model) => model.available); } catch { return false; }
  }

  private runnerDeps(services: () => RuntimeServices, agentId: string) {
    return {
      get engines() { return services().engines; },
      get router() { return services().router; },
      get accounts() { return services().accounts; },
      get catalog() { return services().catalog; },
      get paths() { return services().paths; },
      get settings() { return services().settings; }, // 30.11.2026: whether a call may cost money (accounts/paid-lock.ts)
      get clock() { return services().clock; },
      get notifications() { return services().notifications; },
      get log() { return services().log; }, // 24.11.2026: "helper call answered by another way" reaches the log for these calls too
      timeoutMs: CALL_MS, // the widget fill brings its own shorter signal (widget.ts WIDGET_FILL_MS)
      onUsage: (entry: Parameters<NonNullable<EngineRunnerDeps['onUsage']>>[0]) => this.bookUse(entry, agentId),
    };
  }

  /** The model's use on a pay-per-use account, like an agent turn's, on the agent the call works for (nothing for a plan or a local model). */
  private bookUse(entry: Parameters<NonNullable<EngineRunnerDeps['onUsage']>>[0], agentId: string): void {
    const services = this.deps.services();
    const cost = priceTurn(services, entry, { usage: entry.usage }, '').run;
    bookTurnCost(services, agentId, 'subconscious', cost);
  }

  /** The decision model (the Decisions use), one runner per call so its use is booked on `agentId`: none when nothing is connected. */
  private decisionRunner(services: RuntimeServices, agentId: string): StructuredRunner | undefined {
    if (this.deps.runner === false) return undefined;
    if (this.deps.runner) return this.deps.runner;
    if (!this.connected(services)) return undefined;
    return createEngineRunner(this.runnerDeps(this.deps.services, agentId));
  }

  private log(message: string, error: unknown): void {
    try { this.deps.services().log.debug(message, { error: String(error) }); } catch { /* nothing to report to */ }
  }
}
