// The chat list changes once for what comes together from another device. A PC that is new or was away for long gets
// thousands of lines, and each told the windows of its chat: every line moved the list, and a dot for new messages showed
// until the read mark behind it was here (25.12.2026: 12,500 changes in 48 s). While somebody holds the list, the chats that
// change are only kept; the last one to let go tells them, each as it is then. The windows hear all of them in one event
// (chats.loaded) and then one by one, as an app from before that event and the listeners in the runtime know it. Who takes in
// many says so before the first line comes (chats.loading), so the windows keep their rows as they are meanwhile. A list held
// for long changes every now and then, so a catch-up that never ends keeps nothing back for good.
// What this PC changes itself does not come by here: a line written while the list is held is in it at once. Only a read mark
// waits when its chat is kept (heldBack): it would show the lines that came with it, and the chat would jump as it is opened.
// Nor does a chat wait that came under an id another chat here had until it moved (chatsRenamed): the windows show that other
// one under it, so they hear at once whose id it is now. A change of reference in place counts too (chatReplaced).
// Owns: when the windows hear of a chat that changed by the sync. Never: what a chat's row says (chat/service.ts).

import type { ConversationSummary } from '../../../shared/model/chat.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { errorText, unref } from '../basics.ts';

/** A held list still changes this often. */
export const HELD_MS = 2 * 60_000;

/** `left`: the ids chats here had before they moved, until another chat came under one. */
interface Held { holders: number; chats: Set<string>; left: Set<string>; loaders: number; now?: NodeJS.Timeout }

const LISTS = new WeakMap<object, Held>(); // by the runtime's bus

function heldOf(s: Pick<RuntimeServices, 'bus'>): Held {
  const known = LISTS.get(s.bus);
  if (known) return known;
  const held: Held = { holders: 0, chats: new Set(), left: new Set(), loaders: 0 };
  LISTS.set(s.bus, held);
  return held;
}

/** A chat's row changed by the sync: told now, or by whoever holds the list. */
export function chatChanged(s: RuntimeServices, id: string): void {
  const held = heldOf(s);
  held.chats.add(id);
  if (!held.holders) tell(s, held);
  else if (held.left.has(id)) tell(s, held, [id]);
}

/**
 * The same number has a different reference now. Tell the windows as soon as the change commits: a removal before
 * the held rows go out names the new reference, so a window still showing the old one would rightly ignore it.
 */
export function chatReplaced(s: RuntimeServices, id: string): void {
  tell(s, heldOf(s), [id]);
}

/** Rows here have other ids now (lists.ts followMoves, old → new; chats among them): the chats kept back stay so under theirs. */
export function chatsRenamed(s: RuntimeServices, ids: ReadonlyArray<readonly [from: string, to: string]>): void {
  if (!ids.length) return;
  const held = heldOf(s), now = new Map(ids);
  const here = new Set(s.db.all<{ id: string }>('SELECT id FROM conversations').map((row) => row.id));
  for (const [from, to] of ids) if (here.has(to)) held.left.add(from);
  held.chats = new Set([...held.chats].map((id) => now.get(id) ?? id));
  const taken = [...held.chats].filter((id) => held.left.has(id));
  if (taken.length) tell(s, held, taken);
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

function tell(s: RuntimeServices, held: Held, ids: readonly string[] = [...held.chats]): void {
  const chats: ConversationSummary[] = [], failed: string[] = [];
  let why: unknown;
  for (const id of ids) { // one that cannot be read keeps no other back; all of them: a run that ends after the runtime closed
    held.chats.delete(id);
    held.left.delete(id);
    try { if (s.chats.get(id)) chats.push(s.chats.summary(id)); } catch (error) { failed.push(id); why = error; }
  }
  if (failed.length) s.log.warn('chats changed by the sync not told', { chats: failed.length, first: failed[0], error: errorText(why) });
  if (chats.length > 1) s.bus.emit('chats.loaded', { chats });
  for (const chat of chats) s.bus.emit('conversation.upserted', chat);
}
