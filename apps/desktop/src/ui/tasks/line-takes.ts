// The sound of the takes spoken into the Tasks page's line (2.1.114, owner 20.12.2026: "for tasks and so on that system applies
// too"). Their words stand in the field at once; the hearing model's better ones (ui/lib/best-words.ts, the one path the chat's
// composer takes too) replace them where they still stand exactly as they were heard – a word the person changed is theirs. The
// line highlights nothing: what the model noted beside the words waits here and goes with the new task, as its recording does
// (runtime/context/attachments.ts).
// Owns: the takes of the one unsent line, in memory: after a reload the words are plain text. Never: records (use-dictation.ts),
// touches a typed word, or changes the line while it is being given.

import type { Attachment } from '../../shared/model/chat.ts';
import { LINE_TEXT_MAX } from '../../shared/model/task-center.ts';
import { choiceAfterEdit } from '../../shared/model/task-line.ts';
import { notesOf } from '../../shared/voice/heard.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import { putSpan } from '../../shared/voice/span-text.ts';
import { swapWords, whenComposed } from '../chat/composer/take-targets.ts';
import { bestWords, takeFile, type TakeSound } from '../lib/best-words.ts';
import { dayZone } from '../lib/day-store.ts';
import type { TakeFile } from '../lib/dictation.ts';
import { localAuthor } from '../lib/draft-author.ts';
import { spokenFrom } from '../lib/spoken-from.ts';
import { micKey, type Line } from './page-state.ts';

/** `words`: how the take reads in the line now; `heard`: told before other words stand for them; `best`: this phone asked the hearing model itself, no PC needs to; `notes`: the hearing model's. */
interface LineTake extends TakeSound { author: string; words: string; best?: true; notes?: string[] | undefined; heard?: ((from: string, to: string) => void) | undefined }

let takes: LineTake[] = [];

/** A new identity must not hear or send the previous field's takes. */
export function clearLineTakes(): void { takes = []; }

/** A line goes out at most this much later for its recordings: on a slow network it goes with its words alone. */
export const SOUND_WAIT_MS = 8_000;

const place = (text: string, take: LineTake): { start: number; end: number } | undefined => {
  const start = text.indexOf(take.words);
  return start < 0 ? undefined : { start, end: start + take.words.length };
};

/** A take whose words are about to stand in the line: its sound is kept, and better words are asked for. */
export function keepLineTake(line: Line, sound: TakeFile, words: string, heard?: LineTake['heard']): void {
  const author = sound.author ?? localAuthor();
  if (!author || author !== localAuthor() || !words.trim()) return;
  takes = takes.filter((take) => place(line.text.peek(), take));
  const take: LineTake = { author, name: sound.name, blob: sound.blob, words: words.trim(), heard };
  takes.push(take);
  setTimeout(() => void better(line, take), 0); // the words are in the line by then
}

async function better(line: Line, take: LineTake): Promise<void> {
  if (take.author !== localAuthor() || !takes.includes(take)) return;
  const from = spokenFrom('task');
  const best = await bestWords(take, () => {
    const text = line.text.peek();
    const at = place(text, take);
    if (!at || !takes.includes(take)) return undefined; // changed by hand, or given already
    const typed = [text.slice(0, at.start), text.slice(at.end)].map((part) => part.trim()).filter(Boolean).join(' … ').slice(0, 2000);
    return { fast: take.words, from, ...(typed ? { typed } : {}) };
  });
  if (best) whenComposed(micKey('main'), () => whenComposed(micKey('pane'), () => { if (best.here) take.best = true; take.notes = notesOf(best); replace(line, take, best.text); }));
}

function replace(line: Line, take: LineTake, words: string): void {
  const before = line.text.peek();
  const at = place(before, take);
  if (!at || take.author !== localAuthor() || line.giving.peek() || !takes.includes(take)) return;
  const next = putSpan(before, undefined, at, { text: words.replace(/\s*\n\s*/g, ' ').trim() }).text; // a line break would make two tasks of it
  const by = next.length - before.length;
  if (next.length > LINE_TEXT_MAX) return;
  take.words = next.slice(at.start, at.end + by);
  if (next === before) return;
  take.heard?.(before.slice(at.start, at.end), take.words);
  const move = (caret: number) => (caret <= at.start ? caret : caret >= at.end ? caret + by : Math.min(caret, at.end + by));
  for (const scope of ['main', 'pane'] as const) swapWords(micKey(scope), before, next, move);
  line.choice.value = choiceAfterEdit(before, next, line.choice.peek(), Date.now(), dayZone.peek()); // a picked time stays with its line
  line.text.value = next;
}

/**
 * The recordings of the words that stand in `text`, uploaded, for the task made of it, and which words each one holds: a line
 * given before its better words came gets them on the PC (runtime/voice/retake.ts), and its title with them.
 */
export function lineSounds(text: string): Promise<{ files: Attachment[]; marks?: TextMarks }> {
  return sounds(takes, text, true);
}

/** Move the takes with the row, before another draft can repeat the words. A late correction no longer touches the field.
 *  Merely starting the next task must not wait for the network; park only recordings already on the PC. */
export function parkLineTakes(text: string) {
  const own = takes.filter((take) => place(text, take));
  takes = [];
  return own.length ? (words: string, send: boolean) => sounds(own, words, send) : undefined;
}

async function sounds(own: LineTake[], text: string, send: boolean): Promise<{ files: Attachment[]; marks?: TextMarks }> {
  if (!own.length) return { files: [] };
  const late = new Promise<undefined>((resolve) => { setTimeout(() => resolve(undefined), SOUND_WAIT_MS); });
  const author = localAuthor();
  const standing = own.filter((take) => take.author === author).flatMap((take) => { const at = place(text, take); return at ? [{ take, at }] : []; });
  const heard = await Promise.all(standing.map(async ({ take, at }) => {
    const file = !send ? take.uploaded : await Promise.race([takeFile(take).catch(() => undefined), late]);
    return file ? [{ file, span: { ...at, file: file.fileId, ...(take.best ? { best: true as const } : {}), ...(take.notes?.length ? { notes: take.notes } : {}) } }] : [];
  }));
  if (author !== localAuthor()) return { files: [] };
  const files = heard.flat().map((one) => one.file);
  return files.length ? { files, marks: { dictated: heard.flat().map((one) => one.span) } } : { files };
}
/** The line was given: its takes are done. */
export function dropLineTakes(text: string): void {
  takes = takes.filter((take) => !place(text, take));
}