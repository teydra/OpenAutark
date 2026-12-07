// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.6–5.7, package P3): wires the Gate (Luna decides which agents come
// into a call) and the RingPolicy into today's calls (runtime/calls/wiring.ts createCalls calls wireGate after wireLive;
// stopCalls calls stopGate). The contract's first version (PR-0) leaves it empty: calls behave as before until P3 fills it.
// Owns: that wiring. Never: the Gate's or the ring policy's logic, another package's wiring.

import type { CallParts } from '../wiring.ts';

/** Starts the Gate and the ring policy for this runtime (PR-0: nothing yet). */
export function wireGate(_services: object, _calls: CallParts): void {}

/** Shutdown of the Gate (PR-0: nothing yet). */
export function stopGate(_services: object): void {}
