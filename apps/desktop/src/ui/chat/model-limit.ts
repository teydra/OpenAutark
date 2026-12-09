// Owns: the display title and compatibility with saved Ollama failures. Never: parses other engine errors.
import type { Message } from '../../shared/model/chat.ts';

export const MODEL_LIMIT_TITLE = 'This model is too small for this task';

/** 0.3.42 saved only the display text. Keep its failure actionable after upgrading. */
const OLD_OLLAMA_LIMIT = /^This turn needs about (\d+) tokens including room for the answer; .+'s maximum context is \d+\. Choose a model with a larger context window\.$/;

export function modelLimitOf(message: Message): number | undefined {
  if (message.authorKind !== 'agent' || message.state !== 'failed') return undefined;
  const required = message.meta.modelContextRequired ?? Number(message.meta.error?.match(OLD_OLLAMA_LIMIT)?.[1]);
  return Number.isSafeInteger(required) && required > 0 ? required : undefined;
}
