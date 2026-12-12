// Pure helpers behind the task card in a chat: status labels and progress text (04.12.2026: the step helpers went with\n// StepList – a task opens as the normal chat). The
// owner rules live in tasks/work-model.ts, the person's to-do helpers (widget icons, "Show as…") in tasks/todo-model.ts,
// the For-you time rules (the list clock's next change, the "Later" choices) in tasks/todo-time.ts – callers import
// each from its own module (no re-exports here).
// Owns: these rules (unit-tested in test/unit/ui/tasks-model.test.ts).
// Never: imports the store, rpc or the DOM – callers pass data in, so tests run in Node.

import type { TaskStatus } from '../../shared/model/tasks.ts';

/** The stored states; "Working" is a live run (TaskView.running), "Paused" a wait on the person (isPaused). An unknown state (a newer PC's) shows as it is. */
export const STATUS_LABELS: Record<TaskStatus, string> = { open: 'Open', waiting: 'Waiting', done: 'Done', dropped: 'Dropped', draft: 'Draft' };

// ------------------------------------------------------------------ progress

export function progressLabel(progress: { done: number; total: number }): string {
  return progress.total ? `${progress.done} of ${progress.total}` : '';
}

export function progressPercent(progress: { done: number; total: number }): number {
  return progress.total ? Math.round((Math.min(progress.done, progress.total) / progress.total) * 100) : 0;
}

