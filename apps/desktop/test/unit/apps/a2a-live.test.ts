// The outbound A2A client against the OFFICIAL a2a-sdk agents (hello-world sample and the TCK's reference SUT), on 127.0.0.1 only.
// Skipped unless the address is given: A2A_LIVE_HELLO=http://127.0.0.1:9999  A2A_LIVE_SUT=http://127.0.0.1:9996 (how to start them: the
// PR text; the SUT also opens gRPC on its port + 1, which therefore must not be the sample's port). It shows what the in-process fake agent cannot: that the wire format, the A2A-Version header, the SSE framing and the error
// shapes match a real SDK server. Texts are invented. Never run against a customer's or any foreign agent.
// Owns: these assertions. Never: the internet.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectA2a } from '../../../src/runtime/apps/a2a/connection.ts';
import { McpProtocolError, type McpConnection } from '../../../src/runtime/apps/types.ts';

const hello = process.env.A2A_LIVE_HELLO;
const sut = process.env.A2A_LIVE_SUT;
const open = (url: string): Promise<McpConnection> => connectA2a({ kind: 'a2a', url, allowPrivateNetwork: true }, { clientInfo: { name: 'live', version: '0' } });
const text = (result: { content: Array<{ type: string; text?: string }> }) => result.content.map((part) => part.text ?? '').join('\n');
const idOf = (out: string) => ({ taskId: /taskId=([^,\s)]+)/.exec(out)?.[1], contextId: /contextId=([^,\s)]+)/.exec(out)?.[1] });

test('hello-world sample: card, send (streamed), blocking path, get, cancel and follow-up of a finished task are refused as the SDK says', { skip: !hello }, async () => {
  const connection = await open(hello!);
  try {
    assert.match(text(await connection.callTool('card', {})), /Hello World Agent/);
    const sent = text(await connection.callTool('send', { message: 'erfundener Satz' }));
    assert.match(sent, /state: completed/);
    assert.match(sent, /^> Hello, World!/m);
    const { taskId, contextId } = idOf(sent);
    assert.ok(taskId && contextId, sent);
    // wait:false: the real agent answers at once with the accepted task (returnImmediately); get shows it finished a moment later
    const early = text(await connection.callTool('send', { message: 'noch einer', wait: false }));
    assert.match(early, /state: (submitted|working|completed)/);
    const early_id = idOf(early).taskId!;
    let later = '';
    for (let i = 0; i < 20 && !/state: completed/.test(later); i++) { later = text(await connection.callTool('get', { taskId: early_id })); if (!/state: completed/.test(later)) await new Promise((resolve) => setTimeout(resolve, 250)); }
    assert.match(later, /state: completed/);
    assert.match(text(await connection.callTool('get', { taskId })), /state: completed/);
    await assert.rejects(connection.callTool('cancel', { taskId }), (error: unknown) => error instanceof McpProtocolError && error.code === -32002);
    await assert.rejects(connection.callTool('send', { message: 'folge', taskId, contextId }), (error: unknown) => error instanceof McpProtocolError && error.code === -32004);
    assert.match(text(await connection.callTool('send', { message: 'gleicher Kontext, neuer Task', contextId })), new RegExp(`contextId=${contextId}\\) – state: completed`));
    assert.match(text(await connection.callTool('stream', { message: 'als Stream' })), /Events in order/);
  } finally { await connection.close(); }
});

test('TCK reference agent: message-only reply, input-required with a follow-up, a running task that is canceled, chunked artifacts', { skip: !sut }, async () => {
  const connection = await open(sut!);
  try {
    // The TCK agent queues a task first and then a message; the SDK refuses that in a stream ("Received Message object in task mode",
    // -32006 INVALID_AGENT_RESPONSE – the agent's own quirk, passed on as the error it is). A message-only reply is covered by the fake agent.
    await assert.rejects(connection.callTool('stream', { message: 'hallo', messageId: 'tck-message-response-0' }), (error: unknown) => error instanceof McpProtocolError && error.code === -32006);
    const asked = text(await connection.callTool('send', { message: 'frage', messageId: 'tck-input-required-1' }));
    assert.match(asked, /state: input-required/);
    const { taskId, contextId } = idOf(asked);
    assert.ok(taskId && contextId, asked);
    assert.match(text(await connection.callTool('send', { message: 'die Antwort', taskId, contextId })), /taskId=/);
    const running = text(await connection.callTool('send', { message: 'langsam', messageId: 'test-resubscribe-message-id-1', wait: false }));
    const run = idOf(running);
    assert.ok(run.taskId, running);
    assert.match(text(await connection.callTool('cancel', { taskId: run.taskId })), /state: canceled/);
    assert.match(text(await connection.callTool('get', { taskId: run.taskId })), /state: canceled/);
    // (its "chunked" case appends to an artifact it never created, which the SDK itself rejects – the plain streamed artifact is used)
    const streamed = text(await connection.callTool('stream', { message: 'artefakt', messageId: 'tck-stream-artifact-text-1' }));
    assert.match(streamed, /Events in order/);
    assert.match(streamed, /artifact/i);
  } finally { await connection.close(); }
});
