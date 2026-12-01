// An engine's tool call while the runtime is held up (01.12.2026: 7.6 % of all calls ended in ECONNRESET and never
// ran). The engine – a thread of its own here, pooling its connection as Claude Code does – calls once, then calls again
// while this thread is blocked for longer than node's keep-alive time: the call must still arrive, exactly once, on the
// runtime's /mcp route and on the ACP agents' proxy in front of it. Real loopback, real timers, one 7 s block.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { McpProxy } from '../../../src/runtime/engines/acp/mcp-proxy.ts';
import { fixture } from './fixture.ts';

const TOKEN = 'lease-token-0123456789abcdef';
/** Longer than node's default keepAliveTimeout (5 s) and its buffer (1 s). */
const HELD_UP_MS = 7_000;

/**
 * Per target: POST, read the reply, keep the connection unless the reply said `Connection: close` or the server ended it;
 * then, once the main thread is blocked, POST again – on the kept connection when there is one, else on a new one.
 */
const ENGINE = `
const net = require('node:net');
const { parentPort, workerData: { targets, blocked } } = require('node:worker_threads');
const post = ({ port, path }, socket, id) => new Promise((resolve) => {
  const body = JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'ping' } });
  let reply = '';
  const done = (result) => { socket.removeAllListeners('data').removeAllListeners('error').removeAllListeners('close'); socket.on('error', () => {}); resolve(result); };
  socket.on('data', (chunk) => {
    reply += chunk;
    const head = reply.indexOf('\\r\\n\\r\\n');
    if (head < 0 || reply.length - head - 4 < Number(/content-length: (\\d+)/i.exec(reply)?.[1] ?? 0)) return;
    done({ status: Number(reply.slice(9, 12)), closes: /\\r\\nconnection: close\\r\\n/i.test(reply.slice(0, head + 2)) });
  });
  socket.once('error', (error) => done({ error: error.code }));
  socket.once('close', () => done({ error: 'closed without a reply' }));
  socket.write('POST ' + path + ' HTTP/1.1\\r\\nHost: 127.0.0.1:' + port + '\\r\\nContent-Type: application/json\\r\\nContent-Length: ' + Buffer.byteLength(body) + '\\r\\n\\r\\n' + body);
});
const connect = (target) => net.connect(target.port, '127.0.0.1');
(async () => {
  const kept = [];
  const first = [];
  for (const target of targets) {
    const socket = connect(target);
    const reply = await post(target, socket, 1);
    first.push(reply);
    kept.push(reply.closes || reply.error ? undefined : socket);
    if (reply.closes) socket.destroy();
  }
  parentPort.postMessage({ first });
  Atomics.wait(blocked, 0, 0);
  const second = await Promise.all(targets.map((target, i) => post(target, kept[i] && !kept[i].destroyed ? kept[i] : connect(target), 2)));
  parentPort.postMessage({ second });
})();
`;

interface Reply { status?: number; closes?: boolean; error?: string }

test('a tool call sent while the runtime is held up arrives once, on /mcp and on the ACP proxy', { timeout: 30_000 }, async () => {
  const f = fixture();
  const proxy = new McpProxy();
  let engine: Worker | undefined;
  try {
    const { port } = await f.server.listen();
    const { key, url } = await proxy.endpoint();
    proxy.bind(key, { url: `http://127.0.0.1:${port}/mcp/${TOKEN}`, token: TOKEN });
    const blocked = new Int32Array(new SharedArrayBuffer(4));
    const targets = [{ port, path: `/mcp/${TOKEN}` }, { port: Number(new URL(url).port), path: new URL(url).pathname }];
    engine = new Worker(ENGINE, { eval: true, workerData: { targets, blocked } });
    const { first, second } = await new Promise<{ first: Reply[]; second: Reply[] }>((resolve, reject) => {
      let before: Reply[] = [];
      engine!.once('error', reject);
      engine!.on('message', (message: { first?: Reply[]; second?: Reply[] }) => {
        if (message.second) return resolve({ first: before, second: message.second });
        before = message.first!;
        // In the callback of an arriving message, as a runtime busy with I/O: node then runs the timers that expired
        // meanwhile before it reads what has arrived.
        Atomics.store(blocked, 0, 1);
        Atomics.notify(blocked, 0);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, HELD_UP_MS);
      });
    });
    assert.deepEqual(first.map((reply) => reply.status), [200, 200]);
    assert.deepEqual(second.map((reply) => reply.error ?? reply.status), [200, 200], 'the call sent during the block is answered');
    // Each call reached the hub once: two directly, two through the proxy.
    assert.deepEqual(f.mcpCalls.map((call) => (call.body as { id: number }).id).sort(), [1, 1, 2, 2]);
    assert.deepEqual([...first, ...second].map((reply) => reply.closes), [true, true, true, true], 'no connection is left to idle');
  } finally {
    await engine?.terminate();
    proxy.close();
    await f.close();
  }
});
