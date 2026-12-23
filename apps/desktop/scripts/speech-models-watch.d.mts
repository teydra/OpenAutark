// Types of scripts/speech-models-watch.mjs (the daily watch for a speech model file replaced at its source).

import type { LocalSpeechModel } from '../src/shared/model/local-speech-models.ts';

interface Options {
  models?: readonly LocalSpeechModel[];
  token?: string;
  api?: string;
  fetcher?: typeof fetch;
  log?: (line: string) => void;
  pause?: (ms: number) => Promise<unknown>;
}

export function pinnedModels(): LocalSpeechModel[];
export function compare(options?: Options): Promise<{ wrong: string[]; unread: string[] }>;
export function watch(options?: Options & { lenient?: boolean }): Promise<0 | 1>;
