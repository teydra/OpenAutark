// Compaction policy (CTX7, B-080; KI-Runde 17.11.2026; owner 29.11.2026): how big an agent's context may get, in the engine's own
// token count (SessionBinding.contextTokens – every estimate beside it counts in shared/model/context-ledger.ts CHARS_PER_TOKEN,
// measured against that count).
// - The fold is the agent's own (owner 29.11.2026): it takes items out of its context with context.fold when it sees fit, nudged
//   by the "## My context" note from NUDGE_TOKENS on (context/ledger/fold.ts); no automatic fold turn and no trim of a warm session.
// - The fit (owner 08.11.2026: "keine Verdichtung bei 150k oder 128k … das muss komplett dynamisch sein"): the backstop at the
//   model's window. A session whose context no longer fits (pastFit: above FIT_SHARE of the window) is rebuilt with the oldest
//   tool work hidden – restorable like any mark – and only when even that does not bring it in, it is renewed
//   (session-choice.ts renewSession: dropped binding; the next turn gets the agent's record as text).
// Runde "Halb" 21.11.2026 (live 19.–20.11.: single runs re-read 500–900k tokens per model call, 12 runs above 500k cost 12.6 % of
// everything): inside a run the engines compact near RUN_CEILING themselves (Claude Code `--autocompact`, Codex
// `model_auto_compact_token_limit`).
// Owns: the fit of the window, when a provider's cache counts as cold, the run ceiling.
/**
 * The share of the model's window a session's context may fill between turns (ARCHITECTURE §13). The rest is room for the
 * next turn's own work. Agent turns compact near RUN_CEILING themselves; a session that still lies past the fit (a helper's
 * engine default, a window smaller than the ceiling) gets the oldest tool work hidden here, which leaves the person's words and
 * the recent work in place.
 */
export const FIT_SHARE = 0.8;
/** The window assumed for a model whose window is unknown: the smallest of today's frontier models. */
export const DEFAULT_WINDOW = 200_000;

/** The most context tokens a session carries between turns: FIT_SHARE of the model's window (DEFAULT_WINDOW when unknown). */
export function fitLimit(contextWindow: number | undefined): number {
  return Math.floor(FIT_SHARE * (contextWindow && contextWindow > 0 ? contextWindow : DEFAULT_WINDOW));
}

/**
 * How far an engine's own count of a session may lie above the ledger's estimate of the same session and still be the unit's
 * doing (measured 15.–17.11.2026 per model, at two characters per token: Fable 0.82, Sonnet and Haiku 0.95, Opus 1.04 times
 * the estimate). A rebuild past the fit shrinks its room by that ratio up to this bound (agents/rebuild.ts); what lies beyond
 * it is content the session holds and a rebuild does not replay.
 */
export const UNIT_DRIFT = 1.25;

/** The context no longer fits the model's window with room for the next turn. */
export function pastFit(contextTokens: number | undefined, contextWindow: number | undefined): boolean {
  return (contextTokens ?? 0) > fitLimit(contextWindow);
}

/**
 * A provider's prompt cache lives about an hour: a session resting longer meets a cold cache on its next call, so starting it
 * anew costs nothing extra then. Measured 15.–17.11.2026 (15,439 Claude calls up to 60 min after the call before read their
 * context from the cache, the 4 calls after more than 65 min none; Codex: 31 of 33 runs after a 5–60 min pause started warm).
 */
export const CACHE_COLD_MS = 60 * 60_000;

/**
 * The context an agent turn's engine compacts at inside a run, in that engine's own tokens: a safety net, not a working limit.
 * The owner's word of 08.11.2026 stands – no size decides what an agent keeps while it works ("keine Verdichtung bei 150k oder
 * 128k") – so the net hangs above what normal work reaches (live 19.–20.11.2026: p90 of a model call ≈ 200k) and only catches
 * the runs that grew to 500–900k per call (runs above 300k per call were 18 % of all cost).
 */
export const RUN_CEILING = 250_000;
/**
 * Claude Code's `--autocompact` value for an agent turn: the flag sets the compact *window*, and Claude Code compacts about 33k
 * below it, so the value lies that margin above RUN_CEILING (probe 21.11.2026, Claude Code 2.1.329, Haiku: 100,000 compacted at
 * 68–69k, 183,000 at 149–150k; .local/halb-20261121/build/CTX.md).
 */
export const CLAUDE_AUTOCOMPACT = RUN_CEILING + 33_000;

/** The tool steps the lean view keeps whole even inside open work: the newest ones are what the next steps build on. */
export const KEEP_STEPS = 6;
