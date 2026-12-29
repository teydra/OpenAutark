// A chat's number routes a row; only its reference identifies it across number changes.
// Owns: one reference for the same chat on every PC, its draft and what its old messages left kept with it, and re-offering history with its parent.
// Never: hands a draft, pending send, recording or receipt to another chat.

import { isStamp } from '../../../shared/stamp.ts';
import { taskRoom } from './deleted-chats.ts';
import type { ConversationSettings } from '../../../shared/model/chat.ts';
import { ConversationRepo, OLD_READ } from '../../chat/conversation-repo.ts';
import { laterKeep } from '../../chat/keep.ts';
import { OLD_GONE } from '../../chat/lifecycle.ts';
import { moveOldLines, oldLineChat } from '../../chat/reclaim.ts';
import { SKEW_MS } from '../../company/heard.ts';
import { json, type Db } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';
import type { Entry, Feed } from './feed.ts';
import type { State, Wire } from './kinds/kind.ts';

/** kv: the lines of the change list, from (key) to (value), that carry a chat's reference out under the version it had. */
const AGAIN_NS = 'sync.again';

const chatLine = (kind: string) => kind === 'conversations' || kind === 'messages' || kind === 'chat_notes';
const removedTask = /^task:(\d{1,16})$/;
const markOf = /^chat:(\d{1,16}):([\w-]{1,512})(?::(\d{1,16}))?$/;

/** Between a person's own PCs only. An earlier app's removal has no identity. */
export function removedChat(line: Entry): Pick<Wire, 'chatRef' | 'chatCreatedAt' | 'roomTaskAt'> | undefined {
  if (line.gone && line.kind === 'tasks') {
    const at = removedTask.exec(line.h);
    if (at && Number.isSafeInteger(Number(at[1]))) return { roomTaskAt: Number(at[1]) };
    return;
  }
  const match = line.gone && chatLine(line.kind) && markOf.exec(line.h);
  if (match) return { chatRef: match[2], chatCreatedAt: Number(match[1]), roomTaskAt: match[3] ? Number(match[3]) : null };
}

/** A removal passed on to a third PC keeps its identity. If the sender knew none,
 * keep what the delete trigger noted here or what a previous removal already said. */
export function removedChatMark(wire: Wire, feed?: Feed): string {
  if (wire.k === 'tasks') {
    if (Number.isSafeInteger(wire.roomTaskAt)) return 'task:' + wire.roomTaskAt;
  } else if (!chatLine(wire.k)) return '';
  else if (typeof wire.chatRef === 'string' && Number.isSafeInteger(wire.chatCreatedAt)) {
    const task = Number.isSafeInteger(wire.roomTaskAt) ? ':' + wire.roomTaskAt : '';
    const mark = `chat:${wire.chatCreatedAt}:${wire.chatRef}${task}`;
    if (markOf.test(mark)) return mark;
  }
  const line = feed?.get(wire.k, wire.id);
  return line && removedChat(line) ? line.h : '';
}

/** What tells one task or chat from another under its number. */
export type Thing = Pick<Wire, 'chatRef' | 'chatCreatedAt' | 'roomTaskAt'>;

/** A reference derived at an upgrade can differ from PC to PC for one chat, which then began at the same time; two minted
 * when a chat was made never name the same one. */
const sameChat = (a: Thing, b: Thing): boolean => (Boolean(a.chatRef) && a.chatRef === b.chatRef)
  || (Number.isSafeInteger(a.chatCreatedAt) && a.chatCreatedAt === b.chatCreatedAt && !(a.chatRef?.startsWith('c_') && b.chatRef?.startsWith('c_')));

/** Whether two names under number `id` mean one thing; undefined: they do not say. A room can be opened twice for its task,
 * so where one side does not know the task, two references alone make no two rooms. */
export function sameThing(db: Db, kind: string, id: string, a: Thing, b: Thing): boolean | undefined {
  const [one, other] = [a.roomTaskAt, b.roomTaskAt];
  if (Number.isSafeInteger(one) && Number.isSafeInteger(other)) return one === other;
  if (kind === 'tasks') return undefined;
  if (sameChat(a, b)) return true;
  if (Number.isSafeInteger(one) || Number.isSafeInteger(other) || taskRoom(db, id)) return undefined;
  return a.chatRef && b.chatRef ? false : undefined;
}

/** The task or chat that has this number here. */
export function thingHere(db: Db, kind: string, id: string): Thing | undefined {
  if (kind === 'tasks') {
    const task = db.get<{ created_at: number }>('SELECT created_at FROM tasks WHERE id = ?', [id]);
    return task && { roomTaskAt: task.created_at };
  }
  const chat = localChat(db, id);
  return chat && { chatRef: chat.chat_ref, chatCreatedAt: chat.created_at, roomTaskAt: taskAt(db, id) ?? null };
}

/** kv sync.room: only while the room is here without its task. Its immutable reference, not the
 * number, carries the task's beginning across pages and restarts. Feed.watch also keeps it on
 * deleting a task first and transfers it to the removal mark when the room goes. */
const taskAt = (db: Db, id: string) => db.get<{ created_at: number }>(
  `SELECT created_at FROM tasks WHERE id = ?
   UNION ALL SELECT CAST(value AS INTEGER) FROM kv WHERE ns = 'sync.room'
     AND key = (SELECT chat_ref FROM conversations WHERE id = ?)`, [id, id])?.created_at;

/** Called inside the write transaction, after the room itself. */
export function noteRoom(db: Db, wire: Wire): void {
  if (Number.isSafeInteger(wire.roomTaskAt) && typeof wire.s?.chat_ref === 'string') {
    db.run(`INSERT OR REPLACE INTO kv (ns, key, value, updated_at)
      SELECT 'sync.room', chat_ref, ?, ? FROM conversations WHERE id = ? AND chat_ref = ?
      AND NOT EXISTS (SELECT 1 FROM tasks WHERE id = ?)`,
      [String(wire.roomTaskAt), wire.at, wire.id, wire.s.chat_ref, wire.id]);
  }
}

/** A removal made by an app before 0.3.76, or before its PC updated, names nothing. One made before the task or
 * chat here began cannot mean it: the number was given out again after a restore. A room is as old as its task.
 * What is older than the removal goes as ever, or no deletion on such a PC would count. */
function madeBefore(db: Db, { k, id, at, s, chatRef, roomTaskAt }: Wire): boolean {
  if (s || chatRef || Number.isSafeInteger(roomTaskAt) || (k !== 'tasks' && !chatLine(k))) return false;
  const room = k === 'messages' ? db.get<{ conversation_id: string }>('SELECT conversation_id FROM messages WHERE id = ?', [id])?.conversation_id : id;
  const began = room !== undefined && isStamp(room) ? taskAt(db, room) ?? (k === 'tasks' ? undefined : localChat(db, room)?.created_at) : undefined;
  return began !== undefined && began > at + SKEW_MS;
}

/** The other way round: a task or chat that comes and began after the one removed here is another one under its number.
 * That removal says nothing about it, whatever the versions say, and must not go out again above it. A removal that names
 * this very one is about it, however far a clock is off; a room opened twice is named by its task's beginning.
 * The notes of a chat have its number, so those that went with another chat say nothing about the notes of the one here. */
export function laterOne(db: Db, { k, id, s: row, roomTaskAt }: Wire, line: Entry): boolean {
  if ((k === 'chat_notes' || k === 'messages') && row && line.gone) {
    const chat = String(row.conversation_id), went = removedChat(line), here = went && thingHere(db, 'conversations', chat);
    if (!here) return false;
    const same = sameThing(db, 'conversations', chat, went, here);
    // Where the names do not say, as between a room and a chat: a chat that began after that removal is another one.
    const began = here.roomTaskAt ?? (roomTaskAt === undefined && taskRoom(db, chat) ? undefined : here.chatCreatedAt);
    return same === false || (same === undefined && Number(began ?? 0) > line.at + SKEW_MS);
  }
  if ((k !== 'tasks' && k !== 'conversations') || !row || !line.gone || !isStamp(id)) return false;
  const named = removedChat(line);
  if (named && k === 'tasks' && named.roomTaskAt === row.created_at) return false;
  if (named && k !== 'tasks' && sameChat(named, { chatRef: typeof row.chat_ref === 'string' ? row.chat_ref : undefined, chatCreatedAt: Number(row.created_at) })) return false;
  if (named && k !== 'tasks' && Number.isSafeInteger(roomTaskAt) && named.roomTaskAt === roomTaskAt) return false;
  // Another CEO's PC does not say when a room's task began, and the room itself can be opened long after that: with the
  // task unknown here too, only the versions decide.
  const began = k === 'tasks' ? row.created_at : roomTaskAt === undefined && taskRoom(db, id) ? taskAt(db, id) : roomTaskAt ?? row.created_at;
  return Number(began ?? 0) > line.at + SKEW_MS;
}

const localChat = (db: Db, id: string) => db.get<{ chat_ref: string; created_at: number }>('SELECT chat_ref, created_at FROM conversations WHERE id = ?', [id]);

/** Chats go first. A room can arrive before its task, and a task can arrive before either PC opens it.
 * A task alone must not make an unrelated chat here its room. Only sent between the same person's PCs. */
export function roomOfLine(db: Db, line: Entry): Pick<Wire, 'roomTaskAt' | 'roomRef'> | undefined {
  const { kind, id } = line;
  if (kind === 'tasks' && isStamp(id)) return { roomRef: line.gone ? null : localChat(db, id)?.chat_ref ?? null };
  if (!line.gone && (kind === 'conversations' || kind === 'reads' || kind === 'chat_notes') && isStamp(id)) {
    return { roomTaskAt: taskAt(db, id) ?? null };
  }
}

/** A PC restored from a copy can start a different chat under a number another PC still uses.
 * Neither version may replace the other. Keep each one where it is, including the draft and the members.
 * A task room, by contrast, can be opened independently on both PCs. A reference derived at upgrade
 * can differ from the original, but two references minted at creation never name the same chat.
 * Check after access and before even joining read marks. Parents precede their lines in one answer. */
export function otherChat(db: Db): (wire: Wire) => boolean {
  const apart = new Set<string>();
  return (wire) => {
    if (madeBefore(db, wire)) return true;
    const { k, s: row, chatRef, chatCreatedAt, roomTaskAt, roomRef } = wire;
    let { id } = wire;
    if (k === 'tasks' || (k === 'messages' && row)) {
      if (typeof row?.conversation_id === 'string' && apart.has(row.conversation_id)) return true;
      if (k !== 'tasks' || roomRef === undefined || !isStamp(id)) return false;
      const task = taskAt(db, id);
      // A restored counter can give two different tasks the same number. On removal the
      // row is gone, but a new sender keeps its creation time, even on a separate page.
      if (task !== undefined) return row ? task !== row.created_at : Number.isSafeInteger(roomTaskAt) && task !== roomTaskAt;
      // Even a task removal in the feed would make this chat a room (deleted-chats.ts).
      const here = localChat(db, id);
      return !!here && here.chat_ref !== roomRef;
    }
    if (!chatLine(k) && k !== 'reads') return false;
    if (k === 'messages') {
      if (!chatRef) return false;
      const message = db.get<{ conversation_id: string }>('SELECT conversation_id FROM messages WHERE id = ?', [id]);
      if (!message) return (oldLineChat(db, id) ?? chatRef) !== chatRef; // it went here as an old one
      id = message.conversation_id;
    }
    const parent = k === 'conversations' && row;
    if (apart.has(id)) return true;
    if (!isStamp(id) || (!parent && !chatRef)) return false;
    const here = localChat(db, id);
    const ref = parent ? parent.chat_ref : chatRef;
    if (here && here.chat_ref === ref) return false;
    // The room exception is for two openings of one task, not a chat that took its number.
    if (roomTaskAt !== undefined) {
      const task = taskAt(db, id);
      if (task !== undefined && task === roomTaskAt) return false;
      if (task !== undefined || (here && roomTaskAt !== null)) {
        if (parent) apart.add(id);
        return true;
      }
    } else if (k !== 'messages' && taskRoom(db, id)) return false;
    if (!here) return false;
    const began = parent ? parent.created_at : chatCreatedAt;
    if (here.created_at === began && !(here.chat_ref.startsWith('c_') && typeof ref === 'string' && ref.startsWith('c_'))) return false;
    if (parent) apart.add(id);
    return true;
  };
}

/** New chats carry a reference. A PC updating later may derive a different one (ConversationRepo.refFor),
 * especially if the number moved. The same version and the same beginning are the same chat: a member takes the company's reference, of two
 * company PCs the higher one stands. 'ours': the other PC has to hear this one's again. Called after the access check. */
export function settledChat(wire: Wire, line: Entry, company: { from: boolean; self: boolean }, read: () => State | undefined): State | 'ours' | undefined {
  if (wire.k !== 'conversations' || line.gone || wire.l <= 0 || wire.l !== line.l || wire.at !== line.at || wire.by !== line.by) return;
  const ref = wire.s?.chat_ref;
  if (typeof ref !== 'string' || !ref) return; // an older PC holds none
  const here = read();
  if (typeof here?.chat_ref !== 'string' || here.chat_ref === ref || here.created_at !== wire.s?.created_at) return;
  if (company.from && (!company.self || ref > here.chat_ref)) return { ...here, chat_ref: ref };
  return company.self ? 'ours' : undefined;
}

/** The row of this chat goes out once more under the version it has, also to the PC that wrote that version. */
export function noteAgain(db: Db, feed: Feed, line: Entry, now: number): void {
  feed.put(line.kind, line.id, line);
  const seq = feed.latest();
  new KvRepo(db).set(AGAIN_NS, String(seq), seq, now);
}

/** Whether `line` is such a row, noted above or by migration 159. The chat's next change is another line: its writer needs no copy. */
export const goesAgain = (db: Db, line: Entry): boolean =>
  line.kind === 'conversations' && new KvRepo(db).list<number>(AGAIN_NS).some((lines) => Number(lines.key) <= line.seq && line.seq <= lines.value);

/** A winning row replaces the previous identity (migration 159 retires its draft), except where it is the same chat.
 * Return true when this PC kept a later history setting. */
export function writeChat(db: Db, row: State, existed: boolean, put: (chat: State) => void, keeps = true): boolean {
  const id = String(row.id);
  const here = existed ? db.get<{ settings: string; chat_ref: string; created_at: number }>('SELECT settings, chat_ref, created_at FROM conversations WHERE id = ?', [id]) : undefined;
  const later = here && keeps && laterKeep(json<ConversationSettings>(here.settings, {}), json<ConversationSettings>(String(row.settings), {}));
  const same = here !== undefined && here.created_at === row.created_at;
  // An older PC sends no reference: the same number and beginning are this chat, anything else is another one.
  const ref = typeof row.chat_ref === 'string' && row.chat_ref ? row.chat_ref
    : same ? here.chat_ref : new ConversationRepo(db).refFor(id, Number(row.created_at));
  if (later) row.settings = JSON.stringify(later);
  put({ ...row, chat_ref: ref });
  if (same && here.chat_ref !== ref) {
    db.run(
      `INSERT INTO drafts (conversation_id, text, attachments, updated_at, secret_ids, chat_ref)
       SELECT conversation_id, text, attachments, updated_at, secret_ids, ? FROM held_drafts
       WHERE conversation_id = ? AND chat_ref = ? ORDER BY updated_at DESC LIMIT 1`,
      [ref, id, here.chat_ref],
    );
    db.run('DELETE FROM held_drafts WHERE conversation_id = ? AND chat_ref = ?', [id, here.chat_ref]);
    // What its old messages left here: how far they went, the read mark on one of them, the files they held.
    for (const ns of [OLD_GONE, OLD_READ]) db.run('UPDATE OR REPLACE kv SET key = ? WHERE ns = ? AND key = ?', [ref, ns, here.chat_ref]);
    moveOldLines(db, here.chat_ref, ref);
    // Committed history only. Re-sample those lines for phones; don't turn them into
    // new edits or translate the original sender's proof in message.meta.chatRef.
    db.run(
      `WITH replay AS MATERIALIZED (
         SELECT f.id, (SELECT MAX(seq) FROM feed) + ROW_NUMBER() OVER (ORDER BY f.seq) AS place
         FROM messages m JOIN feed f ON f.kind = 'messages' AND f.id = m.id
         WHERE m.conversation_id = ? AND f.gone = 0
       ) UPDATE feed SET seq = replay.place FROM replay WHERE feed.kind = 'messages' AND feed.id = replay.id`,
      [id],
    );
  }
  return Boolean(later);
}

/** A private space's mark stays: a PC that never made it (an older release, or away through a move) sends the row without.
 * `space_id` is set when the chat is made, and marked by each PC for itself when its agent moves into a private space
 * (chat/agent-space.ts) – a mark is no edit and must not outrank a rename or an archive made elsewhere (tables.ts `soft`). */
export function privateKept(db: Db, chat: Record<string, unknown>): Record<string, unknown> {
  const isPrivate = "SELECT 1 FROM spaces WHERE kind = 'private' AND id = ?";
  const here = db.get<{ space: string | null }>('SELECT space_id AS space FROM conversations WHERE id = ?', [String(chat.id)])?.space;
  if (!here || !db.get(isPrivate, [here]) || (chat.space_id && db.get(isPrivate, [String(chat.space_id)]))) return chat;
  return { ...chat, space_id: here };
}
