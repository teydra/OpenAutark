// A line in the draft state (12.12.2026): what the Android bubble is still writing – one row of the task table from its first
// word to Send, synced like every task line (tasks.addLine {draft: true}). Words go in `notes` verbatim (the title is only the
// first line, shortened), the dictation pieces in `files` (the attachments every task line has – each fileId once, in order),
// its own facts in ledger.draft (shared/model/tasks.ts DraftMeta). It has no room, no owner to place and wakes nobody; every
// read for agents leaves it out (repo.ts DRAFT_HIDDEN). The line's key is the one line 0 of its Send has (`qt:<by>:<clientId>:0`),
// so Send – the same call without `draft` (quick.ts) – takes this row over: same id, same files, one wake.
// Owns: writing and reading that row. Never: wakes, places or posts anything, or deletes a file.

import { excerpt } from '../../shared/text/chat-names.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { ORIGINS, type Origin } from '../../shared/model/origin.ts';
import { LINE_TEXT_MAX } from '../../shared/model/task-center.ts';
import type { DraftMeta, Task, TaskView } from '../../shared/model/tasks.ts';
import { syncedId } from '../numbers/index.ts';
import type { RuntimeServices } from '../contracts.ts';
import { TaskRepo } from './repo.ts';

/** One write of a draft line: what tasks.addLine {draft: true} carries (the files already resolved to stored attachments). */
export interface DraftWrite {
  clientId: string;
  /** The draft's task id (the first write answered it): finds the row on any PC; `clientId` alone only on the PC that made it. */
  taskId?: string;
  /** The whole words; undefined keeps the stored ones. */
  text?: string;
  attachments?: Attachment[];
  /** The writer's text version: an older one never overwrites newer words. */
  seq?: number;
  pieces?: number;
  open?: boolean;
  origin?: Origin;
}

/** The key under which a draft – and later its sent line – stands (line 0 of the send, quick.ts). */
export const draftKey = (by: string, clientId: string): string => `qt:${by}:${clientId}:0`;

/** `old` and `more` as one list: each fileId once, the old ones first (the order the pieces came in). */
export function mergeFiles(old: readonly Attachment[] | undefined, more: readonly Attachment[] | undefined): Attachment[] {
  const out = [...(old ?? [])];
  for (const file of more ?? []) if (!out.some((have) => have.fileId === file.fileId)) out.push(file);
  return out;
}

/**
 * The line `input` names: the row with `taskId` (it syncs, so every linked PC has it; it must be this writer's own line whose
 * draft clientId matches), else the row under the PC's own key (the one that made it). A sent line is returned as it stands.
 */
export function findLine(repo: TaskRepo, by: string, input: Pick<DraftWrite, 'clientId' | 'taskId'>): Task | undefined {
  const byId = input.taskId ? repo.get(input.taskId) : undefined;
  if (byId && byId.createdBy === by && byId.ledger.draft?.clientId === input.clientId) return byId;
  return repo.byClientId(draftKey(by, input.clientId));
}

const titleOf = (text: string, files: readonly Attachment[]): string => excerpt(text.split(/\r?\n/).find((line) => line.trim())?.trim() || files[0]?.name || 'Draft', 120);

/**
 * Writes the draft line `input.clientId` of `by`: made at the first write, changed after. On a line that was sent already
 * only files are still added (a late audio piece: its writer deletes its copy once this answers), words and state stay.
 * An older `seq` changes no words and no counters – only files it brings are added.
 */
export function writeDraft(s: Pick<RuntimeServices, 'db' | 'clock' | 'tasks'>, input: DraftWrite, by: string): TaskView {
  const repo = new TaskRepo(s.db);
  const key = draftKey(by, input.clientId);
  const emit = (task: Task): TaskView => (s.tasks as unknown as { emit(task: Task): TaskView }).emit(task);
  const row = findLine(repo, by, input);
  if (row && row.status !== 'draft') {
    const all = mergeFiles(row.files, input.attachments);
    if (all.length === (row.files?.length ?? 0)) return s.tasks.get(row.id) ?? (row as TaskView);
    const next: Task = { ...row, files: all, rev: row.rev + 1, updatedAt: s.clock.now() };
    return repo.save(next, row.rev) ? emit(next) : writeDraft(s, input, by);
  }
  if (input.text !== undefined && input.text.length > LINE_TEXT_MAX) throw new WorkforceError('bad_request', 'That is too long for one task.');
  const now = s.clock.now();
  const files = mergeFiles(row?.files, input.attachments);
  const newer = !row || input.seq === undefined || input.seq >= (row.ledger.draft?.seq ?? 0);
  const text = newer && input.text !== undefined ? input.text : row?.notes ?? '';
  const prev = row?.ledger.draft;
  const pieces = (newer ? input.pieces : undefined) ?? prev?.pieces;
  const open = (newer ? input.open : undefined) ?? prev?.open;
  const meta: DraftMeta = {
    clientId: input.clientId, seq: Math.max(newer ? input.seq ?? 0 : 0, prev?.seq ?? 0),
    ...(pieces !== undefined ? { pieces } : {}), ...(open !== undefined ? { open } : {}),
  };
  if (row) {
    const next: Task = { ...row, notes: text, title: titleOf(text, files), files, ledger: { ...row.ledger, draft: meta }, rev: row.rev + 1, updatedAt: now };
    if (!repo.save(next, row.rev)) return writeDraft(s, input, by); // a write beat this one to the row: read it again (the version order decides)
    return emit(next);
  }
  const task: Task = {
    id: syncedId(s.db, 'task', now, by), kind: 'todo', title: titleOf(text, files), notes: text, status: 'draft',
    assigneeKind: 'human', ...(isPersonId(by) ? { assigneeId: by } : {}), createdBy: by, priority: 0,
    ledger: { movedAt: now, draft: meta }, sort: now, rev: 0, createdAt: now, updatedAt: now,
    origin: input.origin ?? { ...ORIGINS.phone }, ...(files.length ? { files } : {}),
  };
  repo.insert(task, key);
  return emit(task);
}
