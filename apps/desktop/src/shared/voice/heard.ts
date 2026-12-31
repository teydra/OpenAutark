// How a hearing model answers: first the words, then its notes, each in a part of its own –
//   <words>Send it to Anna on Friday.</words><notes>"Anna" 70 %, maybe "Hannah"
//   sounds annoyed</notes>
// (<words by="Anna"> per voice when there are several). Only what stands inside <words> can become text a person sees, and
// only when the whole answer has this form: with a part left open, a text outside the parts, or no notes part at all nobody
// can tell words from notes, so none of it is used and the plain service's words stay. That is why no note has to be found
// in, or taken out of, a text. A file's stored words keep the same form.
// Owns: reading, writing and joining that form. Never: hears, or judges what a note says (notes.ts).

import { cleanMarks, plainOfOld, type MarkedText, type Speaker } from './marks.ts';
import { cleanNotes } from './notes.ts';
import { NO_SPEECH, notTranscriptError, spokenText } from './not-transcript.ts';

const PART = /<(words|notes)(?: by="([^"<>]*)")?>([\s\S]*?)<\/\1>/g;
/** What no word of a person is: a tag of ours, or a bracket of the agent's view (marks.ts). */
const OURS = /<\/?(?:words|notes)\b|[⟦⟧]/;

/** A text with who speaks where and the notes on it: one take. */
function take(text: string, speakers: Speaker[], notes: string[]): MarkedText {
  const marks = cleanMarks(text, { speakers, ...(notes.length ? { dictated: [{ start: 0, end: text.length, notes }] } : {}) });
  return marks ? { text, marks } : { text };
}

/** All notes beside a text, each once. */
export const notesOf = (heard: MarkedText | undefined): string[] => [...new Set((heard?.marks?.dictated ?? []).flatMap((span) => span.notes ?? []))];

/** An answer in our form, whatever order its parts have; undefined for any other. */
function inForm(answer: string): MarkedText | undefined {
  const bare = answer.trim().replace(/^```\w*\s*|\s*```$/g, '');
  const parts = [...bare.matchAll(PART)];
  if (bare.replace(PART, '').trim() || parts.some(([, , , inside]) => OURS.test(inside))) return undefined;
  const spoken = parts.filter(([, kind]) => kind === 'words').map(([, , by = '', inside]) => ({ by: by.trim(), words: inside.trim() }))
    .filter((one, at, all) => one.words && !(at && one.words === all[at - 1].words && one.by === all[at - 1].by)); // the words part written twice
  if (!parts.some(([, kind]) => kind === 'words') || !parts.some(([, kind]) => kind === 'notes')) return undefined;
  let text = '';
  const speakers: Speaker[] = [];
  for (const { by, words } of spoken) {
    if (text) text += ' ';
    if (by) speakers.push({ at: text.length, name: by });
    text += words;
  }
  return take(text, speakers, cleanNotes(parts.filter(([, kind]) => kind === 'notes').map(([, , , inside]) => inside).join('\n')));
}

/**
 * A hearing model's answer as words with their notes; an empty text when nobody speaks. Throws (notTranscriptError) for an
 * answer that is not in the form or speaks about the recording: another account may be asked, else the plain words stay.
 */
export function readAnswer(answer: string, fast?: string): MarkedText {
  if (answer.trim().toLowerCase() === NO_SPEECH) return { text: '' };
  const heard = inForm(answer);
  if (!heard) throw notTranscriptError();
  return spokenText(heard.text, fast) ? heard : { text: '' }; // '' for "[no speech]", an error for a word about the recording
}

/** The answer to an ask for the words alone (retake-prompt.ts WORDS_FORM): in our form all the same its words, with a stray piece of that form none. */
export function readWords(answer: string, fast?: string): MarkedText {
  const text = inForm(answer)?.text ?? answer;
  if (OURS.test(text)) throw notTranscriptError();
  return { text: spokenText(text, fast) };
}

/** `heard` with one more note beside it; without words there is nothing to note. */
export const withNote = (heard: MarkedText, note: string): MarkedText =>
  (heard.text ? take(heard.text, heard.marks?.speakers ?? [], cleanNotes([note, ...notesOf(heard)])) : heard);

/** Words with their notes in the form a file keeps; a plain text stays plain. */
export function asStored(heard: MarkedText): string {
  const notes = notesOf(heard);
  const speakers = heard.marks?.speakers ?? [];
  if (!notes.length && !speakers.length) return heard.text;
  const starts = [...(speakers[0]?.at ? [{ at: 0, name: '' }] : []), ...(speakers.length ? speakers : [{ at: 0, name: '' }])];
  const parts = starts.map(({ at, name }, index) => `<words${name ? ` by="${name}"` : ''}>${heard.text.slice(at, starts[index + 1]?.at).trim()}</words>`);
  return `${parts.join('')}<notes>${notes.join('\n')}</notes>`;
}

/** A file's stored words: our form, a plain text, or one from before 0.3.78 with its marks inside. */
export const readStored = (stored: string): MarkedText => inForm(stored) ?? plainOfOld(stored);

/** The pieces of one recording as one: their words one after another, their notes together. */
export function joinHeard(pieces: readonly MarkedText[]): MarkedText {
  let text = '';
  const speakers: Speaker[] = [];
  for (const piece of pieces) {
    const words = piece.text.trim();
    if (!words) continue;
    if (text) text += ' ';
    for (const speaker of piece.marks?.speakers ?? []) speakers.push({ ...speaker, at: speaker.at + text.length });
    text += words;
  }
  return take(text, speakers, cleanNotes(pieces.flatMap(notesOf)));
}

/** What the next piece is told of the words before it: who speaks stays readable. */
export const saidBefore = (pieces: readonly MarkedText[]): string => {
  const { text, marks } = joinHeard(pieces);
  let out = '', at = 0;
  for (const speaker of marks?.speakers ?? []) { out += `${text.slice(at, speaker.at)}${speaker.name}: `; at = speaker.at; }
  return out + text.slice(at);
};
