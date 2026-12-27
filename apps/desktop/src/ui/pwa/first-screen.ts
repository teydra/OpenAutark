// The phone's first screen (24.12.2026, the person: the app was stopped, opened in flight mode, a chat tapped – a black screen
// that loads; its last version "must be there in a millisecond"). The phone's store grows with every line, and reading all of
// it before anything shows takes longer every week. So two kinds of small rows say what a start shows first, whatever the
// store holds: `first:list` – the chat list with each chat's preview line, and the open "for you" tasks its first row counts –
// and `first:chat/<id>` – the ids of a chat's newest lines. The lines themselves are read from their own unit rows
// (pwa/units.ts), so an edited or removed line is never shown from a copy.
// The page writes them itself, gathered (one write for many changes, and when the app leaves the screen), and compares them once
// after each start with what the store said. They may be behind: the store, read right after them, always wins
// (pwa/local-page.ts). A row of another version, or none at all (the first start after an update), only means: no first screen.
// Owns: these rows. Never: the units, the page's signals, or what a chat's summary says (pwa/unit-views.ts).

import type { ConversationSummary } from '../../shared/model/chat.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { belongs, localLine, parentOf } from './local-history.ts';
import { stampOf, type ShownLine } from './local-lists.ts';
import { isSending } from '../lib/chat-order.ts';
import { messages, newestLine, newestNote } from '../lib/chat-lines.ts';
import { conversationMap, conversations } from '../lib/store.ts';
import { todos } from '../lib/task-map.ts';
import type { PhoneUnits, UnitBackend } from './units.ts';

/** Raised when the shape of these rows, of a chat's summary or of a task changes: rows of another version are not read. */
const VERSION = 2;
const LIST = 'first:list';
const CHAT = 'first:chat/';
/** A chat's newest lines at start: about two screens of a phone. */
const LINES = 40;
/** The list row holds this many of the newest chats, besides those that stand at its top anyway. */
const CHATS = 200;
const TODOS = 100;
/** Of a preview line only its beginning is ever shown. */
const TEXT = 400;
/** Changes gathered into one write; leaving the screen writes at once, and off the screen a write comes soon: the phone may end the app any moment. */
const GATHER_MS = 20_000;
const HIDDEN_MS = 500;
/** The comparison after a start waits until the page has settled, and goes in parts. */
const CHECK_MS = 3000;
const PART = 100;

export interface FirstList { chats: ConversationSummary[]; todos: TaskView[] }

interface ListRow extends FirstList { v: number }
interface ChatRow { v: number; chatRef?: string; ids: string[] }

const named = (entry: unknown): boolean => typeof (entry as { id?: unknown } | null)?.id === 'string';

/** The chat list as the last start left it; undefined: none this version can read. */
export async function readFirstList(backend: UnitBackend): Promise<FirstList | undefined> {
  const row = await backend.get(LIST) as ListRow | undefined;
  if (row?.v !== VERSION || !Array.isArray(row.chats) || !Array.isArray(row.todos)) return undefined;
  return { chats: row.chats.filter((chat) => named(chat) && Array.isArray(chat.members)).map((chat) => {
    const row = { ...chat };
    if (row.last && !belongs(row.last, row.id, row.chatRef)) delete row.last;
    if (row.note && !belongs(row.note, row.id, row.chatRef)) delete row.note;
    return row;
  }), todos: row.todos.filter(named) };
}

/** The ids of a chat's newest lines, oldest first; undefined: not written yet. */
async function readFirstLines(backend: UnitBackend, chatId: string): Promise<ChatRow | undefined> {
  const row = await backend.get(CHAT + chatId) as ChatRow | undefined;
  return row?.v === VERSION && Array.isArray(row.ids) ? { ...row, ids: row.ids.filter((id) => typeof id === 'string') } : undefined;
}

/** Do not mix the list from last night, an older index and rows of another parent. The conversation
 *  unit is needed even for a chat in the list. A stale index waits for the full read. */
export async function firstWindow(units: PhoneUnits, id: string): Promise<{ chat?: Record<string, unknown>; shown?: ShownLine[] }> {
  const [index, [chat]] = await Promise.all([readFirstLines(units.backend, id), units.pick('conversations', [id])]);
  if (!chat || chat.s.id !== id) return {};
  const ref = parentOf(chat.s);
  if (!index || index.chatRef !== ref) return { chat: chat.s };
  const rows = index.ids.length ? await units.pick('messages', index.ids) : [];
  const shown: ShownLine[] = [];
  for (const row of rows) {
    const line = localLine(row.s);
    if (line.id === row.id && belongs(line, id, ref)) shown.push({ line, stamp: stampOf(row) });
  }
  return { chat: chat.s, shown };
}

/** Keep the last ordinary line for the time and unread preview, and a later quiet note for its words. */
function listed(chat: ConversationSummary): ConversationSummary {
  const { last: _last, note: _note, ...rest } = chat;
  const row: ConversationSummary = rest;
  for (const [key, line] of [['last', newestLine(chat.id)], ['note', newestNote(chat.id)]] as const) {
    if (line && !isSending(line) && belongs(line, chat.id, chat.chatRef)) row[key] = { ...line, body: line.body.slice(0, TEXT) };
  }
  return row;
}

function listRow(): ListRow {
  const all = conversations.peek().filter((chat) => !chat.task).sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0));
  const taken = new Set(all.filter((chat, index) => index < CHATS || chat.pinned || chat.unread > 0 || chat.openTasks > 0).map((chat) => chat.id));
  return { v: VERSION, chats: all.filter((chat) => taken.has(chat.id)).map(listed), todos: todos.peek().slice(0, TODOS).map((task) => ({ ...task, steps: [] })) };
}

/** A chat's row, or undefined when the chat is gone. */
function chatRow(id: string): ChatRow | undefined {
  const chat = conversationMap.peek().get(id);
  if (!chat) return undefined;
  const ids: string[] = [];
  const lines = messages.get(id)?.peek() ?? [];
  for (let at = lines.length - 1; at >= 0 && ids.length < LINES; at--) if (!isSending(lines[at]) && belongs(lines[at], id, chat.chatRef)) ids.push(lines[at].id);
  return { v: VERSION, chatRef: chat.chatRef, ids: ids.reverse() };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Keeps the rows, from the moment the page holds the whole store. */
export class FirstScreen {
  private readonly backend: UnitBackend;
  private on = false;
  /** This device was removed: nothing is kept any more. */
  private gone = false;
  private readonly chats = new Set<string>();
  private list = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private checking: ReturnType<typeof setTimeout> | undefined;
  /** The last write: the next one and forget() wait for it. */
  private last: Promise<void> = Promise.resolve();

  constructor(backend: UnitBackend) {
    this.backend = backend;
  }

  /** The page holds what the store holds: from here every change is kept, and what the rows say is compared once. */
  begin(): void {
    if (this.gone) return;
    this.on = true;
    this.checking = setTimeout(() => void this.compare(), CHECK_MS);
  }

  /** The one comparison after a start: once the page has settled, or when the app leaves the screen before that. */
  private compare(): Promise<void> {
    if (!this.on || this.checking === undefined) return this.last;
    clearTimeout(this.checking);
    this.checking = undefined;
    return this.check().catch((error: unknown) => console.warn('[first] the first screen could not be compared', error));
  }

  /** These chats changed (their lines, summary or row); none named: only the list's tasks. */
  changed(ids: Iterable<string> = []): void {
    if (!this.on) return;
    for (const id of ids) this.chats.add(id);
    this.list = true;
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    this.timer ??= setTimeout(() => void this.save(), hidden ? HIDDEN_MS : GATHER_MS);
  }

  /** Writes what is gathered (the app leaves the screen, or the time is up). A write that fails is made good by the next start's comparison. */
  save(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const compared = this.compare();
    if (!this.on || !this.list) return compared;
    const rows: Array<[string, unknown]> = [[LIST, listRow()], ...[...this.chats].map((id): [string, unknown] => [CHAT + id, chatRow(id)])];
    this.chats.clear();
    this.list = false;
    return Promise.all([compared, this.put(rows)]).then(() => undefined);
  }

  /** What the rows say against what the page holds: only what differs is written, and rows of chats that are gone go. */
  async check(): Promise<void> {
    const seen = new Set<string>();
    for (let after: string | undefined; this.on;) {
      const part = await this.backend.entries(CHAT, after, PART);
      if (!this.on) return;
      const rows: Array<[string, unknown]> = [];
      for (const [key, held] of part) {
        const id = key.slice(CHAT.length);
        seen.add(id);
        const now = chatRow(id);
        if (!same(held, now)) rows.push([key, now]);
      }
      await this.put(rows);
      const last = part.at(-1)?.[0];
      if (part.length !== PART || last === undefined || last === after) break;
      after = last;
    }
    const missing = conversations.peek().map((chat) => chat.id).filter((id) => !seen.has(id));
    for (let at = 0; at < missing.length && this.on; at += PART) await this.put(missing.slice(at, at + PART).map((id) => [CHAT + id, chatRow(id)]));
    if (!this.on) return;
    const held = await this.backend.get(LIST);
    const now = listRow();
    if (this.on && !same(held, now)) await this.put([[LIST, now]]);
  }

  /** The page ends: nothing is written any more. */
  stop(): void {
    this.on = false;
    clearTimeout(this.timer);
    clearTimeout(this.checking);
    this.timer = undefined;
    this.checking = undefined;
    this.chats.clear();
    this.list = false;
  }

  /** A removed device: the rows go too, and stay gone. */
  async forget(): Promise<void> {
    this.gone = true;
    this.stop();
    await this.last;
    const rows = (await this.backend.entries(CHAT)).map(([key]): [string, unknown] => [key, undefined]);
    await this.write([[LIST, undefined], ...rows]);
  }

  private put(rows: Array<[string, unknown]>): Promise<void> {
    if (!rows.length) return this.last;
    this.last = this.last.then(() => (this.on ? this.write(rows) : undefined)).catch((error: unknown) => console.warn('[first] the first screen could not be kept', error));
    return this.last;
  }

  private async write(rows: Array<[string, unknown]>): Promise<void> {
    if (this.backend.put) return this.backend.put(rows);
    await Promise.all(rows.map(([key, value]) => (value === undefined ? this.backend.delete(key) : this.backend.set(key, value))));
  }
}
