// Client state as signals: snapshots loaded once per connection (loadAll – the model catalog with them), then kept fresh
// by event deltas (store-events.ts). Every view reads from here; nothing keeps a second copy. A view that loads data of
// its own reloads it on the same reconnect (lib/use-load.ts).
// Einfach-Runde 29.11.2026: one source for the chat client – a chat's line list is the only place a chat's lines live: the
// summary's newest line (`last`) is put into it and every preview is read from it (newestLine); a line on its way is a
// normal Message in it with state 'sending' until the PC's row with the same id replaces it (chat/pending-sends.ts).
// Einfach-Runde 2 (30.11.2026, point 16): one agent list (`allAgents`; active and archived are filters), and no draft here –
// a chat's draft lives in chat/composer/draft.ts only, where loadAll puts the PC's saved drafts (seedDrafts); every task
// lives once in lib/task-map.ts (point 14), where loadAll puts the open work, the to-dos and the finished window.
// Owns: the data signals, loaders and small upsert helpers, and the chats' line lists.
// Never: renders, or polls – freshness comes from events and reconnect reloads only.

import { batch, computed, signal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import type { Agent } from '../../shared/model/org.ts';
import type { ConversationSummary, Message } from '../../shared/model/chat.ts';
import type { Account, ModelInfo, UsageSummary } from '../../shared/model/providers.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import type { Preferences, Settings, SettingsPatch, SystemInfo, UpdateState } from '../../shared/model/system.ts';
import { rpc, RpcError } from './rpc.ts';
import { route } from './router.ts';
import { isMobile } from './platform.ts';
import { loadSnapshots } from './load.ts';
import { can, loadSession, session } from './session.ts';
import { countNow } from '../../shared/model/todo-later.ts';
import { loadPeople, personName } from './people.ts';
import { loadDay } from './day-store.ts';
import { selfIdentity } from './self-identity.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { byPlace, isSending, newestStoredSeq, withSending } from './chat-order.ts';
import { PACE, againIn } from '../../shared/flow/again.ts';
import { seedDrafts } from '../chat/composer/draft.ts';
import { finishedWindow, replaceTasks, tasks, todos } from './task-map.ts';

export { route, isMobile };

export const conversations = signal<ConversationSummary[]>([]);
export const activeConversationId = computed<string | null>(() => (route.value.view === 'chat' ? route.value.id : null));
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
/** Every agent this device knows, archived ones too – the one agent list (Einfach-Runde 2, point 16); active and archived are filters on `archivedAt`. */
export const allAgents = signal<Agent[]>([]);
/** The agents to work with (not archived). */
export const agents = computed(() => allAgents.value.filter((agent) => agent.archivedAt === undefined));
/** Archived agents, newest first: their old chats (the default 1:1 above all) show a name and a picture, Team lists them – never as someone to work with. */
export const archivedAgents = computed(() => allAgents.value.filter((agent) => agent.archivedAt !== undefined).sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0)));
/** The open work and For you: computed from the window's one task map (lib/task-map.ts, Einfach-Runde 2 point 14). */
export { tasks, todos };
export const settings = signal<Settings | null>(null);
export const accounts = signal<Account[]>([]);
export const usage = signal<UsageSummary[]>([]);
export const activity = signal<AgentActivity[]>([]);
export const models = signal<ModelInfo[]>([]);
export const updateState = signal<UpdateState | null>(null);
export const systemInfo = signal<SystemInfo | null>(null);
/** True once data is shown: a live load, or this device's saved copy (pwa/device-copy.ts) before it. */
export const loaded = signal(false);
export const loadError = signal<string | null>(null);
/** When the shown data was saved, while it is this device's copy (pwa/device-copy.ts); null once a PC answered. */
export const cachedAt = signal<number | null>(null);

export const agentMap = computed(() => new Map(agents.value.map((agent) => [agent.id, agent])));
/** agentMap plus the archived agents: for the name and picture of a member in a chat (not for choosing whom to work with). */
export const knownAgentMap = computed(() => new Map(allAgents.value.map((agent) => [agent.id, agent])));
export const conversationMap = computed(() => new Map(conversations.value.map((chat) => [chat.id, chat])));
/**
 * The For-you clock (F04): the time the Tasks page's "Later" split and "since …" words are read at. Moved by
 * store-events.ts when the to-dos change and at the next moment a row reads differently by time
 * alone (tasks/todo-time.ts nextListChange) – one timeout to that moment, never polling.
 */
export const todoClock = signal(Date.now());
/**
 * For-you badge (rail and phone tabs: Tasks): what needs the person now (shared/model/todo-later.ts needsYou), never "Later".
 */
export const forYouCount = computed(() => countNow(todos.value, todoClock.value));

// ------------------------------------------------------------------ helpers

export function upsertById<T extends { id: string }>(list: Signal<T[]>, item: T): void {
  const index = list.value.findIndex((entry) => entry.id === item.id);
  if (index === -1) list.value = [...list.value, item];
  else {
    const next = list.value.slice();
    next[index] = item;
    list.value = next;
  }
}

export function removeById<T extends { id: string }>(list: Signal<T[]>, id: string): void {
  if (list.value.some((entry) => entry.id === id)) list.value = list.value.filter((entry) => entry.id !== id);
}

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

export { isSending, newestStoredSeq };
/** The newest non-silent line of a chat's list – the one source of every preview (`last` of the summary, a line that came since, or a line on its way). Reactive, also before the list exists. */
export function newestLine(conversationId: string): Message | undefined {
  void listsVersion.value;
  const list = messages.get(conversationId)?.value;
  if (!list) return undefined;
  for (let i = list.length - 1; i >= 0; i--) if (!list[i].silent) return list[i];
  return undefined;
}

// ------------------------------------------------------------------ chat lines (Einfach-Runde 29.11.2026)
// Owner 29.11.2026: a chat's list is the one place every view reads its lines from, and it is kept whole: the lines of every
// chat this device sees arrive (store-events.ts holds all their topics), the newest page comes when a chat opens and after
// every (re)connect for each chat whose newest line is missing, and a phone starts from its own copy (pwa/device-copy.ts).
// `epoch` counts the connections: a list from an earlier one (perhaps another PC's seqs) is merged, then replaced by a fresh
// page. The summary's `last` goes into the list by upsertChat (the conversations signal keeps no copy), and a line on its
// way (state 'sending') stands after the newest stored line, outside every page and copy.

/** The connection the lists' seqs are from (bumped by every loadAll). */
let epoch = 0;
const listEpoch = new Map<string, number>();
/** Per chat whose newest page is on its way: the lines and removals (null) that arrived meanwhile – newer than the page. */
const inFlight = new Map<string, Map<string, Message | null>>();
const pageLoads = new Map<string, Promise<void>>();
const listHooks = new Set<(conversationId: string) => void>();

/** Called after any change of a chat's lines (pwa/device-copy.ts keeps this device's copy with it). */
export function onListChange(fn: (conversationId: string) => void): () => void {
  listHooks.add(fn);
  return () => { listHooks.delete(fn); };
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
 */
export function putMessage(message: Message, create = false, refresh = true): void {
  const id = message.conversationId;
  const sending = isSending(message);
  let list = messages.get(id);
  if (sending) message = { ...message, seq: newestStoredSeq(list?.peek() ?? []) };
  if (!sending) inFlight.get(id)?.set(message.id, message); // a line on its way is no page's business (withSending keeps it)
  if (!list && !create) return;
  list ??= messagesFor(id);
  if (!sending) {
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
  if (!sending && floor !== undefined && message.seq < floor && !historyComplete.has(id)) return;
  const next = [...current, message];
  const end = current[current.length - 1];
  if (end && (end.seq > message.seq || (isSending(end) && !sending))) next.sort(byPlace);
  list.value = next;
  listChanged(id);
}

/** A line the PC removed. */
export function dropMessage(conversationId: string, id: string): void {
  inFlight.get(conversationId)?.set(id, null);
  const list = messages.get(conversationId);
  if (!list?.value.some((message) => message.id === id)) return;
  list.value = list.value.filter((message) => message.id !== id);
  listChanged(conversationId);
}

/** A chat that is gone (removed, or no longer this device's): its lines go too. */
export function forgetChat(conversationId: string): void {
  if (!messages.delete(conversationId)) return;
  listsVersion.value = listsVersion.peek() + 1;
  listEpoch.delete(conversationId);
  pageFloor.delete(conversationId);
  historyComplete.delete(conversationId);
  listChanged(conversationId);
}

/**
 * This device's copy of a chat's lines (pwa/device-copy.ts) – shown until the PC's page replaces it, never over lines the PC
 * gave. Lines on their way that are already there (the outbox's, put back at start) stay after them.
 */
export function restoreList(conversationId: string, list: readonly Message[]): void {
  const here = messages.get(conversationId)?.value ?? [];
  if (!list.length || here.some((line) => !isSending(line)) || listEpoch.has(conversationId)) return; // the PC was first
  const sorted = list.filter((line) => !isSending(line)).sort((a, b) => a.seq - b.seq);
  if (!sorted.length) return;
  messagesFor(conversationId).value = withSending(sorted, here);
  pageFloor.set(conversationId, sorted[0].seq);
  historyComplete.delete(conversationId);
  listEpoch.delete(conversationId); // from no connection: its first new line or its opening brings the PC's page
}

const refreshQueue: string[] = [];
let refreshing = 0;
/** Newest pages in the background, two at a time. */
const REFRESH_PARALLEL = 2;
/** The most chats one (re)connect refreshes; the others refresh when opened or when their next line comes. */
const CATCH_UP_MAX = 20;

/** The chat's newest page soon (deduplicated; a page already on its way counts). */
function refreshSoon(conversationId: string): void {
  if (pageLoads.has(conversationId) || refreshQueue.includes(conversationId)) return;
  refreshQueue.push(conversationId);
  pumpRefresh();
}

function pumpRefresh(): void {
  while (refreshing < REFRESH_PARALLEL && refreshQueue.length) {
    const id = refreshQueue.shift() as string;
    refreshing += 1;
    void loadMessages(id).catch(() => undefined).finally(() => { refreshing -= 1; pumpRefresh(); });
  }
}

/** The PC's newest line of the chat (`last`) is newer than any line this device holds of it (lines on their way do not count). */
function behind(list: readonly Message[], last: Message): boolean {
  return list.some((message) => !isSending(message)) && !list.some((message) => !isSending(message) && message.createdAt >= last.createdAt);
}

/** Puts a summary into the conversations signal without its `last`, which goes into the chat's list (no second copy, owner 29.11.2026); returns the row as kept. */
export function upsertChat(chat: ConversationSummary, refresh = true): ConversationSummary {
  const { last, ...row } = chat;
  upsertById(conversations, row);
  if (last) putMessage(last, true, refresh && !messages.get(row.id)?.peek().some((line) => line.id === last.id));
  return row;
}

export function agentName(id: string): string {
  if (id === 'human') return selfIdentity(settings.value?.profile).name; // the caller, as the profile button names it
  if (id === SYSTEM_ID) return 'Autark'; // the app's own to-dos (a sign-out, B-047 D10) – not "Former member" (Stanislaus 23.11.2026)
  return knownAgentMap.value.get(id)?.name ?? personName(id) ?? 'Former member'; // F-52: people of the organisation (lib/people.ts)
}

// ------------------------------------------------------------------ loaders

const PAGE = 60;
/** A failed loadAll asks again on the same open socket by itself (owner 27.11.2026: no Try now), on the page pace (shared/flow/again.ts). */
let retryLoad: ReturnType<typeof setTimeout> | undefined, loadFailures = 0;

const fetching = new Map<string, Promise<ConversationSummary | undefined>>();

/**
 * A chat by id – also one chats.list leaves out (agent-only rooms, the To-do chat). Unknown
 * ids are fetched once (chats.get, deduplicated) and kept in `conversations`, where events
 * keep them fresh like any other chat. Undefined when the chat does not exist (any more) or
 * may not be opened here; other failures (connection lost) reject, so callers can retry.
 */
export function ensureConversation(id: string): Promise<ConversationSummary | undefined> {
  const known = conversationMap.value.get(id);
  if (known) return Promise.resolve(known);
  let request = fetching.get(id);
  if (!request) {
    request = rpc.call('chats.get', { id })
      .then((chat) => upsertChat(chat), (error: unknown) => {
        if (error instanceof RpcError && (error.code === 'not_found' || error.code === 'forbidden' || error.code === 'bad_request')) return undefined;
        throw error;
      })
      .finally(() => { fetching.delete(id); });
    fetching.set(id, request);
  }
  return request;
}

/**
 * The fresh chat list plus the open chat when the list leaves it out (opened on demand), so a
 * reconnect does not unmount an open hidden chat. Its summary is refreshed in the background
 * and dropped when it no longer exists.
 */
function keepOpenChat(list: ConversationSummary[]): ConversationSummary[] {
  const open = activeConversationId.value;
  const held = open && !list.some((chat) => chat.id === open) ? conversationMap.value.get(open) : undefined;
  if (!held) return list;
  rpc.call('chats.get', { id: held.id }).then((chat) => { upsertChat(chat, false); }, (error: unknown) => {
    if (error instanceof RpcError && (error.code === 'not_found' || error.code === 'forbidden')) removeById(conversations, held.id);
  });
  return [...list, held];
}

/** The chat's newest page – one request per chat at a time (a second caller shares it). */
export function loadMessages(conversationId: string): Promise<void> {
  let load = pageLoads.get(conversationId);
  if (!load) {
    load = loadPage(conversationId).finally(() => { pageLoads.delete(conversationId); inFlight.delete(conversationId); });
    pageLoads.set(conversationId, load);
  }
  return load;
}

async function loadPage(conversationId: string): Promise<void> {
  const arrived = new Map<string, Message | null>();
  inFlight.set(conversationId, arrived);
  const page = await rpc.call('messages.list', { conversationId, limit: PAGE });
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

/** The chat's lines came from this connection's PC (so their seqs may be sent back to it, e.g. to mark read). */
export function listIsLive(conversationId: string): boolean {
  return listEpoch.get(conversationId) === epoch && messages.has(conversationId);
}

/** Loads one older page; returns how many messages were added. */
export async function loadOlder(conversationId: string): Promise<number> {
  if (historyComplete.has(conversationId)) return 0;
  const list = messagesFor(conversationId);
  const oldest = list.value[0];
  if (!oldest) return 0;
  const page = await rpc.call('messages.list', { conversationId, beforeSeq: oldest.seq, limit: PAGE });
  if (page.length < PAGE) historyComplete.add(conversationId);
  if (page.length) pageFloor.set(conversationId, Math.min(pageFloor.get(conversationId) ?? oldest.seq, ...page.map((message) => message.seq)));
  const known = new Set(list.value.map((message) => message.id));
  const fresh = page.filter((message) => !known.has(message.id)).sort((a, b) => a.seq - b.seq);
  if (fresh.length) list.value = [...fresh, ...list.value];
  return fresh.length;
}

export async function loadModels(refresh = false): Promise<ModelInfo[]> {
  const list = await rpc.call('models.list', refresh ? { refresh: true } : undefined);
  models.value = list;
  return list;
}

/**
 * Loads every snapshot the shell needs (lib/load.ts) and applies them in one batch. Called on
 * first connect and after reconnects. First asks session.info what this connection may call
 * (lib/session.ts); snapshots it may not read are not asked for (optional ones: only when
 * can(); scoped ones: skipped when the session says no, tried while it is unknown). A refused
 * snapshot never sets loadError or blocks `loaded` – it is empty. A failed load (session.info too) keeps every signal
 * as it was (D2, 19.11.2026: the shown data and the session stay), records loadError and asks again by itself on the
 * page pace while the socket stays open (owner 27.11.2026: no Try now; a new socket loads anyway). After the batch,
 * without waiting: the calendar window, each chat's newest line into its list, system.info and the model catalog.
 */
export async function loadAll(): Promise<void> {
  epoch += 1; // a (re)connect: the lines held here may carry another PC's seqs now
  clearTimeout(retryLoad); retryLoad = undefined;
  try {
    await loadSession(rpc.call);
    void loadPeople(); // F-52: people of the organisation (only when this connection may read them)
    const snapshot = await loadSnapshots({ call: rpc.call, optional: can, scoped: (method) => session.peek() === null || can(method), finishedSince: finishedWindow() });
    batch(() => {
      settings.value = snapshot.settings;
      conversations.value = keepOpenChat(snapshot.chats.map(({ last: _last, ...row }) => row)); // `last` goes into the chat's list below
      allAgents.value = snapshot.agents;
      activity.value = snapshot.activity;
      replaceTasks([snapshot.tasks, snapshot.todos, snapshot.finished ?? []], snapshot.finished !== undefined); // the one task map's one reload
      if (snapshot.accounts) accounts.value = snapshot.accounts;
      if (snapshot.usage) usage.value = snapshot.usage;
      seedDrafts(snapshot); // into the drafts themselves (composer/draft.ts): a draft changed on this page wins
      loadError.value = null;
      loadFailures = 0;
      loaded.value = true;
      cachedAt.value = null;
    });
    // The Tasks page's calendar window (lib/day-store.ts; only what this connection may read).
    void loadDay(undefined, { tz: snapshot.settings.profile?.timezone });
    // Each chat's `last` goes into its list; lists lacking it catch up – the open chat first, then at most CATCH_UP_MAX.
    const open = activeConversationId.value;
    if (open && messages.has(open)) refreshSoon(open);
    let caught = 0;
    for (const chat of snapshot.chats.filter((one) => one.last).sort((a, b) => (b.last?.createdAt ?? 0) - (a.last?.createdAt ?? 0))) {
      const last = chat.last as Message, list = messages.get(chat.id)?.peek(), missing = !!list && behind(list, last);
      putMessage(last, true, false);
      if (missing && caught < CATCH_UP_MAX) { refreshSoon(chat.id); caught += 1; }
    }
    void rpc.call('system.info').then((info) => { systemInfo.value = info; }).catch(() => undefined);
    // The model catalog every picker and model name reads (models.updated keeps it fresh between connects).
    if (can('models.list')) void loadModels().catch(() => undefined);
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : 'Could not load data.';
    if (rpc.status.peek() === 'open') retryLoad = setTimeout(() => { retryLoad = undefined; if (rpc.status.peek() === 'open') void loadAll(); }, againIn(++loadFailures, PACE.page));
  }
}

// ------------------------------------------------------------------ settings helpers

/** Optimistic settings change (local first, then persisted; reverts on error). */
export async function updateSettings(patch: SettingsPatch): Promise<void> {
  const before = settings.value;
  if (before) {
    const next = { ...before } as Record<string, unknown>;
    for (const [key, value] of Object.entries(patch)) {
      next[key] = { ...(before as unknown as Record<string, object>)[key], ...(value as object) };
    }
    settings.value = next as unknown as Settings;
  }
  try {
    settings.value = await rpc.call('settings.update', patch);
  } catch (error) {
    settings.value = before;
    throw error;
  }
}

export const updatePreferences = (patch: Partial<Preferences>): Promise<void> => updateSettings({ preferences: patch });

export const preferences = computed<Preferences>(() => settings.value?.preferences ?? {
  theme: 'system', sidebarOpen: true, sidebarWidth: 288,
  workspaceOpen: false, workspaceWidth: 360, enterSends: true, openAtLogin: false, autoDownloadUpdates: false, keepPcAwake: true, navOrder: [],
});
