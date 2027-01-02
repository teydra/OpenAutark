// The hooks a Claude Code turn runs with, registered in one `initialize` before its first user line: the CLI takes only one
// (its own settings hooks stay off, --settings disableAllHooks; a host's callbacks run all the same, 2.1.358). Each asks back
// as a `hook_callback` on the turn's stream.
// Owns: that line. Never: answers a callback (chat-end.ts, live-hook.ts, clock.ts do).

import { chatEndMatchers } from './chat-end.ts';
import { clockMatchers } from './clock.ts';
import type { LiveHook } from './live-hook.ts';

/** The init request's id: its control_response matches no set_model ask (turns.ts answered) and changes nothing. */
const TURN_HOOKS = 'turn_hooks_init';

/** The line for this turn, or undefined when it needs no hook: `ends` – a sent message can end it; `live` – its live text goes as a system message; `clock` – the time goes with its tool results. */
export function hooksInit(ends: boolean, live: LiveHook | undefined, clock = false): string | undefined {
  const hooks = { ...(ends ? { PostToolUse: chatEndMatchers() } : {}), ...(live ? { UserPromptSubmit: live.matchers() } : {}), ...(clock ? { PostToolBatch: clockMatchers() } : {}) };
  if (!Object.keys(hooks).length) return undefined;
  return `${JSON.stringify({ type: 'control_request', request_id: TURN_HOOKS, request: { subtype: 'initialize', hooks } })}\n`;
}
