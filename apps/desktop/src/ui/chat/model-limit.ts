// Owns: the display title and validation of the stored model limit. Never: reads engine error text.
import type { Message } from '../../shared/model/chat.ts';
import type { ModelInfo } from '../../shared/model/providers.ts';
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

/**
 * The card's main line with its numbers ("gemma3:1b has 32,768 tokens, this task needs about 50,880"): the task's size is the card's own
 * (meta.modelContextRequired, the number its Details line has), the window is the catalog's (caps.contextTokens, what the picker filters by).
 * Nothing about the window when the catalog does not know it; nothing when the card's news is a model that did not run.
 */
export function sizeLine(message: Message, all: readonly Pick<ModelInfo, 'id' | 'name' | 'caps'>[]): string | undefined {
  const required = modelLimitOf(message);
  if (!required || modelMissedOf(message)) return undefined;
  const model = all.find((entry) => entry.id === message.meta.modelContextRejected);
  const held = model?.caps.contextTokens;
  const needs = `this task needs about ${required.toLocaleString('en-US')}`;
  return model && held ? `${model.name} has ${held.toLocaleString('en-US')} tokens, ${needs}.` : `${needs[0].toUpperCase()}${needs.slice(1)} tokens.`;
}

/** The ids of "too small" cards that a newer one from the same agent has replaced (messages oldest first): their Retry has nothing new to try. */
export function supersededCards(messages: readonly Message[]): Set<string> {
  const newest = new Map<string, string>();
  for (const message of messages) if (modelLimitOf(message)) newest.set(message.authorId, message.id);
  return new Set(messages.filter((message) => modelLimitOf(message) && newest.get(message.authorId) !== message.id).map((message) => message.id));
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
