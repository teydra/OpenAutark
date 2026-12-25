// Durable agent wake queue (table `wakes`). Event wakes are due now; retries/backoff later.
// Coalescing: wakes for the same agent with the same coalesce key merge into ONE unclaimed
// row (earliest due time wins, notes are joined, the reason that runs first is kept – wakes/rank.ts, the one rank). The key is
// encoded in the row id (`wk_c<hash>`) so no extra column is needed; claiming renames the row
// to a unique id (`wk_c<hash>.<unique>`), which frees the key for the next wake while the
// claimed one runs – and lets release()/reconcile() put it back under its own key.
// Provisional wakes (C3, chat/delivery.ts): cancelKey() withdraws the one unclaimed row under a
// coalesce key (a claimed one keeps running) – the lead's fallback wake once a decision is made.
// Origin (B-054, shared/model/origin.ts): stored in source/source_label (migration 082). On a merge the older
// origin wins, like the chat and the task. A wake with neither chat nor task keys by its source too, so a
// mail, task news and a review never merge into one row.
// Held (3.1.37, agents/held-turns.ts): a row with the due time HELD_AT waits for a person, not for a time – no clock counts it;
// takeUp() or a wake that a person, a colleague or a given task brings for the same work makes it due again.
// Owns: SQL for `wakes`, the claim/done cycle and change notifications.
// Never: runs agents or timers (the dispatcher claims; the scheduler arms the single timer).

import { newId } from '../../shared/ids.ts';
import type { Db, Params } from '../db/database.ts';
import type { ClaimedWakeInitiator, Clock, WakeInitiatorEvidence, Wake, WakeQueue, WakeRequest } from '../contracts.ts';
import type { WakeReason } from '../../shared/model/runs.ts';
import { cleanOrigin, mailOriginKey, type Origin } from '../../shared/model/origin.ts';
import { isRestartNote } from '../agents/restart-note.ts';
import { matchesClaimedWake, wakeRevision } from '../store/run-initiator.ts';
import { rankOf, strongerReason } from './rank.ts';

type Row = Record<string, unknown>;

function mailJson(origin: Origin | undefined): string | null {
  return origin?.mailProvenance || origin?.mailScope
    ? JSON.stringify({ mailProvenance: origin.mailProvenance, mailScope: origin.mailScope }) : null;
}

/** The due time of a held row: the last moment a date can name. */
export const HELD_AT = 8_640_000_000_000_000;
const MAX_NOTE = 4000;
const CLAIMED = '.'; // claimed id = `<coalesce id>.<unique>`
const evidenceUnavailable = new WeakSet<Db>();
const EVIDENCE = `id AS wakeId, claimed_at AS claimedAt, revision AS wakeRevision, db_version AS dbVersion,
  member_id AS memberId, message_id AS messageId, message_seq AS messageSeq, content_hash AS contentHash`;

function toWake(row: Row): Wake {
  const wake: Wake = {
    id: String(row.id), agentId: String(row.agent_id), reason: String(row.reason) as WakeReason,
    dueAt: Number(row.due_at), createdAt: Number(row.created_at), attempts: Number(row.attempts),
  };
  if (row.conversation_id !== null) wake.conversationId = String(row.conversation_id);
  if (row.task_id !== null) wake.taskId = String(row.task_id);
  if (row.note !== null) wake.note = String(row.note);
  if (row.claimed_at !== null) wake.claimedAt = Number(row.claimed_at);
  const origin = originOf(row);
  if (origin) wake.origin = origin;
  return wake;
}

/** The identity a mail wake gets when the runtime issued none: the app, no exact messages (read back the same way). */
function legacyMail(origin: Origin | undefined): Origin | undefined {
  if (!origin || origin.mailProvenance || origin.mailScope) return origin;
  if (!origin.source.startsWith('app:') || !origin.label.startsWith('New mail in ')) return origin;
  return { ...origin, mailProvenance: { appId: origin.source.slice(4), messageIds: [] } };
}

/** The stored origin of a wakes row (source_label falls back to the source). */
function originOf(row: Row): Origin | undefined {
  if (row.source === null || row.source === undefined) return undefined;
  const source = String(row.source);
  const label = row.source_label == null ? source : String(row.source_label);
  let mail: Pick<Origin, 'mailProvenance' | 'mailScope'> = {};
  if (row.mail_origin != null) {
    try { mail = JSON.parse(String(row.mail_origin)); }
    catch { mail = { mailProvenance: { appId: source.slice(4), messageIds: [] } }; }
  } else if (source.startsWith('app:') && label.startsWith('New mail in ')) {
    mail = { mailProvenance: { appId: source.slice(4), messageIds: [] } };
  }
  return cleanOrigin({ source, label, mailProvenance: mail?.mailProvenance, mailScope: mail?.mailScope });
}

/** Small stable hash (FNV-1a 64 → base36) for coalesce ids. */
function hashKey(text: string): string {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) {
    h ^= BigInt(text.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(36).padStart(13, '0');
}

/** Row id of the unclaimed wake under a coalesce key (a claimed row appends `.<unique>`). */
function coalesceId(agentId: string, key: string): string {
  return `wk_c${hashKey(`${agentId}\u0000${key}`)}`;
}

export class WakeQueueImpl implements WakeQueue {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly listeners = new Set<(change: { agentId: string; dueAt?: number }) => void>();

  constructor(deps: { db: Db; clock: Clock }) {
    this.db = deps.db;
    this.clock = deps.clock;
    // Private to this connection (temp_store=MEMORY). Evidence and queue writes roll back together;
    // there is nothing to restore after a process restart or to export with a wake.
    this.withEvidence(() => this.db.exec(`
      CREATE TEMP TABLE IF NOT EXISTS wake_initiator (
        id TEXT PRIMARY KEY, revision TEXT NOT NULL, db_version TEXT NOT NULL, claimed_at INTEGER,
        member_id TEXT NOT NULL, message_id TEXT NOT NULL, message_seq INTEGER NOT NULL, content_hash TEXT NOT NULL
      );
    `));
  }

  // A failed mutation may leave stale evidence under a reusable coalesce key. Ignore the
  // entire temp store until this connection closes. Never wrap durable queue work here.
  private withEvidence<T>(operation: () => T): T | undefined {
    if (evidenceUnavailable.has(this.db)) return undefined;
    try { return operation(); }
    catch { evidenceUnavailable.add(this.db); return undefined; }
  }

  // A trigger on wakes would let a failed evidence DELETE abort settlement or release.
  private deleteWakes(where: string, params: Params): boolean {
    const rows = this.db.all<{ id: string }>(`DELETE FROM wakes WHERE ${where} RETURNING id`, params);
    for (const { id } of rows) this.forgetInitiator(id);
    return rows.length > 0;
  }

  private forgetInitiator(id: string): void {
    this.withEvidence(() => this.db.run('DELETE FROM temp.wake_initiator WHERE id = ?', [id]));
  }

  wake(request: WakeRequest, evidence?: WakeInitiatorEvidence): void {
    const now = this.clock.now();
    const dueAt = request.dueAt ?? now;
    // A mail wake without a runtime-authored identity is partitioned as the legacy one it is read back as (originOf),
    // so it can never fold into other work's row – on the first write as little as on the second.
    const origin = legacyMail(cleanOrigin(request.origin));
    // Default key: identical wakes (same reason/chat/task) are redundant and merge; with neither chat nor task the
    // source keys them too (B-054), so two sources never fold into one row.
    const own = request.conversationId || request.taskId || !origin ? '' : `:${origin.source}`;
    const key = request.coalesceKey ?? `${request.reason}:${request.conversationId ?? ''}:${request.taskId ?? ''}${own}`;
    const partition = mailOriginKey(origin);
    const id = coalesceId(request.agentId, key) + (partition ? `_${hashKey(partition)}` : '');
    const source = request.reason === 'message' && request.conversationId && !request.taskId && !origin && request.dueAt === undefined
      && evidence?.memberId && evidence.messageId && Number.isSafeInteger(evidence.messageSeq) && evidence.messageSeq > 0
      && /^[a-f0-9]{64}$/.test(evidence.contentHash)
      ? evidence : undefined;
    this.db.tx(() => this.upsert(id, {
      agentId: request.agentId, reason: request.reason, conversationId: request.conversationId, taskId: request.taskId,
      note: request.note, dueAt, createdAt: now, attempts: 0, origin,
    }, false, source));
    this.changed(request.agentId, dueAt);
    if (dueAt <= now && (rankOf(request.reason) === 0 || request.reason === 'task')) this.takeUp(request.agentId, { conversationId: request.conversationId, taskId: request.taskId, source: origin?.source });
  }

  /** The rows that wait for a person (HELD_AT). */
  held(): Wake[] {
    return this.db.all<Row>('SELECT * FROM wakes WHERE claimed_at IS NULL AND due_at >= ? ORDER BY created_at', [HELD_AT]).map(toWake);
  }

  /** Held rows of the same chat or task – with neither, of the same source – are due now, with all their tries; how many. */
  takeUp(agentId: string | undefined, of: { conversationId?: string; taskId?: string; source?: string }): number {
    const same = (wake: Wake): boolean => of.conversationId || of.taskId
      ? (!!of.conversationId && wake.conversationId === of.conversationId) || (!!of.taskId && wake.taskId === of.taskId)
      : !wake.conversationId && !wake.taskId && !!of.source && wake.origin?.source === of.source;
    const rows = this.held().filter((wake) => (!agentId || wake.agentId === agentId) && same(wake));
    const now = this.clock.now();
    for (const wake of rows) this.db.run('UPDATE wakes SET due_at = ?, attempts = 0 WHERE id = ? AND claimed_at IS NULL', [now, wake.id]);
    for (const agent of new Set(rows.map((wake) => wake.agentId))) this.changed(agent, now);
    return rows.length;
  }

  cancel(agentId: string, filter: { taskId?: string; conversationId?: string } = {}): void {
    const where = ['agent_id = ?', 'claimed_at IS NULL'];
    const params: string[] = [agentId];
    if (filter.taskId) { where.push('task_id = ?'); params.push(filter.taskId); }
    if (filter.conversationId) { where.push('conversation_id = ?'); params.push(filter.conversationId); }
    if (this.deleteWakes(where.join(' AND '), params)) this.changed(agentId);
  }

  /** Whether an unclaimed wake of `agentId` waits under `coalesceKey`. */
  hasKey(agentId: string, coalesceKey: string): boolean {
    const id = coalesceId(agentId, coalesceKey);
    return this.db.all<Row>('SELECT id FROM wakes WHERE (id = ? OR substr(id, 1, ?) = ?) AND claimed_at IS NULL LIMIT 1',
      [id, id.length + 1, `${id}_`]).length > 0;
  }

  /** Withdraws the unclaimed wake of `agentId` under `coalesceKey`; false when none waits (claimed or gone). */
  cancelKey(agentId: string, coalesceKey: string): boolean {
    const id = coalesceId(agentId, coalesceKey);
    const removed = this.deleteWakes('(id = ? OR substr(id, 1, ?) = ?) AND claimed_at IS NULL', [id, id.length + 1, `${id}_`]);
    if (removed) this.changed(agentId);
    return removed;
  }

  /** What was said under `coalesceKey` no longer holds. A wake no turn took goes. The row a turn has, or had when it was cut, is
   *  that turn's next try and stays: it says `now`, or only that the turn was cut. */
  outdateKey(agentId: string, coalesceKey: string, now?: string): void {
    const id = coalesceId(agentId, coalesceKey);
    this.db.tx(() => {
      for (const row of this.db.all<Row>('SELECT * FROM wakes WHERE id = ? OR substr(id, 1, ?) IN (?, ?)', [id, id.length + 1, `${id}${CLAIMED}`, `${id}_`])) {
        const { id: rowId, claimedAt, note } = toWake(row);
        const cut = (note ?? '').split('\n\n').filter(isRestartNote);
        const left = [...(claimedAt !== undefined && now ? [now] : []), ...cut].join('\n\n');
        if (claimedAt === undefined && !left) { this.deleteWakes('id = ?', [rowId]); continue; }
        this.db.run('UPDATE wakes SET note = ? WHERE id = ?', [left || null, rowId]);
        this.forgetInitiator(rowId);
      }
    });
    this.changed(agentId);
  }

  /** What the unclaimed wake under `coalesceKey` has to say, without the line of a cut turn; undefined when none waits. */
  noteKey(agentId: string, coalesceKey: string): string | undefined {
    const row = this.db.get<Row>('SELECT * FROM wakes WHERE id = ? AND claimed_at IS NULL', [coalesceId(agentId, coalesceKey)]);
    return (row && withoutRestart(toWake(row).note).join('\n\n')) || undefined;
  }

  /** The agent has read `note` under `coalesceKey`: its unclaimed wake goes as outdateKey says, unless a newer word stands there. */
  readKey(agentId: string, coalesceKey: string, note: string): void {
    const read = withoutRestart(note).join('\n\n');
    if (read && `\n\n${this.noteKey(agentId, coalesceKey) ?? ''}`.endsWith(`\n\n${read}`)) this.outdateKey(agentId, coalesceKey, note);
  }

  /** Hands the unclaimed wake of `agentId` under `coalesceKey` to `to`, note and due time kept (merged into theirs). */
  moveKey(agentId: string, coalesceKey: string, to: string): void {
    const id = coalesceId(agentId, coalesceKey);
    const row = this.db.get<Row>('SELECT * FROM wakes WHERE id = ? AND claimed_at IS NULL', [id]);
    if (!row) return;
    this.db.tx(() => {
      this.deleteWakes('id = ?', [id]);
      this.upsert(coalesceId(to, coalesceKey), { ...toWake(row), agentId: to });
    });
    this.changed(agentId);
    this.changed(to, Number(row.due_at));
  }

  /** Cancels unclaimed wakes of any agent for a task (task finished/removed). */
  cancelTask(taskId: string, reasons?: WakeReason[]): void {
    const rows = this.db.all<Row>(
      `SELECT id, agent_id FROM wakes WHERE task_id = ? AND claimed_at IS NULL ${reasons ? `AND reason IN (${reasons.map(() => '?').join(',')})` : ''}`,
      [taskId, ...(reasons ?? [])],
    );
    for (const row of rows) this.deleteWakes('id = ?', [String(row.id)]);
    for (const agent of new Set(rows.map(row => String(row.agent_id)))) this.changed(agent);
  }

  pending(agentId?: string): number {
    const row = agentId
      ? this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM wakes WHERE agent_id = ? AND claimed_at IS NULL', [agentId])
      : this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM wakes WHERE claimed_at IS NULL');
    return Number(row?.n ?? 0);
  }

  list(agentId: string): Wake[] {
    return this.db.all<Row>('SELECT * FROM wakes WHERE agent_id = ? ORDER BY due_at, created_at', [agentId]).map(toWake);
  }

  claim(agentId: string, now = this.clock.now()): Wake[] {
    return this.db.tx(() => {
      const rows = this.db.all<Row>(
        'SELECT * FROM wakes WHERE agent_id = ? AND claimed_at IS NULL AND due_at <= ? ORDER BY due_at, created_at',
        [agentId, now],
      );
      const claimed: Wake[] = [];
      for (const row of rows) {
        const wake = toWake(row);
        const id = `${wake.id}${CLAIMED}${newId('wk', now).slice(3)}`;
        const changes = this.db.run(
          'UPDATE wakes SET id = ?, claimed_at = ?, attempts = attempts + 1 WHERE id = ? AND claimed_at IS NULL',
          [id, now, wake.id],
        ).changes;
        if (changes) {
          // An already-open older writer can merge in place without changing even the rowid.
          // Check the original connection version and the actual claim before releasing the writer lock.
          this.withEvidence(() => {
            const source = this.db.get<ClaimedWakeInitiator>(
              `UPDATE temp.wake_initiator SET id = ?, claimed_at = ? WHERE id = ? AND claimed_at IS NULL RETURNING ${EVIDENCE}`,
              [id, now, wake.id]);
            if (source && !matchesClaimedWake(this.db, source)) this.forgetInitiator(id);
          });
          claimed.push({ ...wake, id, claimedAt: now, attempts: wake.attempts + 1 });
        }
      }
      return claimed;
    });
  }

  takeRunInitiator(ids: readonly string[], verify: (source: WakeInitiatorEvidence) => boolean): ClaimedWakeInitiator | undefined {
    const source = this.withEvidence(() => this.db.tx(() => {
      // Consume all claims even if the group cannot be attributed.
      const sources = ids.map(id => this.db.get<ClaimedWakeInitiator>(
        `DELETE FROM temp.wake_initiator WHERE id = ? RETURNING ${EVIDENCE}`, [id]));
      const only = sources.length === 1 && sources[0];
      return only && matchesClaimedWake(this.db, only) ? only : undefined;
    }));
    return source && verify(source) ? source : undefined;
  }

  private initiator(id: string): WakeInitiatorEvidence | undefined {
    return this.withEvidence(() => {
      const source = this.db.get<ClaimedWakeInitiator>(`SELECT ${EVIDENCE} FROM temp.wake_initiator WHERE id = ?`, [id]);
      return source && matchesClaimedWake(this.db, source) ? source : undefined;
    });
  }

  done(ids: string[]): void {
    for (const id of ids) this.deleteWakes('id = ?', [id]);
  }

  release(ids: string[], dueAt?: number, notRun = false, restart?: string, options?: { localDeferral: true }): void {
    const agents = new Set<string>();
    for (const id of ids) {
      this.db.tx(() => {
        const row = this.db.get<Row>('SELECT * FROM wakes WHERE id = ?', [id]);
        if (!row) return;
        const wake = toWake(row);
        const source = notRun && options?.localDeferral && !restart ? this.initiator(id) : undefined;
        this.deleteWakes('id = ?', [id]);
        // Back under its own key, merged with anything that arrived meanwhile. A wake that was claimed but not run (the
        // dispatcher picked another group) does not spend an attempt (B-054 P9 retry budget). Einfach-Runde 2 point 3: a
        // failed turn's wake carries one restart line – what went wrong last (an older one goes).
        const back = restart ? { ...wake, note: withRestart(wake.note, restart) } : wake;
        this.requeue(notRun ? { ...back, attempts: Math.max(0, back.attempts - 1) } : back, dueAt ?? wake.dueAt, source);
        agents.add(wake.agentId);
      });
    }
    for (const agent of agents) this.changed(agent, dueAt);
  }

  dueAgents(now = this.clock.now()): string[] {
    return this.db
      .all<{ agent_id: string }>('SELECT DISTINCT agent_id FROM wakes WHERE claimed_at IS NULL AND due_at <= ? ORDER BY agent_id', [now])
      .map(row => String(row.agent_id));
  }

  /** Agents whose unclaimed wakes became due in (from, to]. */
  dueBetween(from: number, to: number): string[] {
    return this.db
      .all<{ agent_id: string }>('SELECT DISTINCT agent_id FROM wakes WHERE claimed_at IS NULL AND due_at > ? AND due_at <= ?', [from, to])
      .map(row => String(row.agent_id));
  }

  nextDueAfter(after: number): number | undefined {
    const row = this.db.get<{ t: number | null }>('SELECT MIN(due_at) AS t FROM wakes WHERE claimed_at IS NULL AND due_at > ? AND due_at < ?', [after, HELD_AT]);
    return row?.t === null || row?.t === undefined ? undefined : Number(row.t);
  }

  reconcile(): number {
    const rows = this.db.all<Row>('SELECT * FROM wakes WHERE claimed_at IS NOT NULL');
    for (const row of rows) {
      const wake = toWake(row);
      this.db.tx(() => {
        this.deleteWakes('id = ?', [wake.id]);
        this.requeue(wake, Math.min(wake.dueAt, this.clock.now()));
      });
    }
    return rows.length;
  }

  onChange(listener: (change: { agentId: string; dueAt?: number }) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Inserts a wake under `id`, or merges it into the unclaimed row already there. `released`:
   * the wake was claimed before the row there arrived, so its note comes first.
   */
  private upsert(id: string, wake: Omit<Wake, 'id' | 'claimedAt'>, released = false, source?: WakeInitiatorEvidence): void {
    const existing = this.db.get<Row>('SELECT * FROM wakes WHERE id = ?', [id]);
    const old = existing && toWake(existing);
    if (old && mailOriginKey(old.origin) !== mailOriginKey(wake.origin)) {
      // Legacy/released ids may predate partitioned keys. Never merge their notes into another scope.
      this.upsert(`${id}_${hashKey(mailOriginKey(wake.origin))}`, wake, released, source);
      return;
    }
    const reason = old ? strongerReason(old.reason, wake.reason) : wake.reason;
    const note = !old ? wake.note : released ? joinNotes(wake.note, old.note) : joinNotes(old.note, wake.note);
    const origin = old?.origin ?? wake.origin; // the older origin wins, like the chat and the task
    // SQLite allocates the incoming rowid while the old row still exists. Adopt it
    // on every merge, even a byte-identical one, independently of local evidence.
    this.db.run(
      `INSERT INTO wakes (id, agent_id, conversation_id, task_id, reason, note, due_at, created_at, attempts, source, source_label, mail_origin)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET rowid = excluded.rowid, reason = excluded.reason, note = excluded.note,
         due_at = min(wakes.due_at, excluded.due_at), created_at = min(wakes.created_at, excluded.created_at),
         attempts = max(wakes.attempts, excluded.attempts), conversation_id = coalesce(wakes.conversation_id, excluded.conversation_id),
         task_id = coalesce(wakes.task_id, excluded.task_id), source = excluded.source, source_label = excluded.source_label,
         mail_origin = excluded.mail_origin`,
      [id, wake.agentId, wake.conversationId ?? null, wake.taskId ?? null, reason, note ?? null, wake.dueAt, wake.createdAt, wake.attempts,
        origin?.source ?? null, origin?.label ?? null, mailJson(origin)],
    );
    this.forgetInitiator(id);
    if (!old && source) this.withEvidence(() => {
      // Automatic rowids can be recycled after deletion. Randomize a fresh singleton's
      // revision in the negative safe-integer range. A collision leaves an ordinary wake.
      if (!this.db.run('UPDATE OR IGNORE wakes SET rowid = -(random() & 9007199254740991) WHERE id = ?', [id]).changes) return;
      const revision = wakeRevision(this.db, id, source);
      if (revision) this.db.run(
        'INSERT INTO temp.wake_initiator (id, revision, db_version, member_id, message_id, message_seq, content_hash) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, revision, source.dbVersion, source.memberId, source.messageId, source.messageSeq, source.contentHash],
      );
    });
  }

  /** Un-claims a wake: back under its coalesce key (kept as the claimed id's prefix). */
  private requeue(wake: Wake, dueAt: number, source?: WakeInitiatorEvidence): void {
    const cut = wake.id.indexOf(CLAIMED);
    const home = wake.claimedAt === undefined ? wake.id : cut > 0 ? wake.id.slice(0, cut) : undefined;
    if (!home) { this.wakeSilently(wake, dueAt); return; } // claimed by an older build: default key
    this.upsert(home, {
      agentId: wake.agentId, reason: wake.reason, conversationId: wake.conversationId, taskId: wake.taskId, note: wake.note,
      dueAt, createdAt: wake.createdAt, attempts: wake.attempts, origin: wake.origin,
    }, true, source);
  }

  private wakeSilently(wake: Wake, dueAt: number): void {
    const listeners = [...this.listeners];
    this.listeners.clear();
    try {
      this.wake({ agentId: wake.agentId, reason: wake.reason, conversationId: wake.conversationId, taskId: wake.taskId, note: wake.note, dueAt, origin: wake.origin });
    } finally {
      for (const listener of listeners) this.listeners.add(listener);
    }
  }

  private changed(agentId: string, dueAt?: number): void {
    for (const listener of this.listeners) {
      try { listener({ agentId, dueAt }); } catch { /* listeners must not break writers */ }
    }
  }
}

/** The parts of a note that no failed turn left in it. */
const withoutRestart = (note: string | undefined): string[] => (note ?? '').split('\n\n').filter((part) => part.trim() && !isRestartNote(part));

/** `note` with `line` as its one restart line: older restart lines go – each try says only what went wrong last. */
const withRestart = (note: string | undefined, line: string): string => [...withoutRestart(note), line].join('\n\n');

function joinNotes(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b || `\n\n${a}\n\n`.includes(`\n\n${b}\n\n`)) return a; // whole notes: one may have empty lines in it
  const joined = `${a}\n\n${b}`;
  return joined.length > MAX_NOTE ? joined.slice(joined.length - MAX_NOTE) : joined;
}
