// Owns: what the one unsent task line is (T123, 19.12.2026: "one shared store for text and audio") – the same in the Tasks
// page's input and in the phone's bubble – and how two sides that both changed it come together: mergeDraft, from the state
// both last agreed on (`base`). What was sent or deleted on one side stays gone; changes at different places both stand; and
// where both wrote at the same place the line keeps the other side's words and mine come back as `apart`, for the caller to
// keep as an unsent task of its own: two texts are never put under each other (2.1.263, 25.12.2026). A file goes only where
// a side that had it took it away (sent or removed).
// The phone's twin is apps/android …/phoneuse/DraftMerge.java; both run the cases of test/fixtures/task-draft-merge.json.
// Also the shapes of the two calls that carry it (tasks.draft, tasks.saveDraft; runtime/tasks/draft.ts), joined to Methods by
// module augmentation.
// Never: storage, a call, or a guess at which side is newer.

import type { Attachment } from './chat.ts';
import { LINE_TEXT_MAX } from './task-center.ts';

/** Two full lines that came together still fit; each one that goes out as a task keeps LINE_TEXT_MAX. */
export const DRAFT_TEXT_MAX = 4 * LINE_TEXT_MAX;
/** Above what one task takes (20): recordings of two sides together are never cut off. */
export const DRAFT_FILES_MAX = 100;

/** Which state of the line it is: `store` names the PC's line (a new one when its data was lost), `rev` counts its changes. */
export interface DraftState {
  store: string;
  rev: number;
}

export interface TaskDraft extends DraftState, DraftBody<Attachment> {
  /** The id of the save that made this state (SaveTaskDraft.save): a side whose answer got lost knows its own words again. */
  save?: string;
  /** Only from tasks.draft: this PC knows what left the line and takes `carried` in a save (since 28.12.2026). */
  recalls?: true;
}

/** A side's line as it should be, from the state it last agreed on ('' and 0: none). */
export interface SaveTaskDraft extends DraftState {
  text: string;
  attachments: Array<{ fileId: string; name?: string; durationMs?: number }>;
  /** This save's own id. */
  save: string;
  /** It brings words or files over from the company's line on another PC. What was sent or deleted here before then goes again at
   *  once (runtime/tasks/draft-gone.ts). Only for a PC that `recalls`: an older one refuses the save. */
  carried?: true;
}

/**
 * Saved (`missing`: files this PC does not have – left out, upload them again), or the line changed since that state: then
 * it is as it was, and comes back for the caller to merge and save again.
 */
export type SaveTaskDraftResult = (DraftState & { saved: true; missing?: string[] }) | (TaskDraft & { saved: false });

declare module '../api/methods.ts' {
  interface Methods {
    /** The owner's one unsent task line: the Tasks page's input and the phone's bubble show the same. */
    'tasks.draft': { params: void; result: TaskDraft };
    'tasks.saveDraft': { params: SaveTaskDraft; result: SaveTaskDraftResult };
  }
}

export interface DraftBody<F extends { fileId: string }> {
  text: string;
  attachments: F[];
}

/** `said`: the base text with the better words a recording got on this side since – the recognition's change, not the person's. */
export type DraftBase<F extends { fileId: string }> = DraftBody<F> & { said?: string };

/** The line as it stands now. `apart`: what this side wrote that has no place in it, whole rows with the files that came with them. */
export type MergedDraft<F extends { fileId: string }> = DraftBody<F> & { apart?: DraftBody<F> };

export function mergeDraft<F extends { fileId: string }>(base: DraftBase<F>, mine: DraftBody<F>, theirs: DraftBody<F>): MergedDraft<F> {
  const { text, apart } = mergeText(base.text, base.said ?? base.text, mine.text, theirs.text);
  const files = mergeFiles(base.attachments, mine.attachments, theirs.attachments);
  if (!apart) return { text, attachments: files };
  const known = new Set([...base.attachments, ...theirs.attachments].map((file) => file.fileId));
  return {
    text, attachments: files.filter((file) => known.has(file.fileId)),
    apart: { text: apart, attachments: files.filter((file) => !known.has(file.fileId)) },
  };
}

function mergeText(base: string, said: string, mine: string, theirs: string): { text: string; apart?: string } {
  if (mine === base || mine === theirs) return { text: theirs };
  if (theirs === base) return { text: mine };
  // one side sent or cleared the shared words while the other wrote on: only what was written on is still unsent
  if (theirs === '') return { text: writtenOn(mine, said) ?? writtenOn(mine, base) ?? newRows(mine, base, said) };
  if (mine === '') return { text: writtenOn(theirs, base) ?? newRows(theirs, base) };
  const words = pieces(base);
  const here = changeOf(words, pieces(mine));
  const there = changeOf(words, pieces(theirs));
  const both = together(words, here, there);
  if (both !== null) return { text: both };
  if (wrote(there) && holds(mine, theirs)) return { text: mine };
  if (!wrote(here) || holds(theirs, mine)) return { text: theirs };
  const apart = newRows(mine, base, said, theirs);
  return apart ? { text: theirs, apart } : { text: theirs };
}

/** One side's change: the pieces `from` to `to` of the base became `now` (what is the same at both ends is left out). */
interface Change { from: number; to: number; now: string[] }

/** Words and the spaces between them, in turn. */
const pieces = (text: string): string[] => text.match(/[ \t\r\n]+|[^ \t\r\n]+/g) ?? [];
const wrote = (change: Change): boolean => change.now.join('').trim() !== '';
const breaks = (piece: string | undefined): boolean => !!piece?.includes('\n');

function changeOf(base: string[], now: string[]): Change {
  const shorter = Math.min(base.length, now.length);
  let from = 0;
  while (from < shorter && base[from] === now[from]) from++;
  let same = 0;
  while (same < shorter - from && base[base.length - 1 - same] === now[now.length - 1 - same]) same++;
  return { from, to: base.length - same, now: now.slice(from, now.length - same) };
}

/** The base with both changes in it, or null when they meet at the same place. */
function together(base: string[], mine: Change, theirs: Change): string | null {
  const mineFirst = mine.from < theirs.from || (mine.from === theirs.from && mine.to <= theirs.to);
  const [first, second] = mineFirst ? [mine, theirs] : [theirs, mine];
  const deletions = !first.now.length && !second.now.length; // what either side deleted stays gone, also where they overlap
  if (!deletions && (first.to > second.from || (first.to === second.from && !besides(base, first, second)))) return null;
  return [
    ...base.slice(0, first.from), ...first.now, ...base.slice(first.to, second.from), ...second.now, ...base.slice(Math.max(first.to, second.to)),
  ].join('');
}

/** Two changes side by side fit when one only deleted – but never so that the rest of a deleted row runs into another one. */
function besides(base: string[], first: Change, second: Change): boolean {
  if (first.now.length && second.now.length) return false;
  const deleted = first.now.length ? base.slice(second.from, second.to) : base.slice(first.from, first.to);
  const edge = first.now.length ? [deleted[0], first.now.at(-1)] : [deleted.at(-1), second.now[0]];
  return !deleted.some(breaks) || edge.some(breaks);
}

/** The rows of `text` that stand in none of the others: each row is a task of its own. */
function newRows(text: string, ...others: string[]): string {
  const known = new Set(others.flatMap((other) => other.split('\n').map((row) => row.trim())));
  return text.split('\n').filter((row) => row.trim() !== '' && !known.has(row.trim())).join('\n');
}

/** What `text` has behind `base`, or null when it does not start with it as whole words. */
function writtenOn(text: string, base: string): string | null {
  if (!text.startsWith(base)) return null;
  const rest = text.slice(base.length);
  return base === '' || /[ \n]$/.test(base) || /^([ \n]|$)/.test(rest) ? rest.replace(/^[ \n]+/, '') : null;
}

const holds = (whole: string, part: string): boolean => whole.startsWith(part) || `\n${whole}\n`.includes(`\n${part}\n`);

function mergeFiles<F extends { fileId: string }>(base: F[], mine: F[], theirs: F[]): F[] {
  const ids = (files: F[]): Set<string> => new Set(files.map((file) => file.fileId));
  const had = ids(base);
  const here = ids(mine);
  const there = ids(theirs);
  return [
    ...theirs.filter((file) => here.has(file.fileId) || !had.has(file.fileId)),
    ...mine.filter((file) => !there.has(file.fileId) && !had.has(file.fileId)),
  ];
}
