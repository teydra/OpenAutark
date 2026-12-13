// Which models the UI offers for chat work, mirroring runtime routing/score.ts: specialists (a media
// function, or a chat prior at or below NEVER) are never offered as chat models.
// Owns: chat model eligibility and short labels. Never: calls the runtime or decides a route.

import type { ModelInfo } from '../../shared/model/providers.ts';

/** Strength at or below this means "never" for a category (runtime routing/score.ts NEVER). */
export const NEVER = -0.95;

/** A general model for conversation: no media function, not a specialist that is never used for chat. */
export function isChatModel(model: ModelInfo): boolean {
  return !model.functions?.length && (model.strengths?.chat ?? 0) > NEVER;
}

/**
 * The models the "too small" card can offer for a task of `required` tokens – the one list the model picker shows and the card's
 * "Add a bigger model" reads. Not the model that was too small; one that names no window stays. `can` (RPC models.runnable) narrows it
 * to what the router could run now; without it the catalog's word stands.
 */
export function biggerModels(all: readonly ModelInfo[], required: number, rejected: string | undefined, can?: { runs: readonly string[]; paid: readonly string[] }): ModelInfo[] {
  return all.filter((model) => {
    const limit = model.caps.contextTokens;
    const runs = !can || can.runs.includes(model.id) || can.paid.includes(model.id);
    return model.available && isChatModel(model) && runs && model.id !== rejected && model.caps.tools !== false && (limit === undefined || limit >= required);
  });
}

const VENDOR = /^(?:Claude|Anthropic|OpenAI|Google)\s+(?=\S)/i;

/** A model's short name: its display name without the vendor word ("Claude Opus 5.5" → "Opus 5.5"). */
export function shortModelName(name: string): string {
  return name.trim().replace(VENDOR, '');
}
