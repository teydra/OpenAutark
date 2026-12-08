// How many of its parts an agent runs at once, here and now (owner 07.12.2026: "Machen wir mal 100, dem Maximum"): the
// setting ai.partsAtOnce (Settings › AI; shared/model/splits.ts PARTS_AT_ONCE), read fresh at each use, so a changed value
// holds from the next start of a part on. Only how many may start: the memory guard (agents/dispatch-memory.ts) still holds
// each part's engine until this PC has the memory for it.
// Owns: reading that number. Never: starts, holds or counts a part (splits/runner.ts, agents/dispatch-lanes.ts do).

import type { RuntimeServices } from '../contracts.ts';
import { aiOf } from '../../shared/model/system.ts';
import { PARTS_AT_ONCE } from '../../shared/model/splits.ts';

/** The parts an agent runs at once: the setting, else its default (no services, or settings that cannot be read). */
export function partsAtOnce(services: Pick<RuntimeServices, 'settings'> | undefined): number {
  try { return aiOf(services?.settings.get()).partsAtOnce; } catch { return PARTS_AT_ONCE.default; }
}
