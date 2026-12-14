// The context ledger's rows (B-048 E1, table context_items – migration 77).
// The key is (agent, thread) – 13.11.2026: one context per agent, so its main thread holds the lines of every chat it saw.
// Owns: the SQL of context_items: row ↔ LedgerItem, id allocation (m<n> counting the thread's messages, t/s/r/a/f/c from one
// counter per agent and thread – each the highest number used plus one, and rows are never deleted one by one, so a number is never used twice), the monotonic order, the agent's turn count in the chat (distinct runs –
// the unit of a pin), pins, marks and the applied state of a rebuild, the copy that starts a fork's record (F26). B-049 F9: whether a row is NESTED (a call made
// inside a code-mode script) is derived only from admitted journal keys – the call id there starts with "exec-"
// (shared NESTED_CALL_PREFIX) – so rows captured before F9 count too, without a column; a pin's room counts no nested row
// and no checkpoint (a hand-over is pinned by the fold, not out of the room the agent keeps things in). KI-Runde 17.11.2026:
// the rows of one tool by its journal name (callItems – the fold leaves the tasks.update calls that finished a task, Quests
// round 20.11.2026: their arguments hold status done or dropped) and a pin set directly (pin).
// Never: decides what to capture or mark, reads originals or deletes rows other than a removed chat's.

import { randomUUID } from 'node:crypto';
import { KvRepo } from '../../store/kv.ts';
import { isSplitThread } from '../../../shared/model/splits.ts';
import type { LedgerProjection } from '../../contracts/ledger.ts';
import type { FileStore } from '../../contracts.ts';
import type { Db } from '../../db/database.ts';
import { RUN_ACCESS, readJournal, omission, unresolved, type JournalReader } from './originals.ts';
import { TRACE_CALL_PREFIX } from '../../../shared/model/subconscious.ts';
import { CODE_EXEC, CODE_WAIT } from '../../engines/code-mode.ts';
import { KIND_PREFIX, type FileObservation, type LedgerItem, type LedgerKind, type LedgerState, type MarkBy } from '../../../shared/model/context-ledger.ts';

export interface LedgerRow {
  agent_id: string;
  conversation_id: string;
  item_id: string;
  kind: LedgerKind;
  run_id: string | null;
  order: number;
  created_at: number;
  tokens: number;
  title: string;
  state: LedgerState;
  condensed: string | null;
  pinned_until: number | null;
  origin_engine: string | null;
  origin_model: string | null;
  ref: string | null;
  applied: LedgerState;
  marked_by: MarkBy | null;
  mark_reason: string | null;
  marked_at: number | null;
  bytes: number;
  pruned_at: number | null;
  /** B-049 F9: 1 when the row is a call made inside a code-mode script (read from its journal row, not stored). */
  nested?: number;
  file_observation?: string | null;
  pc?: string | null;
}

export type ReplayChange = Pick<LedgerRow, 'order' | 'tokens' | 'state' | 'applied' | 'condensed'>;

export type NewRow = Pick<LedgerRow, 'agent_id' | 'conversation_id' | 'kind' | 'run_id' | 'created_at' | 'tokens' | 'title' | 'origin_engine' | 'origin_model' | 'ref' | 'bytes'>;

const COLUMNS = `agent_id, conversation_id, item_id, kind, run_id, "order", created_at, tokens, title, state, condensed, pinned_until, origin_engine, origin_model, ref, applied, marked_by, mark_reason, marked_at, bytes, pruned_at`;
// Stage local and PC previews alike. Even a mislabeled row can point at a
// denied tool. SQLite CASE keeps its title, condensation and reason unread.
const DEFER = `kind IN ('tool','skill','file') OR (ref GLOB 'item:*' AND EXISTS (
  SELECT 1 FROM run_items ri WHERE ri.id = substr(context_items.ref, 6)
    AND (ri.kind IN ('tool_call','tool_result') OR ri.name = 'chat.search')))`;
const PROJECTED = COLUMNS.replace('title', `CASE WHEN ${DEFER} THEN '' ELSE title END AS title`)
  .replace('condensed', `CASE WHEN ${DEFER} THEN NULL ELSE condensed END AS condensed`)
  .replace('mark_reason', `CASE WHEN ${DEFER} THEN NULL ELSE mark_reason END AS mark_reason`) + ', pc';
const PIN_FIELDS = COLUMNS.replace('title', "'' AS title").replace('condensed', 'NULL AS condensed').replace('mark_reason', 'NULL AS mark_reason');
const SOURCE = 'agent_id, conversation_id, item_id, kind, run_id, ref, state, origin_engine, pruned_at';
const POSTED = `kind = 'assistant' AND ref GLOB 'item:?*' AND pruned_at IS NULL AND state IN ('keep','condensed')
  AND EXISTS (SELECT 1 FROM run_items ri JOIN runs r ON r.id = ri.run_id AND r.agent_id = context_items.agent_id
    WHERE ri.id = substr(context_items.ref, 6) AND CASE WHEN ri.kind = 'note' AND ri.name IS NOT 'chat.search' AND ri.run_id = context_items.run_id AND ${RUN_ACCESS}
      THEN CASE WHEN json_valid(ri.data) THEN json_extract(ri.data, '$.messageId') IS NOT NULL OR json_extract(ri.data, '$.visibility') = 'notify' OR json_extract(ri.data, '$.messageIds') IS NOT NULL END END)`;
const REPLACEMENT = 'ledger-pending-replacement';
const KEY = 'agent_id = ? AND conversation_id = ?';

export const REPLAY_SQL = {
  changed: `SELECT ${SOURCE}, "order", tokens, applied, CASE WHEN ${DEFER} THEN NULL ELSE condensed END AS condensed, pc FROM context_items WHERE ${KEY} AND state <> applied AND "order" >= ? ORDER BY "order"`,
  view: `SELECT ${PROJECTED} FROM context_items WHERE ${KEY}
        AND (state <> 'hidden' OR CASE WHEN kind = 'tool' AND COALESCE(origin_engine, '') IN ('', 'codex') AND ref GLOB 'item:*'
          THEN EXISTS (SELECT 1 FROM run_items WHERE id = substr(context_items.ref, 6) AND (name IN (?, ?) OR name IS NULL)) ELSE 0 END)
        ORDER BY "order"`,
  lines: `SELECT ${PROJECTED} FROM context_items WHERE ${KEY} AND state <> 'hidden'
        AND (kind = 'message' OR (${POSTED}))
        ORDER BY "order"`,
};

/** The row as callers see it; a pin shows only while it holds (`turns`: the agent's turn count in the chat now). */
function observation(raw: string | null | undefined): FileObservation | undefined {
  if (!raw) return undefined;
  try { return JSON.parse(raw) as FileObservation; } catch { return undefined; }
}

export function toItem(row: LedgerRow, turns: number): LedgerItem {
  const pinned = row.pinned_until !== null && Number(row.pinned_until) >= turns;
  return {
    agentId: row.agent_id, conversationId: row.conversation_id, itemId: row.item_id, kind: row.kind,
    ...(row.run_id ? { runId: row.run_id } : {}),
    order: Number(row.order), createdAt: Number(row.created_at), tokens: Number(row.tokens), title: row.title, state: row.state,
    ...(row.condensed ? { condensed: row.condensed } : {}),
    ...(pinned ? { pinnedUntil: Number(row.pinned_until) } : {}),
    origin: { ...(row.origin_engine ? { engine: row.origin_engine } : {}), ...(row.origin_model ? { model: row.origin_model } : {}) },
    ...(row.ref ? { ref: row.ref } : {}),
    ...(row.pruned_at !== null ? { pruned: true } : {}),
    ...(row.marked_by ? { markedBy: row.marked_by } : {}),
    ...(row.mark_reason ? { markReason: row.mark_reason } : {}),
    ...(observation(row.file_observation) ? { fileObservation: observation(row.file_observation) } : {}),
    ...(Number(row.nested) ? { nested: true } : {}),
  };
}

export class LedgerStore {
  private readonly db: Db;

  private readonly files?: Pick<FileStore, 'path'>;

  constructor(db: Db, files?: Pick<FileStore, 'path'>) {
    this.db = db;
    this.files = files;
  }

  row(agentId: string, conversationId: string, itemId: string, restoring = false): LedgerRow | undefined {
    // A pin needs no preview, even for an authorized reply with a stored quote.
    const fields = restoring ? PIN_FIELDS : PROJECTED;
    const filter = restoring ? " AND kind = 'message' AND pc IS NULL" : '';
    return this.db.get<LedgerRow>(`SELECT ${fields} FROM context_items WHERE ${KEY} AND item_id = ?${filter}`, [agentId, conversationId, itemId]);
  }

  /** A PC mark is no authority to read a preview. Load those words only for an admitted, visible fallback. */
  originalRow(agentId: string, thread: string, id: string): LedgerRow | undefined {
    const fields = PROJECTED.replaceAll(DEFER, `pc IS NOT NULL OR ${DEFER}`);
    return this.db.get(`SELECT ${fields} FROM context_items WHERE ${KEY} AND item_id = ?`, [agentId, thread, id]);
  }

  /** Only rows for which a preview has been admitted, never the rest of the thread. */
  previews(rows: LedgerRow[]): void {
    if (!rows.length) return;
    const ids = rows.map(row => [row.agent_id, row.conversation_id, row.item_id]);
    for (const { idx, title, condensed, mark_reason } of this.db.all<Pick<LedgerRow, 'title' | 'condensed' | 'mark_reason'> & { idx: number }>(
      `SELECT j.key AS idx, c.title, c.condensed, c.mark_reason FROM json_each(?) j CROSS JOIN context_items c
       ON c.agent_id = j.value ->> 0 AND c.conversation_id = j.value ->> 1 AND c.item_id = j.value ->> 2`,
      [JSON.stringify(ids)])) Object.assign(rows[idx], { title, condensed, mark_reason });
  }

  /** A quote needs one unambiguous kept source in this thread. Never select its stored preview. */
  quoteMeta(agentId: string, thread: string, id: string) {
    const matches = this.db.all<Pick<LedgerRow, 'agent_id' | 'kind' | 'ref' | 'state' | 'pruned_at'>>(
      `SELECT agent_id, kind, ref, state, pruned_at FROM context_items WHERE ${KEY} AND ref = ? LIMIT 2`,
      [agentId, thread, `msg:${id}`]);
    const row = matches[0];
    return matches.length === 1 && row.state === 'keep' && row.pruned_at === null ? { ...row, mark_reason: null } : undefined;
  }

  byRef(agentId: string, conversationId: string, ref: string): LedgerRow | undefined {
    return this.db.get<LedgerRow>(`SELECT ${PROJECTED} FROM context_items WHERE ${KEY} AND ref = ?`, [agentId, conversationId, ref]);
  }

  rows(agentId: string, conversationId: string, since?: number, kinds?: readonly LedgerKind[]): LedgerRow[] {
    const kindFilter = kinds?.length ? ` AND kind IN (${kinds.map(() => '?').join(', ')})` : '';
    return this.db.all<LedgerRow>(
      `SELECT ${PROJECTED} FROM context_items WHERE ${KEY} AND "order" >= ?${kindFilter} ORDER BY "order"`,
      [agentId, conversationId, since ?? 0, ...(kinds?.length ? kinds : [])],
    );
  }

  /** Hidden rows cannot enter the view. Keep only the hidden Codex tool rows that could be the next script for a nested output. */
  viewRows(agentId: string, conversationId: string): LedgerRow[] {
    return this.db.all<LedgerRow>(
      REPLAY_SQL.view, [agentId, conversationId, CODE_EXEC, CODE_WAIT],
    );
  }

  /** The notice never reads ledger previews or hidden originals. */
  noticeRows(agentId: string, conversationId: string) {
    return this.db.all<LedgerRow>(
      `SELECT ${SOURCE} FROM context_items WHERE ${KEY} AND state <> 'keep' AND CASE WHEN kind = 'message' THEN mark_reason IS NOT 'deleted by its author' ELSE 1 END
         AND NOT (state = 'hidden' AND pruned_at IS NOT NULL)
       ORDER BY "order" DESC`, [agentId, conversationId],
    );
  }

  private topLevel(rows: LedgerRow[]) {
    const journal = readJournal(this.db, rows, false, { files: this.files });
    return rows.filter(row => !row.nested && !unresolved(journal, row));
  }

  observations(journal: JournalReader) {
    const wanted = [...journal].filter(([row, meta]) => meta.callId !== undefined && !omission(journal, row));
    if (!wanted.length) return;
    for (const { idx, observation } of this.db.all<{ idx: number; observation: string | null }>(
      `SELECT j.key AS idx, json_extract(ri.data, '$.fileObservation') AS observation
       FROM json_each(?) j CROSS JOIN run_items ri ON ri.id = j.value`,
      [JSON.stringify(wanted.map(([, meta]) => meta.id))])) {
      (wanted[idx][0] as LedgerRow).file_observation = observation;
    }
  }

  /** Only the lines relevant to chat reach; hidden history cannot spend this budget. */
  visibleLineRows(agentId: string, conversationId: string): LedgerRow[] {
    return this.db.all<LedgerRow>(
      REPLAY_SQL.lines, [agentId, conversationId],
    );
  }

  pinnedIds(agentId: string, conversationId: string, since: number, turns: number): string[] {
    const rows = this.db.all<LedgerRow>(
      `SELECT ${SOURCE} FROM context_items WHERE ${KEY} AND "order" >= ? AND pinned_until >= ?`,
      [agentId, conversationId, since, turns],
    );
    const journal = readJournal(this.db, rows, false, { files: this.files });
    return rows.filter(row => !unresolved(journal, row)).map(row => row.item_id);
  }

  /** The agent's turns in the chat so far (distinct runs that captured items) – pins count in these. */
  turns(agentId: string, conversationId: string): number {
    return Number(this.db.get<{ n: number }>(`SELECT COUNT(DISTINCT run_id) AS n FROM context_items WHERE ${KEY} AND run_id IS NOT NULL`, [agentId, conversationId])?.n ?? 0);
  }

  /** Has this run captured anything in the chat yet? */
  hasRun(agentId: string, conversationId: string, runId: string): boolean {
    return this.db.get(`SELECT 1 AS hit FROM context_items WHERE ${KEY} AND run_id = ? LIMIT 1`, [agentId, conversationId, runId]) !== undefined;
  }

  /** The run's own words are in the ledger (its text, its hand-over or a tool call) – its chat message is not recorded again. */
  hasOwnWords(agentId: string, conversationId: string, runId: string): boolean {
    return this.db.get(`SELECT 1 AS hit FROM context_items WHERE ${KEY} AND run_id = ? AND kind IN ('assistant', 'tool', 'checkpoint') LIMIT 1`, [agentId, conversationId, runId]) !== undefined;
  }

  lastOrder(agentId: string, conversationId: string): number {
    return Number(this.db.get<{ n: number | null }>(`SELECT MAX("order") AS n FROM context_items WHERE ${KEY}`, [agentId, conversationId])?.n ?? 0);
  }

  /** Inserts a new row with the next order and id; returns it. Call inside a transaction. */
  insert(input: NewRow): LedgerRow {
    const { agent_id: agentId, conversation_id: conversationId } = input;
    const order = this.lastOrder(agentId, conversationId) + 1;
    const message = input.kind === 'message'; // messages count apart (m1, m2 …); t/s/r/a/f/c share one counter
    const last = this.db.get<{ n: number | null }>(`SELECT MAX(CAST(substr(item_id, 2) AS INTEGER)) AS n FROM context_items WHERE ${KEY} AND kind ${message ? '=' : '<>'} 'message'`, [agentId, conversationId])?.n;
    const itemId = `${KIND_PREFIX[input.kind]}${Number(last ?? 0) + 1}`;
    this.db.run(
      `INSERT INTO context_items (agent_id, conversation_id, item_id, kind, run_id, "order", created_at, tokens, title, ref, origin_engine, origin_model, bytes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [agentId, conversationId, itemId, input.kind, input.run_id, order, input.created_at, input.tokens, input.title, input.ref, input.origin_engine, input.origin_model, input.bytes],
    );
    return { ...this.row(agentId, conversationId, itemId)!, title: input.title };
  }

  /** A capture seen again (a journal update): fresher title, tokens and size. */
  refresh(row: LedgerRow, patch: { title?: string; tokens?: number; bytes?: number }): LedgerRow {
    const title = patch.title ?? row.title;
    const tokens = patch.tokens ?? Number(row.tokens);
    const bytes = patch.bytes ?? Number(row.bytes);
    if (title === row.title && tokens === Number(row.tokens) && bytes === Number(row.bytes)) return row;
    this.db.run(`UPDATE context_items SET title = ?, tokens = ?, bytes = ? WHERE ${KEY} AND item_id = ?`, [title, tokens, bytes, row.agent_id, row.conversation_id, row.item_id]);
    return { ...row, title, tokens, bytes };
  }

  setMark(row: LedgerRow, mark: { state: LedgerState; condensed: string | null | undefined; by: MarkBy; reason: string; at: number; pinnedUntil?: number }): void {
    const summary = mark.condensed === undefined ? [] : [mark.condensed];
    this.db.run(
      `UPDATE context_items SET state = ?, ${summary.length ? 'condensed = ?, ' : ''}marked_by = ?, mark_reason = ?, marked_at = ?, pinned_until = COALESCE(?, pinned_until) WHERE ${KEY} AND item_id = ?`,
      [mark.state, ...summary, mark.by, mark.reason, mark.at, mark.pinnedUntil ?? null, row.agent_id, row.conversation_id, row.item_id],
    );
  }

  /** B-050 K5: the tokens of the items pinned at least until `atLeast` (KEEP_PIN: the items kept for good) – B-049 F9: nested rows cost none. */
  pinnedTokens(agentId: string, conversationId: string, atLeast: number, metadataOnly = false): number {
    // Restore cannot inspect historical calls even to discount nested pins.
    if (metadataOnly) return this.db.get<{ n: number }>(`SELECT total(max(0, tokens)) AS n FROM context_items
      WHERE ${KEY} AND pinned_until >= ? AND kind <> 'checkpoint'`, [agentId, conversationId, atLeast])!.n;
    return this.topLevel(this.db.all<LedgerRow>(`SELECT ${SOURCE}, tokens FROM context_items WHERE ${KEY} AND pinned_until >= ? AND kind <> 'checkpoint'`, [agentId, conversationId, atLeast]))
      .reduce((n, row) => n + Number(row.tokens), 0);
  }

  /** Pins a row until the turn count `until` (the fold pins its hand-over for good). */
  pin(row: Pick<LedgerRow, 'agent_id' | 'conversation_id' | 'item_id'>, until: number): void {
    this.db.run(`UPDATE context_items SET pinned_until = ? WHERE ${KEY} AND item_id = ?`, [until, row.agent_id, row.conversation_id, row.item_id]);
  }

  /**
   * The ids of the rows that are the agent's own words posted in a chat: their journal note names the message it became, or
   * reached one (agents/publishing.ts), or – a commentary segment's 'Update' note – the messages its blocks became (agents/chat-out.ts).
   */
  postedItems(agentId: string, conversationId: string): Set<string> {
    return new Set(this.db.all<{ item_id: string }>(
      `SELECT item_id FROM context_items WHERE ${KEY} AND ${POSTED}`,
      [agentId, conversationId],
    ).map((row) => row.item_id));
  }

  /**
   * The ids of the tool rows whose call is `name`, read from their journal row (a call through tools.call is journaled under its
   * target's name); `argsLike`: only those whose journaled arguments match one of these LIKE patterns.
   */
  callItems(agentId: string, conversationId: string, name: string, argsLike: readonly string[] = []): Set<string> {
    const journal = this.toolJournal(agentId, conversationId, "kind = 'tool' AND state IN ('keep','condensed')");
    const wanted = [...journal].filter(([row, meta]) => meta.name === name && !omission(journal, row));
    if (!wanted.length || !argsLike.length) return new Set(wanted.map(([row]) => row.item_id));
    const like = argsLike.map(() => "CAST(json_extract(c.data, '$.args') AS TEXT) LIKE ?").join(' OR ');
    return new Set(this.db.all<{ idx: number }>(
      `SELECT j.key AS idx FROM json_each(?) j CROSS JOIN run_items c ON c.id = j.value WHERE ${like}`,
      [JSON.stringify(wanted.map(([, meta]) => meta.callKey)), ...argsLike],
    ).map(({ idx }) => wanted[idx][0].item_id));
  }

  private toolJournal(agentId: string, conversationId: string, filter: string) {
    return readJournal(this.db, this.db.all<LedgerRow>(
      `SELECT ${SOURCE} FROM context_items WHERE ${KEY} AND ${filter} AND ref GLOB 'item:?*' AND pruned_at IS NULL`,
      [agentId, conversationId]), false, { files: this.files });
  }

  /** Select the trace page by admitted keys before fetching its ledger previews. */
  traceRows(agentId: string, conversationId: string, limit: number) {
    const journal = this.toolJournal(agentId, conversationId, "state <> 'hidden' AND kind IN ('tool','skill','file')");
    const ids = [...journal].filter(([, meta]) => meta.callId?.startsWith(TRACE_CALL_PREFIX)).map(([row]) => row.item_id);
    return this.db.all<LedgerRow>(
      `SELECT ${PROJECTED} FROM context_items WHERE ${KEY} AND item_id IN (SELECT value FROM json_each(?))
       ORDER BY "order" DESC LIMIT ?`, [agentId, conversationId, JSON.stringify(ids), limit],
    ).reverse();
  }

  /** Items whose state differs from what the native session holds. */
  changed(agentId: string, conversationId: string, from = 0): LedgerRow[] {
    return this.topLevel(this.db.all<LedgerRow>(REPLAY_SQL.changed, [agentId, conversationId, from]));
  }

  /** The journaled calls behind kept rows that carry no file observation (rows from before it was recorded). Local calls that did not fail. */
  unobservedCalls(agentId: string, conversationId: string): Array<{ item_id: string; name: string; args: string | null }> {
    const journal = this.toolJournal(agentId, conversationId, "state = 'keep' AND kind IN ('tool','file')");
    const wanted = [...journal].flatMap(([row, meta]) => meta.callKey && !omission(journal, row)
      ? [[row.item_id, meta.id, meta.callKey]] : []);
    if (!wanted.length) return [];
    return this.db.all(
      `SELECT j.value ->> 0 AS item_id, c.name, json_extract(c.data, '$.args') AS args
       FROM json_each(?) j CROSS JOIN run_items r ON r.id = j.value ->> 1 CROSS JOIN run_items c ON c.id = j.value ->> 2
       WHERE json_extract(r.data, '$.fileObservation') IS NULL AND json_extract(r.data, '$.ok') IS NOT 0
         AND json_extract(c.data, '$.device') IS NULL`, [JSON.stringify(wanted)]);
  }

  /** Stale warnings not yet represented in the rebuilt ledger view. */
  pendingStale(agentId: string, conversationId: string, since?: number): LedgerRow[] {
    return this.topLevel(this.db.all<LedgerRow>(
      `SELECT ${PROJECTED} FROM context_items WHERE ${KEY} AND state = 'condensed' AND (state <> applied OR (? IS NOT NULL AND marked_at >= ?)) AND marked_by = 'stale' ORDER BY "order"`,
      [agentId, conversationId, since ?? null, since ?? null],
    ));
  }

  // A verified, visible tool becomes opaque on hide. Preserve the need to
  // replace the native prefix, not its name, size, id or original. Rotate on
  // subsequent marks too: a view read before them cannot acknowledge them.
  // One local row, never exported. No row = initial generation; a bare UUID
  // is pending. Acknowledgement preserves its identity for late continuations.
  generation(agentId: string, thread: string): string | undefined {
    const row = this.db.get<{ value: string }>('SELECT value FROM kv WHERE ns = ? AND key = ?', [REPLACEMENT, JSON.stringify([agentId, thread])]);
    if (!row) return;
    const value: unknown = JSON.parse(row.value);
    if (typeof value !== 'string' || !/^(?:done:)?[0-9a-f-]{36}$/.test(value)) throw new Error('Invalid replacement generation');
    return value;
  }

  replacement(agentId: string, thread: string): string | undefined {
    const value = this.generation(agentId, thread);
    return value?.startsWith('done:') ? undefined : value;
  }

  beforeMarks(agentId: string, thread: string, hides: string[], at: number): void {
    if (isSplitThread(thread)) return;
    if (!this.replacement(agentId, thread)) {
      if (!hides.length) return;
      const rows = this.db.all<LedgerRow>(`SELECT ${SOURCE} FROM context_items WHERE ${KEY}
        AND kind IN ('tool','skill','file') AND state IN ('keep','condensed')
        AND item_id IN (SELECT value FROM json_each(?))`, [agentId, thread, JSON.stringify(hides)]);
      const journal = readJournal(this.db, rows, false, { files: this.files });
      if (!rows.some(row => !row.nested && journal.get(row)?.callKey && !omission(journal, row))) return;
    }
    new KvRepo(this.db).set(REPLACEMENT, JSON.stringify([agentId, thread]), randomUUID(), at);
  }

  /** Insert/update triggers assign a new monotonic changed value even to
   * same-state edits; count catches deletes that don't touch the newest row. */
  revision(agentId: string, thread: string) {
    return this.db.get<{ through: number; version: number; count: number }>(
      `SELECT coalesce(max("order"),0) AS through, coalesce(max(changed),0) AS version, count(*) AS count
       FROM context_items WHERE ${KEY}`, [agentId, thread])!;
  }

  pendingRevisions(agentId: string, thread: string): LedgerProjection['changes'] {
    return this.db.all<LedgerProjection['changes'][number]>(
      `SELECT item_id AS itemId, state, changed, "order" FROM context_items WHERE ${KEY} AND state <> applied ORDER BY "order"`,
      [agentId, thread]);
  }

  /** Inside the binding transaction. No numeric-only acknowledgement. */
  applied(agentId: string, thread: string, proof: LedgerProjection, nonce?: string): void {
    this.db.tx(() => {
      if (!proof.complete || !proof.through || proof.through !== this.lastOrder(agentId, thread)
        || !proof.unchanged(agentId, thread, true) || this.replacement(agentId, thread) !== nonce)
        throw new Error('Ledger projection changed or incomplete');
      // Never let an order stand in for proof that an omitted row was
      // validated. Every pending revision must be present in the sealed set.
      const applied = this.db.run(`UPDATE context_items SET applied = state WHERE ${KEY} AND state <> applied
        AND (item_id, state, changed, "order") IN
          (SELECT value ->> '$.itemId', value ->> '$.state', value ->> '$.changed', value ->> '$.order' FROM json_each(?))`,
        [agentId, thread, JSON.stringify(proof.changes)]);
      if (applied.changes !== proof.changes.length) throw new Error('Ledger coverage mismatch');
      if (this.db.get(`SELECT 1 FROM context_items WHERE ${KEY} AND state <> applied`, [agentId, thread])
        || (nonce && this.db.run('UPDATE kv SET value = ? WHERE ns = ? AND key = ? AND value = ?',
          [JSON.stringify('done:' + nonce), REPLACEMENT, JSON.stringify([agentId, thread]), JSON.stringify(nonce)]).changes !== 1))
        throw new Error('Ledger projection not applied');
    });
  }

  /** A mark the agent set itself (context.fold) that the native session does not hold yet. */
  foldPending(agentId: string, conversationId: string): boolean {
    if (this.replacement(agentId, conversationId)) return true;
    return this.topLevel(this.db.all<LedgerRow>(`SELECT ${SOURCE} FROM context_items WHERE ${KEY} AND state <> applied AND marked_by IN ('fold', 'stale')`, [agentId, conversationId])).length > 0;
  }

  pruned(row: Pick<LedgerRow, 'agent_id' | 'conversation_id' | 'item_id'>, at: number): void {
    this.db.run(`UPDATE context_items SET pruned_at = ? WHERE ${KEY} AND item_id = ?`, [at, row.agent_id, row.conversation_id, row.item_id]);
  }

  /** Blob-backed originals of condensed/hidden items still kept: their total size. */
  heldBytes(agentId: string, conversationId: string): number {
    return Number(this.db.get<{ n: number | null }>(`SELECT SUM(bytes) AS n FROM context_items WHERE ${KEY} AND state <> 'keep' AND pruned_at IS NULL AND bytes > 0`, [agentId, conversationId])?.n ?? 0);
  }

  /** Prune candidates: condensed/hidden blob originals marked before `before` – hidden first, then the oldest. */
  pruneCandidates(agentId: string, conversationId: string, before: number): LedgerRow[] {
    return this.db.all<LedgerRow>(
      `SELECT ${COLUMNS} FROM context_items WHERE ${KEY} AND state <> 'keep' AND pruned_at IS NULL AND bytes > 0 AND COALESCE(marked_at, created_at) <= ?
       ORDER BY CASE state WHEN 'hidden' THEN 0 ELSE 1 END, "order"`,
      [agentId, conversationId, before],
    );
  }

  /** (agent, chat) pairs whose held originals exceed `budget` (the start-up pass; at most `limit`). */
  overBudget(budget: number, limit: number): Array<{ agent_id: string; conversation_id: string }> {
    return this.db.all(
      `SELECT agent_id, conversation_id FROM context_items WHERE state <> 'keep' AND pruned_at IS NULL AND bytes > 0
       GROUP BY agent_id, conversation_id HAVING SUM(bytes) > ? LIMIT ?`,
      [budget, limit],
    );
  }

  /** Another unpruned blob-backed row (any chat) whose journal item names this blob id. */
  blobHeldElsewhere(blobId: string, except: Pick<LedgerRow, 'agent_id' | 'conversation_id' | 'item_id'>): boolean {
    return this.db.get(
      `SELECT 1 AS hit FROM context_items c JOIN run_items i ON i.id = substr(c.ref, 6)
        WHERE c.ref LIKE 'item:%' AND c.pruned_at IS NULL AND c.bytes > 0 AND instr(i.data, ?) > 0
          AND NOT (c.agent_id = ? AND c.conversation_id = ? AND c.item_id = ?) LIMIT 1`,
      [blobId, except.agent_id, except.conversation_id, except.item_id],
    ) !== undefined;
  }

  /** Rows (any agent and thread) of one chat message. */
  byMessage(messageId: string): LedgerRow[] {
    return this.db.all<LedgerRow>(`SELECT ${COLUMNS} FROM context_items WHERE ref = ?`, [`msg:${messageId}`]);
  }

  /** An edited message: its rows' title and estimate follow the new text. */
  retitle(row: LedgerRow, title: string, tokens: number): void {
    this.db.run(`UPDATE context_items SET title = ?, tokens = ? WHERE ${KEY} AND item_id = ?`, [title, tokens, row.agent_id, row.conversation_id, row.item_id]);
  }

  /** An edited message marked before the edit: back to its (new) original – a condensed text of the old words never stands in for it. */
  reopen(row: LedgerRow, at: number): void {
    this.db.run(
      `UPDATE context_items SET state = 'keep', condensed = NULL, marked_by = NULL, mark_reason = 'edited by its author', marked_at = ? WHERE ${KEY} AND item_id = ?`,
      [at, row.agent_id, row.conversation_id, row.item_id],
    );
  }

  /** A deleted message: its rows keep none of its words, leave the view and count as pruned (the id stays). */
  forgetMessage(messageId: string, at: number): number {
    return this.db.run(
      `UPDATE context_items SET title = 'Deleted message', condensed = NULL, state = 'hidden', mark_reason = 'deleted by its author', marked_at = ?, pruned_at = COALESCE(pruned_at, ?)
        WHERE ref = ?`,
      [at, at, `msg:${messageId}`],
    ).changes;
  }

  /**
   * F26: a fork's record – `from`'s rows up to the last one of `runId` (all of them when that run left none) copied into `to` as they
   * are (ids, order, marks, pins, refs to the same originals), when `to` holds no row yet; returns how many it copied.
   */
  copy(agentId: string, from: string, to: string, runId: string): number {
    return this.db.tx(() => {
      if (this.db.get(`SELECT 1 AS hit FROM context_items WHERE ${KEY} LIMIT 1`, [agentId, to])) return 0;
      const upTo = this.db.get<{ n: number | null }>(`SELECT MAX("order") AS n FROM context_items WHERE ${KEY} AND run_id = ?`, [agentId, from, runId])?.n;
      const columns = 'pc, kind, run_id, "order", created_at, tokens, title, state, condensed, pinned_until, origin_engine, origin_model, ref, applied, marked_by, mark_reason, marked_at, bytes, pruned_at';
      return this.db.run(
        `INSERT INTO context_items (agent_id, conversation_id, item_id, ${columns}) SELECT agent_id, ?, item_id, ${columns} FROM context_items WHERE ${KEY} AND "order" <= ?`,
        [to, agentId, from, upTo ?? Number.MAX_SAFE_INTEGER],
      ).changes;
    });
  }

  /** A removed chat: its blob-backed unpruned rows (for their blobs), then every row goes. */
  removeChat(conversationId: string): LedgerRow[] {
    const held = this.db.all<LedgerRow>(`SELECT ${COLUMNS} FROM context_items WHERE conversation_id = ? AND bytes > 0 AND pruned_at IS NULL`, [conversationId]);
    this.db.run('DELETE FROM context_items WHERE conversation_id = ?', [conversationId]);
    return held;
  }
}
