// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.9, package P4): wires the Audio Port – other apps on this PC send and
// hear a call's audio over ws://127.0.0.1 (PCM16 24 kHz, shared/model/call-live.ts AudioPort frames) – into today's calls
// (runtime/calls/wiring.ts createCalls calls wireAudioPort last; stopCalls calls stopAudioPort). The contract's first
// version (PR-0) leaves it empty: no port opens until P4 fills it.
// Owns: that wiring. Never: the port's protocol (server.ts), another package's wiring.

import type { CallParts } from '../wiring.ts';

/** Opens the Audio Port when settings.calls.audioPort is on (PR-0: nothing yet). */
export function wireAudioPort(_services: object, _calls: CallParts): void {}

/** Closes the Audio Port (PR-0: nothing yet). */
export function stopAudioPort(_services: object): void {}
