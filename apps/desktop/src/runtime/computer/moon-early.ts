// The first look of the person's next job on this PC, taken while their last words are still being read: the job that starts has the
// window in front of it at once and does not wait for that look (30.12.2026).
// Owns: that one glance per runtime and how long it is kept. Never: presses anything, looks while a job of theirs runs, or decides
// whether the glance still holds (moon-side.ts).

import { HUMAN_ID } from '../../shared/ids.ts';
import { moonLiveOf } from '../browser/moon-live.ts';
import type { RuntimeServices } from '../contracts.ts';
import { callerOf, type ComputerCaller } from './lease.ts';
import { computerFor } from './moon-place.ts';
import { MoonPcSide, type PcGlance, type PcHands } from './moon-side.ts';

const LOOK_MS = 3000;
const KEEP_MS = 5000; // what stood on their screen is not kept for a job that never came
const waiting = new WeakMap<RuntimeServices, Promise<PcGlance | undefined>>();

/** Who works for the person: the glance and their job are the same one. */
export const personCaller = (): ComputerCaller => callerOf({ agent: { id: HUMAN_ID, name: 'Moonwalk' } });

/** They paused, so their words may be complete: a look at the window in front. A newer one replaces it. */
export function glanceAhead(s: RuntimeServices, given?: PcHands): void {
  const own = given ? undefined : computerFor(s);
  const computer = given ?? (own?.canControl() ? own : undefined);
  if (!computer || moonLiveOf(s).mine()) return;
  const side = new MoonPcSide({ computer, caller: personCaller(), signal: AbortSignal.timeout(LOOK_MS), launch: () => Promise.resolve(false) });
  const glance = side.glance().catch(() => undefined); // the job looks for itself then
  waiting.set(s, glance);
  setTimeout(() => { if (waiting.get(s) === glance) waiting.delete(s); }, KEEP_MS).unref();
}

/** The glance for the job that starts now. */
export async function takeGlance(s: RuntimeServices): Promise<PcGlance | undefined> {
  const glance = waiting.get(s);
  waiting.delete(s);
  return glance;
}