// Repository for the canonical message log and its full-text index.
// Owns: SQL for `messages` and `messages_fts` (rowid-linked, German-folded text), the re-seq of one
// message (B-047 D4: a run's answer moves to the end of its chat – the seq the service reserved
// is new, so UNIQUE(conversation_id, seq) holds, and the rowid, which links the FTS row, stays). A row left 'streaming' by an older version stays out of
// the index; the start-up reconcile takes only rows of runs of this PC. B-080: update
// also writes the time (a run's answer is dated when it arrives, chat/publish-message.ts – a synced row carries it to every
// PC and the phone). emptyAnswered finds the
// empty failed or platform-stopped rows of this PC's runs that their author answered later in the same chat (chat/lifecycle.ts).
// Schlank 26.11.2026 (one id): a sender's clientId names the message itself (messageIdFor) – the same line given twice, to
// this PC or to another one that syncs later, is one row with one id. The old client_id column is no longer written or read.
// Never: emits events or assigns seq on its own (the service reserves seq in its transaction).

import { taskDoneNewsSql } from './task-done-news.ts';
import { createHash } from 'node:crypto';
import { int, toJson, type Db } from '../db/database.ts';
import { CALL_ITEM_SQL, CALL_LINE_SQL } from '../../shared/model/call.ts';
import { nul } from '../store/rows.ts';
import { foldText, ftsQuery, ftsWordTerms } from '../../shared/text/normalize.ts';
import { isId, newId } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Message } from '../../shared/model/chat.ts';
import { toMessage } from '../../shared/model/from-row.ts';
import { FINISHED_SQL, NOTE_SQL, onlyFinished } from '../../shared/text/chat-marks.ts';

type Row = Record<string, unknown>;

/**
 * The id of a message sent with `clientId`: a page makes a message id itself (shared/ids.ts newId('msg')) and that is the
 * id; any other sender's key (a bridge's, an app's, the phone apps' own) becomes one by its hash with the chat. Without a
 * key the message gets a fresh id.
 */
export function messageIdFor(conversationId: string, clientId: string | undefined, now: number): string {
  if (!clientId) return newId('msg', now);
  if (isId(clientId, 'msg')) return clientId;
  return `msg_${createHash('sha256').update(`${conversationId}\n${clientId}`).digest('hex').slice(0, 32)}`;
}

/** What counts as unread for a reader (twice its id), over `messages`: not silent, not streaming, not its own, no call's line (3.1.91). */
export const UNREAD_SQL = `(silent = 0 OR ${taskDoneNewsSql('messages', '?')}) AND state != 'streaming' AND author_id != ? AND NOT ${CALL_LINE_SQL}`;
/** What a person sees: a non-silent line that is no call's, or a call's own item (3.1.91). */
const VISIBLE_SQL = `((silent = 0 AND NOT ${CALL_LINE_SQL}) OR ${CALL_ITEM_SQL})`;

/** A row as its Message – the one reading every device uses (shared/model/from-row.ts). */
export { toMessage };

/** Text that goes into the FTS index (folded); status lines and rows still streaming (B-075) are not indexed. */
function indexText(message: Pick<Message, 'kind' | 'body' | 'attachments' | 'state'>): string {
  if (message.kind === 'status' || message.state === 'streaming') return '';
  return foldText([message.body, ...message.attachments.map(file => file.name)].join(' ')).trim();
}

export class MessageRepo {
  private readonly db: Db;
  constructor(db: Db) { this.db = db; }

  get(id: string): Message | undefined {
    const row = this.db.get<Row>('SELECT * FROM messages WHERE id = ?', [id]);
    return row ? toMessage(row) : undefined;
  }

  /** Repeating a send, here or after sync on another PC, must only settle that exact line.
   * For a bound send its original proof matters, not just the chat that has this number now. */
  retry(id: string, conversationId: string, authorId: string, authorKind: Message['authorKind'], chatRef?: string): Message | undefined {
    const existing = this.get(id);
    if (!existing) return undefined;
    const same = existing.conversationId === conversationId && existing.authorId === authorId;
    if (chatRef !== undefined && (!same || existing.authorKind !== authorKind
      || existing.meta.chatRef !== chatRef || existing.state !== 'final')) {
      throw new WorkforceError('unavailable', 'Waiting for the sent line to match this chat.');
    }
    if (same) return existing;
    throw new WorkforceError('conflict', 'This message id names another message.', { details: { conversationId } });
  }

  insert(m: Message): boolean {
    const { changes } = this.db.run(
      `INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, kind, body, attachments, mentions, priority,
         reply_to, run_id, task_id, state, silent, meta, created_at, edited_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [m.id, m.conversationId, m.seq, m.authorId, m.authorKind, m.kind, m.body, toJson(m.attachments), toJson(m.mentions),
        m.priority, nul(m.replyTo), nul(m.runId), nul(m.taskId), m.state, int(m.silent), toJson(m.meta),
        m.createdAt, nul(m.editedAt)],
    );
    this.index(m);
    return changes === 1;
  }

  /** Persists mutable fields (body/state/meta/edit, B-080: the time) and refreshes the index. */
  update(m: Message): void {
    this.db.run(
      'UPDATE messages SET body = ?, state = ?, meta = ?, edited_at = ?, attachments = ?, mentions = ?, kind = ?, silent = ?, priority = ?, created_at = ? WHERE id = ?',
      [m.body, m.state, toJson(m.meta), nul(m.editedAt), toJson(m.attachments), toJson(m.mentions), m.kind, int(m.silent), m.priority, m.createdAt, m.id],
    );
    this.index(m);
  }

  /** Re-seq (B-047 D4): `seq` was just reserved by the service (ConversationRepo.nextSeq), so it is free. */
  moveToSeq(id: string, seq: number): void {
    this.db.run('UPDATE messages SET seq = ? WHERE id = ?', [seq, id]);
  }

  delete(id: string): void {
    this.unindex(id);
    this.db.run('DELETE FROM messages WHERE id = ?', [id]);
  }

  /** Removes index rows of a whole conversation (before the cascade delete). */
  unindexConversation(conversationId: string): void {
    this.db.run('DELETE FROM messages_fts WHERE rowid IN (SELECT rowid FROM messages WHERE conversation_id = ?)', [conversationId]);
  }

  private index(m: Message): void {
    this.unindex(m.id);
    const text = indexText(m);
    if (!text) return;
    this.db.run(
      'INSERT INTO messages_fts (rowid, message_id, conversation_id, text) SELECT rowid, id, conversation_id, ? FROM messages WHERE id = ?',
      [text, m.id],
    );
  }

  private unindex(id: string): void {
    this.db.run('DELETE FROM messages_fts WHERE rowid = (SELECT rowid FROM messages WHERE id = ?)', [id]);
  }

  /** Page of a conversation in ascending seq order. */
  page(conversationId: string, options: { afterSeq?: number; beforeSeq?: number; limit?: number } = {}): Message[] {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);
    const before = options.beforeSeq ?? Number.MAX_SAFE_INTEGER;
    if (options.afterSeq !== undefined) {
      return this.db
        .all<Row>('SELECT * FROM messages WHERE conversation_id = ? AND seq > ? AND seq < ? ORDER BY seq ASC LIMIT ?', [conversationId, options.afterSeq, before, limit])
        .map(toMessage);
    }
    return this.db
      .all<Row>('SELECT * FROM messages WHERE conversation_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?', [conversationId, before, limit])
      .map(toMessage)
      .reverse();
  }

  /**
   * Unread for a reader – after its cursor, not silent, not streaming, not authored by itself, not a call's line (3.1.91) –
   * and how many of them are marked important (priority 'important'): one query, for list rows. Only when one of them is
   * marked finished are the rows read too: `finished` when nothing among them is left for the reader (onlyFinished).
   */
  unreadCounts(conversationId: string, readerId: string, readSeq: number): { unread: number; important: number; finished?: true } {
    const unread = `FROM messages WHERE conversation_id = ? AND seq > ? AND ${UNREAD_SQL}`;
    const params = [conversationId, readSeq, readerId, readerId];
    const row = this.db.get<{ n: number; important: number | null; marked: number | null }>(
      `SELECT COUNT(*) AS n, SUM(CASE WHEN priority = 'important' AND NOT ${FINISHED_SQL} THEN 1 ELSE 0 END) AS important, MAX(${FINISHED_SQL}) AS marked ${unread}`, params,
    );
    const finished = Number(row?.marked ?? 0) === 1 && onlyFinished(this.db.all<Row>(`SELECT * ${unread}`, params).map(toMessage));
    return { unread: Number(row?.n ?? 0), important: Number(row?.important ?? 0), ...(finished ? { finished } : {}) };
  }

  /** The newest silent message of an agent after `afterSeq` (the chat's last visible one): what the list shows as its preview. */
  note(conversationId: string, afterSeq: number): Message | undefined {
    const row = this.db.get<Row>(`SELECT * FROM messages WHERE conversation_id = ? AND seq > ? AND ${NOTE_SQL} ORDER BY seq DESC LIMIT 1`, [conversationId, afterSeq]);
    return row ? toMessage(row) : undefined;
  }

  /** Last visible message, for list previews: a non-silent one that is no call's line, or a call's own item (3.1.91). */
  last(conversationId: string): Message | undefined {
    const row = this.db.get<Row>(
      `SELECT * FROM messages WHERE conversation_id = ? AND ${VISIBLE_SQL} ORDER BY seq DESC LIMIT 1`,
      [conversationId],
    );
    return row ? toMessage(row) : undefined;
  }

  /** When the oldest message a reader has not read was written. */
  oldestUnread(conversationId: string, readerId: string, readSeq: number): number | undefined {
    const row = this.db.get<{ at: number | null }>(
      `SELECT MIN(created_at) AS at FROM messages WHERE conversation_id = ? AND seq > ? AND ${UNREAD_SQL}`, [conversationId, readSeq, readerId, readerId]);
    return row?.at == null ? undefined : Number(row.at);
  }

  /** When the oldest of the newest `count` messages was written, by when they were written (one can arrive long after): those a person sees, and quiet ones only where there are fewer. */
  oldestOfLast(conversationId: string, count: number): number | undefined {
    const row = this.db.get<{ at: number | null }>(
      `SELECT MIN(created_at) AS at FROM (SELECT created_at FROM messages WHERE conversation_id = ? ORDER BY ${VISIBLE_SQL} DESC, created_at DESC LIMIT ?)`, [conversationId, count]);
    return row?.at == null ? undefined : Number(row.at);
  }

  /** How many messages a person sees were written before this time. */
  seenBefore(conversationId: string, before: number): number {
    return Number(this.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND created_at < ? AND ${VISIBLE_SQL}`, [conversationId, before])!.n);
  }

  /** Streaming rows of this PC (no run, or a run in its own journal) – a synced row of another PC's run is that PC's to end (B-075). */
  streaming(): Message[] {
    return this.db.all<Row>(`SELECT * FROM messages WHERE state = 'streaming' AND (run_id IS NULL OR run_id IN (SELECT id FROM runs))`).map(toMessage);
  }

  /**
   * B-080 wave 3 (start-time repair): this PC's agent rows without text or files that ended 'failed', or 'stopped' by the
   * platform (the person's own Stop leaves a quiet row – silent – that stays), and that their author answered later in the
   * same chat with a final text line.
   */
  emptyAnswered(): Message[] {
    return this.db.all<Row>(
      `SELECT * FROM messages m WHERE m.author_kind = 'agent' AND m.kind = 'text' AND (m.state = 'failed' OR (m.state = 'stopped' AND m.silent = 0))
       AND trim(m.body) = '' AND (m.attachments IS NULL OR m.attachments IN ('[]', 'null')) AND m.run_id IN (SELECT id FROM runs)
       AND EXISTS (SELECT 1 FROM messages a WHERE a.conversation_id = m.conversation_id AND a.author_id = m.author_id AND a.seq > m.seq AND a.kind = 'text' AND a.state = 'final')
       ORDER BY m.conversation_id, m.seq`,
    ).map(toMessage);
  }

  /** Whether anything other than message `id` was posted in the chat after `seq` (its answer then moves to the end). */
  postedAfter(conversationId: string, id: string, seq: number): boolean {
    return Boolean(this.db.get('SELECT 1 FROM messages WHERE conversation_id = ? AND seq > ? AND id != ? LIMIT 1', [conversationId, seq, id]));
  }

  /** Agent searches always require active membership, even with an explicit chat id. */
  search(text: string, options: { conversationId?: string; memberId?: string; limit?: number; excludeConversations?: readonly string[] }, ranked = false): Message[] {
    const { memberId } = options;
    if ((ranked || 'memberId' in options) && (typeof memberId !== 'string' || !memberId.trim())) return [];
    const query = ranked ? ftsWordTerms(text) : ftsQuery(text);
    if (!query.length) return [];
    const where = [ranked ? 'messages_fts MATCH term.value' : 'messages_fts MATCH ?'];
    const params: Array<string | number> = [typeof query === 'string' ? query : JSON.stringify(query)];
    if (options.conversationId) { where.push('m.conversation_id = ?'); params.push(options.conversationId); }
    if (memberId) {
      where.push('EXISTS (SELECT 1 FROM members mb WHERE mb.conversation_id = m.conversation_id AND mb.member_id = ? AND mb.left_at IS NULL)');
      params.push(memberId);
    }
    if (options.excludeConversations?.length) { where.push('m.conversation_id NOT IN (SELECT value FROM json_each(?))'); params.push(JSON.stringify(options.excludeConversations)); } // F-52: chats out of a turn's reach
    params.push(Math.min(Math.max(options.limit ?? 20, 1), 200));

    // BM25 uses statistics from every chat. Only unscoped searches may use it.
    const memberOrder = 'm.created_at DESC, m.id';
    const prefixOrder = memberId ? memberOrder : 'bm25(messages_fts) ASC, m.created_at DESC';
    // One index lookup per distinct term (at most 12). Each eligible row contributes once per
    // matched term, regardless of repetitions or the frequency of that term in other chats.
    const sql = ranked
      ? `WITH hits AS (
           SELECT m.rowid AS rid, count(*) AS coverage
           FROM json_each(?) term CROSS JOIN messages_fts JOIN messages m ON m.rowid = messages_fts.rowid
           WHERE ${where.join(' AND ')} GROUP BY m.rowid
         )
         SELECT m.* FROM hits JOIN messages m ON m.rowid = hits.rid
         ORDER BY hits.coverage DESC, ${memberOrder} LIMIT ?`
      : `SELECT m.* FROM messages_fts JOIN messages m ON m.rowid = messages_fts.rowid
         WHERE ${where.join(' AND ')} ORDER BY ${prefixOrder} LIMIT ?`;
    return this.db.all<Row>(sql, params).map(toMessage);
  }

  /** Recall (knowledge/recall.ts): the member's lines that hold the rarest of these words, best first. A word weighs by how few of
   *  the member's own lines hold it (counted here, never from chats it is not in, as bm25 would), a word most of them hold not at all;
   *  a long line does not win by length alone. `words` holds at most RECALL_WORDS of them. */
  weighted(text: string, options: { memberId: string; limit: number; excludeConversations?: readonly string[] }): Array<{ message: Message; score: number; words: number }> {
    const terms = ftsWordTerms(text, RECALL_WORDS);
    if (!terms.length || !options.memberId.trim()) return [];
    const scope = ['EXISTS (SELECT 1 FROM members mb WHERE mb.conversation_id = m.conversation_id AND mb.member_id = ? AND mb.left_at IS NULL)', "m.state = 'final'"];
    const params: Array<string | number> = [options.memberId];
    if (options.excludeConversations?.length) { scope.push('m.conversation_id NOT IN (SELECT value FROM json_each(?))'); params.push(JSON.stringify(options.excludeConversations)); }
    const all = this.db.get<{ n: number; chars: number }>(`SELECT count(*) AS n, avg(length(m.body)) AS chars FROM messages m WHERE ${scope.join(' AND ')}`, params);
    const total = all?.n ?? 0;
    if (!total) return [];
    const pairs = this.db.all<{ rid: number; term: number }>(
      `SELECT m.rowid AS rid, term.key AS term FROM json_each(?) term CROSS JOIN messages_fts JOIN messages m ON m.rowid = messages_fts.rowid
        WHERE messages_fts MATCH term.value AND ${scope.join(' AND ')}`, [JSON.stringify(terms), ...params]);
    const held = new Map<number, number>();
    for (const { term } of pairs) held.set(term, (held.get(term) ?? 0) + 1);
    // A word in more than a fifth of the lines says nothing about which one is meant.
    const weight = new Map([...held].filter(([, n]) => total < 20 || n <= total / 5).map(([term, n]) => [term, Math.log(1 + total / n)]));
    const rows = new Map<number, { score: number; words: number }>();
    for (const { rid, term } of pairs) {
      const w = weight.get(term);
      if (w === undefined) continue;
      const row = rows.get(rid) ?? { score: 0, words: 0 };
      row.score += w;
      row.words += 1;
      rows.set(rid, row);
    }
    const best = [...rows].sort((a, b) => b[1].score - a[1].score).slice(0, Math.max(options.limit * 4, 40));
    if (!best.length) return [];
    const found = new Map(this.db.all<Row & { rid: number }>(`SELECT m.rowid AS rid, m.* FROM messages m WHERE m.rowid IN (SELECT value FROM json_each(?))`, [JSON.stringify(best.map(([rid]) => rid))])
      .map((row) => [row.rid, row]));
    const chars = Math.max(all?.chars ?? 0, 200);
    return best.flatMap(([rid, row]) => {
      const raw = found.get(rid);
      if (!raw) return [];
      const message = toMessage(raw);
      // Length tempers the sum a little: a long report holds many words by chance.
      return [{ message, score: row.score / Math.sqrt(Math.max(1, message.body.length / chars)), words: row.words }];
    }).sort((a, b) => b.score - a.score || b.message.createdAt - a.message.createdAt).slice(0, options.limit);
  }
}

/** The most distinct words a recall search weighs (message-repo.ts weighted). */
export const RECALL_WORDS = 60;
