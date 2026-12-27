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

import type { FileStore, SecretService } from '../contracts.ts';
import type { ToolOutput } from './types.ts';
import type { Numbers } from '../numbers/types.ts';
import { maskKeyShapes } from '../secrets/redact.ts';
import { maskLinksInText } from '../../shared/secrets/secret-names.ts';
import { visionPart, type VisionServices } from '../media/vision-image.ts';
import { outputName } from '../files/tool-outputs.ts';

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
export function headOf(value: string, max = HEAD_CHARS): { head: string; nextLine: number } {
  const end = value.lastIndexOf('\n', max);
  if (end >= max / 2) {
    const head = value.slice(0, end);
    return { head, nextLine: head.split('\n').length + 1 };
  }
  const head = value.slice(0, max).replace(/[\ud800-\udbff]$/, ''); // never half an emoji
  return { head, nextLine: head.split('\n').length };
}

/** `, device: N` – the PC that holds a stored copy (identity-sync P4: PCs by number); '' when unknown. */
export function deviceOf(numbers?: Pick<Numbers, 'self'>): string {
  try { const device = numbers?.self()?.device; return device === undefined ? '' : `, device: ${device}`; } catch { return ''; }
}

/** A path printed in a tool answer can live on in a note or an agent's instructions after the turn is gone.
 *  Never promise a path unless the store will keep it. A store without output retirement needs no mark. */
export function outputPath(files: FileStore, id: string): string {
  const file = files.path(id);
  if (files.putOutput && !files.shareOutput) throw new Error('Cannot keep the stored answer.');
  files.shareOutput?.(id);
  return file;
}

/** A long output cut (here and context.restore, context/items.ts): two thirds of `max` from its head (what it is) and one
 *  third from its tail (where an error, an exit code or a summary stands; Research 16.12.2026: Claude Code keeps both), the
 *  tail from a whole line on; between them the note of how much was left out and, with a stored copy, the call that reads on. */
export function cutText(value: string, stored?: string, here = '', max = HEAD_CHARS): string {
  const { head, nextLine } = headOf(value, Math.round(max * 2 / 3));
  let tail = value.slice(-Math.round(max / 3)).replace(/^[\udc00-\udfff]/, '');
  const start = tail.indexOf('\n');
  if (start >= 0 && start < tail.length / 2) tail = tail.slice(start + 1);
  const shown = `output truncated: ${value.length} chars, ${value.length - head.length - tail.length} left out here between the first ${head.length} and the last ${tail.length}`;
  // A cut inside a huge line: files.read shows only the start of a line and restore cuts the middle again – read by offset.
  const inLine = value.length > head.length && value[head.length] !== '\n' ? `; the cut is inside line ${nextLine}, so use the shell to read the stored path from character offset ${head.length}` : '';
  const way = stored ? `all ${value.split('\n').length} lines are stored – files.read path: ${JSON.stringify(stored)}${here}, fromLine: ${nextLine}, or context.restore of this call${inLine}` : 'no stored copy of the rest';
  return `${head}\n… [${shown}; ${way}] …\n${tail}`;
}
/** Journal entries keep only short previews (big data lives in blobs). */
export const JOURNAL_CHARS = 2_000;

export async function finalizeOutput(output: ToolOutput, deps: { secrets: SecretService; files: FileStore; numbers?: Pick<Numbers, 'self'> } & Partial<VisionServices>, name: string, conversationId?: string): Promise<{ output: ToolOutput; blobIds: string[] }> {
  const blobIds: string[] = [];
  const texts: string[] = []; // every text part, redacted and uncut
  const file = outputName(name);
  // As an output, not as a file somebody made: it stays out of the media library and goes again (files/tool-outputs.ts).
  const store = (text: string) => (deps.files.putOutput ? deps.files.putOutput(new TextEncoder().encode(text), file) : deps.files.put(new TextEncoder().encode(text), file, 'text/plain', conversationId));
  const here = deviceOf(deps.numbers); // the copy lies on this PC
  const content: ToolOutput['content'] = [];
  for (const part of output.content ?? []) {
    // 16.12.2026: an image is bounded in pixels and bytes (media/vision-image.ts) – one too large would poison the engine's session
    if (part.type === 'image') { content.push(deps.paths && deps.log ? await visionPart(deps as VisionServices, part, conversationId) : part); continue; }
    if (part.type !== 'text') { content.push(part); continue; }
    let value = safeRedact(deps.secrets, part.text);
    texts.push(value);
    const whole = WHOLE.has(output);
    if (value.length > (whole ? WHOLE_CHARS + LABEL_CHARS : MAX_TEXT_CHARS)) {
      let stored: string | undefined;
      try {
        const ref = await store(value);
        blobIds.push(ref.id);
        try { stored = outputPath(deps.files, ref.id); } catch { stored = undefined; }
      } catch { /* not stored: the note says so */ }
      if (whole) value = headAndTail(value, (left) => `… [${left} chars left out here; ${stored ? `all of it is stored – files.read path: ${JSON.stringify(stored)}${here}` : 'no stored copy'}] …`);
      else value = cutText(value, stored, here);
    }
    content.push({ type: 'text', text: value });
  }
  // Research 47 F (16.12.2026): a restore reads the stored copies in place of the whole answer, so small text beside a cut
  // part was lost. A mixed answer is stored once more, complete and in order, and that one copy is the one to restore.
  if (blobIds.length && texts.length > blobIds.length) {
    try { blobIds.splice(0, blobIds.length, (await store(texts.join('\n'))).id); } catch { /* the parts' own copies stay */ }
  }
  const structured = output.structured === undefined ? undefined : redactDeep(deps.secrets, output.structured);
  return { output: { ...output, content, structured }, blobIds };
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
