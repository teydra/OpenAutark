// The one tiny turn both connection tests send (accounts.test, accounts.try). It is a chat turn with little in it – the
// engine's own request with the account's auth, a system prompt, one message and, on an API endpoint, a tool – so a green
// test means the first chat message works: a model list alone passes keys that are then refused (10.12.2026, a promo
// key), and a model without tool use passes a turn without a tool. The engine's own output limit stays: a gateway that
// refuses a turn it cannot afford does so for the chat's limit, not for a lowered one.
// Owns: the request's content. Never: picks the account or model, dispatches, or reads the answer.

import type { EngineTurnInput } from '../engines/types.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { SYSTEM_ID, newId } from '../../shared/ids.ts';

export const TRY_SYSTEM = 'I am a connection check.';
export const TRY_INPUT = 'Reply with the single word OK.';
export const TRY_TIMEOUT_MS = 60_000;

const TOOL = { name: 'clock.now', description: 'Read the current time. Not needed to answer.', inputSchema: { type: 'object', properties: {} } };

export type TestTurn = Pick<EngineTurnInput, 'account' | 'model' | 'effort' | 'cwd' | 'signal' | 'onEvent' | 'beforeDispatch' | 'explain'>;

/** `tool`: an API endpoint's turn carries one, as every chat turn does there; a plan's CLI brings its own. */
export function testTurn(turn: TestTurn, now: number, tool: boolean): EngineTurnInput {
  let dispatched = false;
  const beforeDispatch = () => {
    if (dispatched) throw new WorkforceError('unavailable', 'The model asked to continue after the test message. The test stops after one request.');
    turn.beforeDispatch?.();
    dispatched = true;
  };
  return {
    ...turn, beforeDispatch, runId: newId('run', now), agentId: SYSTEM_ID,
    system: { stable: TRY_SYSTEM, volatile: '' }, input: [{ type: 'text', text: TRY_INPUT }],
    tools: tool ? [TOOL] : [], callTool: async () => ({ content: [{ type: 'text', text: 'No tools in this call.' }], isError: true }),
    readOnly: true,
  };
}
