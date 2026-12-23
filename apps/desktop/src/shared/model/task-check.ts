// The Tasks row's single check. The desktop sends the displayed revision and occurrence.
// The runtime derives the answer from the stored row with the same rule the UI uses.
// Owns: the todos.tickDesktop contract and the checkbox answer rule. Never: I/O or status changes.

import { appWidgetOf } from '../blocks/app-todo.ts';
import { isFinished, type Task, type TaskView } from './tasks.ts';

/** Explicit nulls distinguish an unscheduled or one-off row from an incomplete request. */
export function tickRow(task: Task) {
  const { repeat, repeatFrom, doneCount } = task.ledger;
  return { id: task.id, rev: task.rev, at: task.at ?? null, repeat: repeat ?? null, repeatFrom: repeatFrom ?? null, doneCount: doneCount ?? 0 };
}

export type DesktopTick = ReturnType<typeof tickRow> & { clientId: string };

declare module '../api/methods.ts' {
  interface Methods {
    'todos.tickDesktop': { params: DesktopTick; result: TaskView };
  }
}

/** What the row's check answers; `answer` undefined = a plain "Done". */
export interface CheckAnswer { answer?: unknown }

/** The answer a single tick gives this to-do, or undefined when only its widget can finish it. */
export function checkAnswer(task: Pick<Task, 'assigneeKind' | 'createdBy' | 'widget' | 'status'>): CheckAnswer | undefined {
  if (task.assigneeKind !== 'human' || isFinished(task.status) || appWidgetOf(task.widget)) return undefined;
  const widget = task.widget;
  switch (widget?.type) {
    case undefined: return {};
    case 'confirm': return { answer: { done: true } };
    case 'timer': return { answer: { event: 'done' } };
    case 'checklist': {
      const items = Array.isArray(widget.items) ? widget.items : [];
      const texts = items.map((item: unknown) => (typeof item === 'string' ? item : typeof (item as { text?: unknown })?.text === 'string' ? (item as { text: string }).text : '')).filter(Boolean);
      return { answer: { checked: texts, open: [] } };
    }
    default: return undefined;
  }
}
