// Owns: composition of the meeting connector. Never: browser or audio logic.
import type { RuntimeServices } from '../contracts.ts';
import type { CallParts } from '../calls/wiring.ts';

/** Composition seam; registers nothing until the feature is wired. */
export function wireMeetings(_services: RuntimeServices, _calls: CallParts): void {}
