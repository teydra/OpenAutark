// Owns: what the one unsent task line is (T123, 19.12.2026: "one shared store for text and audio") – the same in the Tasks
// page's input and in the phone's bubble – and how two sides that both changed it come together: mergeDraft, from the state
// both last agreed on (`base`). Nobody's words or recordings are lost: what only one side changed is taken, what both wrote
// stands under each other, and a file goes only where a side that had it took it away (sent or removed).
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
}

/** A side's line as it should be, from the state it last agreed on ('' and 0: none). */
export interface SaveTaskDraft extends DraftState {
  text: string;
  attachments: Array<{ fileId: string; name?: string; durationMs?: number }>;
  /** This save's own id. */
  save: string;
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

export const mergeDraft = <F extends { fileId: string }>(base: DraftBody<F>, mine: DraftBody<F>, theirs: DraftBody<F>): DraftBody<F> => ({
  text: mergeText(base.text, mine.text, theirs.text),
  attachments: mergeFiles(base.attachments, mine.attachments, theirs.attachments),
});

function mergeText(base: string, mine: string, theirs: string): string {
  if (mine === base || mine === theirs) return theirs;
  if (theirs === base) return mine;
  const added = writtenOn(mine, base);
  const addedThere = writtenOn(theirs, base);
  // one side sent or cleared the shared words while the other wrote on: only what was written on is still unsent
  if (theirs === '') return added ?? mine;
  if (mine === '') return addedThere ?? theirs;
  if (holds(mine, theirs)) return mine;
  if (holds(theirs, mine)) return theirs;
  const own = addedThere === null ? mine : added ?? mine; // both wrote on behind the same words: those stand once
  return own === '' ? theirs : `${theirs}\n${own}`;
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
