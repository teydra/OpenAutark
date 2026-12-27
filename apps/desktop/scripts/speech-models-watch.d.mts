// Types of scripts/speech-models-watch.mjs (the daily watch for speech model pins).

import type { LocalSpeechModel } from '../src/shared/model/local-speech-models.ts';

interface Options {
  models?: readonly LocalSpeechModel[];
  fetcher?: typeof fetch;
  log?: (line: string) => void;
  pause?: (ms: number) => Promise<unknown>;
}

export function pinnedModels(): LocalSpeechModel[];
export function compare(options?: Options): Promise<{ wrong: string[]; unread: string[] }>;
export function watch(options?: Options & { lenient?: boolean }): Promise<0 | 1>;
