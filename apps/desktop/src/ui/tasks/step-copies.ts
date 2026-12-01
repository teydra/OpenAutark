// Apply close/removal events to embedded steps too: taking the live row out of the open store must not resurrect its old copy.
// Owns: updating only the affected task views. Never: loads or owns a task list.

import type { Signal } from '@preact/signals';
import { type Task, type TaskView } from '../../shared/model/tasks.ts';

export function syncStepCopies(list: Signal<TaskView[]>, id: string, finished?: Task): void {
  const before = list.peek();
  if (!before.some((task) => task.steps?.some((step) => step.id === id))) return;
  list.value = before.map((task) => {
    if (!task.steps?.some((step) => step.id === id)) return task;
    // The copy holds a Task, not a second TaskView with its own step list.
    const steps = task.steps.flatMap((step) => step.id !== id ? [step] : finished ? [finished] : []);
    return { ...task, steps, progress: { done: steps.filter((step) => step.status === 'done').length, total: steps.length } };
  });
}
