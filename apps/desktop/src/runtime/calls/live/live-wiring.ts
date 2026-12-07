// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.1, package P2): wires the call's live state – the hub, the Bridge into
// the agents' turns, the Digest of their work, the voice Stop – into today's calls (runtime/calls/wiring.ts createCalls
// calls wireLive once the call rows, the realtime sessions, the talker and the rings exist; stopCalls calls stopLive).
// The contract's first version (PR-0) leaves it empty: every call behaves as before until P2 fills it.
// Owns: that wiring and the lookup liveHubOf. Never: the hub's logic (hub.ts) or another package's wiring.

import type { CallLiveHub } from '../../../shared/model/call-live.ts';
import type { CallParts } from '../wiring.ts';

/** Starts the live parts for this runtime (PR-0: nothing yet). */
export function wireLive(_services: object, _calls: CallParts): void {}

/** Shutdown of the live parts (PR-0: nothing yet). */
export function stopLive(_services: object): void {}

/** The runtime's call hub (P3's Gate and tools, P4's voice calls reach it here), or undefined (tests, headless, PR-0). */
export function liveHubOf(_services: object): CallLiveHub | undefined {
  return undefined;
}
