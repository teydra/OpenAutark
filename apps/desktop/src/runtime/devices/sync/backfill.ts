// A changed membership sends that chat's units once (identity-sync §3.5 Access, P6): a member's device holds a vector that
// covers the units of chats it could not have then (a claim covers what the sender left out for it). When the member is
// in a chat now – they joined, or the link-up of their device found a chat they are in – a device of a CEO user sends
// that chat's units to the member's linked devices once per join: the chat, its notes, its lines and its tasks, each
// still filtered by access (lines from their join on, unless the chat shares its history). Marked per device, chat and
// join time (kv 'sync.backfill') only after it arrived, so a link that breaks sends it again at its next link-up; a
// device gets units it already has as equal versions, which it skips. The vector stays valid: nothing is restamped.
// Owns: when and what a backfill sends. Never: access itself (access.ts) or the queue (engine.ts).

import { KvRepo } from '../../store/kv.ts';
import type { Link, SyncEngine } from './engine.ts';
import type { Wire } from './kinds/kind.ts';

const NS = 'sync.backfill';

/** The units of one chat, as they travel (the chat first, then what names it). */
async function chatUnits(engine: SyncEngine, chatId: string): Promise<Wire[]> {
  const db = engine.s.db;
  const keys: Array<[string, string]> = [['conversations', chatId], ['chat_notes', chatId]];
  for (const row of db.all<{ id: string }>('SELECT id FROM tasks WHERE conversation_id = ?', [chatId])) keys.push(['tasks', String(row.id)]);
  for (const row of db.all<{ id: string }>('SELECT id FROM messages WHERE conversation_id = ? ORDER BY seq', [chatId])) keys.push(['messages', String(row.id)]);
  const wires = await Promise.all(keys.map(([kind, key]) => engine.unitOf(kind, key)));
  return wires.filter((wire): wire is Wire => Boolean(wire));
}

/**
 * Sends `chatIds` (default: every chat the link's member is in) to that member's device, once per join; `markOnly`: the
 * device's link-up just sent it everything it may have (it held nothing before) – only the marks are set.
 */
export function backfill(engine: SyncEngine, link: Link, chatIds?: readonly string[], markOnly = false): void {
  const self = engine.self();
  if (!self || self.user.role !== 'ceo' || link.peer.user.role === 'ceo' || link.peer.user.n === self.user.n || !link.alive) return;
  const db = engine.s.db;
  const kv = new KvRepo(db);
  const member = link.peer.user.ref;
  const rows = chatIds
    ? chatIds.flatMap((chat) => db.all<{ chat: string; joined: number }>('SELECT conversation_id AS chat, joined_at AS joined FROM members WHERE conversation_id = ? AND member_id = ? AND left_at IS NULL', [chat, member]))
    : db.all<{ chat: string; joined: number }>('SELECT conversation_id AS chat, joined_at AS joined FROM members WHERE member_id = ? AND left_at IS NULL', [member]);
  for (const { chat, joined } of rows) {
    const mark = `${link.peer.device.n}/${chat}/${joined}`;
    if (kv.get<boolean>(NS, mark)) continue;
    if (markOnly) { kv.set(NS, mark, true, engine.s.clock.now()); continue; }
    void chatUnits(engine, chat).then((wires) => engine.send(link, wires)).then((ok) => { if (ok) kv.set(NS, mark, true, engine.s.clock.now()); });
  }
}

/** Listens for changed chats (made here or arrived): each member device linked here gets what it lacks of them. */
export function attachBackfill(engine: SyncEngine): () => void {
  return engine.s.bus.on('conversation.upserted', (chat) => {
    for (const link of engine.links.values()) if (link.steady) backfill(engine, link, [chat.id]);
  });
}
