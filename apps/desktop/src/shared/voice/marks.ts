// Marks in dictated text (owner 07.11.2026: "dass die KI wirklich zeigt, was sie nicht versteht"; 08.11.2026: hidden –
// the text the person sees, copies and sends stays plain).
//   ⟦?Lesart|60%|Alternative 25%; Alternative 10%|Notiz⟧ – an uncertain place inline: the likeliest reading (it is the
//     text; one word or several), how sure the recognizer is, other plausible words with their likelihood, and (owner
//     20.12.2026) a short note in a few keywords: what was heard there or how it sounded ("leise, Hall", "ironisch").
//     Only the reading is required; empty fields may be left out at the end.
//   ⟦@Name⟧ – (owner 20.12.2026) who speaks from here on, when a recording holds more than one voice.
//   ⟦Diktat⟧…⟦/Diktat⟧ – a part spoken into a draft that already held other (typed or edited) text; each take keeps
//     its own pair, so where one closes and the next opens the recording was stopped and started again.
//   ⟦~pause 3 s⟧ – a stamp (C30): what the sound says at this place beside the words (shared/voice/stamps.ts measures,
//     a model that hears adds HEARD_STAMPS). A fixed list, so nothing a client or model writes reaches an agent as free text.
// B-082: the inline form lives only inside the hearing (listener, merge, this PC's weakest words) and in the agent's
// view. voice.transcribe converts once (spansFromInline) and the text travels plain with spans beside it (TextMarks:
// UTF-16 offsets into the plain text); the agent's context turns them back into the inline form (markedForAgent).
// Owns: the mark format, the spans, converting between both, and the lines that explain them to a listener and an agent.
// Never: decides which recognizer runs or stores anything.

export const MARK_OPEN = '⟦?';
export const MARK_CLOSE = '⟧';
export const STAMP_OPEN = '⟦~';
export const DICTATION_OPEN = '⟦Diktat⟧';
export const DICTATION_CLOSE = '⟦/Diktat⟧';
export const SPEAKER_OPEN = '⟦@';
/** This PC's speech model: words below this confidence are marked (its scores are not calibrated: correct words often sit at 0.4–0.6). */
export const LOCAL_MARK_BELOW = 0.35;
/** cleanMarks' caps: spans per kind, alternatives per span, characters per alternative. */
export const MAX_SPANS = 200;
export const MAX_ALTS = 6;
export const ALT_CHARS = 80;
/** A note's and a speaker name's most characters. */
export const NOTE_CHARS = 60;
export const NAME_CHARS = 40;

export interface Alternative { text: string; percent?: number }
/** An inline mark as read: the reading, how sure, the other words, a short note (what was heard there, the tone). */
export interface UncertainMark { reading: string; percent?: number; alternatives: Alternative[]; note?: string }

export interface MarkAlt { t: string; pct: number }
/** An unsure place in a plain text: [start, end) in UTF-16 offsets, how sure, the other likely words, a short note. */
export interface SpanMark { start: number; end: number; pct: number; alts: MarkAlt[]; note?: string }
/** A stamp before the character `at` of a plain text (its length: after the last one). */
export interface Stamp { at: number; say: string }
/** Who speaks from the character `at` on. */
export interface Speaker { at: number; name: string }
/** Words spoken into a text that holds others too: one take. `file` (2.1.114) names its recording – in a sent line one of its
 *  files, in a draft the take (ui/chat/composer/draft-takes.ts); a line from before it has none. `best`: the words are the
 *  hearing model's already (the person's phone asked it, ui/lib/best-direct.ts), so no PC hears that recording again for them. */
export interface DictatedSpan { start: number; end: number; file?: string; best?: true }
export interface TextMarks { uncertain?: SpanMark[]; dictated?: DictatedSpan[]; stamps?: Stamp[]; speakers?: Speaker[] }
export interface MarkedText { text: string; marks?: TextMarks }

/** What a model that hears the recording may stamp: things heard in the voice or the room, the two impressions last. */
export const HEARD_STAMPS = ['laughs', 'sighs', 'whispers', 'shouts', 'mumbles', 'hesitates', 'fast', 'slow', 'other voice', 'background noise', 'knocking', 'sounds ironic', 'sounds annoyed'] as const;
/** What the samples themselves say (stamps.ts), beside "pause 3 s". */
const MEASURED_STAMPS = ['louder', 'quieter', 'normal volume', 'faster', 'slower', 'normal speed'];
const SAYS = new Set<string>([...HEARD_STAMPS, ...MEASURED_STAMPS]);
const PAUSE = /^pause [1-9]\d{0,3} s$/;
/** A stamp's words when they are on the list, else ''. */
const stampSay = (value: unknown): string => {
  const say = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return SAYS.has(say) || PAUSE.test(say) ? say : '';
};

const clean = (part: string) => part.replace(/[⟦⟧|\n\r]+/g, ' ').replace(/\s+/g, ' ').trim();
/** A note: a few words, no field separators, capped. */
const noteOf = (value: unknown): string => (typeof value === 'string' ? clean(value).replace(/;/g, ',').slice(0, NOTE_CHARS).trim() : '');
/** A speaker's name: letters, digits, spaces and . ' ’ - only, capped – nothing else of a model's words reaches an agent here. */
const nameOf = (value: unknown): string => (typeof value === 'string' ? value.replace(/[^\p{L}\p{N} .'’-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_CHARS).trim() : '');
const pct = (value: number | undefined) => (value === undefined || !Number.isFinite(value) ? '' : `${Math.max(0, Math.min(100, Math.round(value)))}%`);

/** One mark as text: "⟦?Codex|70%|Kotex 15%⟧", "⟦?Kasse|55%||leise⟧" (trailing empty fields dropped). */
export function formatMark(mark: UncertainMark): string {
  const fields = [
    clean(mark.reading) || '…',
    pct(mark.percent),
    mark.alternatives.map((alt) => [clean(alt.text).replace(/;/g, ','), pct(alt.percent)].filter(Boolean).join(' ')).filter(Boolean).join('; '),
    noteOf(mark.note),
  ];
  while (fields.length > 1 && !fields[fields.length - 1]) fields.pop();
  return `${MARK_OPEN}${fields.join('|')}${MARK_CLOSE}`;
}

const number = (value: string) => { const n = Number.parseFloat(value.replace('%', '').replace(',', '.')); return Number.isFinite(n) ? n : undefined; };

/** One mark's inside ("reading|pct|alts|note"). */
function parseInner(inner: string): UncertainMark {
  const [reading = '', percent = '', alternatives = '', note = ''] = inner.split('|');
  return {
    reading: reading.trim(),
    percent: number(percent),
    alternatives: alternatives.split(';').map((alt) => alt.trim()).filter(Boolean).map((alt) => {
      const m = /^(.*?)\s+(\d+(?:[.,]\d+)?)\s*%$/.exec(alt);
      return m ? { text: m[1].trim(), percent: number(m[2]) } : { text: alt };
    }),
    ...(noteOf(note) ? { note: noteOf(note) } : {}),
  };
}

/** Whether a text holds uncertainty marks, stamps, speaker labels or dictation tags. */
export function hasMarks(text: string): boolean {
  return text.includes(MARK_OPEN) || text.includes(DICTATION_OPEN) || text.includes(STAMP_OPEN) || text.includes(SPEAKER_OPEN);
}

const INLINE = /⟦\?([^⟦⟧]*)⟧|⟦~([^⟦⟧]*)⟧|⟦@([^⟦⟧]*)⟧|⟦Diktat⟧|⟦\/Diktat⟧/g;

const SAY = `(?:${[...SAYS].sort((a, b) => b.length - a.length).join('|')}|pause [1-9]\\d{0,3} s)`;
/** A whole mark (kept) or what a hearing model left of one it wrote wrongly, with the spaces after it: a listed stamp without
 *  its ~ or one of its brackets, or one of our brackets alone. Ordinary brackets are the person's words. */
const LEFTOVER = new RegExp(`⟦[?~@][^⟦⟧]*⟧|⟦/?Diktat⟧|(?:(?:⟦~?|~)\\s*${SAY}\\s*⟧|⟦~\\s*${SAY}(?![\\p{L}\\p{N}])|⟦[~?@]?|⟧)( *)`, 'giu');
const withoutLeftovers = (inline: string) => inline.replace(LEFTOVER, (whole: string, spaces: string | undefined, at: number) =>
  (spaces === undefined ? whole : !at || /\s/.test(inline[at - 1]!) ? '' : spaces));

/** An inline text (⟦?…⟧ marks, ⟦~…⟧ stamps, ⟦@…⟧ speakers, ⟦Diktat⟧ tags) as plain text with its spans; an unreadable place ("…") leaves no span, an unknown or broken stamp nothing. */
export function spansFromInline(heard: string): MarkedText {
  const inline = withoutLeftovers(heard);
  let text = '';
  let at = 0;
  let open = -1;
  const uncertain: SpanMark[] = [];
  const dictated: Array<{ start: number; end: number }> = [];
  const stamps: Stamp[] = [];
  const speakers: Speaker[] = [];
  for (const match of inline.matchAll(INLINE)) {
    text += inline.slice(at, match.index);
    at = match.index + match[0].length;
    if (match[0] === DICTATION_OPEN) { if (open < 0) open = text.length; continue; }
    if (match[0] === DICTATION_CLOSE) { if (open >= 0 && text.length > open) dictated.push({ start: open, end: text.length }); open = -1; continue; }
    if (match[2] !== undefined) {
      if (!text || /\s$/.test(text)) while (inline[at] === ' ') at++; // the stamp's own space goes with it
      stamps.push({ at: text.length, say: match[2] });
      continue;
    }
    if (match[3] !== undefined) {
      if (!text || /\s$/.test(text)) while (inline[at] === ' ') at++;
      else if (inline[at] && inline[at] !== ' ') text += ' '; // "Ja.⟦@Eva⟧Nein" reads "Ja. Nein"
      speakers.push({ at: text.length, name: match[3] });
      continue;
    }
    const mark = parseInner(match[1]);
    const reading = mark.reading === '…' ? '' : mark.reading;
    if (!reading) continue;
    uncertain.push({ start: text.length, end: text.length + reading.length, pct: mark.percent ?? 0, alts: mark.alternatives.map((alt) => ({ t: alt.text, pct: alt.percent ?? 0 })), ...(mark.note ? { note: mark.note } : {}) });
    text += reading;
  }
  text += inline.slice(at);
  if (open >= 0 && text.length > open) dictated.push({ start: open, end: text.length });
  const marks = cleanMarks(text, { uncertain, dictated, stamps, speakers });
  return marks ? { text, marks } : { text };
}

/** A dictated span's recording: a file's id or a draft take's, nothing else of a client's words. */
const RECORDING = /^(?:held\/(?:v2\/[\w.!~*'()%-]{1,512}\/[\w.!~*'()%-]{1,512}\/)?)?[\w-]{1,128}$/; // held/: a take of a draft no PC has yet; v2/: under its author and chat (ui/lib/take-store.ts)
const int = (value: unknown): value is number => Number.isSafeInteger(value);
const percent = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : undefined);

/** An offset between the two halves of one character (a UTF-16 surrogate pair): no span edge may sit there. */
const splits = (text: string, at: number) => /[\uD800-\uDBFF]/.test(text.charAt(at - 1)) && /[\uDC00-\uDFFF]/.test(text.charAt(at));

/** Spans inside `text`, sorted, without overlaps (a later overlapping one is dropped), at most MAX_SPANS. */
function inOrder<T extends { start: number; end: number }>(spans: T[], text: string): T[] {
  const sorted = spans.filter((s) => s.start >= 0 && s.end > s.start && s.end <= text.length && !splits(text, s.start) && !splits(text, s.end))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const kept: T[] = [];
  for (const span of sorted) if (!kept.length || span.start >= kept[kept.length - 1].end) kept.push(span);
  return kept.slice(0, MAX_SPANS);
}

/** Only the kinds that hold something; undefined when none does. */
export function someMarks(marks: TextMarks): TextMarks | undefined {
  const { uncertain, dictated, stamps, speakers } = marks;
  if (!uncertain?.length && !dictated?.length && !stamps?.length && !speakers?.length) return undefined;
  return { ...(uncertain?.length ? { uncertain } : {}), ...(dictated?.length ? { dictated } : {}), ...(stamps?.length ? { stamps } : {}), ...(speakers?.length ? { speakers } : {}) };
}

/** Marks from anywhere (a client, a stored row) checked against `text`: valid spans only, capped; undefined = none. */
export function cleanMarks(text: string, marks: unknown): TextMarks | undefined {
  if (!marks || typeof marks !== 'object' || Array.isArray(marks)) return undefined;
  const given = marks as { uncertain?: unknown; dictated?: unknown; stamps?: unknown; speakers?: unknown };
  const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.slice(0, MAX_SPANS * 5).filter((v) => v && typeof v === 'object') : []);
  const uncertain = inOrder(list(given.uncertain).flatMap((span): SpanMark[] => {
    const sure = percent(span.pct);
    if (!int(span.start) || !int(span.end) || sure === undefined) return [];
    const alts = (Array.isArray(span.alts) ? span.alts : []).flatMap((alt): MarkAlt[] => {
      const a = alt as Record<string, unknown> | null;
      const t = typeof a?.t === 'string' ? a.t.replace(/\s+/g, ' ').trim().slice(0, ALT_CHARS).trim() : '';
      const p = percent(a?.pct);
      return t && p !== undefined ? [{ t, pct: p }] : [];
    }).slice(0, MAX_ALTS);
    const note = noteOf(span.note);
    return [{ start: span.start, end: span.end, pct: sure, alts, ...(note ? { note } : {}) }];
  }), text);
  const dictated = inOrder(list(given.dictated).flatMap((span): DictatedSpan[] => (int(span.start) && int(span.end)
    ? [{ start: span.start, end: span.end, ...(typeof span.file === 'string' && RECORDING.test(span.file) ? { file: span.file } : {}), ...(span.best === true ? { best: true } : {}) }] : [])), text);
  const stamps = list(given.stamps).flatMap((stamp): Stamp[] => {
    const say = stampSay(stamp.say);
    return say && int(stamp.at) && stamp.at >= 0 && stamp.at <= text.length && !splits(text, stamp.at) ? [{ at: stamp.at, say }] : [];
  }).sort((a, b) => a.at - b.at).filter((stamp, i, all) => !all.slice(0, i).some((other) => other.at === stamp.at && other.say === stamp.say)).slice(0, MAX_SPANS);
  const speakers: Speaker[] = [];
  for (const one of list(given.speakers).flatMap((label): Speaker[] => {
    const name = nameOf(label.name);
    return name && int(label.at) && label.at >= 0 && label.at <= text.length && !splits(text, label.at) ? [{ at: label.at, name }] : [];
  }).sort((a, b) => a.at - b.at)) {
    const last = speakers[speakers.length - 1];
    if (last?.at === one.at) last.name = one.name; // two at one place: the later says who speaks
    else if (last?.name !== one.name && speakers.length < MAX_SPANS) speakers.push(one); // the same voice again is no change
  }
  return someMarks({ uncertain, dictated, stamps, speakers });
}

/** A plain text with its spans as the agent reads it: the unsure places as inline marks, the stamps and speakers, each spoken part in its dictation tags. */
export function markedForAgent(text: string, marks?: TextMarks): string {
  const checked = cleanMarks(text, marks);
  if (!checked) return text;
  const unsure = checked.uncertain ?? [];
  const byStart = new Map(unsure.map((span) => [span.start, span]));
  const around = (at: number, edge: 'start' | 'end') => { // a tag or stamp never splits a mark
    const inside = unsure.find((span) => span.start < at && at < span.end);
    return inside ? inside[edge] : at;
  };
  const tags: Array<{ start: number; end: number }> = [];
  for (const span of checked.dictated ?? []) {
    const moved = { start: around(span.start, 'start'), end: around(span.end, 'end') };
    const last = tags[tags.length - 1];
    if (last && moved.start < last.end) last.end = Math.max(last.end, moved.end); // moved out of a mark into the one before
    else tags.push(moved); // touching takes stay two: "⟦/Diktat⟧⟦Diktat⟧" is where the recording stopped and went on
  }
  const opens = new Set(tags.map((tag) => tag.start));
  const closes = new Set(tags.map((tag) => tag.end));
  const says = new Map<number, string>();
  for (const stamp of checked.stamps ?? []) {
    const at = around(stamp.at, 'start');
    says.set(at, `${says.get(at) ?? ''}${STAMP_OPEN}${stamp.say}${MARK_CLOSE} `);
  }
  const voices = new Map<number, string>();
  for (const speaker of checked.speakers ?? []) voices.set(around(speaker.at, 'start'), `${SPEAKER_OPEN}${speaker.name}${MARK_CLOSE} `);
  const stops = [...new Set([...opens, ...closes, ...voices.keys(), ...says.keys(), ...byStart.keys()])].sort((a, b) => a - b);
  let out = '';
  let at = 0;
  for (const stop of stops) {
    if (stop < at) continue;
    out += text.slice(at, stop);
    at = stop;
    if (closes.has(stop)) out += DICTATION_CLOSE;
    if (opens.has(stop)) out += DICTATION_OPEN;
    out += (voices.get(stop) ?? '') + (says.get(stop) ?? '');
    const span = byStart.get(stop);
    if (span) {
      out += formatMark({ reading: text.slice(span.start, span.end), percent: span.pct, alternatives: span.alts.map((alt) => ({ text: alt.t, percent: alt.pct })), note: span.note });
      at = span.end;
    }
  }
  return out + text.slice(at);
}

const WORDLIKE = /[\p{L}\p{N}]/u;
/** Scripts written without spaces between words: a word may start or end inside a run of them. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** The word itself: letters and digits, with ' ’ - inside and a decimal point or comma between digits ("12,50"). */
const CORE = /[\p{L}\p{N}](?:(?:[\p{L}\p{N}'’-]|(?<=\p{N})[.,](?=\p{N}))*[\p{L}\p{N}])?/u;

/** Where `token` next stands in `text` from `at` as its own word, not inside a longer one ("in" is not the end of "Within"). */
export function findWord(text: string, token: string, at: number): number {
  const joins = (inside: string, outside: string) => WORDLIKE.test(inside) && WORDLIKE.test(outside) && !UNSPACED.test(inside) && !UNSPACED.test(outside);
  for (let found = text.indexOf(token, at); found >= 0; found = text.indexOf(token, found + 1)) {
    const end = found + token.length;
    if (!joins(token[0], text.charAt(found - 1)) && !joins(token[token.length - 1], text.charAt(end))) return found;
  }
  return -1;
}

/**
 * This PC's transcript with its weakest words marked: each word (letters or digits) under `below` confidence becomes
 * "⟦?word|29%⟧". Words are found in the text in order; a word the text does not hold (the model reworded) is skipped.
 */
export function markUncertainWords(text: string, words: ReadonlyArray<{ text: string; confidence?: number }> | undefined, below = LOCAL_MARK_BELOW): string {
  if (!words?.length) return text;
  let out = '';
  let at = 0;
  for (const word of words) {
    const token = word.text.trim();
    if (!token) continue;
    const found = findWord(text, token, at);
    if (found < 0) continue;
    const weak = word.confidence !== undefined && word.confidence < below && WORDLIKE.test(token);
    // Only the word itself is marked: "Gerd," → "⟦?Gerd|8%⟧,"; a decimal stays whole: "⟦?12,50|8%⟧".
    const core = weak ? CORE.exec(token) : null;
    out += text.slice(at, found) + (core
      ? `${token.slice(0, core.index)}${formatMark({ reading: core[0], percent: word.confidence! * 100, alternatives: [] })}${token.slice(core.index + core[0].length)}`
      : token);
    at = found + token.length;
  }
  return out + text.slice(at);
}

/** For an agent reading a person's message with marks (context/render.ts adds it once); in my own voice, one point. */
export const MARKS_LEGEND = '(In dictated text ⟦?reading|sure %|other words %|note⟧ is a place of one or more words the speech recognition was unsure of: I read it with the chat\'s context and take the words that fit best; a note says in a few words what sounded there or how it was said. ⟦@Name⟧ says who speaks from there on when a recording holds more than one voice. ⟦Diktat⟧…⟦/Diktat⟧ holds what the person spoke: the whole message, or each recording of a partly typed one – text between two of them was typed, and "⟦/Diktat⟧⟦Diktat⟧" is where the recording stopped and started again. ⟦~…⟧ is a stamp from the sound, hidden from the person: a pause and its length, or how it is spoken from there on, compared with the rest of the take; it stands a few words exact, and "sounds …" is an impression, not a fact. These marks are for me alone: I put none of them into anything I write, quote or send.)';
