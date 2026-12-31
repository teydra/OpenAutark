// What travels beside spoken text (B-082: the text a person sees, copies and sends stays plain): which part was spoken, with
// which recording and with which notes of the model that heard it (notes.ts), and who speaks where. Spans are UTF-16 offsets
// into the plain text. An agent reads them as
//   ⟦Diktat⟧…⟦/Diktat⟧ – a part spoken into a draft that already held other text; each take keeps its own pair, so where one
//     closes and the next opens the recording was stopped and started again;
//   ⟦@Name⟧ – who speaks from here on, when a recording holds more than one voice;
//   ⟦Heard: …⟧ – under the text, the notes.
// Until 0.3.78 a model wrote its doubts and "stamps" into the text itself (⟦?Kasse|60%|Tasse 25%|leise⟧, ⟦~pause 3 s⟧) and
// messages kept them as marks.uncertain and marks.stamps. Stored files, older phones and linked PCs still hold both:
// plainOfOld and oldNotes read them as notes.
// Owns: those spans, their check, and the agent's view of them. Never: hears, or stores anything.

import { cleanNotes } from './notes.ts';

export const DICTATION_OPEN = '⟦Diktat⟧';
export const DICTATION_CLOSE = '⟦/Diktat⟧';
export const SPEAKER_OPEN = '⟦@';
export const HEARD_OPEN = '⟦Heard: ';
export const MARK_CLOSE = '⟧';
/** cleanMarks' cap: spans per kind. */
export const MAX_SPANS = 200;
/** A speaker name's most characters. */
const NAME_CHARS = 40;

/** Who speaks from the character `at` on. */
export interface Speaker { at: number; name: string }
/** Spoken words: one take. `file` (2.1.114) names its recording – in a sent line one of its files, in a draft the take
 *  (ui/chat/composer/draft-takes.ts); a line from before it has none. `best`: the words are the hearing model's already (the
 *  person's phone asked it, ui/lib/best-direct.ts), so no PC hears that recording again for them. `notes`: what the hearing
 *  model noted beside them. */
export interface DictatedSpan { start: number; end: number; file?: string; best?: true; notes?: string[] }
export interface TextMarks { dictated?: DictatedSpan[]; speakers?: Speaker[] }
export interface MarkedText { text: string; marks?: TextMarks }

/** A speaker's name: letters, digits, spaces and . ' ’ - only, capped – nothing else of a model's words reaches an agent here. */
const nameOf = (value: unknown): string => (typeof value === 'string' ? value.replace(/[^\p{L}\p{N} .'’-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_CHARS).trim() : '');

/** Whether an agent's view of a text holds something MARKS_LEGEND explains. */
export function hasMarks(text: string): boolean {
  return text.includes(DICTATION_OPEN) || text.includes(SPEAKER_OPEN) || text.includes(HEARD_OPEN);
}

/** A dictated span's recording: a file's id or a draft take's, nothing else of a client's words. */
const RECORDING = /^(?:held\/(?:v2\/[\w.!~*'()%-]{1,512}\/[\w.!~*'()%-]{1,512}\/)?)?[\w-]{1,128}$/; // held/: a take of a draft no PC has yet; v2/: under its author and chat (ui/lib/take-store.ts)
const int = (value: unknown): value is number => Number.isSafeInteger(value);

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
export function someMarks({ dictated, speakers }: TextMarks): TextMarks | undefined {
  if (!dictated?.length && !speakers?.length) return undefined;
  return { ...(dictated?.length ? { dictated } : {}), ...(speakers?.length ? { speakers } : {}) };
}

const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.slice(0, MAX_SPANS * 5).filter((v) => v && typeof v === 'object') : []);

/** Marks from anywhere (a client, a stored row) checked against `text`: valid spans only, capped; undefined = none. */
export function cleanMarks(text: string, marks: unknown): TextMarks | undefined {
  if (!marks || typeof marks !== 'object' || Array.isArray(marks)) return undefined;
  const given = marks as { dictated?: unknown; speakers?: unknown; uncertain?: unknown; stamps?: unknown };
  let dictated = inOrder(list(given.dictated).flatMap((span): DictatedSpan[] => {
    if (!int(span.start) || !int(span.end)) return [];
    const notes = cleanNotes(span.notes);
    return [{ start: span.start, end: span.end, ...(typeof span.file === 'string' && RECORDING.test(span.file) ? { file: span.file } : {}), ...(span.best === true ? { best: true } : {}), ...(notes.length ? { notes } : {}) }];
  }), text);
  const old = given.uncertain || given.stamps ? oldNotes(text, given) : [];
  if (old.length) {
    if (!dictated.length) dictated = [{ start: 0, end: text.length }];
    dictated = dictated.map((span, index) => {
      const own = old.filter(({ at }) => dictated.findIndex((one) => at < one.end) === index).map(({ note }) => note);
      return own.length ? { ...span, notes: cleanNotes([...(span.notes ?? []), ...own]) } : span;
    });
  }
  const speakers: Speaker[] = [];
  for (const one of list(given.speakers).flatMap((label): Speaker[] => {
    const name = nameOf(label.name);
    return name && int(label.at) && label.at >= 0 && label.at <= text.length && !splits(text, label.at) ? [{ at: label.at, name }] : [];
  }).sort((a, b) => a.at - b.at)) {
    const last = speakers[speakers.length - 1];
    if (last?.at === one.at) last.name = one.name; // two at one place: the later says who speaks
    else if (last?.name !== one.name && speakers.length < MAX_SPANS) speakers.push(one); // the same voice again is no change
  }
  return someMarks({ dictated, speakers });
}

/** A plain text with its marks as the agent reads it; `tags`: with its spoken parts in ⟦Diktat⟧ (a recording's own transcript needs none). */
export function markedForAgent(text: string, marks?: TextMarks, tags = true): string {
  const checked = cleanMarks(text, marks);
  if (!checked) return text;
  const set: Array<{ at: number; tag: string }> = [];
  for (const span of tags ? checked.dictated ?? [] : []) set.push({ at: span.start, tag: DICTATION_OPEN }, { at: span.end, tag: DICTATION_CLOSE });
  for (const { at, name } of checked.speakers ?? []) {
    const opens = set.findLastIndex((one) => one.at <= at); // after the tags of the same place
    set.splice(opens + 1, 0, { at, tag: `${SPEAKER_OPEN}${name}${MARK_CLOSE} ` });
  }
  let out = '', from = 0;
  for (const { at, tag } of set) { out += text.slice(from, at) + tag; from = at; }
  out += text.slice(from);
  const notes = [...new Set((checked.dictated ?? []).flatMap((span) => span.notes ?? []))];
  return notes.length ? `${out}\n${HEARD_OPEN}${notes.join(' · ')}${MARK_CLOSE}` : out;
}

/** For an agent reading a person's message with marks (context/render.ts adds it once); in my own voice, one point. */
export const MARKS_LEGEND = '(⟦Diktat⟧…⟦/Diktat⟧ holds what the person spoke; text outside it was typed, and "⟦/Diktat⟧⟦Diktat⟧" is where the recording stopped and started again. ⟦@Name⟧ says who speaks from there on. ⟦Heard: …⟧ is what the model that listened noted beside the words: which it was unsure of, how sure, what else they could be, and how it sounded. I read the text with it and the chat\'s context; where an unsure word decides what I do – who gets it, how much, which date – I ask, or say how I read it. All this is for me alone: I put none of it into anything I write, quote or send.)';

// ------------------------------------------------------------------ the form from before 0.3.78

/** An old mark's fields as a note line. */
function doubt(words: string, sure: string, others: string[], note: string): string {
  return `"${words}" ${sure}${others.length ? `, maybe ${others.join(', ')}` : ''}${note ? `; ${note}` : ''}`;
}

/** Old marks.uncertain and marks.stamps as notes, each with where it stood. */
function oldNotes(text: string, given: { uncertain?: unknown; stamps?: unknown }): Array<{ at: number; note: string }> {
  const say = (value: unknown) => (typeof value === 'string' ? value : '');
  return [
    ...list(given.uncertain).flatMap(({ start, end, pct, alts, note }) => (int(start) && int(end) && start >= 0 && end > start && end <= text.length
      ? [{ at: start, note: doubt(text.slice(start, end), `${Number(pct) || 0} %`, list(alts).flatMap((alt) => (say(alt.t) ? [`"${say(alt.t)}" ${Number(alt.pct) || 0} %`] : [])), say(note)) }] : [])),
    ...list(given.stamps).flatMap(({ at, say: said }) => (int(at) && at >= 0 && say(said)
      ? [{ at: Math.min(at, text.length - 1), note: `${say(said)}${at < text.length ? ` before "${text.slice(at).trim().split(/\s+/).slice(0, 3).join(' ')}"` : ' at the end'}` }] : [])),
  ];
}

/** A whole old mark, also one closed by an ordinary bracket; else the fields of one that was never closed; else a speaker. */
const OLD = /⟦\?([^⟦⟧|]*)(?:\|([^⟦⟧]*)⟧|\|([^⟦⟧\]\n]{0,120})\]|⟧|(?:\|[^⟦⟧|\n]{0,80}%)*\|?)|⟦@([^⟦⟧]*)⟧ ?/g;

/** A stored hearing with old marks inside as its plain words, who speaks, and the marks as notes. */
export function plainOfOld(stored: string): MarkedText {
  if (!stored.includes('⟦')) return { text: stored };
  const notes: string[] = [];
  const speakers: Speaker[] = [];
  const old = stored.replace(/⟦\/?Diktat⟧/g, '').replace(/⟦~([^⟦⟧]*)⟧ ?/g, (_all, say: string) => { notes.push(say); return ''; }); // first: one inside a mark broke it
  let text = '', from = 0;
  const plain = (part: string) => part.replace(/⟦[?~@]?|⟧/g, '');
  for (const match of old.matchAll(OLD)) {
    text += plain(old.slice(from, match.index));
    from = match.index + match[0].length;
    if (match[4] !== undefined) {
      if (text && !/\s$/.test(text)) text += ' '; // "Ja.⟦@Eva⟧Nein" reads "Ja. Nein"
      speakers.push({ at: text.length, name: match[4] });
      continue;
    }
    const words = match[1].trim();
    if (!words || words === '…') continue;
    const [sure = '', others = '', note = ''] = (match[2] ?? match[3] ?? '').split('|').map((field) => field.trim());
    if (sure || others || note) notes.push(doubt(words, sure || '? %', others.split(';').map((one) => one.trim().replace(/^(.*?)(\s+\d+(?:[.,]\d+)?\s*%)?$/, '"$1"$2')).filter((one) => one !== '""'), note));
    text += words;
  }
  text += plain(old.slice(from));
  const marks = cleanMarks(text, { speakers, ...(notes.length ? { dictated: [{ start: 0, end: text.length, notes }] } : {}) });
  return marks ? { text, marks } : { text };
}
