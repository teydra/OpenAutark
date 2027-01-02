// Owns: what a phone condition means and how one look at the phone judges it.
// Never: keeps time or polls (waits/engine.ts), acts on the phone or returns a screen snapshot.
import { WorkforceError } from '../../shared/errors.ts';
import { waitUntil, type Probe, type WaitClock } from '../waits/engine.ts';
import { createHash } from 'node:crypto';
import type { PhoneDriver, PhoneState, PhoneStepOptions } from './driver.ts';

export const WAIT_CONDITIONS = ['unlocked', 'app', 'text', 'gone'] as const;
export type PhoneWait = { for: typeof WAIT_CONDITIONS[number]; value?: string; timeoutS?: number };
/** `wrote`: ended early because the person wrote from the phone bubble – their line reaches the agent with this result. */
export type WaitResult = { met: boolean; afterMs: number; state?: PhoneState; wrote?: true };
type Reader = Pick<PhoneDriver, 'state' | 'uiTree'>;

export function validatePhoneWait(wait: PhoneWait): void {
  if (!WAIT_CONDITIONS.includes(wait.for)) throw new WorkforceError('bad_request', 'Choose unlocked, app, text or gone.');
  if (wait.for !== 'unlocked' && !wait.value?.trim()) throw new WorkforceError('bad_request', 'Give a value for app, text or gone.');
}

/** Case-insensitive, NFC, whitespace folded like the screen renderer – so what the person reads is what matches. */
const fold = (value: string): string => value.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

/** Android's own prompt over an app: a fingerprint, the phone's pattern, PIN or password (task 2.1.74). */
export const PROMPT_LINE = "Android is showing its unlock prompt. A stored recording of the person's pattern enters it (phone.act type, its handle as value); without one the person confirms or dismisses it on the phone.";

export function lockLine(state: PhoneState): string | undefined {
  if (state.locked) return 'The phone is locked. The person unlocks it on the phone.';
  if (!state.interactive) return 'The phone screen is off. The person turns it on.';
  if (state.biometric) return PROMPT_LINE;
}

/** The condition as the wait engine reads it; `saw` gets each state read. A locked or dark phone meets nothing.
 *  A phone.wait (`step.waiting`): a line the person typed in the phone bubble ends the wait (steering holds their line until it returns). */
export function phoneProbe(driver: Reader, serial: string | undefined, wait: PhoneWait, step: PhoneStepOptions = {}, saw: (state: PhoneState) => void = () => {}): Probe {
  const needle = fold(wait.value ?? '');
  return {
    everyMs: wait.for === 'text' || wait.for === 'gone' ? 1000 : 700,
    async check(signal) {
      const sample = await driver.state(serial, { ...step, signal }, wait.for === 'unlocked');
      signal.throwIfAborted();
      saw(sample);
      serial = sample.serial; // never switch phones mid-wait
      if (step.waiting && sample.wrote) return '';
      if (lockLine(sample)) return undefined;
      if (wait.for === 'unlocked') return '';
      if (wait.for === 'app') return sample.front?.pkg.toLowerCase() === needle || fold(sample.front?.title ?? '') === needle ? '' : undefined;
      if (!sample.front) return undefined;
      const tree = await driver.uiTree(serial, { ...step, signal, passive: true });
      // A failed, empty, changed or truncated read is not proof that something disappeared.
      // Any window's root counts, not only the topmost: a video's small window can lie above the app in front (second screen).
      const front = sample.front.pkg;
      if (!tree.nodes.some((node) => node.parent < 0 && node.pkg === front)) return undefined;
      const found = tree.nodes.some((node) => !node.password && [node.text, node.desc].some((value) => value !== undefined && fold(value).includes(needle)));
      return (wait.for === 'text' ? found : !found && !tree.truncated) ? '' : undefined;
    },
  };
}

export async function waitForPhone(driver: Reader, serial: string | undefined, wait: PhoneWait, step: PhoneStepOptions = {}, clock?: WaitClock): Promise<WaitResult> {
  validatePhoneWait(wait);
  let last: PhoneState | undefined;
  const probe = phoneProbe(driver, serial, wait, { ...step, waiting: true }, (state) => { last = state; });
  const { met, afterMs } = await waitUntil(probe, { timeoutMs: 1000 * (wait.timeoutS ?? 60), signal: step.signal, clock });
  if (met && last?.wrote) return { met: false, afterMs, state: last, wrote: true };
  return { met, afterMs, state: last };
}

/** One sign for how a phone's screen stands, never what it shows: of the elements and their words; where the app in front names
 *  none (a game), of its picture. A locked or dark phone has none: `closed` says so. */
export async function phoneSign(driver: Reader & Pick<PhoneDriver, 'screenshot'>, serial: string | undefined, step: PhoneStepOptions = {}): Promise<{ serial: string; sign?: string; closed?: string }> {
  const sample = await driver.state(serial, step);
  const closed = lockLine(sample);
  if (closed) return { serial: sample.serial, closed };
  const tree = await driver.uiTree(sample.serial, { ...step, passive: true });
  const named = tree.nodes.some((node) => node.pkg === sample.front?.pkg && (node.text || node.desc));
  const shown = named ? tree.text : (await driver.screenshot(sample.serial, { ...step, passive: true })).data;
  return { serial: sample.serial, sign: createHash('sha256').update(shown).digest('hex').slice(0, 16) };
}
