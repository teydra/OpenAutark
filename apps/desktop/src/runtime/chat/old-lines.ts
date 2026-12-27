// Messages older than their chat's time (`settings.keep`, chat/keep.ts) go once a day. Every PC works out for itself what is old in
// a chat and removes its own rows: `messages.seq` differs per PC, so the border is a time, and no other PC is told. A row that went
// stays known by its line in the change list (Feed.keptOld), so it never comes back from a PC that still has it.
// What holds a message back, and with it everything after it: it is one of the last ten, a person who reads on this PC has not read
// it, or a question to a person hangs on it that is still open. A task's room keeps everything, whatever its settings say.
// A chat's first removal comes a day after its time was set, so setting it back within that day undoes it.
// A phone holds copies of its PC's lines: an event tells it for the chat it shows, for the others it asks (`oldRemoved`).
// The person's read mark travels between their PCs by a message's id, so the id of the one it stood on is kept when that goes.
// Owns: that border, the removal and the note of what went. Never: touches a chat without `keep`, or cancels a task.

import type { ConversationSettings, KeepTime, Message } from '../../shared/model/chat.ts';
import type { ChatService, RuntimeServices } from '../contracts.ts';
import { json, type Db } from '../db/database.ts';
import { Feed, OLD } from '../devices/sync/feed.ts';
import { DAY_MS } from '../knowledge/age.ts';
import { ConversationRepo, OLD_READ } from './conversation-repo.ts';
import { isKeepTime } from './keep.ts';
import { BLOCK_STATE, OLD_GONE } from './lifecycle.ts';
import { MessageRepo } from './message-repo.ts';
import { canReclaim, messageAppTakes, messageFileIds, ofMessages, queueReclaim } from './reclaim.ts';
import { KvRepo } from '../store/kv.ts';
import { APP_FILES_NS } from '../tasks/app-files.ts';

type Services = Pick<RuntimeServices, 'db' | 'bus' | 'clock' | 'scheduler' | 'log'> & Partial<Pick<RuntimeServices, 'files'>>;

const DAYS: Record<Exclude<KeepTime, 'always'>, number> = { week: 7, month: 30, year: 365 };
/** This many messages always stay, so a quiet chat still shows what it is about. */
const STAY = 10;
/** With this many lines a chat from before is worth asking about. */
const MANY = 200;
/** Rows per transaction: the runtime answers between two of them. */
const PORTION = 500;
/** The first look after a start, when the app has settled. */
const FIRST_MS = 10 * 60_000;

/** Messages of the chat from before this time are old now; undefined: none are. */
export function oldBefore(db: Db, id: string, settings: ConversationSettings, now: number): number | undefined {
  const { keep, keepSince = 0 } = settings;
  if (!isKeepTime(keep) || keep === 'always' || now < keepSince + DAY_MS) return undefined;
  if (db.get('SELECT 1 FROM tasks WHERE id = ?', [id])) return undefined; // a task's room
  const messages = new MessageRepo(db);
  const held = [
    messages.oldestOfLast(id, STAY),
    ...readersHere(db, id).map((reader) => messages.oldestUnread(id, reader.member_id, Number(reader.read_seq))),
    openQuestion(db, id),
  ].filter((at) => at !== undefined);
  return Math.min(now - DAYS[keep] * DAY_MS, ...held);
}

/** A chat without a time that holds many messages older than a month: one line tells it, by its number. */
export function worthKeep(chats: Pick<ChatService, 'messages'>, chat: { id: string; settings: ConversationSettings }, now: number): boolean {
  if (chat.settings.keep) return false;
  const line = chats.messages(chat.id, { afterSeq: MANY - 1, limit: 1 })[0];
  return line !== undefined && line.createdAt < now - DAYS.month * DAY_MS;
}

/** What a time would take from the chat today, for whoever is about to set it: how many messages a person sees. */
export function oldLines(s: { db: Db; chats: Pick<ChatService, 'messages'> }, chat: { id: string; settings: ConversationSettings }, keep: KeepTime, now: number): { count: number; offer: boolean } {
  const before = oldBefore(s.db, chat.id, { keep }, now);
  const count = before === undefined ? 0 : new MessageRepo(s.db).seenBefore(chat.id, before);
  return { count, offer: count > 0 && worthKeep(s.chats, chat, now) };
}

/**
 * The people of a chat whose read mark is right on this PC: its own person, and one who signs in here and has no PC of
 * their own. Only this PC's own person's mark travels (conversation-repo.ts syncMembers): another's stands still here,
 * and a chat they read on their own PC would never be cleaned.
 */
function readersHere(db: Db, conversationId: string): Array<{ member_id: string; read_seq: number }> {
  return db.all(
    `SELECT member_id, read_seq FROM members WHERE conversation_id = ? AND kind = 'human' AND left_at IS NULL AND (member_id = 'human' OR (
       EXISTS (SELECT 1 FROM tokens WHERE kind = 'person' AND revoked_at IS NULL AND json_extract(scope, '$.personId') = member_id)
       AND NOT EXISTS (SELECT 1 FROM devices JOIN users ON users.n = devices.user_n WHERE devices.kind = 'pc' AND devices.revoked_at IS NULL AND users.ref = member_id)))`,
    [conversationId]);
}

/** When the oldest message was written that an open question to a person hangs on. */
function openQuestion(db: Db, conversationId: string): number | undefined {
  const row = db.get<{ at: number | null }>(
    `SELECT MIN(messages.created_at) AS at FROM tasks JOIN messages ON messages.id = tasks.message_id
      WHERE messages.conversation_id = ? AND tasks.assignee_kind = 'human' AND tasks.status IN ('open', 'waiting')`, [conversationId]);
  return row?.at == null ? undefined : Number(row.at);
}

/** Did this message go as an old one here? */
export function wentOld(db: Db, messageId: string): boolean {
  return Boolean(db.get(`SELECT 1 FROM feed WHERE kind = 'messages' AND id = ? AND h = ? AND NOT EXISTS (SELECT 1 FROM messages WHERE id = feed.id)`, [messageId, OLD]));
}

/** Per chat: everything from before this time went here as old. A line that came late and still stands ends it. */
export function oldRemoved(db: Db): Array<{ conversationId: string; chatRef: string; before: number }> {
  return new KvRepo(db).list<number>(OLD_GONE).flatMap(({ key: chatRef, value }) => {
    const key = db.get<{ id: string }>('SELECT id FROM conversations WHERE chat_ref = ?', [chatRef])?.id;
    if (!key) return [];
    const oldest = db.get<{ at: number | null }>('SELECT MIN(created_at) AS at FROM messages WHERE conversation_id = ?', [key])?.at;
    return [{ conversationId: key, chatRef, before: Math.min(value, Number(oldest ?? value)) }];
  });
}

/** The daily run; returns its end. */
export function startOldLines(s: Services): () => void {
  let stopped = false;
  const off = s.scheduler.every(DAY_MS, s.clock.now() + FIRST_MS, () => removeOldLines(s, () => stopped));
  return () => { stopped = true; off(); };
}

/**
 * One run over every chat with a time. The border is worked out again for every portion: between two of them a line can arrive
 * from another PC, a question can open or the time can change, and what went once never comes back.
 */
export async function removeOldLines(s: Services, stopped: () => boolean = () => false): Promise<void> {
  const chats = s.db.all<{ id: string }>(`SELECT id FROM conversations WHERE json_extract(settings, '$.keep') IN ('week', 'month', 'year')`);
  for (const { id } of chats) {
    try {
      let removed = 0;
      for (let portion = PORTION; portion === PORTION && !stopped(); removed += portion) {
        portion = removePortion(s, id);
        await new Promise((next) => setImmediate(next)); // calls and messages get their turn between two portions
      }
      if (removed) s.log.info('old messages removed', { conversationId: id, removed });
    } catch (error) {
      s.log.warn('old messages not removed', { conversationId: id, error: String(error) });
    }
  }
}

/** The oldest ones, as things stand now. A page drops only what one portion took: the next one may have another border. */
function removePortion(s: Services, conversationId: string): number {
  const chat = s.db.get<{ settings: string; chat_ref: string }>('SELECT settings, chat_ref FROM conversations WHERE id = ?', [conversationId]);
  const chatRef = chat?.chat_ref;
  if (!chat || !chatRef) return 0;
  const before = oldBefore(s.db, conversationId, json<ConversationSettings>(chat.settings, {}), s.clock.now());
  if (before === undefined) return 0;
  const rows = s.db.all<{ id: string; kind: Message['kind']; body: string; attachments: string; created_at: number }>(
    'SELECT id, kind, body, attachments, created_at FROM messages WHERE conversation_id = ? AND created_at < ? ORDER BY created_at LIMIT ?', [conversationId, before, PORTION]);
  if (!rows.length) return 0;
  const ids = rows.map((row) => row.id);
  const these = `(${ids.map(() => '?').join(', ')})`;
  const gone = rows.length < PORTION ? before : Number(rows.at(-1)!.created_at) + 1;
  const notes = new KvRepo(s.db);
  const read = new ConversationRepo(s.db).syncMembers(conversationId).find((member) => member.read_id)?.read_id;
  s.db.tx(() => {
    // The clean-up looks for other uses of a file only after this transaction.
    if (canReclaim(s.files)) queueReclaim(s.files, [...new Set([...rows.flatMap((row) => messageFileIds({ ...row, attachments: json(row.attachments, []) })), ...messageAppTakes(s.db, ids)])]);
    for (const ns of [BLOCK_STATE, APP_FILES_NS]) s.db.run(`DELETE FROM kv WHERE ns = ? AND ${ofMessages(ids.length)}`, [ns, ...ids]);
    s.db.run(`DELETE FROM messages_fts WHERE rowid IN (SELECT rowid FROM messages WHERE id IN ${these})`, ids);
    s.db.run(`DELETE FROM messages WHERE id IN ${these}`, ids);
    new Feed(s.db, () => s.clock.now()).keptOld('messages', ids);
    notes.set(OLD_GONE, chatRef, Math.max(gone, notes.get<number>(OLD_GONE, chatRef) ?? 0), s.clock.now());
    if (ids.includes(String(read))) notes.set(OLD_READ, chatRef, read, s.clock.now());
  });
  s.bus.emit('messages.oldRemoved', { conversationId, chatRef, before: gone });
  return rows.length;
}
