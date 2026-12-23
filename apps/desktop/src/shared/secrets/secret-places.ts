// Where a secret stands. Owner 22.11.2026, after a card number showed in clear text in agents' tool results three times
// (16./17./21.11.: a payment page and Windows UI Automation wrote it in groups of four, so the exact-value redactor
// missed it; CVC and expiry were too short for it to look at all): a value is a secret by where it stands, not only by
// its length. A long stored value matches in any grouping ("5412 7512 …", "DE89-3704-…"). A short one (a CVC, a PIN,
// an expiry) is replaced only in a secret place – as the value of a card, code or password label or flag, never a number
// merely near one (30.11.2026); ambiguous matches get a generic mask, not a catalog handle. In running text with no
// candidate label, "123" stays a number. A field with such a label shows no value at all,
// known to the vault or not.
// Used by the vault's redactor (runtime/secrets/redact.ts), the Windows UI tree (runtime/computer/tree.ts), the browser
// snapshot (runtime/browser/page-secrets.ts), the person's side tabs (main/side-driver/snapshot.ts, Einfach-Runde 2 point 11 – its
// own list had drifted) and the helper's screenshot mask (the label rule travels as its source). Secret names of
// addresses, headers, fields and the log: secret-names.ts.
// Owns: the secret-label rule, the field mask, grouping-blind matching and short values in secret places.
// Never: knows values by itself, logs them, or decides what the vault learns.

/**
 * Labels of fields and flags that hold a secret: card number, CVC/CVV, expiry, PIN, password, passphrase, one-time and
 * verification codes (English and German, field names like "input-creditCardNumber" or "cc-csc" too). Not "secret"
 * alone: every secret://<id> handle in a text would open a secret place (maskInPlaces).
 * Plain enough for .NET as well (the Windows helper gets `.source`, case-insensitive).
 */
export const SECRET_LABEL = /(?<![\p{L}\p{N}])(?:(?:credit[ _.-]?)?card[ _.-]?(?:number|num|no)|kartennummer|cc[ _.-]?(?:number|num|csc|exp)|cvc2?|cvv2?|csc|security[ _.-]?code|sicherheitscode|sicherheitsschlüssel|kartenprüf\p{L}*|prüf(?:nummer|ziffer|code)|exp(?:iry|iration)(?:[ _.-]?date)?|exp[ _.-]?date|ablauf\p{L}*|gültig[ _.-]?bis|valid[ _.-]?(?:thru|until|to)|mm ?\/ ?(?:yy|jj)|pin(?:[ _.-]?code)?|passwor[dt]|passwd|kennwort|passcode|passphrase|one[ _.-]?time[ _.-]?(?:code|password)|einmal(?:code|passwort)|otp|tan|2fa[ _.-]?code|verification[ _.-]?code|bestätigungscode)(?!\p{L})/iu;

/** True when a field's label, name or id names a secret (see SECRET_LABEL). */
export function isSecretLabel(text: string | undefined): boolean {
  return !!text && SECRET_LABEL.test(text);
}

/** What a secret field shows instead of its value: the last four digits of a card number, else only its length. */
export function fieldMask(value: string): string {
  const digits = value.replace(/[\s  .-]/g, '');
  return /^\d{12,19}$/.test(digits) ? `•••• ${digits.slice(-4)}` : `•••• (${[...value].length} characters)`;
}

/** Characters a page or a person puts between the groups of a value. */
const SEPARATOR = /[\s  .\-/]/;
const SEPARATORS = /[\s  .\-/]+/g;
/** More separators in a row than this end a value (a table's columns are not one number). */
const MAX_GAP = 3;

/** A value without its grouping: what grouping-blind matching compares. */
export function looseKey(value: string): string {
  return value.replace(SEPARATORS, '');
}

/**
 * `text` with every key of `keys` replaced by `mark(id)` wherever it shows with separators between its characters
 * (at most MAX_GAP in a row, never across a line). Keys are grouping-free (looseKey) and long (the caller decides).
 */
export function looseReplace(text: string, keys: ReadonlyMap<string, string>, mark: (id: string) => string): string {
  if (!text || !keys.size) return text;
  let skeleton = '';
  const at: number[] = []; // skeleton index → text index
  let gap = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '\n' || char === '\r') { skeleton += '\n'; at.push(i); gap = 0; continue; }
    if (SEPARATOR.test(char)) { gap++; continue; }
    if (gap > MAX_GAP) { skeleton += '\n'; at.push(i); }
    gap = 0;
    skeleton += char;
    at.push(i);
  }
  const spans: Array<[number, number, string]> = [];
  const taken = new Uint8Array(skeleton.length);
  for (const [key, id] of [...keys].sort((a, b) => b[0].length - a[0].length)) {
    for (let from = skeleton.indexOf(key); from >= 0; from = skeleton.indexOf(key, from + 1)) {
      const to = from + key.length;
      if (taken.subarray(from, to).some(Boolean)) continue;
      taken.fill(1, from, to);
      spans.push([at[from], at[to - 1] + 1, id]);
    }
  }
  if (!spans.length) return text;
  spans.sort((a, b) => a[0] - b[0]);
  let out = '';
  let last = 0;
  for (const [start, end, id] of spans) { out += text.slice(last, start) + mark(id); last = end; }
  return out + text.slice(last);
}

/** How far after a secret label a short value still belongs to it. */
const PLACE_CHARS = 120;
const LABELS = new RegExp(SECRET_LABEL.source, 'giu');
const escape = (char: string) => char.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
/** What a snapshot writes between a field's label and its value ("[ref=e4]", "[active]", "#input-cvc"): no value. */
const ATTRIBUTE = /\[[^\]\n]{0,40}\]|#[\w-]{1,60}/g;
/** A line or item number in front of a line ("  737→", "737:", "737.", "737)", "737\t", "737 |"): no value. */
const GUTTER = /^[ \t]*\d{1,7}(?:→|[.:)](?=\s)|\t| ?\|)/;
const TOKEN = /[\p{L}\p{N}]+/gu;
const DIGIT = /\p{N}/u;
const ALNUM = /[\p{L}\p{N}]/u;
const NEUTRAL = '‹secret›';
const SNAPSHOT_ATTRIBUTE = /\[(?:ref=[\w-]+|active|disabled|readonly|required)\]|#[\w-]{1,60}/gi;
const VALUE_PREFIX = /^[ \t"'*):=]*?(?:(?:code|is|ist|lautet)\b[ \t"'*):=]*){0,2}$/iu;
const SNAPSHOT_VALUE = /^[ \t]*[+\-]?[ \t]*(?:(?:text|value):[ \t]*)?["']?[ \t]*$/iu;
const PROSE_AFTER = /^[ \t]+\p{L}/u;

/** A short key as a whole token in any grouping ("12/29", "12 / 29", "1229"), matched exactly where it is asked to start. */
function shortPattern(key: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${[...key].map(escape).join('[\\s\\u00a0\\u202f./-]{0,3}')}(?![\\p{L}\\p{N}])`, 'uy');
}

/** `part` with the spans of `pattern` and of `cut` (absolute, `from` = part's offset) blanked: same length, no tokens. */
function blank(part: string, from: number, pattern: RegExp, cut: ReadonlyArray<readonly [number, number]>): string {
  let out = part.replace(pattern, (span) => ' '.repeat(span.length));
  for (const [start, end] of cut) {
    const a = Math.max(0, start - from);
    const b = Math.min(out.length, end - from);
    if (a < b) out = out.slice(0, a) + ' '.repeat(b - a) + out.slice(b);
  }
  return out;
}

/** Where the first token holding a digit starts in `part` (absolute), or -1. */
function firstValue(part: string, from: number): number {
  for (const token of part.matchAll(TOKEN)) if (DIGIT.test(token[0])) return from + (token.index ?? 0);
  return -1;
}

/**
 * The start of a secret label's value: the first token with a digit after it on its line – snapshot attributes and
 * other labels skipped ("CVC: 123", "Die PIN lautet 1234", `edit "PIN *" [ref=e4] = "1234"`) – or, when the label's
 * line ends after it with only ':' or '=' (`textbox "Sicherheitscode" [ref=f10]:`), the first one on the next line,
 * past a line number. An ambiguous association preserves masking coverage but does not name a catalog entry.
 */
function valueAt(text: string, end: number, labels: ReadonlyArray<readonly [number, number]>): { at: number; lineEnd: number; direct: boolean } | undefined {
  const limit = Math.min(text.length, end + PLACE_CHARS);
  const lineEnd = (from: number) => { const at = text.slice(from, limit + 1).indexOf('\n'); return at < 0 ? limit : from + at; };
  const close = lineEnd(end);
  const rest = blank(text.slice(end, close), end, ATTRIBUTE, labels);
  const same = firstValue(rest, end);
  if (same >= 0) return { at: same, lineEnd: close, direct: VALUE_PREFIX.test(text.slice(end, same).replace(SNAPSHOT_ATTRIBUTE, '')) };
  if (close >= limit || ALNUM.test(rest) || !/[:=]\s*$/.test(rest)) return undefined;
  const from = close + 1;
  const next = lineEnd(from);
  const line = text.slice(from, next);
  const gutter = GUTTER.exec(line)?.[0].length ?? 0;
  const at = firstValue(blank(line.slice(gutter), from + gutter, ATTRIBUTE, labels), from + gutter);
  if (at < 0) return undefined;
  const direct = VALUE_PREFIX.test(text.slice(end, close).replace(SNAPSHOT_ATTRIBUTE, '')) && SNAPSHOT_VALUE.test(text.slice(from + gutter, at));
  return { at, lineEnd: next, direct };
}

/**
 * `text` with every short key of `keys` masked where it may be the value of a secret label (valueAt).
 * Only a clear assignment gets `mark(id)`; a number in prose near a label gets the neutral marker.
 * Elsewhere it stays – 30.11.2026 (Rosa, a numbered code list): before, a key anywhere within PLACE_CHARS of a label was
 * replaced, so a line number equal to a card's CVC became that CVC's named handle and gave the value away.
 */
export function maskInPlaces(text: string, keys: ReadonlyMap<string, string>, mark: (id: string) => string): string {
  if (!text || !keys.size) return text;
  const labels = [...text.matchAll(LABELS)].map((match) => [match.index ?? 0, (match.index ?? 0) + match[0].length] as const);
  if (!labels.length) return text;
  const patterns = [...keys].sort((a, b) => b[0].length - a[0].length).map(([key, id]) => [shortPattern(key), id] as const);
  const spans = new Map<number, [number, string | undefined]>(); // value start → [end, id for a clear assignment]
  for (const [index, [, end]] of labels.entries()) {
    let near = index + 1; // only the labels within reach: a table can hold thousands
    while (near < labels.length && labels[near][0] < end + PLACE_CHARS) near += 1;
    const place = valueAt(text, end, labels.slice(index + 1, near));
    if (!place || spans.get(place.at)?.[1] !== undefined) continue;
    for (const [pattern, id] of patterns) {
      pattern.lastIndex = place.at;
      const found = pattern.exec(text);
      if (!found) continue;
      const stop = place.at + found[0].length;
      const direct = place.direct && !PROSE_AFTER.test(text.slice(stop, place.lineEnd));
      spans.set(place.at, [stop, direct ? id : undefined]);
      break;
    }
  }
  if (!spans.size) return text;
  let out = '';
  let last = 0;
  for (const [start, [end, id]] of [...spans].sort((a, b) => a[0] - b[0])) {
    if (start < last) continue;
    out += text.slice(last, start) + (id === undefined ? NEUTRAL : mark(id));
    last = end;
  }
  return out + text.slice(last);
}
