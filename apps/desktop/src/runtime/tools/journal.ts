// The tool call journal for tools/registry.ts: the run items of a call and of its result, written
// best effort, and the idempotency lookups a resent call is answered from.
// Owns: those writes and reads, the arguments as the journal shows them (the tool's hidden keys replaced, hiddenArgs) and
// the compact result (text parts – the row keeps at most 4000 characters, a longer text is kept whole in a blob by
// runs/journal.ts, B-048 E1 –, a redacted 600-character preview).
// Never: fails a call because the journal could not be written, or stores a hidden argument's value.

import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { toErrorData } from '../../shared/errors.ts';
import type { ToolDef, ToolOutput } from './types.ts';
import { outputText, preview, safeRedact } from './outputs.ts';
import type { StepKind } from '../../shared/text/step-label.ts';
import { waitPieces } from '../../shared/text/wait-words.ts';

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

/** ctx.waiting for a journaled call (2.1.189): its row's step is the wait's line, its secrets masked as every step's, then its own again. */
export function waitingStep(services: RuntimeServices, id: string): (line: string | undefined) => void {
  return (line) => {
    const [verb, active, target] = line === undefined ? [] : waitPieces(safeRedact(services.secrets, line));
    safeUpdate(services, id, { data: { step: line === undefined ? undefined : { kind: 'wait', verb, active, target } } });
  };
}

/** ctx.doing for a journaled call: its row's step is what the tool does at this moment, in its own words and masked like every step, then its own again. */
export function doingStep(services: RuntimeServices, id: string, kind: StepKind): (line: string | undefined) => void {
  return (line) => {
    safeUpdate(services, id, { data: { step: line === undefined ? undefined : { kind, verb: '', active: '', target: safeRedact(services.secrets, line) } } });
  };
}

/** The arguments the journal never shows: the tool's own hideArgs and its vaultArgs (a value on its way into the vault is a secret); undefined: none. */
export function hiddenArgs(tool: Pick<ToolDef, 'hideArgs' | 'vaultArgs'>): readonly string[] | undefined {
  const hidden = [...new Set([...tool.hideArgs ?? [], ...tool.vaultArgs ?? []])];
  return hidden.length ? hidden : undefined;
}

/** The call's arguments as the journal shows them: `hidden` keys (hiddenArgs; '*': every key) read '[hidden]'. */
export function journalArgs(input: Record<string, unknown>, hidden: readonly string[] | undefined): Record<string, unknown> {
  return hidden ? Object.fromEntries(Object.entries(input).map(([key, value]) => [key, hidden.includes(key) || hidden.includes('*') ? '[hidden]' : value])) : input;
}

interface JournalEntry {
  id: string;
  run_id: string;
  seq: number;
  idem_key: string;
  kind: string;
  name: string | null;
}

/** Either write can have failed independently. Checking both keys must never open the item. */
export function journaled(db: Db, idemKey: string): JournalEntry[] {
  return db.all<JournalEntry>('SELECT id, run_id, seq, idem_key, kind, name FROM run_items WHERE idem_key IN (?, ?)', [idemKey, `${idemKey}:result`]);
}

type Replay = 'empty' | 'cut-off' | ToolOutput | undefined;

/** Only 'empty' permits execution. An unavailable lookup or unreadable result is withheld. */
export function cachedResult(services: RuntimeServices, runId: string, idemKey: string, allowed: (name: string) => boolean): Replay {
  try {
    return readPair(services.db, runId, idemKey, allowed);
  } catch {
    return undefined;
  }
}

function readPair(db: Db, runId: string, idemKey: string, allowed: (name: string) => boolean): Replay {
  const entries = journaled(db, idemKey);
  if (!Array.isArray(entries)) return undefined;
  if (entries.length === 0) return 'empty';
  const call = entries.find(row => row.idem_key === idemKey);
  if (!call?.id || !call.name || call.run_id !== runId || call.kind !== 'tool_call' || !Number.isSafeInteger(call.seq) || call.seq < 1) return undefined;
  if (entries.length === 1) return 'cut-off';
  const result = entries.find(row => row.idem_key === `${idemKey}:result`);
  if (entries.length !== 2 || !result?.id || result.id === call.id || result.run_id !== runId || result.kind !== 'tool_result' || result.name !== call.name
    || !Number.isSafeInteger(result.seq) || result.seq <= call.seq || !allowed(call.name)) return undefined;

  // Open only the result, after policy, and require both exact rows again at the read.
  const row = db.get<{ data: string }>(
    `SELECT r.data FROM run_items r JOIN run_items c ON c.run_id = r.run_id AND c.name = r.name AND c.seq < r.seq
     WHERE c.id = ? AND c.seq = ? AND c.kind = 'tool_call' AND c.idem_key = ?
       AND r.id = ? AND r.seq = ? AND r.kind = 'tool_result' AND r.idem_key = ? AND r.run_id = ? AND r.name = ?`,
    [call.id, call.seq, idemKey, result.id, result.seq, result.idem_key, runId, call.name]);
  return row ? replayOutput(row.data, runId, idemKey) : undefined;
}

/** Validate the compact text and effect receipt written by journalResult before passing them to a caller. */
function replayOutput(data: string, runId: string, idemKey: string): ToolOutput | undefined {
  const { output, callId, ok } = JSON.parse(data) as { output?: ToolOutput; callId?: string; ok?: boolean };
  if (callId !== undefined && (typeof callId !== 'string' || `${runId}:${callId}` !== idemKey)) return undefined;
  if (!output || !Array.isArray(output.content) || output.content.some(part => part?.type !== 'text' || typeof part.text !== 'string')) return undefined;
  if (output.isError !== undefined && typeof output.isError !== 'boolean') return undefined;
  if (ok !== undefined && ok !== !output.isError) return undefined;
  const { effect } = output;
  if (effect !== undefined) {
    if (!effect || !['confirmed', 'unknown', 'failed'].includes(effect.status)) return undefined;
    if (effect.externalId !== undefined && typeof effect.externalId !== 'string') return undefined;
  }
  return output;
}

/** Journals a call's result under '<idemKey>:result'. B-048 E1: a text
 *  over 4000 characters goes to the journal whole, as one part – the row keeps 4000 of it, the journal keeps all of it in a
 *  blob for the context ledger (runs/journal.ts). */
export function journalResult(services: RuntimeServices, runId: string, name: string, callId: string, idemKey: string, output: ToolOutput, blobIds: string[]): void {
  const textValue = outputText(output);
  const texts = output.content.filter((part) => part.type === 'text');
  // One text part when the text is long or the parts too many for the run journal's array cap (runs/journal.ts); an
  // image-only result keeps no output at all, so a replay is withheld (registry.ts) instead of an empty success.
  const compactOutput: ToolOutput | undefined = output.content.length && !texts.length ? undefined : {
    content: textValue.length > 4000 || texts.length > 100 ? [{ type: 'text', text: textValue }] : texts,
    isError: output.isError, effect: output.effect,
  };
  safeItem(services, runId, {
    kind: 'tool_result', name,
    data: { callId, ok: !output.isError, preview: preview(services.secrets, textValue, 600), blobIds, output: compactOutput },
    effectStatus: 'none', idemKey: `${idemKey}:result`,
  });
}
