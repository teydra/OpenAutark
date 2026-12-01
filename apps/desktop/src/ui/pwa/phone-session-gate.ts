// Owns: the phone connection's account gate and identity invalidation epoch.
import { signal } from '@preact/signals';

export const checkedPhoneSession = signal(false);
let contentEpoch = 0;
const invalidationListeners = new Set<() => void>();
export function onPhoneContentInvalidated(fn: () => void): void { invalidationListeners.add(fn); }

/** Distinguishes a mere network outage from an account whose local content has been erased. */
export function phoneContentEpoch(): number { return contentEpoch; }
export function invalidatePhoneContent(): void {
  checkedPhoneSession.value = false;
  contentEpoch++;
  for (const fn of invalidationListeners) fn();
}
