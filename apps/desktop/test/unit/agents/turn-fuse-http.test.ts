// 16.12.2026 (round 13): the direct HTTP engines have no tool-call cap of their own – the one fuse (agents/stall-watch.ts
// TOOL_CALL_FUSE) governs them as every engine: past it a failed run (budget_exceeded), never retried by itself; a long
// honest turn under it ends done. Before, engines/http/base.ts stopped at 40 calls with code 'internal' (healsItself: retried).
// Owns: these assertions only – a real OpenAiEngine against a loopback server inside runAttempt. Never: a real model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import { TOOL_CALL_FUSE } from '../../../src/runtime/agents/stall-watch.ts';
import { healsItself } from '../../../src/runtime/agents/outages.ts';
import { OpenAiEngine } from '../../../src/runtime/engines/http/openai.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import type { TurnPlan } from '../../../src/runtime/agents/turn-types.ts';
import type { EngineTurnInput } from '../../../src/runtime/engines/types.ts';
import { account } from '../engines/fakes.ts';
import { serve, sendSse } from '../engines/http-fixture.ts';
import { setup } from './fixture.ts';

const completed = (output: unknown[]) => ({ type: 'response.completed', response: { id: 'resp', status: 'completed', output, usage: { input_tokens: 2, output_tokens: 1 } } });
const call = (i: number) => ({ type: 'function_call', id: `fc_${i}`, call_id: `c${i}`, name: 'tasks__create', arguments: JSON.stringify({ title: `t${i}` }) });
const answer = { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done.' }] };

/** One attempt whose engine is the real OpenAI HTTP engine; the model asks for one tool call per request, `calls` times (Infinity: never stops). */
async function httpAttempt(calls: number) {
  const server = await serve((_req, res, index) => sendSse(res, [completed(index < calls ? [call(index)] : [answer])]));
  try {
    const h = setup();
    Object.assign(h.services, { runs: { list: () => [], start: () => {}, finish: () => {}, updateItem: () => {}, item: () => ({ id: 'ri' }) } });
    let ran = 0;
    h.state.script = (input: EngineTurnInput) => new OpenAiEngine({ apiKey: async () => 'dummy-eval-key' }).run({
      ...input,
      account: account({ provider: 'openai', auth: 'api', baseUrl: `${server.url}/v1` }),
      model: 'gpt-test',
      tools: [{ name: 'tasks.create', description: 'Create a task', inputSchema: { type: 'object', properties: { title: { type: 'string' } } } }],
      callTool: async () => { ran++; return { content: [{ type: 'text', text: 'ok' }] }; },
    } as EngineTurnInput);
    const plan = { agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, thread: 'main', memberCursor: 0, focus: '' } as unknown as TurnPlan;
    const result = await runAttempt(h.services, plan, h.routed(), h.request(), undefined);
    return { result, ran, requests: server.requests.length };
  } finally {
    await server.close();
  }
}

test('http engine: past the shared fuse the turn ends budget_exceeded, not retried by itself', { timeout: 60_000 }, async () => {
  const { result, ran, requests } = await httpAttempt(Infinity);
  assert.equal(result.result.stop, 'error');
  assert.equal(result.result.error?.code, 'budget_exceeded');
  assert.equal(healsItself(result.result.error), false, 'the person continues it with Retry – no automatic loop');
  assert.equal(result.toolCalls, TOOL_CALL_FUSE + 1);
  assert.ok(ran <= TOOL_CALL_FUSE + 1 && requests <= TOOL_CALL_FUSE + 2, `the engine stopped at the cut (${ran} calls, ${requests} requests)`);
});

test('http engine: a long honest turn far past the old 40-call cap ends done', { timeout: 60_000 }, async () => {
  const { result, ran } = await httpAttempt(150);
  assert.equal(result.result.stop, 'done', JSON.stringify(result.result.error));
  assert.equal(ran, 150);
  assert.equal(result.toolCalls, 150);
});
