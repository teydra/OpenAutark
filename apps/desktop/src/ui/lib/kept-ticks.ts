// The ticks this device has already shown on the person's own lines (IndexedDB `ticks:<chat id>`, pwa/idb.ts): once a device
// confirmed a line, that stays known. After a reload, or when the app was closed and opened again, the line has its two ticks
// at once – also without a connection – instead of one tick until a PC answers again (25.12.2026).
// Kept per line is the highest tick it reached ('delivered', 'seen'; one tick is never kept), under the line's version (tickKey):
// an edited line is a new version that has to be confirmed again, any other change of the line keeps its tick. Beside it stands
// the line's own time: which lines are the newest is read from that, never from the id (a reply from a notification or a bubble
// has a hashed one, runtime/chat/message-repo.ts messageIdFor).
// Drawing reads the memory only (keptTick, no waiting); the storage is read once at start (readTicks, main.tsx) and written
// right after a tick rose, never before that read ended, so a row not read yet is not overwritten.
// Bounded: LINES_KEEP newest lines per chat, CHATS_KEEP chats (the ones whose ticks rose last), TICK_AGE_MS without a new tick –
// 40 to 70 bytes a line, so under 2 MB at the very most and a few kB as a rule.
// Owns: those rows, their limits, forgetting a removed line or chat (chat-lines.ts) and everything when this device was removed
// (4403, pwa/device-copy.ts). Never: decides a tick (chat/receipts.ts), guesses one, lowers one, or fails a caller – storage
// that is blocked, full or silent keeps nothing.

import { signal } from '@preact/signals';
import { serialQueue } from '../../shared/serial.ts';
import type { Message } from '../../shared/model/chat.ts';
import { idbDelete, idbEntries, idbSet, idbSweep } from '../pwa/idb.ts';
import { holdsCopies } from '../pwa/pairing.ts';
import { rpc } from './rpc.ts';

const PREFIX = 'ticks:';
/** Twice the lines a chat asks a PC about (chat/line-receipts.ts). */
export const LINES_KEEP = 120;
export const CHATS_KEEP = 200;
export const TICK_AGE_MS = 180 * 24 * 60 * 60 * 1000;
/** Storage that has not answered by then counts as empty for now; what it still brings later is taken in. */
export const READ_WAIT_MS = 2_000;

export type KeptTick = 'delivered' | 'seen';
type Level = 1 | 2;
const LEVEL: Record<KeptTick, Level> = { delivered: 1, seen: 2 };

/** One chat as it is stored: when a tick last rose, and each line's version with its level and the line's time (createdAt). */
export interface TickRow { at: number; ticks: Array<[key: string, level: Level, sent: number]> }
interface Held { level: Level; sent: number }
/** The storage underneath (IndexedDB in the page, a map in tests). */
export interface TickStore {
  all(): Promise<Array<[string, unknown]>>;
  put(conversationId: string, row: TickRow): Promise<void>;
  drop(conversationId: string): Promise<void>;
  clear(): Promise<void>;
}

const idbStore: TickStore = {
  all: async () => (await idbEntries(PREFIX)).map(([key, value]) => [key.slice(PREFIX.length), value]),
  put: (id, row) => idbSet(PREFIX + id, row),
  drop: (id) => idbDelete(PREFIX + id),
  clear: () => idbSweep(PREFIX, holdsCopies),
};

let store = idbStore;
let serial = serialQueue();
let reading: Promise<void> | undefined;
/** Raised when everything is forgotten: what was read or queued before that no longer counts. */
let life = 0;
const chats = new Map<string, { at: number; ticks: Map<string, Held> }>();
/** Chats whose row waits to be written. */
const waiting = new Set<string>();

/** 0 until the kept ticks are known (or the storage stayed silent for READ_WAIT_MS); rises again when they came after that. */
export const ticksRead = signal(0);

/** What a tick belongs to: the line in this version of it. */
export const tickKey = (line: Pick<Message, 'id' | 'editedAt'>): string => (line.editedAt === undefined ? line.id : `${line.id}@${line.editedAt}`);
const lineOf = (key: string): string => key.split('@', 1)[0]!;

const usable = (value: unknown): value is TickRow => {
  const row = value as Partial<TickRow> | null;
  return typeof row === 'object' && row !== null && typeof row.at === 'number' && Array.isArray(row.ticks)
    && row.ticks.every((tick) => Array.isArray(tick) && typeof tick[0] === 'string' && (tick[1] === 1 || tick[1] === 2) && typeof tick[2] === 'number');
};

/** The stored rows into the memory: a tick that rose meanwhile stays, rows that are too old, too many or broken go. */
function take(rows: Array<[string, unknown]>, now: number): void {
  const good = rows.filter((row): row is [string, TickRow] => usable(row[1]) && now - row[1].at <= TICK_AGE_MS)
    .sort((a, b) => b[1].at - a[1].at).slice(0, CHATS_KEEP);
  for (const [id, row] of good) {
    const held = chats.get(id);
    if (!held) { chats.set(id, { at: row.at, ticks: new Map(row.ticks.map(([key, level, sent]) => [key, { level, sent }])) }); continue; }
    const lines = new Set([...held.ticks.keys()].map(lineOf));
    for (const [key, level, sent] of row.ticks) if (!lines.has(lineOf(key)) || (held.ticks.get(key)?.level ?? 2) < level) held.ticks.set(key, { level, sent });
    save(id);
  }
  for (const [id] of rows) if (!chats.has(id)) save(id);
}

/** Reads what this device kept, once per page. Resolves when it can be drawn – after READ_WAIT_MS at the latest. Never throws. */
export function readTicks(now = Date.now()): Promise<void> {
  reading ??= new Promise((resolve) => {
    const known = () => { ticksRead.value = ticksRead.peek() + 1; resolve(); };
    const timer = setTimeout(known, READ_WAIT_MS);
    const mine = life;
    void serial(async () => { // first in the queue: every write waits for it
      const rows = await store.all().catch(() => []);
      clearTimeout(timer);
      if (mine === life) take(rows, now);
      known();
    });
  });
  return reading;
}

/** The highest tick this version of the line reached on this device, or undefined. */
export function keptTick(conversationId: string, key: string): KeptTick | undefined {
  const level = chats.get(conversationId)?.ticks.get(key)?.level;
  return level && (level === 2 ? 'seen' : 'delivered');
}

/** Keeps the ticks that just rose, each with its line's time (createdAt). A device that was removed (4403) keeps nothing. */
export function keepTicks(conversationId: string, risen: ReadonlyArray<readonly [key: string, tick: KeptTick, sent: number]>, now = Date.now()): void {
  if (rpc.refused.peek() === 4403) return;
  void readTicks();
  const row = chats.get(conversationId) ?? { at: now, ticks: new Map<string, Held>() };
  const higher = risen.filter(([key, tick]) => (row.ticks.get(key)?.level ?? 0) < LEVEL[tick]);
  if (!higher.length) return;
  for (const [key, tick, sent] of higher) {
    if (!row.ticks.has(key)) dropLine(row.ticks, lineOf(key)); // an edit: the version before it goes
    row.ticks.set(key, { level: LEVEL[tick], sent });
  }
  const byTime = [...row.ticks].sort(([a, one], [b, other]) => one.sent - other.sent || (a < b ? -1 : 1)); // one moment: always the same order
  for (const [key] of byTime.slice(0, -LINES_KEEP)) row.ticks.delete(key);
  if (!higher.some(([key]) => row.ticks.has(key))) return; // older than all that is kept
  row.at = now;
  chats.set(conversationId, row);
  if (chats.size > CHATS_KEEP) {
    const [oldest] = [...chats].reduce((a, b) => (b[1].at < a[1].at ? b : a));
    chats.delete(oldest);
    save(oldest);
  }
  save(conversationId);
}

function dropLine(ticks: Map<string, Held>, id: string): boolean {
  let dropped = false;
  for (const key of [...ticks.keys()]) if (lineOf(key) === id) dropped = ticks.delete(key) || dropped;
  return dropped;
}

/** The chat's row as the memory has it (none: it goes), once per queue turn. */
function save(conversationId: string): void {
  if (waiting.has(conversationId)) return;
  waiting.add(conversationId);
  const mine = life;
  void serial(async () => {
    waiting.delete(conversationId);
    if (mine !== life) return;
    const row = chats.get(conversationId);
    await (row ? store.put(conversationId, { at: row.at, ticks: [...row.ticks].map(([key, { level, sent }]) => [key, level, sent]) }) : store.drop(conversationId));
  }).catch(() => undefined);
}

/** A line that was removed: no tick of it stays. */
export function forgetLineTick(conversationId: string, id: string): void {
  const row = chats.get(conversationId);
  if (!row || !dropLine(row.ticks, id)) return;
  if (!row.ticks.size) chats.delete(conversationId);
  save(conversationId);
}

/** A chat that is gone: its ticks go too. */
export function forgetChatTicks(conversationId: string): void {
  if (chats.delete(conversationId)) save(conversationId);
}

/** Everything (a removed device). */
export async function forgetTicks(): Promise<void> {
  life += 1;
  chats.clear();
  waiting.clear();
  await serial(() => store.clear());
}

/** For tests: another storage underneath, and the page starts afresh (closed and opened again). */
export function useTickStore(next: TickStore = idbStore): void {
  store = next;
  serial = serialQueue();
  reading = undefined;
  life += 1;
  chats.clear();
  waiting.clear();
  ticksRead.value = 0;
}
