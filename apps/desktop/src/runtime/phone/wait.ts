// Owns: matching a phone condition and polling on the PC with one deadline and cancellation.
// Never: acts on the phone or returns a screen snapshot.
import { setTimeout as sleep } from 'node:timers/promises';
import { WorkforceError } from '../../shared/errors.ts';
import type { PhoneDriver, PhoneState, PhoneStepOptions } from './driver.ts';

export const WAIT_CONDITIONS = ['unlocked', 'app', 'text', 'gone'] as const;
export type PhoneWait = { for: typeof WAIT_CONDITIONS[number]; value?: string; timeoutS?: number };
/** `wrote`: ended early because the person wrote from the phone bubble – their line reaches the agent with this result. */
export type WaitResult = { met: boolean; afterMs: number; state?: PhoneState; wrote?: true };

export function validatePhoneWait(wait: PhoneWait): void {
  if (!WAIT_CONDITIONS.includes(wait.for)) throw new WorkforceError('bad_request', 'Choose unlocked, app, text or gone.');
  if (wait.for !== 'unlocked' && !wait.value?.trim()) throw new WorkforceError('bad_request', 'Give a value for app, text or gone.');
}

export function lockLine(state: PhoneState): string | undefined {
  if (state.locked) return 'The phone is locked. The person unlocks it on the phone.';
  if (!state.interactive) return 'The phone screen is off. The person turns it on.';
  if (state.biometric) return 'Android is showing an authentication prompt. The person confirms or dismisses it on the phone.';
}

const clock = {
  now: () => performance.now(),
  sleep: async (ms: number, signal?: AbortSignal): Promise<void> => { await sleep(ms, undefined, { signal }); },
  deadline: (ms: number) => AbortSignal.timeout(ms),
};

async function readWithin<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let onAbort!: () => void;
  const stopped = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try { return await Promise.race([read(), stopped]); }
  finally { signal.removeEventListener('abort', onAbort); }
}

export async function waitForPhone(driver: Pick<PhoneDriver, 'state' | 'uiTree'>, serial: string | undefined,
  wait: PhoneWait, step: PhoneStepOptions = {}, time = clock): Promise<WaitResult> {
  validatePhoneWait(wait);
  const started = time.now();
  const limit = 1000 * (wait.timeoutS ?? 60);
  const deadline = time.deadline(limit);
  const signal = step.signal ? AbortSignal.any([step.signal, deadline]) : deadline;
  const needle = wait.value?.trim().toLowerCase() ?? '';
  const readsText = wait.for === 'text' || wait.for === 'gone';
  let last: PhoneState | undefined;
  const result = (met: boolean): WaitResult => ({ met, afterMs: Math.round(time.now() - started), state: last });

  try {
    while (time.now() - started < limit) {
      signal.throwIfAborted();
      try {
        const sample = await readWithin(signal, () => driver.state(serial, { ...step, signal }, wait.for === 'unlocked'));
        last = sample;
        serial = sample.serial; // never switch phones mid-wait
        if (sample.wrote) return { ...result(false), wrote: true }; // steering holds their line until this call returns
        let hit = false;
        if (!lockLine(sample)) {
          if (wait.for === 'unlocked') hit = true;
          else if (wait.for === 'app') hit = sample.front?.pkg.toLowerCase() === needle || sample.front?.title?.toLowerCase() === needle;
          else if (sample.front) {
            const tree = await readWithin(signal, () => driver.uiTree(serial, { ...step, signal, passive: true }));
            const root = tree.nodes[0];
            // A failed, empty, changed or truncated read is not proof that something disappeared.
            if (root?.pkg === sample.front.pkg) {
              const found = tree.nodes.some((node) => !node.password && [node.text, node.desc].some((value) => value?.toLowerCase().includes(needle)));
              hit = wait.for === 'text' ? found : !found && !tree.truncated;
            }
          }
        }
        signal.throwIfAborted();
        if (hit && time.now() - started < limit) return result(true);
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof WorkforceError && error.code === 'timeout')) throw error;
      }
      const left = started + limit - time.now();
      if (left > 0) await time.sleep(Math.min(left, readsText ? 1000 : 700), signal);
    }
  } catch (error) {
    step.signal?.throwIfAborted();
    if (!deadline.aborted) throw error;
  }
  return result(false);
}
