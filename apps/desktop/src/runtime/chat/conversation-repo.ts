// Repository for conversations, members and drafts (SQL only).
// Owns: row ↔ model mapping and statements for `conversations`, `members`, `drafts`, the members' form between
// linked PCs (read cursors by message id), and the device a person's cursor last moved on (migration 150).
// Never: emits events, wakes agents or decides policy (that is chat/service.ts).

import { randomUUID } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import { int, json, toJson, type Db } from '../db/database.ts';
import { compact, nul } from '../store/rows.ts';
import type { Conversation, Member } from '../../shared/model/chat.ts';
import { chatRefOf } from '../../shared/model/chat-ref.ts';
import { toConversation, toMember } from '../../shared/model/from-row.ts';
import { sharedSql } from './shared-rooms.ts';

type Row = Record<string, unknown>;

/** A row as its model – the one reading every device uses (shared/model/from-row.ts). */
export { toConversation, toMember };

/** Keyed by chat reference: the line the owner's read mark stood on, when it went from this PC as old (chat/old-lines.ts). */
export const OLD_READ = 'old_lines_read';

export class ConversationRepo {
  private readonly db: Db;
  constructor(db: Db) { this.db = db; }

  get(id: string): Conversation | undefined {
    const row = this.db.get<Row>('SELECT * FROM conversations WHERE id = ?', [id]);
    return row ? compact(toConversation(row)) : undefined;
  }

  /**
   * A chat from before references: derive the same one as migration 159 on the other PCs.
   * New chats carry their own reference from creation (create.ts).
   */
  refFor(id: string, createdAt: number): string {
    const ref = chatRefOf(id, createdAt);
    const other = this.db.get('SELECT 1 FROM conversations WHERE chat_ref = ? AND id <> ?', [ref, id]);
    return other ? randomUUID() : ref; // that chat has moved on to another number and took its reference along
  }

  insert(c: Conversation): void {
    this.db.run(
      `INSERT INTO conversations (id, title, title_named, space_id, created_by, pinned, settings, last_message_at, last_seq, created_at, updated_at, chat_ref)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [c.id, c.title, int(c.titleNamed), nul(c.spaceId), c.createdBy, int(c.pinned), toJson(c.settings), nul(c.lastMessageAt), c.lastSeq, c.createdAt, c.updatedAt, c.chatRef ?? this.refFor(c.id, c.createdAt)],
    );
  }

  update(c: Conversation): void {
    this.db.run(
      `UPDATE conversations SET title = ?, title_named = ?, space_id = ?, pinned = ?, settings = ?, updated_at = ?, archived_at = ? WHERE id = ?`,
      [c.title, int(c.titleNamed), nul(c.spaceId), int(c.pinned), toJson(c.settings), c.updatedAt, nul(c.archivedAt), c.id],
    );
  }

  /**
   * Reserves the next per-conversation seq (call inside a transaction). `quiet` leaves the chat's
   * last_message_at and updated_at alone – a silent line (a status line, an agent's quiet line, C6: the notice of the
   * person's edit or delete, chat/message-edits.ts) must not move the chat up the person's list.
   */
  nextSeq(id: string, at: number, options: { quiet?: boolean } = {}): number {
    const row = options.quiet
      ? this.db.get<{ last_seq: number }>('UPDATE conversations SET last_seq = last_seq + 1 WHERE id = ? RETURNING last_seq', [id])
      : this.db.get<{ last_seq: number }>(
        'UPDATE conversations SET last_seq = last_seq + 1, last_message_at = ?, updated_at = ? WHERE id = ? RETURNING last_seq',
        [at, at, id],
      );
    if (!row) throw new Error(`conversation ${id} missing`);
    return Number(row.last_seq);
  }

  /** Visible list rows: not archived, never a task's room (a task has its id, tasks/thread.ts) unless `threads`, pinned first, most recent activity first. */
  list(options: { includeArchived?: boolean; forMember?: string; threads?: boolean } = {}): Conversation[] {
    const where: string[] = [];
    const params: string[] = [];
    if (!options.includeArchived) where.push('c.archived_at IS NULL');
    if (!options.threads) where.push('NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = c.id)');
    if (options.forMember) {
      where.push('EXISTS (SELECT 1 FROM members m WHERE m.conversation_id = c.id AND m.member_id = ? AND m.left_at IS NULL)');
      params.push(options.forMember);
    }
    const sql = `SELECT c.* FROM conversations c ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY c.pinned DESC, COALESCE(c.last_message_at, c.created_at) DESC`;
    return this.db.all<Row>(sql, params).map(row => compact(toConversation(row)));
  }

  delete(id: string): void {
    this.db.run('DELETE FROM conversations WHERE id = ?', [id]);
  }

  // ------------------------------------------------------------- members

  members(conversationId: string): Member[] {
    return this.db
      .all<Row>(
        `SELECT * FROM members WHERE conversation_id = ? AND left_at IS NULL ORDER BY joined_at, CASE kind WHEN 'human' THEN 0 ELSE 1 END, member_id`,
        [conversationId],
      )
      .map(toMember);
  }

  /** Active members of many conversations at once (list projection). */
  membersOf(ids: string[]): Map<string, Member[]> {
    const out = new Map<string, Member[]>();
    if (!ids.length) return out;
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const rows = this.db.all<Row>(
        `SELECT * FROM members WHERE left_at IS NULL AND conversation_id IN (${chunk.map(() => '?').join(',')}) ORDER BY joined_at, CASE kind WHEN 'human' THEN 0 ELSE 1 END, member_id`,
        chunk,
      );
      for (const row of rows) {
        const member = toMember(row);
        const list = out.get(member.conversationId) ?? [];
        list.push(member);
        out.set(member.conversationId, list);
      }
    }
    return out;
  }

  member(conversationId: string, memberId: string): Member | undefined {
    const row = this.db.get<Row>('SELECT * FROM members WHERE conversation_id = ? AND member_id = ?', [conversationId, memberId]);
    return row ? toMember(row) : undefined;
  }

  /** Inserts or re-activates a member. */
  upsertMember(m: Member): void {
    this.db.run(
      `INSERT INTO members (conversation_id, member_id, kind, role, read_seq, joined_at, left_at) VALUES (?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT(conversation_id, member_id) DO UPDATE SET kind = excluded.kind, role = excluded.role,
         read_seq = MAX(members.read_seq, excluded.read_seq), joined_at = excluded.joined_at, left_at = NULL`,
      [m.conversationId, m.memberId, m.kind, m.role, m.readSeq, m.joinedAt],
    );
  }

  setRole(conversationId: string, memberId: string, role: Member['role']): void {
    this.db.run('UPDATE members SET role = ? WHERE conversation_id = ? AND member_id = ?', [role, conversationId, memberId]);
  }

  leave(conversationId: string, memberId: string, at: number): boolean {
    return this.db.run(
      'UPDATE members SET left_at = ? WHERE conversation_id = ? AND member_id = ? AND left_at IS NULL',
      [at, conversationId, memberId],
    ).changes > 0;
  }

  /**
   * Cursor only moves forward. Returns true when it moved. `device` (a devices row id): the person read on it – lines
   * (read_device_from, read_device_to] were read there (migration 150). A move on the same device right after extends that
   * run; a move without one leaves it as it is, so the lines it moved over stay without a device.
   */
  advanceRead(conversationId: string, memberId: string, seq: number, device?: string): boolean {
    const on = device || null;
    return this.db.run(
      `UPDATE members SET read_device_from = CASE WHEN ? IS NULL THEN read_device_from WHEN read_device IS ? AND read_device_to = read_seq THEN read_device_from ELSE read_seq END,
         read_device_to = CASE WHEN ? IS NULL THEN read_device_to ELSE ? END, read_device = COALESCE(?, read_device), read_seq = ?
       WHERE conversation_id = ? AND member_id = ? AND read_seq < ?`,
      [on, on, on, seq, on, seq, conversationId, memberId, seq],
    ).changes > 0;
  }

  /**
   * Migration 150: the run of lines a member last read on one device, as it travels to my other PCs in the 'reads' unit
   * (devices/sync/kinds/rows.ts): [device row id, the id of the last line before the run or '', the id of its last line] – none when
   * no device is known.
   */
  readOn(conversationId: string, memberId: string): [string, string, string] | [] {
    const last = (column: string) => `(SELECT x.id FROM messages x WHERE x.conversation_id = m.conversation_id AND x.seq <= m.${column} ORDER BY x.seq DESC LIMIT 1)`;
    const row = this.db.get<{ device: string; from_id: string | null; to_id: string | null }>(
      `SELECT m.read_device AS device, ${last('read_device_from')} AS from_id, ${last('read_device_to')} AS to_id FROM members m
       WHERE m.conversation_id = ? AND m.member_id = ? AND m.read_device IS NOT NULL`, [conversationId, memberId]);
    return row?.to_id ? [String(row.device), row.from_id ?? '', row.to_id] : [];
  }

  /** Migration 150: a run another PC tells ([device row id here, from line id or '', to line id]) – kept when it reaches further than the one here and both lines are here. */
  private takeOn(conversationId: string, memberId: string, on: readonly unknown[] | undefined): void {
    const [device, fromId, toId] = on ?? [];
    if (typeof device !== 'string' || !device || typeof fromId !== 'string' || typeof toId !== 'string') return;
    const to = this.seqOf(conversationId, toId);
    const from = fromId ? this.seqOf(conversationId, fromId) : 0;
    if (to === undefined || from === undefined || from >= to) return;
    this.db.run(
      `UPDATE members SET read_device_from = CASE WHEN read_device IS ? AND read_device_to >= ? THEN MIN(read_device_from, ?) ELSE ? END, read_device_to = ?, read_device = ?
       WHERE conversation_id = ? AND member_id = ? AND read_seq >= ? AND (read_device_to IS NULL OR read_device_to < ?)`,
      [device, from, from, from, to, device, conversationId, memberId, to, to],
    );
  }

  private seqOf(conversationId: string, messageId: string): number | undefined {
    const seq = this.db.get<{ seq: number }>('SELECT seq FROM messages WHERE id = ? AND conversation_id = ?', [messageId, conversationId])?.seq;
    return seq === undefined ? undefined : Number(seq);
  }

  /**
   * B-078: the members as they travel between linked PCs (devices/sync/tables.ts) – the owner's read cursor as `read_id`,
   * the id of the last message read, since seqs are per PC (a person's cursor stays with each PC). When every message read went
   * here as old, it is the one the cursor stood on: another PC may still have it, and its count of unread ones needs it.
   */
  syncMembers(conversationId: string): Row[] {
    return this.db.all<Row>(
      `SELECT m.member_id, m.kind, m.role, m.joined_at, m.left_at, CASE WHEN m.member_id = 'human' THEN ifnull((SELECT x.id FROM messages x
         WHERE x.conversation_id = m.conversation_id AND x.seq <= m.read_seq ORDER BY x.seq DESC LIMIT 1),
         (SELECT json_extract(kv.value, '$') FROM conversations c JOIN kv ON kv.ns = ? AND kv.key = c.chat_ref WHERE c.id = m.conversation_id)) END AS read_id
       FROM members m WHERE m.conversation_id = ? ORDER BY m.member_id`, [OLD_READ, conversationId],
    ).map(({ read_id, ...member }) => (read_id ? { ...member, read_id } : member));
  }

  /**
   * B-078: a read cursor from another PC – onto that message's seq here, never back; 'missing' when the message is not here,
   * 'ahead' when a later line is read here. `on`: where the person read, as that PC says it (`readOn`, the device already this PC's row id).
   * `before`: a line here that PC did not know; the cursor stops before it.
   */
  takeRead(conversationId: string, memberId: string, messageId: string, on?: readonly unknown[], before?: number): 'moved' | 'kept' | 'ahead' | 'missing' {
    const seq = this.seqOf(conversationId, messageId);
    if (seq === undefined) return 'missing';
    const moved = this.advanceRead(conversationId, memberId, before === undefined ? seq : Math.min(seq, before - 1));
    this.takeOn(conversationId, memberId, on);
    if (moved) return 'moved';
    return this.db.get('SELECT 1 FROM members m JOIN messages x ON x.conversation_id = m.conversation_id AND x.seq > ? AND x.seq <= m.read_seq WHERE m.conversation_id = ? AND m.member_id = ?', [seq, conversationId, memberId]) ? 'ahead' : 'kept';
  }

  /** Puts the cursor exactly there, also back: only for an agent that comes from another PC (agents/move-reads.ts). True when it moved. */
  setRead(conversationId: string, memberId: string, seq: number): boolean {
    return this.db.run('UPDATE members SET read_seq = ? WHERE conversation_id = ? AND member_id = ? AND read_seq <> ?', [seq, conversationId, memberId, seq]).changes > 0;
  }

  /** Moves the cursor onto `seq` only when the member had seen everything before it. */
  advanceReadIfCaughtUp(conversationId: string, memberId: string, seq: number): void {
    this.db.run(
      'UPDATE members SET read_seq = ? WHERE conversation_id = ? AND member_id = ? AND read_seq = ?',
      [seq, conversationId, memberId, seq - 1],
    );
  }

  // ------------------------------------------------------------- drafts

  draft(conversationId: string): { text: string; attachments: unknown[] } | undefined {
    const row = this.db.get<Row>('SELECT d.text, d.attachments FROM drafts d JOIN conversations c ON d.conversation_id = c.id AND d.chat_ref = c.chat_ref WHERE d.conversation_id = ?', [conversationId]);
    return row ? { text: String(row.text), attachments: json<unknown[]>(row.attachments, []) } : undefined;
  }

  drafts(ids: string[]): Map<string, string> {
    const out = new Map<string, string>();
    if (!ids.length) return out;
    const rows = this.db.all<Row>(`SELECT d.conversation_id, d.text FROM drafts d JOIN conversations c ON d.conversation_id = c.id AND d.chat_ref = c.chat_ref WHERE d.conversation_id IN (${ids.map(() => '?').join(',')})`, ids);
    for (const row of rows) if (String(row.text)) out.set(String(row.conversation_id), String(row.text));
    return out;
  }

  saveDraft(conversationId: string, text: string, attachments: unknown[], at: number, secrets: string[] = [], chatRef?: string): void {
    // Internal callers save the current draft. An older client ('') cannot confirm or clear a bound one.
    const ref = chatRef ?? this.get(conversationId)?.chatRef;
    const previous = this.db.get<Row>('SELECT chat_ref FROM drafts WHERE conversation_id = ?', [conversationId]);
    if (previous?.chat_ref && previous.chat_ref !== ref) throw new WorkforceError('unavailable', 'Refresh the chat before saving.');
    if (previous && !previous.chat_ref && ref) {
      this.db.run(`INSERT INTO held_drafts SELECT conversation_id, chat_ref, text, attachments, updated_at, secret_ids
        FROM drafts WHERE conversation_id = ?`, [conversationId]);
    }
    if (!text.trim() && !attachments.length && !secrets.length) {
      this.db.run('DELETE FROM drafts WHERE conversation_id = ?', [conversationId]);
      return;
    }
    this.db.run(
      `INSERT INTO drafts (conversation_id, text, attachments, updated_at, secret_ids, chat_ref) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(conversation_id) DO UPDATE SET text = excluded.text, attachments = excluded.attachments, updated_at = excluded.updated_at, secret_ids = excluded.secret_ids, chat_ref = excluded.chat_ref`,
      [conversationId, text, toJson(attachments), at, toJson(secrets), ref || null],
    );
  }

  /** Which of `ids` are tasks' rooms, as their summary says it: a task has that id (rebuild tasks P1 – never the id's form); `shared`: two or more agents write in it (chat/shared-rooms.ts) – then with the task's title, as a window lists it and may hold no copy of an older task. */
  taskRooms(ids: string[]): Map<string, { task: true; shared?: true; displayTitle?: string }> {
    const out = new Map<string, { task: true; shared?: true; displayTitle?: string }>();
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const rows = this.db.all<Row>(`SELECT t.id, t.title, ${sharedSql('t.id')} AS shared FROM tasks t WHERE t.id IN (${chunk.map(() => '?').join(',')})`, chunk);
      for (const row of rows) out.set(String(row.id), row.shared ? { task: true, shared: true, displayTitle: String(row.title) } : { task: true });
    }
    return out;
  }

  /** Open top-level tasks per conversation (list badge). */
  openTasks(ids: string[]): Map<string, number> {
    const out = new Map<string, number>();
    if (!ids.length) return out;
    const rows = this.db.all<Row>(
      `SELECT conversation_id, COUNT(*) AS n FROM tasks WHERE parent_id IS NULL AND status IN ('open', 'waiting')
       AND conversation_id IN (${ids.map(() => '?').join(',')}) GROUP BY conversation_id`,
      ids,
    );
    for (const row of rows) out.set(String(row.conversation_id), Number(row.n));
    return out;
  }
}
