// The chat list changes once for what comes together from another device. A PC that is new or was away for long gets
// thousands of lines, and each told the windows of its chat: every line moved the list, and a dot for new messages showed
// until the read mark behind it was here (25.12.2026: 12,500 changes in 48 s). While somebody holds the list, the chats that
// change are only kept; the last one to let go tells them, each as it is then. The windows hear all of them in one event
// (chats.loaded) and then one by one, as an app from before that event and the listeners in the runtime know it. Who takes in
// many says so before the first line comes (chats.loading), so the windows keep their rows as they are meanwhile. A list held
// for long changes every now and then, so a catch-up that never ends keeps nothing back for good.
// What this PC changes itself does not come by here: a line written while the list is held is in it at once. Only a read mark
// waits when its chat is kept (heldBack): it would show the lines that came with it, and the chat would jump as it is opened.
// Owns: when the windows hear of a chat that changed by the sync. Never: what a chat's row says (chat/service.ts).

import type { ConversationSummary } from '../../../shared/model/chat.ts';
import { stampMover } from '../../../shared/stamp.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { errorText, unref } from '../basics.ts';

/** A held list still changes this often. */
export const HELD_MS = 2 * 60_000;

interface Held { holders: number; chats: Set<string>; loaders: number; now?: NodeJS.Timeout }

const LISTS = new WeakMap<object, Held>(); // by the runtime's bus

function heldOf(s: RuntimeServices): Held {
  const known = LISTS.get(s.bus);
  if (known) return known;
  const held: Held = { holders: 0, chats: new Set(), loaders: 0 };
  LISTS.set(s.bus, held);
  s.bus.on('ids.moved', ({ sources }) => { held.chats = new Set([...held.chats].map(stampMover(sources))); }); // kept chats stay kept under the ids they have now
  return held;
}

/** A chat's row changed by the sync: told now, or by whoever holds the list. */
export function chatChanged(s: RuntimeServices, id: string): void {
  const held = heldOf(s);
  held.chats.add(id);
  if (!held.holders) tell(s, held);
}

/** The windows do not know yet what came into this chat: they hear of it with the others. */
export function heldBack(s: Pick<RuntimeServices, 'bus'>, id: string): boolean {
  const held = LISTS.get(s.bus);
  return !!held?.holders && held.chats.has(id);
}

/** Holds the list until the returned function is called (once counts). `loading`: the windows hear of it at once. */
export function holdChats(s: RuntimeServices, loading = false): () => void {
  const held = heldOf(s);
  if (!held.holders++) unref((held.now = setInterval(() => tell(s, held), HELD_MS)));
  if (loading && !held.loaders++) s.bus.emit('chats.loading', { loading: true });
  let holds = true;
  return () => {
    if (!holds) return;
    holds = false;
    if (!--held.holders) { clearInterval(held.now); tell(s, held); }
    if (loading && !--held.loaders) s.bus.emit('chats.loading', { loading: false });
  };
}

function tell(s: RuntimeServices, held: Held): void {
  const chats: ConversationSummary[] = [], failed: string[] = [];
  let why: unknown;
  for (const id of held.chats) { // one that cannot be read keeps no other back; all of them: a run that ends after the runtime closed
    try { if (s.chats.get(id)) chats.push(s.chats.summary(id)); } catch (error) { failed.push(id); why = error; }
  }
  held.chats.clear();
  if (failed.length) s.log.warn('chats changed by the sync not told', { chats: failed.length, first: failed[0], error: errorText(why) });
  if (chats.length > 1) s.bus.emit('chats.loaded', { chats });
  for (const chat of chats) s.bus.emit('conversation.upserted', chat);
}
