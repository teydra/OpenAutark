// The tool call journal for tools/registry.ts: the run items of a call and of its result, written
// best effort, and the idempotency lookups a resent call is answered from.
// Owns: those writes and reads, the arguments as the journal shows them (the tool's hidden keys replaced, hiddenArgs) and
// the compact result (text parts – the row keeps at most 4000 characters, a longer text is kept whole in a blob by
// runs/journal.ts, B-048 E1 –, a redacted 600-character preview).
// Never: fails a call because the journal could not be written, or stores a hidden argument's value.

import type { RuntimeServices } from '../contracts.ts';
import { toErrorData } from '../../shared/errors.ts';
import type { ToolDef, ToolOutput } from './types.ts';
import { outputText, preview, uncutProof, type OutputProof } from './outputs.ts';

type RunItem = Parameters<RuntimeServices['runs']['item']>[1];
type RunItemPatch = Parameters<RuntimeServices['runs']['updateItem']>[1];

/** Journals a run item; its id, or undefined when the journal could not take it (logged). */
export function safeItem(services: RuntimeServices, runId: string, item: RunItem): string | undefined {
  try { return services.runs.item(runId, item).id; } catch (error) {
    services.log.warn('run item not journaled', { runId, name: item.name, error: toErrorData(error).message });
    return undefined;
  }
}

export function safeUpdate(services: RuntimeServices, id: string, patch: RunItemPatch): void {
  try { services.runs.updateItem(id, patch); } catch { /* journal is best effort; the effect state is logged */ }
}

/** The arguments the journal never shows: the tool's own hideArgs and its vaultArgs (a value on its way into the vault is a secret); undefined: none. */
export function hiddenArgs(tool: Pick<ToolDef, 'hideArgs' | 'vaultArgs'>): readonly string[] | undefined {
  const hidden = [...new Set([...tool.hideArgs ?? [], ...tool.vaultArgs ?? []])];
  return hidden.length ? hidden : undefined;
}

/** The call's arguments as the journal shows them: `hidden` keys (hiddenArgs) read '[hidden]'. */
export function journalArgs(input: Record<string, unknown>, hidden: readonly string[] | undefined): Record<string, unknown> {
  return hidden ? Object.fromEntries(Object.entries(input).map(([key, value]) => [key, hidden.includes(key) ? '[hidden]' : value])) : input;
}

interface JournalEntry {
  id: string;
  run_id: string;
  idem_key: string;
  seq: number;
  kind: string;
  name: string | null;
}

/** Either write can have failed independently. Checking both keys must never open the item. */
export function journaled(services: RuntimeServices, idemKey: string): JournalEntry[] {
  return services.db.all<JournalEntry>('SELECT id, run_id, idem_key, kind, name, seq FROM run_items WHERE idem_key IN (?, ?)', [idemKey, `${idemKey}:result`]);
}

// A resend needs both keyed rows. Check the producer and current policy before
// any JSON, then bind the read to the exact same pair, including its order.
export function cachedResult(services: RuntimeServices, key: string, runId: string, replay: (producer: string) => boolean,
  guest = false, known?: JournalEntry[]): ToolOutput | 'fresh' | undefined {
  try {
    const entries = known ?? journaled(services, key);
    const row = entries.find(item => item.idem_key === `${key}:result`);
    if (!row) return undefined;
    const call = entries.find(item => item.idem_key === key);
    if (!call || call.kind !== 'tool_call' || call.run_id !== runId || row.kind !== 'tool_result' || row.run_id !== runId
      || call.seq >= row.seq || !row.name || row.name.trim() !== row.name || row.name !== call.name || !replay(row.name)) return 'fresh';
    const result = services.db.get<{ data: string }>(
      `SELECT res.data FROM run_items res JOIN run_items c ON c.id = ? AND c.run_id = res.run_id
        AND c.kind = 'tool_call' AND c.name = res.name AND c.idem_key = ? AND c.seq < res.seq
       WHERE res.id = ? AND res.run_id = ? AND res.kind = 'tool_result' AND res.name = ? AND res.idem_key = ?
       ${guest ? `AND NOT EXISTS (SELECT 1 FROM json_tree(res.data) WHERE typeof(key) = 'text' GROUP BY parent, key HAVING count(*) > 1)` : ''}`,
      [call.id, key, row.id, runId, row.name, row.idem_key]);
    if (!result) return guest ? 'fresh' : undefined;
    const data = JSON.parse(result.data) as { output?: ToolOutput; outputProof?: OutputProof; truncated?: boolean;
      outputChars?: number; outputBlob?: string; blobIds?: string[] };
    // A guest resend is journaled as new output by the caller. The wire
    // has no provenance field. Never promote a cached preview and never
    // run the effect again. Local idempotent replay stays presentation-only.
    if (guest) {
      const expected = data.output && uncutProof(data.output);
      const proof = data.outputProof;
      if (!expected || expected.via !== 'text' || data.truncated !== undefined || data.outputBlob !== undefined
        || data.outputChars !== undefined || !Array.isArray(data.blobIds) || data.blobIds.length
        || proof?.version !== 1 || Object.keys(proof).length !== 5 || proof.via !== 'text' || proof.refs !== undefined
        || proof.count !== expected.count || proof.chars !== expected.chars
        || JSON.stringify(proof.bytes) !== JSON.stringify(expected.bytes)) return 'fresh';
    }
    return data.output;
  } catch {
    return guest ? 'fresh' : undefined;
  }
}

/** Journals a call's result under '<idemKey>:result'. B-048 E1: a text
 *  over 4000 characters goes to the journal whole, as one part – the row keeps 4000 of it, the journal keeps all of it in a
 *  blob for the context ledger (runs/journal.ts). */
export function journalResult(services: RuntimeServices, runId: string, name: string, callId: string, idemKey: string, output: ToolOutput, blobIds: string[], outputProof: OutputProof): void {
  const textValue = outputText(output);
  const compactOutput: ToolOutput = textValue.length > 4000
    ? { content: [{ type: 'text', text: textValue }], isError: output.isError, effect: output.effect }
    : { content: output.content.filter((part) => part.type === 'text'), isError: output.isError, effect: output.effect };
  safeItem(services, runId, {
    kind: 'tool_result', name,
    data: { callId, ok: !output.isError, ...(output.fileObservation ? { fileObservation: output.fileObservation } : {}), preview: preview(services.secrets, textValue, 600), outputProof, blobIds, output: compactOutput },
    effectStatus: 'none', idemKey: `${idemKey}:result`,
  });
}
