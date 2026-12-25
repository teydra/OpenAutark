// Calls the person took out of the Calls page's list (1.1.33): for each chat the moment of the newest call taken out. The
// list leaves out that chat's calls up to it; a new call is later, so the chat's entry comes back with the new ones only.
// Why the person's own record and no mark on the call's row: that row is everybody's in the chat, and the PC that holds the
// call is its one writer. Each person's PCs have their own database, so one record per database is one per person; it
// travels as one unit between that person's PCs only (sync kind 'calls_cleared'), and a chat's later moment always wins.
// Owns: the record (kv 'calls-cleared'), its moments and which rows it leaves out. Never: removes a call, a chat or a message.

import { callState, type CallRecord } from '../../shared/model/call.ts';
import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'calls-cleared';
const KEY = 'list';
/** More chats than anybody calls in: what another PC sends stays bounded. */
const MOST = 20_000;

/** By chat id: the created_at of its newest call taken out. */
export type ClearedCalls = Record<string, number>;

export const clearedCalls = (db: RuntimeServices['db']): ClearedCalls => new KvRepo(db).get<ClearedCalls>(NS, KEY) ?? {};

/** The rows that are a call's own. */
const CALLS = `kind = 'status' AND json_extract(meta, '$.call.lines') IS NOT NULL`;
/** callState 'running' or 'ringing' in SQL, rule for rule (one ? for now): such a call is always listed. */
const LIVE = `(json_extract(meta, '$.call.endedAt') IS NULL AND (json_extract(meta, '$.call.ring') IS NULL OR json_extract(meta, '$.call.ring.answeredAt') IS NOT NULL
  OR (json_extract(meta, '$.call.ring.declined') IS NULL AND json_extract(meta, '$.call.ring.until') > ?)))`;

/** The newest listed call rows, newest first. What was taken out and the chats `without` go before the limit counts, so older calls fill the list. */
export function listedCallIds(s: Pick<RuntimeServices, 'db' | 'clock'>, limit: number, without: readonly string[] = []): string[] {
  const rest = without.length ? ' AND messages.conversation_id NOT IN (SELECT value FROM json_each(?))' : '';
  return s.db.all<{ id: string }>(
    `WITH cleared AS MATERIALIZED (SELECT key AS chat, value AS moment FROM json_each(?))
     SELECT messages.id AS id FROM messages LEFT JOIN cleared ON cleared.chat = messages.conversation_id
     WHERE ${CALLS}${rest} AND (cleared.moment IS NULL OR messages.created_at > cleared.moment OR ${LIVE})
     ORDER BY messages.created_at DESC LIMIT ?`, [JSON.stringify(clearedCalls(s.db)), ...(rest ? [JSON.stringify(without)] : []), s.clock.now(), limit]).map((row) => row.id);
}

/**
 * Takes the calls of one chat, or of every chat, out of the person's list. A chat's running or ringing call stays, also
 * after its end: the chat's moment stays before it.
 */
export function clearCalls(s: Pick<RuntimeServices, 'db' | 'clock' | 'bus'>, conversationId?: string): void {
  const now = s.clock.now();
  const one = conversationId !== undefined;
  const rows = s.db.all<{ chat: string; at: number; ended: number | null; ring: string | null }>(
    `SELECT conversation_id AS chat, created_at AS at, json_extract(meta, '$.call.endedAt') AS ended, json_extract(meta, '$.call.ring') AS ring
     FROM messages WHERE ${CALLS}${one ? ' AND conversation_id = ?' : ''}`, one ? [conversationId] : []);
  const live = new Map<string, number>(); // by chat: its oldest call that runs or rings
  const over: Array<{ chat: string; at: number }> = [];
  for (const { chat, at, ended, ring } of rows) {
    const record = { ...(ended === null ? {} : { endedAt: ended }), ...(ring === null ? {} : { ring: JSON.parse(ring) as CallRecord['ring'] }) };
    const state = callState(record, now);
    if (state === 'running' || state === 'ringing') live.set(chat, Math.min(at, live.get(chat) ?? at));
    else over.push({ chat, at });
  }
  const moments: ClearedCalls = {};
  for (const { chat, at } of over) if (at < (live.get(chat) ?? Infinity) && !(moments[chat] >= at)) moments[chat] = at;
  if (joinCleared(s.db, moments, now).changed) s.bus.emit('calls.cleared', {});
}

const same = (a: ClearedCalls, b: ClearedCalls): boolean => {
  const chats = Object.keys(a);
  return chats.length === Object.keys(b).length && chats.every((chat) => a[chat] === b[chat]);
};

/** Joins moments into the record, each chat's later one. `changed`: something here was older; `more`: the record says more than `other`. */
export function joinCleared(db: RuntimeServices['db'], other: ClearedCalls, now: number): { changed: boolean; more: boolean } {
  const here = clearedCalls(db);
  const joined = { ...here };
  for (const [chat, at] of Object.entries(other)) if (!(joined[chat] >= at)) joined[chat] = at;
  const changed = !same(joined, here);
  if (changed) new KvRepo(db).set(NS, KEY, joined, now);
  return { changed, more: !same(joined, other) };
}

/** The record as another PC of the person sent it; undefined: nothing this one can use. */
export function clearedFrom(value: unknown): ClearedCalls | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const chats = Object.entries(value);
  return chats.length <= MOST && chats.every(([chat, at]) => chat.length > 0 && chat.length <= 128 && Number.isFinite(at)) ? value as ClearedCalls : undefined;
}
