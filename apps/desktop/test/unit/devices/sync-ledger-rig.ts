// The rig of the record tests (sync-ledger*.test.ts, agents/move.test.ts): the rig's devices (sync-net.ts) – whose sync
// carries the agents' records as units (kinds/record.ts) – with 'sync.ledger' (originals fetched, forgets), the agent Mara
// and helpers that write her record the way capture does (LedgerStore) with run journal rows behind it, and `look` – the
// record's change counter looked at now (the kind looks every second).
// Owns: this rig only. Never: asserts anything.

import { outputProof } from '../../../src/runtime/tools/outputs.ts';
import { LedgerStore } from '../../../src/runtime/context/ledger/store.ts';
import { receiveLedger } from '../../../src/runtime/devices/sync/ledger.ts';
import { lookAtRecord } from '../../../src/runtime/devices/sync/kinds/record.ts';
import type { LedgerKind, LedgerState } from '../../../src/shared/model/context-ledger.ts';
import { agent } from '../chat/harness.ts';
import { makePc, settle, unitCalls, type Net, type Pc } from './sync-net.ts';

export const MARA = 'ag_mara';
export const THREAD = 'main';

export type LedgerPc = Pc & { notes: Array<{ agentId: string; text: string }> };

/** A device with the record ops on its mesh; Mara runs on `home`. */
export function ledgerPc(net: Net, id: string, home: string): LedgerPc {
  const notes: Array<{ agentId: string; text: string }> = [];
  const pc = makePc(net, id, 0, { kinds: { note: (_s, agentId, text) => notes.push({ agentId, text }) } });
  pc.handlers.set('sync.ledger', (params, from) => receiveLedger(pc.h.services, params, from));
  pc.h.org.add(agent(MARA, 'Mara', { deviceId: home }));
  return Object.assign(pc, { notes });
}

/** Mara now runs on `home` as `pc` sees it. */
export function homeOf(pc: Pc, home: string): void {
  pc.h.org.add({ ...pc.h.org.get(MARA)!, deviceId: home });
}

/** The record's changes on `pcs` are looked at now and every call they cause has settled. */
export async function look(...pcs: Pc[]): Promise<void> {
  for (const pc of pcs) lookAtRecord(pc.h.db);
  for (let i = 0; i < 3; i++) await settle();
}

let at = Date.UTC(2026, 10, 21, 9, 0, 0);

/** A run with one tool call and its result (data of `size` characters). */
export function journal(pc: Pc, runId: string, resultId: string, size = 40, status = 'done'): void {
  if (!pc.h.db.get('SELECT 1 AS hit FROM runs WHERE id = ?', [runId])) {
    pc.h.db.run(`INSERT INTO runs (id, agent_id, trigger, status, started_at, device_id) VALUES (?, ?, 'message', ?, ?, NULL)`, [runId, MARA, status, at]);
  }
  const callId = `call_${resultId}`;
  pc.h.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, 1, 'tool_call', 'shell.exec', ?, ?)`, [`${resultId}_call`, runId, JSON.stringify({ callId, args: { cmd: 'ls' } }), at]);
  pc.h.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, 2, 'tool_result', 'shell.exec', ?, ?)`, [resultId, runId, JSON.stringify({ callId, output: 'x'.repeat(size), outputProof: outputProof(['x'.repeat(size)]) }), at]);
}

/** One row of Mara's record as capture writes it; `state` marks it after. */
export function row(pc: Pc, kind: LedgerKind, options: { ref?: string; runId?: string; state?: LedgerState; title?: string; thread?: string; at?: number; agentId?: string } = {}) {
  const store = new LedgerStore(pc.h.db);
  at += 1000;
  return pc.h.db.tx(() => {
    const added = store.insert({
      agent_id: options.agentId ?? MARA, conversation_id: options.thread ?? THREAD, kind, run_id: options.runId ?? null, created_at: options.at ?? at, tokens: 50,
      title: options.title ?? `${kind} at ${at}`, origin_engine: 'codex', origin_model: 'gpt', ref: options.ref ?? null, bytes: 0,
    });
    if (options.state && options.state !== 'keep') store.setMark(added, { state: options.state, condensed: options.state === 'condensed' ? 'short' : null, by: 'subconscious', reason: 'test', at });
    return store.row(added.agent_id, added.conversation_id, added.item_id)!;
  });
}

/** Mara's record on `pc`: [item id, order, kind, ref, state, pc] in order. */
export function record(pc: Pc, thread = THREAD, agentId = MARA) {
  return pc.h.db.all<{ item_id: string; order: number; kind: string; ref: string | null; state: string; pc: string | null; title: string }>(
    'SELECT item_id, "order", kind, ref, state, pc, title FROM context_items WHERE agent_id = ? AND conversation_id = ? ORDER BY "order"', [agentId, thread]);
}

export const items = (pc: Pc) => pc.h.db.all<{ id: string }>('SELECT id FROM run_items ORDER BY id').map((item) => item.id);

/** The calls that carried record units ('from>to'). */
export const recordCalls = (net: Net) => unitCalls(net, 'record');
