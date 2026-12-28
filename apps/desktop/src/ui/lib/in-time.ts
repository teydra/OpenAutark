// A question this window needs answered before it can go on, with an end to the waiting: the runtime on this device may hold
// it for ever. The question itself is not taken back, so whoever asks decides whether an answer that comes later still counts.
// Owns: how long is waited. Never: asks again by itself – what was asked may have been done.

/** How long an answer of this device may take before the window says that none came. */
export const ANSWER_MS = 10_000;

/** The answer, or a failure once `ms` have passed without one. */
export function inTime<T>(asked: Promise<T>, ms: number = ANSWER_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('This device did not answer.')), ms);
    asked.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
