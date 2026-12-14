// Secret handles in more sinks (B-044 decision 11): besides a browser field (browser/secret-fill.ts) an agent may put
// `secret://<id>` into the env of a command (shell.exec – tools/builtin/command.ts), into a header
// value of web.fetch ("Bearer secret://<id>"), into a connector's call and its file (runtime/apps). The handle is
// replaced by the value at the last moment – at spawn or send – through the vault (SecretService.use), so the value
// never reaches the model.
// Rules (owner 29.10.2026, secrets as a catalog like skills, with its Nachtrag – a catalog
// with ZERO restrictions, card data included):
// * Every secret works in every sink and for every host: a password, a login's field, a card's
//   field, a key, a token, a note, a 2FA key (its current code); the summary says a command can read it.
// * The value is protected instead of refused: what comes back from a call that received values (a command's output,
//   a response, an error) is masked (`maskValues`) – each value and its base64, URL and hex forms, a card number also
//   in digit groups, every run of it covering at least half of the value (a value printed in parts; 17.11.2026: no
//   longer every 6-character piece, which broke addresses and pointed out parts of passwords), and every base64 word that decodes to text holding
//   it (an "Authorization: Basic …" line of user:password) become its handle; a value shorter than SHORT_CHARS (a PIN,
//   a 2FA code) that shows up at all withholds the whole text, so no line of a listing can point it out. The general
//   leak redactor (tools/outputs.ts) runs after it. A value of any length works in every sink; a short one (a CVC, a PIN,
//   a code) that shows up withholds the whole text (B-080, live 07.11.2026: a CVC refused in a command went over the
//   clipboard instead). The summary says honestly what is not covered: a command can write the value elsewhere or print it changed.
// * Typing on a screen (review regress #2 – the leak guard turns a known value into its handle, so typing needs the
//   handle too): computer.type, computer.act set_value and phone.type take secret://<id> in their text, on this PC
//   only (`judgeTyped`/`typedText`): the summary says a screenshot can
//   show it where the field does not hide it; what the step returns is masked like a command's output.
// * No tool prints a value: there is no "show the secret" path, only these sinks.
// Owns: finding handles, judging them for a sink, resolving them and the per-call mask. Never: logs, returns or stores
// a value.

import type { SecretInfo } from '../../shared/model/security.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { ActionDescription, ToolContext } from '../tools/types.ts';
import { onThisPc } from '../computer/seen.ts';
import { handleFor } from './redact.ts';

const HANDLE = /secret:\/\/([A-Za-z0-9_-]{1,128})/g;
/** Environment variable names a command may get (no '=' or NUL, at most 64 characters). */
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
export const MAX_ENV = 32;
/** Encoded forms shorter than this are not searched on their own; a value under SHORT_CHARS that shows withholds the whole text. */
export const MIN_MASK_CHARS = 4;
/** Pieces of a value this long or longer are matched wherever they show (a value printed in parts) – see runOf. */
const PIECE_CHARS = 6;
/**
 * 17.11.2026 (BEFUND-RUNTIME-JAN §6): a run of pieces is masked only when it covers at least half of the value (and at
 * least SHORT_CHARS characters). Before, every 6-character piece was masked wherever it stood: a password holding
 * "acmeco" turned hello@acmecolab.com into hello@secret://…lab.com – 114 broken addresses and domains in the journal,
 * and each one told the reader which part of the password it was. A value printed in two halves is still masked.
 */
const runOf = (value: string): number => Math.min(value.length, Math.max(SHORT_CHARS, Math.ceil(value.length / 2)));
/** A value shorter than this that shows up withholds the whole text (masking one line would point it out). */
const SHORT_CHARS = 8;
const WITHHELD = '[Output withheld: it contained the value of a stored secret this call used.]';

/** The ids of the handles in `values` (each once, in order). */
export function handlesIn(values: Iterable<string>): string[] {
  const ids: string[] = [];
  for (const value of values) for (const match of value.matchAll(HANDLE)) if (!ids.includes(match[1])) ids.push(match[1]);
  return ids;
}

const quoted = (value: string) => value.replace(/["\s]+/g, ' ').trim().slice(0, 60);
const nameOf = (info: SecretInfo) => (info.group ? `${info.field ?? 'field'} of ${info.group.label}` : info.label);

/** The secrets `ids` name, or why one cannot be used (only: it is not in the catalog). `host` is informational. */
export function judgeHandles(ctx: ToolContext, ids: readonly string[], _host?: string): { infos: SecretInfo[] } | { problem: string } {
  if (!ids.length) return { infos: [] };
  const all = ctx.services.secrets.list();
  const infos: SecretInfo[] = [];
  for (const id of ids) {
    const info = all.find((entry) => entry.id === id);
    if (!info) return { problem: `secret://${id} is not in the secrets catalog (secrets.list).` };
    infos.push(info);
  }
  return { infos };
}

/** The call's action with its secrets named in the summary (`command`: the summary says the command can read it). */
export function withHandles(action: ActionDescription, judged: ReturnType<typeof judgeHandles>, where: string, command = false): ActionDescription {
  if ('problem' in judged || !judged.infos.length) return action;
  const names = judged.infos.map((info) => `"${quoted(nameOf(info))}"`).join(', ');
  const one = judged.infos.length === 1;
  const reads = command ? ` – the command can read ${one ? 'it' : 'them'} and could write ${one ? 'it' : 'them'} elsewhere; only what it prints is masked` : '';
  return { ...action, summary: `${action.summary} (with the stored secret${one ? '' : 's'} ${names} ${where}${reads})` };
}

/** The forms of a value the mask looks for: raw, base64, base64url, URL-encoded and hex (each MIN_MASK_CHARS or longer). */
function forms(value: string): string[] {
  const bytes = Buffer.from(value, 'utf8');
  return [...new Set([value, bytes.toString('base64'), bytes.toString('base64url'), encodeURIComponent(value), bytes.toString('hex')])]
    .filter((form) => form.length >= MIN_MASK_CHARS);
}

/** True when `text` holds a run of `value` at least runOf(value) long (the whole of a short value). */
function holdsPiece(text: string, value: string): boolean {
  const run = runOf(value);
  for (let at = 0; at + run <= value.length; at++) if (text.includes(value.slice(at, at + run))) return true;
  return false;
}

/** `text` with every run made of pieces (PIECE_CHARS long) of `value` and at least runOf(value) long replaced by `handle`. */
function maskPieces(text: string, value: string, handle: string): string {
  const pieces = new Set<string>();
  for (let at = 0; at + PIECE_CHARS <= value.length; at++) pieces.add(value.slice(at, at + PIECE_CHARS));
  const covered = new Uint8Array(text.length);
  let any = false;
  for (let at = 0; at + PIECE_CHARS <= text.length; at++) {
    if (pieces.has(text.slice(at, at + PIECE_CHARS))) { covered.fill(1, at, at + PIECE_CHARS); any = true; }
  }
  if (!any) return text;
  const run = runOf(value);
  let out = '';
  for (let at = 0; at < text.length;) {
    if (!covered[at]) { out += text[at++]; continue; }
    const from = at;
    while (at < text.length && covered[at]) at++;
    out += at - from >= run ? handle : text.slice(from, at); // a short piece inside a word stays (see runOf)
  }
  return out;
}

/** BEFUND §6: a card number (12–19 digits) also as printed or typed in groups – "4242 4242 …", "4242-4242-…". */
function maskDigits(text: string, value: string, handle: string): string {
  if (!/^\d{12,19}$/.test(value)) return text;
  const grouped = new RegExp(`(?<!\\d)${[...value].join('[ \\u00a0\\u202f.-]?')}(?!\\d)`, 'g');
  return text.replace(grouped, handle);
}

/** Base64 words (8+ characters) whose decoded text holds a value or a piece of it, e.g. Basic auth of "user:password". */
function maskDecoded(text: string, values: ReadonlyMap<string, string>): string {
  return text.replace(/[A-Za-z0-9+/_-]{8,}={0,2}/g, (word) => {
    let decoded: string;
    try { decoded = Buffer.from(word.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch { return word; }
    for (const [id, value] of values) if (holdsPiece(decoded, value)) return handleFor(id);
    return word;
  });
}

/** Masks every given value in `text` (see the header): withheld when a short one shows, else whole forms, base64 words, pieces. */
export function maskValues(text: string, given: ReadonlyMap<string, string>, withheld?: () => void): string {
  const values = new Map([...given].filter(([, value]) => value)); // an empty value is in every text and shows nothing
  if (!text || !values.size) return text;
  for (const value of values.values()) if (value.length < SHORT_CHARS && text.includes(value)) { withheld?.(); return WITHHELD; }
  const pairs: Array<[string, string]> = [];
  for (const [id, value] of values) for (const form of forms(value)) pairs.push([form, handleFor(id)]);
  pairs.sort((a, b) => b[0].length - a[0].length);
  let out = text;
  for (const [form, handle] of pairs) if (out.includes(form)) out = out.split(form).join(handle);
  for (const [id, value] of values) out = maskDigits(out, value.replace(/[   .-]/g, ''), handleFor(id));
  out = maskDecoded(out, values);
  for (const [id, value] of values) if (value.length >= SHORT_CHARS) out = maskPieces(out, value, handleFor(id));
  return out;
}

export interface Resolved {
  /** The values with every handle replaced (for the spawn or the request only). */
  values: Record<string, string>;
  /** `text` with every value this call received replaced by its handle (see the header). */
  mask(text: string, withheld?: () => void): string;
}

/** `values` with every handle replaced by its value of any length, decrypted now by the vault (`host`: where it goes, for the log). */
export async function resolveMasked(ctx: ToolContext, values: Record<string, string>, host?: string): Promise<Resolved> {
  const ids = handlesIn(Object.values(values));
  const judged = judgeHandles(ctx, ids, host);
  if ('problem' in judged) throw new WorkforceError('forbidden', judged.problem);
  const plain = new Map<string, string>();
  for (const id of ids) plain.set(id, await ctx.services.secrets.use(id, ctx.agent.id, host));
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) out[key] = value.replace(HANDLE, (_match, id: string) => plain.get(id) ?? '');
  return { values: out, mask: (text, withheld) => maskValues(text, plain, withheld) };
}

/** A typing step's action with the secrets its text names (see the header); throws when one cannot be used here. */
export function judgeTyped(ctx: ToolContext, action: ActionDescription, text: string | undefined): ActionDescription {
  const ids = text ? handlesIn([text]) : [];
  if (!ids.length) return action;
  if (!onThisPc(ctx)) throw new WorkforceError('bad_request', 'A stored secret is typed only on this PC (a linked PC has no vault).');
  const judged = judgeHandles(ctx, ids);
  if ('problem' in judged) throw new WorkforceError('forbidden', judged.problem);
  return withHandles(action, judged, 'typed on screen – a screenshot can show it where the field does not hide it');
}

/** A typing step's text with its handles resolved now and the step's mask. */
export async function typedText(ctx: ToolContext, text: string): Promise<{ text: string; mask(text: string): string }> {
  if (!handlesIn([text]).length) return { text, mask: (out) => out };
  const resolved = await resolveMasked(ctx, { text });
  return { text: resolved.values.text, mask: resolved.mask };
}
