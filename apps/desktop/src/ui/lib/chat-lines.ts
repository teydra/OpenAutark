// The chats' line lists (Einfach-Runde 29.11.2026; split out of store.ts 02.12.2026, which re-exports it): one source for the
// chat client – a chat's line list is the only place its lines live; the summary's newest line (`last`) is put into it and
// every preview is read from it (newestLine); a line on its way is a normal Message in it with state 'sending' until the PC's
// row with the same id replaces it (chat/pending-sends.ts).
// Owner 29.11.2026: the list is kept whole – the lines of every chat this device sees arrive (store-events.ts holds their
// topics), the newest page comes when a chat opens and after every (re)connect for each chat whose newest line is missing, and
// a browser starts from its own copy (pwa/device-copy.ts). `epoch` counts the connections: a list from an earlier one (perhaps
// another PC's seqs) is merged, then replaced by a fresh page.
// phone-local 02.12.2026: inside a phone app (lib/local-store.ts) the lists are its local store's – the units of the sync, read
// in by pwa/local-page.ts with putMessage/dropMessage/restoreList – so no page is asked for (loadMessages, the catch-up),
// every line takes its place by its time (chat-order.ts placedLocally: a PC's seq is that PC's own), an older page is asked
// before the oldest line by its id, and a read mark names the newest line by its id (markRead – the one door for it).
// 24.12.2026: while that store is still being read at start (lib/local-store.ts storeRead) an opened chat gets its newest lines at
// once (onOpen), and older ones come from the store before a PC is asked (loadOlder).
// A line or chat that is gone takes the ticks this device kept for it along (kept-ticks.ts).
// Owns: the lists, their pages and the read door. Never: the chats' summaries (store.ts) or renders.

import { signal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import type { Message } from '../../shared/model/chat.ts';
import { previewable } from '../../shared/model/call.ts';
import { isNote } from '../../shared/text/chat-marks.ts';
import { rpc } from './rpc.ts';
import { conversationMap, currentRef } from './chat-map.ts';
import { session, sessionConfirmed } from './session.ts';
import { byPlace, isSending, newestStoredSeq, placedLocally, withSending } from './chat-order.ts';
import { forgetChatTicks, forgetLineTick } from './kept-ticks.ts';
import { readsLocal, storeRead, whenStoreRead } from './local-store.ts';

/** Per-conversation message lists (loaded on demand, newest last). */
export const messages = new Map<string, Signal<Message[]>>();
/** Conversations whose oldest message is loaded (no more "load older"). */
export const historyComplete = new Set<string>();
/**
 * Per chat: the oldest seq a loaded page held (C6). The loaded pages run without a gap from there
 * to the newest message, so a row at or above it never moves the paging cursor (list[0].seq) past
 * unloaded rows – the tombstone of a deleted oldest loaded message takes that message's place.
 */
const pageFloor = new Map<string, number>();
const PAGE = 60;

/** Bumped when a chat's list appears or goes, so a reader of a chat that had none (newestLine) hears of it. */
const listsVersion = signal(0);

export function messagesFor(conversationId: string): Signal<Message[]> {
  let list = messages.get(conversationId);
  if (!list) {
    list = signal<Message[]>([]);
    messages.set(conversationId, list);
    listsVersion.value = listsVersion.peek() + 1;
  }
  return list;
}

/** The newest line of a chat's list that can be its preview (shared/model/call.ts previewable: no silent line, no call's line, a call's item) – the one source of every preview (`last` of the summary, a line that came since, or a line on its way). Reactive, also before the list exists. */
export function newestLine(conversationId: string): Message | undefined {
  void listsVersion.value;
  const list = messages.get(conversationId)?.value;
  if (!list) return undefined;
  for (let i = list.length - 1; i >= 0; i--) if (previewable(list[i])) return list[i];
  return undefined;
}

/** The newest silent message of an agent that came after that line: the list shows its words, while the row's time and place stay (shared/text/chat-marks.ts isNote). Reactive. */
export function newestNote(conversationId: string): Message | undefined {
  void listsVersion.value;
  const list = messages.get(conversationId)?.value ?? [];
  for (let i = list.length - 1; i >= 0 && !previewable(list[i]); i--) if (isNote(list[i])) return list[i];
  return undefined;
}

/** The newest line a PC stored (no line on its way), silent ones too. */
export function newestStored(conversationId: string): Message | undefined {
  const list = messages.get(conversationId)?.peek() ?? [];
  for (let i = list.length - 1; i >= 0; i--) if (!isSending(list[i])) return list[i];
  return undefined;
}

/** The connection the lists' seqs are from (bumped by every loadAll). */
let epoch = 0;
const listEpoch = new Map<string, number>();
/** Per chat whose newest page is on its way: the lines and removals (null) that arrived meanwhile – newer than the page. */
const inFlight = new Map<string, Map<string, Message | null>>();
const pageLoads = new Map<string, Promise<void>>();
const legacy = new Set<string>();
const listHooks = new Set<(conversationId: string) => void>();

// While a browser reads its copy, a summary or even an edit can arrive first. Only a
// newest page (including an empty one) or forgetting the chat supersedes the whole copy.
interface CopyChanges { ref: string; lines: Map<string, Message | null>; before?: number }
let readingCopy: { pending: Map<string, CopyChanges | null>; refFor: (id: string) => string | undefined } | undefined;

export function beginListRestore(refFor: (id: string) => string | undefined): () => void {
  const read = { pending: new Map<string, CopyChanges | null>(), refFor };
  readingCopy = read;
  return () => { if (readingCopy === read) readingCopy = undefined; };
}

function changesFor(id: string): CopyChanges | undefined {
  if (!readingCopy) return;
  const { pending, refFor } = readingCopy;
  const known = pending.get(id);
  if (known === null) return;
  const ref = refFor(id);
  if (!ref || (known && known.ref !== ref)) { pending.set(id, null); return; }
  if (known) return known;
  const changes = { ref, lines: new Map<string, Message | null>() };
  pending.set(id, changes);
  return changes;
}

/** A (re)connect (store.loadAll): the lines held here may carry another PC's seqs now. */
export function newEpoch(): void {
  epoch += 1;
  legacy.clear();
  inFlight.clear();
  pageLoads.clear();
  refreshQueue.length = 0;
  refreshing = 0;
}

/** Older PCs cannot check a reference. A cached summary alone never permits a number-only request. */
export function legacyHere(id: string): void {
  legacy.add(id);
}

export function canReadLines(id: string): boolean {
  const chat = conversationMap.peek().get(id);
  if (chat?.chatRef) return true; // rpc.ts checks the link before sending a bound request
  const link = session.peek();
  if (!chat) return !link && epoch === 0;
  return legacy.has(id) && (!link || (sessionConfirmed() && !link.chatRefs));
}

/** Called after any change of a chat's lines (pwa/device-copy.ts keeps a browser's copy with it, pwa/local-page.ts a chat's summary). */
export function onListChange(fn: (conversationId: string) => void): () => void {
  listHooks.add(fn);
  return () => { listHooks.delete(fn); };
}

/** In a phone app: the person read a chat up to a line here (markRead) – each hook returns how to take it back. */
type ReadHook = (conversationId: string, lineId: string) => () => void;
const readHooks = new Set<ReadHook>();

/** Called when the person reads a chat in a phone app (pwa/local-page.ts shows the mark before the PC's unit comes). */
export function onRead(fn: ReadHook): () => void {
  readHooks.add(fn);
  return () => { readHooks.delete(fn); };
}

/** In a phone app whose store is still being read at start: brings an opened chat's newest lines now. */
type OpenHook = (conversationId: string) => Promise<void>;
const openHooks = new Set<OpenHook>();

/** Called when a chat is opened before the phone's store is read (pwa/local-page.ts reads its first screen at once). */
export function onOpen(fn: OpenHook): () => void {
  openHooks.add(fn);
  return () => { openHooks.delete(fn); };
}

function listChanged(conversationId: string): void {
  for (const fn of [...listHooks]) fn(conversationId);
}

/**
 * Inserts or replaces a message keeping seq order. D4/D5: a known message may come back with a new
 * seq (a run's answer moves to the end of the chat when it is finished): it is re-sorted, not kept in its old place.
 * `create`: a new line of a chat this device holds no list of starts that list; an edit of a line never held here waits for
 * the chat's page. `refresh` false: no news (the summary's `last` already held, a line on its way) – no page for an old list.
 * A line on its way (state 'sending') stands after the newest stored line; the PC's row with its id replaces it.
 * In a phone app every stored line takes its place by its time, and no page or floor applies: the local store is whole.
 */
export function putMessage(message: Message, create = false, refresh = true): void {
  const id = message.conversationId;
  const sending = isSending(message);
  const local = readsLocal();
  let list = messages.get(id);
  if (sending) message = { ...message, seq: newestStoredSeq(list?.peek() ?? []) };
  else if (local) message = placedLocally(message);
  if (!sending) inFlight.get(id)?.set(message.id, message); // a line on its way is no page's business (withSending keeps it)
  if (!sending && !local) changesFor(id)?.lines.set(message.id, message);
  if (!list && !create) return;
  list ??= messagesFor(id);
  if (!sending && !local) {
    if (!list.value.some((entry) => !isSending(entry))) listEpoch.set(id, epoch);
    else if (refresh && listEpoch.get(id) !== epoch) refreshSoon(id); // its seqs are from an earlier connection
  }
  const current = list.value;
  const index = current.findIndex((entry) => entry.id === message.id);
  if (index !== -1) {
    const next = current.slice();
    const moved = current[index].seq !== message.seq || isSending(current[index]) !== sending;
    next[index] = message;
    if (moved) next.sort(byPlace);
    list.value = next;
    listChanged(id);
    return;
  }
  // C6: an unknown row below the loaded pages' floor (a tombstone or an edit of an unloaded message) waits for loadOlder – inserted now it would move the paging cursor (list[0].seq) past the rows between.
  const floor = pageFloor.get(id) ?? current[0]?.seq;
  if (!sending && !local && floor !== undefined && message.seq < floor && !historyComplete.has(id)) return;
  const next = [...current, message];
  const end = current[current.length - 1];
  if (end && (end.seq > message.seq || (isSending(end) && !sending))) next.sort(byPlace);
  list.value = next;
  listChanged(id);
}

/** A line the PC removed. */
export function dropMessage(conversationId: string, id: string): void {
  forgetLineTick(conversationId, id);
  inFlight.get(conversationId)?.set(id, null);
  changesFor(conversationId)?.lines.set(id, null);
  const list = messages.get(conversationId);
  if (!list?.value.some((message) => message.id === id)) return;
  list.value = list.value.filter((message) => message.id !== id);
  listChanged(conversationId);
}

/** The chat's lines here from before this time, by id; one on its way is none of them. */
export function linesBefore(conversationId: string, before: number): string[] {
  return (messages.get(conversationId)?.peek() ?? []).filter((message) => message.createdAt < before && !isSending(message)).map((message) => message.id);
}

/** The chat's lines from before this time went as old ones (runtime/chat/old-lines.ts): in one step. */
export function dropBefore(conversationId: string, before: number, removed?: ReadonlySet<string>): void {
  const changes = changesFor(conversationId);
  if (changes && !removed) changes.before = Math.max(changes.before ?? before, before);
  const list = messages.get(conversationId);
  const old = new Set(linesBefore(conversationId, before).filter((id) => !removed || removed.has(id)));
  if (changes && removed) for (const id of old) changes.lines.set(id, null);
  if (!list || !old.size) return;
  for (const id of old) { forgetLineTick(conversationId, id); inFlight.get(conversationId)?.set(id, null); }
  list.value = list.value.filter((message) => !old.has(message.id));
  listChanged(conversationId);
}

/** A chat that is gone (removed, or no longer this device's): its lines go too, and the ticks kept for them. */
export function forgetChat(conversationId: string): void {
  forgetChatTicks(conversationId);
  forgetLines(conversationId);
}

/** The lines held under this number may be another chat's: they go and are read again. The kept ticks stay – they belong to a
 *  line's own id, so they fit no other chat, and a confirmed line must not fall back to one tick while the PC is asked. */
export function forgetLines(conversationId: string): void {
  readingCopy?.pending.set(conversationId, null);
  legacy.delete(conversationId);
  inFlight.delete(conversationId);
  pageLoads.delete(conversationId);
  const queued = refreshQueue.indexOf(conversationId);
  if (queued >= 0) refreshQueue.splice(queued, 1);
  listEpoch.delete(conversationId);
  pageFloor.delete(conversationId);
  historyComplete.delete(conversationId);
  const list = messages.get(conversationId);
  if (!list) return;
  messages.delete(conversationId);
  list.value = []; // readers already holding the old signal must not keep showing it
  listsVersion.value = listsVersion.peek() + 1;
  listChanged(conversationId);
}

/**
 * This device's copy of a chat's lines (a browser's pwa/device-copy.ts, a phone app's local store at start) – shown until the
 * PC's page replaces it, never over lines the PC gave. Lines on their way that are already there (the outbox's, put back at
 * start) stay after them.
 */
export function restoreList(conversationId: string, list: readonly Message[], chatRef?: string): boolean {
  const here = messages.get(conversationId)?.value ?? [];
  const changes = chatRef ? readingCopy?.pending.get(conversationId) : undefined;
  if (!list.length || changes === null || (changes && changes.ref !== chatRef)) return false;
  if (changes) {
    const merged = new Map<string, Message>();
    for (const line of list) {
      const current = changes.lines.get(line.id);
      if (current === null) continue;
      const kept = current ?? line;
      if (changes.before === undefined || kept.createdAt >= changes.before) merged.set(line.id, kept);
    }
    for (const line of here) if (!isSending(line)) merged.set(line.id, line);
    list = [...merged.values()];
  } else if (here.some((line) => !isSending(line)) || listEpoch.has(conversationId)) return false;
  const placed = readsLocal() ? list.map(placedLocally) : list;
  const sorted = placed.filter((line) => !isSending(line)).sort((a, b) => a.seq - b.seq);
  if (!sorted.length) {
    if (changes) listChanged(conversationId); // a removal arrived before its line
    return false;
  }
  messagesFor(conversationId).value = withSending(sorted, here);
  pageFloor.set(conversationId, sorted[0].seq);
  historyComplete.delete(conversationId);
  listEpoch.delete(conversationId); // from no connection: its first new line or its opening brings the PC's page
  if (changes) listChanged(conversationId); // an edit below the temporary floor may not have reached the watcher
  return true;
}

/**
 * A chat's lines as the phone's own store holds them, in place order and with their local places (placedLocally): the whole list
 * in one step, where putMessage would sort it once per line. Lines on their way that are here stay after them.
 */
export function setLocalLines(conversationId: string, sorted: Message[]): void {
  const list = messagesFor(conversationId);
  list.value = withSending(sorted, list.peek());
  if (sorted.length) pageFloor.set(conversationId, sorted[0].seq); else pageFloor.delete(conversationId);
  historyComplete.delete(conversationId);
  listChanged(conversationId);
}

const refreshQueue: string[] = [];
let refreshing = 0;
/** Newest pages in the background, two at a time. */
const REFRESH_PARALLEL = 2;

/** The chat's newest page soon (deduplicated; a page already on its way counts). None in a phone app: its store is whole. */
export function refreshSoon(conversationId: string): void {
  if (readsLocal() || pageLoads.has(conversationId) || refreshQueue.includes(conversationId)) return;
  refreshQueue.push(conversationId);
  pumpRefresh();
}

function pumpRefresh(): void {
  while (refreshing < REFRESH_PARALLEL && refreshQueue.length) {
    const id = refreshQueue.shift() as string;
    const connection = epoch;
    refreshing += 1;
    void loadMessages(id).catch(() => undefined).finally(() => {
      if (connection !== epoch) return;
      refreshing -= 1;
      pumpRefresh();
    });
  }
}

/** The PC's newest line of the chat (`last`) is newer than any line this device holds of it (lines on their way do not count). */
export function behind(list: readonly Message[], last: Message): boolean {
  return list.some((message) => !isSending(message)) && !list.some((message) => !isSending(message) && message.createdAt >= last.createdAt);
}

/** The chat's newest page – one request per chat at a time (a second caller shares it); in a phone app the lines are here already, or come from its store at once. */
export function loadMessages(conversationId: string): Promise<void> {
  if (readsLocal()) return storeRead.peek() ? Promise.resolve() : Promise.all([...openHooks].map((fn) => fn(conversationId))).then(() => undefined);
  if (!canReadLines(conversationId)) return Promise.resolve();
  let load = pageLoads.get(conversationId);
  if (!load) {
    load = loadPage(conversationId).finally(() => {
      if (pageLoads.get(conversationId) !== load) return; // the number may already be loading another chat
      pageLoads.delete(conversationId);
      inFlight.delete(conversationId);
    });
    pageLoads.set(conversationId, load);
  }
  return load;
}

async function loadPage(conversationId: string): Promise<void> {
  const arrived = new Map<string, Message | null>();
  inFlight.set(conversationId, arrived);
  const chatRef = currentRef(conversationId);
  const page = await rpc.call('messages.list', { conversationId, ...(chatRef ? { chatRef } : {}), limit: PAGE });
  if (inFlight.get(conversationId) !== arrived || currentRef(conversationId) !== chatRef) return;
  readingCopy?.pending.set(conversationId, null);
  const sorted = page.slice().sort((a, b) => a.seq - b.seq);
  if (sorted.length) pageFloor.set(conversationId, sorted[0].seq);
  else pageFloor.delete(conversationId);
  if (page.length < PAGE) historyComplete.add(conversationId);
  else historyComplete.delete(conversationId);
  // A line, change or removal that came while the page was on its way is newer than the page (C6: an edit of a line
  // below the page waits for loadOlder, as in putMessage).
  const byId = new Map(sorted.map((message) => [message.id, message]));
  const floor = sorted[0]?.seq;
  for (const [id, message] of arrived) {
    if (!message) byId.delete(id);
    else if (byId.has(id) || floor === undefined || message.seq >= floor || page.length < PAGE) byId.set(id, message);
  }
  messagesFor(conversationId).value = withSending([...byId.values()].sort((a, b) => a.seq - b.seq), messagesFor(conversationId).peek(), arrived);
  listEpoch.set(conversationId, epoch);
  listChanged(conversationId);
}

/** The chat's lines came from this connection's PC (so their seqs may be sent back to it), or from a phone app's own store. */
export function listIsLive(conversationId: string): boolean {
  return messages.has(conversationId) && (readsLocal() || listEpoch.get(conversationId) === epoch);
}

/** Loads one older page (in a phone app: the lines before its oldest one, by id); returns how many messages were added. */
export async function loadOlder(conversationId: string): Promise<number> {
  if (!storeRead.peek()) { // the phone still reads its own older lines: those first, a PC only for what comes before them
    const original = messages.get(conversationId), ref = currentRef(conversationId);
    const before = original?.peek().length ?? 0;
    await whenStoreRead();
    if ((original && original !== messages.get(conversationId)) || ref !== currentRef(conversationId)) return 0;
    const added = (messages.get(conversationId)?.peek().length ?? 0) - before;
    if (added > 0) return Math.min(added, PAGE); // the list's window grows by one page, not by the whole history
  }
  if (!canReadLines(conversationId) || historyComplete.has(conversationId)) return 0;
  const list = messagesFor(conversationId);
  const oldest = list.value.find((message) => !isSending(message));
  if (!oldest) return 0;
  const local = readsLocal();
  const connection = epoch, chatRef = currentRef(conversationId);
  const answer = await rpc.call('messages.list', {
    conversationId, ...(chatRef ? { chatRef } : {}), ...(local ? { before: oldest.id } : { beforeSeq: oldest.seq }), limit: PAGE,
  });
  if (connection !== epoch || messages.get(conversationId) !== list || currentRef(conversationId) !== chatRef) return 0;
  // The newest page took the list's place meanwhile and starts later than asked: what lies between is in neither, so it is asked for from there.
  const first = list.peek().find((message) => !isSending(message));
  if (!local && first && first.seq > oldest.seq) return loadOlder(conversationId);
  const page = local ? answer.map(placedLocally) : answer;
  if (page.length < PAGE) historyComplete.add(conversationId);
  if (page.length) pageFloor.set(conversationId, Math.min(pageFloor.get(conversationId) ?? oldest.seq, ...page.map((message) => message.seq)));
  const known = new Set(list.value.map((message) => message.id));
  const fresh = page.filter((message) => !known.has(message.id)).sort((a, b) => a.seq - b.seq);
  if (fresh.length) list.value = local ? [...fresh, ...list.value].sort(byPlace) : [...fresh, ...list.value];
  return fresh.length;
}

/**
 * The one door for "the person has read this chat" (ChatView, the chat's menu): up to its newest stored line – by
 * that line's id in a phone app (its seqs are its own), else by the seq (`atLeast`: the summary's lastSeq, silent lines too).
 */
export function markRead(conversationId: string, atLeast = 0): Promise<unknown> {
  if (!canReadLines(conversationId)) return Promise.resolve();
  const newest = newestStored(conversationId);
  const chatRef = currentRef(conversationId);
  const target = { id: conversationId, ...(chatRef ? { chatRef } : {}) };
  if (readsLocal()) {
    if (!newest) return Promise.resolve();
    // 08.12.2026 (FCMXDOK0): the phone's list shows its read mark at once – the PC's 'reads' unit only confirms it; a call
    // that fails takes it back (pwa/local-page.ts readHere), so the phone never shows read what the PC does not know.
    const back = [...readHooks].map((fn) => fn(conversationId, newest.id));
    const list = messages.get(conversationId);
    return rpc.call('chats.markRead', { ...target, messageId: newest.id }).catch((error: unknown) => {
      if (messages.get(conversationId) === list && currentRef(conversationId) === chatRef) for (const undo of back) undo();
      throw error;
    });
  }
  const seq = Math.max(newest?.seq ?? 0, atLeast);
  return seq > 0 ? rpc.call('chats.markRead', { ...target, seq }) : Promise.resolve();
}
