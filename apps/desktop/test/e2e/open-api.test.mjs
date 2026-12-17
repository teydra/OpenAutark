// End-to-end: the open API exactly as docs/OPEN_API.md tells a stranger to use it – port and token from
// <data>/runtime.json, POST /rpc with a bearer token, rpc.methods, and the /ws event stream – on the real
// headless runtime (built app/runtime-cli.mjs) with the fake engine.
// Run: npm run build && node --test test/e2e/open-api.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { connect, startRuntime } from './lib/runtime-client.mjs';

test('open API: 401 without token, calls and method list with the runtime.json token, events over /ws', { timeout: 120_000 }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const { port, token } = JSON.parse(await readFile(path.join(runtime.dataDir, 'runtime.json'), 'utf8'));
  assert.equal(port, runtime.port, 'runtime.json names the port the app listens on');
  const call = (body, auth) => fetch(`http://127.0.0.1:${port}/rpc`, { method: 'POST', headers: auth ? { authorization: `Bearer ${auth}` } : {}, body: JSON.stringify(body) });

  const none = await call({ id: 1, method: 'chats.list' });
  assert.equal(none.status, 401);
  assert.equal((await none.json()).error.code, 'forbidden');
  assert.equal((await call({ id: 1, method: 'chats.list' }, 'not-the-token-0123456789')).status, 401);

  const chat = await (await call({ id: 2, method: 'chats.create', params: { title: 'From a script', agentIds: [] } }, token)).json();
  assert.equal(chat.id, 2);
  assert.ok(chat.result?.id, JSON.stringify(chat));
  const list = await call({ id: 3, method: 'chats.list' }, token);
  assert.equal(list.status, 200);
  const chats = (await list.json()).result;
  assert.ok(chats.some((item) => item.id === chat.result.id), 'the call returns the app\'s data');

  const methods = (await (await call({ id: 4, method: 'rpc.methods' }, token)).json()).result.methods;
  assert.ok(methods.length > 100, `every method is listed (${methods.length})`);
  const send = methods.find((method) => method.name === 'messages.send');
  assert.equal(send?.params.type, 'object', 'with its params as JSON Schema');

  // Events: the same socket the window uses, hello then events.subscribe.
  const ws = await connect(port, token);
  t.after(() => ws.close());
  await ws.call('events.subscribe', { topics: [`chat:${chat.result.id}`] });
  await call({ id: 5, method: 'messages.send', params: { conversationId: chat.result.id, body: 'Hello from my script' } }, token);
  const message = await ws.waitFor('message.created', (item) => item.conversationId === chat.result.id && item.body === 'Hello from my script', 30_000);
  console.log(JSON.stringify({ noToken: none.status, withToken: list.status, chats: chats.length, methods: methods.length, event: 'message.created', body: message.body }));
});
