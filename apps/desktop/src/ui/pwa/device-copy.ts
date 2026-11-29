// This device's copy of what the app last showed – ONE module, one IndexedDB record family (pwa/idb.ts), one version number,
// one restore at start, one "keep current" watcher and one handler for 4403 (Einfach-Runde 29.11.2026: before, the app snapshot
// (offline-cache.ts, Sicher-Runde 19.11.2026 D1/D2), each chat's lines (chat-copies.ts) and the task details (tasks/task-cache.ts)
// each had their own restore, their own watcher and their own 4403 rule). On a phone or in a browser it keeps
//  - the app snapshot (key `offline`): the frame and everything store.loadAll loaded – the session, settings, chats list (rows
//    without any line: a chat's lines are its own copy), agents, to-dos, the open tasks (quests with their to-dos), activity,
//    accounts, drafts, the PC's system info and the calendar window – plus the task details task-cache holds (the newest TASKS_KEEP);
//  - each chat's newest KEEP lines (key `chat-lines:<id>`; owner: "eine Datei von dem Chat auf jedem Endgerät … der User klickt
//    drauf und innerhalb von Millisekunden ist der ganze Chat da"), never a line on its way (the outbox holds those).
// At the next start, before a PC answers, the snapshot and the 40 chats written last come back (store `cachedAt` marks the data as
// the copy; the status line says "as of 14:02" – shell/connection-line.ts – until a live load replaces it; a chat's lines go back
// into store.ts restoreList and are replaced by the PC's page). A cold start without a PC opens the whole app with its last data.
// Written only from live data (loaded, not from the copy, the connection open, nothing refused): the snapshot once when the page
// goes to the background (Android may end the process there) and once when the connection goes (a phone put away after its
// PC went offline hides with nothing live to write), and only when something it keeps changed since the last write – agents'
// activity changes on every step, so it is never written while the page is in use; a chat's lines a moment after they changed
// (gathered for WRITE_AFTER_MS) and when the page hides. A phone a PC removed (4403) drops everything and writes nothing.
// Owns: the copy's shapes and their check on reading, applying them to the signals and keeping them current. Never: holds tokens
// or secret values (settings and accounts carry secret ids only; a line that waits for a PC is the outbox's), files, or writes
// while the shown data is the copy itself, or runs in the desktop window (its runtime is local).

import { batch, effect } from '@preact/signals';
import type { SessionInfo } from '../../shared/api/methods.ts';
import type { Attachment, ConversationSummary, Message } from '../../shared/model/chat.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { Account } from '../../shared/model/providers.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import type { Settings, SystemInfo } from '../../shared/model/system.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { calendarWindow } from '../lib/day-store.ts';
import type { CalendarWindow } from '../lib/day-store.ts';
import { rpc } from '../lib/rpc.ts';
import { session } from '../lib/session.ts';
import {
  accounts, activity, agents, archivedAgents, cachedAt, conversations, draftFiles, drafts, isSending, loaded, messages, onListChange,
  restoreList, secretDrafts, settings, systemInfo, tasks, todos,
} from '../lib/store.ts';
import { heldTasks, seedTasks, taskChanges } from '../tasks/task-cache.ts';
import { idbDelete, idbEntries, idbGet, idbSet, idbSweep } from './idb.ts';

/** Bumped when any shape changes: an older record is then not used (and is removed). 3: Einfach-Runde 29.11.2026 – one version
 *  for all three kinds, list rows without a preview copy, task details in the snapshot (2: Quests round 20.11.2026). */
export const COPY_VERSION = 3;
/** The snapshot's IndexedDB key (the store also holds the record widget's unsent takes and the outbox). */
export const APP_KEY = 'offline';
export const CHAT_PREFIX = 'chat-lines:';
/** The newest lines kept per chat (the PC's page is as long). */
export const KEEP = 60;
/** At start the chats written to last come back; the others load when opened. */
export const RESTORE_MAX = 40;
/** The task details kept in the snapshot (newest first). */
export const TASKS_KEEP = 100;
const WRITE_AFTER_MS = 1_000;

export interface AppCopy {
  v: typeof COPY_VERSION;
  /** When it was written (the data was live then). */
  at: number;
  session: SessionInfo | null;
  settings: Settings | null;
  systemInfo: SystemInfo | null;
  conversations: ConversationSummary[];
  agents: Agent[];
  archivedAgents: Agent[];
  todos: TaskView[];
  tasks: TaskView[];
  /** The details task-cache holds (tasks of any status that a view opened). */
  taskViews: TaskView[];
  activity: AgentActivity[];
  accounts: Account[];
  drafts: Record<string, string>;
  secretDrafts: Record<string, string[]>;
  draftFiles: Record<string, Attachment[]>;
  calendarWindow: CalendarWindow | null;
}

export interface ChatCopy {
  v: typeof COPY_VERSION;
  /** When it was written. */
  at: number;
  list: Message[];
}

/** What the signals hold now, as a snapshot written at `at`. */
export function currentCopy(at: number): AppCopy {
  return {
    v: COPY_VERSION, at,
    session: session.peek(), settings: settings.peek(), systemInfo: systemInfo.peek(),
    conversations: conversations.peek(), agents: agents.peek(), archivedAgents: archivedAgents.peek(),
    todos: todos.peek(), tasks: tasks.peek(), taskViews: heldTasks(TASKS_KEEP), activity: activity.peek(), accounts: accounts.peek(),
    drafts: drafts.peek(), secretDrafts: secretDrafts.peek(), draftFiles: draftFiles.peek(),
    calendarWindow: calendarWindow.peek(),
  };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const list = <T>(value: unknown): T[] => (Array.isArray(value) ? value as T[] : []);
const record = <T>(value: unknown): Record<string, T> => (isObject(value) ? value as Record<string, T> : {});

function readSession(value: unknown): SessionInfo | null {
  if (!isObject(value)) return null;
  const kind = value.kind;
  return (kind === 'owner' || kind === 'device' || kind === 'person') && Array.isArray(value.allowedMethods) && Array.isArray(value.capabilities)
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
    session: readSession(value.session),
    settings: isObject(value.settings) ? value.settings as unknown as Settings : null,
    systemInfo: isObject(value.systemInfo) ? value.systemInfo as unknown as SystemInfo : null,
    conversations: list(value.conversations), agents: list(value.agents), archivedAgents: list(value.archivedAgents),
    todos: list(value.todos), tasks: list(value.tasks), taskViews: list<TaskView>(value.taskViews).filter((view) => isObject(view) && typeof view.id === 'string'),
    activity: list(value.activity), accounts: list(value.accounts),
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
  return { v: COPY_VERSION, at: copy.at, list: copy.list.filter(isLine).filter((line) => !isSending(line)) };
}

/** Shows the snapshot – only while nothing live is loaded (a live load that came first wins). True when applied. */
export function applyCopy(copy: AppCopy): boolean {
  if (loaded.peek()) return false;
  batch(() => {
    session.value = copy.session;
    settings.value = copy.settings;
    systemInfo.value = copy.systemInfo;
    conversations.value = copy.conversations.map(({ last: _last, ...row }) => row); // a copy of an older shape may carry a line; its lines are the chats'
    agents.value = copy.agents;
    archivedAgents.value = copy.archivedAgents;
    todos.value = copy.todos;
    tasks.value = copy.tasks;
    activity.value = copy.activity;
    accounts.value = copy.accounts;
    drafts.value = { ...copy.drafts, ...drafts.peek() };
    secretDrafts.value = { ...copy.secretDrafts, ...secretDrafts.peek() };
    draftFiles.value = { ...copy.draftFiles, ...draftFiles.peek() };
    calendarWindow.value = copy.calendarWindow;
    cachedAt.value = copy.at;
    loaded.value = true;
  });
  seedTasks(copy.taskViews);
  return true;
}

/** The storage underneath (IndexedDB in the page, a map in tests). */
export interface CopyStore {
  readApp(): Promise<unknown>;
  readChats(): Promise<Array<[string, unknown]>>;
  writeApp(copy: AppCopy): Promise<void>;
  writeChat(conversationId: string, copy: ChatCopy): Promise<void>;
  removeChat(conversationId: string): Promise<void>;
  /** Everything this device kept (a removed device). */
  forget(): Promise<void>;
}

export const idbCopyStore: CopyStore = {
  readApp: () => idbGet<unknown>(APP_KEY),
  readChats: () => idbEntries(CHAT_PREFIX),
  writeApp: (copy) => idbSet(APP_KEY, copy),
  writeChat: (id, copy) => idbSet(CHAT_PREFIX + id, copy),
  removeChat: (id) => idbDelete(CHAT_PREFIX + id),
  forget: async () => { await idbDelete(APP_KEY); await idbSweep(CHAT_PREFIX, () => true); },
};

/**
 * At start (main.tsx, before a PC answers): the snapshot and the chats written last come back into the store, never over what is
 * live or a chat's list that has lines. A record of another version is removed. Never throws. Returns what came back.
 */
export async function restoreDeviceCopy(store: CopyStore = idbCopyStore): Promise<{ app: boolean; chats: number }> {
  const [app, entries] = await Promise.all([
    store.readApp().then(readAppCopy, () => null),
    store.readChats().catch(() => [] as Array<[string, unknown]>),
  ]);
  const copies: Array<[string, ChatCopy]> = [];
  for (const [key, value] of entries) {
    if (!key.startsWith(CHAT_PREFIX)) continue;
    const copy = readChatCopy(value);
    if (!copy) void store.removeChat(key.slice(CHAT_PREFIX.length)).catch(() => undefined);
    else if (copy.list.length) copies.push([key.slice(CHAT_PREFIX.length), copy]);
  }
  copies.sort((a, b) => b[1].at - a[1].at);
  const kept = copies.slice(0, RESTORE_MAX);
  for (const [id, copy] of kept) restoreList(id, copy.list);
  return { app: app ? applyCopy(app) : false, chats: kept.length };
}

export interface KeepOptions {
  store?: CopyStore;
  now?: () => number;
}

/** Keeps the copy current: the live data's changes are gathered and written when the page goes to the background or the connection
 *  goes (the snapshot) or a moment after (a chat's lines); everything is dropped when a PC removed this device (4403). Returns the stop. */
export function keepDeviceCopy(options: KeepOptions = {}): () => void {
  const store = options.store ?? idbCopyStore;
  const now = options.now ?? Date.now;
  let changed = false;
  const dirty = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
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
    for (const id of [...dirty]) {
      dirty.delete(id);
      const all = messages.get(id)?.peek();
      const lines = all?.filter((line) => !isSending(line));
      if (all?.length && !lines?.length) continue; // only a line on its way: the copy on disk stays
      const done = lines?.length ? store.writeChat(id, { v: COPY_VERSION, at: now(), list: lines.slice(-KEEP) }) : store.removeChat(id);
      void done.catch(() => undefined);
    }
  };

  const stopData = effect(() => {
    void [session.value, settings.value, systemInfo.value, conversations.value, agents.value, archivedAgents.value, todos.value,
      tasks.value, taskChanges.value, activity.value, accounts.value, drafts.value, secretDrafts.value, draftFiles.value, calendarWindow.value,
      loaded.value, cachedAt.value, rpc.status.value];
    if (fromPc() && rpc.status.peek() === 'open') changed = true;
    else saveApp(); // the connection went: the PC's last data is kept now – a phone put away after that has nothing new to write
  });
  const stopLines = onListChange((id) => {
    dirty.add(id);
    timer ??= setTimeout(flushChats, WRITE_AFTER_MS);
  });
  // The one handler for a removed device: everything goes, nothing is written until a PC answers again.
  const stopRemoved = effect(() => {
    if (rpc.refused.value !== 4403) return;
    changed = false;
    dirty.clear();
    void store.forget().catch(() => undefined);
  });
  const hidden = () => { if (document.visibilityState === 'hidden') leave(); };
  const leave = () => { saveApp(); flushChats(); };
  const page = typeof document !== 'undefined' && typeof window !== 'undefined';
  if (page) { document.addEventListener('visibilitychange', hidden); window.addEventListener('pagehide', leave); }
  return () => {
    clearTimeout(timer);
    stopData();
    stopLines();
    stopRemoved();
    if (page) { document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', leave); }
  };
}
