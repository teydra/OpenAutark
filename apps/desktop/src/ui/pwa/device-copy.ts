// This device's copy of what the app last showed – ONE module, one IndexedDB record family (pwa/idb.ts), one version number,
// one restore at start, one "keep current" watcher and one handler for 4403 (Einfach-Runde 29.11.2026: before, the app snapshot
// (offline-cache.ts, Sicher-Runde 19.11.2026 D1/D2), each chat's lines (chat-copies.ts) and the task details (tasks/task-cache.ts)
// each had their own restore, their own watcher and their own 4403 rule). On a phone or in a browser it keeps
//  - the app snapshot (key `offline-bound-v2`): the frame and everything store.loadAll loaded – the session, settings, chats list (rows
//    without any line: a chat's lines are its own copy), agents, the tasks (the window's one task map, lib/task-map.ts: all
//    open work and to-dos and the newest TASKS_KEEP others), accounts and their last usage readings, drafts, the PC's system info and the calendar window;
//  - each chat's lines (key `chat-lines:<id>`; owner: "eine Datei von dem Chat auf jedem Endgerät … der User klickt
//    drauf und innerhalb von Millisekunden ist der ganze Chat da"), never a line on its way (the outbox holds those).
// At the next start, before a PC answers, the snapshot and the chats come back (store `cachedAt` marks the data as
// the copy; the status line says "as of 14:02" – shell/connection-line.ts – until a live load replaces it; a chat's lines go back
// into store.ts restoreList and are replaced by the PC's page). A cold start without a PC opens the whole app with its last data.
// Written only from live data (loaded, not from the copy, the connection open, nothing refused): the snapshot once a moment after
// the first live load (31.12.2026: a write begun while a browser reloads or closes the page is lost, and a start offline without
// a session shows nothing, not even a task that waits), once when the page
// goes to the background (Android may end the process there) and once when the connection goes (a phone put away after its
// PC went offline hides with nothing live to write), and only when something it keeps changed since the last write; a chat's
// lines a moment after they changed (gathered for WRITE_AFTER_MS) and when the page hides. A phone a PC removed (4403) drops
// everything and writes nothing.
// phone-local 02.12.2026 – one store in a phone app: there the chats, their lines, the tasks, the agents and the people are the
// units of its window (pwa/units.ts), which the page reads (pwa/local-page.ts) – so this copy keeps only what no unit carries
// (the session, settings, the PC's system info, accounts, usage, drafts, the calendar window, and the people where it holds none: a member's phone): no chat list, no agents, no tasks and no
// chat lines are written there, the restore at start reads the units into the page (and the rest from the snapshot), and the
// 4403 handler forgets the units with everything else. A browser outside a phone app keeps its copy as before.
// The ticks shown on the person's lines (lib/kept-ticks.ts) are read before the lines come back, so a confirmed line has its two
// ticks in the first picture; the 4403 handler forgets them too.
// Owns: the copy's shapes and their check on reading, applying them to the signals and keeping them current. Never: holds tokens
// or secret values (settings and accounts carry secret ids only; a line that waits for a PC is the outbox's), files (profile pictures: kept-pictures.ts; a phone's chat files: kept-files.ts), who works
// (agent.activity is live only: an offline phone never shows "working" from an old copy), or writes while the shown data is
// the copy itself, or runs in the desktop window (its runtime is local).

import { batch, effect } from '@preact/signals';
import { beginListRestore } from '../lib/chat-lines.ts';
import { chatTarget } from '../lib/chat-target.ts';
import type { SessionInfo } from '../../shared/api/methods.ts';
import type { Attachment, ConversationSummary, Message } from '../../shared/model/chat.ts';
import { chatRefOf } from '../../shared/model/chat-ref.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { Person } from '../../shared/model/people.ts';
import type { Account, UsageSummary } from '../../shared/model/providers.ts';
import type { Settings, SystemInfo } from '../../shared/model/system.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { calendarWindow } from '../lib/day-store.ts';
import type { CalendarWindow } from '../lib/day-store.ts';
import { forgetTicks, readTicks } from '../lib/kept-ticks.ts';
import { pickedScope } from '../lib/local-file-store.ts';
import { people, peopleRead, peopleToKeep, restorePeople } from '../lib/people.ts';
import { rpc } from '../lib/rpc.ts';
import { session } from '../lib/session.ts';
import {
  accounts, allAgents, cachedAt, conversations, isSending, loaded, messages, onListChange,
  restoreList, settings, systemInfo, usage,
} from '../lib/store.ts';
import { heldTasks, replaceTasks, taskRows } from '../lib/task-map.ts';
import { draftScope, heldDrafts, seedDrafts } from '../chat/composer/draft.ts';
import { readLocal, readsLocal } from '../lib/local-store.ts';
import { localPage, type LocalPage } from './local-page.ts';
import { watchFileLines } from './file-lines.ts';
import { forgetFiles } from './kept-files.ts';
import { forgetPictures } from './kept-pictures.ts';
import { onPhoneLink } from './phone-link.ts';
import { idbDeleteIf, idbEntries, idbGet, idbSet, idbSweep } from './idb.ts';
import { holdsCopies, marked, ownRow } from './pairing.ts';

/** Bumped when any shape changes: an older record is then not used (and is removed). 5: Einfach-Runde 2 (30.11.2026) – one task
 *  list (4: one agent list; drafts are the fields' own; 3: Einfach-Runde 29.11.2026 – one version for all three kinds, list rows without a preview
 *  copy, task details in the snapshot; 2: Quests round 20.11.2026). */
export const COPY_VERSION = 5;
/** The snapshot's IndexedDB key (the store also holds the record widget's unsent takes and the outbox). */
// Don't overwrite a legacy snapshot: its draft fields have no reliable author. The frame can still start offline.
const LEGACY_APP_KEY = 'offline';
const SCOPED_APP_KEY = 'offline-scoped';
export const APP_KEY = 'offline-bound-v2';
export const CHAT_PREFIX = 'chat-lines:';
/** The finished tasks kept in the snapshot besides all open work (newest first). */
export const TASKS_KEEP = 100;
const WRITE_AFTER_MS = 1_000;

export interface AppCopy {
  v: typeof COPY_VERSION;
  /** When it was written (the data was live then). */
  at: number;
  session: SessionInfo | null;
  /** The pairing it was written for (lib/local-file-store.ts pickedScope); '' in a copy from before. */
  scope: string;
  settings: Settings | null;
  systemInfo: SystemInfo | null;
  conversations: ConversationSummary[];
  /** Every agent, archived ones too (store.ts allAgents). */
  agents: Agent[];
  /** The rows of the one task map (lib/task-map.ts heldTasks): a quest's steps are rows of their own. */
  tasks: TaskView[];
  accounts: Account[];
  /** The plans' last readings (shell/QuotaRail.tsx): without them every plan vanished at a start without a PC. */
  usage: UsageSummary[];
  /** The people of the company as last loaded (lib/people.ts); none where a phone app's local store holds them. */
  people: Person[];
  /** The chats' drafts as their fields held them (composer/draft.ts heldDrafts), in ui.state's shape. */
  draftScope?: string;
  drafts: Record<string, string>;
  draftRefs?: Record<string, string>;
  secretDrafts: Record<string, string[]>;
  draftFiles: Record<string, Attachment[]>;
  calendarWindow: CalendarWindow | null;
}

export interface ChatCopy {
  /** Sampled with the list, not inferred from the address on restore. */
  chatRef: string;
  v: typeof COPY_VERSION;
  /** When it was written. */
  at: number;
  list: Message[];
}

/** What the signals hold now, as a snapshot written at `at`. */
export function currentCopy(at: number): AppCopy {
  const local = readsLocal(); // a phone app: its chats, agents and tasks are its units, never copied
  return {
    v: COPY_VERSION, at,
    session: session.peek(), scope: pickedScope(), settings: settings.peek(), systemInfo: systemInfo.peek(),
    conversations: local ? [] : conversations.peek(), agents: local ? [] : allAgents.peek(),
    tasks: local ? [] : heldTasks(TASKS_KEEP), accounts: accounts.peek(), usage: usage.peek(), people: peopleToKeep(),
    draftScope: draftScope(), ...heldDrafts(), calendarWindow: calendarWindow.peek(),
  };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const list = <T>(value: unknown): T[] => (Array.isArray(value) ? value as T[] : []);
const record = <T>(value: unknown): Record<string, T> => (isObject(value) ? value as Record<string, T> : {});

function readSession(value: unknown): SessionInfo | null {
  if (!isObject(value)) return null;
  const kind = value.kind;
  return (kind === 'owner' || kind === 'device' || kind === 'person') && Array.isArray(value.allowedMethods)
    ? value as unknown as SessionInfo : null;
}

function readWindow(value: unknown): CalendarWindow | null {
  if (!isObject(value) || typeof value.from !== 'number' || typeof value.to !== 'number') return null;
  return isObject(value.list) && Array.isArray(value.list.events) ? value as unknown as CalendarWindow : null;
}

/** A stored value as the snapshot, or null when it is none of this version (missing parts read as empty). */
export function readAppCopy(value: unknown): AppCopy | null {
  if (!isObject(value) || value.v !== COPY_VERSION || typeof value.at !== 'number' || !Number.isFinite(value.at)) return null;
  return {
    v: COPY_VERSION, at: value.at,
    session: readSession(value.session), scope: typeof value.scope === 'string' ? value.scope : '',
    settings: isObject(value.settings) ? value.settings as unknown as Settings : null,
    systemInfo: isObject(value.systemInfo) ? value.systemInfo as unknown as SystemInfo : null,
    conversations: list<ConversationSummary>(value.conversations).map((chat) => (chat?.chatRef ? chat : { ...chat, chatRef: chatRefOf(String(chat?.id), Number(chat?.createdAt)) })), // a copy from before 0.3.76
    agents: list(value.agents),
    tasks: list<TaskView>(value.tasks).filter((task) => isObject(task) && typeof task.id === 'string' && typeof task.rev === 'number'),
    accounts: list(value.accounts),
    usage: list<UsageSummary>(value.usage).filter((entry) => isObject(entry) && typeof entry.accountId === 'string' && typeof entry.label === 'string'),
    people: list<Person>(value.people).filter((person) => isObject(person) && typeof person.id === 'string' && typeof person.name === 'string' && isObject(person.avatar)),
    draftScope: typeof value.draftScope === 'string' ? value.draftScope : undefined,
    draftRefs: isObject(value.draftRefs) ? record<string>(value.draftRefs) : undefined,
    drafts: record(value.drafts), secretDrafts: record(value.secretDrafts), draftFiles: record(value.draftFiles),
    calendarWindow: readWindow(value.calendarWindow),
  };
}

const isLine = (value: unknown): value is Message => {
  const line = value as Partial<Message> | null;
  return !!line && typeof line.id === 'string' && typeof line.conversationId === 'string' && typeof line.seq === 'number' && typeof line.createdAt === 'number';
};

/** A stored value as a chat's copy (its unusable lines and any line on its way left out), or null when it is none of this version. */
export function readChatCopy(value: unknown): ChatCopy | null {
  const copy = value as Partial<ChatCopy> | null;
  if (!copy || copy.v !== COPY_VERSION || typeof copy.at !== 'number' || !Array.isArray(copy.list)) return null;
  if (typeof copy.chatRef !== 'string' || !copy.chatRef) return null;
  return { v: COPY_VERSION, at: copy.at, chatRef: copy.chatRef, list: copy.list.filter(isLine).filter((line) => !isSending(line)) };
}

/** Whether the copy may show: always before a PC said who this is, then only the same pairing's (an older copy names no scope: its ids decide). */
function isOwn(copy: AppCopy | null): boolean {
  const live = session.peek(), kept = copy?.session;
  if (!live) return true;
  if (!copy || !kept) return false;
  if (copy.scope) return copy.scope === pickedScope();
  return kept.kind === live.kind && kept.person?.id === live.person?.id && (live.kind === 'owner' || (!!live.device && kept.device === live.device));
}

/** Shows the snapshot – only while nothing live is loaded (a live load that came first wins). True when applied. */
export function applyCopy(copy: AppCopy): boolean {
  if (loaded.peek() || !isOwn(copy)) return false;
  // session.info may have answered before the copy was read, and the socket died before the rest came: the answer's own object
  // stays (another one would strand queued uploads), like the settings and people that came with it; the copy fills the rest.
  const live = session.peek();
  batch(() => {
    if (!live) session.value = copy.session;
    settings.value = (live && settings.peek()) ?? copy.settings;
    systemInfo.value = (live && systemInfo.peek()) ?? copy.systemInfo;
    if (!readsLocal()) { // a phone app's are its units (pwa/local-page.ts)
      // A chat an event brought while the copy was read stays: its number may have been another chat's before, or the chat had another number.
      const here = conversations.peek(), ids = new Set(here.map((row) => row.id)), refs = new Set(here.map((row) => row.chatRef));
      const kept = copy.conversations.filter((row) => !ids.has(row.id) && !(row.chatRef && refs.has(row.chatRef)));
      conversations.value = [...kept.map(({ last: _last, ...row }) => row), ...here]; // a copy of an older shape may carry a line; its lines are the chats'
      allAgents.value = copy.agents;
      replaceTasks([copy.tasks], false);
    }
    accounts.value = copy.accounts;
    usage.value = copy.usage;
    if (!live || !peopleRead.peek()) restorePeople(copy.people);
    // Older snapshots mixed people's fields. Never attribute one to whoever opens this page next.
    if (copy.scope && copy.scope === pickedScope() && copy.draftScope && copy.draftScope === draftScope() && copy.draftRefs) seedDrafts(copy); // a draft changed on this page meanwhile stays
    calendarWindow.value = copy.calendarWindow;
    cachedAt.value = copy.at;
    loaded.value = true;
  });
  return true;
}

/** The storage underneath (IndexedDB in the page, a map in tests). */
export interface CopyStore {
  readApp(): Promise<unknown>;
  readChats(): Promise<Array<[string, unknown]>>;
  writeApp(copy: AppCopy): Promise<void>;
  writeChat(conversationId: string, copy: ChatCopy): Promise<void>;
  removeChat(conversationId: string, expected?: { legacy: true } | { chatRef: string }): Promise<void>;
  /** Everything this device kept (a removed device). */
  forget(): Promise<void>;
}

export const idbCopyStore: CopyStore = { // 24.12.2026: only this page's pairing reads its snapshot, and a tab of an earlier pairing writes nothing more (pairing.ts)
  readApp: async () => ownRow((await idbGet<unknown>(APP_KEY)) ?? await idbGet<unknown>(SCOPED_APP_KEY) ?? await idbGet<unknown>(LEGACY_APP_KEY)),
  readChats: async () => (await idbEntries(CHAT_PREFIX)).filter(([, row]) => ownRow(row) !== undefined),
  writeApp: async (copy) => { if (holdsCopies()) await idbSet(APP_KEY, marked(copy), holdsCopies); },
  writeChat: async (id, copy) => { if (holdsCopies()) await idbSet(CHAT_PREFIX + id, marked(copy), holdsCopies); },
  removeChat: async (id, expected) => {
    if (!holdsCopies()) return;
    await idbDeleteIf(CHAT_PREFIX + id, (row) => {
      if (!holdsCopies() || ownRow(row) === undefined) return false;
      if (!expected) return true;
      const current = readChatCopy(row);
      return 'legacy' in expected ? !current : current?.chatRef === expected.chatRef;
    });
  },
  // Side by side: one that fails leaves nothing of the others. Recheck inside each
  // transaction too: the pairing may have changed while waiting for storage.
  forget: async () => {
    if (!holdsCopies()) return;
    await Promise.all([
      ...[LEGACY_APP_KEY, SCOPED_APP_KEY, APP_KEY].map((key) => idbDeleteIf(key, holdsCopies)),
      idbSweep(CHAT_PREFIX, holdsCopies), forgetPictures(), forgetFiles(holdsCopies), forgetTicks(),
    ]);
  },
};

// Do not flush a summary over an unread history, even on pagehide. A flush that
// came first takes the merged list as soon as the read finishes.
const waiting = new WeakMap<CopyStore, Set<() => void>>();

/**
 * At start (main.tsx, before a PC answers): the snapshot and the chats written last come back into the store, never over what is
 * a live page. A late read fills in behind a live summary of the same chat. A record of another version is removed.
 * Never throws. Returns what came back.
 * In a phone app `shown` is called as soon as the first screen stands (24.12.2026: the page draws then; the rest follows).
 */
export async function restoreDeviceCopy(store: CopyStore = idbCopyStore, phone: LocalPage | undefined = localPage(), shown?: () => void): Promise<{ app: boolean; chats: number }> {
  if (phone) { // a phone app: the page reads its units – the snapshot brings only the rest
    readLocal();
    if (onPhoneLink()) watchFileLines(phone); // before the page takes a change itself: a deletion is looked up in the lists as they were
    let app = false;
    const along = store.readApp().then(readAppCopy, () => null).then((copy) => () => { app = copy !== null && applyCopy(copy); });
    const chats = await readTicks().then(() => phone.start({ along, shown })).catch(() => 0);
    void store.readChats().then((old) => {
      for (const [key, row] of old) {
        const copy = readChatCopy(row);
        void store.removeChat(key.slice(CHAT_PREFIX.length), copy ? { chatRef: copy.chatRef } : { legacy: true }).catch(() => undefined);
      }
    }, () => undefined); // a browser's chat copies: the units hold the lines
    return { app, chats };
  }
  const end = beginListRestore((id) => chatTarget(id)?.chatRef);
  const flushes = new Set<() => void>();
  waiting.set(store, flushes);
  try { return await restoreBrowser(store); } finally {
    end();
    waiting.delete(store);
    for (const flush of flushes) flush();
  }
}

async function restoreBrowser(store: CopyStore): Promise<{ app: boolean; chats: number }> {
  const [app, entries] = await Promise.all([
    store.readApp().then(readAppCopy, () => null),
    store.readChats().catch(() => [] as Array<[string, unknown]>),
    readTicks(),
  ]);
  if (!waiting.has(store) || rpc.refused.peek() === 4403 || !holdsCopies()) return { app: false, chats: 0 };
  const copies: Array<[string, ChatCopy]> = [];
  for (const [key, value] of entries) {
    if (!key.startsWith(CHAT_PREFIX)) continue;
    const copy = readChatCopy(value);
    if (!copy) void store.removeChat(key.slice(CHAT_PREFIX.length), { legacy: true }).catch(() => undefined);
    else if (copy.list.length) copies.push([key.slice(CHAT_PREFIX.length), copy]);
  }
  if (!isOwn(app)) return { app: false, chats: 0 }; // another pairing is live: its page gets no line of this copy either
  // The snapshot and each chat are written separately. Use the actual, possibly newer
  // summaries on this page and never give a reused number its predecessor's lines.
  return batch(() => {
    const applied = app ? applyCopy(app) : false;
    let chats = 0;
    for (const [id, copy] of copies) {
      if (chatTarget(id)?.chatRef !== copy.chatRef) continue;
      const lines = copy.list.filter((line) => line.conversationId === id);
      if (!lines.length) continue;
      if (restoreList(id, lines, copy.chatRef)) chats++;
    }
    return { app: applied, chats };
  });
}

export interface KeepOptions {
  store?: CopyStore;
  now?: () => number;
  /** A phone app's store, forgotten with everything else on 4403. */
  phone?: LocalPage;
}

/** Keeps the copy current: the live data's changes are gathered and written a moment after the first live load, when the page goes
 *  to the background or the connection goes (the snapshot) or a moment after (a chat's lines); everything is dropped when a PC removed this device (4403). Returns the stop. */
export function keepDeviceCopy(options: KeepOptions = {}): () => void {
  const store = options.store ?? idbCopyStore;
  const now = options.now ?? Date.now;
  const phone = 'phone' in options ? options.phone : localPage();
  const local = readsLocal(); // a phone app: no lists and no chat lines in the copy (they are its units)
  let changed = false;
  const dirty = new Map<string, string | undefined>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Set once per page: its first snapshot does not wait for the page to be left. */
  let first: ReturnType<typeof setTimeout> | undefined;
  const removed = () => rpc.refused.peek() === 4403;
  /** What shows was loaded from a PC, not from the copy, and no PC has removed this device. */
  const fromPc = () => loaded.peek() && cachedAt.peek() === null && !removed();

  /** One write of the snapshot: what changed while the connection was open. */
  const saveApp = () => {
    if (!changed || !fromPc()) return;
    changed = false;
    void store.writeApp(currentCopy(now())).catch(() => { changed = true; });
  };
  /** Each changed chat once, as its list stands now (an emptied or forgotten chat loses its copy). */
  const flushChats = () => {
    clearTimeout(timer);
    timer = undefined;
    if (removed()) { dirty.clear(); return; }
    const pending = waiting.get(store);
    if (pending) { pending.add(flushChats); return; }
    for (const [id, chatRef] of [...dirty]) {
      dirty.delete(id);
      const all = messages.get(id)?.peek();
      const lines = all?.filter((line) => !isSending(line));
      if (all?.length && !lines?.length) continue; // only a line on its way: the copy on disk stays
      if (!chatRef || (lines?.length && chatTarget(id)?.chatRef !== chatRef)) continue;
      const done = lines?.length ? store.writeChat(id, { v: COPY_VERSION, at: now(), chatRef, list: lines }) : store.removeChat(id, { chatRef });
      void done.catch(() => undefined);
    }
  };

  const stopData = effect(() => {
    void [session.value, settings.value, systemInfo.value, accounts.value, usage.value, people.value, heldDrafts(), calendarWindow.value, loaded.value, cachedAt.value, rpc.status.value];
    if (!local) void [conversations.value, allAgents.value, taskRows.value];
    if (fromPc() && rpc.status.peek() === 'open') { changed = true; first ??= setTimeout(saveApp, WRITE_AFTER_MS); }
    else saveApp(); // the connection went: the PC's last data is kept now – a phone put away after that has nothing new to write
  });
  const stopLines = local ? () => undefined : onListChange((id) => {
    dirty.set(id, chatTarget(id)?.chatRef);
    timer ??= setTimeout(flushChats, WRITE_AFTER_MS);
  });
  // The one handler for a removed device: everything goes, nothing is written until a PC answers again.
  const stopRemoved = effect(() => {
    if (rpc.refused.value !== 4403) return;
    changed = false;
    dirty.clear();
    waiting.delete(store);
    if (!holdsCopies()) return;
    void store.forget().catch(() => undefined);
    void phone?.forget().catch(() => undefined); // the units of the window too, and their first screen: one store
  });
  const hidden = () => { if (document.visibilityState === 'hidden') leave(); };
  const leave = () => { saveApp(); flushChats(); void phone?.leave(); };
  const page = typeof document !== 'undefined' && typeof window !== 'undefined';
  if (page) { document.addEventListener('visibilitychange', hidden); window.addEventListener('pagehide', leave); }
  return () => {
    waiting.get(store)?.delete(flushChats);
    clearTimeout(timer);
    clearTimeout(first);
    stopData();
    stopLines();
    stopRemoved();
    if (page) { document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', leave); }
  };
}
