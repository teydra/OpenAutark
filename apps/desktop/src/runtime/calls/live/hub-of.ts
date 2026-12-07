// Calls rebuilt (DESIGN 07.12.2026, package P3): the one lookup P3's parts use for the call hub – the runtime's
// (live-wiring.ts liveHubOf, P2), or one a test set for its services. P3's code reads the hub only here, so its tests run
// against a hub of their own whatever shape P2's wiring takes.
// Owns: that lookup and its test seam. Never: the hub itself (P2's hub.ts).

import type { CallLiveHub } from '../../../shared/model/call-live.ts';
import { liveHubOf } from './live-wiring.ts';

const set = new WeakMap<object, CallLiveHub>();

/** The call hub of this runtime, or undefined (headless, before P2). */
export function callHub(services: object): CallLiveHub | undefined {
  return set.get(services) ?? liveHubOf(services);
}

/** Tests: this hub for these services. */
export function useCallHub(services: object, hub: CallLiveHub): void {
  set.set(services, hub);
}
