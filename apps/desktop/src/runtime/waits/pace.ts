// How much of what came is kept, and how long until the next look or the next word (service.ts).
// Owns: those numbers and rules. Never: looks, keeps or tells anything itself.

import { isOn } from './on/tasks.ts';
import type { Wait } from './record.ts';

export const REST_MAX_MS = 15 * 60_000;
export const GAP_MS = 30_000;
export const KEPT = 5;
const KEPT_CHARS = 300;
/** A change of what a task watches is one sentence with its excerpts: it stays whole, and each message counts. */
const SENTENCES = { kept: 20, chars: 3_000 };

export const room = (wait: Wait) => (wait.on ? SENTENCES : { kept: KEPT, chars: KEPT_CHARS });

/** Each one is somebody's: they are told together when they come close, but never ever more rarely. */
export const isMessage = (wait: Wait): boolean => isOn(wait, 'mail') || isOn(wait, 'notification') || isOn(wait, 'hook');

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** How long after the n-th failure in a row it is looked at again. */
export const restMs = (every: number, fails: number): number => Math.max(every, Math.min(REST_MAX_MS, every * 2 ** Math.min(fails - 1, 12)));

/** What `work` gives when it does so within `ms` and before `letGo`. */
export async function within<T>(work: Promise<T>, ms: number, letGo?: AbortSignal): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gone: (() => void) | undefined;
  const late = new Promise<undefined>((resolve) => {
    gone = () => resolve(undefined);
    timer = setTimeout(gone, ms);
    letGo?.addEventListener('abort', gone, { once: true });
  });
  try { return letGo?.aborted ? await Promise.race([work, undefined]) : await Promise.race([work, late]); } finally { clearTimeout(timer); if (gone) letGo?.removeEventListener('abort', gone); }
}
