// One state the runtime's latch decides and this window follows (the emergency stop, computer use): a shared signal fed
// by its event and loaded again after every (re)connect – no polling –, plus the calls that change it.
// Owns: that following. Never: decides anything, or reads without the capability (session.can, through `allowed`).

import { signal } from '@preact/signals';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';

export function liveState<T extends { at: number }>(source: {
  allowed: () => boolean;
  read: () => Promise<T>;
  follow: (take: (state: T) => void) => void;
}) {
  /** null until the runtime answered (or when this connection may not see it). */
  const state = signal<T | null>(null);
  let watching = false;

  function take(next: T): void {
    const current = state.peek();
    if (current && next.at < current.at) return; // an older answer after a newer event
    state.value = next;
  }

  /** After a (re)connect the runtime's answer counts as is (a restarted runtime starts its clock anew). */
  function load(): void {
    if (source.allowed()) source.read().then((next) => { state.value = next; }, () => undefined);
  }

  return {
    state,
    /** Starts following once (idempotent: every view that shows the state calls it). */
    watch(): void {
      if (watching) return;
      watching = true;
      source.follow(take);
      rpc.onOpen(load);
      load();
    },
    async send(call: () => Promise<T>, failed: string): Promise<void> {
      try { take(await call()); } catch (error) { toastError(error, failed); }
    },
  };
}
