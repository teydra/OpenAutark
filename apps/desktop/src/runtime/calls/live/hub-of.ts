// The one lookup the gate's parts use for the call hub – the runtime's (live-wiring.ts liveHubOf), or one a test set
// for its services, so their tests run against a hub of their own.
// Owns: that lookup and its test seam. Never: the hub itself (hub.ts).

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
