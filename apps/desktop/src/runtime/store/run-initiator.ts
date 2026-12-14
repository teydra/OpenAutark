// Owns: the authenticated message snapshot and integrity check for local attribution. No access decision or getter.
import { createHash, randomUUID } from 'node:crypto';
import type { Message } from '../../shared/model/chat.ts';
import type { ClaimedWakeInitiator, RunInitiatorCandidate, WakeInitiatorEvidence } from '../contracts.ts';
import type { Db } from '../db/database.ts';

// Bind the ingress digest to the private insertion key as well as the raw message fields.
// No legacy or synchronized row can supply the key from content. No parse fallbacks.
// The body is bytes so embedded NULs cannot truncate the comparison. No message content is retained.
type Content = { body: Uint8Array; fields: string };
const MESSAGE = `SELECT CAST(body AS BLOB) AS body,
    json_array(i.insertion_id, hex(i.nonce), m.id, conversation_id, seq, author_id, author_kind, kind, attachments, mentions, priority,
               reply_to, run_id, task_id, state, silent, meta, created_at, edited_at) AS fields
  FROM messages AS m JOIN initiator_insertions AS i ON i.message_id = m.id
  WHERE m.id = ? AND m.conversation_id = ? AND m.seq = ? AND m.author_id = ?`;

function contentHash(row: Content): string {
  return createHash('sha256').update(row.fields).update(row.body).digest('hex');
}

// data_version is comparable only on one connection. Db.tx takes the writer lock
// (BEGIN IMMEDIATE) before each sample, so no peer can commit until that step ends.
// Even an unrelated external commit rules out credit. Local writes still need the wake and message checks.
const connectionIds = new WeakMap<Db, string>();
export function connectionVersion(db: Db): string {
  const version = db.get('PRAGMA main.data_version')?.data_version;
  if (!db.raw.isTransaction || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    throw new Error('Wake continuity unavailable');
  }
  let id = connectionIds.get(db);
  if (!id) { id = randomUUID(); connectionIds.set(db, id); }
  return `${id}:${version}`;
}

// Claiming changes only id, claimed_at and attempts. Check those separately so the
// revision taken at enqueue survives exactly that transition. Keep notes out of evidence.
export function wakeRevision(db: Db, id: string, source: WakeInitiatorEvidence | RunInitiatorCandidate, claimedAt?: number): string | undefined {
  if (source.dbVersion !== connectionVersion(db)) return undefined;
  const row = db.get<{ fields: string; agent_id: string; conversation_id: string }>(`SELECT agent_id, conversation_id,
      json_array(rowid, agent_id, conversation_id, note, due_at, created_at) AS fields
    FROM main.wakes WHERE id = ? AND rowid < 0 AND claimed_at IS ? AND attempts = ?
      AND reason = 'message' AND task_id IS NULL AND source IS NULL AND source_label IS NULL AND mail_origin IS NULL`,
    [id, claimedAt ?? null, claimedAt === undefined ? 0 : 1]);
  if (!row || ('runId' in source && (source.agentId !== row.agent_id || source.conversationId !== row.conversation_id))) return undefined;
  return createHash('sha256').update(row.fields).update(source.contentHash).digest('hex');
}

export function matchesClaimedWake(db: Db, source: ClaimedWakeInitiator): boolean {
  return !!source.wakeId && Number.isSafeInteger(source.claimedAt) && !!source.wakeRevision
    && wakeRevision(db, source.wakeId, source, source.claimedAt) === source.wakeRevision;
}

/** Called only inside the fresh send transaction. A failed snapshot must leave delivery intact. */
export function ingressSnapshot(db: Db, message: Message): WakeInitiatorEvidence | undefined {
  try {
    return db.tx(() => {
      if (db.run('INSERT INTO initiator_insertions (message_id) VALUES (?)', [message.id]).changes !== 1) return undefined;
      const row = db.get<Content>(MESSAGE, [message.id, message.conversationId, message.seq, message.authorId]);
      return row && { memberId: message.authorId, messageId: message.id, messageSeq: message.seq, contentHash: contentHash(row),
        dbVersion: connectionVersion(db) };
    });
  } catch { return undefined; }
}

/** Check the run and its exact message in one SQLite snapshot. Only the fresh insert transaction uses
 * 'capture'. Any subsequent use must match the complete recorded binding, even after a run finishes. */
export function matchesRunInitiator(
  db: Db, runId: string, source: RunInitiatorCandidate, phase: 'capture' | 'captured' = 'captured',
): boolean {
  try {
    if (!runId || source.runId !== runId || !source.agentId || !source.conversationId || !source.memberId
      || !source.messageId || !Number.isSafeInteger(source.messageSeq) || source.messageSeq < 1 || !source.contentHash) return false;
    // The run INSERT and both reads share the writer transaction. Finished runs outlive their wakes.
    if (phase === 'capture' && !matchesClaimedWake(db, source)) return false;
    const row = db.get<Content>(`${MESSAGE} AND EXISTS (
      SELECT 1 FROM runs WHERE id = ? AND agent_id = ? AND conversation_id = m.conversation_id AND started_at IS NOT NULL
        AND trigger = 'message' AND task_id IS NULL AND split_id IS NULL AND source IS NULL
        AND ((? = 'capture' AND status = 'running' AND initiator_person_id IS NULL AND initiator_message_id IS NULL
              AND initiator_message_seq IS NULL AND initiator_content_hash IS NULL)
          OR (? = 'captured' AND initiator_person_id = m.author_id AND initiator_message_id = m.id
              AND initiator_message_seq = m.seq AND initiator_content_hash = ?))
    )`, [source.messageId, source.conversationId, source.messageSeq, source.memberId, runId, source.agentId, phase, phase, source.contentHash]);
    return !!row && contentHash(row) === source.contentHash;
  } catch { return false; }
}
