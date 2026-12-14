// Where a ledger item's original lives and how it is read back (B-048 E1). A ref is 'msg:<message id>' (the
// chat keeps the message) or 'item:<run item id>' (the run journal row: reasoning summary, own text, or a tool
// result whose output over 4,000 characters is a blob the row names – data.outputBlob, runs/journal.ts – or,
// above the model's 24,000-character cap, the registry's blobIds).
// Owns: resolving a ref to its text (bounded, synchronous blob reads, redacted again on the way out – a secret
// saved after the capture never comes back through a restore or a rebuild), a tool result's call (name, args,
// call id from the matching tool_call row) and the blob ids an original holds. Never: writes anything or
// treats an original as instructions (it is returned as data).

import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import type { ChatService, FileStore } from '../../contracts.ts';
import type { Db } from '../../db/database.ts';
import type { LedgerRow } from './store.ts';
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
  journal?: JournalReader;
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

function parsed(row: RawJournalRow): JournalRow {
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(row.data) as Record<string, unknown>; } catch { /* unreadable: empty */ }
  return { ...row, seq: Number(row.seq), data };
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

interface JournalReader {
  blocked(id: string): boolean;
  item(id: string): JournalRow | undefined;
  call(runId: string, callId: string): JournalRow | undefined;
}

// Check the result and its original keyed call before any JSON access, including in the ledger
// store. A registry result has a :result suffix. A trace uses :call on its corresponding call.
// An unnamed keyed result cannot be authorized from a preview, arguments or embedded callId.
// Old engine-native pairs lack keys and sometimes a result name. Never attempt the legacy
// callId join for an unnamed result if search is a possible source in that run.
const RESULT_KEY_BASE = "substr(ri.idem_key, 1, length(ri.idem_key) - length(':result'))";
const CALL_KEY = `CASE WHEN instr(${RESULT_KEY_BASE}, ':') = 0 THEN ${RESULT_KEY_BASE} || ':call' ELSE ${RESULT_KEY_BASE} END`;
export const REPLAYABLE_ITEM = `CASE
  WHEN ri.kind = 'tool_call' OR ri.name = 'chat.search' THEN 0
  WHEN ri.kind <> 'tool_result' THEN 1
  WHEN ri.idem_key IS NOT NULL THEN length(trim(ri.name)) > 0 AND NOT EXISTS (
    SELECT 1 FROM run_items c WHERE c.idem_key = ${CALL_KEY}
      AND (c.kind <> 'tool_call' OR c.run_id <> ri.run_id OR c.name IS NOT ri.name))
  WHEN ri.name IS NOT NULL THEN length(trim(ri.name)) > 0
  WHEN EXISTS (SELECT 1 FROM run_items c WHERE c.run_id = ri.run_id AND c.name = 'chat.search') THEN 0
  ELSE EXISTS (SELECT 1 FROM run_items c WHERE c.run_id = ri.run_id AND c.kind = 'tool_call'
    AND c.idem_key IS NULL AND length(trim(c.name)) > 0)
  END`;

const ORIGIN = `ri.id, ri.run_id, ri.kind, ri.name, ${REPLAYABLE_ITEM} AS allowed`;
type Origin = Pick<JournalRow, 'id' | 'run_id' | 'kind' | 'name'> & { allowed: number | null };

type Source = Pick<LedgerRow, 'ref' | 'kind' | 'run_id' | 'pruned_at'>;

function blocked(origin: Origin, row: Source): boolean {
  if (!origin.allowed) return true;
  const tool = row.kind === 'tool' || row.kind === 'skill' || row.kind === 'file';
  if (origin.kind !== 'tool_result') return tool;
  return !tool || origin.run_id !== row.run_id || (!origin.name && row.pruned_at !== null);
}

export type RawJournalCall = RawJournalRow & { call_id: string };
export const JOURNAL_SQL = {
  origins: `SELECT ${ORIGIN} FROM json_each(?) j CROSS JOIN run_items ri ON ri.id = j.value`,
  items: 'SELECT ri.id, ri.run_id, ri.kind, ri.name, ri.seq, ri.data FROM json_each(?) j CROSS JOIN run_items ri ON ri.id = j.value',
  calls: `WITH wanted(run_id, call_id) AS MATERIALIZED (
         SELECT DISTINCT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)
       ), runs AS (SELECT DISTINCT run_id FROM wanted)
       SELECT ri.id, ri.run_id, ri.kind, ri.name, ri.seq, ri.data, wanted.call_id
       FROM runs CROSS JOIN run_items ri INDEXED BY run_items_run ON ri.run_id = runs.run_id
       CROSS JOIN wanted ON wanted.run_id = ri.run_id
          AND wanted.call_id = CASE WHEN ri.kind = 'tool_call' AND ri.name <> 'chat.search'
            THEN CASE WHEN json_valid(ri.data) THEN json_extract(ri.data, '$.callId') END END
       WHERE ri.kind = 'tool_call' AND ri.name <> 'chat.search'
       ORDER BY ri.seq DESC, ri.rowid DESC`,
};

function journalFromParsed(originals: JournalRow[], calls: RawJournalCall[], blocked: Set<string>): JournalReader {
  const items = new Map(originals.map((row) => [row.id, row]));
  const pairs = new Map<string, JournalRow>();
  for (const { call_id, ...row } of calls) {
    const key = JSON.stringify([row.run_id, call_id]);
    if (!pairs.has(key)) pairs.set(key, parsed(row));
  }
  return {
    blocked: (id) => blocked.has(id),
    item: (id) => items.get(id),
    call: (runId, callId) => pairs.get(JSON.stringify([runId, callId])),
  };
}

/** Bulk originals and their call pairs, for the rows the view/notice actually consults. Each relevant run is scanned
 * once, and only the matched calls' payloads are returned to JavaScript. No snapshot survives the synchronous read. */
export function readJournal(db: Db, rows: readonly Source[]): JournalReader {
  const refs = new Map<string, Source>();
  for (const row of rows) if (row.ref?.startsWith('item:')) refs.set(row.ref.slice(5), row);
  const origins = refs.size ? db.all<Origin>(JOURNAL_SQL.origins, [JSON.stringify([...refs.keys()])]) : [];
  const denied = new Set<string>();
  const ids: string[] = [];
  for (const origin of origins) {
    if (blocked(origin, refs.get(origin.id)!)) denied.add(origin.id);
    else ids.push(origin.id);
  }
  const items = ids.length ? db.all<RawJournalRow>(JOURNAL_SQL.items, [JSON.stringify(ids)]).map(parsed) : [];
  const wanted: Array<[string, string]> = [];
  for (const row of items) {
    if (row.kind !== 'tool_result') continue;
    const callId = row.data?.callId;
    if (typeof callId === 'string' && callId) wanted.push([row.run_id, callId]);
  }
  return journalFromParsed(items, wanted.length ? db.all<RawJournalCall>(JOURNAL_SQL.calls, [JSON.stringify(wanted)]) : [], denied);
}

export function readItem(deps: Pick<OriginalDeps, 'db' | 'journal'>, id: string): JournalRow | undefined {
  return deps.journal ? deps.journal.item(id) : journalRow(deps.db, id);
}

export function readCall(deps: Pick<OriginalDeps, 'db' | 'journal'>, runId: string, callId: string): JournalRow | undefined {
  if (!callId || deps.journal) return deps.journal?.call(runId, callId);
  const row = deps.db.get<RawJournalCall>(JOURNAL_SQL.calls, [JSON.stringify([[runId, callId]])]);
  return row && parsed(row);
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

/** Up to `maxChars` of a text blob, read synchronously; undefined when it is gone. `more`: bytes not read. */
export function readBlob(files: Pick<FileStore, 'path'> | undefined, id: string, maxChars: number): { text: string; more: number } | undefined {
  if (!files) return undefined;
  let fd: number | undefined;
  try {
    fd = openSync(files.path(id), 'r');
    const size = fstatSync(fd).size;
    const want = Math.min(size, Math.max(0, maxChars) * 4);
    const buffer = Buffer.alloc(want);
    let read = 0;
    while (read < want) {
      const got = readSync(fd, buffer, read, want - read, read);
      if (got <= 0) break;
      read += got;
    }
    const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer.subarray(0, read)).replace(/�$/, '');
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
}

/** A tool result's output as fully as it is kept, up to `max` characters. */
export function toolOutput(deps: OriginalDeps, item: JournalRow, max: number): Original {
  const blobs = blobIdsOf(item.data);
  if (blobs.length) {
    const parts: string[] = [];
    let more = 0;
    for (const id of blobs) {
      const read = readBlob(deps.files, id, Math.max(0, max - parts.join('\n').length));
      if (!read) return { text: safe(deps, outputTextOf(item.data.output)), pruned: true, more: 0 };
      parts.push(read.text);
      more += read.more;
    }
    return { text: safe(deps, parts.join('\n')), pruned: false, more };
  }
  const text = outputTextOf(item.data.output) || (typeof item.data.summary === 'string' ? item.data.summary : '');
  const full = typeof item.data.outputChars === 'number' ? item.data.outputChars : text.length;
  const cut = text.slice(0, max);
  // The journal kept only a truncated copy (the blob write failed): honest – not the whole original.
  return { text: safe(deps, cut), pruned: full > text.length + 64, more: Math.max(0, text.length - cut.length) };
}

/** At the model-facing boundary, use the journal name, never a human-readable title or excerpt. */
export function withheldTool(deps: Pick<OriginalDeps, 'db' | 'journal'>, row: Source & Pick<LedgerRow, 'origin_engine'>): { text: string; name?: string; reason: 'blocked' | 'unverified' } | undefined {
  const id = row.ref?.startsWith('item:') ? row.ref.slice(5) : undefined;
  const origin = id && !deps.journal ? deps.db.get<Origin>(`SELECT ${ORIGIN} FROM run_items ri WHERE ri.id = ?`, [id]) : undefined;
  if ((id && deps.journal?.blocked(id)) || (origin && blocked(origin, row))) {
    return { text: '[Earlier tool result withheld. Its authorization cannot be verified.]', reason: 'blocked' };
  }
  if (row.kind !== 'tool' && row.kind !== 'skill' && row.kind !== 'file') return undefined;
  if (origin?.name && !legacyNativeShell({ name: origin.name }, row.origin_engine ?? undefined)) return undefined;
  const item = id && (origin || deps.journal) ? readItem(deps, id) : undefined;
  const result = item?.kind === 'tool_result' && item.run_id === row.run_id ? item : undefined;
  // The persisted result's name is authoritative when present (the capture uses the same order).
  const call = result && typeof result.data.callId === 'string' ? readCall(deps, result.run_id, result.data.callId) : undefined;
  const name = result?.name || call?.name;
  if (name && legacyNativeShell({ name, ...managedRows(result, call) }, row.origin_engine ?? undefined)) return { text: legacyShellOmission(1), name, reason: 'blocked' };
  if (!name) return { text: '[Earlier tool call omitted: its origin could not be verified.]', reason: 'unverified' };
  return undefined;
}

/** The original behind a row, up to `max` characters (undefined only for an unreadable ref). */
export function originalOf(deps: OriginalDeps, row: LedgerRow, max: number): Original {
  const held = withheldTool(deps, row);
  if (held) return { text: held.text, pruned: true, more: 0, withheld: held.reason };
  const left: Original = { text: safe(deps, row.condensed ?? row.title), pruned: true, more: 0 };
  if (row.pruned_at !== null || !row.ref) return left;
  if (row.ref.startsWith('msg:')) {
    let message;
    try { message = deps.chats.message(row.ref.slice(4)); } catch { message = undefined; }
    if (!message) return left;
    const body = safe(deps, message.body);
    return { text: body.slice(0, max), pruned: false, more: Math.max(0, body.length - max) };
  }
  if (!row.ref.startsWith('item:')) return left;
  const item = readItem(deps, row.ref.slice(5));
  if (!item) return left;
  if (item.kind === 'tool_result') {
    const out = toolOutput(deps, item, max);
    return out.pruned && !out.text ? left : out;
  }
  const text = typeof item.data.summary === 'string' ? item.data.summary : typeof item.data.text === 'string' ? item.data.text : '';
  return { text: safe(deps, text.slice(0, max)), pruned: false, more: Math.max(0, text.length - max) };
}

/** The arguments of the call behind a tool item (a path it names is no invention of whoever condenses its output). */
export function callArgsOf(deps: OriginalDeps, row: LedgerRow): string | undefined {
  if (row.pruned_at !== null || !row.ref?.startsWith('item:') || withheldTool(deps, row)) return undefined;
  const result = readItem(deps, row.ref.slice(5));
  if (!result || result.kind !== 'tool_result' || typeof result.data.callId !== 'string') return undefined;
  const args = readCall(deps, result.run_id, result.data.callId)?.data.args;
  return args === undefined ? undefined : safe(deps, typeof args === 'string' ? args : JSON.stringify(args));
}

function safe(deps: OriginalDeps, text: string): string {
  try { return deps.redact(text); } catch { return text; }
}
