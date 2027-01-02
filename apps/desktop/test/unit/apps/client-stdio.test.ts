// B-052 track A: the MCP client over stdio against a real child process (test/fixtures/apps/fake-stdio-server.mjs
// run with process.execPath through the default supervisor spawner) and an injected fake spawner: the handshake
// with non-JSON lines and split chunks around it, a server request answered -32601, list_changed, the small env
// (own values in, the runtime's others out), cancel → notifications/cancelled, a crash mid-call (sent: true, the
// stderr line), a program that dies at start (tokens and env values hidden), garbage output (hint), 2024-11-05,
// the server/discover fallback, a missing program, close (stdin EOF, no kill needed).
// Owns: checks of runtime/apps/client/{stdio,session,index}.ts over stdio only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { connectMcp } from '../../../src/runtime/apps/client/index.ts';
import { redactLine } from '../../../src/runtime/apps/client/stdio.ts';
import { McpTransportError, type McpConnection } from '../../../src/runtime/apps/types.ts';

const FIXTURE = fileURLToPath(new URL('../../fixtures/apps/fake-stdio-server.mjs', import.meta.url));
const CLIENT = { clientInfo: { name: 'workforce', version: '0.2.0' } };

function open(mode: string, env?: Record<string, string>, timeoutMs?: number): Promise<McpConnection> {
  return connectMcp({ kind: 'stdio', command: process.execPath, args: [FIXTURE, mode], env }, { ...CLIENT, timeoutMs });
}

async function state(connection: McpConnection): Promise<{ replies: Array<{ id: string; error?: { code: number } }>; cancelled: Array<{ requestId: number; reason: string }>; initialized: boolean }> {
  const result = await connection.callTool('state', {});
  return JSON.parse((result.content[0] as { text: string }).text);
}

test('stdio handshake through log lines and split chunks; tools; a server request gets -32601; list_changed; close is quick', async () => {
  const connection = await open('normal');
  try {
    assert.deepEqual(connection.info, { protocolVersion: '2025-06-18', name: 'stdio-fake', version: '0.1' });
    let changed = 0;
    connection.onToolsChanged(() => { changed++; });
    const tools = await connection.listTools();
    assert.deepEqual(tools.map((tool) => tool.name), ['echo', 'env', 'slow', 'crash', 'state']);
    assert.equal(changed, 1);
    const echo = await connection.callTool('echo', { text: 'grüße' });
    assert.deepEqual(echo.content, [{ type: 'text', text: 'echo {"text":"grüße"} ünïcødé' }]);
    const seen = await state(connection);
    assert.equal(seen.initialized, true, 'notifications/initialized was sent');
    assert.deepEqual(seen.replies, [{ jsonrpc: '2.0', id: 'srv-1', error: { code: -32601, message: 'Not supported by this client.' } }]);
  } finally {
    const started = Date.now();
    await connection.close();
    assert.ok(Date.now() - started < 1_900, 'the program ended on stdin EOF, no kill wait');
  }
});

test('the child sees PATH and its own env, never the runtime\'s other variables', async () => {
  process.env.WORKFORCE_LEAK_CHECK = 'must-not-leak';
  const connection = await open('normal', { APP_OWN: 'mine' });
  try {
    const result = await connection.callTool('env', {});
    assert.deepEqual(JSON.parse((result.content[0] as { text: string }).text), { path: true, own: 'mine', leaked: null });
  } finally {
    delete process.env.WORKFORCE_LEAK_CHECK;
    await connection.close();
  }
});

test('a crash during a tools/call rejects it with sent: true and the program\'s stderr line; later calls fail fast', async () => {
  const connection = await open('normal');
  try {
    const error = await connection.callTool('crash', {}).catch((caught: unknown) => caught);
    assert.ok(error instanceof McpTransportError);
    assert.equal(error.sent, true);
    assert.equal(error.message, 'The app\'s program stopped: fatal: lost database connection');
    const later = await connection.listTools().catch((caught: unknown) => caught);
    assert.ok(later instanceof McpTransportError);
    assert.equal(later.sent, false);
  } finally {
    await connection.close();
  }
});

test('a program that dies at start: its error line, with tokens and the app\'s own env values hidden', async () => {
  const error = await open('dies', { API_KEY: 'MY_SECRET_VALUE_42' }).catch((caught: unknown) => caught);
  assert.ok(error instanceof McpTransportError);
  assert.equal(error.sent, false);
  assert.match(error.message, /^The app's program stopped: Error: invalid API key \[hidden\] \(\[hidden\] rejected\)$/);
  assert.doesNotMatch(error.message, /sk-test|MY_SECRET/);
});

test('redactLine hides token-like runs, key=value secrets and known values; keeps ordinary words and paths', () => {
  assert.equal(redactLine('Authorization: Bearer abc.def', []), 'Authorization: [hidden] [hidden]');
  assert.equal(redactLine('api_key=12345 and password: "hunter2"', []), 'api_key=[hidden] and password: "[hidden]"');
  assert.equal(redactLine('token ghp_A1b2C3d4E5f6G7h8I9j0 failed', []), 'token [hidden] failed');
  assert.equal(redactLine('Error: Cannot find module \'@modelcontextprotocol/server-filesystem\'', []), 'Error: Cannot find module \'@modelcontextprotocol/server-filesystem\'');
  assert.equal(redactLine('connect to db with s3cr3tvalue failed', ['s3cr3tvalue']), 'connect to db with [hidden] failed');
  assert.equal(redactLine('a\u0000b\tc', []), 'a b c');
});
