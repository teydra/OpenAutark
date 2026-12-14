// Native tool deadlines of one engine attempt: status events never extend a call. The subconscious
// can wait again or interrupt the native turn. Interrupted, the same session receives its decision and the actual result as a
// real tool call and its output on a continuation, without replaying the original request; its words say that the app's time
// limit stopped the call and nobody declined it (B-072). Not interrupted, the decisions reach
// it at once where the engine can (engine.tell), else before its next turn: a turn that ended well is not started again. Nested
// calls suspend their script's timer. B-080 (live 07.11.2026: 140 of 309 reviewed calls started while an earlier one of the
// turn was open – Claude names every call of a message at once and runs them one after another; all 5 Read aborts waited
// behind a shell): a call's clock starts when it runs – a call named while another top-level call is open starts unarmed,
// and when a top-level native call ends, every other open native call not reviewed yet starts its clock then.
// Package C (17.11.2026): a continued turn reports the latest cost (Claude Code's session running total, never a sum of
// them) and its usage events count the model calls of every segment.
// Owns: deadlines, decision delivery and native continuation. Never: guesses a command's result.

import type { CacheTokens, Engine, EngineEvent, EngineTurnInput, EngineTurnResult } from '../engines/types.ts';
import { addCache } from '../engines/shared.ts';
import type { ToolContext } from '../tools/types.ts';
import { NOTE_CALL, type TraceCall } from '../../shared/model/subconscious.ts';
import { APP_STOPPED, initialTimeoutSeconds, reviewToolTimeout, timeoutDecisionText } from '../tools/timeout.ts';
import { realTimers, type Timers } from '../flow/timers.ts';

export interface NativeTimeoutOptions {
  /** The turn's thread: where decisions wait that could not reach a turn that ended well. */
  thread?: string;
  /** The attempt owns the captured binding. Without proof only fresh input may start. */
  allows?: (session: EngineTurnInput['session'], opening?: string) => boolean;
  now?: () => number;
  timers?: Timers;
  initial?: typeof initialTimeoutSeconds;
  review?: typeof reviewToolTimeout;
  deliveryMs?: number;
  /** Right before every engine request, the continuations too; a throw ends the attempt with it (30.11.2026: the cost lock). */
  before?: () => void;
}

interface Call {
  id: string;
  tool: string;
  native: boolean;
  args: unknown;
  started: number;
  seconds: number;
  handle?: unknown;
  review?: AbortController;
  notes: string[];
  reviews: number;
  parent?: string;
  children: Set<string>;
}

const NO_OUTPUT = 'The native turn was interrupted. No final tool output was received; its side effects may already have occurred.';
/** The continuation's words (B-072: an engine may call the interrupt the user's rejection – it is the app's time limit). */
const CONTINUE = `${APP_STOPPED} I continue from these tool results, check any unknown effects and go on – other ways work too.`;
const MAX_NOTES = 20;
/** What the main AI sees the decisions as: the subconscious's call, never words in its input (live 02.11.2026: a steered user message). */
const toCall = (text: string): TraceCall => ({ tool: NOTE_CALL, args: {}, output: text });
/** The main AI has read the tool's output by then. */
const OUTPUT_HEAD = '\nTool output:';
const withoutOutput = (text: string) => text.split(OUTPUT_HEAD)[0];

/** A native interruption resumes only its existing session; a caller's stop always wins. */
export async function runWithNativeTimeouts(engine: Engine, input: EngineTurnInput, ctx: ToolContext, options: NativeTimeoutOptions = {}): Promise<EngineTurnResult> {
  const now = options.now ?? Date.now;
  const timers = options.timers ?? realTimers;
  const initial = options.initial ?? initialTimeoutSeconds;
  const review = options.review ?? reviewToolTimeout;
  const totals = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  let cache: CacheTokens = {};
  let hadUsage = false;
  let hadCost = false;
  let callsBefore = 0; // the model calls of the segments before this one (each engine process counts from one)
  let next = input;
  const allowed = (session: EngineTurnInput['session'], opening?: string) => options.allows?.(session, opening) ?? !session;

  let compacted = false;
  let traceAsText: string | undefined;
  const files: NonNullable<EngineTurnResult['files']> = [];
  for (;;) {
    const cut = new AbortController();
    const signal = AbortSignal.any([input.signal, cut.signal]);
    const calls = new Map<string, Call>();
    const undelivered: string[] = [];
    const deliveries: Promise<void>[] = [];
    let interrupted = false;
    let ended = false;
    let segmentCalls = 0;
    const clear = (call: Call) => {
      if (call.handle !== undefined) timers.clear(call.handle);
      call.handle = undefined;
      call.review?.abort();
      call.review = undefined;
    };
    const note = (call: Call, output: string) => [
      `Native tool ${call.tool} (${call.id})`,
      'Subconscious timeout decisions:',
      ...(call.reviews > call.notes.length ? [`${call.reviews - call.notes.length} earlier decisions are recorded in the run journal.`] : []), ...call.notes,
      `${OUTPUT_HEAD.trimStart()}\n${ctx.services.secrets.redact(output).slice(0, 12_000)}`,
    ].join('\n');
    const deliver = (text: string) => {
      if (cut.signal.aborted || input.signal.aborted || !engine.tell) { undelivered.push(text); return; }
      deliveries.push(new Promise<void>((resolve) => {
        let settled = false;
        const finish = (delivered: boolean) => {
          if (settled) return;
          settled = true;
          timers.clear(timer);
          signal.removeEventListener('abort', cancel);
          if (!delivered) undelivered.push(text);
          resolve();
        };
        const cancel = () => finish(false);
        const timer = timers.set(cancel, options.deliveryMs ?? 10_000);
        signal.addEventListener('abort', cancel, { once: true });
        try { void engine.tell!(input.runId, toCall(text)).then(finish, cancel); } catch { cancel(); }
      }));
    };
    const arm = (call: Call, seconds: number) => {
      if (ended || signal.aborted || !call.native || call.children.size) return;
      call.seconds = seconds;
      call.handle = timers.set(() => {
        call.handle = undefined;
        void inspect(call);
      }, seconds * 1000);
    };
    const inspect = async (call: Call) => {
      if (ended || signal.aborted || calls.get(call.id) !== call || call.children.size) return;
      const checking = new AbortController();
      call.review = checking;
      const timeout = { tool: call.tool, args: call.args, elapsedSeconds: Math.max(1, Math.round((now() - call.started) / 1000)), timeoutSeconds: call.seconds, output: 'No tool output has been reported yet; this native tool is still running.' };
      const decision = await review({ ...ctx, signal, callId: call.id }, timeout, AbortSignal.any([signal, checking.signal]));
      if (ended || signal.aborted || checking.signal.aborted || calls.get(call.id) !== call) return;
      call.review = undefined;
      const text = timeoutDecisionText(timeout, decision);
      call.notes.push(text);
      call.reviews++;
      if (call.notes.length > MAX_NOTES) call.notes.shift();
      input.onEvent({ type: 'status', note: text.slice(0, 140) });
      if (decision.action === 'wait' && decision.seconds !== undefined) arm(call, decision.seconds);
      else { interrupted = true; cut.abort(); }
    };
    const event = (value: EngineEvent) => {
      if (value.type === 'tool_start' && (value.own || (value.parent && calls.has(value.parent))) && value.callId && !calls.has(value.callId)) {
        const queued = !value.parent && [...calls.values()].some((other) => !other.parent); // it runs once the call ahead of it ends
        const call: Call = { id: value.callId, tool: value.name, native: value.own, args: value.args, started: now(), seconds: value.own ? initial(value.name, value.args) : 0, notes: [], reviews: 0, children: new Set(), ...(value.parent ? { parent: value.parent } : {}) };
        calls.set(call.id, call);
        const parent = call.parent ? calls.get(call.parent) : undefined;
        if (parent) { clear(parent); parent.children.add(call.id); }
        if (!queued) arm(call, call.seconds);
      } else if (value.type === 'tool_end') {
        const call = calls.get(value.callId);
        if (call) {
          clear(call);
          calls.delete(call.id);
          if (call.notes.length) deliver(note(call, value.output ?? value.summary));
          const parent = call.parent ? calls.get(call.parent) : undefined;
          if (parent) { parent.children.delete(call.id); if (!parent.children.size) arm(parent, parent.seconds); }
          // B-080: a native call that waited behind this one in the engine's queue starts its clock now (a nested call's end
          // leaves its script running, so what waits behind the script still waits)
          if (call.native && !call.parent) for (const other of calls.values()) if (other.native && !other.reviews && !other.review && !other.children.size) { clear(other); other.started = now(); arm(other, other.seconds); }
        }
      }
      if (value.type === 'usage' && value.modelCalls !== undefined) { segmentCalls = value.modelCalls; value = { ...value, modelCalls: callsBefore + value.modelCalls }; }
      input.onEvent(value);
    };
    let result: EngineTurnResult;
    const session = next.session;
    const beforeDispatch = (opening?: string, bound?: EngineTurnInput['session']) => {
      options.before?.();
      // Approval replies also name the actual binding. In a fresh attempt
      // its session event must already have been accepted by this fence.
      if (ended || signal.aborted || !allowed(bound ?? session, opening)) throw new Error('Native session changed before dispatch');
    };
    try { beforeDispatch(); result = await engine.run({ ...next, thread: options.thread, onEvent: event, signal, beforeDispatch }); }
    finally {
      ended = true;
      for (const call of calls.values()) clear(call);
    }
    await Promise.all(deliveries);
    callsBefore += segmentCalls;
    compacted ||= result.compacted === true;
    traceAsText ??= result.traceAsText;
    files.push(...result.files ?? []);
    if (result.usage) {
      hadUsage = true;
      totals.inputTokens += result.usage.inputTokens;
      totals.outputTokens += result.usage.outputTokens;
      cache = addCache(cache, result.usage);
      // the latest reported cost: the only engine that continues with one (Claude Code) reports the session's running total
      if (result.usage.costUsd !== undefined) { hadCost = true; totals.costUsd = result.usage.costUsd; }
    }
    for (const call of calls.values()) {
      if (call.notes.length) undelivered.push(note(call, NO_OUTPUT));
      if (interrupted && call.native) input.onEvent({ type: 'tool_end', callId: call.id, ok: false, summary: NO_OUTPUT });
    }
    const final = (): EngineTurnResult => ({
      ...result,
      ...(hadUsage ? { usage: { inputTokens: totals.inputTokens, outputTokens: totals.outputTokens, ...cache, ...(hadCost ? { costUsd: totals.costUsd } : {}) } } : {}),
      ...(compacted ? { compacted: true } : {}), ...(traceAsText ? { traceAsText } : {}), ...(files.length ? { files } : {}),
    });
    if (input.signal.aborted || !interrupted || !result.session) {
      if (undelivered.length && !input.signal.aborted && options.thread !== undefined) ctx.services.subconscious?.putBack?.(input.agentId, options.thread, { calls: undelivered.map(withoutOutput).map(toCall) });
      return final();
    }
    if (!allowed(result.session)) return { ...final(), stop: 'interrupted', session: undefined };
    next = {
      ...input, session: result.session, trace: { calls: undelivered.map(toCall) },
      input: [{ type: 'text', text: CONTINUE }],
    };
  }
}
