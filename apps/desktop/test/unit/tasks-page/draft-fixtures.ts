// A draft line as the PC lists it (tasks.list status draft), for the draft card's tests.
// Owns: the fixture. Never: asserts.

import type { Task } from '../../../src/shared/model/tasks.ts';

export const NOW = 10_000_000;
export const piece = (n: number) => ({ fileId: String(n).repeat(64), name: `part-${n}.m4a`, mime: 'audio/mp4', size: 10 });

export function draftTask(over: Partial<Task> & { draft?: Record<string, unknown> } = {}): Task {
  const { draft, ...rest } = over;
  return {
    id: 'task_draft0001', kind: 'todo', title: 'First line', notes: 'First line\nSecond line', status: 'draft', assigneeKind: 'human', createdBy: 'human',
    priority: 0, ledger: { draft: { clientId: 'bub_1', seq: 3, open: false, ...draft } }, sort: 0, rev: 1, createdAt: NOW - 5000, updatedAt: NOW - 1000, ...rest,
  } as unknown as Task;
}
