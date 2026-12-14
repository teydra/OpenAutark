// The "Recording interrupted" card's facts (12.12.2026, Vera's design B): a draft line is the Android bubble's text, kept on the
// PC as a task line in the 'draft' state with its audio pieces as the task's files. A draft whose bubble is closed (or that no
// writer touched for DRAFT_IDLE_MS) is shown on the Tasks page as this card, with Continue and Delete. These are its pure parts:
// which drafts show (shared/model/tasks.ts isInterruptedDraft – the one test), the preview, the character and piece counts,
// and what Continue puts into the page's line.
// Owns: these rules (unit-tested in test/unit/tasks-page/draft-model.test.ts). Never: imports the store, rpc or the DOM.

import { oneLine } from '../../shared/blocks/answer-text.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { isInterruptedDraft, type Task } from '../../shared/model/tasks.ts';

/** How much of the text the card previews (the whole text is one tap away: Continue). */
export const DRAFT_PREVIEW_CHARS = 280;

/** The drafts the card shows now, the newest write first. */
export function interruptedDrafts(tasks: Iterable<Task>, now: number): Task[] {
  return [...tasks].filter((task) => isInterruptedDraft(task, now)).sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1));
}

/** The first lines of what was written, joined by ·; '' for a draft with no text (only audio so far). */
export function draftPreview(task: Pick<Task, 'notes'>): string {
  return oneLine(task.notes, DRAFT_PREVIEW_CHARS);
}

/** "1,234 characters" – the whole text's length, not the preview's. */
export function draftChars(task: Pick<Task, 'notes'>): string {
  const n = task.notes.length;
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'character' : 'characters'}`;
}

/** The audio pieces on the PC: "7 audio pieces saved", or "12/30 audio pieces on the PC" while the phone still sends the rest. '' when none and none expected. */
export function draftPieces(task: Pick<Task, 'files' | 'ledger'>): string {
  const have = task.files?.length ?? 0;
  const expected = task.ledger.draft?.pieces ?? 0;
  if (expected > have) return `${have}/${expected} audio pieces on the PC`;
  if (!have) return '';
  return `${have} audio ${have === 1 ? 'piece' : 'pieces'} saved`;
}

/** What Continue gives the page's line: the draft (its row id and the writer's clientId – the send's key), its text and its audio pieces. */
export interface DraftContinue { id: string; clientId: string; text: string; files: Attachment[] }

export function draftContinue(task: Pick<Task, 'id' | 'notes' | 'files' | 'ledger'>): DraftContinue | undefined {
  const clientId = task.ledger.draft?.clientId;
  return clientId ? { id: task.id, clientId, text: task.notes, files: [...(task.files ?? [])] } : undefined;
}

/**
 * The tasks.addLine fields that turn the draft into the line (no `draft` flag: the runtime finds the row by its task id, which every linked PC has; the clientId must match – the same
 * path the bubble's Send uses –, keeps its pieces and wakes once). The ONE place that names the draft in a send. `files`: the
 * ones the person added now – the draft's own pieces are the row's already and are not sent again.
 */
export function draftSendFields(draft: { id: string; clientId: string; pieces: readonly string[] }, files: readonly Attachment[]): { clientId: string; taskId: string; files: Attachment[] } {
  return { clientId: draft.clientId, taskId: draft.id, files: files.filter((file) => !draft.pieces.includes(file.fileId)) };
}
