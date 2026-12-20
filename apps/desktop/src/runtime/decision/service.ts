// DecisionService: typed choice / score / predicate answers with confidence from the first backend that answers – a
// connection on the decision protocol (systemone.ts), else a connected model with structured output (llm-fallback.ts over
// engine-runner.ts): the Decisions use of settings.json (routing.decision; "auto" = a cheap one, routing/helper-default.ts);
// with none connected, every answer is "no answer" and callers use their own rules.
// Owns: redaction of the request, option validation (unknown choice → no answer), the always-offered "none" option,
// the request's deadline (timeoutMs) and its caller's stop (signal), and what a choice answer means (outcome).
// Never: throws for "no backend" (returns confidence 0, by 'none') or sends secret values.
// B-089 (11.11.2026): an answer after a failed backend logs which way answered ('decision answered by another way').
// Einfach-Runde 29.11.2026: the backends are the ways of flow/ways.ts tryWays (skip where unavailable, 30 s each, the
// request's deadline over all); the hand-made loop and its deadline race are gone.
// Task router 07.12.2026: a request may bring its own instructions (redacted like the context), a larger context
// (contextChars, at most 40k) and `explain` – then a choice keeps the backend's one-line reason and its second option, mapped
// back to the caller's text like the choice (an unknown second, "none" or the pick itself is left out).
// 08.12.2026: a picked "none" keeps both too – it is a caller's one "none of these" answer (the task router: the manager decides) –
// and is marked `none`, so a caller can tell it from no answer; a deadline that ends the chain is logged with the ways tried.
// Build list 4F2 (20.12.2026): no answer says what `failed` (a fixed way, or the model a routing way ran on), and a
// request's `avoid` skips those fixed ways and leaves those models out of the route – one second try elsewhere.

import type { DecisionOutcome, DecisionRequest, DecisionResult, DecisionService, Logger } from '../contracts.ts';
import { NONE_OPTION, type DecisionBackend } from './types.ts';
import { NoWay, tryWays, type Way } from '../flow/ways.ts';

const MAX_CONTEXT_CHARS = 12_000;
/** A request's own contextChars is honoured up to this (task router, 07.12.2026). */
const MAX_ASKED_CONTEXT_CHARS = 40_000;
/** An explain answer's reason is one short line. */
const MAX_REASON_CHARS = 300;
/** From this confidence on a choice is 'choice' and a picked "none" is 'none_fit'; below it 'unsure'. */
export const SURE_CONFIDENCE = 0.55;

export interface DecisionHubOptions {
  /** Tried in order; the first available one answers, the next when it fails. */
  backends: DecisionBackend[];
  redact?: (text: string) => string;
  log?: Logger;
  /** Per attempt of a request without its own deadline (default 30 s). */
  timeoutMs?: number;
}

const NO_ANSWER: DecisionResult = { confidence: 0, by: 'none' };
/** No answer within the request's timeoutMs (the running call was aborted). */
const TIMED_OUT: DecisionResult = { confidence: 0, by: 'timeout' };
/** The caller stopped the request (its signal); a late answer is not used. */
const STOPPED: DecisionResult = { confidence: 0, by: 'stopped' };

export class DecisionHub implements DecisionService {
  private readonly options: DecisionHubOptions;

  constructor(options: DecisionHubOptions) {
    this.options = options;
  }

  available(): boolean {
    return this.options.backends.some((backend) => backend.available());
  }

  async decide(request: DecisionRequest): Promise<DecisionResult> {
    const deadline = deadlineOf(request.timeoutMs, request.signal);
    try {
      const answered = await this.answer(request, deadline.signal);
      const result = request.signal?.aborted ? STOPPED : answered;
      // A choice nobody answered (no backend, timeout, stop, no options) is 'unsure'.
      return request.type === 'choice' && !result.outcome ? { ...result, outcome: 'unsure' } : result;
    } finally {
      deadline.clear();
    }
  }

  private async answer(request: DecisionRequest, deadline?: AbortSignal): Promise<DecisionResult> {
    const redact = this.options.redact ?? ((text: string) => text);
    const clean: DecisionRequest = {
      ...request,
      question: redact(request.question),
      context: request.context === undefined ? undefined : redact(request.context).slice(0, contextLimit(request.contextChars)),
      instructions: request.instructions === undefined ? undefined : redact(request.instructions),
      options: request.options?.map((option) => redact(option)),
    };
    if (clean.type !== 'choice') return this.single(clean, [], deadline);
    const options = [...new Set((clean.options ?? []).map((option) => option.trim()).filter(Boolean))];
    if (!options.length) return NO_ANSWER;
    return this.single({ ...clean, options: options.includes(NONE_OPTION) ? options : [...options, NONE_OPTION] }, request.options ?? [], deadline);
  }

  private async single(request: DecisionRequest, original: string[], deadline?: AbortSignal): Promise<DecisionResult> {
    const startedAt = performance.now();
    const models = new Set<string>(); // 4F2: the models a routing way was routed to – a timeout still names them
    const tried: string[] = []; // for the log when the deadline ends the chain: the last one was still running
    const avoid = new Set(request.avoid ?? []);
    const ways: Way<DecisionResult>[] = this.options.backends.map((backend) => ({
      name: backend.id,
      skip: () => (!backend.routes && avoid.has(backend.id) ? 'failed this question just now' : backend.available(request) ? undefined : 'not available'),
      run: async (signal) => {
        tried.push(backend.id);
        const left = request.timeoutMs === undefined ? request : { ...request, timeoutMs: Math.max(1, Math.round(request.timeoutMs - (performance.now() - startedAt))) };
        return this.validate(await backend.decide(left, signal, backend.routes ? (id) => { models.add(id); } : undefined), request, original, backend);
      },
    }));
    try {
      // A request with its own deadline has that time per attempt (a tool timeout review on a CLI that took 35 s to start aborted the running command after 30 s, q2m live 02.11.2026).
      const { value, misses } = await tryWays(ways, { signal: deadline, perWayMs: request.timeoutMs ?? this.options.timeoutMs ?? 30_000 });
      const failed = misses.filter((miss) => miss.error !== undefined);
      for (const miss of failed) this.options.log?.warn('decision backend failed', { backend: miss.way, purpose: request.purpose, error: String(miss.error) });
      if (failed.length) this.options.log?.info('decision answered by another way', { purpose: request.purpose, failed: failed.map((miss) => miss.way), by: value.by }); // B-089
      return value;
    } catch (error) {
      if (error instanceof NoWay) {
        for (const miss of error.misses) if (miss.error !== undefined) this.options.log?.warn('decision backend failed', { backend: miss.way, purpose: request.purpose, error: String(miss.error) });
        const failed = error.misses.flatMap((miss) => miss.error === undefined ? [] : this.failedOf(miss.way, modelOfError(miss.error)));
        return failed.length ? { ...NO_ANSWER, failed: [...new Set(failed)] } : NO_ANSWER;
      }
      if (!request.signal?.aborted) this.options.log?.warn('decision timed out', { purpose: request.purpose, tried, ms: Math.round(performance.now() - startedAt) });
      // 4F2: a fixed way that ran out of time is avoided next, and so is the model a routing way was routed to (it has no error with a modelId when time ends)
      const slow = [...tried.filter((id) => !this.options.backends.find((backend) => backend.id === id)?.routes), ...models];
      return slow.length ? { ...TIMED_OUT, failed: [...new Set(slow)] } : TIMED_OUT; // the request's deadline or its caller's stop ended the chain (decide maps a stop to STOPPED)
    }
  }

  /** 4F2: what a second try leaves out after `way` failed – the model a routing way ran on, else the way itself. */
  private failedOf(way: string, model: string | undefined): string[] {
    const routes = this.options.backends.find((backend) => backend.id === way)?.routes === true;
    return routes ? (model ? [model] : []) : [way];
  }

  private validate(raw: DecisionResult, request: DecisionRequest, original: string[], backend?: DecisionBackend): DecisionResult {
    const confidence = Math.max(0, Math.min(1, Number.isFinite(raw.confidence) ? raw.confidence : 0));
    if (request.type === 'choice') {
      const options = request.options ?? [];
      const picked = raw.choice?.trim();
      const index = picked === undefined ? -1 : options.findIndex((option) => option.toLowerCase() === picked.toLowerCase());
      if (index < 0) { // unknown option = no answer; 4F2: says what gave it, for a second try elsewhere
        const failed = backend ? this.failedOf(backend.id, modelOfBy(raw.by, backend.id)) : [];
        return { confidence: 0, by: raw.by, outcome: 'unsure', ...(failed.length ? { failed } : {}) };
      }
      // Map back to the caller's original (un-redacted, un-trimmed) option text.
      const back = (label: string) => original.find((option) => option.trim().toLowerCase() === label.toLowerCase()) ?? label;
      const choice = back(options[index]);
      const why = request.explain ? explained(raw, options, original, choice, back) : {};
      if (options[index] === NONE_OPTION && !original.includes(NONE_OPTION)) return { confidence, by: raw.by, outcome: sure(confidence, 'none_fit'), none: true, ...why };
      return { choice, confidence, by: raw.by, outcome: sure(confidence, 'choice'), ...why };
    }
    if (request.type === 'predicate') return typeof raw.value === 'boolean' ? { value: raw.value, confidence, by: raw.by } : { confidence: 0, by: raw.by };
    return typeof raw.score === 'number' && Number.isFinite(raw.score) ? { score: raw.score, confidence, by: raw.by } : { confidence: 0, by: raw.by };
  }
}

/** The model a failed way's error names (engine-runner.ts sets `modelId`). */
function modelOfError(error: unknown): string | undefined {
  const id = (error as { modelId?: unknown } | undefined)?.modelId;
  return typeof id === 'string' && id ? id : undefined;
}

/** The model in a backend's `by` ("llm:<model>"), else undefined. */
function modelOfBy(by: string, way: string): string | undefined {
  return by.startsWith(`${way}:`) && by.length > way.length + 1 ? by.slice(way.length + 1) : undefined;
}

/** The context limit of a request: its own contextChars up to MAX_ASKED_CONTEXT_CHARS, else the default. */
function contextLimit(asked: number | undefined): number {
  return asked !== undefined && Number.isFinite(asked) && asked > 0 ? Math.min(Math.round(asked), MAX_ASKED_CONTEXT_CHARS) : MAX_CONTEXT_CHARS;
}

/** An explain answer's reason (one line, trimmed) and its second option – only one of the caller's own, not the pick, never "none". */
function explained(raw: DecisionResult, options: string[], original: string[], choice: string, back: (label: string) => string): Pick<DecisionResult, 'reason' | 'second'> {
  const line = (text: unknown) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, MAX_REASON_CHARS) : '');
  const reason = line(raw.reason);
  const label = raw.second?.choice?.trim().toLowerCase();
  const known = label ? options.find((option) => option.toLowerCase() === label) : undefined;
  const ownOption = known !== undefined && (known !== NONE_OPTION || original.includes(NONE_OPTION));
  const second = ownOption && back(known) !== choice ? { choice: back(known), ...(line(raw.second?.reason) ? { reason: line(raw.second?.reason) } : {}) } : undefined;
  return { ...(reason ? { reason } : {}), ...(second ? { second } : {}) };
}

/** `outcome` when the confidence reaches SURE_CONFIDENCE, else 'unsure'. */
function sure(confidence: number, outcome: Exclude<DecisionOutcome, 'unsure'>): DecisionOutcome {
  return confidence >= SURE_CONFIDENCE ? outcome : 'unsure';
}

/** What a choice answer means – the hub's own `outcome`, derived the same way for a service without it. */
export function outcomeOf(result: DecisionResult): DecisionOutcome {
  return result.outcome ?? (result.choice !== undefined ? sure(result.confidence, 'choice') : 'unsure');
}

/** The request's own deadline (timeoutMs) joined by its caller's stop – none without either; `clear` ends the timer. */
function deadlineOf(timeoutMs: number | undefined, stop: AbortSignal | undefined): { signal?: AbortSignal; clear: () => void } {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return { signal: stop, clear: () => {} };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`decision timed out after ${timeoutMs} ms`)), timeoutMs);
  (timer as { unref?: () => void }).unref?.();
  return { signal: stop ? AbortSignal.any([controller.signal, stop]) : controller.signal, clear: () => clearTimeout(timer) };
}
