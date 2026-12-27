// Client state as signals: snapshots loaded once per connection (loadAll – the model catalog with them), then kept fresh
// by event deltas (store-events.ts). Every view reads from here; nothing keeps a second copy. A view that loads data of
// its own reloads it on the same reconnect (lib/use-load.ts).
// Einfach-Runde 29.11.2026: one source for the chat client – a chat's line list is the only place a chat's lines live: the
// summary's newest line (`last`) is put into it and every preview is read from it (newestLine); a line on its way is a
// normal Message in it with state 'sending' until the PC's row with the same id replaces it (chat/pending-sends.ts).
// Einfach-Runde 2 (30.11.2026, point 16): one agent list (`allAgents`; active and archived are filters), and no draft here –
// a chat's draft lives in chat/composer/draft.ts only, where loadAll puts the PC's saved drafts (seedDrafts); every task
// lives once in lib/task-map.ts (point 14), where loadAll puts the open work, the to-dos and the finished window. The chats' line
// lists live in lib/chat-lines.ts (re-exported here). phone-local 02.12.2026: inside a phone app (lib/local-store.ts) the chats,
// their lines, the tasks, the agents and the people are its local store's (pwa/local-page.ts reads them in): loadAll asks only for
// what no unit carries (session, settings, who works, accounts, usage, drafts, the calendar, the models).
// 04.12.2026: a task opens as its room's chat (#/tasks/<id>) – `shownConversationId` is the chat on screen: the chat route's,
// else the open task's room (`roomOf`); the open chat a reconnect keeps is that one.
// Owns: the data signals, loaders and small upsert helpers.
// Never: renders, or polls – freshness comes from events and reconnect reloads only.

import { batch, computed, effect, signal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import type { MethodName } from '../../shared/api/methods.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import type { Account, ModelInfo, UsageSummary } from '../../shared/model/providers.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import type { Preferences, Settings, SettingsPatch, SystemInfo, UpdateState } from '../../shared/model/system.ts';
import { desktopPort, rpc, RpcError } from './rpc.ts';
import { route } from './router.ts';
import { isMobile } from './platform.ts';
import { loadSnapshots } from './load.ts';
import { can, loadSession, session } from './session.ts';
import { countNow, endOfToday } from '../../shared/model/todo-later.ts';
import { loadPeople, personName } from './people.ts';
import { pluginLabel } from './plugin-author.ts';
import { dayZone, loadDay, setDaySession, setDayZone } from './day-store.ts';
import { selfIdentity } from './self-identity.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { isSending } from './chat-order.ts';
import { behind, canReadLines, forgetChat, forgetLines, legacyHere, messages, newEpoch, putMessage, refreshSoon } from './chat-lines.ts';
import { conversationMap, conversations } from './chat-map.ts';
import { readsLocal } from './local-store.ts';
import { PACE, againIn } from '../../shared/flow/again.ts';
import { seedDrafts } from '../chat/composer/draft.ts';
import { finishedWindow, replaceTasks, taskViews, tasks, todos } from './task-map.ts';
import type { Task } from '../../shared/model/tasks.ts';

export { route, isMobile };
export { isSending };
export {
  dropBefore, dropMessage, forgetChat, historyComplete, listIsLive, loadMessages, loadOlder, markRead, messages, messagesFor, newestLine,
  onListChange, putMessage, restoreList,
} from './chat-lines.ts';

export { conversationMap, conversations };
/** The PC is taking in a linked device's chats (chats.loading): the rows hold still until chats.loaded. */
export const chatsLoading = signal(false);
/** It takes a while (store-events.ts): the list's header shows the sign. */
export const loadingSign = signal(false);
/** The chat route's chat – only for what is about the route (the Chats tab remembers it, the chat list marks it); whatever
 *  asks which chat is on screen reads `shownConversationId` (a task's room counts, 04.12.2026). */
export const activeConversationId = computed<string | null>(() => (route.value.view === 'chat' ? route.value.id : null));
/** A task's room: its own id, a part's its top task's (one log per task – runtime/tasks/thread.ts roomOf). */
export const roomOf = (task: Pick<Task, 'id' | 'parentId'>): string => task.parentId ?? task.id;
/** The chat on screen: the chat route's, else the open task's room (the task's own id until its row is here). */
export const shownConversationId = computed<string | null>(() => {
  const at = route.value;
  if (at.view === 'chat') return at.id;
  if (at.view === 'calls') return at.chat ?? null; // 3.1.91: a chat opened from the Calls page
  if (at.view === 'meeting') return at.chat; // 3.1.184: the meeting's room – its chat stands beside it
  if (at.view !== 'tasks' || !at.task) return null;
  const task = taskViews.value.get(at.task);
  return task ? roomOf(task) : at.task;
});
/** Every agent this device knows, archived ones too – the one agent list (Einfach-Runde 2, point 16); active and archived are filters on `archivedAt`. */
export const allAgents = signal<Agent[]>([]);
/** The agents to work with (not archived). */
export const agents = computed(() => allAgents.value.filter((agent) => agent.archivedAt === undefined));
/** The open work and For you: computed from the window's one task map (lib/task-map.ts, Einfach-Runde 2 point 14). */
export { tasks, todos };
export const settings = signal<Settings | null>(null);
export const accounts = signal<Account[]>([]);
/** AF-024 (Autark-Plus #24): account id → why its own sign-in was refused (account.sign_in_failed), until it works. */
export const signInFailures = signal<Readonly<Record<string, { message: string; at: number }>>>({});
/** The account works again, was removed, or a new sign-in attempt replaces its old failure. */
export function forgetSignInFailure(id: string): void {
  if (!(id in signInFailures.peek())) return;
  const { [id]: _gone, ...rest } = signInFailures.peek();
  signInFailures.value = rest;
}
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
/**
 * The For-you clock (F04): the time the Tasks page's "Later" split and "since …" words are read at. Moved by
 * store-events.ts when the to-dos change and at the next moment a row reads differently by time
 * alone (tasks/todo-time.ts nextListChange) – one timeout to that moment, never polling.
 */
export const todoClock = signal(Date.now());
/**
 * For-you badge (rail and phone tabs: Tasks): what needs the person now (shared/model/todo-later.ts needsYou), never "Later".
 */
export const forYouCount = computed(() => countNow(todos.value, todoClock.value, endOfToday(todoClock.value, dayZone.value)));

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

/** Puts a summary into the conversations signal without its `last`, which goes into the chat's list (no second copy, owner 29.11.2026); returns the row as kept. */
export function upsertChat(chat: ConversationSummary, refresh = true, source: 'reply' | 'live' = 'reply'): ConversationSummary {
  const { last, ...row } = chat;
  const held = conversationMap.peek().get(row.id);
  // A late answer (chats.direct, chats.thread, …) cannot replace a different live chat. An event or a reload can.
  if (held && held.chatRef !== row.chatRef && source !== 'live') return held;
  batch(() => {
    prepareChat(row, held);
    fromEvent(() => { if (!same(conversationMap.peek().get(row.id), row)) upsertById(conversations, row); });
    if (last?.conversationId === row.id) {
      const line = messages.get(row.id)?.peek().find((held) => held.id === last.id);
      if (!same(line, last)) putMessage(last, true, refresh && !line);
    }
  });
  return row;
}

/** Keep the lines tied to this chat, even when a batch brings another chat under a number the window already knows. */
function prepareChat(row: ConversationSummary, held: ConversationSummary | undefined): void {
  fetching.delete(row.id);
  chatChanged(row.id, row.chatRef);
  if (!readsLocal() && (held || messages.has(row.id))
    && (held?.chatRef !== row.chatRef || (held && !held.chatRef && !canReadLines(row.id)))) forgetLines(row.id);
  if (!row.chatRef) legacyHere(row.id);
}

/** The chats a linked device brought (chats.loaded) in one step: the list is drawn once, however many they are. */
export function upsertChats(chats: readonly ConversationSummary[]): void {
  batch(() => {
    const rows = new Map(chats.map(({ last: _last, ...row }) => [row.id, row]));
    const previous = conversationMap.peek();
    for (const row of rows.values()) prepareChat(row, previous.get(row.id));
    fromEvent(() => {
      const held = conversations.peek(), known = new Set(held.map((chat) => chat.id));
      conversations.value = [...held.map((chat) => rows.get(chat.id) ?? chat), ...[...rows.values()].filter((row) => !known.has(row.id))];
    });
    putNewest(chats);
  });
}

/**
 * The person reads a chat while a linked device's chats come in: its dot goes now. The PC tells the chat's row only with the
 * others (runtime/devices/sync/chat-hold.ts heldBack), so the chat does not jump up under the person's hand.
 */
export function readWhileLoading(id: string): void {
  if (!chatsLoading.peek()) return;
  const ref = conversationMap.peek().get(id)?.chatRef;
  fromEvent(() => {
    const row = conversationMap.peek().get(id);
    if (row?.unread && row.chatRef === ref) upsertById(conversations, { ...row, unread: 0 });
  });
}

/** What the PC said before, said again. */
const same = (held: unknown, next: unknown): boolean => JSON.stringify(held) === JSON.stringify(next);

/** Each chat's `last` goes into its list; lists lacking it catch up, newest first, at most CATCH_UP_MAX. */
function putNewest(chats: readonly ConversationSummary[], changed?: ReadonlyMap<string, string | undefined>): void {
  let caught = 0;
  for (const chat of chats.filter((one) => one.last).sort((a, b) => (b.last?.createdAt ?? 0) - (a.last?.createdAt ?? 0))) {
    const held = conversationMap.peek().get(chat.id);
    if (!held || held.chatRef !== chat.chatRef || chat.last?.conversationId !== chat.id) continue;
    if (changed?.has(chat.id) && changed.get(chat.id) === chat.chatRef) continue;
    const last = chat.last, list = messages.get(chat.id)?.peek(), missing = !!list && behind(list, last);
    putMessage(last, true, false);
    if (missing && caught < CATCH_UP_MAX) { refreshSoon(chat.id); caught += 1; }
  }
}

/** A removal during a load is checked against both the displayed list and the incoming snapshot. */
export function removeChat(id: string, chatRef?: string): void {
  batch(() => {
    const held = conversationMap.peek().get(id);
    if (!held || held.chatRef === chatRef) {
      fetching.delete(id);
      forgetChat(id);
    }
    fromEvent(() => { if (conversationMap.peek().get(id)?.chatRef === chatRef) removeById(conversations, id); });
  });
}

export function agentName(id: string): string {
  if (id === 'human') return selfIdentity(settings.value?.profile).name; // the caller, as the profile button names it
  if (id === SYSTEM_ID) return 'Autark'; // the app's own to-dos (a sign-out, B-047 D10) – not "Former member" (owner 23.11.2026)
  return knownAgentMap.value.get(id)?.name ?? personName(id) ?? pluginLabel(id) ?? 'Former member'; // F-52: people of the organisation (lib/people.ts)
}

// ------------------------------------------------------------------ loaders

/** The most chats one (re)connect, or one chats.loaded, refreshes; the others refresh when opened or when their next line comes. */
const CATCH_UP_MAX = 20;
/** A failed loadAll asks again on the same open socket by itself (owner 27.11.2026: no Try now), on the page pace (shared/flow/again.ts). */
let retryLoad: ReturnType<typeof setTimeout> | undefined, loadFailures = 0, loadNumber = 0;
/** What came for the lists a load replaces while it reads them: done once more when they are in, or a list read before it would undo it. */
let meanwhile: { changes: Array<() => void>; chats: Map<string, string | undefined> } | undefined;

/** A snapshot's preview must not put back a line edited or removed while that snapshot was in transit. */
export function chatChanged(id: string, chatRef?: string): void {
  meanwhile?.chats.set(id, chatRef);
}

export function fromEvent(change: () => void): void {
  change();
  meanwhile?.changes.push(change);
}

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
      .then((chat) => fetching.get(id) === request ? upsertChat(chat) : conversationMap.peek().get(id), (error: unknown) => {
        if (error instanceof RpcError && (error.code === 'not_found' || error.code === 'forbidden' || error.code === 'bad_request')) return undefined;
        throw error;
      })
      .finally(() => { if (fetching.get(id) === request) fetching.delete(id); });
    fetching.set(id, request);
  }
  return request;
}

/**
 * The fresh chat list plus the open chat when the list leaves it out (opened on demand), so a
 * reconnect does not unmount an open hidden chat. Its summary is refreshed in the background
 * and dropped when it no longer exists.
 */
function keepOpenChat(list: ConversationSummary[], current?: () => boolean): ConversationSummary[] {
  const open = shownConversationId.value;
  const held = open && !list.some((chat) => chat.id === open) ? conversationMap.value.get(open) : undefined;
  if (!held) return list;
  const stillHeld = () => (!current || current()) && conversationMap.peek().get(held.id) === held;
  rpc.call('chats.get', { id: held.id }).then((chat) => {
    if (!stillHeld()) return;
    upsertChat(chat, false, 'live');
    if (!chat.chatRef) refreshSoon(chat.id);
  }, (error: unknown) => {
    if (!stillHeld()) return;
    if (error instanceof RpcError && (error.code === 'not_found' || error.code === 'forbidden')) removeChat(held.id, held.chatRef);
  });
  return [...list, held];
}

export async function loadModels(refresh = false, current?: () => boolean): Promise<ModelInfo[]> {
  const list = await rpc.call('models.list', refresh ? { refresh: true } : undefined);
  if (!current || current()) models.value = list;
  return list;
}

// Each Electron load, including a refresh on the same port, retires the last one before session.info.
// The retained session still drives can() as before. It cannot admit a calendar or revive an old attempt.
let retireLoad: (() => void) | undefined;
function beginDesktopLoad(port: NonNullable<typeof desktopPort>) {
  retireLoad?.();
  const connection = port.peek();
  let expected = session.peek();
  let live = true;
  let stopZone: (() => void) | undefined;
  const current = () => live && !!connection && port.peek() === connection && rpc.status.peek() === 'open' && session.peek() === expected;
  const retire = () => {
    if (!live) return;
    live = false;
    stopZone?.();
    setDaySession(null);
  };
  const stop = effect(() => {
    if (!connection || port.value !== connection || rpc.status.value !== 'open' || session.value !== expected) retire();
  });
  retireLoad = () => { stop(); retire(); };
  return {
    current,
    accept(answer: typeof expected) {
      if (!current()) return false;
      expected = answer;
      return true;
    },
    admit() {
      if (!current() || !expected) return;
      const timezone = computed(() => settings.value?.profile?.timezone);
      stopZone = effect(() => setDayZone(timezone.value));
      if (can('calendar.list')) setDaySession(current);
    },
  };
}

/** Version, PC and its state (system.info): read at each connect, and by a page that shows a value which changes between. */
export async function loadSystemInfo(current?: () => boolean): Promise<void> {
  try {
    const info = await rpc.call('system.info');
    if (!current || current()) systemInfo.value = info;
  } catch { /* the last one stays */ }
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
  const attempt = desktopPort && beginDesktopLoad(desktopPort);
  const number = ++loadNumber;
  const current = () => number === loadNumber && (!attempt || attempt.current());
  if (!current()) return;
  fetching.clear();
  newEpoch(); // a (re)connect: the lines held here may carry another PC's seqs now
  const local = readsLocal(); // a phone app: chats, lines, tasks, agents and people are its local store's
  clearTimeout(retryLoad); retryLoad = undefined;
  const received = settingsReceived, came = { changes: [] as Array<() => void>, chats: new Map<string, string | undefined>() };
  try {
    const identity = await loadSession(rpc.call, (answer) => number === loadNumber && (!attempt || attempt.accept(answer)));
    if (!current()) return;
    void loadPeople(current); // F-52: people of the organisation (only when this connection may read them; a phone app's are its units')
    const follows = can('agents.follow'); // who works comes by itself (lib/follow-work.ts); an older PC is asked for it here
    const scoped = (method: MethodName) => !(follows && method === 'agents.activity') && (session.peek() === null || can(method));
    meanwhile = came;
    const snapshot = await loadSnapshots({ call: rpc.call, optional: can, scoped, finishedSince: finishedWindow(), local, boundDrafts: !!identity?.chatRefs });
    if (!current()) return;
    batch(() => {
      if (settingsReceived === received) settings.value = snapshot.settings; // else a newer state came while this one was read
      if (!local) {
        const previous = conversationMap.peek();
        conversations.value = keepOpenChat(snapshot.chats.map(({ last: _last, ...row }) => row), current); // `last` goes into the chat's list below
        allAgents.value = snapshot.agents;
        replaceTasks([snapshot.tasks, snapshot.todos, snapshot.finished ?? []], snapshot.finished !== undefined); // the one task map's one reload
        for (const change of came.changes) change();
        // Compare only after replay: the list we just read may still name the last occupant of this number.
        const next = conversationMap.peek();
        for (const [id, chat] of previous) {
          if (!next.has(id)) forgetChat(id);
          else if (next.get(id)?.chatRef !== chat.chatRef || (!chat.chatRef && !canReadLines(id))) forgetLines(id);
        }
        for (const chat of snapshot.chats) if (!chat.chatRef && next.has(chat.id) && !next.get(chat.id)?.chatRef) legacyHere(chat.id);
        for (const [id, chat] of next) {
          fetching.delete(id);
          if (!previous.has(id) && chat.chatRef && messages.has(id)) forgetLines(id);
        }
      }
      if (!follows) activity.value = snapshot.activity;
      if (snapshot.accounts) accounts.value = snapshot.accounts;
      if (snapshot.usage) usage.value = snapshot.usage;
      if (identity && identity === session.peek()) seedDrafts(snapshot); // into the drafts themselves (composer/draft.ts): a draft changed on this page wins
      loadError.value = null;
      loadFailures = 0;
      loaded.value = true;
      cachedAt.value = null;
    });
    // The Tasks page's calendar window (lib/day-store.ts; only what this connection may read).
    if (!current()) return;
    if (attempt) attempt.admit();
    else void loadDay(undefined, { tz: settings.peek()?.profile?.timezone }); // the shown settings: a newer state may have come during the load
    const open = shownConversationId.value;
    if (open && conversationMap.peek().has(open) && messages.has(open) && canReadLines(open)) refreshSoon(open); // none in a phone app (chat-lines.ts)
    putNewest(snapshot.chats, came.chats);
    void loadSystemInfo(current);
    // The model catalog every picker and model name reads (models.updated keeps it fresh between connects).
    if (can('models.list')) void loadModels(false, current).catch(() => undefined);
  } catch (error) {
    if (!current()) return;
    loadError.value = error instanceof Error ? error.message : 'Could not load data.';
    if (rpc.status.peek() === 'open') retryLoad = setTimeout(() => {
      if (!current()) return;
      retryLoad = undefined;
      if (rpc.status.peek() === 'open') void loadAll();
    }, againIn(++loadFailures, PACE.page));
  } finally {
    if (meanwhile === came) meanwhile = undefined; // a newer load holds its own
  }
}

// ------------------------------------------------------------------ settings helpers

let unanswered = 0; // this page's settings changes the PC has not answered yet
let settingsReceived = 0; // states taken from events and answers: a load that began before one does not undo it

/** The PC's settings, from an event or an answer. Never over a newer change of this page that is still on its way: an older
 *  state would show again for a moment, and the next step (a column divider's arrow key) would start from it (07.12.2026).
 *  It is kept as `missed`: when the change fails, the page falls back to it, not to what it showed before. */
export function receiveSettings(next: Settings): void {
  if (unanswered) { missed = next; return; }
  missed = undefined;
  settings.value = next;
  settingsReceived++;
}
let missed: Settings | undefined;

/** A change over what is there, as the PC merges it (runtime/settings/validate.ts): objects into each other, a list or a value replaces. */
function changed(base: unknown, patch: unknown): unknown {
  const plain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!plain(base) || !plain(patch)) return patch;
  return { ...base, ...Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, changed(base[key], value)])) };
}

/** Optimistic settings change (local first, then persisted; reverts on error). */
export async function updateSettings(patch: SettingsPatch): Promise<void> {
  const before = settings.value;
  if (before) settings.value = changed(before, patch) as Settings;
  unanswered++;
  let saved: Settings;
  try {
    saved = await rpc.call('settings.update', patch);
  } catch (error) {
    settings.value = missed ?? before;
    if (missed) settingsReceived++; // a load that began before it does not undo it
    throw error;
  } finally {
    unanswered--;
  }
  receiveSettings(saved);
}

export const updatePreferences = (patch: Partial<Preferences>): Promise<void> => updateSettings({ preferences: patch });

export const preferences = computed<Preferences>(() => settings.value?.preferences ?? {
  theme: 'system', sidebarOpen: true, sidebarWidth: 288,
  workspaceOpen: false, workspaceWidth: 360, enterSends: true, openAtLogin: false, keepPcAwake: true, navOrder: [],
});

/** Whether Enter itself sends here; Shift+Enter stays a line break. */
export const enterSendsHere = (): boolean => preferences.value.enterSends && !isMobile.value;
