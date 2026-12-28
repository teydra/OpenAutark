// Moonwalk's panel could not read what was said. Is it because nothing on this PC turns speech into text? Then the app's window asks what to use
// (ui/settings/hear-choice.ts) – once for a run of tries: the panel tries again about every second while someone speaks.
// Owns: that look, and when it is asked again. Never: the hearing, or the question itself.

import type { FloatDeps } from './float-bar-types.ts';

const RUN_MS = 30_000;
const asked = new WeakMap<object, number>();

/** After a hearing that failed. */
export async function askToHear(deps: Pick<FloatDeps, 'rpc' | 'open'>, now = Date.now()): Promise<void> {
  if (now - (asked.get(deps) ?? -Infinity) < RUN_MS) { asked.set(deps, now); return; }
  const found = await deps.rpc.call('voice.localModels').catch(() => undefined);
  if (found?.hears !== 'missing') return;
  asked.set(deps, now);
  deps.open({ hear: true });
}
