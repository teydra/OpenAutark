// Owns: scoped journal evidence, candidate filtering and call/result pairing before payload reads.

import type { Db } from '../../db/database.ts';
import type { LedgerRow } from './ledger-row.ts';
import { ACTIVE_AGENT_MEMBER } from '../../chat/message-repo.ts';
import { isScriptCall } from '../../engines/code-mode.ts';
import { legacyNativeShell } from '../../engines/rebuild-text.ts';

export interface JournalRow {
  id: string;
  run_id: string;
  kind: string;
  name: string | null;
  seq: number;
  data: Record<string, unknown>;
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

export function journalKind(kind: Source['kind']) {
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

export function resolveJournal(db: Db, rows: readonly Source[], explicit: boolean, pending?: Source): JournalReader {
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
