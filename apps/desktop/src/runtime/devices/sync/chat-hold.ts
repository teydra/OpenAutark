// The chat list changes once for what comes together from another device. A PC that is new or was away for long gets
// thousands of lines, and each told the windows of its chat: every line moved the list, and a dot for new messages showed
// until the read mark behind it was here (25.12.2026: 12,500 changes in 48 s). While somebody holds the list, the chats that
// change are only kept; the last one to let go tells them, each as it is then. The windows hear all of them in one event
// (chats.loaded) and then one by one, as an app from before that event and the listeners in the runtime know it. A list held
// for long says so (chats.loading) and changes every now and then, so a catch-up that never ends keeps nothing back for good.
// What this PC changes itself does not come by here: a line written while the list is held is in it at once.
// Owns: when the windows hear of a chat that changed by the sync. Never: what a chat's row says (chat/service.ts).

import type { RuntimeServices } from '../../contracts.ts';
import { errorText, unref } from '../basics.ts';

/** A held list still changes this often. */
export const HELD_MS = 2 * 60_000;
/** Loading is said once it takes this long. */
export const LOADING_MS = 500;

interface Held { holders: number; chats: Set<string>; loaders: number; loading: boolean; sign?: NodeJS.Timeout; now?: NodeJS.Timeout }

const LISTS = new WeakMap<object, Held>(); // by the runtime's bus

function heldOf(s: RuntimeServices): Held {
  let held = LISTS.get(s.bus);
  if (!held) LISTS.set(s.bus, (held = { holders: 0, chats: new Set(), loaders: 0, loading: false }));
  return held;
}

/** A chat's row changed by the sync: told now, or by whoever holds the list. */
export function chatChanged(s: RuntimeServices, id: string): void {
  const held = heldOf(s);
  held.chats.add(id);
  if (!held.holders) tell(s, held);
}

/** Holds the list until the returned function is called (once counts). `loading`: the windows say so when it takes a while. */
export function holdChats(s: RuntimeServices, loading = false): () => void {
  const held = heldOf(s);
  if (!held.holders++) unref((held.now = setInterval(() => tell(s, held), HELD_MS)));
  if (loading && !held.loaders++) unref((held.sign = setTimeout(() => say(s, held, true), LOADING_MS)));
  let holds = true;
  return () => {
    if (!holds) return;
    holds = false;
    if (!--held.holders) { clearInterval(held.now); tell(s, held); }
    if (loading && !--held.loaders) { clearTimeout(held.sign); say(s, held, false); }
  };
}

function say(s: RuntimeServices, held: Held, loading: boolean): void {
  if (held.loading === loading) return;
  held.loading = loading;
  s.bus.emit('chats.loading', { loading });
}

function tell(s: RuntimeServices, held: Held): void {
  const ids = [...held.chats];
  held.chats.clear();
  try {
    const chats = ids.flatMap((id) => (s.chats.get(id) ? [s.chats.summary(id)] : []));
    if (chats.length > 1) s.bus.emit('chats.loaded', { chats });
    for (const chat of chats) s.bus.emit('conversation.upserted', chat);
  } catch (error) { // a run that ends after the runtime closed
    s.log.warn('chats changed by the sync not told', { chats: ids.length, error: errorText(error) });
  }
}
