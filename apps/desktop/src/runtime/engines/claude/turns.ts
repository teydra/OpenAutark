// The running turns of the Claude Code engine (engine.ts run): one `claude -p` stream-json process per turn – the user message
// goes into its stdin, its stream is read until the result or its end. A steered line goes into the same stdin (the turn ends
// once each was answered or the CLI ended), one that comes while the turn is set up goes into the first request; a line counts
// as taken only at the model request after the CLI replayed it (live 08.12.2026, 2.1.337: the replay comes when the CLI takes
// the line, not when it reads it from stdin). B-080: set_model switches the model of its next request (ranOn: once one ran on it);
// a Stop withdraws the steered lines the CLI has not taken, interrupts it, and the turn returns at its next result or after 3 s
// (kept.ts interrupt). Split from engine.ts, which builds the command.
// Sicher-Runde 19.11.2026: in Secure mode the CLI's can_use_tool requests are answered on the same stdin (permissions.ts hostRequests).
// 23.12.2026: so stdin is not ended while a steered line is still to be answered: the CLI refuses each step it cannot ask about
// ("Tool permission request failed: AbortError: Stream closed", real 2.1.356).
// Beta (CEO 20.12.2026): with input.ends a host hook ends the turn after a chat.send with done: true (chat-end.ts); another
// hands Autark's own live text over as a system message (live-hook.ts).
// Owns: the running turns (lease, steered lines, live state), their stdin and stdout. Never: starts while the account's
// histories are purged, hard-kills a CLI (the supervisor's grace kills its tree only after), or keeps the lines a CLI prints after its turn returned.

import type { Effort } from '../../../shared/model/providers.ts';
import type { EngineEvent, EngineTurnInput } from '../types.ts';
import type { Supervisor, Lease } from '../../system/supervisor.ts';
import { CLAUDE_EXIT_GRACE_MS } from '../../accounts/cli.ts';
import { ClaudeStreamParser, type ClaudeTurnState } from './stream.ts';
import { cliModel } from './models.ts';
import { CORE_TOOLS } from './lean.ts';
import type { RequestBodies } from './bodies.ts';
import { isRecord, letGo, readJsonLines } from '../shared.ts';
import { interrupt } from './kept.ts';
import { hostRequests, type ClaudeSecure } from './permissions.ts';
import { chatEndAnswer } from './chat-end.ts';
import { clockAnswer } from './clock.ts';
import { hooksInit } from './turn-hooks.ts';
import type { LiveHook } from './live-hook.ts';

/** A CLI that asks its host has begun a late steered line long before this; one that has not will not (its input ends then). */
const LATE_LINE_MS = 15_000;

/** The longest line of the CLI's stream, beyond its echo of the first request (readJsonLines' own default). */
const LINE_MAX = 4 * 1024 * 1024;

/** One CLI process of a turn; `model`: the one it ended on (B-080 setModel). */
export interface Attempt { parser: ClaudeStreamParser; broken: boolean; interrupted: boolean; model: string; started: boolean }

/**
 * B-080: a running turn's events, the model its requests run on, its effort and its stream's state; FIXES-3 C1: `asked` – the
 * set_model request no request has run on yet, with the turn's request count when it was asked.
 */
interface LiveTurn {
  emit(event: EngineEvent): void; model: string; effort: Effort; state: ClaudeTurnState;
  asked?: { id: string; model: string; calls: number };
  /** uuid → `taken` of each steered line the CLI has not replayed yet. */
  waiting: Map<string, (() => void) | undefined>;
  signal: AbortSignal;
  /** Its first answer is out and only lines it already has are answered yet: no line is taken any more. */
  closing?: true;
}
/** A line steered in before the turn's first request was written: it goes into that request. */
interface StartingLine { text: string; taken?: () => void }

/** What the turns share with the engine: its supervisor, grace, clock and ids, its models without effort and its purges. */
export interface ClaudeTurnsDeps {
  supervisor: Supervisor;
  graceMs?: number;
  /** Default LATE_LINE_MS (tests). */
  lateLineMs?: number;
  lifecycle?: (message: string, data: Record<string, unknown>) => void;
  now: () => number;
  uuid: () => string;
  noEffort: ReadonlySet<string>;
  purging: ReadonlyMap<string, Promise<unknown>>;
}

export class ClaudeTurns {
  private readonly deps: ClaudeTurnsDeps;
  private readonly running = new Map<string, Lease>();
  private readonly starting = new Map<string, StartingLine[]>();
  /** runId → user lines steered into the running turn (17:09): the turn ends only once each was answered or the CLI ended. */
  private readonly steered = new Map<string, number>();
  private readonly live = new Map<string, LiveTurn>(); // B-080: runId → the running turn (setModel)

  constructor(deps: ClaudeTurnsDeps) {
    this.deps = deps;
  }

  /**
   * Lines steered in while the turn is set up are collected for its first request. They are only offered: a start that fails
   * never calls their `taken`, so the next turn reads them again.
   */
  async preparing<T>(input: EngineTurnInput, run: () => Promise<T>): Promise<T> {
    const lines: StartingLine[] = [];
    this.starting.set(input.runId, lines);
    try { return await run(); } finally {
      if (this.starting.get(input.runId) === lines) this.starting.delete(input.runId);
    }
  }

  /** True: offered – written to the CLI, or held for its first request. `taken` is called once a model request has it. */
  async steer(runId: string, text: string, taken?: () => void): Promise<boolean> {
    const starting = this.starting.get(runId);
    if (starting) { starting.push({ text, taken }); return true; }
    const stdin = this.running.get(runId)?.child.stdin;
    const turn = this.live.get(runId);
    if (!stdin || stdin.destroyed || stdin.writableEnded || turn?.closing) return false; // the turn already answered: the next turn reads it
    if (turn?.signal.aborted) return false; // stopped: the CLI could still start on it; the next turn reads it
    const uuid = this.deps.uuid(); // the CLI replays the line under it once it takes it (--replay-user-messages)
    turn?.waiting.set(uuid, taken);
    stdin.write(`${JSON.stringify({ type: 'user', uuid, message: { role: 'user', content: [{ type: 'text', text }] } })}\n`);
    this.steered.set(runId, (this.steered.get(runId) ?? 0) + 1);
    return true;
  }

  /**
   * B-080 (model.set now): the running CLI takes `model` from its next request (set_model); it sets no effort inside a turn,
   * so another effort is false. FIXES-3 C1 (real run 18.11.: the CLI switched 1.7 s after the tool's result, while the turn's
   * last request already ran): the turn is on `model` once a request runs on it (ranOn).
   */
  async setModel(runId: string, model: string, effort: Effort): Promise<boolean> {
    const turn = this.live.get(runId);
    const stdin = this.running.get(runId)?.child.stdin;
    if (!turn || !stdin || stdin.destroyed || stdin.writableEnded || (effort !== turn.effort && !this.deps.noEffort.has(model))) return false;
    const id = `set_model_${this.deps.uuid().slice(0, 8)}`;
    stdin.write(`${JSON.stringify({ type: 'control_request', request_id: id, request: { subtype: 'set_model', model: cliModel(model) } })}\n`);
    turn.asked = { id, model, calls: turn.state.modelCalls };
    return true;
  }

  /** B-080: the CLI's answer to a set_model request – an error leaves the turn where it is. */
  private answered(runId: string, message: Record<string, unknown>): void {
    const response = isRecord(message.response) ? message.response : {};
    const turn = this.live.get(runId);
    if (turn?.asked?.id === String(response.request_id) && response.subtype === 'error') turn.asked = undefined;
  }

  /**
   * FIXES-3 C1: a request that started after the ask runs on the model set_model asked for (`requestModel`, the API's id – a 1M
   * variant's without "[1m]", so a switch to the 1M variant of the model I am on counts from the next request) – the turn is on it.
   */
  private ranOn(turn: LiveTurn): void {
    const asked = turn.asked;
    const { requestModel, modelCalls } = turn.state;
    if (!asked || modelCalls <= asked.calls || requestModel !== cliModel(asked.model).replace(/\[1m\]$/, '')) return;
    turn.asked = undefined;
    turn.model = asked.model;
    turn.emit({ type: 'model', model: asked.model, effort: turn.effort });
  }

  /** One CLI process of a turn: the user message, then its stream until the result or its end; `fresh`: the new session it announces (B-080); `bodies`: the requests it writes down; `live`: the text it takes as a system message. */
  async attempt(command: string, args: string[], env: NodeJS.ProcessEnv, input: EngineTurnInput, content: Array<Record<string, unknown>>, fresh?: { ref: string; generation: number }, secure?: ClaudeSecure, bodies?: RequestBodies, live?: LiveHook): Promise<Attempt> {
    // Wave 2: never while this account's histories are being purged (nothing awaits between here and the spawn).
    for (let purge = this.deps.purging.get(input.account.id); purge; purge = this.deps.purging.get(input.account.id)) await purge.catch(() => undefined);
    // Stopped while the turn was being prepared (a look before it, a purge): no CLI and no model call after the Stop, as on Codex (codex/turn.ts).
    if (input.signal.aborted) return { parser: new ClaudeStreamParser(() => {}, this.deps.now), broken: false, interrupted: true, model: input.model, started: false };
    input.beforeDispatch?.();
    const lease = this.deps.supervisor.spawn({ command, args, owner: `claude:${input.runId}`, kind: 'heavy', turn: true, cwd: input.cwd, env, stdio: ['pipe', 'pipe', 'ignore'] });
    this.running.set(input.runId, lease);
    const emit = (event: EngineEvent) => { try { input.onEvent(secure?.waited ? secure.waited.stamp(event) : event); } catch { /* isolate */ } }; // 11.12.2026: a step the person held up says so first (native-gate.ts WaitedSteps)
    const parser = new ClaudeStreamParser((event) => { bodies?.heard(event); emit(event); }, this.deps.now, input.finalResultOnly);
    const turn: LiveTurn = { emit, model: input.model, effort: input.effort, state: parser.state, waiting: new Map(), signal: input.signal };
    this.live.set(input.runId, turn);
    // Sicher-Runde 19.11.2026: Secure mode – the CLI's permission prompts are answered here through the gate (permissions.ts).
    const stdin = lease.child.stdin;
    const ready: Array<() => void> = []; // replayed or sent with the first request: taken once a model request runs
    // The first request: the turn's input, then every line steered in while it was set up, in the order they came. Nothing
    // awaits between here and its write, so none can arrive in between.
    const starting = this.starting.get(input.runId) ?? [];
    this.starting.delete(input.runId); // from here a line goes into stdin on its own
    for (const { taken } of starting) if (taken) ready.push(taken);
    const user = { type: 'user', message: { role: 'user', content: [...content, ...starting.map(({ text }) => ({ type: 'text', text }))] } };
    const first = `${JSON.stringify(user)}\n`;
    const own = () => input.onRequest?.('engine', { system: input.system.stable, ...(input.mcp || input.tools.length ? { builtIn: [...CORE_TOOLS] } : {}), ...(input.earlier?.length ? { earlier: input.earlier } : {}), stdin: user, ...(live ? { hook: live.answers } : {}) });
    const host = secure && stdin ? hostRequests((line) => !stdin.destroyed && !stdin.writableEnded && stdin.write(line), secure, input.signal) : undefined;
    const asks = Boolean(host || input.ends || live || input.clock); // the CLI may still ask on this stream: for a step, whether a sent message ends the turn, for the live text or the time
    let late: NodeJS.Timeout | undefined;
    let broken = false;
    let interrupted = false;
    let lines = 0;
    let exited = false;
    let open = true; // the turn has not returned yet; afterwards the lines of a CLI ending by itself are not part of it
    let stopWaiting = () => {};
    let backgroundSince: number | undefined;
    let backgroundWaitMs = 0, backgroundWaits = 0;
    const stopBackgroundWait = () => {
      if (backgroundSince === undefined) return;
      backgroundWaitMs += Math.max(0, this.deps.now() - backgroundSince);
      backgroundSince = undefined;
    };
    const finished = new Promise<void>((resolve) => {
      stopWaiting = () => resolve();
      if (!lease.child.stdout) { broken = true; resolve(); return; }
      let results = 0;
      readJsonLines(lease.child.stdout, (message) => {
        if (!open) return;
        lines++;
        lease.touch();
        if (isRecord(message) && message.type === 'control_response') this.answered(input.runId, message); // B-080: set_model
        if (host?.(message)) return;
        if (stdin && !stdin.destroyed && !stdin.writableEnded) { // only count a hook answer when we can write it
          const answer = live?.answer(message, !parser.state.modelCalls && !parser.state.done) ?? (input.ends ? chatEndAnswer(message, input.ends) : undefined) ?? (input.clock ? clockAnswer(message, input.clock) : undefined);
          if (answer !== undefined) { stdin.write(answer); return; }
        }
        if (isRecord(message) && message.type === 'user' && message.isReplay === true && typeof message.uuid === 'string') {
          const taken = turn.waiting.get(message.uuid);
          if (turn.waiting.delete(message.uuid)) clearTimeout(late); // the CLI is on it: its result decides
          if (taken) ready.push(taken);
        }
        const calls = parser.state.modelCalls;
        parser.push(message);
        // A replay on stdout is not by itself a model step. Confirm at the next model request.
        if (parser.state.modelCalls > calls) {
          for (const taken of ready.splice(0)) taken();
          void bodies?.look(own); // the CLI wrote the request down before it sent it
        }
        this.ranOn(turn); // FIXES-3 C1
        if (fresh && parser.state.sessionId) { emit({ type: 'session', ref: parser.state.sessionId, generation: fresh.generation }); fresh = undefined; } // B-080: bound at once
        if (parser.state.background.size === 0 || parser.state.isError) stopBackgroundWait();
        if (!parser.state.done) return;
        const result = isRecord(message) && message.type === 'result';
        if (result) results++;
        // B-080: native background work stays part of the turn; measure only the hold after a result.
        if (parser.state.background.size > 0 && !parser.state.isError) {
          if (result && backgroundSince === undefined) { backgroundSince = this.deps.now(); backgroundWaits++; }
          return;
        }
        // Steered lines (17:09) are taken into this turn or answered as their own: no more input, then each
        // answer (one result per line) or the CLI's end – a steered line is never left unanswered.
        // After a Stop nothing more is answered: the interrupted answer's result ends the turn.
        if (interrupted || results > (this.steered.get(input.runId) ?? 0)) { if (result) resolve(); }
        else if (asks && !result) return; // a late line is being answered
        else {
          const end = () => { if (stdin && !stdin.writableEnded) { try { stdin.end(); } catch { /* gone */ } } };
          if (!asks || !turn.waiting.size) { end(); return; }
          turn.closing = true;
          clearTimeout(late);
          late = setTimeout(end, this.deps.lateLineMs ?? LATE_LINE_MS);
        }
      }, () => { broken = true; resolve(); }, LINE_MAX + first.length * 2); // --replay-user-messages echoes the first request, images and all
      lease.exited.then(() => { exited = true; resolve(); });
    });
    const onAbort = () => {
      interrupted = true;
      interrupt(lease, stopWaiting, turn.waiting.keys()); // login guard 03.11.: no kill at once – it may be refreshing the sign-in (finally)
    };
    input.signal.addEventListener('abort', onAbort, { once: true });
    try {
      stdin?.on('error', () => {});
      const hooks = hooksInit(Boolean(input.ends), live, Boolean(input.clock));
      if (hooks) stdin?.write(hooks);
      stdin?.write(first);
      if (input.signal.aborted) onAbort();
      await finished;
    } finally {
      input.signal.removeEventListener('abort', onAbort);
      clearTimeout(late);
      this.running.delete(input.runId);
      this.steered.delete(input.runId);
      this.live.delete(input.runId);
      void letGo(lease, this.deps.graceMs ?? CLAUDE_EXIT_GRACE_MS);
      stopBackgroundWait();
      if (backgroundWaits > 0) this.deps.lifecycle?.('claude background wait after result', {
        durationMs: backgroundWaitMs, waits: backgroundWaits, interrupted, streamEnded: broken,
      });
      // Written, never replayed: the next turn reads them again. A CLI that stops echoing our uuid would show only here.
      const unread = [...turn.waiting.values()].filter(Boolean).length;
      if (unread) this.deps.lifecycle?.('claude steered lines never replayed', { count: unread, interrupted, streamEnded: broken });
      // `exited` may come before the final result, even after an init line. Drain stdout before deciding what to record.
      const stdout = lease.child.stdout;
      if ((!lines || (exited && !parser.state.done)) && stdout && !stdout.readableEnded && !stdout.closed) {
        await new Promise<void>((resolve) => {
          const done = () => { clearTimeout(timer); stdout.off('end', done); stdout.off('close', done); resolve(); };
          const timer = setTimeout(done, 2000);
          stdout.once('end', done); stdout.once('close', done);
        });
      }
      open = false;
      // Read even a refused or interrupted request. A successful result without message_start also merits the app's record if the CLI wrote none.
      await bodies?.look(parser.state.done && !parser.state.isError && !parser.state.modelCalls ? own : undefined);
      void lease.exited.then(() => bodies?.remove()); // the engine removes it at the turn's end; a CLI still ending may write once more
    }
    return { parser, broken, interrupted, model: turn.model, started: lines > 0 };
  }

  /** Every running turn's CLI let go (engine.ts dispose). */
  async dispose(): Promise<void> {
    await Promise.all([...this.running.values()].map((lease) => lease.release()));
    this.running.clear();
  }
}
