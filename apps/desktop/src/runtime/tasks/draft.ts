// The unsent task line the Tasks page and the phone's bubble shared from 19.12. to 29.12.2026 (shared/model/task-draft.ts). Unsent
// text now stays on the device it is written on; a line that stood here then may be the only copy, so it stays until somebody
// sends, deletes or takes it back. Its kv row counts as a use of its files (files/references.ts), and so does the memory of
// files that left it: a recording may still be on its way into the task.
// Owns: that row ('ui'/'taskDraft'), its revision and the event that it changed (ids only – a side that cares reads it).
// Never: takes new words, makes a task of it, or is reachable for a person of the organisation.

import type { Attachment } from '../../shared/model/chat.ts';
import type { SaveTaskDraft, SaveTaskDraftResult, TaskDraft } from '../../shared/model/task-draft.ts';
import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';

const ROW = { ns: 'ui', key: 'taskDraft' } as const;
/** The file ids that left the row, the newest (older entries are fingerprints of rows, from before 29.12.2026). */
const GONE = { ns: 'ui', key: 'taskDraftGone', kept: 1_000 } as const;

export function taskDraft(s: Pick<RuntimeServices, 'db'>): TaskDraft {
  return new KvRepo(s.db).get<TaskDraft>(ROW.ns, ROW.key) ?? { store: '', rev: 0, text: '', attachments: [] };
}

/** Empties the line. undefined: refused, it takes no words; what stands there already is agreed (a phone's answer got lost). */
export function saveTaskDraft(s: Pick<RuntimeServices, 'db' | 'bus' | 'clock'>, line: SaveTaskDraft): SaveTaskDraftResult | undefined {
  const now = taskDraft(s);
  if (now.text === line.text && idsOf(now.attachments) === idsOf(line.attachments)) return { saved: true, store: now.store, rev: now.rev };
  if (line.text || line.attachments.length) return undefined;
  if (line.store !== now.store || line.rev !== now.rev) return { saved: false, ...now };
  const next: TaskDraft = { store: now.store, rev: now.rev + 1, text: '', attachments: [], save: line.save };
  keepUsed(s, now.attachments);
  new KvRepo(s.db).set(ROW.ns, ROW.key, next, s.clock.now());
  s.bus.emit('task.draft', { store: next.store, rev: next.rev, save: line.save });
  return { saved: true, store: next.store, rev: next.rev };
}

function keepUsed(s: Pick<RuntimeServices, 'db' | 'clock'>, files: Attachment[]): void {
  if (!files.length) return;
  const kv = new KvRepo(s.db);
  const ids = files.map((file) => file.fileId);
  kv.set(GONE.ns, GONE.key, [...ids, ...(kv.get<string[]>(GONE.ns, GONE.key) ?? []).filter((id) => !ids.includes(id))].slice(0, GONE.kept), s.clock.now());
}

const idsOf = (files: Array<{ fileId: string }>): string => files.map((file) => file.fileId).join(' ');
