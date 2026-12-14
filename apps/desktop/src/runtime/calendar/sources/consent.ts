// Owns: carrying one scheduled read or direct meeting's decision through provider awaits.
// Never: grants consent. Legacy sync, independent mirror saves and agent calls have no range decision.

import { AsyncLocalStorage } from 'node:async_hooks';
import { WorkforceError } from '../../../shared/errors.ts';
import type { FetchFn } from './http.ts';

export type Current = () => boolean;

export function requireCurrent(current?: Current): void {
  if (current && !current()) throw new WorkforceError('unavailable', 'Calendar range sync is off on this PC.');
}

// Shared clients can be handling independent operations at the same time. Scope the check
// to the provider call, including pagination, token renewal, retries and follow-up requests.
const active = new AsyncLocalStorage<Current | undefined>();

export function providerCall<T>(current: Current | undefined, run: () => Promise<T>): Promise<T> {
  requireCurrent(current);
  return active.run(current, run);
}

export function checkProvider(): void { requireCurrent(active.getStore()); }

/** Pin the initiating decision alongside the original grant check. Independent saves have no range decision. */
export function providerWriteGuard(checkAccount?: () => void): (() => void) | undefined {
  const current = active.getStore();
  if (!current) return checkAccount;
  return () => { requireCurrent(current); checkAccount?.(); };
}

/** Share one lookup or renewal per source. If its caller lost consent, only a still-authorized
 * waiter may start its own operation, under the waiter's original provider context. */
export class SharedProviderCalls<T> {
  private readonly pending = new Map<string, { current: Current | undefined; promise: Promise<T> }>();

  async run(id: string, start: () => Promise<T>): Promise<T> {
    const current = active.getStore();
    requireCurrent(current);
    const running = this.pending.get(id);
    if (running) {
      try { return await running.promise; } catch (error) {
        if (!running.current || running.current === current || running.current()) throw error;
        return this.run(id, start);
      }
    }
    const promise = start();
    this.pending.set(id, { current, promise });
    try { return await promise; } finally { this.pending.delete(id); }
  }
}

export function checkedFetch(fetch: FetchFn): FetchFn {
  return (url, init) => {
    checkProvider();
    return fetch(url, init);
  };
}
