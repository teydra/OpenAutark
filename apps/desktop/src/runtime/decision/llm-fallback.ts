// LLM fallback decision backend: a cheap engine with structured output answers the same typed
// question when no decision model is configured ("rules first, decision second, LLM third").
// SG: an answer from a low-effort helper call (routing/helper-default.ts starts decisions at low)
// that is unsure (confidence below ESCALATE_BELOW) or unreadable is asked once more at medium –
// "low by default, medium when needed"; the better of the two answers counts. Only when the model
// that answered can run above that effort (medium clamped to its efforts differs from the one
// that ran): otherwise the retry would be the same call again at twice the time and quota.
// A request's deadline (timeoutMs) goes to the runner as its time budget (what is left of it for the retry).
// Task router 07.12.2026: a request's own instructions follow the generic lines in the system text (systemFor); an
// explain choice adds "reason" and "second" {choice, reason} to the schema and the answer.
// The same class serves a second way on another runner (compose/decisions.ts: the ChatGPT plan's lean call, which also reads
// a request's files) – one prompt, one schema, one parsing for both; id names the way in `by` and in the log.
// An option a strict schema refuses (a quote, a line break) is asked by its letter (option-keys.ts, 29.12.2026).
// Owns: the decision prompt + JSON schema per type, answer parsing and that one escalation.
// Never: free-form text answers; it returns only what the schema allows; never a third call.

import type { DecisionRequest, DecisionResult } from '../contracts.ts';
import type { DecisionBackend, StructuredRunner } from './types.ts';
import { clampEffort } from '../models/efforts.ts';
import { optionKeys } from './option-keys.ts';

/** Below this confidence a low-effort answer is asked again at medium (service.ts SURE_CONFIDENCE). */
export const ESCALATE_BELOW = 0.55;
const LOW: ReadonlySet<string> = new Set(['none', 'low']);

const SYSTEM = [
  'I am a decision function inside an agent runtime.',
  'I answer the question from the given context alone. My reply is JSON that matches the schema, nothing else.',
  '"confidence" is my probability (0..1) that the answer is right.',
  'For choices, I pick "none" when no option fits or I cannot judge it.',
].join('\n');

/** An explain choice: the lines after the caller's instructions that name the two extra fields. */
const EXPLAIN = '"reason" says in one short line why I picked that option; "second" is the next-best option and why ("" and "" when there is none).';

/** The system text: the generic lines, then the caller's own instructions (task router, 07.12.2026). */
export function systemFor(request: Pick<DecisionRequest, 'instructions' | 'explain' | 'type'>): string {
  const own = request.instructions?.trim();
  return [SYSTEM, ...(own ? ['', own] : []), ...(request.explain && request.type === 'choice' ? ['', EXPLAIN] : [])].join('\n');
}

/** Options that stand behind letters: how the answer names one. */
const LETTERS = 'Each option stands behind its letter. "choice" is the letter alone; in a "reason" I name an option by its words.';

export function schemaFor(request: DecisionRequest): Record<string, unknown> {
  const confidence = { type: 'number', minimum: 0, maximum: 1 };
  if (request.type === 'choice') {
    const options = request.options ?? [];
    if (request.explain) {
      return { type: 'object', additionalProperties: false, required: ['choice', 'confidence', 'reason', 'second'],
        properties: {
          choice: { type: 'string', enum: options }, confidence, reason: { type: 'string' },
          second: { type: 'object', additionalProperties: false, required: ['choice', 'reason'], properties: { choice: { type: 'string', enum: [...options, ''] }, reason: { type: 'string' } } },
        } };
    }
    return { type: 'object', additionalProperties: false, required: ['choice', 'confidence'],
      properties: { choice: { type: 'string', enum: options }, confidence } };
  }
  if (request.type === 'predicate') {
    return { type: 'object', additionalProperties: false, required: ['value', 'confidence'], properties: { value: { type: 'boolean' }, confidence } };
  }
  return { type: 'object', additionalProperties: false, required: ['score', 'confidence'],
    properties: { score: { type: 'number', minimum: 0, maximum: 1 }, confidence } };
}

function parse(result: { text: string; structured?: unknown }): Record<string, unknown> | undefined {
  if (result.structured && typeof result.structured === 'object') return result.structured as Record<string, unknown>;
  const match = /\{[\s\S]*\}/.exec(result.text);
  if (!match) return undefined;
  try { return JSON.parse(match[0]) as Record<string, unknown>; } catch { return undefined; }
}

/** An explain answer's raw reason and second (the hub checks and trims them). */
function explainOf(answer: Record<string, unknown>, back: (choice: string) => string): Pick<DecisionResult, 'reason' | 'second'> {
  const second = answer.second && typeof answer.second === 'object' ? answer.second as Record<string, unknown> : undefined;
  const choice = typeof second?.choice === 'string' ? second.choice.trim() : '';
  return {
    ...(typeof answer.reason === 'string' && answer.reason.trim() ? { reason: answer.reason } : {}),
    ...(choice ? { second: { choice: back(choice), ...(typeof second?.reason === 'string' && second.reason.trim() ? { reason: second.reason } : {}) } } : {}),
  };
}

export class LlmDecisionBackend implements DecisionBackend {
  readonly id: string;
  /** The default way runs on the routing engine runner, which picks a model per call (and leaves `avoid` models out). */
  readonly routes: boolean;
  private run: StructuredRunner;
  private enabled: (request?: DecisionRequest) => boolean;
  private now: () => number;

  constructor(run: StructuredRunner, enabled: (request?: DecisionRequest) => boolean = () => true, now: () => number = Date.now, id = 'llm', routes = id === 'llm') {
    this.id = id;
    this.routes = routes;
    this.run = run;
    this.enabled = enabled;
    this.now = now;
  }

  available(request?: DecisionRequest): boolean {
    return this.enabled(request);
  }

  async decide(request: DecisionRequest, signal: AbortSignal, onModel?: (modelId: string) => void): Promise<DecisionResult> {
    const lines = [`Question: ${request.question}`];
    const letters = request.type === 'choice' ? optionKeys(request.options ?? []) : undefined;
    const back = (choice: string) => letters?.back(choice) ?? choice;
    const schema = schemaFor(letters ? { ...request, options: letters.keys } : request);
    if (request.options?.length) lines.push('Options:', ...(letters?.lines ?? request.options).map(option => `- ${option}`));
    if (letters) lines.push(LETTERS);
    if (request.context) lines.push('', 'Context:', request.context);
    if (request.type === 'score') lines.push('', '"score" is between 0 and 1.');
    const started = this.now();
    const budget = request.timeoutMs !== undefined && Number.isFinite(request.timeoutMs) && request.timeoutMs > 0 ? request.timeoutMs : undefined;
    const deadline = () => (budget === undefined ? {} : { deadlineMs: Math.max(0, budget - (this.now() - started)) });
    const ask = (effort?: 'medium') => this.run({ purpose: 'decision', system: systemFor(request), prompt: lines.join('\n'), schema, signal, ...(onModel ? { onModel } : {}), ...(request.files?.length ? { files: request.files } : {}), ...(request.avoid?.length && this.routes ? { exclude: request.avoid } : {}), ...(effort ? { effort } : {}), ...deadline() });
    const sureness = (value: Record<string, unknown> | undefined) => (typeof value?.confidence === 'number' ? value.confidence : value ? 0.5 : 0);
    let result = await ask();
    let answer = parse(result);
    const raisable = result.effort !== undefined && LOW.has(result.effort) && clampEffort('medium', result.efforts ?? []) !== result.effort;
    if (sureness(answer) < ESCALATE_BELOW && raisable && !signal.aborted) {
      const again = await ask('medium').catch(() => undefined);
      const better = again && parse(again);
      if (again && better && sureness(better) >= sureness(answer)) { result = again; answer = better; }
    }
    const confidence = typeof answer?.confidence === 'number' ? answer.confidence : 0.5;
    const by = `${this.id}:${result.by}`;
    if (!answer) return { confidence: 0, by };
    if (request.type === 'choice') return { choice: typeof answer.choice === 'string' ? back(answer.choice) : undefined, confidence, by, ...(request.explain ? explainOf(answer, back) : {}) };
    if (request.type === 'predicate') return typeof answer.value === 'boolean' ? { value: answer.value, confidence, by } : { confidence: 0, by };
    return typeof answer.score === 'number' ? { score: answer.score, confidence, by } : { confidence: 0, by };
  }
}
