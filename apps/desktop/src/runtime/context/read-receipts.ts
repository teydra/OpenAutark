// Read receipts, Beta only (the chat as a tool call, agents/chat-tool.ts – CEO 20.12.2026: the agent sees who read its
// message; 21.12.2026: ids only, ultra short): my own lines of the last RECEIPT_WINDOW_MS that a person in their chat has read
// and I was not told of yet, one line each – "- 1.1.2 #232 read 1.5, 3": the line as every chat line names it
// (context/message-ref.ts messageRef, never the store's id), each reader as the legend numbers them (numbers/types.ts) – user.
// device, the device being the one their cursor moved over that line on (members.read_device, migration 150) – the user
// alone when that device is not known for the line, never a guess; a person without a user number by name (rare). A person
// has read a line once their cursor in that chat (members.read_seq) reached it.
// Each receipt is told once (kv RECEIPTS_NS, per agent: "<chat>/<member>" → the furthest of my lines told, and when): as the
// live part's "## Read by" at my next wake, marked as that turn's attempt starts and taken back when its model never answered (`given`, agents/turn-attempt.ts – a
// resumed session holding the section unchanged gets no "no longer current" line, `once`), or while my turn runs as a note
// with its next tool result (agents/read-receipt-notes.ts), taken back when that turn never got it.
// Owns: those texts, their caps and the told mark. Never: an agent's reading, a line of someone else, a chat without a person or that I left, or a wake.

import type { RuntimeServices } from '../contracts.ts';
import { memberName } from '../chat/titles.ts';
import { chatToolOn } from '../agents/chat-tool.ts';
import { KvRepo } from '../store/kv.ts';
import { messageRef } from './message-ref.ts';

/** How far back my lines are looked at. */
export const RECEIPT_WINDOW_MS = 24 * 60 * 60_000;
/** My lines shown at most (the newest read ones; older ones are told with them, unshown). */
export const RECEIPT_LINES = 6;
/** The told mark: key the agent's id, value { "<chat>/<member>": [the furthest seq told, when] }. */
export const RECEIPTS_NS = 'read-receipts';
export const RECEIPTS_HEADER = '## Read by';
/** The form, once under the heading (the prompt says once what the numbers are). */
const FORM = 'read u.d = user u on device d';

type Services = Pick<RuntimeServices, 'db' | 'settings' | 'clock'> & Partial<Pick<RuntimeServices, 'org' | 'people' | 'numbers'>>;

interface Row { conversation_id: string; seq: number; member_id: string; read_device: string | null; read_device_from: number | null; read_device_to: number | null }
type Told = Record<string, [seq: number, at: number]>;

/** What I was not told yet: its lines (oldest first, at most RECEIPT_LINES) and the marks telling them sets. */
export interface Receipts { lines: string[]; marks: Record<string, number> }

function toldOf(services: Pick<Services, 'db' | 'clock'>, agentId: string): Told {
  const since = services.clock.now() - RECEIPT_WINDOW_MS; // a mark older than the window names only lines outside it
  const out: Told = {};
  let raw: unknown;
  try { raw = new KvRepo(services.db).get(RECEIPTS_NS, agentId); } catch { raw = undefined; }
  for (const [key, value] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    if (Array.isArray(value) && typeof value[0] === 'number' && typeof value[1] === 'number' && value[1] >= since) out[key] = [value[0], value[1]];
  }
  return out;
}

/** Each member's and device's number looked up once per call (the legend rebuilds its lists on each lookup). */
type Seen = Map<string, number | undefined>;
function once(seen: Seen, key: string, find: () => number | undefined): number | undefined {
  if (!seen.has(key)) { let n: number | undefined; try { n = find(); } catch { n = undefined; } seen.set(key, n); }
  return seen.get(key);
}

/** "1.5" (user 1 on device 5), "1" (the device not known for this line), a name only without a user number. */
function readerOf(services: Services, row: Row, users: Seen, devices: Seen): string {
  const user = once(users, row.member_id, () => services.numbers?.userOf(row.member_id)?.n);
  if (user === undefined) return memberName(services, row.member_id) ?? 'a person';
  const on = row.read_device && row.read_device_from !== null && row.read_device_to !== null && row.seq > row.read_device_from && row.seq <= row.read_device_to;
  const device = on ? once(devices, String(row.read_device), () => services.numbers?.deviceByRef(String(row.read_device))?.n) : undefined;
  return device === undefined ? String(user) : `${user}.${device}`;
}

/** My receipts not told yet (only those of `chat`, when given); undefined off Beta or when there is none. */
export function pendingReceipts(services: Services, agentId: string, chat?: string): Receipts | undefined {
  if (!chatToolOn(services)) return undefined;
  const since = services.clock.now() - RECEIPT_WINDOW_MS;
  const rows = services.db.all<Row>(
    `SELECT m.conversation_id, m.seq, mb.member_id, mb.read_device, mb.read_device_from, mb.read_device_to FROM conversations c
       JOIN members me ON me.conversation_id = c.id AND me.member_id = ? AND me.left_at IS NULL
       JOIN messages m ON m.conversation_id = c.id
       JOIN members mb ON mb.conversation_id = c.id AND mb.kind = 'human' AND mb.left_at IS NULL AND mb.read_seq >= m.seq
     WHERE c.last_message_at >= ? AND m.created_at >= ? AND m.author_kind = 'agent' AND m.author_id = ?
       AND m.kind = 'text' AND m.state = 'final'${chat ? ' AND c.id = ?' : ''}
     ORDER BY m.created_at DESC, m.seq DESC, mb.member_id`,
    chat ? [agentId, since, since, agentId, chat] : [agentId, since, since, agentId],
  );
  const told = toldOf(services, agentId);
  const readers = new Map<string, string[]>();
  const marks: Record<string, number> = {};
  const users: Seen = new Map();
  const devices: Seen = new Map();
  for (const row of rows) {
    const key = `${row.conversation_id}/${row.member_id}`;
    if (row.seq <= (told[key]?.[0] ?? 0)) continue;
    marks[key] = Math.max(marks[key] ?? 0, row.seq); // past the cap too: what is not shown is not told later
    const line = messageRef({ conversationId: row.conversation_id, seq: row.seq });
    if (readers.has(line) || readers.size < RECEIPT_LINES) readers.set(line, [...(readers.get(line) ?? []), readerOf(services, row, users, devices)]);
  }
  if (!readers.size) return undefined;
  const lines = [...readers].reverse().map(([line, who]) => `- ${line} read ${who.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).join(', ')}`);
  return { lines, marks };
}

/** Marks `marks` as told to `agentId` (never back); returns the undo, which takes back only what still stands as this set it. */
export function tellReceipts(services: Pick<Services, 'db' | 'clock'>, agentId: string, marks: Record<string, number>): () => void {
  const kv = new KvRepo(services.db);
  const now = services.clock.now();
  const before = toldOf(services, agentId);
  const next: Told = { ...before };
  const set: Record<string, number> = {};
  for (const [key, seq] of Object.entries(marks)) {
    if (seq <= (before[key]?.[0] ?? 0)) continue;
    next[key] = [seq, now];
    set[key] = seq;
  }
  if (!Object.keys(set).length) return () => {};
  try { kv.set(RECEIPTS_NS, agentId, next, now); } catch { return () => {}; }
  return () => {
    try {
      const current = toldOf(services, agentId);
      for (const [key, seq] of Object.entries(set)) {
        if (current[key]?.[0] !== seq) continue; // told further since: that stands
        if (before[key]) current[key] = before[key]; else delete current[key];
      }
      kv.set(RECEIPTS_NS, agentId, current, services.clock.now());
    } catch { /* told stays told – less, never twice */ }
  };
}

/** "## Read by" of the live part for `agentId` and what showing it tells; '' off Beta or with nothing new. */
export function readReceiptsSection(services: Services, agentId: string): '' | { text: string; once: true; given: () => () => void } {
  const receipts = pendingReceipts(services, agentId);
  if (!receipts) return '';
  return {
    text: [RECEIPTS_HEADER, `My lines of the last day that a person has read (${FORM}):`, ...receipts.lines].join('\n'),
    once: true, given: () => tellReceipts(services, agentId, receipts.marks),
  };
}

/** The note to my running turn with what was read meanwhile (in `chat`), and its marks; undefined with nothing new. */
export function receiptsNote(services: Services, agentId: string, chat?: string): { text: string; marks: Record<string, number> } | undefined {
  const receipts = pendingReceipts(services, agentId, chat);
  if (!receipts) return undefined;
  return { text: [RECEIPTS_HEADER, `A person has read these lines of mine while I work (${FORM}):`, ...receipts.lines].join('\n'), marks: receipts.marks };
}
