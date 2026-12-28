// The owner's one unsent task line (T123, 19.12.2026): the Tasks page's input and the phone's bubble keep their text and
// recordings here, so a crash, a closed window or a failed transcription on one side leaves them on the other. A save names
// the state it was made from; when the line changed since, nothing is overwritten – the caller gets it as it is, merges
// (shared/model/task-draft.ts mergeDraft) and saves again. Its kv row counts as a use of its files (files/references.ts).
// Words a side only carried over from another PC, and that left the line here before, go again at once (draft-gone.ts).
// Owns: that row ('ui'/'taskDraft'), its revision and the event that it changed (ids only – a side that cares reads it).
// Never: merges, makes a task of it, or is reachable for a person of the organisation (their line stays in their browser).

import { newId } from '../../shared/ids.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import type { DraftBody, DraftState, SaveTaskDraft, SaveTaskDraftResult, TaskDraft } from '../../shared/model/task-draft.ts';
import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';
import { rememberGone, withoutGone } from './draft-gone.ts';

const ROW = { ns: 'ui', key: 'taskDraft' } as const;

export function taskDraft(s: Pick<RuntimeServices, 'db'>): TaskDraft {
  return new KvRepo(s.db).get<TaskDraft>(ROW.ns, ROW.key) ?? { store: '', rev: 0, text: '', attachments: [] };
}

/** `attachments`: the files of the line this PC has; `missing`: the ids of those it does not. */
export function saveTaskDraft(
  s: Pick<RuntimeServices, 'db' | 'bus' | 'clock'>, line: Omit<SaveTaskDraft, 'attachments'> & { attachments: Attachment[] }, missing: string[] = [],
): SaveTaskDraftResult {
  const now = taskDraft(s);
  const saved = ({ store, rev }: DraftState): SaveTaskDraftResult => ({ saved: true, store, rev, ...(missing.length ? { missing } : {}) });
  if (now.text === line.text && idsOf(now.attachments) === idsOf(line.attachments)) return saved(now);
  if (line.store !== now.store || line.rev !== now.rev) return { saved: false, ...now };
  const write = (rev: number, { text, attachments }: DraftBody<Attachment>, save: string): TaskDraft => {
    const next: TaskDraft = { store, rev, text, attachments, save };
    new KvRepo(s.db).set(ROW.ns, ROW.key, next, s.clock.now());
    s.bus.emit('task.draft', { store, rev, save });
    return next;
  };
  const store = now.store || newId('line');
  const left = line.carried ? withoutGone(s, line, now) : undefined;
  rememberGone(s, now, line);
  const next = write(now.rev + 1, line, line.save);
  if (left) write(next.rev + 1, left, newId('line')); // the saver agreed on its line first, and then hears it changed
  return saved(next);
}

const idsOf = (files: Attachment[]): string => files.map((file) => file.fileId).join(' ');
