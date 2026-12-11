// Owns: the display title and validation of the stored model limit. Never: reads engine error text.
import type { Message } from '../../shared/model/chat.ts';
import type { TaskView } from '../../shared/model/tasks.ts';

export const MODEL_LIMIT_TITLE = 'This model is too small for this task';
/** 3.4.60: the chosen model did not run and the one that stood in was too small – the chosen one's reason is the news (meta.modelMissed). */
export const MODEL_MISSED_TITLE = 'The chosen model did not run';

/** Why the chosen model did not run (runtime agents/route-line.ts missedChoice), on a model-limit failure. */
export function modelMissedOf(message: Message): string | undefined {
  return modelLimitOf(message) && typeof message.meta.modelMissed === 'string' && message.meta.modelMissed ? message.meta.modelMissed : undefined;
}

/** The card's heading: "too small" only when the chosen model itself was too small. */
export function modelLimitTitle(message: Message): string {
  return modelMissedOf(message) ? MODEL_MISSED_TITLE : MODEL_LIMIT_TITLE;
}

export function modelLimitOf(message: Message): number | undefined {
  if (message.authorKind !== 'agent' || message.state !== 'failed') return undefined;
  const required = message.meta.modelContextRequired;
  return typeof required === 'number' && Number.isSafeInteger(required) && required > 0 ? required : undefined;
}

/** The room line "This model is too small for this task" (or MODEL_MISSED_TITLE): an open, idle agent task whose latest line is its own model-limit failure.
 *  A pending permission ask is the task's current state and wins over that old line (#478 merged with the model-limit line). */
export function modelLimitLine(task: Pick<TaskView, 'status' | 'running' | 'waitingOn' | 'assigneeKind' | 'assigneeId'>, latest: Message | undefined, asking: boolean): string | undefined {
  if (asking || task.status !== 'open' || task.running || task.waitingOn || task.assigneeKind !== 'agent') return undefined;
  return latest && latest.authorId === task.assigneeId && modelLimitOf(latest) ? modelLimitTitle(latest) : undefined;
}
