// The one-line helpers the files of runtime/devices share. A leaf: it imports nothing of the area, so no import cycle.
// Owns: these helpers. Never: state, or anything that knows a device.

import { stat } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';

/** A stored file's name: its sha256. */
export const SHA256 = /^[a-f0-9]{64}$/;

export const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/** A JSON object (what came over a link is checked with it). */
export const plain = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** A path as this system compares it: Windows and macOS ignore the case. */
export const fold = (text: string) => (process.platform === 'win32' || process.platform === 'darwin' ? text.toLowerCase() : text);

export const exists = async (target: string): Promise<boolean> => Boolean(await stat(target).catch(() => undefined));

/** For long work in the app's own thread: awaited at every step, it lets everything else have its turn after 20 ms. */
export function givingWay(ms = 20): () => Promise<void> {
  let gave = performance.now();
  return async () => {
    if (performance.now() - gave < ms) return;
    await setImmediate();
    gave = performance.now();
  };
}

/** A timer that never keeps the process alive. */
export function unref<T>(timer: T): T {
  (timer as { unref?: () => void }).unref?.();
  return timer;
}
