// Which models the UI offers for chat work, mirroring runtime routing/score.ts: specialists (a media
// function, or a chat prior at or below NEVER) are never offered as chat models.
// Owns: chat model eligibility, the list a person chooses from (modelChoices) and its labels. Never: calls the runtime or decides a route.

import { compareVersions, familyOf, modelKey } from '../../shared/model/family.ts';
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

/**
 * What a person chooses from: each model once however many connections list it (the router runs a choice on the best of them,
 * routing/router.ts, by the same modelKey – so a dated id stays a choice of its own), the newest version of each family in
 * `current`, the others in `older` – both in the order given. Of several
 * copies the chosen one stands for the model (`pin`), else one that is not `behind` (billed per use), else the maker's own
 * before a gateway's (its id has a "/").
 */
export function modelChoices(list: readonly ModelInfo[], pin?: string, behind: (id: string) => boolean = () => false): { current: ModelInfo[]; older: ModelInfo[] } {
  const weight = (model: ModelInfo) => (model.id === pin ? 0 : 1 + 2 * Number(behind(model.id)) + Number(model.model.includes('/')));
  const shown = new Map<string, ModelInfo>();
  const newest = new Map<string, number[]>();
  for (const model of list) {
    const { family, version } = familyOf(model.model);
    const key = modelKey(model);
    const copy = shown.get(key);
    if (!copy || weight(model) < weight(copy)) shown.set(key, model);
    const top = newest.get(family);
    if (!top || compareVersions(version, top) > 0) newest.set(family, version);
  }
  const isNewest = (model: ModelInfo) => { const { family, version } = familyOf(model.model); return compareVersions(version, newest.get(family)!) === 0; };
  const once = [...shown.values()];
  return { current: once.filter(isNewest), older: once.filter((model) => !isNewest(model)) };
}

const dateOf = (model: ModelInfo) => /(?<!\d)(20\d{2})-?(\d{2})-?(\d{2})(?!\d)/.exec(model.model)?.slice(1).join('-');

/** A choice's name; where another one in `shown` has the same name, with its date ("Claude Opus 5.5 · 2026-10-01"), or its id where two have none. */
export function choiceLabel(model: ModelInfo, shown: readonly ModelInfo[]): string {
  const twins = shown.filter((other) => other.id !== model.id && other.name === model.name);
  const note = twins.length ? dateOf(model) ?? (twins.some((other) => !dateOf(other)) ? model.model : undefined) : undefined;
  return note ? `${model.name} · ${note}` : model.name;
}

const VENDOR = /^(?:Claude|Anthropic|OpenAI|Google)\s+(?=\S)/i;

/** A model's short name: its display name without the vendor word ("Claude Opus 5.5" → "Opus 5.5"). */
export function shortModelName(name: string): string {
  return name.trim().replace(VENDOR, '');
}
