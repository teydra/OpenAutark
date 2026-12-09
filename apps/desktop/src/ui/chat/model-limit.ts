// Owns: the display title and validation of the stored model limit. Never: reads engine error text.
import type { Message } from '../../shared/model/chat.ts';

export const MODEL_LIMIT_TITLE = 'This model is too small for this task';

export function modelLimitOf(message: Message): number | undefined {
  if (message.authorKind !== 'agent' || message.state !== 'failed') return undefined;
  const required = message.meta.modelContextRequired;
  return typeof required === 'number' && Number.isSafeInteger(required) && required > 0 ? required : undefined;
}
