// The notes a hearing model writes beside a person's spoken words: free lines, one thing each – "\"Abo\" 60 %, maybe \"app\"",
// "end trails off", "whole message: annoyed". They never stand in the text: they travel beside it (marks.ts DictatedSpan.notes)
// and the agent reads them under it. A line about words quotes them; that quote is its only tie to the text, so nothing has
// to move when the person edits: the words gone, the note gone.
// Owns: what a note line may hold, and which words it quotes. Never: a word of the text.

/** Of a whole take, however many pieces it was heard in. */
const MAX_NOTES = 120;
const NOTE_CHARS = 300;

/** Note lines from anywhere (a model, a client, a stored row): one line each, no brackets of ours, capped; "none" is no note. */
export function cleanNotes(value: unknown): string[] {
  const lines = (Array.isArray(value) ? value : typeof value === 'string' ? value.split('\n') : []).filter((line): line is string => typeof line === 'string');
  const notes = lines.map((line) => line.replace(/[⟦⟧\s]+/g, ' ').replace(/^ ?(?:[-–•*] )?/, '').trim().slice(0, NOTE_CHARS).trim())
    .filter((line) => /[\p{L}\p{N}]/u.test(line) && !/^\W*(?:none|no notes)\W*$/i.test(line));
  return [...new Set(notes)].slice(0, MAX_NOTES);
}

/** What the agent reads when a recording (`part`: one piece of a long one) has its words only: silence there does not mean "nothing was unclear". */
export const notesMissing = (part?: number): string =>
  `The notes on ${part === undefined ? 'this recording' : `part ${part} of this recording`} are missing, so nothing here says which words were unclear or who speaks. A name, an amount or a date may be misheard: where one decides what I do, I ask, or say how I read it.`;

/** Quoted words; a quote sign inside a word ("don't") closes none. */
const QUOTED = /(?<![\p{L}\p{N}])(?:(["'])(.+?)\1|[„“‚‘«»](.+?)[“”‘’»«])(?![\p{L}\p{N}])/u;
/** The words a note is about: the quote it begins with. */
const about = (note: string): string | undefined => { const match = QUOTED.exec(note); return match?.index === 0 ? (match[2] ?? match[3]).trim() || undefined : undefined; };

const WORDLIKE = /[\p{L}\p{N}]/u;
/** Scripts written without spaces between words: a word may start or end inside a run of them. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const joined = (a: string, b: string) => WORDLIKE.test(a) && WORDLIKE.test(b) && !UNSPACED.test(a) && !UNSPACED.test(b);

/** Every place `words` stand in `text` as words of their own ("in" is not the end of "Within"), whatever their letter case. */
export function placesOf(text: string, words: string): number[] {
  const low = text.toLowerCase();
  const wanted = words.toLowerCase();
  const places: number[] = [];
  if (!wanted || low.length !== text.length) return places;
  for (let at = low.indexOf(wanted); at >= 0; at = low.indexOf(wanted, at + 1)) {
    const end = at + wanted.length;
    if (!joined(low[at], low.charAt(at - 1)) && !joined(low[end - 1], low.charAt(end))) places.push(at);
  }
  return places;
}

/** The notes that still hold once a take's words `before` read `after`: one about words that are gone goes with them. */
export function notesAfter(notes: readonly string[] | undefined, before: string, after: string): string[] {
  return (notes ?? []).filter((note) => {
    const words = about(note);
    return !words || !placesOf(before, words).length || placesOf(after, words).length > 0;
  });
}
