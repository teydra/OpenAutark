// A line in the draft state (12.12.2026): what the Android bubble is still writing – one row of the task table from its first
// word to Send, synced like every task line (tasks.addLine {draft: true}). Words go in `notes` verbatim (the title is only the
// first line, shortened), the dictation pieces in `files` (the attachments every task line has – each fileId once, in order),
// its own facts in ledger.draft (shared/model/tasks.ts DraftMeta). It has no room, no owner to place and wakes nobody; every
// read for agents leaves it out (repo.ts DRAFT_HIDDEN). The line's key is the one line 0 of its Send has (`qt:<by>:<clientId>:0`),
// so Send – the same call without `draft` (quick.ts) – takes this row over: same id, same files, one wake. A Send through a PC
// that has no row yet makes the line under the draft's id (namedId) – a draft write through such a PC the same, so no second draft row forks; the sync then lets the sent row win over the draft row (tables.ts tasks).
// Owns: writing and reading that row. Never: wakes, places or posts anything, or deletes a file.

import { excerpt } from '../../shared/text/chat-names.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { ORIGINS, type Origin } from '../../shared/model/origin.ts';
import { LINE_TEXT_MAX } from '../../shared/model/task-center.ts';
import type { DraftMeta, Task, TaskView } from '../../shared/model/tasks.ts';
import { syncedId } from '../numbers/index.ts';
import { isId } from '../../shared/ids.ts';
import { parseStamp } from '../../shared/stamp.ts';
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

/**
 * The id a Send names that this PC has no row for yet (the draft was written through another PC and its row has not synced
 * here): the sent line is made under that same id, so the row that syncs in later is this line, never a second task. Only an id
 * a PC of this writer could have made – a stamp of the writer's own user (or of this device's user, a member's own PC), or an
 * old-shape task id – and only while no row of that id is here (a row that is here is `findLine`'s).
 */
export function namedId(s: Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'numbers'>>, by: string, input: Pick<DraftWrite, 'clientId' | 'taskId'>): string | undefined {
  const id = input.taskId;
  if (!id || new TaskRepo(s.db).get(id)) return undefined;
  const stamp = parseStamp(id);
  if (!stamp) return isId(id, 'task') ? id : undefined;
  const numbers = s.numbers;
  const mine = [numbers?.userOf(by)?.n, numbers?.self()?.user];
  return mine.includes(stamp.user) ? id : undefined;
}

const titleOf = (text: string, files: readonly Attachment[]): string => excerpt(text.split(/\r?\n/).find((line) => line.trim())?.trim() || files[0]?.name || 'Draft', 120);

/**
 * Writes the draft line `input.clientId` of `by`: made at the first write, changed after. On a line that was sent already
 * only files are still added (a late audio piece: its writer deletes its copy once this answers), words and state stay.
 * A write naming a `taskId` this PC has no row of yet makes the row under that id (namedId); two draft rows of one id merge in the sync (tables.ts tasks).
 * An older `seq` changes no words and no counters – only files it brings are added. A row that never got words (made from
 * files alone) claims no `seq`, so it never outranks the words another PC has.
 */
export function writeDraft(s: Pick<RuntimeServices, 'db' | 'clock' | 'tasks'> & Partial<Pick<RuntimeServices, 'numbers'>>, input: DraftWrite, by: string): TaskView {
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
    clientId: input.clientId, seq: Math.max(newer && (input.text !== undefined || row?.notes) ? input.seq ?? 0 : 0, prev?.seq ?? 0), // the version of the words: a row without any claims none
    ...(pieces !== undefined ? { pieces } : {}), ...(open !== undefined ? { open } : {}),
  };
  if (row) {
    const next: Task = { ...row, notes: text, title: titleOf(text, files), files, ledger: { ...row.ledger, draft: meta }, rev: row.rev + 1, updatedAt: now };
    if (!repo.save(next, row.rev)) return writeDraft(s, input, by); // a write beat this one to the row: read it again (the version order decides)
    return emit(next);
  }
  const task: Task = {
    id: namedId(s, by, input) ?? syncedId(s.db, 'task', now, by), kind: 'todo', title: titleOf(text, files), notes: text, status: 'draft',
    assigneeKind: 'human', ...(isPersonId(by) ? { assigneeId: by } : {}), createdBy: by, priority: 0,
    ledger: { movedAt: now, draft: meta }, sort: now, rev: 0, createdAt: now, updatedAt: now,
    origin: input.origin ?? { ...ORIGINS.phone }, ...(files.length ? { files } : {}),
  };
  repo.insert(task, key);
  return emit(task);
}
