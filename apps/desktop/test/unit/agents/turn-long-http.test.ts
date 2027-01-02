// The direct HTTP engines (engines/http/base.ts) have no cap on a turn's tool calls: a long turn goes on until the model is
// done (02.01.2027; once it stopped at 40 calls, later at 400).
// Owns: these assertions only – a real OpenAiEngine against a loopback server inside runAttempt. Never: a real model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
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

/** One attempt whose engine is the real OpenAI HTTP engine; the model asks for one tool call per request, `calls` times. */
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

test('http engine: a turn of 450 tool calls ends done', { timeout: 60_000 }, async () => {
  const { result, ran } = await httpAttempt(450);
  assert.equal(result.result.stop, 'done', JSON.stringify(result.result.error));
  assert.equal(ran, 450);
  assert.equal(result.toolCalls, 450);
});
