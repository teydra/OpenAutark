// Decision backend contract and the structured-LLM runner shape shared by the decision backend,
// verification and compaction.
// Owns: shapes. Never: backend selection (service.ts) or engine details (engine-runner.ts).

import type { DecisionRequest, DecisionResult } from '../contracts.ts';
import type { Effort } from '../../shared/model/providers.ts';
import type { CacheTokens } from '../engines/types.ts';

export interface DecisionBackend {
  readonly id: string;
  /** Picks its model per call and leaves a request's `avoid` models out (build list 4F2); without it the backend is one fixed way. */
  readonly routes?: boolean;
  /** Can answer now – this request, when one is given. Must be cheap (no network). */
  available(request?: DecisionRequest): boolean;
  /** Raw answer; the service validates options and clamps confidence. */
  decide(request: DecisionRequest, signal: AbortSignal, onModel?: (modelId: string) => void): Promise<DecisionResult>;
}

/**
 * One cheap, clean-context LLM call with optional JSON schema (structured output).
 * Implemented over EngineRegistry + Router by `engine-runner.ts`; injected everywhere so tests
 * and headless setups can replace it.
 */
export type StructuredRunner = (input: {
  purpose: string; // 'decision' | 'verify' | …
  system: string;
  prompt: string;
  schema?: Record<string, unknown>;
  /** Stored files the call may look at (ids); a model without eyes gets the documents' text and the pictures' names (media/question-files.ts). */
  files?: readonly string[];
  signal?: AbortSignal;
  /** SG: a higher effort than the helper default (e.g. 'medium' after an unsure low-effort answer). */
  effort?: Effort;
  /** The caller's time budget: the call ends when it passes. */
  deadlineMs?: number;
  /** B-078 D14: sampling temperature (0–2) – low for picking and searching, higher for writing; honoured only where the engine takes one, the rest ignore it. */
  temperature?: number;
  /** false: never on an account billed per use, whatever routing.allowPaidFallback says (a job that runs by itself). */
  allowPaid?: false;
  /** Models (ids) not to route to this time: they just failed this question (build list 4F2). */
  exclude?: readonly string[];
  /** Told the model each attempt is routed to, so a call that runs out of time still names who was asked (4F2). */
  onModel?: (modelId: string) => void;
}) => Promise<{ text: string; structured?: unknown; by: string; effort?: Effort; efforts?: readonly Effort[]; usage?: { inputTokens: number; outputTokens: number } & CacheTokens }>; // usage: what the call used, when the engine says (inputTokens all input, the cached part beside it); SG: effort = what the call ran at, efforts = what its model supports (empty: unknown)

/** Token used by choice requests for "none of the options fits" (always offered). */
export const NONE_OPTION = 'none';

/** Max options one decide tool call may offer. */
export const MAX_OPTIONS = 255;
