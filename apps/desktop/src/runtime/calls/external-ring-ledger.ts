// Punkt 7: the chat-wide count behind the limits of calls from outside (bridges/external-calls.ts RING_LIMITS). The ring row
// is a chat line the person may delete, so counting rows alone would hand a connector a fresh allowance after every deletion.
// This ledger (kv ns 'external_rings', one value per chat: call id, ring time, decline time) is written when a call from
// outside rings and when it is declined, and read together with the retained rows (a row synced from another PC counts too;
// the same call id counts once). It keeps one day, no words of a ring and no names.
// Owns: the ledger of one PC. Never: decides a limit (the bridge does) or touches a call row.

import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'external_rings';
const DAY = 24 * 60 * 60_000;
const KEEP = 50; // far above the per-day limit; a flood stays bounded

export interface RingEntry { id: string; at: number; declinedAt?: number }
type Db = Pick<RuntimeServices, 'db'>;

const read = (s: Db, conversationId: string): RingEntry[] => {
  const value = new KvRepo(s.db).get<RingEntry[]>(NS, conversationId);
  return Array.isArray(value) ? value.filter((entry) => entry && typeof entry.id === 'string' && Number.isFinite(entry.at)) : [];
};

function write(s: Db, conversationId: string, entries: RingEntry[], now: number): void {
  const kept = entries.filter((entry) => entry.at > now - DAY).sort((a, b) => a.at - b.at).slice(-KEEP);
  const kv = new KvRepo(s.db);
  if (kept.length) kv.set(NS, conversationId, kept, now); else kv.delete(NS, conversationId);
}

/** A call from outside rang in this chat. */
export function noteExternalRing(s: Db, conversationId: string, id: string, at: number): void {
  const entries = read(s, conversationId);
  if (!entries.some((entry) => entry.id === id)) write(s, conversationId, [...entries, { id, at }], at);
}

/** The person declined a call from outside (its row may be gone later; the quiet hour stays). */
export function noteExternalDecline(s: Db, conversationId: string, id: string, declinedAt: number, now: number): void {
  const entries = read(s, conversationId);
  const known = entries.find((entry) => entry.id === id);
  write(s, conversationId, known ? entries.map((entry) => (entry === known ? { ...entry, declinedAt } : entry)) : [...entries, { id, at: declinedAt, declinedAt }], now);
}

/** The ledger of a chat from `since` on. */
export function externalRings(s: Db, conversationId: string, since: number): RingEntry[] {
  return read(s, conversationId).filter((entry) => entry.at > since || (entry.declinedAt ?? 0) > since);
}

// A deleted chat leaves nothing behind: chat/lifecycle.ts removeConversation deletes kv 'external_rings' of its id.
