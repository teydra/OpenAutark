// The time with each request of a Claude Code turn: the CLI asks its host once all tools of a step are done (PostToolBatch, its
// own ones too) and puts the answer behind their results as a system message of its own, right before the next request
// (2.1.358: once per step also with parallel or failed tools, 1–2 ms, about 10 tokens; nothing before it changes).
// Owns: the hook's entry and its answer (turn-hooks.ts registers it). Never: changes a tool's result.

import { isRecord } from '../shared.ts';

const HOOK = 'clock';

/** The hook's PostToolBatch entry for the turn's `initialize`. */
export const clockMatchers = (): Array<{ hookCallbackIds: string[] }> => [{ hookCallbackIds: [HOOK] }];

/** The answer to the CLI's hook_callback for this hook, or undefined for any other message. */
export function clockAnswer(message: unknown, clock: () => string): string | undefined {
  if (!isRecord(message) || message.type !== 'control_request' || !isRecord(message.request)) return undefined;
  if (message.request.subtype !== 'hook_callback' || message.request.callback_id !== HOOK) return undefined;
  const response = { hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: clock() } };
  return `${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response } })}\n`;
}
