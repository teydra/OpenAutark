// What one pipe of a command brought (command.ts), kept in bounds and shown only masked.
// Owns: bounded per-pipe capture and fail-closed release after redaction. Never: exposes partial raw output.

// A pipe's output is kept whole up to WHOLE characters and masked as a whole. Beyond that (0.3.19, Noah's review 24.11.2026:
// a long build log lost its error at the end) only its first and its last EDGE characters are kept; each is masked as a
// whole, and then MARGIN characters are cut off at its inner edge – where the middle was left out, a stored value or a key
// shape may be cut in two and its part not recognised. MARGIN is longer than any stored value in any spelling the masker
// knows: a value has at most 4096 characters (secrets/groups.ts) of at most 3 UTF-8 bytes each, so its URL-encoded form –
// the longest – at most 36 864 characters, its hex form at most 24 576, its grouped form at most four times its length; a
// PEM key is a few KB. MARGIN must stay above 36 864. The outer ends are the output's own start and end; what remains of
// each side is SIDE characters, so one overflowing pipe fits MAX_RESULT with its note on the middle. Every visible cut
// keeps whole characters: a half of a surrogate pair is no valid UTF-8, and a strict provider could refuse the text.
/** Store only bounded output. Never give a redactor a raw prefix/tail as if it were the full value. */
const MAX_CAPTURE = 1024 * 1024; // both pipes together, kept whole (half each)
const WHOLE = MAX_CAPTURE / 2;
export const MAX_RESULT = 64 * 1024;
const SIDE = 30 * 1024;
export const MARGIN = 48 * 1024;
export const EDGE = SIDE + MARGIN;
export const WITHHELD = '[command output withheld]';
export const STOP_CUT = 512; // longer than an API key or token; a longer stored value cut at the very end could still show its start
type Redactor = (text: string) => string;
/** How many characters at a raw text's end may be the start of a stored value whose rest is still to come (secrets/unfinished.ts). */
type Starts = (raw: string) => number;
/** Where the end of a silent command's masked output begins that may be half a value (6.1.14). Silence alone does not prove a value
 *  whole: a program that writes to a pipe in blocks (4 KB in C, 8 KB in Python) stops in the middle of a word and keeps the rest to
 *  itself. So a private key without its last line stays out, and so does the last word, unless it ends as a question or a
 *  prompt does, holds no letter or digit, or is a mark. The word is looked for backwards by hand: \S+$ takes n² on a long run. */
function unsure(safe: string): number {
  const key = openKey(safe);
  if (key) return safe.length - key;
  let at = safe.length;
  while (at > 0 && !/\s/.test(safe[at - 1])) at--;
  const word = safe.slice(at);
  return /[?:)\]>›]$/.test(word) || !/[\p{L}\p{N}\ufffd]/u.test(word) || /secret:\/\/[\w-]+$/.test(word) ? safe.length : at;
}
/** How many characters at the end belong to a private key whose last line is still to come, 0 if none do. The masker knows such a key by
 *  its shape, stored or not, but only whole (token-patterns.ts). One of 16,384 bits has 13 KB, a PGP block with several keys more: what
 *  goes on longer is one while nothing but the lines of a key follow; a text that only names a first line is let go. */
const KEY_MOST = 16 * 1024;
const NO_KEY = /[^\w+/=\s]|\w[ \t]+\w/;
export function openKey(text: string): number {
  const key = text.lastIndexOf('-----BEGIN ');
  if (key < 0) return 0;
  const from = text.slice(key);
  // Its headers stand in its first 1,024 characters, and its last line may be half there.
  if (from.length > KEY_MOST && NO_KEY.test(from.slice(1024).replace(/\n[ \t]*-[A-Z -]*$/, ''))) return 0;
  return /^-----BEGIN [A-Z ]{0,60}(?:$|PRIVATE KEY(?: BLOCK)?(?:-{0,4}$|-----))/.test(from) && !/-----END [A-Z ]{0,60}PRIVATE KEY(?: BLOCK)?-----/.test(from) ? text.length - key : 0;
}
const high = (text: string, at: number) => { const c = text.charCodeAt(at); return c >= 0xd800 && c <= 0xdbff; };
const low = (text: string, at: number) => { const c = text.charCodeAt(at); return c >= 0xdc00 && c <= 0xdfff; };
/** The first n characters of text, one less where the cut would leave the high half of a surrogate pair. */
const first = (text: string, n: number) => text.slice(0, n > 0 && n < text.length && high(text, n - 1) ? n - 1 : n);
/** text from index k on, one later where the cut would leave the low half of a surrogate pair. */
const from = (text: string, k: number) => text.slice(k > 0 && k < text.length && low(text, k) ? k + 1 : k);

export class ShellOutput {
  private parts: string[] = [];
  private length = 0;
  private total = 0;
  private head: string | undefined; // set once the pipe outgrew WHOLE: its first EDGE characters
  private tail: string[] = []; // then: its newest chunks, at least the last EDGE and at most about twice that
  private tailLength = 0;
  append(text: string) {
    if (!text) return;
    this.total += text.length;
    if (this.head === undefined) {
      if (this.length + text.length <= WHOLE) { this.parts.push(text); this.length += text.length; return; }
      const whole = this.parts.join('') + text;
      this.head = whole.slice(0, EDGE);
      this.parts = [];
      this.length = 0;
      this.tail = [whole.slice(-EDGE)];
      this.tailLength = this.tail[0].length;
      return;
    }
    this.tail.push(text);
    this.tailLength += text.length;
    if (this.tailLength > 2 * EDGE) { this.tail = [this.tail.join('').slice(-EDGE)]; this.tailLength = EDGE; }
  }
  /** `open`: so many raw characters at the end stay out. */
  safe(completed: boolean, redact: Redactor, open = 0): string | null {
    if (!completed) return null;
    try {
      const all = this.end(), tail = redact(all.slice(0, all.length - open));
      if (this.head === undefined) return tail;
      const head = redact(this.head);
      const start = first(head, Math.min(SIDE, Math.max(0, head.length - MARGIN)));
      const end = from(tail, Math.max(MARGIN, tail.length - SIDE));
      return `${start}\n… [output too long: ${this.total} characters, the middle left out] …\n${end}`;
    } catch { return null; }
  }
  /** 16.12.2026: a command its time limit stopped – masked as a whole, then its last STOP_CUT characters dropped, where a value
   *  it was printing may stand cut in two and unrecognised (a call with an env secret keeps WITHHELD: command.ts).
   *  20.12.2026: 'running' – the same cut for a held command's output so far. `half`: so many raw characters at the end are known to
   *  be the start of a value; masked they may be longer, as a mark can be longer than what it replaces. */
  stopped(redact: Redactor, state: 'stopped' | 'running' = 'stopped', half = 0): string | null {
    const safe = this.safe(true, redact);
    const cut = Math.min(Math.max(STOP_CUT, half * 8, openKey(safe ?? '')), safe?.length ?? 0);
    const note = state === 'running' ? `… [still running: its last ${cut} characters not shown yet]` : `… [stopped here: its last ${cut} characters left out]`;
    return safe === null || !safe ? safe : `${first(safe, safe.length - cut)}\n${note}`;
  }
  /** What a command wrote that has fallen silent (6.1.14): nothing is just arriving any more, so its end shows too, where a question it
   *  asks stands – all but what may be half a value (unsure). `line`: only its last line, which the log does not have yet. */
  atRest(redact: Redactor, line = false): string | null {
    const safe = this.safe(true, redact);
    if (!safe) return safe;
    const end = unsure(safe);
    const shown = safe.slice(line ? safe.lastIndexOf('\n', end - 1) + 1 : 0, end);
    return end === safe.length ? shown : `${shown}\n… [its last ${safe.length - end} characters not shown: they may be part of a secret]`;
  }
  /** What `starts` says of this pipe's end. Only the number leaves: the raw text goes to the check and nowhere else. */
  half(starts: Starts): number {
    return starts(this.end());
  }
  private end(): string { return this.head === undefined ? this.parts.join('') : this.tail.join('').slice(-EDGE); }
  /** What a log that begins now does not get yet (logCut). It is worked out over all that came, not piece by piece as that came: beside
   *  a label or the first lines of a value that stand in an earlier piece, `before` would no longer know the rest of it. */
  waits(redact: Redactor, starts: Starts): string {
    const all = this.end();
    return all.slice(logCut(all, redact, starts));
  }
  /** What a command that has not ended by itself wrote, pipe by pipe: cut (stopped), and of a `silent` one with its end (atRest),
   *  unless one of its pipes ends in the start of a stored value: the rest of that value may stand in the other one. */
  static sofar(streams: ShellOutput[], redact: Redactor, starts: Starts, state: 'stopped' | 'running', silent: boolean): (string | null)[] {
    const half = Math.max(...streams.map((stream) => stream.half(starts)));
    return streams.map((stream) => (half > 0 || !silent ? stream.stopped(redact, state, half) : stream.atRest(redact)));
  }
  /** What a log that begins late opens with (2.1.189): all but its last `open` characters, which come with its next part, masked as
   *  a whole; of a pipe that outgrew WHOLE its start and its end. */
  before(open: number, redact: Redactor): string { return this.safe(true, redact, open) ?? '[output withheld]\n'; }
  /** The raw end of what `before` put into the log: what its next part is masked with (maskAfter). */
  lead(open: number, mask: (text: string) => string): string {
    const all = this.end();
    try { return logEnd('', mask(all.slice(0, all.length - open))); } catch { return ''; }
  }
  /** A masked text within max (MAX_RESULT; a batch's command its share: command-batch.ts): its start and its end (where a
   *  failure shows) around the cut. Only ever a masked text. */
  static cap(safe: string, max = MAX_RESULT): string {
    if (safe.length <= max) return safe;
    const half = Math.floor(max / 2);
    return `${first(safe, half)}\n… [output capped] …\n${from(safe, safe.length - half)}`;
  }
  view(completed: boolean, redact: Redactor): string {
    const safe = this.safe(completed, redact);
    return safe === null ? WITHHELD : ShellOutput.cap(safe);
  }
}

/** A log is masked part by part, but a label says what a later part holds: "PIN:" now, its number in the next one (6.1.31).
 *  So the end of a log, raw, is masked again with each part: its last whole line and what follows, as far as a label and the
 *  reach of its value go (secret-places.ts). No more, to keep a log of many short lines cheap. */
const CONTEXT = 256;
export function logEnd(before: string, added: string): string {
  const end = (added.length < CONTEXT ? before + added : added).slice(-CONTEXT);
  return end.slice(end.lastIndexOf('\n', end.lastIndexOf('\n') - 1) + 1);
}
/** `text` masked as what follows `before`, which the log has already: only what is new comes out. Where `text` changes how
 *  `before` reads, the log gets it again from there. */
export function maskAfter(before: string, text: string, redact: Redactor): string {
  const both = redact(before + text);
  if (both.startsWith(before)) return from(both, before.length); // nothing to mask in it: no need to ask twice
  const had = redact(before);
  let at = 0;
  while (at < had.length && had[at] === both[at]) at++;
  return from(both, at);
}

/** A log gets whole lines; an open one longer than this as it comes. No start of a value is this long either (MARGIN). */
const LOG_LINE = 64 * 1024;
const BEGIN = '-----BEGIN ';
/** How many characters at the end of a very long line may begin a private key (openKey knows it from its first word on), at least two:
 *  the first two of a value say nothing to `starts`. */
const begun = (text: string) => { for (let n = BEGIN.length - 1; n > 2; n--) if (text.endsWith(BEGIN.slice(0, n))) return n; return 2; };
/** How much of `all`, the output a background command's log does not have yet, may go there now (6.1.22). What is written stays,
 *  so no stored value may stand across the cut: none whose rest is still to come (a private key of many lines, one in a very long
 *  line), and no whole one whose own end reads like the start of another. So it cuts in front of what `starts` finds, and goes
 *  back from there, in growing steps, until the two parts say what the whole says. */
export function logCut(all: string, redact: Redactor, starts: Starts): number {
  const line = all.lastIndexOf('\n') + 1;
  const long = all.length - line > LOG_LINE;
  const end = long ? all.length : line;
  const came = all.slice(0, end);
  const half = end && Math.max(starts(came), openKey(came), long ? begun(came) : 0);
  if (!half || half > LOG_LINE) return end; // longer: a short number and then nothing but lines of dashes, say
  try {
    const whole = redact(came);
    for (let at = end - half, step = 1; at > 0; step *= 8) {
      if (end - at > LOG_LINE) return end; // one mark without end, "Bearer " and then no break: no cut in it is ever equal
      const cut = long ? at - Number(low(all, at)) : all.lastIndexOf('\n', at - 1) + 1;
      if (!cut || redact(all.slice(0, cut)) + redact(all.slice(cut, end)) === whole) return cut;
      at = cut - step;
    }
  } catch { /* nothing can be masked now: it waits, and the log says at the command's end that it was withheld */ }
  return 0;
}
