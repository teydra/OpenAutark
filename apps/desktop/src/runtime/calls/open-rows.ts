// The rows of the calls this PC has open, kept in kv 'calls'/'open' for the next start: a call row joins the list on start
// (or a ring) and leaves it when it ends; after a stop or a crash, endLeftOpen ends what was left at its last line, and
// this PC's devices leave the calls another PC holds by then (B-081: that PC took it). Split from call-log.ts (calls v3).
// Owns: that list. Never: the call rows' writing (call-log.ts) or the devices in a call.

import { callRecord, type CallJoin, type CallRecord } from '../../shared/model/call.ts';
import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';
import { quiet, thisPc } from './call-row.ts';

const KV_NS = 'calls';
const KV_KEY = 'open';

/** The row `rowId` joins (open) or leaves the kept list. */
export function keepOpenRow(s: Pick<RuntimeServices, 'db' | 'clock'>, rowId: string, open: boolean): void {
  const kv = new KvRepo(s.db);
  const known = kv.get<string[]>(KV_NS, KV_KEY);
  const rows = [...(Array.isArray(known) ? known : []).filter((entry) => entry !== rowId), ...(open ? [rowId] : [])];
  if (rows.length) kv.set(KV_NS, KV_KEY, rows, s.clock.now()); else kv.delete(KV_NS, KV_KEY);
}

/**
 * Start-up: the calls this PC left open end at their last line (`write`, the call log's own writer); its devices leave the
 * others (`leave`, the call log's note). The list is gone afterwards. Returns how many rows were found.
 */
export function endLeftOpen(s: RuntimeServices, write: (rowId: string, change: (record: CallRecord) => CallRecord) => void, leave: (conversationId: string, callId: string, device: CallJoin) => void): number {
  const kv = new KvRepo(s.db);
  const left = kv.get<string[]>(KV_NS, KV_KEY) ?? [];
  const pc = thisPc(s);
  let ended = 0;
  for (const rowId of Array.isArray(left) ? left : []) {
    const row = quiet(() => s.chats.message(rowId), undefined);
    const record = row ? callRecord(row) : undefined;
    if (!row || !record) continue;
    ended++;
    if (record.endedAt !== undefined) continue;
    if (record.pc === pc) write(rowId, (current) => ({ ...current, endedAt: current.lines.at(-1)?.at ?? current.startedAt }));
    else for (const device of (record.joined ?? []).filter((entry) => entry.pc === pc)) leave(row.conversationId, record.id, device);
  }
  kv.delete(KV_NS, KV_KEY);
  return ended;
}
