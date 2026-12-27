// The word that what a plugin keeps (autark.state, wf.state) is another value now: the event 'plugins.kept' with the plugin's
// name and nothing else, so whoever hears it asks for the value with their own rights (plugins.state).
// The first write tells at once. Those that follow within GAP_MS are told together after it, so code that writes in a loop
// sends a window, also one on a phone far away, four short lines a second, and the last write is always told.
// Owns: when it is told. Never: the value, or who hears it (security/page-calls.ts, security/plugin-calls.ts).

import '../../shared/api/methods-plugins.ts';
import type { Bus } from '../bus.ts';

export const STATE_NS = 'plugin-state';
const GAP_MS = 250;

/** The plugins that were told of a moment ago, for each Autark, and whether one wrote again since. */
const recent = new WeakMap<object, Map<string, { again: boolean }>>();

export function tellKept(bus: Pick<Bus, 'emit'>, id: string): void {
  let told = recent.get(bus);
  if (!told) recent.set(bus, (told = new Map()));
  const last = told.get(id);
  if (last) { last.again = true; return; }
  const now = { again: false };
  told.set(id, now);
  setTimeout(() => {
    told.delete(id);
    if (now.again) tellKept(bus, id);
  }, GAP_MS).unref();
  bus.emit('plugins.kept', { id });
}
