// Beta, the chat as a tool call (agents/chat-tool.ts, CEO 20.12.2026): a chat.send with done: true ends a Claude Code turn
// without another model request, and so does a part's agents.split_tell with end (its text is its result)
// and a wake.me with sleep. Before the first user line the host registers a PostToolUse hook for the hub's chat tools
// through the control protocol (`initialize` with hooks – the CLI's own settings hooks stay off, --settings
// disableAllHooks); after each such call the CLI asks back with a `hook_callback`, and the answer `continue: false` ends the
// turn right there, any other answer lets it go on (lab 20.12.2026, CLI 2.1.352: one model request, the result after the
// tool's; the next line and a --resume read the session cleanly).
// Owns: what the hook watches and the answer to its callback (turn-hooks.ts registers it). Never: decides whether a send ends the turn
// (EngineTurnInput.ends) or reads another control request.

import { HUB_SERVER, isRecord, toWireName } from '../shared.ts';

const HOOK = 'chat_end';

/** The tools that can end a turn, directly and through tools.call, by the names the CLI gives the hub's tools. */
const MATCHERS = ['chat.send', 'agents.split_tell', 'wake.me', 'tools.call'].map((name) => `mcp__${HUB_SERVER}__${toWireName(name)}`);

/** The hook's PostToolUse entries for the turn's `initialize`. */
export const chatEndMatchers = (): Array<{ matcher: string; hookCallbackIds: string[] }> => MATCHERS.map((matcher) => ({ matcher, hookCallbackIds: [HOOK] }));

/**
 * The answer to the CLI's hook_callback for this hook, or undefined for any other message. `ends` (EngineTurnInput.ends)
 * is asked once per callback: true – a send of this call asked to end the turn – stops it.
 */
export function chatEndAnswer(message: unknown, ends: () => boolean): string | undefined {
  if (!isRecord(message) || message.type !== 'control_request' || !isRecord(message.request)) return undefined;
  const { request } = message;
  if (request.subtype !== 'hook_callback' || request.callback_id !== HOOK) return undefined;
  const response = ends() ? { continue: false, stopReason: 'sent' } : {};
  return `${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response } })}\n`;
}
