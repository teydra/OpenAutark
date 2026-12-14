// Post-processing of tool outputs before they reach a model or the run journal.
// Owns: secret redaction in every text part, truncation of big text into blob references (an output a tool marked whole
// – KI-Runde 17.11.2026: chat.read of one line – up to WHOLE_CHARS, past it its head and tail around the stored file's
// path), the one bound of "whole" (WHOLE_CHARS, also a person's line in the turn, context/render.ts) and the compact
// journal form of args/outputs.
// Never: drops error flags or effect receipts, or stores secret values anywhere.
// B-089 (11.11.2026, code audit): a cut output pointed to "file <id>", which no tool opens. The head now ends at a whole
// line and the note names the stored text's path with the files.read call that goes on after it (device "this": the
// output is stored on the PC whose registry finalised it, also for a call another PC ran); without a stored copy the
// note says how much was cut and names no way.

import { createHash } from 'node:crypto';
import type { FileStore, SecretService } from '../contracts.ts';
import type { ToolOutput } from './types.ts';
import type { Numbers } from '../numbers/types.ts';
import { maskKeyShapes } from '../secrets/redact.ts';
import { maskLinksInText } from '../../shared/secrets/secret-names.ts';

/** Text parts larger than this go to the blob store; the model gets head + reference. */
export const MAX_TEXT_CHARS = 24_000;

/** Outputs a tool hands on whole, past MAX_TEXT_CHARS (chat.read of one line: a person's long line is read in one piece). */
const WHOLE = new WeakSet<ToolOutput>();

/** The one bound of "whole" (a person's line in the turn, chat.read of one line): past it the head and the tail. */
export const WHOLE_CHARS = 100_000;

/** Room beside a whole body for its line's label (chat.read: chat, author, time, #seq), so a body that arrives whole in
 *  the turn also comes whole from chat.read. */
const LABEL_CHARS = 1_000;

/** `value`'s head and tail, WHOLE_CHARS together, with `between(left out)` as the line between them. */
export function headAndTail(value: string, between: (left: number) => string): string {
  const half = WHOLE_CHARS / 2;
  return `${value.slice(0, half)}\n${between(value.length - 2 * half)}\n${value.slice(-half)}`;
}

/** Marks `output` to reach the model whole (redacted as every output). */
export function whole(output: ToolOutput): ToolOutput {
  WHOLE.add(output);
  return output;
}
const HEAD_CHARS = 6_000;

/**
 * The head of a long text and the line to read on from: whole lines up to HEAD_CHARS when the last line end lies in its second
 * half; a text of longer lines is cut at HEAD_CHARS (a short first line followed by one huge line would else show almost nothing),
 * and the line that holds the cut is the one to read on from.
 */
function headOf(value: string): { head: string; nextLine: number } {
  const end = value.lastIndexOf('\n', HEAD_CHARS);
  if (end >= HEAD_CHARS / 2) {
    const head = value.slice(0, end);
    return { head, nextLine: head.split('\n').length + 1 };
  }
  const head = value.slice(0, HEAD_CHARS);
  return { head, nextLine: head.split('\n').length };
}

/** The note under a cut output: how much was shown and, with a stored copy, the call that reads on. */
function cutNote(value: string, head: string, nextLine: number, stored?: string, here = ''): string {
  const shown = `output truncated: ${value.length} chars, the first ${head.length} shown`;
  if (!stored) return `\n… [${shown}; no stored copy of the rest]`;
  const lines = value.split('\n').length;
  return `\n… [${shown}; all ${lines} lines are stored – files.read path: ${JSON.stringify(stored)}${here}, fromLine: ${nextLine}]`;
}
/** Journal entries keep only short previews (big data lives in blobs). */
export const JOURNAL_CHARS = 2_000;

// The redacted text at the producer, before any presentation cut. Never infer
// completeness from the surviving ids, the preview or a truncation marker.
export interface OutputProof {
  version: 1;
  via: 'text' | 'parts' | 'lost';
  count: number;
  bytes: number[];
  chars: number;
  refs?: string;
}

export function partSeal(ids: string[]) {
  return createHash('sha256').update(JSON.stringify(ids)).digest('hex');
}

export function outputProof(parts: string[], stored?: string[], lost = false): OutputProof {
  const count = parts.length;
  const bytes = parts.map(text => Buffer.byteLength(text));
  const chars = parts.reduce((n, text) => n + text.length, Math.max(0, count - 1));
  const via = lost || !count || (stored && stored.length !== count) ? 'lost' : stored ? 'parts' : 'text';
  return { version: 1, via, count, bytes, chars, ...(via === 'parts' ? { refs: partSeal(stored!) } : {}) };
}

/** For uncut producers only (guest redaction and local refusals). */
export function uncutProof(output: ToolOutput): OutputProof {
  return outputProof(output.content.flatMap(p => p.type === 'text' ? [p.text] : []), undefined, output.producerLoss === true || output.content.some(p => p.type !== 'text'));
}

export async function finalizeOutput(output: ToolOutput, deps: { secrets: SecretService; files: FileStore; numbers?: Pick<Numbers, 'self'> }, name: string, waited?: string): Promise<{ output: ToolOutput; blobIds: string[]; proof: OutputProof }> {
  const originals: string[] = waited ? [waited] : [];
  let shortened = false;
  const blobIds: string[] = [];
  const device = (() => { try { return deps.numbers?.self()?.device; } catch { return undefined; } })();
  const here = device === undefined ? '' : `, device: ${device}`; // the copy lies on this PC (identity-sync P4: PCs by number)
  const content: ToolOutput['content'] = [];
  for (const part of output.content ?? []) {
    if (part.type !== 'text') { content.push(part); continue; }
    let value = safeRedact(deps.secrets, part.text);
    originals.push(value);
    const whole = WHOLE.has(output);
    if (value.length > (whole ? WHOLE_CHARS + LABEL_CHARS : MAX_TEXT_CHARS)) {
      shortened = true;
      let stored: string | undefined;
      try {
        const ref = await deps.files.put(new TextEncoder().encode(value), `${name.replace(/[^a-z0-9_.-]/gi, '_')}-output.txt`, 'text/plain');
        blobIds.push(ref.id);
        try { stored = deps.files.path(ref.id); } catch { stored = undefined; }
      } catch { /* not stored: the note says so */ }
      if (whole) value = headAndTail(value, (left) => `… [${left} chars left out here; ${stored ? `all of it is stored – files.read path: ${JSON.stringify(stored)}${here}` : 'no stored copy'}] …`);
      else {
        const { head, nextLine } = headOf(value);
        value = `${head}${cutNote(value, head, nextLine, stored, here)}`;
      }
    }
    content.push({ type: 'text', text: value });
  }
  const structured = output.structured === undefined ? undefined : redactDeep(deps.secrets, output.structured);
  // A mixed result not wholly represented by the stored parts is preview-only.
  const proof = outputProof(originals, shortened ? blobIds : undefined, output.producerLoss === true || content.some(p => p.type !== 'text'));
  return { output: { ...output, content, structured }, blobIds, proof };
}

/** `output` with every text part and its structured data redacted and nothing cut – a guest call's (tools/guest.ts): the
 *  caller cuts a long output and keeps it on its own PC, so the note names the PC that has the file. */
export function redactOutput(output: ToolOutput, secrets: SecretService): ToolOutput {
  const content = (output.content ?? []).map((part) => (part.type === 'text' ? { ...part, text: safeRedact(secrets, part.text) } : part));
  return { ...output, content, ...(output.structured === undefined ? {} : { structured: redactDeep(secrets, output.structured) }) };
}

/**
 * The vault's known values first, then what shows itself as a key by its shape (secrets/redact.ts maskKeyShapes), then the
 * credentials of a web address in the text (secret query or fragment values, a password in the address, a sign-in link's token –
 * shared/secrets/secret-names.ts maskLinksInText; presentation only: an ordinary address stays byte for byte, a call's own
 * arguments are never passed through here).
 */
export function safeRedact(secrets: SecretService, value: string): string {
  let out = value;
  try { out = secrets.redact(out); } catch { /* the shape rules below still run */ }
  try { out = maskKeyShapes(out); } catch { /* the link rule below still runs */ }
  try { return maskLinksInText(out); } catch { return out; }
}

/** A sign-in link's credential hidden in a journal copy of the agent's own words (the chat line itself is masked where it is posted); never throws. */
export const hideLinks = (text: string): string => { try { return maskLinksInText(text); } catch { return text; } };

function redactDeep(secrets: SecretService, value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return safeRedact(secrets, value);
  if (depth > 6 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => redactDeep(secrets, item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) out[key] = redactDeep(secrets, item, depth + 1);
  return out;
}

/** Short JSON preview for the journal (redacted, truncated). */
export function preview(secrets: SecretService, value: unknown, max = JOURNAL_CHARS): string {
  let textValue: string;
  try { textValue = typeof value === 'string' ? value : JSON.stringify(value) ?? ''; } catch { textValue = String(value); }
  textValue = safeRedact(secrets, textValue);
  return textValue.length > max ? `${textValue.slice(0, max)}…` : textValue;
}

/** Concatenated text of an output (for summaries and journal previews). */
export function outputText(output: ToolOutput): string {
  return (output.content ?? []).map((part) => (part.type === 'text' ? part.text : `[${part.mime}]`)).join('\n');
}
