// A line in the draft state (12.12.2026): what the Android bubble is still writing – one row of the task table from its first
// word to Send, synced like every task line (tasks.addLine {draft: true}). Words go in `notes` verbatim (the title is only the
// first line, shortened), the dictation pieces in `files` (the attachments every task line has – each fileId once, in order),
// its own facts in ledger.draft (shared/model/tasks.ts DraftMeta). It has no room, no owner to place and wakes nobody; every
// read for agents leaves it out (repo.ts DRAFT_HIDDEN, TaskService.get). ONE identity: the phone makes the task id at its first
// keystroke (shared/model/task-rank.ts isDraftTaskId) and sends it with every write and the Send, so any PC upserts the row under
// that id – a PC that has not synced the row makes it, and nothing forks; the row has no client key, no PC looks a draft up by
// anything else. An id that is taken by another writer's task or by a task that is no draft is refused. Send – the same call
// without `draft` (line.ts) – takes the row over: same id, same files, one wake; a call that finds the line sent already adds
// the files it brings the one way a late piece is added here (writeDraft).
// Owns: writing and reading that row. Never: wakes, places or posts anything, or deletes a file.

import { excerpt } from '../../shared/text/chat-names.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { isDraftTaskId } from '../../shared/model/task-rank.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { ORIGINS, type Origin } from '../../shared/model/origin.ts';
import { LINE_TEXT_MAX } from '../../shared/model/task-center.ts';
import type { DraftMeta, Task, TaskView } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import { TaskRepo } from './repo.ts';

/** One write of a draft line: what tasks.addLine {draft: true} carries (the files already resolved to stored attachments). */
export interface DraftWrite {
  clientId: string;
  /** The draft's task id, made by the phone (isDraftTaskId): the one identity of the row on every PC. */
  taskId: string;
  /** The whole words; undefined keeps the stored ones. */
  text?: string;
  attachments?: Attachment[];
  /** The writer's text version: an older one never overwrites newer words. */
  seq?: number;
  pieces?: number;
  open?: boolean;
  origin?: Origin;
}

/** `old` and `more` as one list: each fileId once, in the same order on every PC. */
export function mergeFiles(old: readonly Attachment[] | undefined, more: readonly Attachment[] | undefined): Attachment[] {
  const out = [...(old ?? [])];
  for (const file of more ?? []) if (!out.some((have) => have.fileId === file.fileId)) out.push(file);
  return out.sort((a, b) => a.fileId < b.fileId ? -1 : a.fileId > b.fileId ? 1 : 0);
}

/** The draft id a call names, checked: only the shape a phone makes (a 400 for any other). */
export function draftIdOf(taskId: string | undefined): string {
  if (!isDraftTaskId(taskId)) throw new WorkforceError('bad_request', 'A draft line needs the task id the phone made for it.');
  return taskId;
}

/** The row under draft id `taskId` – undefined when this PC has none (the writer makes it) –, which must be this writer's own draft line: any other row of that id is refused. */
export function draftRow(repo: TaskRepo, by: string, taskId: string): Task | undefined {
  const row = repo.get(taskId);
  if (row && (row.createdBy !== by || !row.ledger.draft)) throw new WorkforceError('conflict', 'That task id is not a draft line of yours.', { details: { taskId } });
  return row;
}

const titleOf = (text: string, files: readonly Attachment[]): string => excerpt(text.split(/\r?\n/).find((line) => line.trim())?.trim() || files[0]?.name || 'Draft', 120);

/**
 * Writes the draft line `input.taskId` of `by`: made at the first write on whichever PC it reaches, changed after. On a line that
 * was sent already only files are still added (a late audio piece: its writer deletes its copy once the answer lists it),
 * words and state stay. An older `seq` changes no words and no counters – only files it brings are added. A row that never got
 * words (made from files alone) claims no `seq`, so it never outranks the words another PC has (shared/model/task-rank.ts).
 */
export function writeDraft(s: Pick<RuntimeServices, 'db' | 'clock' | 'tasks'>, input: DraftWrite, by: string): TaskView {
  const repo = new TaskRepo(s.db);
  const taskId = draftIdOf(input.taskId);
  const emit = (task: Task): TaskView => (s.tasks as unknown as { emit(task: Task): TaskView }).emit(task);
  const row = draftRow(repo, by, taskId);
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
    clientId: input.clientId, seq: Math.max(newer && (input.text !== undefined || row?.notes) ? input.seq ?? 0 : 0, prev?.seq ?? 0), // the version of the words: a row without any claims none
    ...(pieces !== undefined ? { pieces } : {}), ...(open !== undefined ? { open } : {}),
  };
  if (row) {
    const next: Task = { ...row, notes: text, title: titleOf(text, files), files, ledger: { ...row.ledger, draft: meta }, rev: row.rev + 1, updatedAt: now };
    if (!repo.save(next, row.rev)) return writeDraft(s, input, by); // a write beat this one to the row: read it again (the version order decides)
    return emit(next);
  }
  const task: Task = {
    id: taskId, kind: 'todo', title: titleOf(text, files), notes: text, status: 'draft',
    assigneeKind: 'human', ...(isPersonId(by) ? { assigneeId: by } : {}), createdBy: by, priority: 0,
    ledger: { movedAt: now, draft: meta }, sort: now, rev: 0, createdAt: now, updatedAt: now,
    origin: input.origin ?? { ...ORIGINS.phone }, ...(files.length ? { files } : {}),
  };
  repo.insert(task);
  return emit(task);
}
