// The time with every request of a turn: taken when a tool's result goes back, behind the results, never in them. Claude Code
// through its hook, our own tool loop behind the results; an engine that cannot gets it from the hub. Codex: codex-code-mode.test.ts.
// Owns: these assertions only. Never: real engines or the network beyond loopback.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runClock } from '../../../src/runtime/context/time.ts';
import { AnthropicEngine } from '../../../src/runtime/engines/http/anthropic.ts';
import { Mcp } from '../../../src/runtime/mcp/hub.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { claudeAccount, claudeSetup } from './claude-fixture.ts';
import { sendSse, serve } from './http-fixture.ts';
import { account, turnInput } from './fakes.ts';

/** A clock that a tool moves: what the model reads must be the time after the tool. */
const moving = () => { const at = { text: '14:02' }; return { at, clock: () => at.text }; };

test('runClock: only the time, the date once when the day changes', () => {
  let now = Date.UTC(2027, 0, 2, 22, 58);
  const clock = runClock(() => now, () => 'Europe/Vienna');
  assert.equal(clock(), '23:58');
  now += 4 * 60_000;
  assert.equal(clock(), 'Sun 3 Jan, 00:02');
  assert.equal(clock(), '00:02');
});

test('Claude Code: its hook after a step\'s tools gets the time of that moment', async () => {
  const { at, clock } = moving();
  const { engine, cli } = claudeSetup({
    exit: false,
    turn: ({ child }, session) => {
      child.onLine = (message: any) => {
        if (message?.type !== 'control_response') return;
        child.send({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', session_id: session });
        setImmediate(() => child.exit(0));
      };
      at.text = '14:09'; // the tools ran for seven minutes
      return [{ type: 'control_request', request_id: 'cb', request: { subtype: 'hook_callback', callback_id: 'clock', input: {} } }];
    },
  });
  assert.equal((await engine.run(turnInput({ account: claudeAccount(), clock }).input)).stop, 'done');
  const lines = cli.of('turn')[0]!.child.lines as any[];
  assert.deepEqual(lines.find((line) => line.type === 'control_request').request.hooks, { PostToolBatch: [{ hookCallbackIds: ['clock'] }] });
  assert.deepEqual(lines.find((line) => line.type === 'control_response').response.response, { hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: '14:09' } });
});

test('our own tool loop: the time stands behind the results in the next request, the result itself stays as it was', async (t) => {
  const { at, clock } = moving();
  const message = { id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } };
  const server = await serve((_req, res, index) => sendSse(res, [
    { type: 'message_start', message },
    ...(index === 0
      ? [{ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'tasks__create', input: {} } }, { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } }]
      : [{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Done.' } }]),
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: index === 0 ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
  ]));
  t.after(() => server.close());
  const engine = new AnthropicEngine({ apiKey: async () => 'sk-test' });
  const { input } = turnInput({
    account: account({ provider: 'anthropic', auth: 'api', baseUrl: server.url }), model: 'claude-test', clock,
    callTool: async () => { at.text = '14:09'; return { content: [{ type: 'text', text: '{"id":1}' }] }; },
  });
  assert.equal((await engine.run(input)).stop, 'done');
  const [result, time] = server.requests[1]!.body.messages.at(-1).content;
  assert.match(JSON.stringify(result.content), /^(?!.*14:)/, 'nothing in the result');
  assert.equal(time.text, 'Time: 14:09');
});

test('the hub: a part of its own behind the result, only for an engine that cannot give the time itself', async () => {
  const services = {
    log: { warn() {} }, modes: { get: (key: string) => ({ key, tools: ['*'] }) },
    tools: { offerFor: () => [{ name: 'tasks.create', description: '', inputSchema: { type: 'object' } }], get: (name: string) => ({ name }), call: async () => ({ content: [{ type: 'text', text: '{"id":1}' }] }) },
  } as unknown as RuntimeServices;
  const hub = new Mcp({ services: () => services, baseUrl: () => 'http://127.0.0.1:4000' });
  const texts = async (clock?: () => string) => {
    const { token } = hub.lease({ agent: { id: 'ag_1' } as never, runId: 'run_1', mode: 'general' }, undefined, undefined, clock);
    const reply = await hub.handle(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tasks__create', arguments: {} } });
    return (reply.body as any).result.content.map((part: any) => part.text);
  };
  assert.deepEqual(await texts(() => '14:09'), ['{"id":1}', '14:09']);
  assert.deepEqual(await texts(), ['{"id":1}']);
});
