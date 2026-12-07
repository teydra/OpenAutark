// Owns: composition of the call floor. Never: turn-taking decisions.
import type { RuntimeServices } from '../../contracts.ts';
import type { CallParts } from '../wiring.ts';

/** Composition seam; registers nothing until the feature is wired. */
export function wireFloor(_services: RuntimeServices, _calls: CallParts): void {}
