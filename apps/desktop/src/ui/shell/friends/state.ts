// What the screens know of this person's friends (shared/model/friends.ts), and where the People layer stands. The engine of
// this device keeps the friends and their lines; here is only what was last heard, the lines read so far, what is being
// written and what is on its way. A line keeps its id over every try, so sending it again never writes it twice.
// Owns: the last state, the open view, the chats read, drafts and lines not taken yet. Never: a call past the door
// (my-id/door.ts), data of a company.

import { computed, signal } from '@preact/signals';
import type { FriendChat, FriendLine, Friends } from '../../../shared/model/friends.ts';
import { pushToast } from '../../lib/toasts.ts';
import { askMyId, friendsHere, onFriends, onMyIdChange } from '../my-id/door.ts';
import { callsStill, friendHeard } from './call-here.ts';
import { added } from './words.ts';

export type PeopleView = { at: 'list' | 'add' | 'digits' | 'asking' | 'code' | 'added' } | { at: 'chat'; id: string };

export const friends = signal<Friends | null>(null);
/** Null: the layer is closed. */
export const view = signal<PeopleView | null>(null);
/** The last question for the friends failed and nothing stands here yet. */
export const unheard = signal(false);
/** The request the person has seen (its `until`): its card does not come up a second time. */
export const seen = signal(0);

export const personOf = (id: string) => friends.value?.friends.find((friend) => friend.id === id);
/** Something waits in People: a request or lines not read. */
export const news = computed(() => !!friends.value && (!!friends.value.asking || friends.value.friends.some((friend) => friend.unread)));

let puts = 0;
/** Every answer and event that carries the whole state ends here. */
export function put(next: Friends): Friends {
  const before = friends.peek();
  puts++;
  friends.value = next;
  unheard.value = false;
  callsStill((id) => next.friends.some((friend) => friend.id === id));
  const at = view.peek();
  if (at?.at === 'chat' && !next.friends.some((friend) => friend.id === at.id)) view.value = { at: 'list' };
  if (next.added && next.added.id !== before?.added?.id) {
    if (at && at.at !== 'chat') view.value = { at: 'added' }; else { pushToast({ title: added(next.added.name) }); void clearDone(); }
  }
  return next;
}

/** Asks for the friends. An answer older than something heard meanwhile is thrown away. */
export async function loadFriends(): Promise<void> {
  if (!friendsHere()) return;
  const at = puts;
  try {
    const next = await askMyId('myId.friends');
    if (at === puts) put(next);
  } catch { if (!friends.peek()) unheard.value = true; }
}

/** Takes away what is done with: "was added", or why a question came to nothing. */
export async function clearDone(): Promise<void> {
  const state = friends.peek();
  if (!state?.added && !state?.adding?.stop) return;
  try { put(await askMyId('myId.friendStop')); } catch { /* it stands until the next opening */ }
}

/** Opens People, or goes to one of its views. */
export function show(next: PeopleView = { at: 'list' }): void {
  if (next.at === 'asking') seen.value = friends.peek()?.asking?.until ?? 0;
  view.value = next;
}

/** One step back: every view stands on the list, the list on what was there before. */
export function back(): void {
  const at = view.peek();
  if (at?.at === 'code') askMyId('myId.friendCodeOff').catch(() => {});
  view.value = at && at.at !== 'list' ? { at: 'list' } : null;
  void clearDone();
}
export function close(): void { if (view.peek()?.at !== 'list') back(); view.value = null; }

// The chats -----------------------------------------------------------------------------------------------------------

/** A line of this device that the engine has not taken yet, or could not. */
export interface Outgoing { id: string; at: number; text: string; failed?: true }
export interface OpenChat { chat?: FriendChat; out: Outgoing[]; failed?: true }
export const chats = signal<Readonly<Record<string, OpenChat>>>({});
export const drafts = new Map<string, string>();

const change = (id: string, next: (had: OpenChat) => OpenChat) => { chats.value = { ...chats.peek(), [id]: next(chats.peek()[id] ?? { out: [] }) }; };

/** The newest page over what was read before: older lines stay when the two meet, else there is a gap and only the page holds. */
export function joinPage(had: FriendChat | undefined, page: FriendChat): FriendChat {
  const first = page.lines[0];
  const at = first && had ? had.lines.findIndex((line) => line.id === first.id) : -1;
  return at > 0 ? { ...page, lines: [...had!.lines.slice(0, at), ...page.lines], ...(had!.more ? { more: true } : { more: undefined }) } : page;
}

const reads = new Map<string, number>();
export async function loadChat(id: string): Promise<void> {
  const turn = (reads.get(id) ?? 0) + 1;
  reads.set(id, turn);
  try {
    const page = await askMyId('myId.friendChat', { id });
    if (turn !== reads.get(id)) return;
    const here = new Set(page.lines.map((line) => line.id));
    change(id, (had) => ({ chat: joinPage(had.chat, page), out: had.out.filter((line) => !here.has(line.id)) }));
  } catch { if (turn === reads.get(id)) change(id, (had) => ({ ...had, failed: true })); }
}

export async function loadOlder(id: string): Promise<void> {
  const before = chats.peek()[id]?.chat?.lines[0]?.id;
  if (!before) return;
  const page = await askMyId('myId.friendChat', { id, before });
  change(id, (had) => had.chat?.lines[0]?.id === before ? { ...had, chat: { lines: [...page.lines, ...had.chat.lines], ...(page.more ? { more: true } : {}) } } : had);
}

/** Sends a new line, or `again` one that did not go. It stands in the chat at once. */
export async function send(id: string, text: string, again?: Outgoing): Promise<void> {
  const line: Outgoing = { id: again?.id ?? crypto.randomUUID(), at: again?.at ?? Date.now(), text: again?.text ?? text };
  change(id, (had) => ({ ...had, out: again ? had.out.map((one) => (one.id === line.id ? line : one)) : [...had.out, line] }));
  try {
    const kept: FriendLine = await askMyId('myId.friendSend', { id, line: line.id, text: line.text });
    change(id, (had) => ({
      ...had, out: had.out.filter((one) => one.id !== line.id),
      chat: had.chat?.lines.some((one) => one.id === kept.id) ? had.chat : { ...had.chat, lines: [...(had.chat?.lines ?? []), kept] },
    }));
  } catch {
    change(id, (had) => ({ ...had, out: had.out.map((one) => (one.id === line.id ? { ...line, failed: true } : one)) }));
  }
}

/** Starts to listen; mounted once with the layer (FriendsLayer.tsx). A ring still good comes with the answer to the friends. */
export function startFriends(): () => void {
  const offs = [
    onFriends({
      state: (next) => { put(next); },
      line: (id) => { if (chats.peek()[id]) void loadChat(id); },
      call: friendHeard,
      show: (id) => show(id ? { at: 'chat', id } : { at: 'asking' }),
    }),
    onMyIdChange(() => { void loadFriends(); }),
  ];
  void loadFriends();
  return () => offs.forEach((off) => off());
}
