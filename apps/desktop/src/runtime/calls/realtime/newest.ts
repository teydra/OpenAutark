// A call opens the newest live model its account lists (shared/model/live-newest.ts), also one our code was never tried with.
// When the provider refuses that one, the next is tried at once, down to the tested model, so a new model costs no call.
// Only an answer about the model goes on to the next: a refused key, no connection or a hang-up would meet every model alike.
// Owns: which names are tried, and how long a refused one is left out. Never: picks the account or the engine.

import { newestLive, type LiveConnection } from '../../../shared/model/live-newest.ts';
import { ModelRefused } from './engine.ts';

/** How long a refused model is left out on its account: a call must not begin with the same failing try each time. */
export const REFUSED_MS = 60 * 60_000;
/** The same for one that opened and never answered: finding that out costs the person seconds of silence, so it happens once a day at most. */
export const MUTE_OUT_MS = 24 * 60 * 60_000;
/** New models tried before the last one: each costs the person a moment of silence. */
const NEW_TRIES = 2;

const plain = (model: string) => model.toLowerCase().replace(/^models\//, '');

/**
 * The names a call may try, the newest first and `tested` last: an older one is no way out when that fails. Without a tested
 * one (an OpenAI-compatible server) the first of all that are `listed`, those with an unknown name behind the others.
 */
export function modelsToTry(listed: readonly string[], connection: LiveConnection, tested?: string): string[] {
  const names = newestLive(listed, connection, tested);
  if (!tested) return [...names, ...listed.filter((model) => !names.includes(model))].slice(0, NEW_TRIES + 1);
  return names.slice(0, names.findIndex((name) => plain(name) === plain(tested)) + 1);
}

/** The models an account's provider refused lately, and those that opened there and stayed mute. */
export class RefusedModels {
  private readonly until = new Map<string, number>();
  private readonly now: () => number;
  constructor(now: () => number) { this.now = now; }
  add(accountId: string, model: string, ms = REFUSED_MS): void { this.until.set(`${accountId}:${model}`, this.now() + ms); }
  has(accountId: string, model: string): boolean { return (this.until.get(`${accountId}:${model}`) ?? 0) > this.now(); }
}

/** Did the provider refuse the model, and not the key or the way there? An engine's own sentence carries the refusal as its cause. */
export const modelRefused = (error: unknown): boolean => error instanceof ModelRefused || (error as { cause?: unknown } | undefined)?.cause instanceof ModelRefused;

/** The first of `models` that opens, with its name. The last one is always tried, and its error is the one that counts. */
export async function newestThatOpens<T extends object>(models: readonly string[], accountId: string, refused: RefusedModels, open: (model: string) => Promise<T>, onRefused: (model: string, error: Error) => void): Promise<T & { model: string }> {
  const last = models[models.length - 1];
  const said: string[] = []; // refused in this open: held against them only once another one opened – else it was the account or an outage
  const opens = async (model: string) => {
    const opened = { ...await open(model), model };
    for (const name of said) refused.add(accountId, name);
    return opened;
  };
  for (const model of models.slice(0, -1).filter((name) => !refused.has(accountId, name)).slice(0, NEW_TRIES)) {
    try { return await opens(model); } catch (error) {
      if (!modelRefused(error)) throw error;
      said.push(model);
      onRefused(model, error as Error);
    }
  }
  return opens(last);
}
