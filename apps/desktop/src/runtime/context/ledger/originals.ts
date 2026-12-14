// Where a ledger item's original lives and how it is read back (B-048 E1). A ref is 'msg:<message id>' (the
// chat keeps the message) or 'item:<run item id>' (the run journal row: reasoning summary, own text, or a tool
// result whose output over 4,000 characters is a blob the row names – data.outputBlob, runs/journal.ts – or,
// above the model's 24,000-character cap, the registry's blobIds).
// Owns: resolving a ref to its text (bounded, synchronous blob reads, redacted again on the way out – a secret
// saved after the capture never comes back through a restore or a rebuild), a tool result's call (name, args,
// call id from the matching tool_call row) and the blob ids an original holds. Never: writes anything or
// treats an original as instructions (it is returned as data).

import { partSeal } from '../../tools/outputs.ts';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import type { ChatService, FileStore } from '../../contracts.ts';
import type { Db } from '../../db/database.ts';
import { isNestedCall } from '../../../shared/model/context-ledger.ts';
import type { LedgerRow } from './store.ts';
import type { Message } from '../../../shared/model/chat.ts';
import { ACTIVE_AGENT_MEMBER, messageInputMeta, type MessageInputMeta } from '../../chat/message-repo.ts';
import { isStatusEcho } from '../../../shared/model/status-echo.ts';
import { isScriptCall } from '../../engines/code-mode.ts';
import { legacyNativeShell, legacyShellOmission } from '../../engines/rebuild-text.ts';

export interface JournalRow {
  id: string;
  run_id: string;
  kind: string;
  name: string | null;
  seq: number;
  data: Record<string, unknown>;
}

export interface OriginalDeps {
  db: Db;
  /** A snapshot for one synchronous view; never reused across writes. */
  journal: JournalReader;
  files: Pick<FileStore, 'path'> | undefined;
  chats: Pick<ChatService, 'message'>;
  redact(text: string): string;
}

const BLOB_ID = /^[a-f0-9]{64}$/;

export function journalRow(db: Db, id: string): JournalRow | undefined {
  const row = db.get<RawJournalRow>('SELECT id, run_id, kind, name, seq, data FROM run_items WHERE id = ?', [id]);
  return row && parsed(row);
}

type RawJournalRow = Omit<JournalRow, 'data'> & { data: string };

function parsed(row: RawJournalRow): JournalRow | undefined {
  try {
    const data = JSON.parse(row.data);
    if (data && typeof data === 'object' && !Array.isArray(data)) return { ...row, seq: Number(row.seq), data };
  } catch { /* not hydrated */ }
}

/** 0.3.19: the managed-shell row mark – only when the call and its result were both written with it (turn-attempt.ts). */
export function managedRows(result: Pick<JournalRow, 'data'> | undefined, call: Pick<JournalRow, 'data'> | undefined): { managed?: true } {
  return result?.data.managed === true && call?.data.managed === true ? { managed: true } : {};
}

/** The tool_call row of a result (same run and call id; the newest one). */
export function callRow(db: Db, runId: string, callId: string): JournalRow | undefined {
  if (!callId) return undefined;
  const row = db.get<{ id: string }>(
    `SELECT id FROM run_items WHERE run_id = ? AND kind = 'tool_call' AND json_extract(data, '$.callId') = ? ORDER BY seq DESC LIMIT 1`, [runId, callId]);
  return row ? journalRow(db, row.id) : undefined;
}

export type Source = Pick<LedgerRow, 'agent_id' | 'conversation_id' | 'item_id' | 'kind' | 'run_id' | 'ref' | 'origin_engine' | 'pruned_at' | 'state' | 'nested' | 'pc'>;
interface Evidence extends Omit<JournalRow, 'data'> {
  idx: number;
  idem_key: string | null;
  item_id: string | null;
  ledger_kind: string | null;
  source_run: string | null;
  state: string | null;
  origin_engine: string | null;
  live: number;
  member: number;
  pc: string | null;
}
interface Entry {
  /** A visible ledger row only. Never a source of keys, payload or aggregate weight. */
  unavailable?: true;
  blocked?: true;
  preview?: boolean;
  previewOnly?: true;
  id: string;
  name?: string;
  callId?: string;
  callKey?: string;
  managed?: true;
  pc?: boolean;
  inline?: true;
  exact?: Original; // blob read once, before any preview hydration
  item?: JournalRow;
  call?: JournalRow;
}
export type JournalReader = Map<Source, Entry> & { malformed?: Set<Source>; missing?: Set<Source> };

function journalKind(kind: Source['kind']) {
  switch (kind) {
    case 'assistant': case 'checkpoint': return 'note';
    case 'reasoning': return 'reasoning';
    case 'file': case 'tool': case 'skill': return 'tool_result';
  }
}

// The owner's own journal survives chat removal and background runs. A still-existing
// chat, however, requires current membership before even projecting pairing keys.
export const RUN_MEMBER = `EXISTS (SELECT 1 FROM members mb WHERE mb.conversation_id = r.conversation_id
    AND mb.member_id = r.agent_id AND ${ACTIVE_AGENT_MEMBER})`;
export const RUN_ACCESS = `(NOT EXISTS (SELECT 1 FROM conversations WHERE id = r.conversation_id) OR ${RUN_MEMBER})`;

// The ledger thread spans chats and can inherit an earlier run at a fork. Bind it through the
// scoped reference, not runs.conversation_id. One indexed scan per run; no JSON from the journal.
const EVIDENCE = `SELECT j.key AS idx, ri.id, ri.run_id, ri.name, ri.kind, ri.seq, ri.idem_key,
    c.item_id, c.pc, c.kind AS ledger_kind, c.state, c.origin_engine, c.run_id AS source_run,
    c.pruned_at IS NULL AS live, ${RUN_MEMBER} AS member
  FROM json_each(?) j CROSS JOIN runs r ON r.id = j.value ->> 2 AND r.agent_id = j.value ->> 0
  CROSS JOIN run_items ri INDEXED BY run_items_run ON ri.run_id = r.id
  LEFT JOIN context_items c ON c.agent_id = r.agent_id AND c.conversation_id = j.value ->> 1 AND c.ref = 'item:' || ri.id
  WHERE ${RUN_ACCESS} AND ri.kind IN ('tool_call','tool_result','note','reasoning')`;

interface Fields { id: string; call_id: string | null; managed: number }
const FIELDS = `SELECT ri.id,
    CASE WHEN json_type(ri.data, '$.callId') = 'text' THEN json_extract(ri.data, '$.callId') END AS call_id,
    json_type(ri.data, '$.managed') = 'true' AS managed
  FROM json_each(?) j CROSS JOIN run_items ri ON ri.id = j.value
  WHERE CASE WHEN json_valid(ri.data) THEN json_type(ri.data) = 'object'
    AND NOT EXISTS (SELECT 1 FROM json_each(ri.data) WHERE key IN ('callId','managed','own') GROUP BY key HAVING count(*) > 1) END`;

// Null names can consume any matching call. Keep one extremum per name, and one
// for all names, rather than a cross product of every result and every call.
class Bounds {
  private all = Infinity;
  private byName = new Map<string, number>();
  add(name: string, value: number) {
    this.all = Math.min(this.all, value);
    this.byName.set(name, Math.min(this.byName.get(name) ?? Infinity, value));
  }
  first(name: string) {
    return name ? Math.min(this.byName.get(name) ?? Infinity, this.byName.get('') ?? Infinity) : this.all;
  }
}

// Registry results append :result to the call key. Trace rows instead
// have sibling :call and :result keys. A key can veto, never grant a pair.
function producerKey(result: Evidence): string | undefined {
  if (!result.idem_key?.endsWith(':result')) return;
  const key = result.idem_key.slice(0, -':result'.length);
  if (key) return key.includes(':') ? key : key + ':call';
}

/** Before consulting even a pairing field, exclude directly referenced calls and
 * any possible later opaque consumer. An idem_key is not independent attestation.
 * Collect only the safe result/call keys relevant to the requested names. */
function candidates(group: Evidence[], requested: Map<string, Source>, explicit: boolean, journal: JournalReader) {
  const opaque = new Bounds(); // negative seq: the last possible consumer
  const referenced = new Bounds();
  const keyed = new Map<string, Evidence>();
  const firstUnkeyed = new Bounds();
  const safeUnkeyed = new Bounds();
  const safeKeys = new Set<string>();
  const deniedCalls = new Set<string>();
  const calls: Evidence[] = [];
  const results: Evidence[] = [];
  const seen = new Set<string>();
  const duplicate = new Set<string>();
  for (const item of group) {
    if (seen.has(item.id)) duplicate.add(item.id);
    seen.add(item.id);
    if (!item.name || item.name.trim() !== item.name) item.name = '';
    if (item.kind !== 'tool_call') continue;
    if (item.idem_key) keyed.set(item.idem_key, item);
    else if (item.idem_key === null && item.name) firstUnkeyed.add(item.name, item.seq);
  }
  for (const item of group) {
    const name = item.name ?? '';
    const row = requested.get(item.id);
    const bound = row && item.source_run === item.run_id && !duplicate.has(item.id) && item.item_id === row.item_id
      && item.ledger_kind === row.kind && row.state === item.state && row.origin_engine === item.origin_engine;
    const valid = bound && journalKind(row.kind) === item.kind;
    const visible = item.state === 'keep' || item.state === 'condensed';
    // Never use the ledger label, the neighbouring call or a field inside
    // data to establish a result's name. A visible denial has no preview.
    const producer = item.kind === 'tool_result' ? keyed.get(producerKey(item) ?? '') : undefined;
    const blocked = name === 'chat.search' || item.kind === 'tool_call' || (item.kind === 'tool_result' &&
      (!name || (item.idem_key === null ? firstUnkeyed.first(name) >= item.seq
        : !producer || producer.name !== name || producer.seq >= item.seq)));
    if (blocked && producer) deniedCalls.add(producer.id);
    if (bound && visible && item.member && (blocked || !valid)) {
      journal.set(row, { id: item.id, blocked: true });
    }
    if (item.kind === 'tool_call') {
      if (item.item_id !== null) referenced.add(name, item.seq);
      else if (name && name !== 'chat.search') calls.push(item);
      continue;
    }
    const live = (!row || valid) && item.live && item.source_run === item.run_id && !duplicate.has(item.id) && (visible || (valid && explicit && item.state === 'hidden'));
    if (item.kind === 'tool_result') {
      if (!live || !['tool', 'file', 'skill'].includes(item.ledger_kind ?? '')) {
        // A hidden script may also be the only consumer of an earlier nested result.
        const script = item.state === 'hidden' && isScriptCall(name, item.origin_engine ?? undefined);
        opaque.add(script ? '' : name, -item.seq);
      } else if (!blocked) results.push(item);
    }
    if (blocked) continue;
    if (!valid || (!visible && item.state !== 'hidden')) continue;
    if (item.kind !== 'tool_result') journal.set(row, { id: item.id });
    // A name alone never grants visibility. Historical previews and blocked
    // placeholders require a visible row and independent chat membership.
    else if (!item.live && visible && item.member && item.name) journal.set(row, { id: item.id, name: item.name, preview: true });
    // Existing visible row in this thread AND active membership of its source
    // chat. A chatless run has no such independent evidence for a placeholder.
    else if (live && visible && item.member) journal.set(row, { id: item.id, unavailable: true });
  }

  const allowed = calls.filter(call => {
    if (!call.name || deniedCalls.has(call.id) || call.seq < -opaque.first(call.name)) return false;
    if (call.idem_key === null) safeUnkeyed.add(call.name, call.seq);
    else safeKeys.add(call.idem_key);
    return true;
  });
  const targets = new Bounds();
  const eligible = results.filter(result => {
    const name = result.name ?? '';
    const row = requested.get(result.id);
    if (name && legacyNativeShell({ name, managed: true })) {
      if (row && result.member && result.state !== 'hidden') journal.set(row, { id: result.id, name });
      return false;
    }
    if (referenced.first(name) < result.seq) return false;
    // A lone result cannot authorize reading its own callId, even if a
    // different producer of the same name is present in this run.
    if (result.idem_key === null ? safeUnkeyed.first(name) >= result.seq : !safeKeys.has(producerKey(result)!)) return false;
    if (row) targets.add(name, -result.seq);
    return true;
  });
  return {
    // Include other safe calls of the same name to detect duplicate call IDs.
    calls: allowed.filter(call => call.seq < -targets.first(call.name!)),
    results: eligible.filter(result => targets.first(result.name ?? '') !== Infinity),
  };
}

type Availability = { files?: OriginalDeps['files']; max?: number; redact?: OriginalDeps['redact'] };

/** One admission boundary for every local reader, including metadata and capture.
 * A PC marker never grants access. Pair first, prove a complete inline original
 * or open every required blob before exposing any historical words or keys.
 * An independently visible source can still show its own fallback. */
export function readJournal(db: Db, rows: readonly Source[], explicit = false, access?: Availability): JournalReader {
  return admit(db, resolveJournal(db, rows, explicit), access, explicit);
}

function admit(db: Db, journal: JournalReader, access?: Availability, explicit = false) {
  // Local metadata (e.g. stale tracking and capture of a nested call still
  // being kept) has its own source. PC metadata always needs admission.
  const results = [...journal].filter(([row, meta]) => (meta.pc || explicit || access?.max) && meta.callId !== undefined && !omission(journal, row));
  const refs = journalBlobRefs(db, results.map(([, meta]) => meta.id));
  for (const [row, meta] of results) {
    const source = refs.get(meta.id);
    const exact = source?.ids.length ? readParts(access?.files, source, access?.max ?? 0) : undefined;
    if (exact && access?.max) meta.exact = { ...exact, text: access.redact?.(exact.text) ?? exact.text };
    if (source && !source.ids.length) meta.inline = true;
    if (meta.inline || exact) continue;
    (journal.missing ??= new Set()).add(row);
    // Membership grants the visible fallback, never a call, its arguments,
    // a restoration, a pin, an observation or a weight for the missing original.
    if (meta.preview) journal.set(row, { id: meta.id, preview: true, previewOnly: true });
    else journal.delete(row);
  }
  for (const [row, meta] of journal) if (meta.callId !== undefined) row.nested = Number(isNestedCall(meta.callId));
  return journal;
}

/** Fetch bootstrap only. A scoped live pair may identify missing parts before
 * they exist locally. No preview, arguments, or journal grant leaves here. */
export function fetchBlobIds(db: Db, rows: readonly Source[], explicit = false): string[] {
  const journal = resolveJournal(db, rows, explicit);
  const ids = [...journal].flatMap(([row, meta]) => row.pruned_at === null && meta.callKey && !omission(journal, row) ? [meta.id] : []);
  return [...new Set([...journalBlobRefs(db, ids, true).values()].flatMap(source => source.ids))];
}

/** A fresh attached run event has no ledger id yet. Only this writer can supply
 * the pending binding, and it cannot override any persisted reference. */
export function capturePair(db: Db, row: Source, files?: OriginalDeps['files']) {
  const journal = admit(db, resolveJournal(db, [row], false, row), { files });
  hydrate(db, journal, [row]);
  return journal.get(row);
}

function resolveJournal(db: Db, rows: readonly Source[], explicit: boolean, pending?: Source): JournalReader {
  const journal: JournalReader = new Map();
  const scopes = new Map<string, { scope: string[]; requested: Map<string, Source>; group: Evidence[] }>();
  for (const row of rows) {
    if (!row.agent_id || !row.conversation_id || !row.run_id || !journalKind(row.kind) || !row.ref?.startsWith('item:') || row.ref.length <= 5) continue;
    const scope = [row.agent_id, row.conversation_id, row.run_id];
    const key = JSON.stringify(scope);
    if (!scopes.has(key)) scopes.set(key, { scope, requested: new Map(), group: [] });
    scopes.get(key)!.requested.set(row.ref.slice(5), row);
  }
  if (!scopes.size) return journal;
  const groups = [...scopes.values()];
  for (const item of db.all<Evidence>(EVIDENCE, [JSON.stringify(groups.map(group => group.scope))])) groups[item.idx].group.push(item);
  const fields = new Set<string>();
  const pairs = groups.map(({ group, requested }) => {
    if (pending) {
      const item = group.find(item => item.kind === 'tool_result' && requested.get(item.id) === pending);
      if (item && item.item_id === null && pending.item_id === '') {
        item.item_id = pending.item_id;
        item.ledger_kind = pending.kind;
        item.source_run = pending.run_id;
        item.state = pending.state;
        item.origin_engine = pending.origin_engine;
      }
    }
    const pair = candidates(group, requested, explicit, journal);
    for (const item of [...pair.calls, ...pair.results]) fields.add(item.id);
    return pair;
  });
  if (!fields.size) return journal;
  const keys = new Map(db.all<Fields>(FIELDS, [JSON.stringify([...fields])]).map(item => [item.id, item]));
  pairs.forEach(({ calls, results }, idx) => {
    const byId = new Map<string, Evidence | null>();
    const used = new Map<string, number>();
    const invalidCall = calls.some(call => !keys.get(call.id)?.call_id);
    for (const call of calls) {
      const id = keys.get(call.id)?.call_id;
      if (id) byId.set(id, byId.has(id) ? null : call);
    }
    for (const result of results) {
      const id = keys.get(result.id)?.call_id;
      if (id) used.set(id, (used.get(id) ?? 0) + 1);
    }
    for (const result of results) {
      const row = groups[idx].requested.get(result.id);
      if (!row) continue;
      const key = keys.get(result.id);
      const callId = key?.call_id;
      const call = callId ? byId.get(callId) : undefined;
      if (!callId || (!call && invalidCall)) {
        (journal.malformed ??= new Set()).add(row);
        continue;
      }
      const name = result.name;
      if (!name || used.get(callId) !== 1 || !call || call.seq >= result.seq || call.name !== name
        || call.idem_key !== (result.idem_key === null ? null : producerKey(result))) continue;
      const managed = key?.managed && keys.get(call.id)?.managed ? { managed: true as const } : {};
      // Unmanaged scripts still require the legacy omission after pairing.
      if ((row.state === 'hidden' || !result.member) && legacyNativeShell({ name, ...managed }, row.origin_engine ?? undefined)) continue;
      journal.set(row, { id: result.id, pc: result.pc != null, name, callId, callKey: call.id, preview: Boolean(result.member && row.state !== 'hidden'), ...managed });
    }
  });
  return journal;
}

/** Bulk materialization only after all omission and script boundaries have been applied. */
export function hydrate(db: Db, journal: JournalReader, rows: readonly Source[]) {
  const ids = new Set<string>();
  for (const row of rows) {
    const meta = journal.get(row);
    if (!meta || meta.unavailable || row.pruned_at !== null || omission(journal, row)) continue;
    if (journalKind(row.kind) === 'tool_result' && meta.callId === undefined && !meta.previewOnly) continue;
    ids.add(meta.id);
    if (meta.callKey) ids.add(meta.callKey);
  }
  const valid = !rows.some(row => journal.malformed?.has(row) || journal.missing?.has(row));
  if (!ids.size) return valid;
  const payloads = new Map(db.all<RawJournalRow>(
    'SELECT ri.id, ri.run_id, ri.kind, ri.name, ri.seq, ri.data FROM json_each(?) j CROSS JOIN run_items ri ON ri.id = j.value',
    [JSON.stringify([...ids])]).map(raw => [raw.id, parsed(raw)]));
  for (const row of rows) {
    const meta = journal.get(row);
    if (!meta || !ids.has(meta.id)) continue;
    meta.item = payloads.get(meta.id);
    if (meta.callKey) meta.call = payloads.get(meta.callKey);
  }
  return valid && [...ids].every(id => {
    const item = payloads.get(id);
    if (!item || item.data.truncated === true) return false;
    const { data } = item;
    switch (item.kind) {
      case 'note': return typeof data.text === 'string' || typeof data.summary === 'string';
      case 'reasoning': return typeof data.summary === 'string' || typeof data.text === 'string';
      case 'tool_call': return typeof data.callId === 'string' && !!data.callId;
      case 'tool_result': return validRefs(data) !== undefined && (blobIdsOf(data).length > 0
        || typeof data.output === 'string' || (data.output == null && typeof data.summary === 'string')
        || validContent(data.output));
      default: return false;
    }
  });
}

export const ORIGINAL_UNAVAILABLE = 'Original unavailable';

/** No matching source grant: act like an unknown id, even in metadata-only lists. */
export function omitted(journal: JournalReader, row: Source): boolean {
  return row.kind !== 'message' && (row.ref?.startsWith('item:') || journalKind(row.kind) === 'tool_result') && !journal.has(row);
}

/** An aggregate about originals must not treat a marker as a readable original. */
export function unresolved(journal: JournalReader, row: Source): boolean {
  return omitted(journal, row) || journal.get(row)?.blocked === true || journal.get(row)?.unavailable === true
    || (journalKind(row.kind) === 'tool_result' && (!journal.get(row)?.callKey || Boolean(omission(journal, row))));
}

export function omission(journal: JournalReader, row: Source): { text: string; name?: string; reason: 'blocked' | 'unverified' } | undefined {
  const meta = journal.get(row);
  if (meta?.blocked) return { text: '[Earlier tool result withheld. Its authorization cannot be verified.]', reason: 'blocked' };
  if (journalKind(row.kind) !== 'tool_result') return;
  if (meta?.name && legacyNativeShell({ name: meta.name, managed: meta.managed }, row.origin_engine ?? undefined))
    return { text: legacyShellOmission(1), name: meta.name, reason: 'blocked' };
  if (meta?.unavailable) return { text: ORIGINAL_UNAVAILABLE, reason: 'unverified' };
}

/** The text of a journaled output: a string (engine-native) or a ToolOutput's parts (ours). */
export function outputTextOf(output: unknown): string {
  if (typeof output === 'string') return output;
  const content = (output as { content?: unknown } | null)?.content;
  if (!Array.isArray(content)) return '';
  return content.map((part: { type?: string; text?: unknown; mime?: unknown }) => (part?.type === 'text' && typeof part.text === 'string' ? part.text : part?.mime ? `[${String(part.mime)}]` : '')).filter(Boolean).join('\n');
}

/** Blob ids holding a tool result's full output: the journal's own (outputBlob) first, else the registry's (over 24k). */
export function blobIdsOf(data: Record<string, unknown>): string[] {
  if (typeof data.outputBlob === 'string' && BLOB_ID.test(data.outputBlob)) return [data.outputBlob];
  return Array.isArray(data.blobIds) ? data.blobIds.filter((id): id is string => typeof id === 'string' && BLOB_ID.test(id)) : [];
}

function validContent(output: unknown): boolean {
  const content = (output as { content?: unknown } | null)?.content;
  return Array.isArray(content) && content.every(part => part?.type === 'text' && typeof part.text === 'string');
}

/** Unlike cleanup's best-effort blobIdsOf, never silently drop a bad part. */
function validRefs(data: Record<string, unknown>): string[] | undefined {
  if ('outputBlob' in data && (typeof data.outputBlob !== 'string' || !BLOB_ID.test(data.outputBlob))) return;
  if ('blobIds' in data && (!Array.isArray(data.blobIds) || !data.blobIds.every(id => typeof id === 'string' && BLOB_ID.test(id)))) return;
  if ('outputBlob' in data && Array.isArray(data.blobIds) && data.blobIds.length) return;
  return blobIdsOf(data);
}

interface Parts { ids: string[]; bytes: number[] }

// Only shape and lengths leave SQLite. A journal cap, a shortened model
// response or a surviving subset of references cannot attest to the source.
const INLINE = `CASE WHEN json_type(ri.data, '$.output') = 'text' THEN
  CASE WHEN json_extract(ri.data, '$.output') NOT GLOB '*… [[]* more chars]'
    THEN json_array(json_array(octet_length(json_extract(ri.data, '$.output')), length(json_extract(ri.data, '$.output')))) END
  WHEN json_type(ri.data, '$.output.content') = 'array' THEN
    (SELECT json_group_array(CASE WHEN part.type = 'object' THEN CASE WHEN part.value ->> '$.type' = 'text' AND json_type(part.value, '$.text') = 'text'
      AND part.value ->> '$.text' NOT GLOB '*… [[]* more chars]'
      THEN json_array(octet_length(part.value ->> '$.text'), length(part.value ->> '$.text')) END END) FROM json_each(ri.data, '$.output.content') part) END`;

function journalBlobRefs(db: Db, ids: string[], fetchOnly = false): Map<string, Parts> {
  const refs = new Map<string, Parts>();
  if (!ids.length) return refs;
  const rows = db.all<{ id: string; single: string | null; parts: string | null; inline: string | null; chars: string | null; proof: string }>(
    `SELECT ri.id, ri.data -> '$.outputBlob' AS single, ri.data -> '$.blobIds' AS parts,
      CASE WHEN NOT ? AND ri.data ->> '$.outputProof.via' = 'text' THEN ${INLINE} END AS inline,
      ri.data -> '$.outputChars' AS chars, ri.data -> '$.outputProof' AS proof
     FROM json_each(?) j CROSS JOIN run_items ri ON ri.id = j.value
     WHERE CASE WHEN json_valid(ri.data) THEN json_type(ri.data) = 'object' AND json_type(ri.data, '$.outputProof') = 'object'
       AND json_type(ri.data, '$.truncated') IS NULL
       AND NOT EXISTS (SELECT 1 FROM json_tree(ri.data) WHERE typeof(key) = 'text' GROUP BY parent, key HAVING count(*) > 1) END`,
    [Number(fetchOnly), JSON.stringify(ids)]);
  for (const { id, single, parts, inline, chars, proof } of rows) {
    const blobs = validRefs({ ...(single !== null ? { outputBlob: JSON.parse(single) } : {}), ...(parts !== null ? { blobIds: JSON.parse(parts) } : {}) });
    const { version, via, count, bytes, chars: length, refs: seal, ...unknown } = JSON.parse(proof);
    if (Object.keys(unknown).length) continue;
    if (!blobs || version !== 1 || !Number.isSafeInteger(length) || length < 0 || !Array.isArray(bytes)
      || !count || count !== bytes.length || !bytes.every(n => Number.isSafeInteger(n) && n >= 0)
      || (chars !== null && JSON.parse(chars) !== length)) continue;
    const total = bytes.reduce((n, size) => n + size, count - 1);
    if (!Number.isSafeInteger(total) || total < length || total > 3 * length) continue;
    if (via === 'parts' && single === null && blobs.length === count && seal === partSeal(blobs)) {
      refs.set(id, { ids: blobs, bytes });
    } else if (via === 'journal' && single !== null && chars !== null && seal === partSeal(blobs)) {
      refs.set(id, { ids: blobs, bytes: [total] });
    } else if (via === 'text' && !blobs.length && chars === null && seal === undefined && inline !== null) {
      // As in the previous gate, SQLite counts code points, so an inline
      // value with a surrogate pair may be conservatively unavailable.
      const sizes: Array<[number, number] | null> = JSON.parse(inline);
      if (sizes.length === count && sizes.every((pair, i) => pair && pair[0] === bytes[i])
        && sizes.reduce((n, pair) => n + pair![1], count - 1) === length) refs.set(id, { ids: [], bytes });
    }
  }
  return refs;
}

/** Up to `maxChars` of a text blob, read synchronously; undefined when it is gone. `more`: bytes not read. */
export function readBlob(files: Pick<FileStore, 'path'> | undefined, id: string, maxChars: number, expectedBytes?: number): { text: string; more: number } | undefined {
  if (!files) return undefined;
  let fd: number | undefined;
  try {
    fd = openSync(files.path(id), 'r');
    const stat = fstatSync(fd);
    if (!stat.isFile() || (expectedBytes !== undefined && stat.size !== expectedBytes)) return undefined;
    const size = stat.size;
    const want = Math.min(size, Math.max(0, maxChars) * 4);
    const buffer = Buffer.alloc(want);
    let read = 0;
    while (read < want) {
      const got = readSync(fd, buffer, read, want - read, read);
      if (got <= 0) break;
      read += got;
    }
    if (read !== want) return undefined;
    const text = expectedBytes === undefined
      ? new TextDecoder('utf-8', { fatal: false }).decode(buffer).replace(/�$/, '')
      : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer, { stream: read < size });
    const kept = text.slice(0, maxChars);
    const keptBytes = Buffer.byteLength(kept, 'utf8');
    return { text: kept, more: Math.max(0, size - keptBytes) };
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch { /* closed */ } }
  }
}

export interface Original {
  text: string;
  /** Gone (retention, a deleted message or journal row, a blob removed elsewhere, or only a truncated copy left). */
  pruned: boolean;
  /** Bytes of the original past `text` (a cut). */
  more: number;
  withheld?: 'blocked' | 'unverified';
  /** The chat message is unavailable. Only a neutral marker may be shown. */
  gone?: true;
}

/** What stands where a chat message was deleted: no title, no condensed words of it (a stale ledger row never speaks for a removed source). */
export const SOURCE_DELETED = '[Earlier message unavailable: its source was deleted.]';

export const SOURCE_UNAVAILABLE = '[Earlier message unavailable.]';

type MessageRef = Pick<LedgerRow, 'agent_id' | 'kind' | 'ref' | 'pruned_at' | 'mark_reason'>;

/** Metadata for a live message, an omission for a denied one, or undefined for a non-message item. */
export function messageAccess(db: Db, row: MessageRef, chatId?: string, failed?: () => void): MessageInputMeta | string | undefined {
  if (row.kind !== 'message') return row.ref?.startsWith('msg:') ? SOURCE_UNAVAILABLE : undefined;
  if (row.pruned_at !== null) return row.mark_reason === 'deleted by its author' ? SOURCE_DELETED : SOURCE_UNAVAILABLE;
  if (!row.ref?.startsWith('msg:') || !row.ref.slice(4).trim()) return SOURCE_UNAVAILABLE;
  try {
    const meta = messageInputMeta(db, row.agent_id, row.ref.slice(4), chatId);
    if (meta === undefined) return SOURCE_DELETED;
    if (!meta) return SOURCE_UNAVAILABLE;
    return isStatusEcho(meta) ? 'echo' : meta;
  } catch { failed?.(); return SOURCE_UNAVAILABLE; }
}

/** A captured reply or edit title may include another line's words. Only replay can check that line afresh. */
export function neutralTitle(source: MessageInputMeta | Message | undefined): string | undefined {
  if (!source) return undefined;
  const reply = 'reply' in source ? source.reply : source.replyTo;
  return reply || source.meta.status?.details?.edited ? `Message #${source.seq}` : undefined;
}

/** The live reader must return the same settled line that passed the gate. */
export function readMessage(chats: OriginalDeps['chats'], source: MessageInputMeta) {
  try {
    const message = chats.message(source.id);
    if (!message || message.id !== source.id || message.conversationId !== source.conversationId
      || message.kind !== source.kind || message.state !== source.state || isStatusEcho(message)) return undefined;
    if (source.kind === 'status' && message.meta.status?.type !== source.meta.status?.type) return undefined;
    return message;
  } catch { /* unavailable */ }
  return undefined;
}

function readParts(files: OriginalDeps['files'], source: Parts, max: number): Original | undefined {
  const parts: string[] = [];
  let more = 0;
  let left = max;
  for (const [index, id] of source.ids.entries()) {
    const read = readBlob(files, id, Math.max(0, left), source.bytes[index]);
    if (!read) return;
    parts.push(read.text);
    more += read.more;
    left -= read.text.length + 1;
  }
  return { text: parts.join('\n'), pruned: false, more };
}

// Admission has either retained the exact blob bytes or validated all
// inline parts. No second fallback to a surviving blob list or summary.
export function toolOutput(deps: OriginalDeps, row: LedgerRow, max: number): Original {
  const meta = deps.journal.get(row);
  const data = meta?.item?.data;
  if (meta?.exact) {
    const { text, more } = meta.exact;
    return { text: text.slice(0, max), more: more + Buffer.byteLength(text.slice(max)), pruned: false };
  }
  const output = data?.output;
  const content = (output as { content?: Array<{ text: string }> } | null)?.content;
  const text = typeof output === 'string' ? output : validContent(output) ? content!.map(p => p.text).join('\n') : '';
  const proof = data?.outputProof as { via?: unknown; chars?: unknown } | undefined;
  const pruned = !meta?.inline || proof?.via !== 'text' || proof.chars !== text.length;
  const value = pruned ? text || (typeof data?.summary === 'string' ? data.summary : '') : text;
  return { text: safe(deps, value.slice(0, max)), pruned, more: Math.max(0, value.length - max) };
}

/** The original behind a row, up to `max` characters. An echo has no model-facing entry. */
export function originalOf(deps: OriginalDeps, row: LedgerRow, max: number): Original | undefined {
  const access = messageAccess(deps.db, row);
  if (access === 'echo') return undefined;
  if (typeof access === 'string') return { text: access, pruned: true, more: 0, gone: true };
  if (access) {
    const message = readMessage(deps.chats, access);
    if (!message) return { text: SOURCE_UNAVAILABLE, pruned: true, more: 0, gone: true };
    const body = safe(deps, message.body);
    return { text: body.slice(0, max), pruned: false, more: Math.max(0, body.length - max) };
  }
  if (omitted(deps.journal, row)) return undefined;
  const held = omission(deps.journal, row);
  if (held) return { text: held.text, pruned: held.reason === 'blocked' || row.pruned_at !== null, more: 0, withheld: held.reason };
  const left = (): Original => ({ text: safe(deps, row.condensed ?? row.title), pruned: true, more: 0 });
  if (row.pruned_at !== null || !row.ref?.startsWith('item:')) return left();
  const item = deps.journal.get(row)?.item;
  if (!item) return undefined;
  if (item.kind === 'tool_result') {
    const out = toolOutput(deps, row, max);
    return out.pruned && !out.text ? left() : out;
  }
  const text = typeof item.data.summary === 'string' ? item.data.summary : typeof item.data.text === 'string' ? item.data.text : '';
  return { text: safe(deps, text.slice(0, max)), pruned: false, more: Math.max(0, text.length - max) };
}

/** The arguments of the call behind a tool item (a path it names is no invention of whoever condenses its output). */
export function callArgsOf(deps: OriginalDeps, row: LedgerRow): string | undefined {
  if (row.pruned_at !== null || !row.ref?.startsWith('item:') || unresolved(deps.journal, row)) return undefined;
  const args = deps.journal.get(row)?.call?.data.args;
  return args === undefined ? undefined : safe(deps, typeof args === 'string' ? args : JSON.stringify(args));
}

function safe(deps: OriginalDeps, text: string): string {
  try { return deps.redact(text); } catch { return text; }
}
