// phone.open with screen "second": no automatic move to the person's screen, even for later steps.
// Owns: this run's choice. Never: starts or stops a display (second-screen.ts).

import { WorkforceError } from '../../shared/errors.ts';
import type { PhoneStepOptions } from './driver.ts';

/** A missing ADB link means there may be no seat or even a phone name yet. Remember the choice before looking
 *  for either. Dropping a seat (failed start, idle, link lost) must not enable a tap on the person's screen. */
export function secondOnly() {
  const runs = new Map<string, Set<string | undefined>>();

  function request(step?: PhoneStepOptions): void {
    if (!step || (!step.screen && !step.job)) throw new WorkforceError('unavailable', 'This step has no second screen.');
    const job = step.job ?? '';
    const owners = runs.get(job) ?? new Set<string | undefined>();
    owners.add(step.screen);
    runs.set(job, owners);
  }

  function required(step?: PhoneStepOptions): boolean {
    const owners = runs.get(step?.job ?? '');
    // Steps explicitly aimed at the phone itself (such as recorded touches) have a job but no screen.
    return !!owners && (step?.screen ? owners.has(step.screen) : !!step?.job);
  }

  function checkMain(step?: PhoneStepOptions, reason?: string, explicitSecond = false): void {
    if (explicitSecond || required(step)) throw new WorkforceError('conflict', `${reason ? reason + ' ' : ''}Only a second screen was requested. I stay off the person's screen. Try phone.open again with screen "second".`);
  }

  /** Only a successful explicit main open lifts the restriction in this turn. */
  function release(step?: PhoneStepOptions): void {
    const job = step?.job ?? '';
    const owners = runs.get(job);
    owners?.delete(step?.screen);
    if (!owners?.size) runs.delete(job);
  }

  return { request, required, checkMain, release, finish: (job: string) => runs.delete(job) };
}
