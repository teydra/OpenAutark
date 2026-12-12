// 3.1.161 (PHONE-ANSWER-DESIGN.md "One owner note – only allowed exit", Konrad 07:45): the one thing a phone caller can
// leave – a short written note, posted after hang-up, only when the caller spoke after the disclosure, the voice read
// name and message back and the caller's next words confirmed it. The voice hands the note over as a delegation in a
// fixed form (NOTE_FORM); this file reads it, the runtime checks the confirmation itself (the caller's last line is a
// yes, never the model's claim), keeps one candidate in memory and hands exactly one frozen record to the publisher at
// the end – no draft, transcript or retry. Caller fields are cleaned to plain text (no control or format characters,
// no markup, no @) so they can't mention, format or command anything where they land.
// Owns: that slot, the form, the cleaning. Never: where the note goes (the publisher is injected), the caller number's
// truth (metadata only).

export const NAME_MAX = 60;
export const MESSAGE_MAX = 300;

/** How the voice hands a confirmed note over (its instructions name this form). */
export const NOTE_FORM = 'NOTE | name: <the name they gave, or "not given"> | urgent: <yes|no> | message: <their message>';

export interface CallerNote {
  name: string | null;
  message: string;
  urgent: boolean;
  /** The caller's own words from the "but" of a "yes, but …" on (kept as they said them): the note was confirmed with a correction. */
  correction?: string;
  callerNumber: string | null;
  callKey: string;
  at: number;
}

/** Plain text of caller words: no control/format characters, no markup or mention signs, collapsed, capped. */
export function plainCallerText(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  const flat = value.normalize('NFKC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/[@<>`*_#[\]{}|~\\]/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(flat).slice(0, limit).join('').trim();
}

/** The note in a delegation, or undefined when it is not one. */
export function parseNote(request: string): { name: string | null; message: string; urgent: boolean } | undefined {
  const text = request.trim();
  if (!/^NOTE\b/i.test(text)) return undefined;
  const part = (key: string) => new RegExp(`\\|\\s*${key}\\s*:\\s*([^|]*)`, 'i').exec(text)?.[1]?.trim() ?? '';
  const messageAt = /\|\s*message\s*:\s*/i.exec(text);
  const message = plainCallerText(messageAt ? text.slice(messageAt.index + messageAt[0].length) : '', MESSAGE_MAX);
  if (!message) return undefined;
  const rawName = plainCallerText(part('name'), NAME_MAX);
  const name = !rawName || /^(not given|unknown|none|anonymous|withheld|nicht genannt|unbekannt|keiner|keine angabe)$/i.test(rawName) ? null : rawName;
  return { name, message, urgent: /^(yes|ja|true|urgent|dringend)\b/i.test(part('urgent')) };
}

const YES = /^(ja|jawohl|jo|genau|richtig|stimmt|korrekt|passt|gerne|ok|okay|yes|yeah|yep|correct|right|sure|that'?s right|please do)\b|^bitte[\s.!]*$/i;
/** A no only leads ("Ja, aber nicht dringend" is a yes: a no-word later in the line is part of the answer). */
const NO = /^(nein|no|nope|falsch|wrong|stop)\b/i;

/** The caller's line confirms a read-back: it starts with a yes, not a no. */
export function confirms(line: string | undefined): boolean {
  const text = (line ?? '').trim().replace(/^[^\p{L}]+/u, '');
  return YES.test(text) && !NO.test(text);
}

/** The "but" that turns a yes into a correction ("Ja, aber …", "stimmt, nur …", "right, except …"). */
const BUT = /^(?:aber|nur|außer|ausser|allerdings|but|except|only|however)\b/i;

/**
 * A yes that goes on with a "but": the caller's words from the "but" on, as they said them (plain text), else null.
 * The "but" word stays in: for außer/nur/except/only it is the correction ("Ja – außer Freitag" is not "Freitag").
 * A "but" with nothing after it ("Ja, aber") has no correction and stays a plain yes. Only the yes-words themselves
 * may stand before the "but" – "Ja, passt, aber …" and "Yes. But …" count; other words before it ("Ja, das stimmt,
 * aber …") or a "but" deep in a longer sentence ("Yes, call me after five, but not Friday") keep it a plain yes.
 */
export function correctionOf(line: string | undefined): string | null {
  if (!confirms(line)) return null;
  let rest = (line ?? '').trim().replace(/^[^\p{L}]+/u, '');
  for (let yes = YES.exec(rest); yes; yes = YES.exec(rest)) rest = rest.slice(yes[0].length).replace(/^[\s,.;:!?–—-]+/, '');
  const but = BUT.exec(rest);
  if (!but || !/\p{L}|\p{N}/u.test(rest.slice(but[0].length))) return null;
  return plainCallerText(rest, MESSAGE_MAX) || null;
}

export type NoteVerdict = 'kept' | 'kept-corrected' | 'not-confirmed' | 'not-a-note' | 'too-early' | 'already' | 'closed';

/** The note slot of one call. `post` is called at most once, after end(), with the confirmed note. */
export class NoteSlot {
  private heard = false;
  private closed = false;
  private note: CallerNote | undefined;
  private readonly key: string;
  private readonly callerNumber: string | null;
  private readonly now: () => number;
  private readonly post: (note: Readonly<CallerNote>) => Promise<void>;

  constructor(options: { callKey: string; callerNumber?: string; now: () => number; post: (note: Readonly<CallerNote>) => Promise<void> }) {
    this.key = options.callKey;
    this.callerNumber = options.callerNumber && /^\+[1-9]\d{6,14}$/.test(options.callerNumber) ? options.callerNumber : null;
    this.now = options.now;
    this.post = options.post;
  }

  /** The caller said something after the disclosure (the disclosure is spoken before the stream opens). */
  speech(): void { if (!this.closed) this.heard = true; }

  /** A delegation of the voice; `lastHeard`: the caller's last finished line before it. */
  offer(request: string, lastHeard: string | undefined): NoteVerdict {
    if (this.closed) return 'closed';
    const parsed = parseNote(request);
    if (!parsed) return 'not-a-note';
    if (!this.heard) return 'too-early';
    if (this.note) return 'already';
    if (!confirms(lastHeard)) return 'not-confirmed';
    const correction = correctionOf(lastHeard);
    this.note = Object.freeze({ ...parsed, ...(correction ? { correction } : {}), callerNumber: this.callerNumber, callKey: this.key, at: this.now() });
    return correction ? 'kept-corrected' : 'kept';
  }

  /** The call ended: the one note goes out, or nothing. 'posted' | 'none' | 'failed'; a second end does nothing. */
  async end(): Promise<'posted' | 'none' | 'failed' | 'again'> {
    if (this.closed) return 'again';
    this.closed = true;
    const note = this.note;
    this.note = undefined;
    if (!note) return 'none';
    try { await this.post(note); return 'posted'; } catch { return 'failed'; }
  }
}
